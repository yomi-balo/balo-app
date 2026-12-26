import Fastify, { type FastifyServerOptions } from 'fastify';
import cors from '@fastify/cors';
import * as Sentry from '@sentry/node';
import { log as sharedLogger } from '@balo/shared/logging';
import { ACCOUNT_REFUSAL_HEADER } from '@balo/shared/authz';
import { notificationsRoutes } from './routes/notifications/index.js';
import { payoutsRoutes } from './routes/payouts/index.js';
import { phoneRoutes } from './routes/phone/index.js';
import { calendarRoutes } from './routes/calendar/index.js';
import { expertsRoutes } from './routes/experts/index.js';
import { stripeRoutes } from './routes/stripe/index.js';
import { sessionsRoutes } from './routes/sessions/index.js';
import { creditRoutes } from './routes/credit/index.js';
import { callNowRoutes } from './routes/call-now/index.js';
import { meetingsRoutes } from './routes/meetings/index.js';
import { dailyRoutes } from './routes/daily/index.js';
import { muxRoutes } from './routes/mux/index.js';
import { inboundEmailRoutes } from './routes/inbound-email/index.js';
import { adminRoutes } from './routes/admin/index.js';
import { projectBriefRoutes } from './routes/project-briefs/index.js';
import { proposalDraftRoutes } from './routes/proposal-drafts/index.js';
import { requestStarterRoutes } from './routes/request-starters/index.js';
import { rateLimitRoutes } from './routes/rate-limit/index.js';

export async function buildApp(opts?: { logger?: boolean }) {
  // `trustProxy: 1` trusts exactly one proxy hop (the Railway edge), so
  // `request.ip` is the real client IP rather than an attacker-injected
  // X-Forwarded-For entry. `trustProxy: true` would trust the entire
  // client-supplied XFF chain, letting a scraper spoof IPs and bypass the
  // per-IP rate limit on the public /experts/search endpoint. If Railway's
  // topology ever adds more proxy hops, revisit this hop count.
  // Fastify's DEFAULT logger (`logger: true`) is a bare pino writing to stdout — it does NOT
  // carry the `@axiomhq/pino` transport or the REDACT_PATHS that `@balo/shared/logging`
  // configures. That split meant service logs (`createLogger('stripe')`, …) reached Axiom while
  // Fastify's own request logs AND the 500s captured by the error handler below did not: a
  // request that blew up was searchable nowhere. Passing the shared instance puts both on one
  // pipeline, and applies the redaction to request logs too.
  //
  // ⚠ The instance MUST go in `loggerInstance`, not `logger`. Fastify 5 rejects a logger
  // instance under `logger` with FST_ERR_LOG_INVALID_LOGGER_CONFIG — thrown from the Fastify()
  // call itself, which in `index.ts` sits above the try/catch: i.e. a crash loop on boot. CI
  // never saw it because every test passes `logger: false` and only the production entrypoint
  // calls `buildApp()` bare; `app.test.ts` now pins that default path.
  // ONE Fastify() call over a typed options value: calling it separately per branch
  // instantiates two different logger generics whose union TS cannot use.
  const serverOptions: FastifyServerOptions =
    opts?.logger === false
      ? { logger: false, trustProxy: 1 }
      : { loggerInstance: sharedLogger, trustProxy: 1 };
  const fastify = Fastify(serverOptions);

  await fastify.register(cors, {
    origin: process.env.CORS_ORIGIN || 'http://localhost:3000',
    // ⚠ BAL-568. A browser fetch cannot READ a custom response header cross-origin without
    // `Access-Control-Expose-Headers`, and web (`:3000`) → api (`:3002`) is cross-origin. No
    // browser code calls the api with a Bearer today: every refusal marker is read server-side
    // (`apps/web`'s `lib/auth/api-account-refusal.ts`, via `lib/api/balo-api-client.ts`), where
    // CORS does not apply. This keeps a browser-side Bearer caller able to see the marker rather
    // than having it silently stripped. `app.test.ts` pins the registration.
    exposedHeaders: [ACCOUNT_REFUSAL_HEADER],
  });

  fastify.setErrorHandler((error, request, reply) => {
    Sentry.captureException(error);
    fastify.log.error(error);
    reply.status(500).send({ error: 'Internal Server Error' });
  });

  fastify.get('/health', async () => {
    return { status: 'ok' };
  });

  // Feature routes
  await fastify.register(notificationsRoutes);
  await fastify.register(payoutsRoutes);
  await fastify.register(phoneRoutes);
  await fastify.register(calendarRoutes);
  // Public, unauthenticated, rate-limited expert search (BAL-246).
  await fastify.register(expertsRoutes);
  // Stripe client-charging webhook (BAL-382) — raw-body scoped inside this plugin.
  await fastify.register(stripeRoutes);
  // Credit-session drawdown / overdraft routes (BAL-378).
  await fastify.register(sessionsRoutes);
  // Internal credit intent-creation routes (BAL-377) — secret-gated (requireInternalAuth).
  await fastify.register(creditRoutes);
  // Meeting booking + Daily room provisioning (BAL-129). Ships INERT — no live producer
  // until BAL-400's booking UI calls it.
  await fastify.register(meetingsRoutes);
  // BAL-649 (ADR-1058) — Call now: ring a case's other party right now instead of booking a time.
  await fastify.register(callNowRoutes);
  // BAL-134 — the Daily presence webhook. Raw-body scoped INSIDE this plugin, exactly as the
  // Stripe one is; a global registration would corrupt JSON parsing on every other route.
  await fastify.register(dailyRoutes);
  // BAL-473 — the Mux ingest webhook (video.asset.ready / video.asset.errored). Own raw-body
  // scope, own rate-limit budget — nothing inherited from the Daily or Stripe plugins.
  await fastify.register(muxRoutes);
  // BAL-697 (ADR-1064) — Brevo's inbound-parsing webhook: client replies to proposal emails,
  // filed on the request. Bearer-authenticated; answers 429 (never 503) on a transient refusal.
  await fastify.register(inboundEmailRoutes);
  // BAL-550 — the admin re-drive route (REDRIVE_JOB, super_admin only). Its own plugin: the
  // money-block admin route predates `routes/admin/` and is deliberately left where it is.
  await fastify.register(adminRoutes);
  // BAL-254 — the AI-assisted project-brief parse enqueue route.
  await fastify.register(projectBriefRoutes);
  // BAL-611 — the AI-drafted proposal overview and milestones enqueue route.
  await fastify.register(proposalDraftRoutes);
  // BAL-726 — the request-starter matching enqueue route (internal key, called by the web).
  await fastify.register(requestStarterRoutes);
  // BAL-461 — the shared web rate-limit counter (secret-gated, requireInternalAuth).
  await fastify.register(rateLimitRoutes);

  // Dev-only seed routes (BAL-239). Guarded dynamic import so the seed service
  // and @faker-js/faker never load in production.
  if (process.env.NODE_ENV !== 'production') {
    const { devRoutes } = await import('./routes/dev/index.js');
    await fastify.register(devRoutes);
  }

  return fastify;
}
