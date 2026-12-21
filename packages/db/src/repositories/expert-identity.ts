import {
  and,
  count,
  desc,
  eq,
  exists,
  isNull,
  notExists,
  notInArray,
  or,
  sql,
  type SQL,
} from 'drizzle-orm';
import type { PgColumn, PgTable } from 'drizzle-orm/pg-core';
import { relationshipDeniesHosting } from '@balo/shared/authz';
import { extractEmailDomain } from '@balo/shared/domains';
import { parseRatingAverage } from '@balo/shared/reviews';
import { db } from '../client';
import {
  agencies,
  auditEvents,
  calendarConnections,
  consultations,
  creditSessions,
  engagements,
  expertApplicationDecisions,
  expertCertifications,
  expertCompetency,
  expertPayoutRecords,
  expertProfiles,
  expressionsOfInterest,
  projectEngagements,
  projectRequests,
  proposals,
  requestExpertRelationships,
  users,
  type ApplicationStatus,
} from '../schema';
import type { DbExecutor } from './_shared/db-executor';
import { selectLatestDeparture, type ProfileDeparture } from './_shared/expert-departure';
import { relationshipIsLive } from './_shared/relationship-live';
import { agenciesRepository } from './agencies';
import { auditEventsRepository } from './audit-events';
import {
  expertAgencyLinkRepository,
  screenAgencyEmail,
  unadoptedDetailsExist,
  unstampedRecordsExist,
  type ExpertAgencyLinkPreview,
  type ExpertAgencyLinkResult,
  type ExpertAgencyResolvedSummary,
  type ExpertAgencySoloReason,
} from './expert-agency-link';
import { expertsRepository } from './experts';

/**
 * expert-identity (BAL-692) — which account an expert profile belongs to, for the staff
 * dormant-profile tool. A profile is DORMANT when its owner's agency membership ended on the
 * retire path (`agency_id IS NULL AND agency_departed_at IS NOT NULL`). Carry over moves an
 * approved dormant profile to the person's own live account (`reattachProfile`, step 1); the
 * agency step that follows is `expertAgencyLinkRepository.link` (step 2), which `findCarryTarget`
 * previews through `previewLink` so the preview and the write cannot disagree.
 *
 * Kept apart from `experts.ts` because it needs `expert-agency-link.ts`, which imports
 * `experts.ts`. Not an authorization gate: the caller checks the staff capability. Publishes
 * and tracks nothing; the caller acts on the result after commit.
 */

/** The audit action step 1 records, under `entity_type 'expert_profile'`. */
export const EXPERT_PROFILE_REATTACHED_ACTION = 'expert_profile.reattached';

const EXPERT_PROFILE_ENTITY_TYPE = 'expert_profile';

/**
 * Why the profile itself cannot be carried over. `owner_suspended`: the profile's owner is
 * suspended, a deliberate staff block that a carry-over would sidestep.
 */
export type CarryProfileRefusal =
  | 'not_dormant'
  | 'not_approved'
  | 'owner_suspended'
  | 'open_proposal'
  | 'unpinned_history';

/** Why the chosen account cannot receive the profile. */
export type CarryTargetRefusal =
  | 'no_account'
  | 'unverified'
  | 'retired_login'
  | 'not_live'
  | 'applied'
  | 'same_agency';

/**
 * Every reason `reattachProfile` writes nothing. `calendar_connected` is the write's own: a live
 * calendar connection is still on the profile, which the caller disconnects before retrying.
 */
export type ReattachRefusal =
  | CarryProfileRefusal
  | CarryTargetRefusal
  | 'not_found'
  | 'calendar_connected';

/**
 * Where step 2 puts the carried profile: as the Find account preview words it, and as
 * `landingFromLinkResult` words what `link` did, through the same rules.
 */
export type AgencyLanding =
  | { kind: 'solo'; why: 'personal' | 'company_domain' | 'existing' }
  | { kind: 'join'; agencyName: string; existingMembership: boolean }
  | { kind: 'provision'; agencyName: string; domain: string };

/** The analytics word for a landing (`target_agency_kind`). */
export type AgencyLandingKind = 'solo' | 'joined' | 'provisioned';

/** Where `link` put the profile, worded as the preview words it, with its analytics kind. */
export interface LinkedAgencyLanding {
  landing: AgencyLanding;
  kind: AgencyLandingKind;
}

/** What `landingFromLinkResult` reads from `link`'s result. */
export type AgencyLinkResultFacts = Pick<ExpertAgencyLinkResult, 'outcome' | 'agencyId' | 'fresh'>;

/** The new owner's email facts, DB-sourced, as `link` was given them. */
export interface AgencyLinkOwnerEmail {
  email: string;
  emailVerified: boolean;
}

/** The account Find account matched, with no more than the preview shows. */
export interface CarryTarget {
  userId: string;
  email: string;
  firstName: string | null;
  lastName: string | null;
  signedUpAt: Date;
}

export type FindCarryTargetResult =
  | { outcome: 'not_found' }
  | { outcome: 'profile_refused'; reason: CarryProfileRefusal }
  | { outcome: 'target_refused'; reason: CarryTargetRefusal }
  | {
      outcome: 'found';
      target: CarryTarget;
      /** The account's plain draft in the profile's vertical, deleted by the move. */
      draftWillBeDiscarded: boolean;
      landing: AgencyLanding;
    };

export interface ReattachProfileInput {
  expertProfileId: string;
  toUserId: string;
  /** The staff member recorded on the audit row. */
  actorUserId: string;
  /** Why staff made the change; stored on the audit row. */
  reason: string;
}

export type ReattachProfileResult =
  | {
      ok: true;
      /** The `expert_profile.reattached` audit row — the notification correlation id. */
      auditEventId: string;
      /** The retired login the profile left. */
      fromUserId: string;
      /** The profile's `agency_departed_at` before the move cleared it. */
      departedAt: Date;
      /** The new owner, as step 2 needs them (DB-sourced email and verified flag). */
      target: {
        email: string;
        emailVerified: boolean;
        firstName: string | null;
        lastName: string | null;
      };
    }
  | { ok: false; reason: ReattachRefusal };

export type ExpertIdentityOwnerStatus = (typeof users.$inferSelect)['status'];

/** The newest carry-over of a profile, read from its audit row. */
export interface ExpertProfileReattachRecord {
  at: Date;
  fromUserId: string;
  /** The retired login's email; null when that user row is gone. */
  fromEmail: string | null;
  /** The departure date the move recorded; null when the row predates it or lacks it. */
  departedAt: Date | null;
  /** The account the profile moved to; null when the row predates it or lacks it. */
  toUserId: string | null;
  /** The agency the profile departed; null when the row predates it or lacks it. */
  departureAgencyId: string | null;
}

/** Everything the staff dormant-profile page shows about one profile. */
export interface ExpertIdentitySnapshot {
  profile: {
    id: string;
    verticalId: string;
    username: string | null;
    applicationStatus: ApplicationStatus;
    approvedAt: Date | null;
    agencyId: string | null;
    agencyName: string | null;
    agencyDepartedAt: Date | null;
    ratingAverage: number | null;
    ratingCount: number;
  };
  owner: {
    userId: string;
    email: string;
    firstName: string | null;
    lastName: string | null;
    status: ExpertIdentityOwnerStatus;
  };
  departure: ProfileDeparture | null;
  /** Active engagements of this profile still pinned to the departure agency. */
  liveWork: { cases: number; projects: number };
  openProposal: boolean;
  lastReattach: ExpertProfileReattachRecord | null;
}

// ── The shared checks ─────────────────────────────────────────────────────────────────────

interface CarriedProfileRow {
  id: string;
  userId: string;
  verticalId: string;
  agencyId: string | null;
  agencyDepartedAt: Date | null;
  approvedAt: Date | null;
  ownerStatus: ExpertIdentityOwnerStatus;
}

interface CarryTargetRow {
  id: string;
  email: string;
  emailVerified: boolean;
  firstName: string | null;
  lastName: string | null;
  status: ExpertIdentityOwnerStatus;
  createdAt: Date;
}

const TARGET_COLUMNS = {
  id: users.id,
  email: users.email,
  emailVerified: users.emailVerified,
  firstName: users.firstName,
  lastName: users.lastName,
  status: users.status,
  createdAt: users.createdAt,
};

/** What the target account already holds in the profile's vertical. */
type TargetDraft =
  | { kind: 'none' }
  | { kind: 'applied' }
  | { kind: 'discardable'; profileId: string };

type CarryRefusal =
  | { outcome: 'not_found' }
  | { outcome: 'profile_refused'; reason: CarryProfileRefusal }
  | { outcome: 'target_refused'; reason: CarryTargetRefusal };

interface CarryContext {
  profile: CarriedProfileRow;
  departedAt: Date;
  target: CarryTargetRow;
  draft: TargetDraft;
  departure: ProfileDeparture | undefined;
}

/** A request in either of these states can no longer hold an open proposal. */
const SETTLED_REQUEST_STATUSES: (typeof projectRequests.$inferSelect)['status'][] = [
  'closed',
  'kickoff_approved',
];

/**
 * The tables whose rows make a target's draft more than a draft (D3): a deletion would be blocked
 * (RESTRICT) or would cascade away delivery, request or calendar history. Soft-deleted rows count
 * too, because the cascade would remove them.
 */
const DRAFT_HISTORY: readonly (readonly [PgTable, PgColumn])[] = [
  [expertApplicationDecisions, expertApplicationDecisions.expertProfileId],
  [calendarConnections, calendarConnections.expertProfileId],
  [engagements, engagements.expertProfileId],
  [consultations, consultations.expertProfileId],
  [creditSessions, creditSessions.expertProfileId],
  [expertPayoutRecords, expertPayoutRecords.expertProfileId],
  [requestExpertRelationships, requestExpertRelationships.expertProfileId],
  [expressionsOfInterest, expressionsOfInterest.expertProfileId],
  [proposals, proposals.expertProfileId],
  [projectRequests, projectRequests.expertProfileId],
];

/** Whether the profile exists and `condition` holds for it. */
async function profileMatches(
  exec: DbExecutor,
  expertProfileId: string,
  condition: SQL | undefined
): Promise<boolean> {
  const [row] = await exec
    .select({ id: expertProfiles.id })
    .from(expertProfiles)
    .where(and(eq(expertProfiles.id, expertProfileId), condition))
    .limit(1);
  return row !== undefined;
}

/** The profile and its live owner's status, row-locked on the profile when `lock` is set. */
async function selectCarriedProfile(
  exec: DbExecutor,
  expertProfileId: string,
  lock: boolean
): Promise<CarriedProfileRow | undefined> {
  const query = exec
    .select({
      id: expertProfiles.id,
      userId: expertProfiles.userId,
      verticalId: expertProfiles.verticalId,
      agencyId: expertProfiles.agencyId,
      agencyDepartedAt: expertProfiles.agencyDepartedAt,
      approvedAt: expertProfiles.approvedAt,
      ownerStatus: users.status,
    })
    .from(expertProfiles)
    .innerJoin(users, and(eq(users.id, expertProfiles.userId), isNull(users.deletedAt)))
    .where(eq(expertProfiles.id, expertProfileId));
  const [row] = lock ? await query.for('update', { of: expertProfiles }) : await query;
  return row;
}

/**
 * Dormant (no agency, departed, owner not live), approved, and its owner not suspended (D15: a
 * suspension is a deliberate staff block, which moving the approval and ratings to a fresh
 * account would sidestep); else the refusal.
 */
function checkDormantApproved(
  profile: CarriedProfileRow
): { reason: 'not_dormant' | 'not_approved' | 'owner_suspended' } | { departedAt: Date } {
  if (
    profile.agencyId !== null ||
    profile.agencyDepartedAt === null ||
    profile.ownerStatus === 'active'
  ) {
    return { reason: 'not_dormant' };
  }
  if (profile.approvedAt === null) return { reason: 'not_approved' };
  if (profile.ownerStatus === 'suspended') return { reason: 'owner_suspended' };
  return { departedAt: profile.agencyDepartedAt };
}

/**
 * The one definition of "an open proposal still names the profile" (D4): a live relationship
 * naming it, on a live request that is neither closed nor at kickoff, with no project engagement
 * born from it, and not declined (`relationshipDeniesHosting`). The relationship row is the unit,
 * because expressions of interest and proposals hang off it and a withdrawal soft-deletes it.
 */
async function hasOpenProposalOn(exec: DbExecutor, expertProfileId: string): Promise<boolean> {
  const rows = await exec
    .select({
      status: requestExpertRelationships.status,
      declinedAt: requestExpertRelationships.declinedAt,
    })
    .from(requestExpertRelationships)
    .innerJoin(
      projectRequests,
      and(
        eq(projectRequests.id, requestExpertRelationships.projectRequestId),
        isNull(projectRequests.deletedAt)
      )
    )
    .where(
      and(
        eq(requestExpertRelationships.expertProfileId, expertProfileId),
        relationshipIsLive(),
        notInArray(projectRequests.status, SETTLED_REQUEST_STATUSES),
        notExists(
          exec
            .select({ one: sql`1` })
            .from(projectEngagements)
            .where(eq(projectEngagements.relationshipId, requestExpertRelationships.id))
        )
      )
    );
  return rows.some((row) => !relationshipDeniesHosting(row));
}

/**
 * History the new account must not inherit unseen (P4), all of it pinned to no agency:
 * - a live engagement with no delivering agency, which the standing filter would still list;
 * - a live credit session with no engagement, whose expert-side visibility falls back to the
 *   profile's current agency, so the new account would read its money block;
 * - a live pre-agency payout details row, or an unstamped payout record whose session has no
 *   engagement (the payee backfill would stamp it with the new agency). These two are
 *   `expert-agency-link.ts`'s own definitions, correlated on the profile row selected here.
 */
async function hasUnpinnedHistory(exec: DbExecutor, expertProfileId: string): Promise<boolean> {
  return profileMatches(
    exec,
    expertProfileId,
    or(
      exists(
        exec
          .select({ one: sql`1` })
          .from(engagements)
          .where(
            and(
              eq(engagements.expertProfileId, expertProfileId),
              isNull(engagements.deliveringAgencyId),
              isNull(engagements.deletedAt)
            )
          )
      ),
      exists(
        exec
          .select({ one: sql`1` })
          .from(creditSessions)
          .where(
            and(
              eq(creditSessions.expertProfileId, expertProfileId),
              isNull(creditSessions.engagementId),
              isNull(creditSessions.deletedAt)
            )
          )
      ),
      unadoptedDetailsExist(),
      unstampedRecordsExist()
    )
  );
}

async function historyRefusal(
  exec: DbExecutor,
  expertProfileId: string
): Promise<'open_proposal' | 'unpinned_history' | undefined> {
  if (await hasOpenProposalOn(exec, expertProfileId)) return 'open_proposal';
  if (await hasUnpinnedHistory(exec, expertProfileId)) return 'unpinned_history';
  return undefined;
}

/** The live account with this email, case-insensitively (`users_email_lower_unique`). */
async function selectTargetByEmail(
  exec: DbExecutor,
  email: string
): Promise<CarryTargetRow | undefined> {
  const [row] = await exec
    .select(TARGET_COLUMNS)
    .from(users)
    .where(and(sql`lower(${users.email}) = lower(${email})`, isNull(users.deletedAt)))
    .limit(1);
  return row;
}

/** The live account with this id, row-locked. */
async function lockTargetById(
  exec: DbExecutor,
  userId: string
): Promise<CarryTargetRow | undefined> {
  const [row] = await exec
    .select(TARGET_COLUMNS)
    .from(users)
    .where(and(eq(users.id, userId), isNull(users.deletedAt)))
    .for('update');
  return row;
}

function targetRefusal(
  target: CarryTargetRow,
  ownerUserId: string
): CarryTargetRefusal | undefined {
  if (target.id === ownerUserId) return 'retired_login';
  if (target.status !== 'active') return 'not_live';
  if (!target.emailVerified) return 'unverified';
  return undefined;
}

/**
 * The target's profile in the profile's vertical (`expert_user_vertical_idx`): none; `applied`
 * when past draft, or a draft with any {@link DRAFT_HISTORY} row; else a discardable draft.
 */
async function classifyTargetDraft(
  exec: DbExecutor,
  targetUserId: string,
  verticalId: string,
  lock: boolean
): Promise<TargetDraft> {
  const query = exec
    .select({ id: expertProfiles.id, applicationStatus: expertProfiles.applicationStatus })
    .from(expertProfiles)
    .where(and(eq(expertProfiles.userId, targetUserId), eq(expertProfiles.verticalId, verticalId)));
  const [row] = lock ? await query.for('update') : await query;
  if (row === undefined) return { kind: 'none' };
  if (row.applicationStatus !== 'draft') return { kind: 'applied' };
  const history = DRAFT_HISTORY.map(([table, column]) =>
    exists(
      exec
        .select({ one: sql`1` })
        .from(table)
        .where(eq(column, row.id))
    )
  );
  if (await profileMatches(exec, row.id, or(...history))) return { kind: 'applied' };
  return { kind: 'discardable', profileId: row.id };
}

const profileRefused = (reason: CarryProfileRefusal): { refusal: CarryRefusal } => ({
  refusal: { outcome: 'profile_refused', reason },
});

const targetRefused = (reason: CarryTargetRefusal): { refusal: CarryRefusal } => ({
  refusal: { outcome: 'target_refused', reason },
});

/**
 * The checks Find account and the write share, in one order: the profile (exists, dormant,
 * approved), its history (open proposal, unpinned work), then the target (exists, not the
 * retired login, live, verified, no applied profile in the vertical). The write runs them on its
 * transaction with row locks; Find account runs them unlocked.
 */
async function checkCarry(
  exec: DbExecutor,
  expertProfileId: string,
  loadTarget: (exec: DbExecutor) => Promise<CarryTargetRow | undefined>,
  lock: boolean
): Promise<{ refusal: CarryRefusal } | { context: CarryContext }> {
  const profile = await selectCarriedProfile(exec, expertProfileId, lock);
  if (profile === undefined) return { refusal: { outcome: 'not_found' } };
  const dormant = checkDormantApproved(profile);
  if ('reason' in dormant) return profileRefused(dormant.reason);
  const history = await historyRefusal(exec, expertProfileId);
  if (history !== undefined) return profileRefused(history);

  const target = await loadTarget(exec);
  if (target === undefined) return targetRefused('no_account');
  const targetReason = targetRefusal(target, profile.userId);
  if (targetReason !== undefined) return targetRefused(targetReason);
  const draft = await classifyTargetDraft(exec, target.id, profile.verticalId, lock);
  if (draft.kind === 'applied') return targetRefused('applied');

  const departure = await selectLatestDeparture(expertProfileId, exec);
  return { context: { profile, departedAt: dormant.departedAt, target, draft, departure } };
}

/** The agency step 2 would put the profile in, when it is an existing one. */
function previewedAgencyId(preview: ExpertAgencyLinkPreview): string | undefined {
  return preview.kind === 'existing_membership' || preview.kind === 'join'
    ? preview.agency.id
    : undefined;
}

/** D6: step 2 would put the profile back in the agency it departed. */
function rejoinsDepartureAgency(
  preview: ExpertAgencyLinkPreview,
  departure: ProfileDeparture | undefined
): boolean {
  return departure !== undefined && previewedAgencyId(preview) === departure.agencyId;
}

// ── Where step 2 lands: one set of rules for the preview and for what `link` did ─────────

const LANDING_KIND: Record<AgencyLanding['kind'], AgencyLandingKind> = {
  solo: 'solo',
  join: 'joined',
  provision: 'provisioned',
};

/** An agency the user already belongs to reads as solo while they are its only member. */
function existingMembershipLanding(agency: ExpertAgencyResolvedSummary): AgencyLanding {
  return agency.memberCount <= 1
    ? { kind: 'solo', why: 'existing' }
    : { kind: 'join', agencyName: agency.name, existingMembership: true };
}

function freshJoinLanding(agencyName: string): AgencyLanding {
  return { kind: 'join', agencyName, existingMembership: false };
}

function provisionLanding(agencyName: string, email: string): AgencyLanding {
  return { kind: 'provision', agencyName, domain: extractEmailDomain(email) ?? '' };
}

function soloLanding(reason: ExpertAgencySoloReason): AgencyLanding {
  return { kind: 'solo', why: reason === 'company_domain' ? 'company_domain' : 'personal' };
}

function landingFromPreview(preview: ExpertAgencyLinkPreview, email: string): AgencyLanding {
  switch (preview.kind) {
    case 'existing_membership':
      return existingMembershipLanding(preview.agency);
    case 'join':
      return freshJoinLanding(preview.agency.name);
    case 'provision':
      return provisionLanding(preview.name, email);
    case 'solo':
      return soloLanding(preview.reason);
  }
}

/**
 * What `link` did, worded by the preview's rules. A solo outcome came from `resolve`, so the
 * email screen tells `company_domain` from the two reasons decided without a lookup. A `join`
 * that is not fresh linked the user's existing membership; `already_linked` reads the agency as
 * it stands, by the same rule.
 */
async function landingFromLink(
  result: AgencyLinkResultFacts,
  owner: AgencyLinkOwnerEmail
): Promise<AgencyLanding> {
  if (result.outcome === 'solo') {
    const screened = screenAgencyEmail(owner.email, owner.emailVerified);
    return soloLanding('solo' in screened ? screened.solo : 'company_domain');
  }
  const agency = await agenciesRepository.getSummaryById(result.agencyId);
  if (agency === undefined) {
    // `expert_profiles.agency_id` is a foreign key, so a linked agency always has a row.
    throw new Error(`expertIdentity.landingFromLinkResult: missing agency ${result.agencyId}`);
  }
  if (result.outcome === 'provision') return provisionLanding(agency.name, owner.email);
  if (result.outcome === 'join' && result.fresh) return freshJoinLanding(agency.name);
  return existingMembershipLanding(agency);
}

// ── The write ─────────────────────────────────────────────────────────────────────────────

async function hasLiveCalendarConnection(
  exec: DbExecutor,
  expertProfileId: string
): Promise<boolean> {
  const [row] = await exec
    .select({ id: calendarConnections.id })
    .from(calendarConnections)
    .where(
      and(
        eq(calendarConnections.expertProfileId, expertProfileId),
        isNull(calendarConnections.deletedAt)
      )
    )
    .limit(1);
  return row !== undefined;
}

/**
 * Delete a plain draft. Its expertise rows go first (their foreign keys have no ON DELETE); the
 * rest of its rows cascade. {@link classifyTargetDraft} has already ruled out every row that
 * would block the delete or carry history.
 */
async function discardDraft(exec: DbExecutor, draftProfileId: string): Promise<string> {
  await exec.delete(expertCompetency).where(eq(expertCompetency.expertProfileId, draftProfileId));
  await exec
    .delete(expertCertifications)
    .where(eq(expertCertifications.expertProfileId, draftProfileId));
  await exec.delete(expertProfiles).where(eq(expertProfiles.id, draftProfileId));
  return draftProfileId;
}

function refusalReason(refusal: CarryRefusal): ReattachRefusal {
  return refusal.outcome === 'not_found' ? 'not_found' : refusal.reason;
}

async function reattachInTx(
  tx: DbExecutor,
  input: ReattachProfileInput
): Promise<ReattachProfileResult> {
  const checked = await checkCarry(
    tx,
    input.expertProfileId,
    (exec) => lockTargetById(exec, input.toUserId),
    true
  );
  if ('refusal' in checked) return { ok: false, reason: refusalReason(checked.refusal) };
  const { profile, departedAt, target, draft, departure } = checked.context;
  // D6, decided on this transaction after the target's row lock: a membership committed since
  // Find account is seen here, and one still in flight waits on that lock (its foreign key needs
  // a key-share lock on the same user row) until this transaction ends.
  const preview = await expertAgencyLinkRepository.previewLink(
    { userId: target.id, email: target.email, emailVerified: target.emailVerified },
    tx
  );
  if (rejoinsDepartureAgency(preview, departure)) return { ok: false, reason: 'same_agency' };
  if (await hasLiveCalendarConnection(tx, profile.id)) {
    return { ok: false, reason: 'calendar_connected' };
  }

  const discardedDraftProfileId =
    draft.kind === 'discardable' ? await discardDraft(tx, draft.profileId) : null;
  await tx
    .update(expertProfiles)
    .set({ userId: target.id, updatedAt: new Date() })
    .where(eq(expertProfiles.id, profile.id));
  await expertsRepository.clearAgencyDeparture(profile.id, tx);
  const audit = await auditEventsRepository.record(
    {
      actorUserId: input.actorUserId,
      action: EXPERT_PROFILE_REATTACHED_ACTION,
      entityType: EXPERT_PROFILE_ENTITY_TYPE,
      entityId: profile.id,
      metadata: {
        fromUserId: profile.userId,
        toUserId: target.id,
        reason: input.reason,
        departedAt: departedAt.toISOString(),
        departureAgencyId: departure?.agencyId ?? null,
        discardedDraftProfileId,
      },
    },
    tx
  );
  return {
    ok: true,
    auditEventId: audit.id,
    fromUserId: profile.userId,
    departedAt,
    target: {
      email: target.email,
      emailVerified: target.emailVerified,
      firstName: target.firstName,
      lastName: target.lastName,
    },
  };
}

// ── The staff snapshot ────────────────────────────────────────────────────────────────────

async function countLiveWork(
  expertProfileId: string,
  departure: ProfileDeparture | undefined
): Promise<{ cases: number; projects: number }> {
  if (departure === undefined) return { cases: 0, projects: 0 };
  const rows = await db
    .select({ engagementType: engagements.engagementType, total: count() })
    .from(engagements)
    .where(
      and(
        eq(engagements.expertProfileId, expertProfileId),
        eq(engagements.status, 'active'),
        eq(engagements.deliveringAgencyId, departure.agencyId),
        isNull(engagements.deletedAt)
      )
    )
    .groupBy(engagements.engagementType);
  const totalFor = (type: string): number =>
    rows.find((row) => row.engagementType === type)?.total ?? 0;
  return { cases: totalFor('case'), projects: totalFor('project') };
}

/** The facts a reattach row's metadata carries; `undefined` when it is malformed. */
function readReattachMetadata(
  metadata: unknown
):
  | Pick<
      ExpertProfileReattachRecord,
      'fromUserId' | 'departedAt' | 'toUserId' | 'departureAgencyId'
    >
  | undefined {
  if (typeof metadata !== 'object' || metadata === null) return undefined;
  const { fromUserId, departedAt, toUserId, departureAgencyId } = metadata as Record<
    string,
    unknown
  >;
  if (typeof fromUserId !== 'string') return undefined;
  return {
    fromUserId,
    departedAt: typeof departedAt === 'string' ? new Date(departedAt) : null,
    toUserId: typeof toUserId === 'string' ? toUserId : null,
    departureAgencyId: typeof departureAgencyId === 'string' ? departureAgencyId : null,
  };
}

async function selectLastReattach(
  expertProfileId: string
): Promise<ExpertProfileReattachRecord | null> {
  const [row] = await db
    .select({ at: auditEvents.createdAt, metadata: auditEvents.metadata })
    .from(auditEvents)
    .where(
      and(
        eq(auditEvents.entityType, EXPERT_PROFILE_ENTITY_TYPE),
        eq(auditEvents.entityId, expertProfileId),
        eq(auditEvents.action, EXPERT_PROFILE_REATTACHED_ACTION)
      )
    )
    .orderBy(desc(auditEvents.createdAt), desc(auditEvents.seq))
    .limit(1);
  const metadata = row === undefined ? undefined : readReattachMetadata(row.metadata);
  if (row === undefined || metadata === undefined) return null;
  const [from] = await db
    .select({ email: users.email })
    .from(users)
    .where(eq(users.id, metadata.fromUserId))
    .limit(1);
  return { at: row.at, ...metadata, fromEmail: from?.email ?? null };
}

export const expertIdentityRepository = {
  /**
   * The staff dormant-profile page's read: the profile, its owner, the departure that left it
   * dormant, its live work still pinned to that agency, whether an open proposal names it, and
   * its newest carry-over. `undefined` when there is no profile or its owner is soft-deleted.
   */
  async getForStaff(expertProfileId: string): Promise<ExpertIdentitySnapshot | undefined> {
    const [row] = await db
      .select({
        id: expertProfiles.id,
        verticalId: expertProfiles.verticalId,
        username: expertProfiles.username,
        applicationStatus: expertProfiles.applicationStatus,
        approvedAt: expertProfiles.approvedAt,
        agencyId: expertProfiles.agencyId,
        agencyName: agencies.name,
        agencyDepartedAt: expertProfiles.agencyDepartedAt,
        ratingAverage: expertProfiles.ratingAverage,
        ratingCount: expertProfiles.ratingCount,
        userId: users.id,
        email: users.email,
        firstName: users.firstName,
        lastName: users.lastName,
        status: users.status,
      })
      .from(expertProfiles)
      .innerJoin(users, and(eq(users.id, expertProfiles.userId), isNull(users.deletedAt)))
      .leftJoin(agencies, eq(agencies.id, expertProfiles.agencyId))
      .where(eq(expertProfiles.id, expertProfileId))
      .limit(1);
    if (row === undefined) return undefined;

    const { userId, email, firstName, lastName, status, ratingAverage, ...profile } = row;
    const departure = await selectLatestDeparture(expertProfileId, db);
    const liveWork = await countLiveWork(expertProfileId, departure);
    const openProposal = await hasOpenProposalOn(db, expertProfileId);
    const lastReattach = await selectLastReattach(expertProfileId);
    return {
      profile: { ...profile, ratingAverage: parseRatingAverage(ratingAverage) },
      owner: { userId, email, firstName, lastName, status },
      departure: departure ?? null,
      liveWork,
      openProposal,
      lastReattach,
    };
  },

  /**
   * Whether an open proposal still names the profile (D4) — the one predicate the page, Find
   * account and the write share. See {@link hasOpenProposalOn}.
   */
  async hasOpenProposal(expertProfileId: string, exec?: DbExecutor): Promise<boolean> {
    return hasOpenProposalOn(exec ?? db, expertProfileId);
  },

  /**
   * Find account (read-only): the live account with `email` (case-insensitive), checked as the
   * write would check it, and where step 2 would put the profile (`previewLink`). Stops at the
   * first check that fails; `same_agency` (D6) when step 2 would rejoin the departed agency.
   */
  async findCarryTarget(input: {
    expertProfileId: string;
    email: string;
  }): Promise<FindCarryTargetResult> {
    const checked = await checkCarry(
      db,
      input.expertProfileId,
      (exec) => selectTargetByEmail(exec, input.email),
      false
    );
    if ('refusal' in checked) return checked.refusal;
    const { target, draft, departure } = checked.context;
    const preview = await expertAgencyLinkRepository.previewLink({
      userId: target.id,
      email: target.email,
      emailVerified: target.emailVerified,
    });
    if (rejoinsDepartureAgency(preview, departure)) {
      return { outcome: 'target_refused', reason: 'same_agency' };
    }
    return {
      outcome: 'found',
      target: {
        userId: target.id,
        email: target.email,
        firstName: target.firstName,
        lastName: target.lastName,
        signedUpAt: target.createdAt,
      },
      draftWillBeDiscarded: draft.kind === 'discardable',
      landing: landingFromPreview(preview, target.email),
    };
  },

  /**
   * Where step 2 put the profile, from `link`'s result and the owner's email facts it was given:
   * the same {@link AgencyLanding} the Find account preview showed for the same state (an
   * existing one-person agency is solo `existing` in both), plus the analytics kind
   * (`target_agency_kind`). Reads the linked agency's summary; writes nothing.
   */
  async landingFromLinkResult(
    result: AgencyLinkResultFacts,
    owner: AgencyLinkOwnerEmail
  ): Promise<LinkedAgencyLanding> {
    const landing = await landingFromLink(result, owner);
    return { landing, kind: LANDING_KIND[landing.kind] };
  },

  /**
   * Carry over, step 1: move an approved dormant profile to `toUserId`'s live account in ONE
   * transaction. With the profile and the target locked: the shared checks; `same_agency`, from
   * the agency preview run on the transaction (refused before anything moves, because step 2
   * cannot be undone); `calendar_connected`. Then delete the target's plain draft in the
   * vertical (if any); set `user_id`; clear `agency_departed_at`; audit
   * `expert_profile.reattached` with the actor, reason and both user ids. `searchable`, the
   * username, the approval and the rating roll-up are untouched, and the old login stays
   * retired. The caller runs step 2 (`expertAgencyLinkRepository.link`) after commit.
   */
  async reattachProfile(input: ReattachProfileInput): Promise<ReattachProfileResult> {
    return db.transaction((tx) => reattachInTx(tx, input));
  },
};
