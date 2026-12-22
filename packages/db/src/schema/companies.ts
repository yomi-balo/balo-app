import {
  pgTable,
  uuid,
  char,
  text,
  boolean,
  timestamp,
  index,
  uniqueIndex,
  type AnyPgColumn,
} from 'drizzle-orm/pg-core';
import { relations, sql } from 'drizzle-orm';
import {
  billingEmailSourceEnum,
  companyRoleEnum,
  domainJoinModeEnum,
  membershipAuthorityEnum,
  joinMethodEnum,
} from './enums';
import { users } from './users';
import { industries } from './industries';
import { timestamps, softDelete } from './helpers';

export const companies = pgTable(
  'companies',
  {
    id: uuid('id').primaryKey().defaultRandom(),

    name: text('name').notNull(),
    slug: text('slug').unique(),
    logoUrl: text('logo_url'),
    domain: text('domain'),

    // ADR-1066 — the client company's country (ISO 3166-1 alpha-2, the `BILLING_COUNTRIES`
    // codes), the input to its tax preview. NULL until set: a personal workspace starts
    // without one and onboarding, staff setup, settings or billing capture fills it. Where
    // `company_billing_details.country_code` exists it WINS over this column; billing
    // capture only fills this one while it is still NULL, and never overwrites it.
    // No CHECK and no index: the settings, onboarding and staff-setup writes validate against
    // `BILLING_COUNTRIES` server-side, while the billing-details fill copies the billing code
    // as saved (shape-checked only). Every write is keyed by the primary key, and the only
    // read that filters on it is the one-off country backfill, which drives from
    // `company_billing_details`.
    countryCode: char('country_code', { length: 2 }),

    isPersonal: boolean('is_personal').default(true).notNull(),

    // BAL-628 — the company's industry, shown on a review when the company name is not.
    // `restrict`: an industry is retired with `industries.is_active = false`, never deleted,
    // and every read joins on `is_active` so a retired industry drops out of the attribution.
    // The writer arrives with the admin ticket (BAL-630); BAL-628 only reads it.
    industryId: uuid('industry_id').references(() => industries.id, { onDelete: 'restrict' }),

    // BAL-628 — the company-level "don't show our name on reviews" switch (ADR-1030 pair).
    // While set, `applyReview` forces `reviews.show_company = false` and a public read must
    // not name the company. `set null` for the same reason as `billing_email_set_by_user_id`
    // below, including the load-bearing `: AnyPgColumn` annotation. No CHECK pairs the two
    // columns: a user hard-delete nulls the actor while the timestamp stays.
    reviewNameHiddenAt: timestamp('review_name_hidden_at', { withTimezone: true }),
    reviewNameHiddenByUserId: uuid('review_name_hidden_by_user_id').references(
      (): AnyPgColumn => users.id,
      { onDelete: 'set null' }
    ),

    // BAL-719 / ADR-1066 amendment — staff mark a whole company as buying work for a team in
    // Australia, so every project's tax lock applies it. It reaches `lockRequestTaxTx` only
    // through `effectiveDeliveredToAustralia` (`@balo/shared/tax`). The by/at pair records the
    // latest change, so a clear keeps the clearing actor. No CHECK pairs them: a user
    // hard-delete nulls the actor while the timestamp stays.
    deliveredToAustralia: boolean('delivered_to_australia').notNull().default(false),
    deliveredToAustraliaSetByUserId: uuid('delivered_to_australia_set_by_user_id').references(
      (): AnyPgColumn => users.id,
      { onDelete: 'set null' }
    ),
    deliveredToAustraliaSetAt: timestamp('delivered_to_australia_set_at', { withTimezone: true }),

    // BAL-522 — the company's billing email, mirrored onto the Stripe Customer.
    //
    // The credit wallet is COMPANY-scoped, so the Stripe Customer is the COMPANY'S billing
    // record, not any one member's — which is why the address lives here and not on `users`.
    // NULL until the first purchase seeds it from the purchaser (`ensureCustomer`); after that
    // a MANAGE_BILLING holder may CHANGE it from /settings/billing, but it is never blankable
    // (there is no path back to NULL).
    //
    // `credit_balance` and `stripe_customer_id` were DROPPED here in the same migration (0084):
    // the balance lives on `credit_wallets.balance_minor` (ADR-1040) and the mandate customer
    // on `credit_wallets.stripe_customer_id`. Neither had a production reader.
    //
    // ⚠ DISTINCT FROM `company_billing_details.billing_email` (schema/company-billing.ts),
    // which is the INVOICE/legal record captured at the project kickoff `client_billing` gate
    // (NOT NULL, alongside legal name / country / tax id / address, written only by the
    // kickoff Server Action). THIS column is the STRIPE CUSTOMER's address on the credit
    // money path — seeded automatically at the first top-up, no legal record required. The two
    // are written by different flows and may legitimately differ; neither reads the other.
    billingEmail: text('billing_email'),
    billingEmailSource: billingEmailSourceEnum('billing_email_source'),
    // ADR-1030: no bare timestamp without its `_by_user_id`.
    // ON DELETE SET NULL (not RESTRICT like company_members.deleted_by_user_id, whose RESTRICT
    // is only safe because that column records a SELF-removal). Any MANAGE_BILLING holder may
    // set this, so a user hard-delete must not be blocked by a billing-email attribution; the
    // provenance line already degrades to a date-only form when the name cannot be resolved.
    //
    // ⚠ The `: AnyPgColumn` return annotation is LOAD-BEARING, not decoration. `users` already
    // references `companies.id` (`active_company_id`, BAL-494), so this FK closes a
    // companies ⇄ users type cycle and tsc falls back to `any` for BOTH tables (TS7022/TS7024)
    // without it. Drizzle's documented escape hatch for a circular/self reference.
    billingEmailSetByUserId: uuid('billing_email_set_by_user_id').references(
      (): AnyPgColumn => users.id,
      { onDelete: 'set null' }
    ),
    billingEmailSetAt: timestamp('billing_email_set_at', { withTimezone: true }),

    // BAL-345: domain auto-join governance. `domainJoinMode` = auto | request | off;
    // `membershipAuthority` = balo (the engine governs) | directory (engine stands
    // down). NOT NULL + DEFAULT → existing rows backfill to 'auto'/'balo' in one
    // statement (PG fast-path, no rewrite).
    domainJoinMode: domainJoinModeEnum('domain_join_mode').notNull().default('auto'),
    membershipAuthority: membershipAuthorityEnum('membership_authority').notNull().default('balo'),

    ...timestamps,
  },
  (table) => [
    // FK index (drizzle-schema skill: "indexes on all foreign key columns"). Also the read
    // behind the ON DELETE SET NULL sweep when an attributed user is hard-deleted.
    index('companies_billing_email_set_by_user_id_idx').on(table.billingEmailSetByUserId),
    // BAL-628 FK indexes. The industry one also serves the `restrict` check on an
    // industry delete; the hidden-by one serves the ON DELETE SET NULL sweep.
    index('companies_industry_id_idx').on(table.industryId),
    index('companies_review_name_hidden_by_user_id_idx').on(table.reviewNameHiddenByUserId),
    // BAL-719 FK index, for the same ON DELETE SET NULL sweep.
    index('companies_delivered_to_australia_set_by_user_id_idx').on(
      table.deliveredToAustraliaSetByUserId
    ),
  ]
);

export const companyMembers = pgTable(
  'company_members',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companyId: uuid('company_id')
      .references(() => companies.id)
      .notNull(),
    // BAL-345: the global `.unique()` on userId was DROPPED (removes constraint
    // `company_members_user_id_unique`). A user may now hold more than one live
    // membership (e.g. their personal workspace + a domain-matched shared org). The
    // partial composite unique index below (deleted_at IS NULL) enforces "≤1 LIVE
    // membership per (company, user)".
    userId: uuid('user_id')
      .references(() => users.id)
      .notNull(),

    role: companyRoleEnum('role').notNull().default('member'),

    // BAL-345: how this membership originated. Default 'personal_workspace'
    // backfills every existing row (the only current writer is
    // createWithWorkspace, which always creates a personal-workspace owner).
    joinMethod: joinMethodEnum('join_method').notNull().default('personal_workspace'),

    invitedById: uuid('invited_by_id').references(() => users.id),
    joinedAt: timestamp('joined_at', { withTimezone: true }).defaultNow().notNull(),

    // BAL-345: soft-delete + attribution (ADR-1030 actor+timestamp pairing). The
    // escape hatch soft-removes a domain_match membership rather than hard-deleting.
    // `deletedByUserId` RESTRICT mirrors party_domains — the deleting actor is never
    // hard-removed.
    ...softDelete,
    // ON DELETE RESTRICT (not CASCADE/SET NULL). Safe in v1 ONLY because the escape
    // hatch is SELF-removal (deletedByUserId === the row's own userId), so on a
    // user hard-delete this column cascades away WITH the user. The first
    // ADMIN-removal path (a different actor as deleter) will require a delete-user
    // anonymization/null phase for this column before RESTRICT can be honoured.
    deletedByUserId: uuid('deleted_by_user_id').references(() => users.id, {
      onDelete: 'restrict',
    }),
  },
  (table) => [
    // PARTIAL on `deleted_at IS NULL` (BAL-345): "≤1 LIVE membership per
    // (company, user)". A soft-removed membership frees the slot so a later
    // re-join can INSERT ... ON CONFLICT DO NOTHING against this exact predicate.
    // Load-bearing — a non-partial unique would break re-create after soft-delete.
    uniqueIndex('company_user_idx')
      .on(table.companyId, table.userId)
      .where(sql`${table.deletedAt} IS NULL`),
    // BAL-691: at most one LIVE owner per company, symmetric with `agency_owner_unique_idx`.
    // Ownership is derived from the role='owner' membership row (companies has no owner
    // column), so this partial unique is the single-owner invariant and makes
    // `transferOwnership` a role swap (demote, then promote in a separate statement; Postgres
    // checks a non-deferrable unique index row by row, not at statement end) rather than
    // membership churn. A company with NO live owner is allowed. `'owner'` is
    // an existing enum value, so there is no ADD-VALUE/same-tx cast hazard. The only writers of
    // an owner row are a new personal workspace and the owner invite, which grants `owner` only
    // to a company with none, so no live company has two owners — safe on a populated table.
    uniqueIndex('company_owner_unique_idx')
      .on(table.companyId)
      .where(sql`${table.role} = 'owner' AND ${table.deletedAt} IS NULL`),
  ]
);

// Relations
export const companiesRelations = relations(companies, ({ many }) => ({
  members: many(companyMembers),
}));

export const companyMembersRelations = relations(companyMembers, ({ one }) => ({
  company: one(companies, {
    fields: [companyMembers.companyId],
    references: [companies.id],
  }),
  user: one(users, {
    fields: [companyMembers.userId],
    references: [users.id],
  }),
}));

export type Company = typeof companies.$inferSelect;
export type NewCompany = typeof companies.$inferInsert;
export type CompanyMember = typeof companyMembers.$inferSelect;
