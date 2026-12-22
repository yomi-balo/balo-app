import { eq, and, asc, inArray, isNull } from 'drizzle-orm';
import { CAPABILITIES, roleHasCapability } from '@balo/shared/authz';
import { db } from '../client';
import {
  companies,
  companyBillingDetails,
  companyMembers,
  industries,
  users,
  type Company,
  type User,
} from '../schema';
import type { DbExecutor } from './_shared/db-executor';
import { auditEventsRepository } from './audit-events';
import { partyDomainsRepository } from './party-domains';
import {
  assignCompanyOwnerInTx,
  partyMembershipsRepository,
  transferPartyOwnershipInTx,
  type AssignCompanyOwnerInput,
  type AssignOwnerResult,
  type TransferOwnershipResult,
} from './party-memberships';

/**
 * Outcome of a join-mode write (BAL-347). `changed` is false when the requested mode
 * already matches (no write, no audit, no analytics) — the caller skips the emit.
 */
export interface SetJoinModeResult {
  previous: Company['domainJoinMode'];
  next: Company['domainJoinMode'];
  changed: boolean;
}

/**
 * BAL-369 / ADR-1038 — input for `promoteToOrganization`. `name` is pre-validated by
 * `companyNameSchema` in the caller; `domain` is caller-extracted via
 * `extractEmailDomain` (already normalised — the repo re-normalises defensively via
 * `capture`).
 */
export interface PromoteToOrganizationInput {
  companyId: string;
  name: string;
  domain: string;
  /** BAL-712 — the company's country, chosen at the same onboarding step. */
  countryCode: string;
  actorUserId: string;
}

/** BAL-712 — input for an onboarding rename that also sets the company's country. */
export interface UpdateNameAndCountryInput {
  name: string;
  countryCode: string;
}

/** BAL-712 — input for a post-onboarding country change (settings, the proposal prompt). */
export interface SetCompanyCountryInput {
  companyId: string;
  countryCode: string;
  actorUserId: string;
  /** The impersonating staff member's id, recorded in the audit metadata when set. */
  impersonatorUserId?: string | null;
}

/**
 * BAL-712 — the outcome of a country change. `unchanged` is the `setDomainJoinMode` no-op
 * posture (no write, no audit); `from` is null when the company had no country yet.
 */
export type SetCompanyCountryResult =
  | { outcome: 'changed'; from: string | null; to: string }
  | { outcome: 'unchanged' }
  | { outcome: 'company_not_found' };

/** BAL-712 — a company with no country whose billing details name one (the D9 backfill). */
export interface CountryBackfillCandidate {
  companyId: string;
  billingCountryCode: string;
}

const COUNTRY_CODE_PATTERN = /^[A-Z]{2}$/;

/**
 * BAL-712 — structural backstop for every `companies.country_code` writer. Callers validate
 * against `BILLING_COUNTRIES` (the real check); this only refuses a value that would corrupt
 * the `char(2)` column, such as `''` (padded to two spaces) or a lowercase code, so the
 * invariant does not depend on one caller's schema. Same posture as `setBillingEmail`'s
 * non-empty guard.
 */
export function assertCompanyCountryCode(countryCode: string): void {
  if (!COUNTRY_CODE_PATTERN.test(countryCode)) {
    throw new Error(`countryCode must be an uppercase ISO 3166-1 alpha-2 code: "${countryCode}"`);
  }
}

/**
 * BAL-494 — the PROJECTED batch company read used to hydrate workspace entries.
 * Exactly the three fields a workspace needs; deliberately no `logoUrl` (the
 * workspace list is sealed into the ~4 KB `balo_session` cookie), and never the
 * billing columns.
 */
export interface CompanySummary {
  id: string;
  name: string;
  isPersonal: boolean;
}

/**
 * BAL-522 — the BILLING-IDENTITY projection of ONE company. See
 * {@link companiesRepository.findBillingIdentityById} for why it is a third projection on this
 * table rather than a widening of either existing one.
 */
export interface CompanyBillingIdentity {
  id: string;
  /** → `customers.update({ name })`. */
  name: string;
  /** → the `company_is_personal` property on both analytics events. */
  isPersonal: boolean;
  /** NULL ⇒ the seed condition is met. → `customers.update({ email })`. */
  billingEmail: string | null;
  /** → the provenance line's verb, and `previous_source` on `billing_email_updated`. */
  billingEmailSource: 'seeded' | 'set' | null;
  /** → the provenance line's attributed person + their membership-liveness lookup. */
  billingEmailSetByUserId: string | null;
  /** → the provenance line's date, and `days_since_set` on `billing_email_updated`. */
  billingEmailSetAt: Date | null;
}

/**
 * BAL-628 — what a review needs to know about the client company: whether its name may be
 * shown (`isCompanyNameAllowedOnReviews` reads `isPersonal` + `reviewNameHiddenAt`) and the
 * fallback industry. See {@link companiesRepository.findReviewAttributionById}.
 */
export interface CompanyReviewAttribution {
  name: string;
  isPersonal: boolean;
  reviewNameHiddenAt: Date | null;
  /** The company's industry name, or `null` when unset or the industry is inactive. */
  industryName: string | null;
}

/**
 * BAL-630 — the STAFF projection of one company for `/admin/companies/[companyId]`. See
 * {@link companiesRepository.findAdminDetailsById}. Unlike {@link CompanyReviewAttribution},
 * a retired industry is still returned (with `industryIsActive: false`) so staff can see it.
 */
export interface CompanyAdminDetails {
  id: string;
  name: string;
  isPersonal: boolean;
  industryId: string | null;
  /** The current industry's name, active or retired; `null` when none is set. */
  industryName: string | null;
  /** `null` when no industry is set. */
  industryIsActive: boolean | null;
  reviewNameHiddenAt: Date | null;
  /** BAL-719 — the company-wide "team in Australia" flag and when it last changed. */
  deliveredToAustralia: boolean;
  deliveredToAustraliaSetAt: Date | null;
}

/** BAL-630 — input for a staff industry change. `industryId: null` clears it. */
export interface SetCompanyIndustryInput {
  companyId: string;
  industryId: string | null;
  actorUserId: string;
}

/**
 * BAL-630 — the outcome of a staff industry change. `unchanged` is the `setDomainJoinMode`
 * no-op posture (no write, no audit); `industry_unavailable` means the target industry is
 * unknown or retired, and nothing was written.
 */
export type SetCompanyIndustryResult =
  | {
      outcome: 'changed';
      companyName: string;
      from: string | null;
      to: string | null;
      toName: string | null;
    }
  | { outcome: 'unchanged'; companyName: string }
  | { outcome: 'company_not_found' }
  | { outcome: 'industry_unavailable' };

/** BAL-630 — input for the staff "hide this company's name on reviews" switch. */
export interface SetCompanyReviewNameHiddenInput {
  companyId: string;
  hidden: boolean;
  actorUserId: string;
}

/**
 * BAL-630 — the outcome of the review-name switch. `personal_workspace` is refused with no
 * write: a personal company's name never appears on a review anyway
 * (`isCompanyNameAllowedOnReviews`).
 */
export type SetCompanyReviewNameHiddenResult =
  | { outcome: 'changed' | 'unchanged'; companyName: string; hidden: boolean }
  | { outcome: 'personal_workspace'; companyName: string }
  | { outcome: 'company_not_found' };

/** BAL-719 — input for the staff company-wide "team in Australia" flag. */
export interface SetCompanyDeliveredToAustraliaInput {
  companyId: string;
  deliveredToAustralia: boolean;
  actorUserId: string;
  /** Why staff made the change; stored on the audit row. The caller validates it. */
  reason: string;
}

export type SetCompanyDeliveredToAustraliaResult =
  | { outcome: 'changed' | 'unchanged'; companyName: string; deliveredToAustralia: boolean }
  | { outcome: 'company_not_found' };

/** BAL-522 — input for the first-purchase seed of `companies.billing_email`. */
export interface SeedBillingEmailInput {
  companyId: string;
  /** The actor's own account email, already resolved by the caller. */
  email: string;
  actorUserId: string;
}

/**
 * BAL-522 — total and explicit: every non-throwing outcome names the EFFECTIVE billing email,
 * so the caller's Stripe identity sync always knows what address (if any) to carry.
 */
export type SeedBillingEmailResult =
  | { seeded: true; billingEmail: string; auditEventId: string }
  | { seeded: false; reason: 'already_set'; billingEmail: string }
  | { seeded: false; reason: 'no_capability'; billingEmail: null }
  | { seeded: false; reason: 'company_not_found'; billingEmail: null };

/** BAL-522 — input for an explicit billing-email change from /settings/billing. */
export interface SetBillingEmailInput {
  companyId: string;
  /** Pre-validated by the route's zod schema (trimmed, non-empty, RFC-shaped, ≤254). */
  billingEmail: string;
  actorUserId: string;
}

/**
 * BAL-522 — the outcome of an explicit billing-email change. `unchanged` is the
 * `setDomainJoinMode` no-op posture (no write, no audit, no notification, no analytics);
 * `forbidden` is the TRANSACTIONAL capability gate, distinct from the route's own 403.
 */
export type SetBillingEmailResult =
  | {
      outcome: 'changed';
      company: { name: string; isPersonal: boolean };
      billingEmail: string;
      setAt: Date;
      previousEmail: string | null;
      previousSource: 'seeded' | 'set' | null;
      previousSetAt: Date | null;
      auditEventId: string;
    }
  | {
      outcome: 'unchanged';
      company: { name: string; isPersonal: boolean };
      billingEmail: string;
      setAt: Date | null;
    }
  | { outcome: 'forbidden' }
  | { outcome: 'not_found' };

/**
 * Discriminated result — no thrown control-flow error (deviates deliberately from the
 * agency axis's `AgencyDomainCaptureConflictError`, see the note on the method):
 *  - 'promoted'                    → company flipped to a typed org + domain claimed
 *  - 'domain_conflict_same_type'   → another live COMPANY owns the domain → caller stays
 *                                    PERSONAL (non-blocked); the live owner keeps the domain.
 *                                    Retry is futile (that owner never disappears), so this is
 *                                    NOT retryable — the paths back are JOIN or Balo staff
 *                                    reassignment (BAL-594).
 *  - 'domain_conflict_other_type'  → a live AGENCY owns the domain → caller stays personal.
 *  - 'domain_conflict_retryable'   → transient race: the slot was freed mid-op (concurrent
 *                                    soft-delete), so a retry legitimately re-attempts the claim.
 */
export type PromoteToOrganizationResult =
  | { outcome: 'promoted'; company: Company }
  | { outcome: 'domain_conflict_same_type' }
  | { outcome: 'domain_conflict_other_type' }
  | { outcome: 'domain_conflict_retryable' };

/** BAL-691 — input for a staff transfer of a company's ownership. */
export interface CompanyTransferOwnershipInput {
  companyId: string;
  /** The owner the caller rendered; a different live owner makes the transfer `stale_owner`. */
  fromUserId: string;
  toUserId: string;
  actorUserId: string;
  /** Why staff made the change; stored on the audit row. */
  reason: string;
}

export const companiesRepository = {
  findById: async (id: string): Promise<Company | undefined> => {
    return db.query.companies.findFirst({
      where: eq(companies.id, id),
    });
  },

  /**
   * DISPLAY-ONLY hydration of ONE company (BAL-388) — `id` + `name`, and nothing else.
   * `findById` returns the whole row (billing details, domain, join mode), which has no place
   * on a counterparty-facing render path. Same posture as `usersRepository.findDisplayById`.
   */
  findNameById: async (id: string): Promise<{ id: string; name: string } | undefined> => {
    const [row] = await db
      .select({ id: companies.id, name: companies.name })
      .from(companies)
      .where(eq(companies.id, id))
      .limit(1);
    return row;
  },

  /**
   * BAL-494 — BATCH projected hydration of `id` / `name` / `isPersonal` for a set of
   * company ids. The batch counterpart of {@link companiesRepository.findNameById}
   * (there is no other batch company read today), added for the workspace derivation's
   * representation arm, which knows only company ids.
   *
   * ⚠ EXPLICIT PROJECTION ONLY — never a full row. The result is destined for the
   * `balo_session` cookie, and `findById` would carry `billingEmail`, `domain` and the
   * join-mode governance columns with it (the shape of memory
   * `reference_drizzle_with_hydration_leaks_secrets`). Concealment is enforced by what the
   * row CAN hold, not by remembering to omit downstream.
   *
   * Empty input short-circuits to `[]` WITHOUT touching the DB — an empty `inArray` is a
   * SQL error, and this is the steady-state case in production (BAL-313 shipped
   * `representations` with no writer, so the id set is always empty today).
   *
   * Unknown ids are simply absent from the result. Ordered `name asc, id asc` so the
   * caller's workspace list is deterministic.
   *
   * NOTE: no `deleted_at` guard — the `companies` table has NO such column (see
   * schema/companies.ts; same note as `updateNameAndCountry` / `promoteToOrganization`).
   * A hard delete is the only removal path this table admits.
   */
  findSummariesByIds: async (ids: readonly string[]): Promise<CompanySummary[]> => {
    if (ids.length === 0) return [];
    return db
      .select({ id: companies.id, name: companies.name, isPersonal: companies.isPersonal })
      .from(companies)
      .where(inArray(companies.id, [...ids]))
      .orderBy(asc(companies.name), asc(companies.id));
  },

  /**
   * BAL-522 — the BILLING-IDENTITY projection of ONE company. The THIRD projection on this
   * table (alongside `findNameById`'s display pair and `findSummariesByIds`' batch triple),
   * deliberately NOT a widening of either: `findNameById` is a counterparty-facing DISPLAY
   * read with 11 callers and a pinned two-key shape, and a billing address has no business
   * on it (`project-engagements.integration.test.ts` pins that shape).
   *
   * Two consumers, one projection: `ensureCustomer` (apps/api — the Stripe identity sync +
   * the seed condition) and `loadBillingSettingsWallet` (apps/web — the settings read).
   *
   * NOTE: no `deleted_at` guard — `companies` has NO such column (see schema/companies.ts,
   * same note as `findSummariesByIds` / `updateNameAndCountry`). A not-found returns
   * `undefined`; that is the only liveness check this table admits.
   */
  findBillingIdentityById: async (id: string): Promise<CompanyBillingIdentity | undefined> => {
    const [row] = await db
      .select({
        id: companies.id,
        name: companies.name,
        isPersonal: companies.isPersonal,
        billingEmail: companies.billingEmail,
        billingEmailSource: companies.billingEmailSource,
        billingEmailSetByUserId: companies.billingEmailSetByUserId,
        billingEmailSetAt: companies.billingEmailSetAt,
      })
      .from(companies)
      .where(eq(companies.id, id))
      .limit(1);
    return row;
  },

  /**
   * BAL-628 — the REVIEW-ATTRIBUTION projection of ONE company: its name, the two facts that
   * decide whether that name may appear on a review, and its industry. Read by the review
   * write path (to force `show_company` off server-side) and by both capture surfaces.
   *
   * A fourth projection on this table rather than a widening of an existing one, for the
   * reason {@link companiesRepository.findBillingIdentityById} gives.
   *
   * ⚠ THE INDUSTRY JOIN CARRIES `is_active` IN THE `ON`, not the `WHERE`: a retired industry
   * must drop out of the attribution (fail closed, never infer), not drop the company row.
   *
   * NOTE: no `deleted_at` guard on `companies` — the table has NO such column (same note as
   * `findBillingIdentityById`). `industries` has none either.
   */
  findReviewAttributionById: async (id: string): Promise<CompanyReviewAttribution | undefined> => {
    const [row] = await db
      .select({
        name: companies.name,
        isPersonal: companies.isPersonal,
        reviewNameHiddenAt: companies.reviewNameHiddenAt,
        industryName: industries.name,
      })
      .from(companies)
      .leftJoin(
        industries,
        and(eq(industries.id, companies.industryId), eq(industries.isActive, true))
      )
      .where(eq(companies.id, id))
      .limit(1);
    return row;
  },

  /**
   * BAL-630 — the STAFF projection of ONE company: its name, whether it is personal, its
   * current industry, the review-name hide stamp and the "team in Australia" flag. Read by
   * `/admin/companies/[companyId]`.
   *
   * ⚠ THE INDUSTRY JOIN HAS NO `is_active` FILTER, unlike `findReviewAttributionById`: staff
   * must see that the current industry is retired (`industryIsActive: false`), where a review
   * must not show it.
   *
   * NOTE: no `deleted_at` guard — `companies` has no such column, nor does `industries`.
   */
  findAdminDetailsById: async (id: string): Promise<CompanyAdminDetails | undefined> => {
    const [row] = await db
      .select({
        id: companies.id,
        name: companies.name,
        isPersonal: companies.isPersonal,
        industryId: companies.industryId,
        industryName: industries.name,
        industryIsActive: industries.isActive,
        reviewNameHiddenAt: companies.reviewNameHiddenAt,
        deliveredToAustralia: companies.deliveredToAustralia,
        deliveredToAustraliaSetAt: companies.deliveredToAustraliaSetAt,
      })
      .from(companies)
      .leftJoin(industries, eq(industries.id, companies.industryId))
      .where(eq(companies.id, id))
      .limit(1);
    return row;
  },

  findBySlug: async (slug: string): Promise<Company | undefined> => {
    return db.query.companies.findFirst({
      where: eq(companies.slug, slug),
    });
  },

  findWithMembers: async (id: string) => {
    return db.query.companies.findFirst({
      where: eq(companies.id, id),
      with: {
        members: {
          with: { user: true },
        },
      },
    });
  },

  /**
   * Get user's company (for session).
   *
   * BAL-345: with the global unique on `company_members.userId` dropped a user may
   * hold >1 live membership, so this must exclude soft-removed rows and order
   * deterministically `[role, joinedAt, id]` (native pg enum `role` sorts
   * owner→admin→member, so the personal-workspace owner row wins). NB this method
   * has no live app callers today — the fix is forward-safety/consistency, not the
   * load-bearing seam (that is `usersRepository.findWithCompany`).
   */
  findByUserId: async (userId: string) => {
    const membership = await db.query.companyMembers.findFirst({
      where: and(eq(companyMembers.userId, userId), isNull(companyMembers.deletedAt)),
      orderBy: (members, { asc }) => [asc(members.role), asc(members.joinedAt), asc(members.id)],
      with: { company: true },
    });
    return membership?.company;
  },

  /**
   * The owner user of a company. Ownership is role-based (company_members.role =
   * 'owner'), written at workspace creation and moved only by `transferOwnership`.
   * Throws if the company has no owner — a structural invariant violation, so fail
   * loud. `company_owner_unique_idx` (BAL-691) allows at most one live owner
   * membership, so the `joinedAt` (then id) order is a tie-break that never decides
   * anything.
   */
  findOwnerByCompanyId: async (companyId: string): Promise<User> => {
    const membership = await db.query.companyMembers.findFirst({
      // BAL-345: exclude soft-removed owner memberships (a soft-removed owner must
      // not be returned as the live owner).
      where: and(
        eq(companyMembers.companyId, companyId),
        eq(companyMembers.role, 'owner'),
        isNull(companyMembers.deletedAt)
      ),
      orderBy: (members, { asc }) => [asc(members.joinedAt), asc(members.id)],
      with: { user: true },
    });
    if (membership?.user === undefined) {
      throw new Error(`No owner found for company: ${companyId}`);
    }
    return membership.user;
  },

  /**
   * The owner user id of a company, or `undefined` when the company has no live owner
   * (retainer / owner-miss), or its only owners are soft-deleted users — the non-throwing variant of `findOwnerByCompanyId` for callers
   * where a missing owner is an expected, non-fatal case (e.g. resolving a notification
   * recipient). A transient DB error still THROWS (so the caller can retry) — a genuine
   * no-owner is never conflated with a failure.
   */
  findOwnerUserIdByCompanyId: async (companyId: string): Promise<string | undefined> => {
    // Project only the id — avoid hydrating the full user row (PII/secret-leak footgun).
    const [owner] = await db
      .select({ id: users.id })
      .from(companyMembers)
      .innerJoin(users, eq(users.id, companyMembers.userId))
      .where(
        and(
          eq(companyMembers.companyId, companyId),
          eq(companyMembers.role, 'owner'),
          isNull(companyMembers.deletedAt),
          isNull(users.deletedAt)
        )
      )
      .orderBy(asc(companyMembers.joinedAt), asc(companyMembers.id))
      .limit(1);
    return owner?.id;
  },

  /**
   * Rename a company and set its country in one statement (BAL-350 onboarding workspace
   * naming; BAL-712 added the country, which onboarding requires). Bumps `updatedAt` and
   * returns the updated row. Throws if no row matches `id` so the caller surfaces a
   * retryable error instead of a silent no-op.
   *
   * NOTE: the `companies` table has no `deleted_at` column (only
   * `company_members` is soft-deletable — see schema/companies.ts), so there is
   * no soft-delete predicate to apply here; the not-found guard is the only
   * liveness check this table admits. Matches the `setDomainJoinMode` mutation
   * pattern (explicit `updatedAt` bump + `.returning()`).
   *
   * The caller (the onboarding Server Action) owns zod validation of `name`
   * (non-empty after trim, max length) and of `countryCode` (a `BILLING_COUNTRIES` code);
   * this method assumes a pre-validated name and only backstops the code's shape. No audit
   * row, as before: the onboarding action's analytics event attributes the write.
   */
  updateNameAndCountry: async (id: string, input: UpdateNameAndCountryInput): Promise<Company> => {
    assertCompanyCountryCode(input.countryCode);
    const [company] = await db
      .update(companies)
      .set({ name: input.name, countryCode: input.countryCode, updatedAt: new Date() })
      .where(eq(companies.id, id))
      .returning();
    if (company === undefined) {
      throw new Error(`Company not found: ${id}`);
    }
    return company;
  },

  /**
   * BAL-712 — set or change a company's country after onboarding (`/settings/company` and
   * the proposal's "Add country" prompt). One tx, modelled on `setIndustry`: lock the row
   * `FOR UPDATE`, no-op when unchanged, otherwise UPDATE + the `company.country_set` audit
   * row (metadata `{ from, to }`, plus `impersonatorUserId` when set) in the SAME tx.
   *
   * The `MANAGE_BILLING` gate is the caller's (the Server Action resolves it per ADR-1029).
   * There is no path back to NULL: `countryCode` is a required code.
   *
   * Never throws for a business outcome; a genuine DB fault still throws and rolls back.
   * NOTE: no `deleted_at` guard — `companies` has no such column.
   */
  setCountry: async (input: SetCompanyCountryInput): Promise<SetCompanyCountryResult> => {
    assertCompanyCountryCode(input.countryCode);
    return db.transaction(async (tx) => {
      const [current] = await tx
        .select({ countryCode: companies.countryCode })
        .from(companies)
        .where(eq(companies.id, input.companyId))
        .for('update');

      if (current === undefined) {
        return { outcome: 'company_not_found' };
      }

      if (current.countryCode === input.countryCode) {
        return { outcome: 'unchanged' };
      }

      await tx
        .update(companies)
        .set({ countryCode: input.countryCode, updatedAt: new Date() })
        .where(eq(companies.id, input.companyId));

      await auditEventsRepository.record(
        {
          actorUserId: input.actorUserId,
          action: 'company.country_set',
          entityType: 'company',
          entityId: input.companyId,
          metadata: {
            from: current.countryCode,
            to: input.countryCode,
            ...(input.impersonatorUserId ? { impersonatorUserId: input.impersonatorUserId } : {}),
          },
        },
        tx
      );

      return { outcome: 'changed', from: current.countryCode, to: input.countryCode };
    });
  },

  /**
   * BAL-712 — fill a company's country only while it is still NULL; never overwrites. One
   * conditional UPDATE, so two concurrent fillers converge on the first writer's value.
   * Returns whether this call wrote.
   *
   * Callers: billing capture (`company-billing.ts`, on its own tx), staff setup of an
   * existing unclaimed company (`client-provisioning.ts`, on its tx) and the one-off D9
   * backfill. No audit row: the billing row and the provisioning audit already attribute the
   * write, and the backfill copies a value the client already gave.
   *
   * An unknown id is `false`, the same as an already-set country.
   */
  fillCountryIfNull: async (
    companyId: string,
    countryCode: string,
    exec: DbExecutor = db
  ): Promise<boolean> => {
    assertCompanyCountryCode(countryCode);
    const rows = await exec
      .update(companies)
      .set({ countryCode, updatedAt: new Date() })
      .where(and(eq(companies.id, companyId), isNull(companies.countryCode)))
      .returning({ id: companies.id });
    return rows.length > 0;
  },

  /**
   * BAL-712 (D9) — every company with no country whose billing details name one: the input
   * to the one-off backfill, which copies the billing country across with
   * {@link companiesRepository.fillCountryIfNull}. An inner join, so a company without
   * billing details is never a candidate. Ordered by company id for a stable run report.
   *
   * NOTE: no `deleted_at` guard — neither `companies` nor `company_billing_details` has one.
   */
  listCountryBackfillCandidates: async (): Promise<CountryBackfillCandidate[]> => {
    return db
      .select({
        companyId: companies.id,
        billingCountryCode: companyBillingDetails.countryCode,
      })
      .from(companies)
      .innerJoin(companyBillingDetails, eq(companyBillingDetails.companyId, companies.id))
      .where(isNull(companies.countryCode))
      .orderBy(asc(companies.id));
  },

  /**
   * Set a company's domain join mode (BAL-347 admin surface), one tx: lock the row
   * `FOR UPDATE`, no-op when the mode is unchanged (`changed: false` — no write, no
   * audit), otherwise UPDATE + write the `company.join_mode_changed` audit row
   * (metadata `{ from, to }`) in the SAME tx. Throws when the company is missing so
   * the Server Action surfaces a retryable error (companies has NO `deleted_at`, so
   * — like `updateNameAndCountry` — the not-found guard is the only liveness check).
   */
  setDomainJoinMode: async (
    companyId: string,
    next: Company['domainJoinMode'],
    actorUserId: string
  ): Promise<SetJoinModeResult> => {
    return db.transaction(async (tx) => {
      const [current] = await tx
        .select({ mode: companies.domainJoinMode })
        .from(companies)
        .where(eq(companies.id, companyId))
        .for('update');

      if (current === undefined) {
        throw new Error(`Company not found: ${companyId}`);
      }

      if (current.mode === next) {
        return { previous: current.mode, next, changed: false };
      }

      await tx
        .update(companies)
        .set({ domainJoinMode: next, updatedAt: new Date() })
        .where(eq(companies.id, companyId));

      await auditEventsRepository.record(
        {
          actorUserId,
          action: 'company.join_mode_changed',
          entityType: 'company',
          entityId: companyId,
          metadata: { from: current.mode, to: next },
        },
        tx
      );

      return { previous: current.mode, next, changed: true };
    });
  },

  /**
   * BAL-630 — staff set or clear a company's industry. One tx, modelled on
   * `setDomainJoinMode`: lock the company `FOR UPDATE`, no-op when unchanged, otherwise
   * UPDATE + the `company.industry_set` audit row (metadata `{ from, to, fromName, toName }`)
   * in the SAME tx.
   *
   * A non-null target must be a LIVE industry, read on this tx under `FOR SHARE` so a
   * concurrent retirement cannot slip between the check and the write. A retired current
   * industry may still be cleared; it can never be re-selected.
   *
   * Never throws for a business outcome; a genuine DB fault still throws and rolls back.
   * NOTE: no `deleted_at` guard — `companies` has no such column.
   */
  setIndustry: async (input: SetCompanyIndustryInput): Promise<SetCompanyIndustryResult> => {
    return db.transaction(async (tx) => {
      // `OF companies`: Postgres refuses FOR UPDATE on the nullable side of an outer join.
      const [current] = await tx
        .select({
          name: companies.name,
          industryId: companies.industryId,
          industryName: industries.name,
        })
        .from(companies)
        .leftJoin(industries, eq(industries.id, companies.industryId))
        .where(eq(companies.id, input.companyId))
        .for('update', { of: companies });

      if (current === undefined) {
        return { outcome: 'company_not_found' };
      }

      if (current.industryId === input.industryId) {
        return { outcome: 'unchanged', companyName: current.name };
      }

      let toName: string | null = null;
      if (input.industryId !== null) {
        const [target] = await tx
          .select({ name: industries.name })
          .from(industries)
          .where(and(eq(industries.id, input.industryId), eq(industries.isActive, true)))
          .for('share');
        if (target === undefined) {
          return { outcome: 'industry_unavailable' };
        }
        toName = target.name;
      }

      await tx
        .update(companies)
        .set({ industryId: input.industryId, updatedAt: new Date() })
        .where(eq(companies.id, input.companyId));

      await auditEventsRepository.record(
        {
          actorUserId: input.actorUserId,
          action: 'company.industry_set',
          entityType: 'company',
          entityId: input.companyId,
          metadata: {
            from: current.industryId,
            to: input.industryId,
            fromName: current.industryName,
            toName,
          },
        },
        tx
      );

      return {
        outcome: 'changed',
        companyName: current.name,
        from: current.industryId,
        to: input.industryId,
        toName,
      };
    });
  },

  /**
   * BAL-630 — staff hide or show a company's name on reviews. One tx, modelled on
   * `setDomainJoinMode`: lock `FOR UPDATE`, refuse a personal workspace, no-op when the
   * state already matches, otherwise write the ADR-1030 pair (`review_name_hidden_at` +
   * `_by_user_id`, both nulled when showing) and the `company.review_name_hidden` /
   * `company.review_name_shown` audit row in the SAME tx.
   *
   * The hide is read-time only: no `reviews.show_company` value is rewritten, so showing the
   * name again restores each reviewer's own choice.
   *
   * Never throws for a business outcome; a genuine DB fault still throws and rolls back.
   * NOTE: no `deleted_at` guard — `companies` has no such column.
   */
  setReviewNameHidden: async (
    input: SetCompanyReviewNameHiddenInput
  ): Promise<SetCompanyReviewNameHiddenResult> => {
    return db.transaction(async (tx) => {
      const [current] = await tx
        .select({
          name: companies.name,
          isPersonal: companies.isPersonal,
          reviewNameHiddenAt: companies.reviewNameHiddenAt,
        })
        .from(companies)
        .where(eq(companies.id, input.companyId))
        .for('update');

      if (current === undefined) {
        return { outcome: 'company_not_found' };
      }

      if (current.isPersonal) {
        return { outcome: 'personal_workspace', companyName: current.name };
      }

      if (input.hidden === (current.reviewNameHiddenAt !== null)) {
        return { outcome: 'unchanged', companyName: current.name, hidden: input.hidden };
      }

      const now = new Date();
      await tx
        .update(companies)
        .set(
          input.hidden
            ? {
                reviewNameHiddenAt: now,
                reviewNameHiddenByUserId: input.actorUserId,
                updatedAt: now,
              }
            : { reviewNameHiddenAt: null, reviewNameHiddenByUserId: null, updatedAt: now }
        )
        .where(eq(companies.id, input.companyId));

      await auditEventsRepository.record(
        {
          actorUserId: input.actorUserId,
          action: input.hidden ? 'company.review_name_hidden' : 'company.review_name_shown',
          entityType: 'company',
          entityId: input.companyId,
          metadata: {},
        },
        tx
      );

      return { outcome: 'changed', companyName: current.name, hidden: input.hidden };
    });
  },

  /**
   * BAL-719 — staff set or clear "delivered to a team in Australia" for a whole company. One
   * tx: lock the row `FOR UPDATE`, no-op when the value already matches, otherwise write the
   * flag with its actor and time, and the `company.delivered_to_australia_set` audit row
   * (`{ from, to, reason }`) in the SAME tx. It only feeds later tax locks: no project's
   * lock or own flag is touched.
   *
   * Never throws for a business outcome. NOTE: no `deleted_at` guard — `companies` has no
   * such column.
   */
  setDeliveredToAustralia: async (
    input: SetCompanyDeliveredToAustraliaInput
  ): Promise<SetCompanyDeliveredToAustraliaResult> => {
    return db.transaction(async (tx) => {
      const [current] = await tx
        .select({
          name: companies.name,
          deliveredToAustralia: companies.deliveredToAustralia,
        })
        .from(companies)
        .where(eq(companies.id, input.companyId))
        .for('update');

      if (current === undefined) {
        return { outcome: 'company_not_found' };
      }

      const result = {
        companyName: current.name,
        deliveredToAustralia: input.deliveredToAustralia,
      };
      if (current.deliveredToAustralia === input.deliveredToAustralia) {
        return { outcome: 'unchanged', ...result };
      }

      const now = new Date();
      await tx
        .update(companies)
        .set({
          deliveredToAustralia: input.deliveredToAustralia,
          deliveredToAustraliaSetByUserId: input.actorUserId,
          deliveredToAustraliaSetAt: now,
          updatedAt: now,
        })
        .where(eq(companies.id, input.companyId));

      await auditEventsRepository.record(
        {
          actorUserId: input.actorUserId,
          action: 'company.delivered_to_australia_set',
          entityType: 'company',
          entityId: input.companyId,
          metadata: {
            from: current.deliveredToAustralia,
            to: input.deliveredToAustralia,
            reason: input.reason,
          },
        },
        tx
      );

      return { outcome: 'changed', ...result };
    });
  },

  /**
   * BAL-522 — seed `companies.billing_email` from the FIRST purchaser, at `ensureCustomer`.
   * ONE tx: lock the row `FOR UPDATE`, resolve the actor's capability ON THAT TX, write iff
   * still null, and append the `company.billing_email_seeded` audit row in the SAME tx.
   *
   * ⚠ THE CAPABILITY GATE LIVES HERE, INSIDE THE TRANSACTION (plan D4). It must be atomic
   * with the conditional write — "write iff still null AND the actor still holds
   * MANAGE_BILLING" — and resolved outside the tx it is a TOCTOU gap on a permanent, audited
   * value. `hasCapability` is `apps/web`-only (`import 'server-only'`), so the spelling here
   * is the documented api-side one: `getMemberRole(...)` + `roleHasCapability(...)`. NO ROLE
   * STRING IS INTERPRETED HERE (ADR-1029) — `@balo/shared/authz` stays the single place a
   * role becomes a capability; this method only calls the predicate. A platform-role actor
   * holds no company membership ⇒ `undefined` ⇒ fails CLOSED, never seeds.
   *
   * The row lock is what makes two concurrent first purchases converge on one seed: the
   * loser sees `already_set` and gets the WINNER'S address back, so its Stripe sync still
   * carries the right value.
   *
   * Never throws for a business outcome — the caller is a fail-soft step on the money path
   * and branches on the discriminant. A genuine DB fault still throws and rolls the tx back.
   *
   * NOTE: no `deleted_at` guard on the company — `companies` has no such column; the
   * not-found guard is the only liveness check this table admits. (The MEMBERSHIP liveness
   * check IS real: `getMemberRole` filters `deleted_at IS NULL`.)
   */
  seedBillingEmail: async (input: SeedBillingEmailInput): Promise<SeedBillingEmailResult> => {
    return db.transaction(async (tx) => {
      // 1. Lock the row. FOR UPDATE serialises concurrent first purchases.
      const [current] = await tx
        .select({ id: companies.id, billingEmail: companies.billingEmail })
        .from(companies)
        .where(eq(companies.id, input.companyId))
        .for('update');

      if (current === undefined) {
        return { seeded: false, reason: 'company_not_found', billingEmail: null };
      }

      // 2. The transactional MANAGE_BILLING gate (D4).
      const role = await partyMembershipsRepository.getMemberRole(
        'company',
        input.companyId,
        input.actorUserId,
        tx
      );
      if (role === undefined || !roleHasCapability(role, CAPABILITIES.MANAGE_BILLING)) {
        return { seeded: false, reason: 'no_capability', billingEmail: null };
      }

      // 3. Already seeded (or explicitly set) — never overwrite. Hand the caller the
      //    effective address so this touch's Stripe sync still carries one.
      if (current.billingEmail !== null) {
        return { seeded: false, reason: 'already_set', billingEmail: current.billingEmail };
      }

      // 4. Write value + attribution + `updatedAt` in one statement.
      const now = new Date();
      await tx
        .update(companies)
        .set({
          billingEmail: input.email,
          billingEmailSource: 'seeded',
          billingEmailSetByUserId: input.actorUserId,
          billingEmailSetAt: now,
          updatedAt: now,
        })
        .where(eq(companies.id, input.companyId));

      // 5. Audit, same tx (the row and the record it describes commit together).
      const auditRow = await auditEventsRepository.record(
        {
          actorUserId: input.actorUserId,
          action: 'company.billing_email_seeded',
          entityType: 'company',
          entityId: input.companyId,
          metadata: { email: input.email, source: 'seeded' },
        },
        tx
      );

      return { seeded: true, billingEmail: input.email, auditEventId: auditRow.id };
    });
  },

  /**
   * BAL-522 — an EXPLICIT billing-email change from /settings/billing. ONE tx, modelled on
   * `setDomainJoinMode`: lock `FOR UPDATE`, gate, no-op when unchanged, otherwise UPDATE +
   * the `company.billing_email_changed` audit row in the SAME tx.
   *
   * ⚠ The MANAGE_BILLING gate runs HERE, on the transaction, BEFORE any write — the
   * TOCTOU-safe half of "at the route AND the repository layer". A membership revoked
   * between the route's gate and this transaction is caught here. Same ADR-1029 posture as
   * {@link companiesRepository.seedBillingEmail}: the role is never interpreted locally.
   *
   * ⚠ NEVER ACCEPTS AN EMPTY VALUE. Zod at the route is the real validator (this method
   * assumes a pre-validated address, exactly as `updateNameAndCountry` does for its name),
   * but "never blankable" must not depend on one caller's schema — hence the structural
   * backstop below. There is no path back to NULL once seeded.
   *
   * NOTE: no `deleted_at` guard on the company (it has no such column); the not-found guard
   * is the only liveness check this table admits.
   */
  setBillingEmail: async (input: SetBillingEmailInput): Promise<SetBillingEmailResult> => {
    if (input.billingEmail.trim().length === 0) {
      throw new Error('billingEmail must be non-empty');
    }

    return db.transaction(async (tx) => {
      const [current] = await tx
        .select({
          id: companies.id,
          name: companies.name,
          isPersonal: companies.isPersonal,
          billingEmail: companies.billingEmail,
          billingEmailSource: companies.billingEmailSource,
          billingEmailSetAt: companies.billingEmailSetAt,
        })
        .from(companies)
        .where(eq(companies.id, input.companyId))
        .for('update');

      if (current === undefined) {
        return { outcome: 'not_found' };
      }

      const role = await partyMembershipsRepository.getMemberRole(
        'company',
        input.companyId,
        input.actorUserId,
        tx
      );
      if (role === undefined || !roleHasCapability(role, CAPABILITIES.MANAGE_BILLING)) {
        return { outcome: 'forbidden' };
      }

      const company = { name: current.name, isPersonal: current.isPersonal };

      // The `setDomainJoinMode` no-op posture: no write, no audit, no notification, no
      // analytics. The caller still syncs Stripe (the identity may have drifted there).
      if (current.billingEmail === input.billingEmail) {
        return {
          outcome: 'unchanged',
          company,
          billingEmail: current.billingEmail,
          setAt: current.billingEmailSetAt,
        };
      }

      const now = new Date();
      await tx
        .update(companies)
        .set({
          billingEmail: input.billingEmail,
          billingEmailSource: 'set',
          billingEmailSetByUserId: input.actorUserId,
          billingEmailSetAt: now,
          updatedAt: now,
        })
        .where(eq(companies.id, input.companyId));

      const auditRow = await auditEventsRepository.record(
        {
          actorUserId: input.actorUserId,
          action: 'company.billing_email_changed',
          entityType: 'company',
          entityId: input.companyId,
          metadata: {
            previous_email: current.billingEmail,
            new_email: input.billingEmail,
            previous_source: current.billingEmailSource,
          },
        },
        tx
      );

      return {
        outcome: 'changed',
        company,
        billingEmail: input.billingEmail,
        setAt: now,
        previousEmail: current.billingEmail,
        previousSource: current.billingEmailSource,
        previousSetAt: current.billingEmailSetAt,
        auditEventId: auditRow.id,
      };
    });
  },

  /**
   * BAL-369 / ADR-1038 — promote a personal workspace into a typed ORGANIZATION at
   * the onboarding Intent step. One tx (all-or-nothing): claim the domain FIRST (so a
   * collision returns/rolls back with NO partial write), then flip `is_personal` + set
   * the name + append the promotion audit row. Attribution is the audit row only —
   * `companies` has no createdBy/owner column and none is invented. Does NOT touch the
   * vestigial `companies.domain` column (D2). Never throws on a domain collision — the
   * caller (a never-throw `AuthResult` Server Action) branches on the returned outcome;
   * a genuine DB failure still throws and rolls the tx back.
   *
   * Deviation from the agency axis (which throws `AgencyDomainCaptureConflictError`):
   * there the tx has already created an agency to roll back; here the collision
   * branches return BEFORE any company mutation, and the caller must distinguish
   * same-type (retryable) from other-type (silent personal fallback) — a discriminated
   * result expresses that cleanly. Genuine DB errors still throw.
   */
  promoteToOrganization: async (
    input: PromoteToOrganizationInput
  ): Promise<PromoteToOrganizationResult> => {
    assertCompanyCountryCode(input.countryCode);
    return db.transaction(async (tx) => {
      // 1. Claim the domain FIRST. `capture()` is race-safe (INSERT ... ON CONFLICT DO
      //    NOTHING on the partial-unique arbiter) and never throws on the conflict
      //    path; on success it also writes the `party_domain.captured` audit row in
      //    this tx. `capture()` always records `auto_captured`.
      const capture = await partyDomainsRepository.capture(
        {
          partyType: 'company',
          partyId: input.companyId,
          domain: input.domain,
          actorUserId: input.actorUserId,
        },
        tx
      );

      // 2. Branch on the claim outcome. `capture` only special-cases the SAME party as
      //    `already_owned`; a DIFFERENT winner is `skipped:already_claimed`, so
      //    re-resolve the winner's `partyType` to distinguish same/other-type.
      if (capture.outcome !== 'captured' && capture.outcome !== 'already_owned') {
        // Only reachable outcome here is `skipped:already_claimed` (blocked_domain /
        // not_applicable are impossible — the caller only promotes for corporate +
        // verified, which is non-blocked and has a usable domain).
        const owner = await partyDomainsRepository.findActiveByDomain(input.domain);
        // Transient race: a concurrent soft-delete freed the slot between our failed INSERT
        // and this SELECT → retry legitimately re-attempts the now-free claim.
        if (owner === undefined) {
          return { outcome: 'domain_conflict_retryable' };
        }
        // A live COMPANY rightfully owns the domain → same-type. NOT retryable (the owner
        // never disappears); the caller completes onboarding as a personal workspace.
        if (owner.partyType === 'company') {
          return { outcome: 'domain_conflict_same_type' };
        }
        // owner.partyType === 'agency' → other-type: caller stays personal (no error).
        return { outcome: 'domain_conflict_other_type' };
      }

      // 3. Claim held (captured, or idempotently already-owned by THIS company) →
      //    promote, setting the country chosen at the same step (BAL-712). A domain
      //    conflict above writes no country: the caller's personal fallback sets it with
      //    `updateNameAndCountry`. `companies` has no `deleted_at` — a not-found guard is
      //    the only liveness check this table admits; throwing rolls the claim + its audit
      //    row back too (atomic).
      const [company] = await tx
        .update(companies)
        .set({
          name: input.name,
          countryCode: input.countryCode,
          isPersonal: false,
          updatedAt: new Date(),
        })
        .where(eq(companies.id, input.companyId))
        .returning();
      if (company === undefined) {
        throw new Error(`Company not found: ${input.companyId}`);
      }

      // 4. Promotion audit (ADR-1030). Free-form action string — no enum change.
      await auditEventsRepository.record(
        {
          actorUserId: input.actorUserId,
          action: 'company.promoted_to_organization',
          entityType: 'company',
          entityId: input.companyId,
          metadata: { domain: input.domain, name: input.name, countryCode: input.countryCode },
        },
        tx
      );

      return { outcome: 'promoted', company };
    });
  },

  /**
   * BAL-691 — staff move the company's ownership to another live member (the
   * `/admin/ownership` Server Action is the caller). A role swap in one transaction: the
   * owner becomes `admin`, the target becomes `owner`, and one `company.ownership_transferred`
   * audit row records the reason (`transferPartyOwnershipInTx`). Returns a typed refusal,
   * never a throw, for a personal workspace (`personal_workspace`), an owner who changed
   * (`stale_owner`, which a repeat of the same transfer also gets) and a target who is not a
   * live member (`target_not_member`). Runs on `exec` when given, else opens a transaction.
   */
  transferOwnership: async (
    input: CompanyTransferOwnershipInput,
    exec?: DbExecutor
  ): Promise<TransferOwnershipResult> => {
    const { companyId, ...rest } = input;
    const run = (tx: DbExecutor): Promise<TransferOwnershipResult> =>
      transferPartyOwnershipInTx('company', { partyId: companyId, ...rest }, tx);
    return exec ? run(exec) : db.transaction(run);
  },

  /**
   * BAL-703 — staff make a live member the owner of a company that has no live owner (the
   * `/admin/ownership` Server Action is the caller). In one transaction: the target becomes
   * `owner`, the company's pending owner invites become member invites, and one
   * `company.owner_assigned` audit row records the reason (`assignCompanyOwnerInTx`). Returns a
   * typed refusal, never a throw, for a personal workspace (`personal_workspace`), a company
   * that already has a live owner (`has_owner`, which a repeat of the same assignment also
   * gets) and a target who is not a live member (`target_not_member`). Runs on `exec` when
   * given, else opens a transaction.
   */
  assignOwner: async (
    input: AssignCompanyOwnerInput,
    exec?: DbExecutor
  ): Promise<AssignOwnerResult> => {
    const run = (tx: DbExecutor): Promise<AssignOwnerResult> => assignCompanyOwnerInTx(input, tx);
    return exec ? run(exec) : db.transaction(run);
  },
};
