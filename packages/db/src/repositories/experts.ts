import {
  eq,
  and,
  asc,
  desc,
  gte,
  lte,
  ne,
  not,
  inArray,
  or,
  like,
  isNotNull,
  isNull,
  exists,
  sql,
  type SQL,
} from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { userRowIsLive } from '@balo/shared/authz';
import { mapWithConcurrency } from '@balo/shared/async';
import {
  STAFF_EDITABLE_APPLICATION_STATUSES,
  classifyApplicantDraftWrite,
  isReapplyCooldownActive,
  reapplyAvailableAt,
  type ExpertApplicationEditSection,
  type StaffApplicationEdit,
  type StaffApplicationEditCounts,
  type StaffEditableApplicationStatus,
} from '@balo/shared/experts';
import { createLogger } from '@balo/shared/logging';
import { parseRatingAverage } from '@balo/shared/reviews';
import { type Database, db } from '../client';
import { auditEventsRepository } from './audit-events';
import { expertApplicationDecisionsRepository } from './expert-application-decisions';
import { escapeLikePattern } from './platform-lookup';
import { platformSettingsRepository } from './platform-settings';
import {
  planStaffApplicationEdit,
  staffEditExperienceIsInvalid,
  type ExpertApplicationEditedAuditMetadata,
  type StaffEditSnapshot,
} from './_shared/expert-application-edit';
import { consultationCountExpression } from './_shared/consultation-count';
import {
  deliveringExpertStandsInPinnedAgency,
  meetingHasNoDepartedEngagement,
} from './_shared/delivering-expert-standing';
import { expertProfileIsPublic, publicProfileUsernameSql } from './_shared/expert-profile-public';
import { recordScheduleAudit } from './_shared/schedule-audit';
import {
  consultations,
  engagements,
  expertProfiles,
  expertCompetency,
  expertCertifications,
  expertLanguages,
  expertIndustries,
  workHistory,
  users,
  agencies,
  calendarConnections,
  type ApplicationStatus,
  type ExpertDeclineReason,
  type ExpertProfile,
  type ExpertCompetency,
  type ExpertCertification,
  type ExpertLanguage,
  type ExpertIndustry,
  type WorkHistory as WorkHistoryType,
} from '../schema';
import { generateBaseUsername, pickNextAvailable } from './username-utils';

const log = createLogger('experts-repository');

/**
 * Thrown by `expertsRepository.linkAgency` when the profile already links a DIFFERENT agency:
 * the onboarding link is write-once. Rolls the enclosing agency-resolution transaction back;
 * the web caller reports it as `already_linked` with `existingAgencyId`.
 */
export class ExpertAgencyAlreadyLinkedError extends Error {
  constructor(
    public readonly expertProfileId: string,
    public readonly existingAgencyId: string
  ) {
    super(`Expert profile ${expertProfileId} is already linked to agency ${existingAgencyId}`);
    this.name = 'ExpertAgencyAlreadyLinkedError';
  }
}

/**
 * Why an expert cannot take on new work (a new consultation case, a `direct` project request,
 * a project invite). The first failing check wins.
 */
export type NewWorkIneligibleReason =
  | 'not_found'
  | 'owner_not_live'
  | 'not_approved'
  | 'not_searchable'
  | 'not_available';

export type NewWorkEligibility =
  | { eligible: true }
  | { eligible: false; reason: NewWorkIneligibleReason };

/** What is still in flight for an expert, for the pause confirmation's "carries on" line. */
export interface WorkInFlightCounts {
  upcomingConsultations: number;
  activeProjects: number;
}

/**
 * Either the base Drizzle client or an in-flight transaction handle. Lets a method
 * compose under a parent `db.transaction` (executor supplied) while still
 * self-wrapping when called standalone (executor omitted → defaults to `db`).
 * Matches the `DbTx` precedent in `proposal-milestones.ts` /
 * `proposal-payment-installments.ts`, extended to also accept the base client.
 */
type DbExecutor = Database | Parameters<Parameters<typeof db.transaction>[0]>[0];

/**
 * True for a Postgres unique-violation (SQLSTATE `23505`); optionally for a
 * specific constraint / index name. postgres-js surfaces `.code` ('23505'), the
 * violated index on `.constraint_name`, and includes the index name in `.message`.
 * Structural narrowing — no `any`, no assertion. Used by both the repository (to
 * preserve the username-index retry loop while letting the user/vertical conflict
 * be swallowed by ON CONFLICT) and the action (to classify `error_code`).
 */
export function isUniqueViolation(error: unknown, constraintName?: string): boolean {
  if (typeof error !== 'object' || error === null) return false;
  const code = 'code' in error ? error.code : undefined;
  const message = 'message' in error && typeof error.message === 'string' ? error.message : '';
  const constraint =
    'constraint_name' in error && typeof error.constraint_name === 'string'
      ? error.constraint_name
      : '';

  const isUnique = code === '23505' || message.includes('duplicate key value');
  if (!isUnique) return false;
  if (constraintName === undefined) return true;
  return constraint === constraintName || message.includes(constraintName);
}

// ── Private executor-threaded sync bodies ────────────────────────
// Each runs its delete-then-reinsert directly on the passed executor (a parent
// `tx` or a self-opened `tx`), so the public methods can either compose under one
// parent transaction or self-wrap for standalone atomicity.

async function syncLanguagesTx(
  exec: DbExecutor,
  expertProfileId: string,
  languages: SyncLanguageInput[]
): Promise<void> {
  await exec.delete(expertLanguages).where(eq(expertLanguages.expertProfileId, expertProfileId));

  if (languages.length > 0) {
    await exec.insert(expertLanguages).values(
      languages.map((l) => ({
        expertProfileId,
        languageId: l.languageId,
        proficiency: l.proficiency,
      }))
    );
  }
}

async function syncIndustriesTx(
  exec: DbExecutor,
  expertProfileId: string,
  industryIds: string[]
): Promise<void> {
  await exec.delete(expertIndustries).where(eq(expertIndustries.expertProfileId, expertProfileId));

  if (industryIds.length > 0) {
    await exec.insert(expertIndustries).values(
      industryIds.map((id) => ({
        expertProfileId,
        industryId: id,
      }))
    );
  }
}

async function syncCertificationsTx(
  exec: DbExecutor,
  expertProfileId: string,
  certs: SyncCertInput[]
): Promise<void> {
  await exec
    .delete(expertCertifications)
    .where(eq(expertCertifications.expertProfileId, expertProfileId));

  if (certs.length > 0) {
    await exec.insert(expertCertifications).values(
      certs.map((c) => ({
        expertProfileId,
        certificationId: c.certificationId,
        earnedAt: c.earnedAt || null,
        expiresAt: c.expiresAt || null,
        credentialUrl: c.credentialUrl || null,
      }))
    );
  }
}

/**
 * Applicant writer (Step 2): drops products no longer selected and inserts each new product at
 * 0 for every support type. A new row records the self-rating too — `selfProficiency: 0` beside
 * `proficiency: 0` — because the applicant IS the self-rater. Staff never call this.
 *
 * An EXISTING row is never updated, so a staff-added product (`self_proficiency IS NULL`, "Added
 * by Balo") keeps its NULL self-rating while it stays selected. Deselecting a product deletes all
 * its rows, staff-added included — the applicant may remove a product Balo added.
 */
async function syncProductsTx(
  exec: DbExecutor,
  expertProfileId: string,
  productIds: string[],
  supportTypeIds: string[]
): Promise<void> {
  const existing = await exec
    .select({ productId: expertCompetency.productId })
    .from(expertCompetency)
    .where(eq(expertCompetency.expertProfileId, expertProfileId));
  const existingProductIds = new Set(existing.map((e) => e.productId));

  const toRemoveProductIds = [...existingProductIds].filter((id) => !productIds.includes(id));
  if (toRemoveProductIds.length > 0) {
    await exec
      .delete(expertCompetency)
      .where(
        and(
          eq(expertCompetency.expertProfileId, expertProfileId),
          inArray(expertCompetency.productId, toRemoveProductIds)
        )
      );
  }

  const newProductIds = productIds.filter((id) => !existingProductIds.has(id));
  if (newProductIds.length > 0) {
    await exec.insert(expertCompetency).values(
      newProductIds.flatMap((productId) =>
        supportTypeIds.map((supportTypeId) => ({
          expertProfileId,
          productId,
          supportTypeId,
          proficiency: 0,
          selfProficiency: 0,
        }))
      )
    );
  }
}

/**
 * Applicant writer (Step 3): upserts each rating. It writes the self-rating too —
 * `selfProficiency` follows `proficiency` on insert, and on conflict for an applicant-rated row,
 * because before submit the two are the same number. Staff never call this; a staff rating
 * change writes `proficiency` only.
 *
 * ⚠ A STAFF-ADDED ROW STAYS STAFF-ADDED. On conflict with a row whose `self_proficiency IS NULL`
 * ("Added by Balo"), the applicant's rating writes `proficiency` only and `self_proficiency` stays
 * NULL. The applicant may RATE such a row or REMOVE it (`syncProductsTx`), never turn it into a
 * self-rated row.
 */
async function updateCompetencyProficiencyTx(
  exec: DbExecutor,
  expertProfileId: string,
  ratings: CompetencyRatingInput[]
): Promise<void> {
  // Sequential: the upserts share one executor, and a transaction runs its queries in order.
  await mapWithConcurrency(ratings, 1, async (rating) => {
    await exec
      .insert(expertCompetency)
      .values({
        expertProfileId,
        productId: rating.productId,
        supportTypeId: rating.supportTypeId,
        proficiency: rating.proficiency,
        selfProficiency: rating.proficiency,
      })
      .onConflictDoUpdate({
        target: [
          expertCompetency.expertProfileId,
          expertCompetency.productId,
          expertCompetency.supportTypeId,
        ],
        set: {
          proficiency: rating.proficiency,
          selfProficiency: sql`CASE WHEN ${expertCompetency.selfProficiency} IS NULL THEN NULL ELSE excluded.self_proficiency END`,
          updatedAt: new Date(),
        },
      });
  });
}

async function syncWorkHistoryTx(
  exec: DbExecutor,
  expertProfileId: string,
  entries: SyncWorkHistoryInput[]
): Promise<void> {
  await exec.delete(workHistory).where(eq(workHistory.expertProfileId, expertProfileId));

  if (entries.length > 0) {
    await exec.insert(workHistory).values(
      entries.map((e, index) => ({
        expertProfileId,
        role: e.role,
        company: e.company,
        startedAt: new Date(e.startedAt),
        endedAt: e.endedAt ? new Date(e.endedAt) : null,
        isCurrent: e.isCurrent,
        responsibilities: e.responsibilities || null,
        sortOrder: index,
      }))
    );
  }
}

/**
 * Takes the `expert_profiles` row lock. Every writer that must serialise against a staff edit,
 * an application decision or an applicant draft save goes through this one statement, so the
 * lock order is always the profile first, then its children.
 */
async function lockProfileRow(
  exec: DbExecutor,
  expertProfileId: string
): Promise<ExpertProfile | undefined> {
  const [row] = await exec
    .select()
    .from(expertProfiles)
    .where(eq(expertProfiles.id, expertProfileId))
    .for('update');
  return row;
}

/**
 * Takes the same `expert_profiles` row lock as {@link lockProfileRow}, resolving the row from the
 * APPLICANT instead of from an id: `(user_id, vertical_id)` is the table's unique key. Used by
 * the applicant transitions (`submitApplication`, `reopenApplication`), which take no profile id
 * at all, so a caller can only ever act on their own application. Same row, same lock, so the
 * lock order is unchanged.
 */
async function lockApplicantProfileRow(
  exec: DbExecutor,
  userId: string,
  verticalId: string
): Promise<ExpertProfile | undefined> {
  const [row] = await exec
    .select()
    .from(expertProfiles)
    .where(and(eq(expertProfiles.userId, userId), eq(expertProfiles.verticalId, verticalId)))
    .for('update');
  return row;
}

function isStaffEditableStatus(
  status: ApplicationStatus
): status is StaffEditableApplicationStatus {
  return (STAFF_EDITABLE_APPLICATION_STATUSES as readonly string[]).includes(status);
}

/** The staff edit's snapshot, read with the transaction's handle after the profile lock. */
async function readStaffEditSnapshot(
  exec: DbExecutor,
  profile: ExpertProfile
): Promise<StaffEditSnapshot> {
  const [competencies, certs, langs, inds] = await Promise.all([
    exec
      .select({
        productId: expertCompetency.productId,
        supportTypeId: expertCompetency.supportTypeId,
        proficiency: expertCompetency.proficiency,
        selfProficiency: expertCompetency.selfProficiency,
      })
      .from(expertCompetency)
      .where(eq(expertCompetency.expertProfileId, profile.id)),
    exec
      .select({ certificationId: expertCertifications.certificationId })
      .from(expertCertifications)
      .where(eq(expertCertifications.expertProfileId, profile.id)),
    exec
      .select({ languageId: expertLanguages.languageId, proficiency: expertLanguages.proficiency })
      .from(expertLanguages)
      .where(eq(expertLanguages.expertProfileId, profile.id)),
    exec
      .select({ industryId: expertIndustries.industryId })
      .from(expertIndustries)
      .where(eq(expertIndustries.expertProfileId, profile.id)),
  ]);
  return {
    profile: {
      yearStartedSalesforce: profile.yearStartedSalesforce,
      projectCountMin: profile.projectCountMin,
      projectLeadCountMin: profile.projectLeadCountMin,
      isSalesforceMvp: profile.isSalesforceMvp,
      isSalesforceCta: profile.isSalesforceCta,
      isCertifiedTrainer: profile.isCertifiedTrainer,
    },
    competencies,
    certificationIds: certs.map((c) => c.certificationId),
    languages: langs,
    industryIds: inds.map((i) => i.industryId),
  };
}

/** One expert's avatar, for a tool that replaces avatars in bulk (the dev headshot seeder). */
export interface ExpertAvatarRow {
  userId: string;
  username: string | null;
  firstName: string | null;
  avatarUrl: string | null;
}

/** Select by the CURRENT avatar's URL prefix, or one expert by username. */
export type ExpertAvatarFilter = { avatarUrlPrefix: string } | { username: string };

/** Input for `expertsRepository.setAvailableForWork`. */
export interface SetAvailableForWorkInput {
  expertProfileId: string;
  availableForWork: boolean;
  actorUserId: string | null;
}

/**
 * The conditional flip of `available_for_work` + its audit row, on one executor. Extracted so
 * the self-wrapping and compose-under-a-caller's-tx arms of `setAvailableForWork` run the same
 * body.
 */
async function setAvailableForWorkTx(
  exec: DbExecutor,
  input: SetAvailableForWorkInput
): Promise<{ changed: boolean }> {
  const updated = await exec
    .update(expertProfiles)
    .set({ availableForWork: input.availableForWork, updatedAt: new Date() })
    .where(
      and(
        eq(expertProfiles.id, input.expertProfileId),
        ne(expertProfiles.availableForWork, input.availableForWork)
      )
    )
    .returning({ id: expertProfiles.id });

  // Zero rows: the row already held the target value (or does not exist). Nothing to record.
  const [row] = updated;
  if (row === undefined) return { changed: false };

  // The value predicate guarantees the replaced value was the opposite one, so `from` is exact.
  await recordScheduleAudit(exec, {
    actorUserId: input.actorUserId,
    action: 'expert_work_availability.changed',
    expertProfileId: input.expertProfileId,
    metadata: { from: !input.availableForWork, to: input.availableForWork },
  });
  return { changed: true };
}

/** Single draft lookup by the `(user_id, vertical_id)` unique key. */
async function findByUserVertical(
  exec: DbExecutor,
  userId: string,
  verticalId: string
): Promise<ExpertProfile | undefined> {
  return exec.query.expertProfiles.findFirst({
    where: and(eq(expertProfiles.userId, userId), eq(expertProfiles.verticalId, verticalId)),
  });
}

/**
 * Insert a draft idempotently on `(user_id, vertical_id)`. Returns the inserted
 * row, or — when the conflict was swallowed by `onConflictDoNothing` (a concurrent
 * / retried first-save won the race) — the adopted winner row. Throws only in the
 * pathological case where the conflict fired but no row is found on refetch. A
 * username-index collision is NOT the ON CONFLICT target, so it propagates as a
 * throw for the caller's retry loop.
 */
async function insertDraftOrAdopt(
  exec: DbExecutor,
  data: CreateDraftInput,
  username: string | null,
  timezone: string
): Promise<ExpertProfile> {
  const [profile] = await exec
    .insert(expertProfiles)
    .values({
      userId: data.userId,
      verticalId: data.verticalId,
      type: data.type,
      applicationStatus: 'draft',
      username,
      timezone,
    })
    .onConflictDoNothing({ target: [expertProfiles.userId, expertProfiles.verticalId] })
    .returning();

  if (profile) return profile;

  const winner = await findByUserVertical(exec, data.userId, data.verticalId);
  if (winner) return winner;

  log.warn(
    { userId: data.userId, verticalId: data.verticalId },
    'findOrCreateDraft: ON CONFLICT swallowed insert but no row found on refetch'
  );
  throw new Error('Failed to find or create draft profile');
}

// ── Input types ──────────────────────────────────────────────────

export interface CreateDraftInput {
  userId: string;
  verticalId: string;
  type: 'freelancer' | 'agency';
  firstName?: string | null;
  lastName?: string | null;
}

interface UpdateProfileInput {
  headline?: string | null;
  bio?: string | null;
  username?: string | null;
  websiteUrl?: string | null;
  yearStartedSalesforce?: number;
  projectCountMin?: number;
  projectLeadCountMin?: number;
  linkedinUrl?: string | null;
  trailheadUrl?: string | null;
  isSalesforceMvp?: boolean;
  isSalesforceCta?: boolean;
  isCertifiedTrainer?: boolean;
  // CHEAP-3 (fix round 1) — deliberately NOT a field here. `expert_profiles.searchable` has
  // exactly ONE writer outside seeds:
  // `expertSearchabilityRepository.applySearchable`'s conditional compare-and-set
  // (`packages/db/src/repositories/expert-searchability.ts`) — the docblock there names the
  // forbidden "fixes" this field would have reopened. Removing it here makes the compiler
  // enforce the invariant instead of leaving it convention-only.
  rateCents?: number;
  // Calendar / booking-rule writes (BAL-234). `timezone` write is net-new here —
  // the schedule editor persists the expert's own tz alongside the booking rules.
  timezone?: string;
  bookingBufferBeforeMinutes?: number;
  bookingBufferAfterMinutes?: number;
  bookingMinimumNoticeMinutes?: number;
}

export interface SyncLanguageInput {
  languageId: string;
  proficiency: 'beginner' | 'intermediate' | 'advanced' | 'native';
}

/**
 * Profile-step write shape passed to `saveProfileStep`. Scalars are optional (a
 * half-filled DRAFT may omit them); the junction arrays may be empty. The
 * languages/industries are ALWAYS sent (replace-all semantics) so an empty array
 * clears the set.
 */
export interface ProfileStepWrite {
  yearStartedSalesforce?: number;
  projectCountMin?: number;
  projectLeadCountMin?: number;
  linkedinUrl?: string | null;
  isSalesforceMvp?: boolean;
  isSalesforceCta?: boolean;
  languages: SyncLanguageInput[];
  industryIds: string[];
}

export interface CompetencyRatingInput {
  productId: string;
  supportTypeId: string;
  proficiency: number;
}

export interface SyncCertInput {
  certificationId: string;
  earnedAt?: string; // ISO date string or empty
  expiresAt?: string; // ISO date string or empty
  credentialUrl?: string;
}

export interface SyncWorkHistoryInput {
  role: string;
  company: string;
  startedAt: string; // ISO date string
  endedAt?: string; // ISO date string or empty
  isCurrent: boolean;
  responsibilities?: string;
}

// ── Output types ─────────────────────────────────────────────────

/**
 * A competency row as every non-staff read sees it: the EFFECTIVE rating only. `selfProficiency`
 * is structurally absent (see `COMPETENCY_EFFECTIVE_COLUMNS`); staff read it through
 * {@link StaffApplicationWithRelations.selfRatings}.
 */
export interface ApplicationCompetencyWithRelations extends Omit<
  ExpertCompetency,
  'selfProficiency'
> {
  product: { id: string; name: string };
  supportType: { id: string; name: string; slug: string };
}

export interface ApplicationCertWithRelations extends ExpertCertification {
  certification: { id: string; name: string };
}

export interface ApplicationLanguageWithRelations extends ExpertLanguage {
  language: { id: string; name: string; code: string; flagEmoji: string | null };
}

export interface ApplicationIndustryWithRelations extends ExpertIndustry {
  industry: { id: string; name: string; slug: string };
}

/**
 * BAL-549 — the applicant, NARROWED. Ten columns, and `workosId` is structurally absent: a bare
 * `with: { user: true }` would hydrate the identity-provider key, `emailVerified`,
 * `phoneVerifiedAt`, `platformRole` and `activeCompanyId` into a read that has no use for any of
 * them. Widen this interface only alongside the `columns` narrowing it mirrors.
 */
export interface ApplicationApplicant {
  id: string;
  firstName: string | null;
  lastName: string | null;
  email: string;
  avatarUrl: string | null;
  phone: string | null;
  timezone: string | null;
  country: string | null;
  countryCode: string | null;
  deletedAt: Date | null;
}

/** BAL-549 — the agency an applicant is applying under. `stripeConnectId` is excluded. */
export interface ApplicationAgency {
  id: string;
  name: string;
  slug: string | null;
  logoUrl: string | null;
}

/**
 * BAL-549 FIX ROUND (F1) — THE APPLICANT-SAFE `expert_profiles` PROJECTION.
 *
 * ⚠⚠ THIS READ IS THE APPLICANT'S OWN (`(apply)/expert/apply/_actions/load-draft.ts` feeds it
 * straight into `expert-application-wizard.tsx`, a `'use client'` boundary, so every column on
 * it is serialised into the applicant's browser-visible RSC flight payload). Before the fix the
 * top-level select carried NO `columns:` at all, so `decline_note` — staff-only free text —
 * reached the declined applicant the decline email actively sends back to `/expert/apply`.
 *
 * OMITTED, AND WHY:
 *  - `declineNote` — staff-only. Its ONE read is {@link expertsRepository.findApplicationForStaffReview}.
 *  - `stripeConnectId` — a payments identifier no application surface renders (pre-existing
 *    over-hydration; the `agency` relation already excluded its own copy).
 *  - `searchVector` — a generated `tsvector`, never read through Drizzle.
 *  - `liveCelebrationSeenAt` — a UI acknowledgement for the post-approval go-live card (BAL-603),
 *    read only through `expertSearchabilityRepository.loadInputs`; no application surface
 *    renders it.
 *  - `agencyDepartedAt` — the agency-departure marker (ADR-1062), a checklist input and staff
 *    state; no application surface renders it. Cleared only by
 *    {@link expertsRepository.clearAgencyDeparture}, for its two callers (BAL-692).
 *  - `bookable` — the derived listing flag (ADR-1065), read by search, the public profile and
 *    the booking guard; no application surface renders it.
 *  - `featuredOnHomeAt` / `featuredOnHomeBy` — staff's marketing-home featuring decision, read
 *    only through `homeFeaturedExpertsRepository`; an applicant never sees it.
 *
 * KEPT, AND WHY (each decision column earns its place on an applicant-facing read):
 *  - `applicationStatus` — `/expert/apply/page.tsx` routes on it; the staff page gates its
 *    controls on it.
 *  - `submittedAt` — the days-waiting derivation both staff surfaces render.
 *  - `approvedAt` — `deriveExpertChecklist` and the applicant's own success page read it.
 *  - `decidedAt` / `decidedByUserId` — the staff banner's "when" and "who". Both are facts about
 *    the applicant's OWN row (a timestamp and an opaque uuid), not staff-authored content.
 *  - `declineReason` — the CATEGORY, which the applicant already receives by email (D3).
 *
 * ⚠ `Omit<>` HERE IS A COMPLETENESS GUARD, NOT COSMETIC: if `APPLICATION_PROFILE_COLUMNS` misses
 * a column this type names, the query result stops being assignable and `tsc` fails.
 */
export type ApplicationProfile = Omit<
  ExpertProfile,
  | 'declineNote'
  | 'stripeConnectId'
  | 'searchVector'
  | 'liveCelebrationSeenAt'
  | 'agencyDepartedAt'
  | 'bookable'
  | 'featuredOnHomeAt'
  | 'featuredOnHomeBy'
>;

/**
 * BAL-549 FIX ROUND (F1) — the STAFF projection: every applicant-safe column PLUS the staff-only
 * `decline_note`. Returned by {@link expertsRepository.findApplicationForStaffReview} and by
 * nothing else, so the note has exactly one read site to gate and to test.
 */
export interface StaffApplicationWithRelations extends Omit<ApplicationWithRelations, 'profile'> {
  profile: ApplicationProfile & { declineNote: string | null };
  /** The expert's own rating per cell, beside the effective one in `competencies`. Staff-only. */
  selfRatings: StaffSelfRating[];
}

/** One competency cell's self-rating. `null` means the product was added by Balo staff. */
export interface StaffSelfRating {
  productId: string;
  supportTypeId: string;
  selfProficiency: number | null;
}

// ── The staff edit and the applicant draft gate (BAL-593) ────────

/** Input for `expertsRepository.editApplicationAsStaff`. `actorUserId` comes from the session. */
export interface EditApplicationAsStaffInput {
  expertProfileId: string;
  actorUserId: string;
  edit: StaffApplicationEdit;
}

/**
 * What one staff edit produced. A discriminant, not a throw: `not_editable` and `not_found` are
 * ordinary states (a decline landed first; a stale tab). Only integrity failures throw — and a
 * throw rolls back every write and the audit row together.
 */
export type EditApplicationAsStaffResult =
  | {
      outcome: 'edited';
      /** Read from the LOCKED row — the recipient of a post-approval email. */
      applicantUserId: string;
      applicationStatus: StaffEditableApplicationStatus;
      /** The `expert_application.edited` audit row id: a uuid, so colon-free and per-write. */
      auditEventId: string;
      sections: ExpertApplicationEditSection[];
      counts: StaffApplicationEditCounts;
    }
  | { outcome: 'no_changes'; applicationStatus: StaffEditableApplicationStatus }
  | { outcome: 'not_editable'; currentStatus: ApplicationStatus }
  | { outcome: 'not_found' }
  /** The effective experience (snapshot merged with the delta) would put the lead-count floor
   *  above the project-count floor. Nothing is written and no audit row is recorded. */
  | { outcome: 'invalid_experience' };

/** One applicant wizard step's write. `none` locks and checks without writing (terms, agency). */
export type ApplicantDraftStepWrite =
  | { step: 'profile'; data: ProfileStepWrite }
  | { step: 'products'; productIds: string[]; supportTypeIds: string[] }
  | { step: 'assessment'; ratings: CompetencyRatingInput[] }
  | { step: 'certifications'; trailheadUrl: string | null; certs: SyncCertInput[] }
  | { step: 'work-history'; entries: SyncWorkHistoryInput[] }
  | { step: 'none' };

/**
 * Input for `expertsRepository.saveApplicantDraftStep`. `expertProfileId` may be omitted only on
 * the `profile` step with a `draftInput` (the first save, which may adopt an existing row).
 */
export interface SaveApplicantDraftStepInput {
  applicantUserId: string;
  expertProfileId: string | undefined;
  draftInput: CreateDraftInput | undefined;
  now: Date;
  write: ApplicantDraftStepWrite;
}

export type SaveApplicantDraftStepResult =
  | { outcome: 'saved'; expertProfileId: string }
  | { outcome: 'not_owner' }
  | { outcome: 'declined'; expertProfileId: string }
  | { outcome: 'closed'; expertProfileId: string; currentStatus: ApplicationStatus };

/** Input for `expertsRepository.saveSettingsCertifications`. */
export interface SaveSettingsCertificationsInput {
  certs: SyncCertInput[];
  trailheadUrl: string | null;
}

export type SaveSettingsCertificationsResult =
  | { outcome: 'saved' }
  | { outcome: 'locked' }
  | { outcome: 'not_found' };

/**
 * Input for `expertsRepository.saveSettingsProfile`. The scalars are always written; each array
 * is synced only when provided (replace-all semantics, so an empty array clears the set).
 */
export interface SaveSettingsProfileInput {
  headline: string | null;
  bio: string | null;
  username: string | null;
  industryIds?: string[];
  languages?: SyncLanguageInput[];
}

/** The outcome of a locked expert-settings save (`saveSettingsProfile`, `saveSettingsWorkHistory`). */
export type SaveSettingsResult = { outcome: 'saved' } | { outcome: 'not_found' };

// ── The applicant's own transitions (BAL-557) ────────────────────

/**
 * Input for the applicant transitions `submitApplication` and `reopenApplication`. There is NO
 * profile id: the row is resolved from `(applicantUserId, verticalId)` under the lock, so a
 * caller can only act on their own application. `applicantUserId` comes from the session.
 */
export interface ApplicantTransitionInput {
  applicantUserId: string;
  verticalId: string;
  now: Date;
}

export type SubmitApplicationResult =
  | {
      outcome: 'submitted';
      expertProfileId: string;
      submittedAt: Date;
      /**
       * The `expert_application.submitted` audit row id — unique per WRITE. The caller's
       * `expert.application_submitted` correlationId, so a resubmission is not deduped against
       * the first submission's retained BullMQ job.
       */
      auditEventId: string;
    }
  | { outcome: 'not_draft'; expertProfileId: string; currentStatus: ApplicationStatus }
  | { outcome: 'not_found' };

export type ReopenApplicationResult =
  | {
      outcome: 'reopened';
      expertProfileId: string;
      /** The `expert_application.reopened` audit row id. */
      auditEventId: string;
      /** The `expert_application_decisions` row the decision was archived into. */
      archivedDecisionId: string;
      /** The archived decision's `decided_at` — NULL for a legacy decline. */
      decidedAt: Date | null;
    }
  | { outcome: 'not_rejected'; currentStatus: ApplicationStatus }
  | { outcome: 'cooldown_active'; availableAt: Date }
  | { outcome: 'not_found' };

export interface ApplicationWithRelations {
  /** BAL-549 FIX ROUND (F1) — an ALLOW-LISTED projection; never the bare row. */
  profile: ApplicationProfile;
  /** BAL-549 — the applicant. NARROWED columns; never `workosId`. */
  user: ApplicationApplicant;
  /** BAL-549 — the agency the applicant is applying under; `null` for an independent expert. */
  agency: ApplicationAgency | null;
  competencies: ApplicationCompetencyWithRelations[];
  certifications: ApplicationCertWithRelations[];
  languages: ApplicationLanguageWithRelations[];
  industries: ApplicationIndustryWithRelations[];
  workHistory: WorkHistoryType[];
}

/**
 * BAL-548 / ADR-1055 — one waiting application, projected for the pending-actions queue. See
 * {@link expertsRepository.listPendingApplicationsForAlerts}.
 *
 * `userFirstName`/`userLastName` are nullable because `users` allows it, not because the join
 * can miss (it is an INNER JOIN); the finder renders a fallback label.
 */
export interface PendingApplicationAlertRow {
  expertProfileId: string;
  userFirstName: string | null;
  userLastName: string | null;
  /** The agency the applicant is applying as, or null for an independent expert. */
  agencyName: string | null;
  submittedAt: Date;
  applicationStatus: 'submitted' | 'under_review';
}

// ── The application decision (BAL-549 / ADR-1030) ────────────────

/** The two `application_status` labels a pending application may hold (orchestrator D4). */
export const PENDING_APPLICATION_STATUSES = ['submitted', 'under_review'] as const;
export type PendingApplicationStatus = (typeof PENDING_APPLICATION_STATUSES)[number];

/**
 * BAL-549 — one application decision. SERVER-DERIVED throughout: `actorUserId` comes from the
 * session, `decision` from WHICH Server Action ran, and the applicant's user id is NOT here at
 * all — it is read from the LOCKED profile row inside the transaction (see `decideApplication`).
 */
export type DecideApplicationInput = { expertProfileId: string; actorUserId: string } & (
  | { decision: 'approve' }
  | { decision: 'decline'; reason: ExpertDeclineReason; note: string }
);

/**
 * BAL-549 — what one decision produced. Every field exists because the caller's POST-COMMIT
 * fan-out or its analytics needs it: this repository cannot notify
 * (`invariants/repositories-never-notify.test.ts`), so the obligation is discharged from the
 * Server Action.
 *
 * ⚠ `outcome` IS A DISCRIMINANT, NOT A THROW. `'not_pending'` and `'not_found'` are ordinary,
 * reachable states (two staffers open the same queue row; a queue row survives a decision until
 * the next sweep) and the UI must be able to say which. Only genuine integrity failures throw.
 */
export type DecideApplicationResult =
  | {
      outcome: 'decided';
      profile: ExpertProfile;
      /** The status held immediately before the decision — `'submitted'` or `'under_review'`. */
      previousStatus: PendingApplicationStatus;
      /**
       * The applicant's `users.id`, read from the LOCKED profile row — never from the caller.
       * Recipient of `expert.application_declined`; subject of the `activeMode` write.
       */
      applicantUserId: string;
      /** For the `days_waiting` analytics property and the inline outcome line. */
      submittedAt: Date | null;
      /**
       * The `expert_application.{approved,declined}` audit row id. A uuid, so COLON-FREE, and
       * unique per WRITE rather than per state — BullMQ silently no-ops an `add` whose jobId is
       * already in the retained completed set, so an `expertProfileId`-derived key would swallow
       * a genuine second event (orchestrator D5).
       */
      auditEventId: string;
    }
  | { outcome: 'not_pending'; currentStatus: ApplicationStatus }
  | { outcome: 'not_found' };

/** BAL-549 — the `/admin/applications` filter vocabulary. `declined` reads the stored `rejected`. */
export const APPLICATION_REVIEW_FILTERS = ['pending', 'approved', 'declined'] as const;
export type ApplicationReviewFilter = (typeof APPLICATION_REVIEW_FILTERS)[number];

/**
 * BAL-549 — one row of the `/admin/applications` list. A PROJECTION, not a row select:
 * `expert_profiles` carries no display name, and the list must never hydrate a full `users` row.
 *
 * ⚠ NO `declineNote`. The list is a scannable index; the note is read on the DETAIL page only,
 * which keeps the staff-only text on exactly one surface.
 */
export interface ApplicationReviewRow {
  expertProfileId: string;
  applicantUserId: string;
  firstName: string | null;
  lastName: string | null;
  email: string;
  /** The agency the applicant is applying under; `null` for an independent expert. */
  agencyName: string | null;
  applicationStatus: ApplicationStatus;
  submittedAt: Date | null;
  decidedAt: Date | null;
  decidedByFirstName: string | null;
  decidedByLastName: string | null;
  declineReason: ExpertDeclineReason | null;
}

export interface ApplicationReviewList {
  rows: ApplicationReviewRow[];
  /**
   * Chip counts. `pending` is EVERY pending application; `approved`/`declined` count only the
   * RECENTLY-DECIDED window (`decidedSince`) — an all-time approved count would be "every expert
   * ever" and would say nothing about throughput.
   *
   * ⚠ `approved` COUNTS ROWS WITH A `decided_at`, so it EXCLUDES every pre-BAL-549 approval
   * (which has `approved_at` but no `decided_at`). That is correct and intended: this list is a
   * decision log, and a decision with no recorded decider is not one this surface can render.
   */
  counts: Record<ApplicationReviewFilter, number>;
  /** True when `rows` filled the batch — the caller must say so rather than silently capping. */
  truncated: boolean;
}

/**
 * The per-filter status predicate, shared by the row read and its chip count so the two can
 * never drift. `declined` reads the STORED `'rejected'` label (orchestrator D2).
 */
function applicationReviewPredicate(
  filter: ApplicationReviewFilter,
  decidedSince: Date
): SQL<unknown> {
  if (filter === 'pending') {
    return inArray(expertProfiles.applicationStatus, [...PENDING_APPLICATION_STATUSES]);
  }
  // `and()` of two non-undefined terms is never undefined, but its TYPE admits it; the `??`
  // keeps the signature honest without an assertion.
  //
  // ⚠ THE FALLBACK IS `false`, NOT `true` (fix round, F3). It is unreachable today, but this is
  // a filter predicate on a staff surface: an unreachable fallback that widens a result set is
  // the wrong direction on an authorization-adjacent read. A predicate that somehow degrades
  // must return NOTHING, never EVERYTHING.
  return (
    and(
      eq(expertProfiles.applicationStatus, filter === 'approved' ? 'approved' : 'rejected'),
      gte(expertProfiles.decidedAt, decidedSince)
    ) ?? sql`false`
  );
}

/**
 * BAL-549 FIX ROUND (F1) — the allow-list behind {@link ApplicationProfile}.
 *
 * ⚠ `as const` IS LOAD-BEARING. Drizzle resolves a `columns` selection from LITERAL `true`s;
 * widening these to `boolean` makes every column vanish from the inferred result type.
 *
 * ⚠ ADDING A COLUMN TO `expert_profiles` DOES NOT ADD IT HERE. That is the point: a new
 * staff-only column is absent from every applicant-facing read until somebody names it.
 */
const APPLICATION_PROFILE_COLUMNS = {
  id: true,
  userId: true,
  verticalId: true,
  type: true,
  agencyId: true,
  headline: true,
  bio: true,
  username: true,
  rateCents: true,
  trailheadUrl: true,
  linkedinUrl: true,
  websiteUrl: true,
  availableForWork: true,
  searchable: true,
  skillsLocked: true,
  yearStartedSalesforce: true,
  projectCountMin: true,
  projectLeadCountMin: true,
  isSalesforceMvp: true,
  isSalesforceCta: true,
  isCertifiedTrainer: true,
  applicationStatus: true,
  submittedAt: true,
  decidedAt: true,
  decidedByUserId: true,
  declineReason: true,
  timezone: true,
  bookingBufferBeforeMinutes: true,
  bookingBufferAfterMinutes: true,
  bookingMinimumNoticeMinutes: true,
  ratingAverage: true,
  ratingCount: true,
  createdAt: true,
  updatedAt: true,
  approvedAt: true,
} as const;

/**
 * Every `expert_competency` column EXCEPT `selfProficiency` — the projection on each relational
 * `competencies` read that reaches the public profile, expert settings or the applicant's own
 * wizard. The expert's self-rating is staff-only context; those surfaces show the effective
 * rating. `as const` is load-bearing (see `APPLICATION_PROFILE_COLUMNS`), and a new column on the
 * table stays off these reads until it is named here.
 */
const COMPETENCY_EFFECTIVE_COLUMNS = {
  id: true,
  expertProfileId: true,
  productId: true,
  supportTypeId: true,
  proficiency: true,
  createdAt: true,
  updatedAt: true,
} as const;

// ── Repository ───────────────────────────────────────────────────

export const expertsRepository = {
  /** Find expert profile by ID (used for checklist status) */
  async findProfileById(expertProfileId: string): Promise<ExpertProfile | undefined> {
    return db.query.expertProfiles.findFirst({
      where: eq(expertProfiles.id, expertProfileId),
    });
  },

  /**
   * Experts whose user is not soft-deleted, with that user's avatar, filtered by
   * the avatar URL's prefix or by username, ordered by username. Only the four columns a bulk
   * avatar replacement needs. The prefix is matched literally: `%` and `_` in it are escaped.
   */
  async listExpertAvatars(filter: ExpertAvatarFilter): Promise<ExpertAvatarRow[]> {
    const match =
      'username' in filter
        ? eq(expertProfiles.username, filter.username)
        : like(users.avatarUrl, `${escapeLikePattern(filter.avatarUrlPrefix)}%`);
    return db
      .select({
        userId: users.id,
        username: expertProfiles.username,
        firstName: users.firstName,
        avatarUrl: users.avatarUrl,
      })
      .from(expertProfiles)
      .innerJoin(users, eq(users.id, expertProfiles.userId))
      .where(and(match, isNull(users.deletedAt)))
      .orderBy(asc(expertProfiles.username));
  },

  /**
   * DISPLAY-ONLY hydration of ONE expert profile (BAL-388) — the EIGHT columns a party card
   * needs, and NOTHING else.
   *
   * ⚠⚠ THIS EXISTS TO KEEP `rateCents` OFF A CLIENT-BOUND RENDER PATH. `expert_profiles.rate_cents`
   * is the UN-MARKED-UP consultant rate; the client lens already carries the all-in charge, so a
   * payload holding both hands the client the Balo margin. `stripeConnectId` is a vendor
   * identifier with no display use at all. `findProfileById` returns both columns, and
   * TypeScript will NOT catch a spread of the full row (excess-property checking does not apply
   * to spreads). Concealment is enforced by what the row CAN hold.
   *
   * ⚠ BAL-422 WIDENED SIX COLUMNS TO EIGHT — `ratingAverage` + `ratingCount` — AND THAT LIGHTS
   * UP THREE SURFACES AT ONCE, because they all reach the expert through this ONE method:
   * the BAL-421 case party card, the BAL-388 recap party card, and (through the shared
   * `resolve-counterparty.ts` that BAL-389 hoisted) the end-of-call screen. All three are
   * ACCEPTED and INTENDED; none is a leak. The two new columns are display aggregates a
   * client already sees on the expert's public card, so adding them does not weaken the
   * concealment rationale above — `rateCents` / `stripeConnectId` remain structurally absent,
   * which is still the whole reason this method exists.
   *
   * ⚠ `ratingAverage` IS PARSED HERE, NOT PASSED THROUGH. The column is `numeric(2,1)` and
   * Drizzle infers that as `string` (`'4.3'`, not `4.3`), so this returns `number | null` via
   * `parseRatingAverage` — the ONE parse (`@balo/shared/reviews`). Callers get a number they
   * can `.toFixed(1)`; nobody downstream re-parses or `Number()`s it.
   *
   * ⚠ NULL MEANS NO REVIEWS, NEVER 0.0. Every consumer null-gates on `ratingAverage` (never on
   * `ratingCount`), because 0.0 is unrepresentable on a 1..5 scale and must never render.
   *
   * ⚠ `publicProfileUsername` IS GATED, NOT THE RAW COLUMN. It is the username only while
   * `/experts/{username}` resolves (`expertProfileIsPublic`: searchable, approved, live owner),
   * otherwise null, so a party card's profile and "Book again" links never point at a 404.
   * Searchability flips on its own and owners get suspended, so a bare `username !== null`
   * check is not enough. The raw column is deliberately not projected.
   */
  async findDisplayProfileById(expertProfileId: string): Promise<
    | {
        id: string;
        userId: string;
        agencyId: string | null;
        type: ExpertProfile['type'];
        headline: string | null;
        publicProfileUsername: string | null;
        ratingAverage: number | null;
        ratingCount: number;
      }
    | undefined
  > {
    const [row] = await db
      .select({
        id: expertProfiles.id,
        userId: expertProfiles.userId,
        agencyId: expertProfiles.agencyId,
        type: expertProfiles.type,
        headline: expertProfiles.headline,
        publicProfileUsername: publicProfileUsernameSql,
        ratingAverage: expertProfiles.ratingAverage,
        ratingCount: expertProfiles.ratingCount,
      })
      .from(expertProfiles)
      .where(eq(expertProfiles.id, expertProfileId))
      .limit(1);
    if (row === undefined) {
      return undefined;
    }
    return { ...row, ratingAverage: parseRatingAverage(row.ratingAverage) };
  },

  /**
   * The usernames of those `expertProfileIds` whose public page `/experts/{username}` resolves,
   * keyed by profile id: ONE query for a whole page of experts. A profile that is unclaimed,
   * unapproved, not searchable or owned by a soft-deleted / suspended / inactive user is absent
   * from the map, so the caller renders the name without a link. Unknown ids are absent too.
   *
   * The gate is `expertProfileIsPublic`, the rule `findPublicProfileByUsername` applies, so the
   * href built from a returned username cannot 404 on visibility. `expert_profiles` has no
   * `deleted_at`. Empty input returns an empty map without a query.
   */
  async findPublicUsernamesByProfileIds(
    expertProfileIds: readonly string[]
  ): Promise<Map<string, string>> {
    if (expertProfileIds.length === 0) return new Map();
    const rows = await db
      .select({ id: expertProfiles.id, username: expertProfiles.username })
      .from(expertProfiles)
      .where(and(inArray(expertProfiles.id, [...expertProfileIds]), expertProfileIsPublic));
    const usernames = new Map<string, string>();
    for (const row of rows) {
      if (row.username !== null) usernames.set(row.id, row.username);
    }
    return usernames;
  },

  /**
   * BAL-478 — THE ONE COLUMN the booking funding pre-check needs, and nothing else.
   *
   * ⚠ WHY NOT `findProfileById`: that returns the FULL row (`stripeConnectId`, every staff-only
   * flag). Same reasoning as `findDisplayProfileById`'s docblock — concealment is enforced by
   * what the row CAN hold, because TypeScript does not catch a spread.
   *
   * ⚠ THE RAW, UN-MARKED-UP CONSULTANT RATE (`experts.integration.test.ts` pins that invariant).
   * The Balo markup is applied by `deriveSessionEstimate` at the caller, never in `packages/db`.
   *
   * `undefined` ⇒ no such profile. `{ rateCents: null }` ⇒ the expert has set no rate; the
   * caller decides (BAL-478's gate treats it as unevaluable, never as unfunded).
   *
   * TX-COMPOSABLE (BAL-474): `executor` lets the booking funding snapshot read the rate inside its
   * one repeatable-read transaction; omitted ⇒ the base `db` (every existing caller).
   */
  async findRateCentsById(
    expertProfileId: string,
    executor: DbExecutor = db
  ): Promise<{ rateCents: number | null } | undefined> {
    const [row] = await executor
      .select({ rateCents: expertProfiles.rateCents })
      .from(expertProfiles)
      .where(eq(expertProfiles.id, expertProfileId))
      .limit(1);
    return row;
  },

  /**
   * BAL-438 — the approved-expert guard's narrow read: ownership and approval, and nothing else.
   *
   * ⚠ WHY NOT `findProfileById`: that returns the FULL row (`stripeConnectId`, `rateCents`, every
   * staff-only flag), and the guard runs on every expert-settings write. The projection means the
   * row CAN hold nothing the guard does not decide on, and it never returns the full row.
   *
   * `undefined` ⇒ no such profile. `{ approvedAt: null }` ⇒ a draft or declined profile. The
   * caller compares `userId` to the session user and decides; `expert_profiles` has no
   * `deleted_at`, so no soft-delete predicate applies.
   */
  async findApprovalById(
    expertProfileId: string
  ): Promise<{ userId: string; approvedAt: Date | null } | undefined> {
    const [row] = await db
      .select({ userId: expertProfiles.userId, approvedAt: expertProfiles.approvedAt })
      .from(expertProfiles)
      .where(eq(expertProfiles.id, expertProfileId))
      .limit(1);
    return row;
  },

  /**
   * Link an expert profile to its payout agency on the onboarding path (join / provision /
   * solo). WRITE-ONCE: the UPDATE only matches a profile whose `agency_id` is still NULL.
   * Moving an existing link goes only through `repointAgency`.
   *
   * When nothing updates, the profile's committed `agency_id` decides:
   *  - no profile → throws, so the orchestrating tx rolls back rather than linking a phantom;
   *  - the same agency → returns (an idempotent resume or double-click of `joinExisting`);
   *  - a different agency → throws `ExpertAgencyAlreadyLinkedError`, which rolls back the
   *    enclosing `joinExisting` / `provision` / `provisionSolo` transaction, so a lost race
   *    leaves no orphan agency.
   *
   * Executor-aware: the agency-resolution paths call this inside their `db.transaction`, so the
   * link commits or rolls back with the agency and membership writes. `expert_profiles` has no
   * `deletedAt`, so no soft-delete predicate applies.
   */
  async linkAgency(
    expertProfileId: string,
    agencyId: string,
    executor?: DbExecutor
  ): Promise<void> {
    const exec = executor ?? db;
    const [row] = await exec
      .update(expertProfiles)
      .set({ agencyId, updatedAt: new Date() })
      .where(and(eq(expertProfiles.id, expertProfileId), isNull(expertProfiles.agencyId)))
      .returning({ id: expertProfiles.id });
    if (row !== undefined) {
      return;
    }
    const [existing] = await exec
      .select({ agencyId: expertProfiles.agencyId })
      .from(expertProfiles)
      .where(eq(expertProfiles.id, expertProfileId))
      .limit(1);
    if (existing === undefined) {
      throw new Error(`Expert profile not found: ${expertProfileId}`);
    }
    if (existing.agencyId === agencyId) {
      return;
    }
    if (existing.agencyId === null) {
      throw new Error(`Expert profile ${expertProfileId} agency link changed during linkAgency`);
    }
    throw new ExpertAgencyAlreadyLinkedError(expertProfileId, existing.agencyId);
  },

  /**
   * Move an existing agency link: sets `agency_id` to `toAgencyId` only while it still equals
   * `fromAgencyId`. The one writer that moves a non-NULL link (the leave-agency flow). Returns
   * whether a row changed; `false` means the profile no longer points at `fromAgencyId` (or does
   * not exist), and the caller decides whether that is an error.
   */
  async repointAgency(
    expertProfileId: string,
    move: { readonly fromAgencyId: string; readonly toAgencyId: string },
    executor?: DbExecutor
  ): Promise<boolean> {
    const exec = executor ?? db;
    const rows = await exec
      .update(expertProfiles)
      .set({ agencyId: move.toAgencyId, updatedAt: new Date() })
      .where(
        and(eq(expertProfiles.id, expertProfileId), eq(expertProfiles.agencyId, move.fromAgencyId))
      )
      .returning({ id: expertProfiles.id });
    return rows.length > 0;
  },

  /**
   * Detach a profile from the agency its owner has left on the retire path (ADR-1062): clears
   * `agency_id` and stamps `agency_departed_at`, only while `agency_id` still equals
   * `fromAgencyId`. The ONLY writer that clears a non-null `agency_id`; its one caller is
   * `agencyDeparturesRepository.endAgencyMembership`. It never touches `application_status`,
   * `approved_at` or the rating roll-up, so the expert's standing survives the departure.
   * Returns whether a row changed; `false` means the profile links another agency, none, or does
   * not exist.
   */
  async detachFromAgencyOnDeparture(
    expertProfileId: string,
    fromAgencyId: string,
    executor: DbExecutor
  ): Promise<boolean> {
    const now = new Date();
    const rows = await executor
      .update(expertProfiles)
      .set({ agencyId: null, agencyDepartedAt: now, updatedAt: now })
      .where(and(eq(expertProfiles.id, expertProfileId), eq(expertProfiles.agencyId, fromAgencyId)))
      .returning({ id: expertProfiles.id });
    return rows.length > 0;
  },

  /**
   * Clear the agency-departure marker (BAL-692): sets `agency_departed_at` to NULL while it is
   * set. The ONLY writer that clears it. Its two callers are
   * `expertIdentityRepository.reattachProfile` (the profile moves to its owner's new account) and
   * `agencyDeparturesRepository.restoreAgencyMembership` (the owner is put back on the agency),
   * each on its own transaction. `searchable` is untouched: the checklist decides that later.
   * Returns whether a row changed; `false` means the marker was already clear or the profile
   * does not exist.
   */
  async clearAgencyDeparture(expertProfileId: string, executor: DbExecutor): Promise<boolean> {
    const rows = await executor
      .update(expertProfiles)
      .set({ agencyDepartedAt: null, updatedAt: new Date() })
      .where(
        and(eq(expertProfiles.id, expertProfileId), isNotNull(expertProfiles.agencyDepartedAt))
      )
      .returning({ id: expertProfiles.id });
    return rows.length > 0;
  },

  /**
   * The id of `userId`'s expert profile while it links `agencyId`, row-locked (`FOR UPDATE`) on
   * the caller's transaction so a concurrent link or repoint waits for it. `undefined` when the
   * user has no profile or it links another agency (or none).
   */
  async findProfileIdLinkedToAgencyForUpdate(
    userId: string,
    agencyId: string,
    executor: DbExecutor
  ): Promise<string | undefined> {
    const [row] = await executor
      .select({ id: expertProfiles.id })
      .from(expertProfiles)
      .where(and(eq(expertProfiles.userId, userId), eq(expertProfiles.agencyId, agencyId)))
      .limit(1)
      .for('update');
    return row?.id;
  },

  /**
   * Of `agencyIds`, the agencies with delivery by someone other than `excludeUserId`, in ONE
   * query. An agency qualifies when EITHER
   *  1. an expert profile of another user links it (`expert_profiles.agency_id`), OR
   *  2. a live project engagement pinned to it (the engagement's delivering agency) is delivered
   *     by another user's profile.
   * Arm 2 keeps a departed teammate's work visible after their profile is repointed away.
   * Requiring another person in both arms keeps an agency-of-one out: all of its links and pinned
   * work are the viewer's own. An empty input returns an empty Set without querying.
   */
  async findAgenciesWithOtherDelivery(
    agencyIds: string[],
    excludeUserId: string
  ): Promise<Set<string>> {
    if (agencyIds.length === 0) {
      return new Set();
    }
    const otherLinkedProfile = db
      .select({ one: sql`1` })
      .from(expertProfiles)
      .where(
        and(eq(expertProfiles.agencyId, agencies.id), ne(expertProfiles.userId, excludeUserId))
      );
    const otherPinnedDelivery = db
      .select({ one: sql`1` })
      .from(engagements)
      .innerJoin(expertProfiles, eq(expertProfiles.id, engagements.expertProfileId))
      .where(
        and(
          eq(engagements.deliveringAgencyId, agencies.id),
          eq(engagements.engagementType, 'project'),
          isNull(engagements.deletedAt),
          ne(expertProfiles.userId, excludeUserId)
        )
      );
    const rows = await db
      .select({ id: agencies.id })
      .from(agencies)
      .where(
        and(
          inArray(agencies.id, agencyIds),
          or(exists(otherLinkedProfile), exists(otherPinnedDelivery))
        )
      );
    return new Set(rows.map((row) => row.id));
  },

  /**
   * Focused single-column read of an expert's timezone — used by the availability
   * resolver wire-up on every webhook + staleness cron run. Returns null if the
   * profile doesn't exist (so callers can short-circuit without throwing).
   *
   * ⚠ THE SCOPED OVERLOAD (`scope.userId`) — BAL-498 fix round 3, S3. `expert_profiles` has no
   * RLS, so a bare by-id read trusts whatever id the caller supplies. Session-boundary callers
   * (the expert Calendar page's `resolveExpertScheduleTimezone`) pass `{ userId: session.user.id }`
   * to add an `AND expert_profiles.user_id = :userId` term — a no-op for a well-formed session,
   * and a fail-closed guard against a future caller passing an id it did not derive from the
   * session. Identical in shape to `expertSearchabilityRepository.loadInputs`'s S4 overload; the
   * system callers (webhook / cron) legitimately have no user and omit it.
   */
  async findTimezone(
    expertProfileId: string,
    scope?: { readonly userId: string }
  ): Promise<string | null> {
    const row = await db.query.expertProfiles.findFirst({
      where:
        scope === undefined
          ? eq(expertProfiles.id, expertProfileId)
          : and(eq(expertProfiles.id, expertProfileId), eq(expertProfiles.userId, scope.userId)),
      columns: { timezone: true },
    });
    return row?.timezone ?? null;
  },

  /**
   * The full set of resolver inputs owned by the expert — timezone + the three
   * booking rules, plus the owning `userId` — in one `columns:`-projected read
   * (never hydrate the whole row: it carries stripeConnectId and
   * PII the resolver must not see). Returns null if the profile doesn't exist
   * so the resolve-and-cache wire-up can short-circuit. Field names are the
   * resolver's own vocabulary (`bufferBeforeMinutes`, …), decoupled from the DB
   * column names.
   *
   * `userId` was added by BAL-416 fix round 1 (S1) so a caller can assert
   * `expertProfiles.userId === <session userId>` against an already-fetched
   * row instead of a second query — see `findOverrideConflicts`.
   *
   * `availableForWork` is the expert's "Available for new work" switch (BAL-591): the DB
   * availability rebuild reads it here to publish no earliest slot while paused.
   */
  async findResolverSettings(expertProfileId: string): Promise<{
    userId: string;
    timezone: string;
    bufferBeforeMinutes: number;
    bufferAfterMinutes: number;
    minimumNoticeMinutes: number;
    availableForWork: boolean;
  } | null> {
    const row = await db.query.expertProfiles.findFirst({
      where: eq(expertProfiles.id, expertProfileId),
      columns: {
        userId: true,
        timezone: true,
        bookingBufferBeforeMinutes: true,
        bookingBufferAfterMinutes: true,
        bookingMinimumNoticeMinutes: true,
        availableForWork: true,
      },
    });
    if (!row) return null;
    return {
      userId: row.userId,
      timezone: row.timezone,
      bufferBeforeMinutes: row.bookingBufferBeforeMinutes,
      bufferAfterMinutes: row.bookingBufferAfterMinutes,
      minimumNoticeMinutes: row.bookingMinimumNoticeMinutes,
      availableForWork: row.availableForWork,
    };
  },

  /**
   * Minimal lookup for the notification engine: the expert's underlying user id.
   * Used by the resolver to hydrate the `expert` recipient from an
   * `expertProfileId` (e.g. `project.request_submitted`). Returns undefined when
   * the profile doesn't exist so the resolver can short-circuit.
   */
  async findUserIdByProfileId(
    expertProfileId: string
  ): Promise<{ user: { id: string } } | undefined> {
    const row = await db.query.expertProfiles.findFirst({
      where: eq(expertProfiles.id, expertProfileId),
      columns: {},
      with: { user: { columns: { id: true } } },
    });
    return row ? { user: { id: row.user.id } } : undefined;
  },

  /**
   * Batch counterpart of `findUserIdByProfileId` for notification fan-out
   * (BAL-289): maps a set of `expertProfileId`s to their underlying user ids in
   * one query. Mirrors the single read's join shape (expert_profiles → user).
   * Unknown ids are silently skipped and the result is de-duplicated, so the
   * returned array may be shorter than `profileIds`. Returns `[]` without
   * touching the DB for empty input.
   *
   * Soft-deleted users are excluded: a deleted expert's user must never be
   * notified. `expert_profiles` has no `deletedAt`, so the filter is on the
   * joined USER row (`user.deletedAt IS NULL`).
   */
  async findUserIdsByProfileIds(profileIds: string[]): Promise<string[]> {
    if (profileIds.length === 0) return [];
    const rows = await db.query.expertProfiles.findMany({
      where: inArray(expertProfiles.id, profileIds),
      columns: {},
      with: { user: { columns: { id: true, deletedAt: true } } },
    });
    return [
      ...new Set(rows.filter((row) => row.user.deletedAt === null).map((row) => row.user.id)),
    ];
  },

  /** Find expert profile by username (for public profile page) */
  async findByUsername(username: string) {
    return db.query.expertProfiles.findFirst({
      where: eq(expertProfiles.username, username),
      with: {
        user: {
          columns: { id: true, firstName: true, lastName: true, avatarUrl: true },
        },
      },
    });
  },

  /**
   * Public profile read for /experts/[username]. Returns the full graph the
   * detail page renders. Visibility-gated: only approved + searchable profiles
   * belonging to a LIVE owner are publicly visible — drafts/unapproved/
   * non-searchable profiles, and owners that are soft-deleted, suspended or inactive,
   * resolve to undefined (→ 404). Username match is exact (the unique username index).
   *
   * The gate is `expertProfileIsPublic` (`_shared/expert-profile-public.ts`), whose owner term is
   * `expertOwnerIsLive`, the SQL twin of `userRowIsLive`. It is shared with `findPublicVisibility`,
   * search and every gated profile href (`findDisplayProfileById`,
   * `findPublicUsernamesByProfileIds`, the cases index), so a link and the page it opens cannot
   * disagree on who is visible. This read also backs the public front page's curated spotlight,
   * so a suspended expert drops off it too. The fragment's columns sit in raw `sql` for the
   * relational-alias reason its docblock records.
   *
   * `availableForWork` is projected but does NOT gate visibility: an expert who has paused new
   * work keeps a public profile, which renders the paused alternatives instead of booking.
   *
   * ⚠ WHERE-CLAUSE ONLY. No schema change, no migration, and the `rateCents` projection
   * stays the RAW un-marked-up consultant rate — the D1 markup lives at the serializer, never
   * in `packages/db`.
   */
  async findPublicProfileByUsername(username: string) {
    return db.query.expertProfiles.findFirst({
      where: and(eq(expertProfiles.username, username), expertProfileIsPublic),
      // Defense-in-depth: explicit allowlist of the ONLY top-level columns the
      // public view-model + page consume. Keeps sensitive columns
      // (stripeConnectId, internal flags) out of the RSC by construction — not
      // just by mapper discipline. If the mapper/page later needs another
      // column, the type narrows and typecheck fails until it's added here (the
      // safety mechanism working).
      // ⚠ BAL-422 added `ratingAverage` / `ratingCount` for the hero rating stat and the
      // aggregate-aware reviews section. `ratingAverage` is `numeric` ⇒ Drizzle hands back a
      // STRING here: a relational `columns:` allow-list cannot reshape or cast, so the parse
      // happens at the view boundary (`mapProfileToView` → `parseRatingAverage`), which is
      // still the ONE parse function — just called one layer out.
      columns: {
        id: true,
        username: true,
        agencyId: true,
        headline: true,
        bio: true,
        rateCents: true,
        yearStartedSalesforce: true,
        availableForWork: true,
        // ADR-1065 — the card and booking surfaces offer Book a call only when bookable.
        bookable: true,
        ratingAverage: true,
        ratingCount: true,
      },
      // Real confirmed-consultation count for the hero "consultations" stat —
      // shared scalar subquery so the public read and search list never diverge.
      extras: {
        consultationCount: sql<number>`${consultationCountExpression}::int`.as(
          'consultation_count'
        ),
      },
      with: {
        user: {
          columns: {
            id: true,
            firstName: true,
            lastName: true,
            avatarUrl: true,
            country: true,
            countryCode: true,
            timezone: true,
          },
        },
        agency: { columns: { id: true, name: true, slug: true, logoUrl: true } },
        // The paused booking card's "similar {vertical} experience" copy and its
        // vertical-scoped "Find a similar expert" search link.
        vertical: { columns: { name: true, slug: true } },
        competencies: {
          columns: COMPETENCY_EFFECTIVE_COLUMNS,
          with: {
            product: { columns: { id: true, name: true, slug: true } },
            supportType: { columns: { id: true, name: true, slug: true } },
          },
        },
        certifications: {
          with: { certification: { columns: { id: true, name: true, logoUrl: true } } },
        },
        languages: {
          with: { language: { columns: { id: true, name: true, code: true, flagEmoji: true } } },
        },
        industries: {
          with: { industry: { columns: { id: true, name: true, slug: true } } },
        },
        workHistory: {
          columns: {
            role: true,
            company: true,
            startedAt: true,
            endedAt: true,
            isCurrent: true,
            responsibilities: true,
            sortOrder: true,
          },
          orderBy: (wh, { asc }) => [asc(wh.sortOrder)],
        },
      },
    });
  },

  /**
   * BAL-236 / BAL-591 — is this profile publicly visible, and if so, is the expert taking on new
   * work? Visible is `expertProfileIsPublic` (approved AND searchable AND a live owner), the same
   * rule `findPublicProfileByUsername` (above) and `buildWhereConditions` (`expert-search.ts`)
   * apply. Do not write another visibility rule. Returns null when not visible.
   *
   * `availableForWork` rides along so the public slot route can answer a paused expert without
   * a second read; it does not affect visibility.
   *
   * Deliberately the FIRST read the public availability route performs, so an enumeration probe
   * against a random uuid costs exactly one indexed PK lookup (plus the owner's PK probe) — no
   * vendor round-trip, no four-way fan-out.
   *
   * ⚠ `expert_profiles` has NO `deleted_at` — do NOT add a soft-delete predicate ON THIS TABLE.
   * The owner's soft delete and suspension live on `users`, and are what keep a deleted or
   * suspended person's calendar complement off this public, unauthenticated endpoint.
   */
  async findPublicVisibility(
    expertProfileId: string
  ): Promise<{ availableForWork: boolean } | null> {
    const [row] = await db
      .select({ availableForWork: expertProfiles.availableForWork })
      .from(expertProfiles)
      .where(and(eq(expertProfiles.id, expertProfileId), expertProfileIsPublic))
      .limit(1);
    return row ?? null;
  },

  /**
   * BAL-705 — the expert a client is messaging: the profile's owner, display name, delivering
   * agency, whether the profile is `bookable`, and the sign-in signals the "signed in to new Balo"
   * rule reads. `null` unless the profile is public (`expertProfileIsPublic`, the rule
   * `findPublicVisibility` applies), so a paused expert IS returned (a message is allowed while
   * `available_for_work` is off) and an unsearchable, unapproved or dead-owner profile is not.
   *
   * `agencyName` is the name of the agency the profile is linked to (`expert_profiles.agency_id`),
   * `null` for an independent expert. `hasActiveCalendar` is a live `calendar_connections` row with
   * `credential_status = 'ACTIVE'`. `expert_profiles` has no `deleted_at`.
   */
  async findMessageTarget(expertProfileId: string): Promise<{
    userId: string;
    firstName: string | null;
    lastName: string | null;
    agencyName: string | null;
    bookable: boolean;
    legacyBubbleId: string | null;
    lastActiveAt: Date | null;
    hasActiveCalendar: boolean;
  } | null> {
    const [row] = await db
      .select({
        userId: expertProfiles.userId,
        firstName: users.firstName,
        lastName: users.lastName,
        agencyName: agencies.name,
        bookable: expertProfiles.bookable,
        legacyBubbleId: users.legacyBubbleId,
        lastActiveAt: users.lastActiveAt,
        hasActiveCalendar: sql<boolean>`exists (
          select 1 from ${calendarConnections}
          where ${calendarConnections.expertProfileId} = ${expertProfiles.id}
            and ${calendarConnections.deletedAt} is null
            and ${calendarConnections.credentialStatus} = 'ACTIVE'
        )`,
      })
      .from(expertProfiles)
      .innerJoin(users, eq(users.id, expertProfiles.userId))
      .leftJoin(agencies, eq(agencies.id, expertProfiles.agencyId))
      .where(and(eq(expertProfiles.id, expertProfileId), expertProfileIsPublic))
      .limit(1);
    return row ?? null;
  },

  /**
   * Whether an expert can take on new work — a new consultation case, a `direct` project
   * request, a project invite: the profile exists, is approved, searchable and
   * `available_for_work`, and the owning user is live (`userRowIsLive`, the single definition
   * of "live").
   *
   * Stricter than `findPublicVisibility`, which ignores `available_for_work`. The owner's
   * liveness is read as columns rather than filtered in WHERE so a deleted or suspended owner
   * reports `owner_not_live`, not `not_found`. `expert_profiles` has no `deleted_at`.
   */
  async findNewWorkEligibility(expertProfileId: string): Promise<NewWorkEligibility> {
    const [row] = await db
      .select({
        approvedAt: expertProfiles.approvedAt,
        searchable: expertProfiles.searchable,
        availableForWork: expertProfiles.availableForWork,
        userStatus: users.status,
        userDeletedAt: users.deletedAt,
      })
      .from(expertProfiles)
      .innerJoin(users, eq(users.id, expertProfiles.userId))
      .where(eq(expertProfiles.id, expertProfileId))
      .limit(1);

    if (!row) return { eligible: false, reason: 'not_found' };
    if (!userRowIsLive({ status: row.userStatus, deletedAt: row.userDeletedAt })) {
      return { eligible: false, reason: 'owner_not_live' };
    }
    if (row.approvedAt === null) return { eligible: false, reason: 'not_approved' };
    if (!row.searchable) return { eligible: false, reason: 'not_searchable' };
    if (!row.availableForWork) return { eligible: false, reason: 'not_available' };
    return { eligible: true };
  },

  /**
   * ADR-1065 — can a client book a case consultation with this expert? True only when
   * `expert_profiles.bookable` holds AND the profile is public (`expertProfileIsPublic`), so a
   * bookable flag left over on a delisted, unapproved or dead-owner profile never opens a
   * booking. False when the profile does not exist.
   *
   * Narrower than {@link findNewWorkEligibility}, which keeps reading `searchable` for project
   * requests and invites. The case-booking guard calls both: eligibility first, then this.
   * `expert_profiles` has no `deleted_at`.
   */
  async findBookable(expertProfileId: string): Promise<boolean> {
    const [row] = await db
      .select({ bookable: expertProfiles.bookable })
      .from(expertProfiles)
      .where(and(eq(expertProfiles.id, expertProfileId), expertProfileIsPublic))
      .limit(1);
    return row?.bookable ?? false;
  },

  /**
   * BAL-591 — the expert's "Available for new work" switch. A conditional compare-and-set:
   *
   *     UPDATE expert_profiles SET available_for_work = $v, updated_at = now()
   *      WHERE id = $id AND available_for_work <> $v
   *  RETURNING id
   *
   * and, only when a row actually changed, one `expert_work_availability.changed` audit row
   * (`{ from, to }`) in the SAME transaction (ADR-1030). A repeated or racing write to the same
   * value matches zero rows, so it is idempotent and appends nothing — the
   * `expertSearchabilityRepository.applySearchable` pattern. Self-wraps in `db.transaction`
   * when `executor` is omitted; pass a `tx` to join a caller's transaction.
   *
   * Only this column moves: weekly rules, date overrides and booking rules are untouched, so
   * resuming restores the expert's settings exactly. Cache invalidation and the availability
   * rebuild are the caller's job, gated on `changed`, after commit.
   */
  async setAvailableForWork(
    input: SetAvailableForWorkInput,
    executor?: DbExecutor
  ): Promise<{ changed: boolean }> {
    if (executor !== undefined) return setAvailableForWorkTx(executor, input);
    return db.transaction((tx) => setAvailableForWorkTx(tx, input));
  },

  /**
   * BAL-603 — stamp the one-time go-live card as seen. A single conditional UPDATE:
   *
   *     UPDATE expert_profiles SET live_celebration_seen_at = now(), updated_at = now()
   *      WHERE id = $id AND user_id = $userId AND live_celebration_seen_at IS NULL
   *  RETURNING id
   *
   * Returns `true` only when this call set the column; a repeat, a racing second tab, a profile
   * owned by another user or an unknown id all return `false` and change nothing. The `user_id`
   * predicate scopes the write to the caller's own profile. A UI acknowledgement, so no audit
   * row and no executor parameter.
   */
  async markLiveCelebrationSeen(input: {
    expertProfileId: string;
    userId: string;
  }): Promise<boolean> {
    const now = new Date();
    const updated = await db
      .update(expertProfiles)
      .set({ liveCelebrationSeenAt: now, updatedAt: now })
      .where(
        and(
          eq(expertProfiles.id, input.expertProfileId),
          eq(expertProfiles.userId, input.userId),
          isNull(expertProfiles.liveCelebrationSeenAt)
        )
      )
      .returning({ id: expertProfiles.id });
    return updated.length > 0;
  },

  /**
   * BAL-591 — what carries on if the expert pauses new work, for the confirmation dialog:
   * upcoming consultations (live `confirmed` projection rows starting at or after `now`) and
   * active projects (live `project` engagements with `status = 'active'`). One round trip: the
   * profile's PK row carrying two scalar subqueries, served by
   * `consultations_expert_status_range_idx` and `engagement_expert_idx`. An unknown profile id
   * matches no row and counts zero.
   */
  async countWorkInFlight(expertProfileId: string, now: Date): Promise<WorkInFlightCounts> {
    const upcomingConsultations = db
      .select({ n: sql<number>`count(*)::int` })
      .from(consultations)
      .where(
        and(
          eq(consultations.expertProfileId, expertProfileId),
          eq(consultations.status, 'confirmed'),
          isNull(consultations.deletedAt),
          gte(consultations.startAt, now),
          meetingHasNoDepartedEngagement(consultations.meetingId)
        )
      );
    const activeProjects = db
      .select({ n: sql<number>`count(*)::int` })
      .from(engagements)
      .where(
        and(
          eq(engagements.expertProfileId, expertProfileId),
          eq(engagements.engagementType, 'project'),
          eq(engagements.status, 'active'),
          isNull(engagements.deletedAt),
          deliveringExpertStandsInPinnedAgency(engagements)
        )
      );

    // A query builder embedded in `sql` renders parenthesised, i.e. as a scalar subquery.
    const [row] = await db
      .select({
        upcomingConsultations: sql<number>`${upcomingConsultations}`,
        activeProjects: sql<number>`${activeProjects}`,
      })
      .from(expertProfiles)
      .where(eq(expertProfiles.id, expertProfileId));
    return {
      upcomingConsultations: Number(row?.upcomingConsultations ?? 0),
      activeProjects: Number(row?.activeProjects ?? 0),
    };
  },

  /** Check if a username is available, optionally excluding a specific profile */
  async checkUsernameAvailability(username: string, excludeProfileId?: string): Promise<boolean> {
    const conditions = [eq(expertProfiles.username, username)];
    if (excludeProfileId) {
      conditions.push(not(eq(expertProfiles.id, excludeProfileId)));
    }

    const existing = await db.query.expertProfiles.findFirst({
      where: and(...conditions),
      columns: { id: true },
    });

    return !existing;
  },

  /** Find profile with all relations needed for the settings page */
  async findProfileForSettings(expertProfileId: string) {
    return db.query.expertProfiles.findFirst({
      where: eq(expertProfiles.id, expertProfileId),
      with: {
        user: {
          columns: {
            id: true,
            firstName: true,
            lastName: true,
            avatarUrl: true,
            timezone: true,
            country: true,
            countryCode: true,
          },
        },
        languages: { with: { language: true } },
        industries: { with: { industry: true } },
        workHistory: { orderBy: (wh, { asc }) => [asc(wh.sortOrder)] },
        certifications: { with: { certification: true } },
        // `aiHint` is internal prompt text (BAL-592); this read reaches a client component.
        competencies: {
          columns: COMPETENCY_EFFECTIVE_COLUMNS,
          with: { product: { columns: { aiHint: false } }, supportType: true },
        },
      },
    });
  },

  /** Find draft or submitted application for a user + vertical */
  async findApplicationByUserId(
    userId: string,
    verticalId: string
  ): Promise<ExpertProfile | undefined> {
    return db.query.expertProfiles.findFirst({
      where: and(eq(expertProfiles.userId, userId), eq(expertProfiles.verticalId, verticalId)),
    });
  },

  /**
   * Find application with all related data.
   *
   * ⚠ BAL-549 WIDENED THIS BY TWO RELATIONS — `user` and `agency` — BOTH WITH AN EXPLICIT
   * `columns` NARROWING, NEVER `true`. A bare `with: { user: true }` hydrates the FULL `users`
   * row, including `workos_id`, `email_verified`, `phone_verified_at`, `platform_role` and
   * `active_company_id` — the identity-provider key and PII this read has no use for. `agency`
   * likewise excludes `stripe_connect_id`.
   *
   * ⚠ THE APPLICANT'S OWN PAGE ALSO READS THIS (`(apply)/expert/apply/_actions/load-submitted.ts`,
   * `load-draft.ts`, `save-draft.ts`, `submit-application.ts`). The widening is ADDITIVE and the
   * added columns are the applicant's own name/email/phone and their agency's public identity —
   * nothing a staff-only lens would carry. If a future column here is staff-only, it does NOT
   * belong on this read: add a separate staff projection.
   *
   * ⚠⚠ THE TOP-LEVEL SELECT IS ALLOW-LISTED TOO (BAL-549 FIX ROUND, F1) — see
   * `APPLICATION_PROFILE_COLUMNS` / {@link ApplicationProfile}. It previously had NO `columns:`,
   * which returned the bare row: `decline_note` and `stripe_connect_id` included. This read
   * feeds `load-draft.ts` → `expert-application-wizard.tsx` (`'use client'`), so the bare row
   * was serialised into the APPLICANT'S OWN browser payload — and a declined applicant is sent
   * to exactly that page by the decline email's CTA.
   *
   * ⚠ `decline_note` IS NOT ON THIS READ AT ALL. The staff review page reads it through
   * {@link expertsRepository.findApplicationForStaffReview}, which is the only method that
   * projects it. Pinned in `expert-application-decision.integration.test.ts` §7 — removing the
   * `columns:` allow-list turns that suite red.
   */
  async findApplicationWithRelations(
    expertProfileId: string
  ): Promise<ApplicationWithRelations | undefined> {
    const profile = await db.query.expertProfiles.findFirst({
      where: eq(expertProfiles.id, expertProfileId),
      columns: APPLICATION_PROFILE_COLUMNS,
      with: {
        user: {
          columns: {
            id: true,
            firstName: true,
            lastName: true,
            email: true,
            avatarUrl: true,
            phone: true,
            timezone: true,
            country: true,
            countryCode: true,
            deletedAt: true,
          },
        },
        agency: {
          columns: { id: true, name: true, slug: true, logoUrl: true },
        },
        // `aiHint` is internal prompt text (BAL-592); this read reaches a client component.
        competencies: {
          columns: COMPETENCY_EFFECTIVE_COLUMNS,
          with: { product: { columns: { aiHint: false } }, supportType: true },
        },
        certifications: { with: { certification: true } },
        languages: { with: { language: true } },
        industries: { with: { industry: true } },
        workHistory: { orderBy: (wh, { asc }) => [asc(wh.sortOrder)] },
      },
    });

    if (!profile) return undefined;

    return {
      profile,
      user: profile.user,
      agency: profile.agency,
      competencies: profile.competencies as unknown as ApplicationCompetencyWithRelations[],
      certifications: profile.certifications as unknown as ApplicationCertWithRelations[],
      languages: profile.languages as unknown as ApplicationLanguageWithRelations[],
      industries: profile.industries as unknown as ApplicationIndustryWithRelations[],
      workHistory: profile.workHistory,
    };
  },

  /**
   * BAL-549 FIX ROUND (F1) — THE STAFF READ. Everything
   * {@link expertsRepository.findApplicationWithRelations} returns, PLUS the staff-only
   * `decline_note`.
   *
   * ⚠ A SEPARATE METHOD, NOT A FLAG ON THE APPLICANT READ. A boolean parameter would put the
   * note one wrong argument away from the applicant's own page; a separate method makes the
   * staff column reachable only from a call site that names it. Its ONE caller is
   * `/admin/applications/[profileId]/page.tsx`, which renders the note behind
   * `REVIEW_EXPERT_APPLICATIONS` (never on the page's own `VIEW_PLATFORM_ADMIN` gate).
   *
   * ⚠ THE NOTE IS FETCHED BY ITS OWN ONE-COLUMN READ rather than by re-stating the relation
   * block with a wider allow-list — one definition of the relations, one definition of the
   * allow-list, and the staff column appears in exactly one `columns:` literal in this package.
   *
   * The expert's own ratings (`selfRatings`) follow the same rule: one-purpose read, staff-only,
   * never on the relational `competencies` block that every other read shares.
   */
  async findApplicationForStaffReview(
    expertProfileId: string
  ): Promise<StaffApplicationWithRelations | undefined> {
    const [application, staffColumns, selfRatings] = await Promise.all([
      expertsRepository.findApplicationWithRelations(expertProfileId),
      db.query.expertProfiles.findFirst({
        where: eq(expertProfiles.id, expertProfileId),
        columns: { declineNote: true },
      }),
      db
        .select({
          productId: expertCompetency.productId,
          supportTypeId: expertCompetency.supportTypeId,
          selfProficiency: expertCompetency.selfProficiency,
        })
        .from(expertCompetency)
        .where(eq(expertCompetency.expertProfileId, expertProfileId)),
    ]);

    if (application === undefined) return undefined;

    return {
      ...application,
      profile: { ...application.profile, declineNote: staffColumns?.declineNote ?? null },
      selfRatings,
    };
  },

  /** Find all usernames that match a base or start with `base-` (for uniqueness suffix logic) */
  async findUsernamesWithPrefix(base: string): Promise<string[]> {
    // Escape SQL wildcard characters in the base to prevent unintended pattern matching
    const escapedBase = base
      .split('')
      .map((ch) => (ch === '%' || ch === '_' ? `\\${ch}` : ch))
      .join('');
    const rows = await db.query.expertProfiles.findMany({
      where: or(
        eq(expertProfiles.username, base),
        like(expertProfiles.username, `${escapedBase}-%`)
      ),
      columns: { username: true },
    });
    return rows.map((r) => r.username).filter((u): u is string => u !== null);
  },

  /**
   * Create initial draft profile, auto-generating a username from first/last name.
   * Behaviour-preserving wrapper over `findOrCreateDraft` (kept for factories and
   * existing callers): `findOrCreateDraft` short-circuits to an existing
   * `(user_id, vertical_id)` row when present, and otherwise inserts idempotently —
   * so first-create is unchanged while a duplicate create no longer throws.
   */
  async createDraft(data: CreateDraftInput): Promise<ExpertProfile> {
    return this.findOrCreateDraft(data);
  },

  /**
   * Idempotent draft creation, safe under retries / orphans / concurrent
   * first-saves. Never throws on `expert_user_vertical_idx` (the
   * `(user_id, vertical_id)` unique index):
   *
   * 1. SELECT-existing-first short-circuit on `(user_id, vertical_id)` — adopts an
   *    orphan or prior draft with NO insert (so it never touches the username
   *    index). This is the dominant retry/idempotency path.
   * 2. Otherwise generate a username and `INSERT ... ON CONFLICT (user_id,
   *    vertical_id) DO NOTHING RETURNING`. A username-index collision is NOT the
   *    ON CONFLICT target, so it still throws → caught by the preserved MAX_RETRIES
   *    loop (re-pick next available username), with a final null-username fallback.
   * 3. If the insert returned no row (lost a `(user_id, vertical_id)` race — the
   *    conflict was swallowed), refetch and return the winner's row; if STILL none
   *    (pathological), log + throw so callers surface a generic failure.
   *
   * Accepts an optional executor so `saveProfileStep` can create the row INSIDE its
   * transaction (a later-step failure then rolls the row back too — no orphan).
   */
  async findOrCreateDraft(data: CreateDraftInput, executor?: DbExecutor): Promise<ExpertProfile> {
    const exec = executor ?? db;

    // 1. Short-circuit: adopt an existing (orphan / prior) draft.
    const existing = await findByUserVertical(exec, data.userId, data.verticalId);
    if (existing) return existing;

    // 2. The schedule timezone starts as the one the expert chose at onboarding, never the
    //    column's bare 'UTC' default: the schedule editor shows this value, and its first save
    //    syncs it back onto `users.timezone` (schedule.ts), so a UTC default here would also
    //    overwrite the onboarding choice.
    const [owner] = await exec
      .select({ timezone: users.timezone })
      .from(users)
      .where(eq(users.id, data.userId))
      .limit(1);
    const timezone = owner?.timezone ?? 'UTC';

    // 3. Generate a username and insert idempotently on (user_id, vertical_id).
    const base = generateBaseUsername(data.firstName, data.lastName);
    const initialUsername =
      base === null ? null : pickNextAvailable(base, await this.findUsernamesWithPrefix(base));

    // Up to MAX_RETRIES username re-picks; if all collide, one final attempt with a
    // null username (graceful degradation, mirrors the prior createDraft behaviour).
    // Recursive rather than a loop: each attempt must see the previous attempt's collision,
    // so the attempts are strictly sequential.
    const MAX_RETRIES = 3;
    const attempt = async (
      username: string | null,
      usernameRetries: number
    ): Promise<ExpertProfile> => {
      try {
        return await insertDraftOrAdopt(exec, data, username, timezone);
      } catch (error: unknown) {
        // A (user_id, vertical_id) conflict is swallowed by onConflictDoNothing (not
        // thrown), so we never throw on `expert_user_vertical_idx`. The only retryable
        // throw is a username-index collision against a non-null username we set.
        if (base === null || username === null) throw error;
        if (!isUniqueViolation(error, 'expert_profiles_username_idx')) throw error;

        if (usernameRetries >= MAX_RETRIES) {
          // Exhausted re-picks: degrade to a null username and try once more.
          log.warn(
            { userId: data.userId, attemptedBase: base, attempts: usernameRetries },
            'Username generation exhausted retries, inserting without username'
          );
          return attempt(null, usernameRetries);
        }
        const nextUsername = pickNextAvailable(base, await this.findUsernamesWithPrefix(base));
        return attempt(nextUsername, usernameRetries + 1);
      }
    };
    return attempt(initialUsername, 0);
  },

  /**
   * Load a profile row by id within a transaction. Used by `saveProfileStep` on the
   * existing-id path (ownership already verified by the caller). Throws if the row
   * is missing so the orchestrating transaction rolls back rather than writing
   * children for a phantom profile.
   */
  async loadProfileTx(tx: DbExecutor, expertProfileId: string): Promise<ExpertProfile> {
    const profile = await tx.query.expertProfiles.findFirst({
      where: eq(expertProfiles.id, expertProfileId),
    });
    if (!profile) {
      throw new Error('Expert profile not found');
    }
    return profile;
  },

  /**
   * Resolve the profile for `saveProfileStep` within the transaction: load by id
   * when provided (existing draft), else find-or-create from `draftInput`. Throws
   * when neither an id nor a `draftInput` is supplied.
   */
  async resolveProfileTx(
    tx: DbExecutor,
    expertProfileId: string | undefined,
    draftInput: CreateDraftInput | undefined
  ): Promise<ExpertProfile> {
    if (expertProfileId) {
      return this.loadProfileTx(tx, expertProfileId);
    }
    if (!draftInput) {
      throw new Error('saveProfileStep requires either an expertProfileId or a draftInput');
    }
    return this.findOrCreateDraft(draftInput, tx);
  },

  /**
   * Single-transaction profile-step orchestrator (BAL-298). Runs find-or-create +
   * `updateProfile` + `syncLanguages` + `syncIndustries` in ONE `db.transaction`.
   * When `expertProfileId` is omitted, the row is created INSIDE the same tx, so a
   * failure in any later step (e.g. an invalid industry FK) rolls the just-inserted
   * `expert_profiles` row back too — leaving NO orphan row and NO partial children.
   * When an id is provided, the row predates the tx and correctly survives (only
   * this step's child writes roll back). `draftInput` is required ONLY for the
   * create path (no id); pass it when `expertProfileId` is omitted. Returns the
   * resolved profile (full row when created; the loaded row when an id was provided).
   *
   * With an `executor`, the body runs on it instead of opening its own transaction — the
   * applicant draft gate (`saveApplicantDraftStep`) runs it under the profile row lock.
   */
  async saveProfileStep(
    expertProfileId: string | undefined,
    draftInput: CreateDraftInput | undefined,
    data: ProfileStepWrite,
    executor?: DbExecutor
  ): Promise<ExpertProfile> {
    const run = async (tx: DbExecutor): Promise<ExpertProfile> => {
      const profile = await this.resolveProfileTx(tx, expertProfileId, draftInput);

      await this.updateProfile(
        profile.id,
        {
          yearStartedSalesforce: data.yearStartedSalesforce,
          projectCountMin: data.projectCountMin,
          projectLeadCountMin: data.projectLeadCountMin,
          linkedinUrl: data.linkedinUrl,
          isSalesforceMvp: data.isSalesforceMvp,
          isSalesforceCta: data.isSalesforceCta,
        },
        tx
      );
      await this.syncLanguages(profile.id, data.languages, tx);
      await this.syncIndustries(profile.id, data.industryIds, tx);

      return profile;
    };
    return executor ? run(executor) : db.transaction(run);
  },

  /**
   * Single-transaction certifications-step orchestrator (BAL-298). Runs the
   * trailhead-URL `updateProfile` + `syncCertifications` in ONE `db.transaction` so
   * a half-applied certifications save can't occur — the same write-atomicity
   * principle as `saveProfileStep`. The row must already exist (the wizard always
   * saves the profile step first). With an `executor`, the body runs on it instead of opening
   * its own transaction.
   */
  async saveCertificationsStep(
    expertProfileId: string,
    trailheadUrl: string | null,
    certs: SyncCertInput[],
    executor?: DbExecutor
  ): Promise<void> {
    const run = async (tx: DbExecutor): Promise<void> => {
      await this.updateProfile(expertProfileId, { trailheadUrl }, tx);
      await this.syncCertifications(expertProfileId, certs, tx);
    };
    if (executor) {
      await run(executor);
      return;
    }
    await db.transaction(run);
  },

  /**
   * Update profile scalar fields. Executor-aware: composes under a parent
   * transaction when one is supplied (e.g. `saveProfileStep`), else uses the base
   * client. A single UPDATE is atomic on its own, so no standalone wrapping is
   * needed.
   *
   * ⚠⚠ THE `SET` IS AN EXPLICIT ALLOW-LIST, NOT `{ ...data }`, AND THAT IS A SECURITY
   * PROPERTY (BAL-422). It used to spread the argument, which meant {@link
   * UpdateProfileInput} was the ONLY thing keeping `rating_average` / `rating_count` out of
   * this generic writer — and a type cannot do that job: TypeScript's excess-property check
   * fires on OBJECT LITERALS ONLY, so any caller passing a VARIABLE that happens to carry
   * extra keys writes them straight through. Listing the columns means the two rating
   * columns keep EXACTLY ONE writer (`reviewsRepository.recomputeRatingAggregate`, under a
   * row lock) by construction rather than by discipline.
   *
   * The same holds for every other column not listed here — `agency_id`, `approved_at`,
   * `type`, `user_id` — each of which has its own dedicated writer for the same reason.
   *
   * ⚠ PARTIAL-UPDATE SEMANTICS ARE UNCHANGED. Drizzle's `mapUpdateSet` drops `undefined`
   * values before building the statement, so an absent field is still not written, while an
   * explicit `null` still clears a nullable column. `updatedAt` is always present, so the
   * SET can never be empty (which Drizzle would reject).
   *
   * ⚠ ADDING A FIELD TO {@link UpdateProfileInput} MEANS ADDING A LINE HERE. A field in the
   * interface but not in this list is silently ignored at runtime — the one failure mode
   * this shape introduces, and the reason the interface sits directly above with the same
   * ordering.
   */
  async updateProfile(
    expertProfileId: string,
    data: UpdateProfileInput,
    executor?: DbExecutor
  ): Promise<void> {
    const exec = executor ?? db;
    await exec
      .update(expertProfiles)
      .set({
        headline: data.headline,
        bio: data.bio,
        username: data.username,
        websiteUrl: data.websiteUrl,
        yearStartedSalesforce: data.yearStartedSalesforce,
        projectCountMin: data.projectCountMin,
        projectLeadCountMin: data.projectLeadCountMin,
        linkedinUrl: data.linkedinUrl,
        trailheadUrl: data.trailheadUrl,
        isSalesforceMvp: data.isSalesforceMvp,
        isSalesforceCta: data.isSalesforceCta,
        isCertifiedTrainer: data.isCertifiedTrainer,
        rateCents: data.rateCents,
        timezone: data.timezone,
        bookingBufferBeforeMinutes: data.bookingBufferBeforeMinutes,
        bookingBufferAfterMinutes: data.bookingBufferAfterMinutes,
        bookingMinimumNoticeMinutes: data.bookingMinimumNoticeMinutes,
        updatedAt: new Date(),
      })
      .where(eq(expertProfiles.id, expertProfileId));
  },

  /**
   * Sync languages: delete all then reinsert. Executor-aware — runs inline on a
   * supplied parent transaction (one flat atomic unit with the rest of the
   * profile-step) and self-wraps in `db.transaction` when called standalone.
   */
  async syncLanguages(
    expertProfileId: string,
    languages: SyncLanguageInput[],
    executor?: DbExecutor
  ): Promise<void> {
    if (executor) {
      await syncLanguagesTx(executor, expertProfileId, languages);
      return;
    }
    await db.transaction((tx) => syncLanguagesTx(tx, expertProfileId, languages));
  },

  /**
   * Sync industries: delete all then reinsert. Executor-aware (see
   * `syncLanguages`).
   */
  async syncIndustries(
    expertProfileId: string,
    industryIds: string[],
    executor?: DbExecutor
  ): Promise<void> {
    if (executor) {
      await syncIndustriesTx(executor, expertProfileId, industryIds);
      return;
    }
    await db.transaction((tx) => syncIndustriesTx(tx, expertProfileId, industryIds));
  },

  /**
   * Sync selected products / competencies (Step 2). Applicant writer — writes the self-rating
   * too; staff never call this.
   *
   * - Deletes competencies NOT in the new set (and their proficiency rows), staff-added included.
   * - Inserts new competencies at `proficiency: 0, selfProficiency: 0` for each support type.
   * - Leaves existing competencies + proficiency untouched, so a staff-added row keeps its NULL
   *   `selfProficiency`.
   *
   * Executor-aware (see `syncLanguages`).
   */
  async syncProducts(
    expertProfileId: string,
    productIds: string[],
    supportTypeIds: string[],
    executor?: DbExecutor
  ): Promise<void> {
    if (executor) {
      await syncProductsTx(executor, expertProfileId, productIds, supportTypeIds);
      return;
    }
    await db.transaction((tx) => syncProductsTx(tx, expertProfileId, productIds, supportTypeIds));
  },

  /**
   * Update competency proficiency ratings (Step 3) via upsert. Applicant writer — writes the
   * self-rating too (`selfProficiency` follows `proficiency` on insert and on conflict with an
   * applicant-rated row); staff never call this. On a staff-added row (`selfProficiency` NULL)
   * it writes `proficiency` only, so "Added by Balo" survives. Executor-aware (see
   * `syncLanguages`).
   */
  async updateCompetencyProficiency(
    expertProfileId: string,
    ratings: CompetencyRatingInput[],
    executor?: DbExecutor
  ): Promise<void> {
    if (ratings.length === 0) return;
    if (executor) {
      await updateCompetencyProficiencyTx(executor, expertProfileId, ratings);
      return;
    }
    await db.transaction((tx) => updateCompetencyProficiencyTx(tx, expertProfileId, ratings));
  },

  /**
   * Sync certifications: delete all then reinsert. Executor-aware so the
   * certifications step can run `updateProfile` (trailhead URL) + this sync inside
   * one transaction for write-atomicity, while standalone callers (settings) keep
   * self-wrapping.
   */
  async syncCertifications(
    expertProfileId: string,
    certs: SyncCertInput[],
    executor?: DbExecutor
  ): Promise<void> {
    if (executor) {
      await syncCertificationsTx(executor, expertProfileId, certs);
      return;
    }
    await db.transaction((tx) => syncCertificationsTx(tx, expertProfileId, certs));
  },

  /**
   * Sync work history: delete all then reinsert with sortOrder. Executor-aware (see
   * `syncLanguages`).
   */
  async syncWorkHistory(
    expertProfileId: string,
    entries: SyncWorkHistoryInput[],
    executor?: DbExecutor
  ): Promise<void> {
    if (executor) {
      await syncWorkHistoryTx(executor, expertProfileId, entries);
      return;
    }
    await db.transaction((tx) => syncWorkHistoryTx(tx, expertProfileId, entries));
  },

  /**
   * The user's application that is AWAITING A DECISION (`submitted` or `under_review`), or
   * `undefined` — what the dashboard's "under review" banner needs, and nothing more. Projects
   * `submittedAt` only: never the bare row, which carries `decline_note` and payout identifiers.
   * The newest submission wins if a user ever holds more than one (one profile per vertical).
   */
  async findPendingApplicationByUserId(
    userId: string
  ): Promise<{ submittedAt: Date | null } | undefined> {
    const [row] = await db
      .select({ submittedAt: expertProfiles.submittedAt })
      .from(expertProfiles)
      .where(
        and(
          eq(expertProfiles.userId, userId),
          inArray(expertProfiles.applicationStatus, ['submitted', 'under_review'])
        )
      )
      // NULLS LAST: Postgres sorts NULL first under DESC, which would let a row with no
      // submission time outrank a real one.
      .orderBy(sql`${expertProfiles.submittedAt} DESC NULLS LAST`)
      .limit(1);
    return row;
  },

  /**
   * BAL-557 — SUBMIT AN EXPERT APPLICATION (`draft → submitted`). ONE `db.transaction`: lock the
   * applicant's own profile row, re-check `draft` under the lock, set `submitted` with a fresh
   * `submitted_at`, and append ONE `expert_application.submitted` audit row LAST. The same path
   * serves a first submit and a resubmit after `reopenApplication`.
   *
   * ⚠ THE ROW IS RESOLVED FROM THE APPLICANT, NEVER FROM A PROFILE ID. There is no id parameter
   * (`lockApplicantProfileRow`), so a caller cannot submit someone else's application.
   *
   * ⚠ `submitted_at` IS REFRESHED ON EVERY SUBMIT. The pending-application alert finder
   * (`listPendingApplicationsForAlerts`) keys on it, so a resubmission reads as newly pending.
   *
   * ⚠ THE AUDIT ROW ID IS THE NOTIFICATION KEY. The caller publishes
   * `expert.application_submitted` after commit with `correlationId` = the returned
   * `auditEventId` (`buildExpertApplicationSubmittedPayload`), unique per write. This repository
   * notifies nobody (`invariants/repositories-never-notify.test.ts`).
   *
   * Fixed audit metadata: `{ previousStatus: 'draft', applicantUserId, resubmission }`, where
   * `resubmission` is true when the application has a live archived decision.
   *
   * Returns a discriminated outcome; `not_draft` and `not_found` are ordinary states (a double
   * submit, a stale tab, a still-`rejected` row).
   */
  async submitApplication(input: ApplicantTransitionInput): Promise<SubmitApplicationResult> {
    return db.transaction(async (tx) => {
      const current = await lockApplicantProfileRow(tx, input.applicantUserId, input.verticalId);
      if (current === undefined) return { outcome: 'not_found' };

      if (current.applicationStatus !== 'draft') {
        return {
          outcome: 'not_draft',
          expertProfileId: current.id,
          currentStatus: current.applicationStatus,
        };
      }

      const [updated] = await tx
        .update(expertProfiles)
        .set({ applicationStatus: 'submitted', submittedAt: input.now, updatedAt: input.now })
        .where(eq(expertProfiles.id, current.id))
        .returning({ id: expertProfiles.id });
      if (updated === undefined) {
        throw new Error(`Failed to submit expert application: ${current.id}`);
      }

      const resubmission = await expertApplicationDecisionsRepository.existsForProfileTx(
        tx,
        current.id
      );

      // The audit row, LAST. Fixed key set — `audit_events` is append-only.
      const auditRow = await auditEventsRepository.record(
        {
          actorUserId: input.applicantUserId,
          action: 'expert_application.submitted',
          entityType: 'expert_profile',
          entityId: current.id,
          metadata: {
            previousStatus: 'draft',
            applicantUserId: input.applicantUserId,
            resubmission,
          },
        },
        tx
      );

      return {
        outcome: 'submitted',
        expertProfileId: current.id,
        submittedAt: input.now,
        auditEventId: auditRow.id,
      };
    });
  },

  /**
   * BAL-557 — START A NEW APPLICATION AFTER A DECLINE (`rejected → draft`). The ONLY route from
   * `rejected` back to a writable row; `classifyApplicantDraftWrite` keeps refusing every write to
   * a still-`rejected` row. ONE `db.transaction`, modelled on `decideApplication`:
   *
   *  1. Lock the applicant's own profile row (`lockApplicantProfileRow` — no profile id
   *     parameter, so ownership holds by construction). No row → `not_found`.
   *  2. Re-check `rejected` under the lock → else `not_rejected` (a double click or second tab
   *     sees `draft`).
   *  3. Read `expert_reapply_cooldown_days` AT CALL TIME on the same transaction. While
   *     `now < decided_at + N days` → `cooldown_active` with the date. A legacy decline with a NULL
   *     `decided_at` has no cooldown.
   *  4. Archive the decision: copy `decided_at`, `decided_by_user_id`, `decline_reason`,
   *     `decline_note` and `submitted_at` from the LOCKED row into `expert_application_decisions`.
   *  5. ONE profile UPDATE: `draft`, and those five columns NULL. `approved_at` and
   *     `skills_locked` are untouched (a declined application never had either).
   *  6. Reset the ratings: every applicant-rated competency the staff adjusted away from the
   *     applicant's own rating (`self_proficiency IS NOT NULL AND proficiency IS DISTINCT FROM
   *     self_proficiency`) gets `proficiency := self_proficiency`, undoing the adjustment. A row
   *     already equal to the applicant's rating is left untouched (its `updated_at` does not move).
   *     A staff-added row (`self_proficiency IS NULL`, "Added by Balo") keeps its row and its
   *     staff rating.
   *  7. Append ONE `expert_application.reopened` audit row LAST, with fixed metadata
   *     `{ previousStatus: 'rejected', applicantUserId, archivedDecisionId, cooldownDays,
   *     ratingsReset }`, where `ratingsReset` counts only the rows actually changed in step 6
   *     (staff adjustments undone) — `audit_events` is append-only, so this count can never be
   *     corrected after the fact.
   *
   * ⚠ THE NOTE NEVER LEAVES ITS TWO HOMES. The audit row records the archived row's id, never the
   * note text; the archive row is read only by the staff review page.
   *
   * ⚠ THIS REPOSITORY NOTIFIES NOBODY (`invariants/repositories-never-notify.test.ts`), and the
   * reopen publishes nothing.
   */
  async reopenApplication(input: ApplicantTransitionInput): Promise<ReopenApplicationResult> {
    return db.transaction(async (tx) => {
      // 1. Lock the applicant's own row.
      const current = await lockApplicantProfileRow(tx, input.applicantUserId, input.verticalId);
      if (current === undefined) return { outcome: 'not_found' };

      // 2. Only a declined application reopens.
      if (current.applicationStatus !== 'rejected') {
        return { outcome: 'not_rejected', currentStatus: current.applicationStatus };
      }

      // 3. The cooldown, read at call time on this transaction.
      const cooldown = await platformSettingsRepository.get('expert_reapply_cooldown_days', tx);
      const cooldownDays = cooldown.value;
      const availableAt = reapplyAvailableAt(current.decidedAt, cooldownDays);
      // `availableAt !== null` narrows the type; an active cooldown always has a date.
      if (
        availableAt !== null &&
        isReapplyCooldownActive(current.decidedAt, cooldownDays, input.now)
      ) {
        return { outcome: 'cooldown_active', availableAt };
      }

      // 4. Archive the decision from the LOCKED row.
      const archived = await expertApplicationDecisionsRepository.archiveTx(tx, {
        expertProfileId: current.id,
        decision: 'declined',
        decidedAt: current.decidedAt,
        decidedByUserId: current.decidedByUserId,
        declineReason: current.declineReason,
        declineNote: current.declineNote,
        submittedAt: current.submittedAt,
      });

      // 5. Back to draft, with the decision floor cleared.
      const [updated] = await tx
        .update(expertProfiles)
        .set({
          applicationStatus: 'draft',
          decidedAt: null,
          decidedByUserId: null,
          declineReason: null,
          declineNote: null,
          submittedAt: null,
          updatedAt: input.now,
        })
        .where(eq(expertProfiles.id, current.id))
        .returning({ id: expertProfiles.id });
      if (updated === undefined) {
        throw new Error(`Failed to reopen expert application: ${current.id}`);
      }

      // 6. Applicant-rated cells back to the applicant's own rating — only the ones a staff
      // adjustment actually moved away from it, so an unchanged row keeps its `updated_at`.
      const reset = await tx
        .update(expertCompetency)
        .set({ proficiency: sql`${expertCompetency.selfProficiency}`, updatedAt: input.now })
        .where(
          and(
            eq(expertCompetency.expertProfileId, current.id),
            isNotNull(expertCompetency.selfProficiency),
            sql`${expertCompetency.proficiency} IS DISTINCT FROM ${expertCompetency.selfProficiency}`
          )
        )
        .returning({ id: expertCompetency.id });

      // 7. The audit row, LAST. Fixed key set — `audit_events` is append-only. Never the note.
      const auditRow = await auditEventsRepository.record(
        {
          actorUserId: input.applicantUserId,
          action: 'expert_application.reopened',
          entityType: 'expert_profile',
          entityId: current.id,
          metadata: {
            previousStatus: 'rejected',
            applicantUserId: input.applicantUserId,
            archivedDecisionId: archived.id,
            cooldownDays,
            ratingsReset: reset.length,
          },
        },
        tx
      );

      return {
        outcome: 'reopened',
        expertProfileId: current.id,
        auditEventId: auditRow.id,
        archivedDecisionId: archived.id,
        decidedAt: current.decidedAt,
      };
    });
  },

  /**
   * BAL-549 / ADR-1030 — DECIDE AN EXPERT APPLICATION. ONE `db.transaction` that flips the
   * profile to its terminal status, stamps all four ADR-1030 floor columns, switches the
   * applicant's `active_mode` to `'expert'` on the APPROVE arm, and appends ONE
   * `expert_application.{approved,declined}` audit row. Modelled on
   * `projectRequestsRepository.close()` — the shipped "lock FOR UPDATE + write + audit row in
   * ONE transaction" precedent — scaled down.
   *
   * ⚠⚠ THIS REPLACES `approveApplication`, WHICH RAN AS TWO UNTRANSACTIONED CALLS WITH NO AUDIT
   * ROW (`admin-dev/_actions/approve-expert.ts`). A crash between them left an approved expert
   * stuck in the client workspace, with nothing recording who approved them. Both halves now
   * commit or roll back together.
   *
   * ⚠⚠ THE APPLICANT'S USER ID IS READ FROM THE LOCKED ROW, NEVER FROM THE CALLER. The deleted
   * action took `userId` as its SECOND ARGUMENT and wrote `active_mode` to whatever it was
   * handed — an IDOR: approve profile A while flipping user B into the expert workspace. There
   * is no parameter for it here, so the class is structurally unreachable.
   *
   * ⚠ BOTH PENDING LABELS ARE ACCEPTED (orchestrator D4). The deleted `approveApplication`
   * guarded on `'submitted'` ONLY, while the BAL-548 finder, the partial index and
   * `listPendingApplicationsForAlerts` all treat `('submitted','under_review')` as pending. A
   * queue row that cannot be actioned is exactly the bug this must not ship. `'under_review'`
   * has no writer today; that is latent, not dead.
   *
   * ⚠ THE STORED DECLINE LABEL IS `'rejected'`, AND EVERY SURFACE SAYS "DECLINED" — a
   * DELIBERATE, DOCUMENTED divergence (orchestrator D2). `'rejected'` shipped in migration
   * 0000's original `CREATE TYPE application_status` and already has readers
   * (`(apply)/expert/apply/review/page.tsx` redirects a declined applicant back to the wizard;
   * BAL-551's Lookup renders a sub-label). Changing the stored label would be a migration and a
   * data backfill to buy a synonym. The AUDIT ACTION and the NOTIFICATION EVENT are both named
   * `…declined`, against a `rejected` column, on purpose.
   *
   * ⚠ `approved_at` IS STILL WRITTEN ON THE APPROVE ARM, beside `decided_at`, with the SAME
   * `Date`. Four shipped readers depend on it (`findPublicProfileByUsername`,
   * `findPublicVisibility`, `platform-lookup.ts`, `deriveExpertChecklist`) and searchability is out
   * of BAL-549's scope. It is NOT cleared on the decline arm — a declined application never had
   * one.
   *
   * ⚠ THE APPROVE ARM ALSO SETS `skills_locked` (BAL-593 Decision 4) and records
   * `skillsLocked: true` in its audit metadata. From approval on, the expert cannot change their
   * products, ratings or certifications from settings; Balo staff edit them through
   * `editApplicationAsStaff`. The decline arm leaves the flag alone.
   *
   * ⚠ `decline_note` IS NOT COPIED INTO THE AUDIT ROW. The row records `hasNote: boolean` and
   * nothing more (the `project_request.closed` precedent) — the column is the note's ONLY home,
   * so a leak has exactly one place to happen and one place to be tested.
   *
   * ⚠ THIS REPOSITORY NOTIFIES NOBODY, and cannot
   * (`invariants/repositories-never-notify.test.ts`). The caller owns the POST-COMMIT publish of
   * `expert.application_declined`, using the returned `auditEventId` as half of its compound,
   * colon-free correlationId.
   *
   * LOCK ORDER: the profile row, then the user row, in that fixed order, so two concurrent
   * decisions on the same application queue rather than deadlock. Only the PROFILE row is taken
   * with an explicit `FOR UPDATE`; the user row is locked implicitly, by its own `UPDATE`, on
   * the approve arm only (fix round, F6 — the previous wording said "both are taken
   * `FOR UPDATE`", which over-claimed). Equivalent for ordering, and worth stating precisely:
   * on the DECLINE arm no user-row lock is taken at all, because no user row is written.
   *
   * Returns a DISCRIMINATED outcome; throws only on genuine integrity failure (the `UPDATE`
   * matching zero rows after the lock succeeded).
   */
  async decideApplication(input: DecideApplicationInput): Promise<DecideApplicationResult> {
    return db.transaction(async (tx) => {
      const now = new Date();

      // 1. Lock the profile row.
      const [current] = await tx
        .select()
        .from(expertProfiles)
        .where(eq(expertProfiles.id, input.expertProfileId))
        .for('update');

      if (current === undefined) return { outcome: 'not_found' };

      // 2. Refuse a non-pending application, for free — BOTH pending labels (D4).
      if (
        current.applicationStatus !== 'submitted' &&
        current.applicationStatus !== 'under_review'
      ) {
        return { outcome: 'not_pending', currentStatus: current.applicationStatus };
      }
      const previousStatus = current.applicationStatus;
      const applicantUserId = current.userId; // ← from the LOCKED ROW, never the caller

      // 3. The profile write. ONE statement, all four floor columns.
      const [updated] = await tx
        .update(expertProfiles)
        .set(
          input.decision === 'approve'
            ? {
                applicationStatus: 'approved',
                approvedAt: now,
                decidedAt: now,
                decidedByUserId: input.actorUserId,
                // Approval locks expertise: from here only Balo staff change it.
                skillsLocked: true,
                updatedAt: now,
              }
            : {
                applicationStatus: 'rejected',
                decidedAt: now,
                decidedByUserId: input.actorUserId,
                declineReason: input.reason,
                declineNote: input.note,
                updatedAt: now,
              }
        )
        .where(eq(expertProfiles.id, input.expertProfileId))
        .returning();

      if (updated === undefined) {
        throw new Error(`Failed to update expert profile: ${input.expertProfileId}`);
      }

      // 4. APPROVE ARM ONLY — put the new expert into the expert workspace.
      //    ⚠ `deleted_at IS NULL` guarded: this write is reachable from a request path, so it
      //    must never resurrect a soft-deleted user's row (`usersRepository.updateTimezone`'s
      //    rule). A soft-deleted applicant still gets the profile decision — there is nothing
      //    to un-decide — but no `users` write.
      if (input.decision === 'approve') {
        await tx
          .update(users)
          .set({ activeMode: 'expert', updatedAt: now })
          .where(and(eq(users.id, applicantUserId), isNull(users.deletedAt)));
      }

      // 5. The audit row, LAST — an audit row must never outlive a rolled-back decision.
      //
      // ⚠ FIXED METADATA CONTRACT. `audit_events` is APPEND-ONLY — no `updated_at`, no
      // backfill — so this shape is unrecoverable if wrong. Asserted key-by-key in
      // `expert-application-decision.integration.test.ts`.
      //
      // ⚠ `hasNote`, NEVER THE NOTE TEXT.
      const auditRow = await auditEventsRepository.record(
        {
          actorUserId: input.actorUserId,
          action:
            input.decision === 'approve'
              ? 'expert_application.approved'
              : 'expert_application.declined',
          entityType: 'expert_profile', // the `_shared/schedule-audit.ts` spelling
          entityId: input.expertProfileId,
          metadata: {
            previousStatus,
            applicantUserId,
            ...(input.decision === 'decline'
              ? { reason: input.reason, hasNote: input.note.length > 0 }
              : { skillsLocked: true }),
          },
        },
        tx
      );

      return {
        outcome: 'decided',
        profile: updated,
        previousStatus,
        applicantUserId,
        submittedAt: updated.submittedAt,
        auditEventId: auditRow.id,
      };
    });
  },

  /**
   * BAL-593 — A BALO-STAFF EDIT OF AN EXPERT APPLICATION. ONE `db.transaction`: lock the profile
   * row, re-check its status, read the snapshot under that lock, plan the delta against it, write
   * the changes, and append ONE `expert_application.edited` audit row last. Modelled on
   * `decideApplication`, and it takes the same profile `FOR UPDATE`, so an edit and a decision
   * serialise: a decline that commits first makes this return `not_editable`; an approval that
   * commits first leaves the edit valid (and the caller then emails, because it is now live).
   *
   * ⚠ EVERY "BEFORE" VALUE COMES FROM THE LOCKED READ, never from the client
   * (`planStaffApplicationEdit`). A delta that plans to nothing returns `no_changes`: no write,
   * no audit row. An effective lead-count floor above the effective project-count floor
   * (`staffEditExperienceIsInvalid`, checked against the snapshot BEFORE planning) returns
   * `invalid_experience` the same way: no write, no audit row.
   *
   * ⚠ STAFF WRITE `proficiency` ONLY. A rating change never touches `self_proficiency`; a
   * staff-added product inserts it as NULL ("added by Balo"), and its conflict arm sets
   * `proficiency` alone, so a concurrent applicant-authored row keeps its self-rating.
   *
   * ⚠ NEVER WRITES `skills_locked`, the status or the `decided_*` columns. Staff edits ignore the
   * lock: it is the expert's lock, not Balo's. Lock order: the profile, then its children; the
   * `users` row is not touched.
   *
   * ⚠ THIS REPOSITORY NOTIFIES NOBODY (`invariants/repositories-never-notify.test.ts`). The
   * caller publishes the post-approval email after commit, keyed on the returned `auditEventId`.
   */
  async editApplicationAsStaff(
    input: EditApplicationAsStaffInput
  ): Promise<EditApplicationAsStaffResult> {
    return db.transaction(async (tx) => {
      // 1. Lock the profile row.
      const current = await lockProfileRow(tx, input.expertProfileId);
      if (current === undefined) return { outcome: 'not_found' };

      // 2. Only `submitted` / `under_review` / `approved` are editable (draft and rejected are not).
      const status = current.applicationStatus;
      if (!isStaffEditableStatus(status)) {
        return { outcome: 'not_editable', currentStatus: status };
      }

      // 3-4. Snapshot under the lock, then plan.
      const snapshot = await readStaffEditSnapshot(tx, current);
      if (staffEditExperienceIsInvalid(snapshot.profile, input.edit.experience)) {
        return { outcome: 'invalid_experience' };
      }
      const plan = planStaffApplicationEdit(snapshot, input.edit);
      if (plan.sections.length === 0) return { outcome: 'no_changes', applicationStatus: status };

      // 5. The writes.
      const expertProfileId = current.id;
      const now = new Date();
      if (plan.experience !== null) {
        await this.updateProfile(expertProfileId, plan.experience, tx);
      }
      if (plan.languages !== null) {
        await syncLanguagesTx(tx, expertProfileId, plan.languages);
      }
      if (plan.industryIds !== null) {
        await syncIndustriesTx(tx, expertProfileId, plan.industryIds);
      }
      if (plan.productIdsToRemove.length > 0) {
        await tx
          .delete(expertCompetency)
          .where(
            and(
              eq(expertCompetency.expertProfileId, expertProfileId),
              inArray(expertCompetency.productId, plan.productIdsToRemove)
            )
          );
      }
      if (plan.competenciesToInsert.length > 0) {
        await tx
          .insert(expertCompetency)
          .values(
            plan.competenciesToInsert.map((c) => ({
              expertProfileId,
              productId: c.productId,
              supportTypeId: c.supportTypeId,
              proficiency: c.proficiency,
              selfProficiency: null,
            }))
          )
          .onConflictDoUpdate({
            target: [
              expertCompetency.expertProfileId,
              expertCompetency.productId,
              expertCompetency.supportTypeId,
            ],
            set: { proficiency: sql`excluded.proficiency`, updatedAt: now },
          });
      }
      // Sequential: the updates run on the transaction's single connection, in plan order.
      await mapWithConcurrency(plan.ratingUpdates, 1, async (rating) => {
        await tx
          .update(expertCompetency)
          .set({ proficiency: rating.proficiency, updatedAt: now })
          .where(
            and(
              eq(expertCompetency.expertProfileId, expertProfileId),
              eq(expertCompetency.productId, rating.productId),
              eq(expertCompetency.supportTypeId, rating.supportTypeId)
            )
          );
      });
      if (plan.certificationIdsToRemove.length > 0) {
        await tx
          .delete(expertCertifications)
          .where(
            and(
              eq(expertCertifications.expertProfileId, expertProfileId),
              inArray(expertCertifications.certificationId, plan.certificationIdsToRemove)
            )
          );
      }
      if (plan.certificationIdsToAdd.length > 0) {
        // Retained certifications are never deleted and re-inserted, so their earned / expiry /
        // credential metadata is untouched.
        await tx
          .insert(expertCertifications)
          .values(
            plan.certificationIdsToAdd.map((certificationId) => ({
              expertProfileId,
              certificationId,
            }))
          )
          .onConflictDoNothing({
            target: [expertCertifications.expertProfileId, expertCertifications.certificationId],
          });
      }

      // 6. The audit row, LAST. Fixed key set — `audit_events` is append-only.
      const metadata = {
        applicationStatus: status,
        applicantUserId: current.userId,
        ...plan.changes,
      } satisfies ExpertApplicationEditedAuditMetadata;
      const auditRow = await auditEventsRepository.record(
        {
          actorUserId: input.actorUserId,
          action: 'expert_application.edited',
          entityType: 'expert_profile',
          entityId: expertProfileId,
          metadata,
        },
        tx
      );

      return {
        outcome: 'edited',
        applicantUserId: current.userId,
        applicationStatus: status,
        auditEventId: auditRow.id,
        sections: plan.sections,
        counts: plan.counts,
      };
    });
  },

  /**
   * BAL-593 H1 — THE APPLICANT WIZARD'S ONE WRITE PATH. ONE `db.transaction`: resolve the row,
   * lock it `FOR UPDATE`, check ownership and writability under that lock, and only then run the
   * step's writer on the same transaction. The lock is the one `editApplicationAsStaff` and
   * `decideApplication` take, so an applicant save and a staff write serialise and the later one
   * sees the earlier one's committed status.
   *
   * ⚠ THE CREATE PATH ADOPTS. With no id, `findOrCreateDraft` returns an EXISTING
   * `(user, vertical)` row of any status — a fresh tab would otherwise rewrite a submitted or
   * approved profile. The row is resolved first, then locked by id, then checked, exactly like
   * the id path.
   *
   * Writability is `classifyApplicantDraftWrite` (`@balo/shared/experts`): `draft` and a
   * `submitted` row inside the post-submit grace are writable; `rejected` is `declined`;
   * everything else is `closed`. `none` locks and checks without writing.
   */
  async saveApplicantDraftStep(
    input: SaveApplicantDraftStepInput
  ): Promise<SaveApplicantDraftStepResult> {
    return db.transaction(async (tx) => {
      // 1. Resolve the id.
      let expertProfileId = input.expertProfileId;
      if (expertProfileId === undefined) {
        if (input.write.step !== 'profile' || input.draftInput === undefined) {
          throw new Error(
            'saveApplicantDraftStep requires an expertProfileId outside a first save'
          );
        }
        expertProfileId = (await this.findOrCreateDraft(input.draftInput, tx)).id;
      }

      // 2. Lock it, then check ownership under the lock.
      const current = await lockProfileRow(tx, expertProfileId);
      if (current?.userId !== input.applicantUserId) return { outcome: 'not_owner' };

      // 3. Writability, against the LOCKED status.
      const decision = classifyApplicantDraftWrite(
        current.applicationStatus,
        current.submittedAt,
        input.now
      );
      if (decision === 'declined') return { outcome: 'declined', expertProfileId };
      if (decision === 'closed') {
        return { outcome: 'closed', expertProfileId, currentStatus: current.applicationStatus };
      }

      // 4. The step's write, on the same transaction.
      const { write } = input;
      switch (write.step) {
        case 'profile':
          await this.saveProfileStep(expertProfileId, undefined, write.data, tx);
          break;
        case 'products':
          await this.syncProducts(expertProfileId, write.productIds, write.supportTypeIds, tx);
          break;
        case 'assessment':
          await this.updateCompetencyProficiency(expertProfileId, write.ratings, tx);
          break;
        case 'certifications':
          await this.saveCertificationsStep(expertProfileId, write.trailheadUrl, write.certs, tx);
          break;
        case 'work-history':
          await this.syncWorkHistory(expertProfileId, write.entries, tx);
          break;
        case 'none':
          break;
      }

      return { outcome: 'saved', expertProfileId };
    });
  },

  /**
   * BAL-593 — the expert-settings certifications save, with the expertise lock checked IN the
   * write's transaction. Locks the profile `FOR UPDATE` (the lock `decideApplication` takes, so
   * an approval that commits first is seen here as locked), then:
   *
   * - locked, and the incoming cert set differs from the stored one in EITHER direction →
   *   `locked`, nothing written;
   * - locked, same set → only `trailheadUrl` is written; cert rows (and their metadata) are
   *   untouched;
   * - unlocked → the full cert sync plus `trailheadUrl`.
   */
  async saveSettingsCertifications(
    expertProfileId: string,
    input: SaveSettingsCertificationsInput
  ): Promise<SaveSettingsCertificationsResult> {
    return db.transaction(async (tx) => {
      const current = await lockProfileRow(tx, expertProfileId);
      if (current === undefined) return { outcome: 'not_found' };

      if (current.skillsLocked) {
        const stored = await tx
          .select({ certificationId: expertCertifications.certificationId })
          .from(expertCertifications)
          .where(eq(expertCertifications.expertProfileId, expertProfileId));
        const storedIds = new Set(stored.map((c) => c.certificationId));
        const incomingIds = new Set(input.certs.map((c) => c.certificationId));
        const unchanged =
          storedIds.size === incomingIds.size && [...incomingIds].every((id) => storedIds.has(id));
        if (!unchanged) return { outcome: 'locked' };

        await this.updateProfile(expertProfileId, { trailheadUrl: input.trailheadUrl }, tx);
        return { outcome: 'saved' };
      }

      await syncCertificationsTx(tx, expertProfileId, input.certs);
      await this.updateProfile(expertProfileId, { trailheadUrl: input.trailheadUrl }, tx);
      return { outcome: 'saved' };
    });
  },

  /**
   * BAL-557 — the expert-settings profile save (headline, bio, username, and the industry and
   * language sets) in ONE transaction under the profile row lock, the
   * `saveSettingsCertifications` pattern.
   *
   * ⚠ THE LOCK IS WHAT PREVENTS A DEADLOCK WITH A STAFF EDIT. `editApplicationAsStaff` locks the
   * profile, then deletes and reinserts the same child rows. Unlocked, this save would hold
   * child-row locks and then need the profile's `FOR KEY SHARE` for its FK inserts while the
   * staff edit held the profile and waited on those children — a cycle. Taking the profile lock
   * first gives both writers one order: the profile, then its children.
   *
   * The scalars are always written; `industryIds` / `languages` are synced only when provided.
   */
  async saveSettingsProfile(
    expertProfileId: string,
    input: SaveSettingsProfileInput
  ): Promise<SaveSettingsResult> {
    return db.transaction(async (tx) => {
      const current = await lockProfileRow(tx, expertProfileId);
      if (current === undefined) return { outcome: 'not_found' };

      await this.updateProfile(
        expertProfileId,
        { headline: input.headline, bio: input.bio, username: input.username },
        tx
      );
      if (input.industryIds !== undefined) {
        await syncIndustriesTx(tx, expertProfileId, input.industryIds);
      }
      if (input.languages !== undefined) {
        await syncLanguagesTx(tx, expertProfileId, input.languages);
      }
      return { outcome: 'saved' };
    });
  },

  /**
   * BAL-557 — the expert-settings work-history save (delete-all then reinsert) in ONE transaction
   * under the profile row lock, for the same lock-order reason as `saveSettingsProfile`.
   */
  async saveSettingsWorkHistory(
    expertProfileId: string,
    entries: SyncWorkHistoryInput[]
  ): Promise<SaveSettingsResult> {
    return db.transaction(async (tx) => {
      const current = await lockProfileRow(tx, expertProfileId);
      if (current === undefined) return { outcome: 'not_found' };

      await syncWorkHistoryTx(tx, expertProfileId, entries);
      return { outcome: 'saved' };
    });
  },

  /**
   * BAL-549 — the `/admin/applications` list read. ONE filter arm per call plus the three chip
   * counts, in one round trip's worth of queries.
   *
   * PENDING arm: `('submitted','under_review')`, OLDEST SUBMISSION FIRST — rides
   * `expert_profiles_pending_application_idx`. Same predicate as
   * `listPendingApplicationsForAlerts` so the list and the queue agree on WHICH applications are
   * pending (they deliberately disagree on how OLD each one is — see `applicationWaitingDays`'s
   * docblock in `@balo/shared/experts` and orchestrator O7).
   *
   * DECIDED arms: `decided_at >= decidedSince`, NEWEST FIRST — rides
   * `expert_profiles_decided_at_idx`.
   *
   * ⚠ `INNER JOIN users` for the applicant, with `deleted_at IS NULL` IN THE JOIN CONDITION: an
   * applicant whose user row was soft-deleted is not an application anybody can action, so
   * dropping the row is right. `LEFT JOIN agencies` for the agency (NULL = independent — the
   * shape, not a missing row) and `LEFT JOIN users AS decider` for attribution, whose filter
   * stays in the JOIN CONDITION so a soft-deleted DECIDER does not drop the parent row.
   *
   * ⚠ NO `deleted_at` FILTER ON `expert_profiles`, BECAUSE IT HAS NO SUCH COLUMN.
   *
   * ⚠ `limit` IS A BATCH BOUND THE CALLER MUST SURFACE WHEN IT FILLS (`truncated`). No silent
   * caps — the `listPendingApplicationsForAlerts` contract, verbatim.
   *
   * ⚠ THE THREE CHIP COUNTS ARE THREE SEPARATE `count(*)` SELECTS, EACH REUSING
   * `applicationReviewPredicate` — deliberately NOT one `GROUP BY`. A grouped count would have
   * to fold the `decidedSince` window into a conditional aggregate, which is exactly where the
   * window silently stops applying to one arm. Three indexed counts on a staff surface is not a
   * hot path; do not "optimise" this into a GROUP BY.
   */
  async listApplicationsForReview(input: {
    filter: ApplicationReviewFilter;
    decidedSince: Date;
    limit: number;
  }): Promise<ApplicationReviewList> {
    const decider = alias(users, 'decider');

    const rowsQuery = db
      .select({
        expertProfileId: expertProfiles.id,
        applicantUserId: users.id,
        firstName: users.firstName,
        lastName: users.lastName,
        email: users.email,
        agencyName: agencies.name,
        applicationStatus: expertProfiles.applicationStatus,
        submittedAt: expertProfiles.submittedAt,
        decidedAt: expertProfiles.decidedAt,
        decidedByFirstName: decider.firstName,
        decidedByLastName: decider.lastName,
        declineReason: expertProfiles.declineReason,
      })
      .from(expertProfiles)
      .innerJoin(users, and(eq(users.id, expertProfiles.userId), isNull(users.deletedAt)))
      .leftJoin(agencies, eq(agencies.id, expertProfiles.agencyId))
      .leftJoin(
        decider,
        and(eq(decider.id, expertProfiles.decidedByUserId), isNull(decider.deletedAt))
      )
      .where(applicationReviewPredicate(input.filter, input.decidedSince))
      .orderBy(
        ...(input.filter === 'pending'
          ? [asc(expertProfiles.submittedAt), asc(expertProfiles.id)]
          : [desc(expertProfiles.decidedAt), desc(expertProfiles.id)])
      )
      .limit(input.limit);

    const countFor = async (filter: ApplicationReviewFilter): Promise<number> => {
      const [row] = await db
        .select({ count: sql<number>`cast(count(*) as int)` })
        .from(expertProfiles)
        .innerJoin(users, and(eq(users.id, expertProfiles.userId), isNull(users.deletedAt)))
        .where(applicationReviewPredicate(filter, input.decidedSince));
      return row?.count ?? 0;
    };

    const [rows, pending, approved, declined] = await Promise.all([
      rowsQuery,
      countFor('pending'),
      countFor('approved'),
      countFor('declined'),
    ]);

    return {
      // ⚠ RE-PROJECTED FIELD BY FIELD, NOT SPREAD. `applicationStatus` and `declineReason`
      // already arrive typed by the schema (no `!`, no narrowing needed) — the explicit literal
      // exists so a later widening of the `select()` above cannot silently carry a new column,
      // `decline_note` above all, out of this list at RUNTIME while the declared type still
      // says it does not.
      rows: rows.map((row) => ({
        expertProfileId: row.expertProfileId,
        applicantUserId: row.applicantUserId,
        firstName: row.firstName,
        lastName: row.lastName,
        email: row.email,
        agencyName: row.agencyName,
        applicationStatus: row.applicationStatus,
        submittedAt: row.submittedAt,
        decidedAt: row.decidedAt,
        decidedByFirstName: row.decidedByFirstName,
        decidedByLastName: row.decidedByLastName,
        declineReason: row.declineReason,
      })),
      counts: { pending, approved, declined },
      truncated: rows.length === input.limit,
    };
  },

  /**
   * BAL-548 / ADR-1055 — the `expert.application_pending` finder read: applications that have
   * been waiting for a decision since before `submittedBefore`, OLDEST SUBMISSION FIRST.
   *
   * A PROJECTION, not a row select: the alert row has to read "Priya Nair (CloudPeak) applied
   * 6 days ago", and `expert_profiles` carries no display name. `INNER JOIN users` for the
   * person, `LEFT JOIN agencies` for the agency an agency-based applicant is applying under
   * (NULL for an independent expert — that is the shape, not a missing row).
   *
   * ⚠ `limit` IS A BATCH BOUND THE CALLER MUST WARN ABOUT WHEN IT FILLS. No silent caps — the
   * `calendarSubscriptionsRepository` monitor-arm contract, verbatim. A saturated batch on an
   * alerting query is itself the alarming reading.
   *
   * ⚠ NO `deleted_at` FILTER ON `expert_profiles`, BECAUSE IT HAS NO SUCH COLUMN — the table
   * spreads `...timestamps` only. `users` DOES have one, and its filter sits in the JOIN
   * CONDITION: an applicant whose user row was soft-deleted is not a pending application
   * anybody can action, so dropping the row is the right answer here (unlike the `LEFT JOIN`
   * attribution case, where the filter in the WHERE would wrongly drop the parent).
   *
   * ⚠ `'under_review'` HAS NO WRITER TODAY. The only transitions in this repository are
   * `draft → submitted` (`submitApplication`), `submitted → approved | rejected`
   * (`decideApplication`) and `rejected → draft` (`reopenApplication`). It is matched anyway because the kind's copy promises the
   * row closes "once the application is approved or rejected"; a triage state that starts being
   * written later must not silently drop those applications out of the queue.
   *
   * ⚠ NO CERTIFICATION COUNT. An aggregate join for one line of colour is a join too many on a
   * per-minute cron — the alert's job is to say an application is waiting, not to review it.
   *
   * Rides `expert_profiles_pending_application_idx`.
   */
  async listPendingApplicationsForAlerts(
    submittedBefore: Date,
    limit: number
  ): Promise<PendingApplicationAlertRow[]> {
    const rows = await db
      .select({
        expertProfileId: expertProfiles.id,
        userFirstName: users.firstName,
        userLastName: users.lastName,
        agencyName: agencies.name,
        submittedAt: expertProfiles.submittedAt,
        applicationStatus: expertProfiles.applicationStatus,
      })
      .from(expertProfiles)
      .innerJoin(users, and(eq(users.id, expertProfiles.userId), isNull(users.deletedAt)))
      .leftJoin(agencies, eq(agencies.id, expertProfiles.agencyId))
      .where(
        and(
          inArray(expertProfiles.applicationStatus, ['submitted', 'under_review']),
          isNotNull(expertProfiles.submittedAt),
          lte(expertProfiles.submittedAt, submittedBefore)
        )
      )
      .orderBy(asc(expertProfiles.submittedAt), asc(expertProfiles.id))
      .limit(limit);

    // `submitted_at` is nullable on the column but NOT NULL in this result set (the
    // `isNotNull` term above). Narrowed by filter + guard rather than by `!` —
    // `noUncheckedIndexedAccess` / the no-assertion house rule.
    return rows.flatMap((row) => {
      const { submittedAt, applicationStatus } = row;
      if (submittedAt === null) {
        return [];
      }
      if (applicationStatus !== 'submitted' && applicationStatus !== 'under_review') {
        return [];
      }
      return [{ ...row, submittedAt, applicationStatus }];
    });
  },
};

export type ProfileSettingsData = NonNullable<
  Awaited<ReturnType<typeof expertsRepository.findProfileForSettings>>
>;

export type PublicExpertProfile = NonNullable<
  Awaited<ReturnType<typeof expertsRepository.findPublicProfileByUsername>>
>;
