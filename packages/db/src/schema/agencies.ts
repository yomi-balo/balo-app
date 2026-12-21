import {
  pgTable,
  uuid,
  text,
  timestamp,
  index,
  uniqueIndex,
  type AnyPgColumn,
} from 'drizzle-orm/pg-core';
import { relations, sql } from 'drizzle-orm';
import {
  agencyRoleEnum,
  domainJoinModeEnum,
  membershipAuthorityEnum,
  joinMethodEnum,
} from './enums';
import { users } from './users';
import { expertProfiles } from './experts';
import { timestamps, softDelete } from './helpers';

export const agencies = pgTable('agencies', {
  id: uuid('id').primaryKey().defaultRandom(),

  name: text('name').notNull(),
  slug: text('slug').unique(),
  logoUrl: text('logo_url'),

  stripeConnectId: text('stripe_connect_id'),

  // BAL-345: domain auto-join governance — symmetric with `companies`. Built for
  // symmetry; the agency path has no v1 runtime trigger (forward-compat only).
  domainJoinMode: domainJoinModeEnum('domain_join_mode').notNull().default('auto'),
  membershipAuthority: membershipAuthorityEnum('membership_authority').notNull().default('balo'),

  ...timestamps,
});

export const agencyMembers = pgTable(
  'agency_members',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    agencyId: uuid('agency_id')
      .references(() => agencies.id)
      .notNull(),
    userId: uuid('user_id')
      .references(() => users.id)
      .notNull(),

    role: agencyRoleEnum('role').notNull().default('expert'),

    // BAL-345: how this membership originated (symmetric with company_members).
    joinMethod: joinMethodEnum('join_method').notNull().default('personal_workspace'),

    invitedById: uuid('invited_by_id').references(() => users.id),
    joinedAt: timestamp('joined_at', { withTimezone: true }).defaultNow().notNull(),

    // BAL-345: soft-delete + attribution (ADR-1030), symmetric with company_members.
    ...softDelete,
    // ON DELETE RESTRICT (not CASCADE/SET NULL). Safe in v1 ONLY because the escape
    // hatch is SELF-removal (deletedByUserId === the row's own userId), so on a
    // user hard-delete this column cascades away WITH the user. The first
    // ADMIN-removal path (a different actor as deleter) will require a delete-user
    // anonymization/null phase for this column before RESTRICT can be honoured.
    deletedByUserId: uuid('deleted_by_user_id').references(() => users.id, {
      onDelete: 'restrict',
    }),

    // The member's expert profile when the membership ENDED while that profile was linked to
    // this agency (ADR-1062). Written once, by `agencyDeparturesRepository.endAgencyMembership`;
    // null on live rows, on rows ended before this column existed, and when the person's profile
    // linked another agency (or none) at departure. The "Needs an expert" band reads it to admit
    // only the departed person's proposals made for this agency during this membership.
    // ON DELETE SET NULL: a profile hard-delete drops the band attribution, never the membership.
    // The `: AnyPgColumn` annotation breaks the agencies ⇄ experts type cycle
    // (`expert_profiles.agency_id` references `agencies.id`).
    departedExpertProfileId: uuid('departed_expert_profile_id').references(
      (): AnyPgColumn => expertProfiles.id,
      { onDelete: 'set null' }
    ),
  },
  (table) => [
    // PARTIAL on `deleted_at IS NULL` (BAL-345), symmetric with company_user_idx.
    uniqueIndex('agency_user_idx')
      .on(table.agencyId, table.userId)
      .where(sql`${table.deletedAt} IS NULL`),
    // BAL-356: exactly one LIVE owner per agency. Ownership is derived from the
    // role='owner' membership row (agencies has no owner column), so this partial
    // unique is the single-owner invariant and makes transferOwnership a role swap
    // (demote-then-promote) rather than membership churn. `'owner'` is an EXISTING
    // enum value → no ADD-VALUE/same-tx cast hazard; nothing writes role 'owner'
    // today (findOrCreateDomainMembership hardcodes 'expert'), so no live agency has
    // ≥2 owners — safe on a populated table.
    uniqueIndex('agency_owner_unique_idx')
      .on(table.agencyId)
      .where(sql`${table.role} = 'owner' AND ${table.deletedAt} IS NULL`),
    // BAL-701: per-user live-membership reads (`listLiveAgencyIds` runs on every dashboard
    // render). `agency_user_idx` leads with `agency_id`, so it cannot serve a `user_id` lookup.
    index('agency_members_user_live_idx')
      .on(table.userId)
      .where(sql`${table.deletedAt} IS NULL`),
    // Serves the band's departed-proposal lookup and the ON DELETE SET NULL scan.
    index('agency_members_departed_expert_profile_idx')
      .on(table.departedExpertProfileId)
      .where(sql`${table.departedExpertProfileId} IS NOT NULL`),
  ]
);

// Relations
export const agenciesRelations = relations(agencies, ({ many }) => ({
  members: many(agencyMembers),
}));

export const agencyMembersRelations = relations(agencyMembers, ({ one }) => ({
  agency: one(agencies, {
    fields: [agencyMembers.agencyId],
    references: [agencies.id],
  }),
  user: one(users, {
    fields: [agencyMembers.userId],
    references: [users.id],
  }),
}));

export type Agency = typeof agencies.$inferSelect;
export type NewAgency = typeof agencies.$inferInsert;
export type AgencyMember = typeof agencyMembers.$inferSelect;
