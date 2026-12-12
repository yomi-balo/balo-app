import { pgTable, uuid, text, integer, timestamp, index, uniqueIndex } from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';
import { companyRoleEnum, partyTypeEnum } from './enums';
import { users } from './users';
import { timestamps, softDelete } from './helpers';

/**
 * party_invites (BAL-689 / ADR-1039) — an owner or admin (`MANAGE_MEMBERS`) of a company or
 * agency invites an address on one of the party's own live domains. A company invite is
 * accepted into a `company_members` row (`join_method = 'invite'`); an agency invite creates
 * no membership and clears by derivation once the address becomes a live member by applying.
 *
 * `partyId` is POLYMORPHIC (points at `companies.id` OR `agencies.id` by `partyType`) — no SQL
 * FK is possible with two targets; integrity is enforced app-side, mirroring `party_domains`
 * and `party_join_requests`.
 *
 * `email` is stored LOWERCASED by the caller (the `expert_referral_invites.email` precedent);
 * the partial unique index and every lookup match the already-canonical value.
 *
 * Lifecycle, with no status column:
 *   · waiting   — `deleted_at IS NULL AND accepted_at IS NULL AND expires_at > now()`
 *   · expired   — the same but `expires_at <= now()`; a re-send REVIVES the row in place
 *                 (the repository's ON CONFLICT DO UPDATE is gated on `expires_at <= now`)
 *   · accepted  — `accepted_at` set; outside the unique index, so a later re-invite of the
 *                 same address (say, after the member was removed) inserts a fresh row
 *   · cancelled — soft-deleted (`deleted_at` set); also outside the unique index
 *
 * `send_count = 0` means the invite was written but never sent: staff client setup (BAL-693)
 * stages the contact's invite before any proposal exists, and BAL-694's send is what first
 * increments it and sends the email.
 *
 * FK onDelete rationale: `invitedByUserId` RESTRICT — the inviter is the row's attribution
 * and the email's "invited by" (the `meeting_guests.invited_by_id` precedent). The acceptor
 * (`acceptedByUserId`) is nullable + SET NULL: hard-deleting the person who accepted must not
 * be blocked, and the immutable `audit_events` ledger already records who joined.
 *
 * ── NO RLS — A KNOWING DEVIATION, RECORDED ────────────────────────────────────────────
 * NOT ONE schema file in this package CALLS `.enableRLS()` or `pgPolicy()`. Balo
 * authenticates with WorkOS + iron-session, so `auth.uid()` is always null and a
 * Supabase-shaped policy would be decoration; every reader is the admin `db` client (which
 * bypasses RLS anyway) and the boundary is the application layer (ADR-1029 — every send,
 * resend and cancel gates on the MEMBERSHIP capability `manage_members`, and accept matches
 * the signed-in user's verified email). ⚠ This is a conscious deviation from the
 * `drizzle-schema` skill, which lists "Forgetting RLS on new tables" under What NOT to Do —
 * flagged in the PR body, as `admin-alerts.ts`, `representations.ts` and `internal-notes.ts` do.
 *
 * ── NO `relations()` BLOCK ────────────────────────────────────────────────────────────
 * Nothing needs a relational `with:`, and a hydration of `users` for the inviter would pull
 * `workos_id` and the full PII row. Readers LEFT JOIN an aliased `users` with an explicit
 * first/last-name projection instead.
 */
export const partyInvites = pgTable(
  'party_invites',
  {
    id: uuid('id').primaryKey().defaultRandom(),

    // POLYMORPHIC party ref — points at companies.id OR agencies.id by partyType.
    partyType: partyTypeEnum('party_type').notNull(),
    partyId: uuid('party_id').notNull(),

    /** The invited address, LOWERCASED by the caller. */
    email: text('email').notNull(),

    /** Who sent the invite (a re-send after expiry records the new sender). */
    invitedByUserId: uuid('invited_by_user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),

    /** The latest send or resend — the "sent {date}" the admin list shows. */
    lastSentAt: timestamp('last_sent_at', { withTimezone: true }).defaultNow().notNull(),

    /** How many times the invite went out: 1 on create, +1 per resend or revive; 0 = staged, never sent. */
    sendCount: integer('send_count').notNull().default(1),

    /**
     * NO SQL DEFAULT: every writer sets it from `partyInviteExpiresAt` (`@balo/shared/parties`),
     * the one place the invite TTL is defined.
     */
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),

    /** NULL ⇒ not accepted. Stamped in the same transaction that inserts the membership. */
    acceptedAt: timestamp('accepted_at', { withTimezone: true }),
    acceptedByUserId: uuid('accepted_by_user_id').references(() => users.id, {
      onDelete: 'set null',
    }),

    /** The invitee's name and title when staff set the contact up (BAL-693); NULL otherwise. */
    firstName: text('first_name'),
    lastName: text('last_name'),
    jobTitle: text('job_title'),

    /**
     * NULL = member; only staff client setup writes 'owner' (BAL-693); accept honours it
     * (BAL-694), so the contact joins as the company's owner.
     */
    grantsRole: companyRoleEnum('grants_role'),

    ...timestamps,
    // Cancel soft-deletes; the actor is on the `party_invite.cancelled` audit row.
    ...softDelete,
  },
  (t) => [
    // ≤1 LIVE, UNACCEPTED invite per (party, address). The predicate MUST include both
    // `deleted_at IS NULL` and `accepted_at IS NULL` so a cancelled or accepted row frees the
    // slot; every ON CONFLICT arbiter in the repository restates this predicate EXACTLY.
    uniqueIndex('party_invites_live_unique_idx')
      .on(t.partyType, t.partyId, t.email)
      .where(sql`${t.deletedAt} IS NULL AND ${t.acceptedAt} IS NULL`),
    // The admin list ("waiting for this party").
    index('party_invites_party_idx').on(t.partyType, t.partyId),
    // The onboarding lookup ("is there a waiting invite for my address?").
    index('party_invites_email_idx').on(t.email),
    index('party_invites_invited_by_idx').on(t.invitedByUserId),
    index('party_invites_accepted_by_idx').on(t.acceptedByUserId),
  ]
);

// ── Type exports ───────────────────────────────────────────────────────

export type PartyInvite = typeof partyInvites.$inferSelect;
export type NewPartyInvite = typeof partyInvites.$inferInsert;
