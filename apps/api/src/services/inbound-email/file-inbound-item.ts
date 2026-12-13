/**
 * File one parsed inbound email on the request its Reply-To route names (ADR-1064).
 *
 * ⚠ THIS MODULE ONLY EVER FILES A REPLY AND TELLS THE BALO OWNER. It reads a route, a membership
 * and a company's domains, writes a reply row, and publishes one in-app event; it never touches a
 * proposal, a request's status, a session or a guest token (AC5, pinned by
 * `invariants/inbound-reply-ingest-never-acts.test.ts`). A reply's text is client-authored and
 * untrusted: it is stored and shown to staff as plain text, nothing in it is executed or followed.
 *
 * ⚠ NEVER LOG the body, the subject, the sender address, header values, the reply address (it is
 * a credential) or an object key. Outcomes are logged as ids and enums only.
 */
import {
  emailReplyRoutesRepository,
  inboundEmailRepliesRepository,
  partyDomainsRepository,
} from '@balo/db';
import { INBOUND_EMAIL_SERVER_EVENTS, trackServer } from '@balo/analytics/server';
import type { InboundReplyDropReason, InboundReplySenderClass } from '@balo/analytics/events';
import { PLATFORM_CAPABILITIES } from '@balo/shared/authz';
import { createLogger } from '@balo/shared/logging';
import { extractReplyRouteToken, hashReplyRouteToken } from '@balo/shared/inbound-email';
import { userHasPlatformCapability } from '../../authz/platform.js';
import { enqueueBestEffort } from '../../lib/webhook-request.js';
import { sanitizeInboundContentType } from '../../lib/storage/inbound-email-attachment.js';
import { enqueueInboundEmailAttachments } from '../../jobs/inbound-email-attachments.js';
import { notificationEvents } from '../../notifications/index.js';
import { isAutoReply } from './auto-reply.js';
import { classifySender } from './classify-sender.js';
import { hasFailedSenderAuthentication } from './sender-authentication.js';
import type { InboundAttachmentInfo, InboundItem } from './payload.js';

const log = createLogger('inbound-email-filing');

/** Rspamd's own "junk it" line (`add_header`); a normal mail client files such mail as spam. */
export const INBOUND_REPLY_SPAM_DROP_SCORE = 6;

export const MAX_REPLY_BODY_CHARS = 50_000;
export const MAX_REPLY_SUBJECT_CHARS = 300;
export const MAX_REPLY_SENDER_NAME_CHARS = 160;
export const MAX_REPLY_ATTACHMENTS = 10;
const MAX_ATTACHMENT_FILE_NAME_CHARS = 200;
/** The `declared_size_bytes` column is a 32-bit integer. */
const MAX_DECLARED_SIZE_BYTES = 2_147_483_647;
/** More recipients than this is not a reply to one of our emails; bounds the route lookups. */
const MAX_ROUTE_CANDIDATES = 10;
const FALLBACK_ATTACHMENT_NAME = 'attachment';
const UNROUTED_DISTINCT_ID = 'brevo_inbound';

export type InboundItemOutcome =
  | { outcome: 'dropped'; reason: InboundReplyDropReason }
  | {
      outcome: 'filed';
      replyId: string;
      status: 'filed' | 'held';
      senderClass: InboundReplySenderClass;
    }
  | { outcome: 'duplicate'; replyId: string };

export interface FileInboundItemContext {
  /** `INBOUND_EMAIL_DOMAIN`, the domain every Reply-To address is minted on. */
  domain: string;
  now: Date;
}

type ResolvedRoute = NonNullable<
  Awaited<ReturnType<typeof emailReplyRoutesRepository.resolveByTokenHash>>
>;

/** Control characters (C0, DEL, C1) and bidi overrides/isolates: never part of a file name. */
function isUnsafeFileNameCodePoint(codePoint: number): boolean {
  return (
    codePoint < 0x20 ||
    (codePoint >= 0x7f && codePoint <= 0x9f) ||
    codePoint === 0x200e ||
    codePoint === 0x200f ||
    (codePoint >= 0x202a && codePoint <= 0x202e) ||
    (codePoint >= 0x2066 && codePoint <= 0x2069)
  );
}

export function sanitizeAttachmentFileName(name: string): string {
  const cleaned = [...name]
    .filter((char) => !isUnsafeFileNameCodePoint(char.codePointAt(0) ?? 0))
    .join('')
    .trim()
    .slice(0, MAX_ATTACHMENT_FILE_NAME_CHARS)
    .trim();
  return cleaned === '' ? FALLBACK_ATTACHMENT_NAME : cleaned;
}

/** Postgres text cannot hold U+0000: one in a stored or compared value would fail the whole filing. */
function stripNul(value: string): string {
  return value.replaceAll('\u0000', '');
}

function stripNulOrNull(value: string | null): string | null {
  return value === null ? null : stripNul(value);
}

/** The item with U+0000 removed from every field that is stored or compared in the database. */
function withoutNul(item: InboundItem): InboundItem {
  return {
    ...item,
    messageId: stripNul(item.messageId),
    fromAddress: stripNul(item.fromAddress),
    fromName: stripNulOrNull(item.fromName),
    subject: stripNulOrNull(item.subject),
    text: stripNul(item.text),
  };
}

function toNewAttachment(attachment: InboundAttachmentInfo): {
  fileName: string;
  contentType: string;
  declaredSizeBytes: number;
  providerDownloadToken: string | null;
} {
  return {
    fileName: sanitizeAttachmentFileName(attachment.name),
    contentType: sanitizeInboundContentType(attachment.contentType),
    declaredSizeBytes: Math.min(
      MAX_DECLARED_SIZE_BYTES,
      Math.max(0, Math.trunc(attachment.contentLength))
    ),
    providerDownloadToken: attachment.downloadToken,
  };
}

/**
 * The first recipient whose address carries a route token that resolves to a live route. All the
 * candidate tokens are looked up together (a handful at most); the first match in payload order
 * wins.
 */
async function resolveRoute(
  recipients: readonly string[],
  domain: string
): Promise<ResolvedRoute | undefined> {
  const tokens = recipients
    .map((address) => extractReplyRouteToken(address, domain))
    .filter((token): token is string => token !== null)
    .slice(0, MAX_ROUTE_CANDIDATES);
  const routes = await Promise.all(
    tokens.map((token) => emailReplyRoutesRepository.resolveByTokenHash(hashReplyRouteToken(token)))
  );
  return routes.find((route): route is ResolvedRoute => route !== undefined);
}

function drop(
  reason: InboundReplyDropReason,
  projectRequestId: string | null,
  routeId: string | null
): InboundItemOutcome {
  trackServer(INBOUND_EMAIL_SERVER_EVENTS.REPLY_DROPPED, {
    reason,
    distinct_id: projectRequestId ?? UNROUTED_DISTINCT_ID,
  });
  log.info(
    { outcome: 'dropped', reason, routeId: routeId ?? undefined, projectRequestId },
    'Inbound email dropped'
  );
  return { outcome: 'dropped', reason };
}

/** A spam score at or above the drop line. A missing score counts as 0 and is logged. */
function isSpam(score: number | null, routeId: string): boolean {
  if (score === null) {
    log.warn({ routeId }, 'Inbound email carried no spam score — treating it as 0');
    return false;
  }
  return score >= INBOUND_REPLY_SPAM_DROP_SCORE;
}

async function classify(item: InboundItem, route: ResolvedRoute): Promise<InboundReplySenderClass> {
  const [isMember, domains] = await Promise.all([
    inboundEmailRepliesRepository.isLiveCompanyMemberEmail(route.companyId, item.fromAddress),
    partyDomainsRepository.listByParty('company', route.companyId),
  ]);
  return classifySender({
    sender: item.fromAddress,
    contactEmail: route.contactEmail,
    isMember,
    companyDomains: domains.map((entry) => entry.domain),
    authenticationFailed: hasFailedSenderAuthentication(item.headers),
  });
}

function notifyOwner(replyId: string, route: ResolvedRoute, held: boolean): Promise<void> {
  const owner = route.baloOwner;
  if (owner === null) {
    log.info(
      { replyId, projectRequestId: route.projectRequestId },
      'Inbound reply filed on a request with no Balo owner — nobody to notify'
    );
    return Promise.resolve();
  }
  if (!userHasPlatformCapability(owner, PLATFORM_CAPABILITIES.VIEW_REQUEST_EMAIL_REPLIES)) {
    log.info(
      { replyId, projectRequestId: route.projectRequestId },
      'Inbound reply filed; the Balo owner cannot read email replies — nobody to notify'
    );
    return Promise.resolve();
  }
  const recipientUserId = owner.userId;
  return enqueueBestEffort(
    () =>
      notificationEvents.publish('request.email_reply_received', {
        correlationId: replyId,
        recipientUserId,
        projectRequestId: route.projectRequestId,
        requestTitle: route.requestTitle,
        held,
      }),
    { replyId, routeId: route.routeId },
    log,
    'request.email_reply_received publish failed — best-effort, the reply is already filed'
  );
}

/**
 * Resolve the route, drop automatic replies and spam, classify the sender and file the reply.
 * A filing failure throws: the route answers 429 and Brevo redelivers the batch, which the
 * `(provider_message_id, route)` unique key dedupes. So does a failed attachment enqueue: the
 * redelivery is a duplicate with attachments still pending, which enqueues again, while the
 * analytics event and the owner notification (best-effort, sent once at first filing) are not
 * repeated.
 */
export async function fileInboundItem(
  rawItem: InboundItem,
  context: FileInboundItemContext
): Promise<InboundItemOutcome> {
  const item = withoutNul(rawItem);
  const route = await resolveRoute(item.recipients, context.domain);
  if (route === undefined) return drop('unknown_route', null, null);
  if (isAutoReply(item.headers)) return drop('auto_reply', route.projectRequestId, route.routeId);
  if (isSpam(item.spamScore, route.routeId)) {
    return drop('spam', route.projectRequestId, route.routeId);
  }

  const senderClass = await classify(item, route);
  const status = senderClass === 'outside' ? 'held' : 'filed';
  const keptAttachments = item.attachments.slice(0, MAX_REPLY_ATTACHMENTS);
  if (item.attachments.length > keptAttachments.length) {
    log.warn(
      { routeId: route.routeId, received: item.attachments.length, kept: keptAttachments.length },
      'Inbound email carried more attachments than the cap — the rest are ignored'
    );
  }

  const result = await inboundEmailRepliesRepository.fileReply({
    reply: {
      emailReplyRouteId: route.routeId,
      projectRequestId: route.projectRequestId,
      providerMessageId: item.messageId,
      senderAddress: item.fromAddress,
      senderName: item.fromName?.slice(0, MAX_REPLY_SENDER_NAME_CHARS) ?? null,
      senderClass,
      status,
      subject: item.subject?.slice(0, MAX_REPLY_SUBJECT_CHARS) ?? null,
      body: item.text.slice(0, MAX_REPLY_BODY_CHARS),
      spamScore: item.spamScore,
      sentAt: item.sentAt,
      receivedAt: context.now,
    },
    attachments: keptAttachments.map(toNewAttachment),
  });

  if (result.outcome === 'duplicate') {
    if (result.pendingAttachmentCount > 0) await enqueueInboundEmailAttachments(result.replyId);
    log.info(
      { outcome: 'duplicate', replyId: result.replyId, routeId: route.routeId },
      'Inbound email already filed'
    );
    return { outcome: 'duplicate', replyId: result.replyId };
  }

  trackServer(INBOUND_EMAIL_SERVER_EVENTS.REPLY_RECEIVED, {
    sender_class: senderClass,
    status,
    attachment_count: keptAttachments.length,
    distinct_id: route.projectRequestId,
  });
  await notifyOwner(result.replyId, route, status === 'held');
  if (result.pendingAttachmentCount > 0) await enqueueInboundEmailAttachments(result.replyId);
  log.info(
    {
      outcome: 'filed',
      replyId: result.replyId,
      routeId: route.routeId,
      projectRequestId: route.projectRequestId,
      senderClass,
      status,
    },
    'Inbound email filed'
  );
  return { outcome: 'filed', replyId: result.replyId, status, senderClass };
}
