import { pgTable, uuid, text, index } from 'drizzle-orm/pg-core';
import type { ContactTopic as SharedContactTopic } from '@balo/shared/contact';
import { contactMessageTopicEnum } from './enums';
import { users } from './users';
import { timestamps, softDelete } from './helpers';

/**
 * contact_messages (BAL-717) — one row per message sent through the public contact form at
 * `/contact`. Written once by the web Server Action, then announced by the
 * `contact.message_submitted` event, which emails the contact inbox. The row is the record that
 * survives a failed publish; nothing reads it back yet.
 *
 * ⚠ PERSONAL DATA. `name`, `email`, `company` and `message` are typed by a member of the public.
 * There is no erasure or retention path yet; never log these columns.
 *
 * `email` is stored LOWERCASED by the caller — @balo/db never normalises input. `user_id` records
 * who was signed in when the message was sent and is never required; `ON DELETE SET NULL` keeps
 * the message when that account is removed.
 *
 * ── NO RLS — A KNOWING DEVIATION, RECORDED ────────────────────────────────────────────
 * No schema file in this package calls `.enableRLS()` or `pgPolicy()`: Balo authenticates with
 * WorkOS + iron-session, so `auth.uid()` is always null and every reader is the admin `db`
 * client (which bypasses RLS). Same deviation as `platform-settings.ts` and `admin-alerts.ts`.
 */
export const contactMessages = pgTable(
  'contact_messages',
  {
    id: uuid('id').primaryKey().defaultRandom(),

    topic: contactMessageTopicEnum('topic').notNull(),

    name: text('name').notNull(),

    /** Lowercased by the caller. */
    email: text('email').notNull(),

    /** Optional on the form; `null` when left blank. */
    company: text('company'),

    message: text('message').notNull(),

    /** The signed-in sender, when there was one. */
    userId: uuid('user_id').references(() => users.id, { onDelete: 'set null' }),

    ...timestamps,
    ...softDelete,
  },
  (t) => [index('contact_messages_user_id_idx').on(t.userId)]
);

/** The `contact_message_topic` labels, as a union. */
export type ContactMessageTopic = (typeof contactMessageTopicEnum.enumValues)[number];

// ── Type-agreement pin (BAL-717) ──────────────────────────────────────────
//
// ⚠ TWO DEFINITIONS OF ONE VOCABULARY, PINNED TO EACH OTHER AT COMPILE TIME — the
// `ExpertDeclineReasonAgreement` pattern in `schema/experts.ts`, and for the same reason:
// `@balo/shared` must not import `@balo/db` (a client component that value-imports `@balo/db`
// drags the `postgres` driver into the bundle and fails `next build`), so the client-safe
// `CONTACT_TOPICS` in `packages/shared/src/contact/index.ts` cannot import this union. This makes
// a drift between the two a TYPE ERROR. `never` is a build failure — the assignment below is what
// gives `tsc` a reason to evaluate the alias at all.
type ExactContactTopic<A, B> = [A] extends [B] ? ([B] extends [A] ? true : never) : never;

/** Compile-time proof the schema-derived union and `@balo/shared`'s agree. */
export type ContactMessageTopicAgreement = ExactContactTopic<
  ContactMessageTopic,
  SharedContactTopic
>;

export const contactMessageTopicAgreement: ContactMessageTopicAgreement = true;

export type ContactMessage = typeof contactMessages.$inferSelect;
export type NewContactMessage = typeof contactMessages.$inferInsert;
