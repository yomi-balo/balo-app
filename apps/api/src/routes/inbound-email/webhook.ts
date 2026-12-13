/**
 * `POST /webhooks/brevo-inbound` — Brevo's inbound-parsing webhook (ADR-1064). A client replies to
 * a proposal email; Brevo parses the reply and posts it here; the reply is filed on the request
 * its Reply-To route names, synchronously, so it is on the request well inside a minute.
 *
 * AUTH. Brevo has no HMAC signature for webhooks. It supports a shared secret sent as
 * `Authorization: Bearer <token>` (`auth: { type: 'bearer', token }` on `POST /v3/webhooks`, or a
 * custom header with the same value), compared here in constant time. A forged or guessed POST
 * could file nothing anyway: the route token in the recipient address is 256 bits and is the
 * only way to name a request.
 *
 * ⚠⚠ EVERY TRANSIENT REFUSAL ANSWERS 429, NEVER 503. Brevo retries ONLY a timeout or a 429 (four
 * times: +10 min, +1 h, +2 h, +8 h); a 4xx other than 429 and ANY 5xx stop retrying and DISCARD
 * the delivery. Daily and Mux use 503 for the same refusals because their vendors retry 5xx; that
 * convention would silently lose client replies here. A 401 (bad bearer) and a 400 (unparseable
 * body) are permanent and correctly discarded.
 *
 * Ladder: configured? → bearer → (unauthenticated callers only) IP rate limit, all in an
 * `onRequest` hook, then body parse → file each item. An authenticated Brevo delivery is never
 * IP-rate-limited; a caller without the bearer is answered 429 when over the limit, else 401. The
 * hook runs before Fastify reads the body, so a caller that hits an unconfigured deployment, is
 * rate-limited or lacks the bearer never has its body buffered or JSON-parsed (the pattern of
 * `routes/rate-limit/index.ts`). The body limit is raised to 10 MiB (Fastify's 1 MiB default would
 * answer 413, which is a discard) for AUTHENTICATED callers only, and there is no raw-body capture
 * because nothing signs the bytes.
 */
import { createHash, timingSafeEqual } from 'node:crypto';
import type { FastifyError, FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { createLogger } from '@balo/shared/logging';
import { enforceWebhookIpRateLimit } from '../../lib/webhook-request.js';
import { type RateLimitConfig } from '../../lib/rate-limiter.js';
import { mapWithConcurrency } from '../../lib/map-with-concurrency.js';
import { captureMessageOnce } from '../../lib/sentry-alert.js';
import { parseBrevoInboundPayload } from '../../services/inbound-email/payload.js';
import { fileInboundItem } from '../../services/inbound-email/file-inbound-item.js';

const log = createLogger('brevo-inbound-webhook');

const MAX_BODY_BYTES = 10 * 1024 * 1024;
/** `openssl rand -hex 32` is 64 characters; anything shorter than 32 is not a usable secret. */
const MIN_SECRET_CHARS = 32;
const ITEM_CONCURRENCY = 2;

/**
 * Own budget and key prefix: it never borrows from the Daily, Mux or Stripe webhooks. It bounds
 * requests that fail the bearer check only; authenticated deliveries are never counted.
 */
const BREVO_INBOUND_WEBHOOK_IP_RATE_LIMIT: RateLimitConfig = {
  keyPrefix: 'ratelimit:brevo-inbound-webhook:ip',
  maxRequests: 600,
  windowSeconds: 3600,
};

function digest(value: string): Buffer {
  return createHash('sha256').update(value).digest();
}

/** Constant-time `Authorization: Bearer <secret>` check: both sides are hashed to equal length. */
function isAuthorized(header: string | undefined, secret: string): boolean {
  if (header === undefined) return false;
  const [scheme, token] = header.split(' ');
  if (scheme?.toLowerCase() !== 'bearer' || token === undefined) return false;
  return timingSafeEqual(digest(token), digest(secret));
}

interface InboundWebhookConfig {
  secret: string;
  domain: string;
}

function readConfig(): InboundWebhookConfig | null {
  const secret = process.env.BREVO_INBOUND_WEBHOOK_SECRET;
  const domain = process.env.INBOUND_EMAIL_DOMAIN?.trim().toLowerCase();
  if (!secret || secret.length < MIN_SECRET_CHARS || !domain) return null;
  return { secret, domain };
}

function refuseUnconfigured(reply: FastifyReply): FastifyReply {
  log.error(
    {},
    `BREVO_INBOUND_WEBHOOK_SECRET (at least ${MIN_SECRET_CHARS} characters) or INBOUND_EMAIL_DOMAIN is not set — refusing inbound replies`
  );
  captureMessageOnce(
    'brevo-inbound:not-configured',
    'Brevo inbound webhook is not configured — POST /webhooks/brevo-inbound answers 429 to every delivery, so no client reply is filed'
  );
  return reply.code(429).send({ error: 'webhook_not_configured' });
}

function refuseUnauthorized(reply: FastifyReply): FastifyReply {
  log.warn({ reason: 'bad_bearer' }, 'Brevo inbound webhook authentication failed');
  return reply.code(401).send({ error: 'unauthorized' });
}

async function fileBatch(
  items: Parameters<typeof fileInboundItem>[0][],
  domain: string
): Promise<void> {
  const now = new Date();
  await mapWithConcurrency(items, ITEM_CONCURRENCY, (item) =>
    fileInboundItem(item, { domain, now })
  );
}

/**
 * `onRequest` guard: configured → bearer → rate limit, the limit applying ONLY to a request that
 * failed the bearer. An authenticated delivery is never IP-rate-limited: all real traffic comes
 * from Brevo's few addresses, and spam to unknown routes arrives authenticated too, so an IP
 * budget would only ever throttle legitimate replies. Resolves to the reply when it has already
 * answered (which stops Fastify before it reads the body), `undefined` to let the request proceed.
 */
async function guardInbound(
  request: FastifyRequest,
  reply: FastifyReply
): Promise<FastifyReply | undefined> {
  const config = readConfig();
  if (config === null) return refuseUnconfigured(reply);
  if (isAuthorized(request.headers.authorization, config.secret)) return undefined;

  const limited = await enforceWebhookIpRateLimit(
    BREVO_INBOUND_WEBHOOK_IP_RATE_LIMIT,
    request.ip,
    reply,
    log,
    { refusalStatus: 429 }
  );
  if (limited) return reply;
  return refuseUnauthorized(reply);
}

function reportSkippedItems(skipped: number): void {
  log.error(
    { skipped },
    'Brevo inbound webhook skipped malformed items — those replies are not filed'
  );
  captureMessageOnce(
    'brevo-inbound:item-skipped',
    'Brevo inbound webhook skipped an item with an invalid MessageId, sender or recipients — that client reply was not filed'
  );
}

async function handleInbound(request: FastifyRequest, reply: FastifyReply): Promise<FastifyReply> {
  const config = readConfig();
  if (config === null) return refuseUnconfigured(reply);

  const parsed = parseBrevoInboundPayload(request.body);
  if (parsed === null) {
    log.warn({ reason: 'invalid_envelope' }, 'Brevo inbound webhook payload could not be parsed');
    return reply.code(400).send({ error: 'invalid_payload' });
  }
  if (parsed.skipped > 0) reportSkippedItems(parsed.skipped);

  try {
    await fileBatch(parsed.items, config.domain);
  } catch (error) {
    log.error(
      {
        error: error instanceof Error ? error.message : String(error),
        stack: error instanceof Error ? error.stack : undefined,
      },
      'Brevo inbound webhook could not file a reply — answering 429 so Brevo redelivers the batch'
    );
    return reply.code(429).send({ error: 'filing_failed' });
  }
  return reply.code(200).send({ received: parsed.items.length });
}

/**
 * Body-read failures for an AUTHENTICATED caller (the hook has already refused everyone else): the
 * app's global handler answers every caught error with a plain 500, which would hide Fastify's own
 * 400 (malformed JSON) and 413 (over the body limit). Both are permanent and Brevo discards them;
 * everything else is rethrown to the global handler unchanged.
 */
function answerBodyError(error: FastifyError, _request: FastifyRequest, reply: FastifyReply): void {
  if (error.statusCode === 400) {
    log.warn({ reason: 'invalid_json' }, 'Brevo inbound webhook body is not valid JSON');
    reply.code(400).send({ error: 'invalid_payload' });
    return;
  }
  if (error.statusCode === 413) {
    log.warn({ reason: 'payload_too_large' }, 'Brevo inbound webhook body exceeds the limit');
    reply.code(413).send({ error: 'payload_too_large' });
    return;
  }
  throw error;
}

export async function brevoInboundWebhookRoutes(fastify: FastifyInstance): Promise<void> {
  fastify.post(
    '/webhooks/brevo-inbound',
    { bodyLimit: MAX_BODY_BYTES, onRequest: [guardInbound], errorHandler: answerBodyError },
    handleInbound
  );
}
