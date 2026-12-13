import {
  pgTable,
  uuid,
  text,
  integer,
  real,
  timestamp,
  index,
  uniqueIndex,
  check,
  foreignKey,
} from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';
import {
  inboundEmailAttachmentStatusEnum,
  inboundEmailReplyStatusEnum,
  inboundEmailSenderClassEnum,
} from './enums';
import { projectRequests } from './project-requests';
import { proposalShareLinks } from './proposal-share-links';
import { users } from './users';
import { timestamps, softDelete } from './helpers';

/**
 * Client email replies filed on a request (BAL-697 / ADR-1064). Three tables:
 *
 *  - `email_reply_routes`: one row per proposal email sent to a contact. The email's Reply-To is
 *    `r+{token}@{inbound domain}`; this row holds only the token's SHA-256 hash, and maps it to
 *    the request and to the contact link the email carried.
 *  - `inbound_email_replies`: one row per reply received on a route, filed on the route's request.
 *  - `inbound_email_attachments`: one row per attachment of a filed reply, copied into private R2
 *    by a background job.
 *
 * ── STAFF-ONLY BY CONSTRUCTION ────────────────────────────────────────────────────────
 * Replies are client-authored mail that only Balo staff holding `view_request_email_replies`
 * (ADR-1035 platform axis) may read. No client or expert DTO carries any of this; the apps pin
 * the importers of the reply repository and these tables with a leak invariant. A reply never
 * changes a proposal, a request or a session: ingest only inserts here.
 *
 * ── ROUTES OUTLIVE THE LINK THEY WERE MINTED WITH ─────────────────────────────────────
 * A contact may answer an older email after its link was refreshed, revoked or expired. The route
 * still resolves, because it is keyed on its own token, not on the link's state. Only a deleted
 * route or a deleted request stops a reply being filed.
 *
 * ── TOKENS AND DOWNLOAD CREDENTIALS ───────────────────────────────────────────────────
 * The raw route token is never stored or logged; only `token_hash` (SHA-256 hex) is. Brevo's
 * attachment `provider_download_token` is a short-lived credential: it is cleared when the
 * attachment leaves `pending`, enforced by `inbound_email_attachments_token_only_pending`.
 *
 * ── UNIQUE INDEXES ARE NON-PARTIAL ────────────────────────────────────────────────────
 * Tokens, provider message ids and R2 keys are never reused, so there is no soft-delete-recreate
 * collision to dodge, and a non-partial index keeps every `onConflictDoNothing` arbiter total
 * (no predicate, so no `42P10`; the `mux-webhook-events.ts` reasoning).
 *
 * ── NO RLS: A KNOWING DEVIATION, RECORDED ─────────────────────────────────────────────
 * Matching `internal_notes`, `proposal_share_links` and `conversations`: WorkOS + iron-session
 * means `auth.uid()` is always null, so a Supabase-shaped policy would be decoration. These
 * tables are reached only through the admin `db` client, from the bearer-verified inbound webhook,
 * its attachment job, the contact-send path (route mint) and the staff-gated reader; the boundary
 * is the application layer (ADR-1029 / ADR-1035).
 *
 * ── FOREIGN KEY NAMES ─────────────────────────────────────────────────────────────────
 * The generated `{table}_{column}_{target}_{column}_fk` name runs past Postgres's 63-character
 * identifier limit for four of these keys, and Postgres would silently truncate it. Those four are
 * declared with `foreignKey({ name })` so the stored name is the declared one.
 *
 * ── NO `relations()` BLOCK ────────────────────────────────────────────────────────────
 * A relational `with:` on attachments would hydrate `r2_key` and `provider_download_token` into
 * whatever reads it. The repositories join explicitly with narrow projections instead (the call
 * `internal_notes` makes for its author join).
 */

/**
 * email_reply_routes — the per-send Reply-To route.
 *
 * `project_request_id` is copied from the contact link's relationship at mint time; links carry
 * no request id of their own. CASCADE from both the request and the link: a route is meaningless
 * without either. `created_by_user_id` is the staffer who sent the email, NULL when the contact's
 * own link refresh re-sent it (no staff session on that path); SET NULL because the route is a
 * routing record, not an attribution record.
 */
export const emailReplyRoutes = pgTable(
  'email_reply_routes',
  {
    id: uuid('id').primaryKey().defaultRandom(),

    projectRequestId: uuid('project_request_id')
      .notNull()
      .references(() => projectRequests.id, { onDelete: 'cascade' }),

    // FK `email_reply_routes_proposal_share_link_fk` (CASCADE), declared below.
    proposalShareLinkId: uuid('proposal_share_link_id').notNull(),

    createdByUserId: uuid('created_by_user_id').references(() => users.id, {
      onDelete: 'set null',
    }),

    // SHA-256 hex of the lowercased raw token (`@balo/shared/inbound-email`). Never the token.
    tokenHash: text('token_hash').notNull(),

    ...timestamps,
    ...softDelete,
  },
  (t) => [
    foreignKey({
      columns: [t.proposalShareLinkId],
      foreignColumns: [proposalShareLinks.id],
      name: 'email_reply_routes_proposal_share_link_fk',
    }).onDelete('cascade'),
    // The ingest lookup. Non-partial: it must find the row whatever its state.
    uniqueIndex('email_reply_routes_token_hash_idx').on(t.tokenHash),
    index('email_reply_routes_project_request_idx').on(t.projectRequestId),
    index('email_reply_routes_proposal_share_link_idx').on(t.proposalShareLinkId),
    // FK index; also serves the ON DELETE SET NULL scan.
    index('email_reply_routes_created_by_idx').on(t.createdByUserId),
  ]
);

/**
 * inbound_email_replies — one client reply, filed on a request.
 *
 * `project_request_id` is the route's, copied at filing, so the staff read is one index range
 * with no join through routes. `email_reply_route_id` is NULLABLE with ON DELETE SET NULL: a reply
 * is client mail and must survive any hard delete of its route (the link, its relationship, or the
 * expert profile above them), keeping its request, so the reply outlives the route as a row with
 * no route. Deleting the request still removes routes and replies together through their own
 * cascades (pinned in `inbound-email-replies.integration.test.ts`).
 *
 * Idempotency: `(provider_message_id, email_reply_route_id)` is unique. Brevo retries a whole
 * batch on a timeout or 429, so the replay of a filed reply conflicts and files nothing. An email
 * addressed to several routes files once, on the first recipient that resolves to a live route;
 * the composite key makes a replay idempotent per route. Once a route is deleted its replies
 * carry a NULL route id, which the unique key treats as distinct; nothing can replay onto a
 * deleted route, so no replay is lost.
 *
 * `sender_address` is stored LOWERCASED by the caller; `@balo/db` never normalises input. `body`
 * is plain text (Brevo's extracted reply, else the raw text), length-capped by the caller.
 */
export const inboundEmailReplies = pgTable(
  'inbound_email_replies',
  {
    id: uuid('id').primaryKey().defaultRandom(),

    // FK `inbound_email_replies_route_fk` (SET NULL), declared below. NULL once the route is gone.
    emailReplyRouteId: uuid('email_reply_route_id'),

    // FK `inbound_email_replies_project_request_fk` (CASCADE), declared below.
    projectRequestId: uuid('project_request_id').notNull(),

    // Brevo's `MessageId`. `text`: the format is the vendor's.
    providerMessageId: text('provider_message_id').notNull(),

    senderAddress: text('sender_address').notNull(),
    senderName: text('sender_name'),
    senderClass: inboundEmailSenderClassEnum('sender_class').notNull(),
    status: inboundEmailReplyStatusEnum('status').notNull(),

    subject: text('subject'),
    body: text('body').notNull(),

    // Brevo's rspamd score, as received. NULL when the payload carried none.
    spamScore: real('spam_score'),

    // When the sender's mail client sent it (Brevo's `SentAtDate`). NULL when the payload carried
    // none or a value the filer rejected; `received_at` is when Balo filed it.
    sentAt: timestamp('sent_at', { withTimezone: true }),

    receivedAt: timestamp('received_at', { withTimezone: true }).defaultNow().notNull(),

    ...timestamps,
    ...softDelete,
  },
  (t) => [
    foreignKey({
      columns: [t.emailReplyRouteId],
      foreignColumns: [emailReplyRoutes.id],
      name: 'inbound_email_replies_route_fk',
    }).onDelete('set null'),
    foreignKey({
      columns: [t.projectRequestId],
      foreignColumns: [projectRequests.id],
      name: 'inbound_email_replies_project_request_fk',
    }).onDelete('cascade'),
    uniqueIndex('inbound_email_replies_message_route_idx').on(
      t.providerMessageId,
      t.emailReplyRouteId
    ),
    // The staff read: one request's replies, newest first.
    index('inbound_email_replies_request_received_idx').on(t.projectRequestId, t.receivedAt),
    // FK index for the SET NULL scan (the unique key above leads with the message id).
    index('inbound_email_replies_route_idx').on(t.emailReplyRouteId),
  ]
);

/**
 * inbound_email_attachments — one attachment of a filed reply.
 *
 * Inserted `pending` with Brevo's download token in the same transaction as the reply. The
 * attachment job moves it to `stored` (bytes copied into R2 under `r2_key`, `size_bytes` the real
 * size) or `failed`, by compare-and-set on `status = 'pending'`, clearing the token either way.
 * CASCADE from the reply.
 *
 * `r2_key` is set exactly when `status = 'stored'` (CHECK), so a stored row always names its
 * object and no other row names one. It is never projected to a client of the staff read; only
 * the presigned-download path reads it.
 */
export const inboundEmailAttachments = pgTable(
  'inbound_email_attachments',
  {
    id: uuid('id').primaryKey().defaultRandom(),

    // FK `inbound_email_attachments_reply_fk` (CASCADE), declared below.
    inboundEmailReplyId: uuid('inbound_email_reply_id').notNull(),

    // Sanitised and length-capped by the caller.
    fileName: text('file_name').notNull(),
    contentType: text('content_type').notNull(),

    // The size Brevo declared; `size_bytes` is the size actually stored (NULL until stored).
    declaredSizeBytes: integer('declared_size_bytes').notNull(),
    sizeBytes: integer('size_bytes'),

    status: inboundEmailAttachmentStatusEnum('status').notNull().default('pending'),

    // Brevo's attachment download token. A credential: NULL once the row leaves `pending`.
    providerDownloadToken: text('provider_download_token'),

    // `inbound-email/{replyId}/{attachmentId}`. Set exactly when stored.
    r2Key: text('r2_key'),

    ...timestamps,
    ...softDelete,
  },
  (t) => [
    foreignKey({
      columns: [t.inboundEmailReplyId],
      foreignColumns: [inboundEmailReplies.id],
      name: 'inbound_email_attachments_reply_fk',
    }).onDelete('cascade'),
    index('inbound_email_attachments_reply_idx').on(t.inboundEmailReplyId),
    uniqueIndex('inbound_email_attachments_r2_key_idx').on(t.r2Key),
    check(
      'inbound_email_attachments_r2_key_iff_stored',
      sql`(${t.status} = 'stored') = (${t.r2Key} IS NOT NULL)`
    ),
    check(
      'inbound_email_attachments_token_only_pending',
      sql`${t.status} = 'pending' OR ${t.providerDownloadToken} IS NULL`
    ),
    check('inbound_email_attachments_declared_size_nonneg', sql`${t.declaredSizeBytes} >= 0`),
    check(
      'inbound_email_attachments_size_nonneg',
      sql`${t.sizeBytes} IS NULL OR ${t.sizeBytes} >= 0`
    ),
  ]
);

// ── Type exports ───────────────────────────────────────────────────────

export type EmailReplyRoute = typeof emailReplyRoutes.$inferSelect;
export type NewEmailReplyRoute = typeof emailReplyRoutes.$inferInsert;

export type InboundEmailReply = typeof inboundEmailReplies.$inferSelect;
export type NewInboundEmailReply = typeof inboundEmailReplies.$inferInsert;

export type InboundEmailAttachment = typeof inboundEmailAttachments.$inferSelect;
export type NewInboundEmailAttachment = typeof inboundEmailAttachments.$inferInsert;

/** Who sent a reply (schema-derived — single source of truth). */
export type InboundEmailSenderClass = InboundEmailReply['senderClass'];

/** Whether a reply was filed normally or held as from an outside address. */
export type InboundEmailReplyStatus = InboundEmailReply['status'];

/** Where one attachment is in its copy into R2. */
export type InboundEmailAttachmentStatus = InboundEmailAttachment['status'];
