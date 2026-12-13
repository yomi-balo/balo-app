import { and, desc, eq, inArray, isNotNull, isNull, sql } from 'drizzle-orm';
import { CAPABILITIES, roleHasCapability } from '@balo/shared/authz';
import { db } from '../client';
import {
  agencyMembers,
  caseEngagements,
  consultations,
  creditSessions,
  engagements,
  expertProfiles,
  meetingContexts,
  meetings,
  projectEngagements,
  projectRequests,
  reviews,
  type MeetingContextType,
} from '../schema';
import {
  deliveringExpertStandsInPinnedAgency,
  ENGAGEMENT_GRAIN_MEETING_CONTEXT_TYPES,
} from './_shared/delivering-expert-standing';
import { assertExpertOwnerLiveTx, ExpertNoLongerAvailableError } from './_shared/expert-owner-live';
import type { DbTx } from './_shared/engagement-supertype';
import { auditEventsRepository } from './audit-events';

/**
 * engagement-handovers (BAL-686, ADR-1046) — handing an engagement whose delivering expert left
 * its agency to a teammate, in ONE transaction. `@balo/db` never notifies, tracks or touches a
 * calendar: the caller maps the result to those effects after commit.
 *
 * WHAT MOVES. `engagements.expert_profile_id`, and `consultations.expert_profile_id` on the
 * engagement's upcoming, confirmed consultations (a stored read model of the meeting). Hosting
 * and logging time read the engagement row at call time, so they follow the write.
 *
 * WHAT STAYS. `engagements.delivering_agency_id` (write-once; `the-delivering-agency-pin-is-
 * write-once` invariant) and everything earlier records name: time entries, credit sessions,
 * payout rows and ended meetings keep the former expert. `project_engagements` terms are
 * untouched.
 *
 * A REVIEW BLOCKS IT. `review_engagement_expert_fk` ties a review to the engagement's expert, so
 * any review row, soft-deleted included, returns `has_reviews` before a write rather than
 * surfacing the FK error.
 *
 * A RUNNING CALL BLOCKS IT. A non-terminal credit session, or a meeting in
 * `waiting_for_participants` / `in_progress`, returns `call_in_progress`. A session's rates are
 * write-once at open, so refusing keeps one session on one expert.
 *
 * KNOWN LIMIT (BAL-702). A call booked on a won project's thread keeps the former expert's
 * `request_interaction` context beside its `project_call` context. After a handover the two
 * name different experts, so `findProjectionDrift` reports it and a later
 * `meetingContextsRepository.attach` throws `MeetingExpertAmbiguousError`. Hosting reads the
 * primary (`project_call`) context, so it still follows the new expert. Handing proposals over,
 * and detaching those contexts, is BAL-702.
 *
 * The actor's role is checked straight after the engagement lock, so a caller without
 * `MANAGE_MEMBERS` learns nothing about the engagement's state.
 *
 * LOCK ORDER: engagement → actor's membership → new member's membership → their `users` row →
 * their profile. A departure takes membership → users → profile
 * (`agencyDeparturesRepository.endAgencyMembership`), so the two cannot deadlock.
 */

export type HandoverRefusal =
  | 'not_found'
  | 'not_live'
  | 'stale'
  | 'expert_still_on_team'
  | 'no_permission'
  | 'ineligible_expert'
  | 'has_reviews'
  | 'call_in_progress';

export interface ReassignDeliveringExpertInput {
  engagementId: string;
  /** The engagement's expert the caller gated on; a different one → `stale` / `already_assigned`. */
  expectedFromExpertProfileId: string;
  /** The teammate taking the work over. */
  toUserId: string;
  /** Who is handing it over. Their live agency role is re-read inside the transaction. */
  actorUserId: string;
}

export type ReassignDeliveringExpertResult =
  | {
      outcome: 'reassigned';
      /** The `engagement.expert_reassigned` audit row — the notification's correlation id. */
      auditEventId: string;
      engagementType: 'case' | 'project';
      companyId: string;
      deliveringAgencyId: string;
      title: string | null;
      fromExpertProfileId: string;
      toExpertProfileId: string;
      /** The new expert's `rate_cents` (their own rate, before any fee); null when they set none. */
      toExpertRateCents: number | null;
      /**
       * A project's request creator, not yet checked for a live membership. Null for a case, or
       * for a project that came from no request.
       */
      requesterUserId: string | null;
      /**
       * A case's most recent meeting, whose booker the caller resolves through
       * `clientPartyRecipientsRepository`. Null for a project, or for a case with no meeting.
       */
      latestMeetingId: string | null;
      /** When the former expert's membership last ended, or null when it cannot be found. */
      departedAt: Date | null;
      /** The meetings whose consultation moved to the new expert, earliest first. */
      upcomingMeetings: UpcomingMeeting[];
    }
  | { outcome: 'already_assigned' }
  | { outcome: HandoverRefusal };

export interface UpcomingMeeting {
  meetingId: string;
  scheduledStart: Date;
  scheduledEnd: Date;
}

const HANDOVER_AUDIT_ACTION = 'engagement.expert_reassigned';

/** Meeting states from which a call has begun and not yet ended. */
const RUNNING_MEETING_STATUSES = ['waiting_for_participants', 'in_progress'] as const;

/** Credit-session states that are not terminal. */
const OPEN_CREDIT_SESSION_STATUSES = ['pending', 'active', 'grace', 'wrapped'] as const;

interface LockedEngagement {
  id: string;
  status: string;
  engagementType: 'case' | 'project';
  companyId: string;
  expertProfileId: string;
  deliveringAgencyId: string;
}

interface EligibleProfile {
  id: string;
  rateCents: number | null;
}

type GateResult =
  | { ok: true; toExpertProfileId: string; toExpertRateCents: number | null }
  | { ok: false; outcome: HandoverRefusal };

const refuse = (outcome: HandoverRefusal): GateResult => ({ ok: false, outcome });

const engagementGrainLabels = (): MeetingContextType[] => [
  ...ENGAGEMENT_GRAIN_MEETING_CONTEXT_TYPES,
];

/**
 * Lock the live case or project engagement `FOR UPDATE`. An engagement with no delivering-agency
 * pin reads as missing, so the call cannot probe work that is not an agency's.
 */
async function lockEngagement(
  tx: DbTx,
  engagementId: string
): Promise<LockedEngagement | undefined> {
  const [row] = await tx
    .select({
      id: engagements.id,
      status: engagements.status,
      engagementType: engagements.engagementType,
      companyId: engagements.companyId,
      expertProfileId: engagements.expertProfileId,
      deliveringAgencyId: engagements.deliveringAgencyId,
    })
    .from(engagements)
    .where(
      and(
        eq(engagements.id, engagementId),
        isNull(engagements.deletedAt),
        inArray(engagements.engagementType, ['case', 'project'])
      )
    )
    .for('update');
  if (!row?.deliveringAgencyId) return undefined;
  if (row.engagementType !== 'case' && row.engagementType !== 'project') return undefined;
  return {
    id: row.id,
    status: row.status,
    engagementType: row.engagementType,
    companyId: row.companyId,
    expertProfileId: row.expertProfileId,
    deliveringAgencyId: row.deliveringAgencyId,
  };
}

/** Whether `profileId` is `userId`'s profile linked to `agencyId`. */
async function profileBelongsTo(
  tx: DbTx,
  profileId: string,
  userId: string,
  agencyId: string
): Promise<boolean> {
  const [row] = await tx
    .select({ id: expertProfiles.id })
    .from(expertProfiles)
    .where(
      and(
        eq(expertProfiles.id, profileId),
        eq(expertProfiles.userId, userId),
        eq(expertProfiles.agencyId, agencyId)
      )
    )
    .limit(1);
  return row !== undefined;
}

/** The user's LIVE role in the agency, held `FOR SHARE` so it cannot change before commit. */
async function lockLiveRole(
  tx: DbTx,
  agencyId: string,
  userId: string
): Promise<string | undefined> {
  const [row] = await tx
    .select({ role: agencyMembers.role })
    .from(agencyMembers)
    .where(
      and(
        eq(agencyMembers.agencyId, agencyId),
        eq(agencyMembers.userId, userId),
        isNull(agencyMembers.deletedAt)
      )
    )
    .for('share');
  return row?.role;
}

/** Whether the engagement's current expert still holds a live membership of the pinned agency. */
async function currentExpertStillStands(tx: DbTx, engagementId: string): Promise<boolean> {
  const [row] = await tx
    .select({ stands: sql<boolean>`${deliveringExpertStandsInPinnedAgency(engagements)}` })
    .from(engagements)
    .where(eq(engagements.id, engagementId));
  return row?.stands === true;
}

/**
 * The new expert's profile (id and rate), or undefined when they are not eligible: a live
 * membership of the pinned agency, an approved profile linked to it, and a login that is live.
 * Locks the membership, the login and the profile `FOR SHARE`.
 */
async function lockEligibleProfile(
  tx: DbTx,
  agencyId: string,
  toUserId: string
): Promise<EligibleProfile | undefined> {
  if ((await lockLiveRole(tx, agencyId, toUserId)) === undefined) return undefined;
  const eligible = and(
    eq(expertProfiles.userId, toUserId),
    eq(expertProfiles.agencyId, agencyId),
    eq(expertProfiles.applicationStatus, 'approved'),
    isNotNull(expertProfiles.approvedAt)
  );
  const [candidate] = await tx
    .select({ id: expertProfiles.id })
    .from(expertProfiles)
    .where(eligible)
    .limit(1);
  if (candidate === undefined) return undefined;
  try {
    await assertExpertOwnerLiveTx(tx, candidate.id);
  } catch (error) {
    if (error instanceof ExpertNoLongerAvailableError) return undefined;
    throw error;
  }
  const [locked] = await tx
    .select({ id: expertProfiles.id, rateCents: expertProfiles.rateCents })
    .from(expertProfiles)
    .where(and(eq(expertProfiles.id, candidate.id), eligible))
    .for('share');
  return locked;
}

async function engagementHasReview(tx: DbTx, engagementId: string): Promise<boolean> {
  const [row] = await tx
    .select({ id: reviews.id })
    .from(reviews)
    .where(eq(reviews.engagementId, engagementId))
    .limit(1);
  return row !== undefined;
}

/** The engagement's meetings that have a live engagement-grain context and one of `statuses`. */
async function selectEngagementMeetings(
  tx: DbTx,
  engagementId: string,
  statuses: readonly ('scheduled' | 'waiting_for_participants' | 'in_progress')[]
): Promise<UpcomingMeeting[]> {
  const rows = await tx
    .selectDistinct({
      meetingId: meetings.id,
      scheduledStart: meetings.scheduledStart,
      scheduledEnd: meetings.scheduledEnd,
    })
    .from(meetingContexts)
    .innerJoin(meetings, eq(meetings.id, meetingContexts.meetingId))
    .where(
      and(
        eq(meetingContexts.contextId, engagementId),
        inArray(meetingContexts.contextType, engagementGrainLabels()),
        isNull(meetingContexts.deletedAt),
        isNull(meetings.deletedAt),
        inArray(meetings.status, [...statuses])
      )
    );
  return rows;
}

async function hasOpenCreditSession(tx: DbTx, engagementId: string): Promise<boolean> {
  const [row] = await tx
    .select({ id: creditSessions.id })
    .from(creditSessions)
    .where(
      and(
        eq(creditSessions.engagementId, engagementId),
        inArray(creditSessions.status, [...OPEN_CREDIT_SESSION_STATUSES]),
        isNull(creditSessions.deletedAt)
      )
    )
    .limit(1);
  return row !== undefined;
}

async function hasRunningCall(tx: DbTx, engagementId: string): Promise<boolean> {
  if (await hasOpenCreditSession(tx, engagementId)) return true;
  const running = await selectEngagementMeetings(tx, engagementId, RUNNING_MEETING_STATUSES);
  return running.length > 0;
}

/** Whether the actor's live agency role carries `MANAGE_MEMBERS`; locks their membership `FOR SHARE`. */
async function actorMayHandOver(tx: DbTx, agencyId: string, actorUserId: string): Promise<boolean> {
  const role = await lockLiveRole(tx, agencyId, actorUserId);
  return role !== undefined && roleHasCapability(role, CAPABILITIES.MANAGE_MEMBERS);
}

/**
 * The refusals that follow the compare-and-set, in the order they are decided. Every one returns
 * before any write.
 */
async function gateHandover(
  tx: DbTx,
  locked: LockedEngagement,
  input: ReassignDeliveringExpertInput
): Promise<GateResult> {
  if (await currentExpertStillStands(tx, locked.id)) return refuse('expert_still_on_team');

  const profile = await lockEligibleProfile(tx, locked.deliveringAgencyId, input.toUserId);
  if (profile === undefined) return refuse('ineligible_expert');
  // A case bills at the new expert's rate from the next session, so a profile with no rate, or a
  // zero or negative one, cannot take one.
  if (locked.engagementType === 'case' && (profile.rateCents === null || profile.rateCents <= 0)) {
    return refuse('ineligible_expert');
  }
  if (await engagementHasReview(tx, locked.id)) return refuse('has_reviews');
  if (await hasRunningCall(tx, locked.id)) return refuse('call_in_progress');
  return { ok: true, toExpertProfileId: profile.id, toExpertRateCents: profile.rateCents };
}

/** The current expert differs from the one the caller gated on: a repeat, or someone else's change. */
async function classifyMismatch(
  tx: DbTx,
  locked: LockedEngagement,
  toUserId: string
): Promise<ReassignDeliveringExpertResult> {
  const alreadyThere = await profileBelongsTo(
    tx,
    locked.expertProfileId,
    toUserId,
    locked.deliveringAgencyId
  );
  return alreadyThere ? { outcome: 'already_assigned' } : { outcome: 'stale' };
}

/** Move the engagement to the new expert. False when the compare-and-set matched no row. */
async function writeEngagementExpert(
  tx: DbTx,
  engagementId: string,
  fromExpertProfileId: string,
  toExpertProfileId: string
): Promise<boolean> {
  const updated = await tx
    .update(engagements)
    .set({ expertProfileId: toExpertProfileId })
    .where(
      and(eq(engagements.id, engagementId), eq(engagements.expertProfileId, fromExpertProfileId))
    )
    .returning({ id: engagements.id });
  return updated.length > 0;
}

/**
 * Point the engagement's upcoming, confirmed consultations at the new expert. Returns the
 * meetings that moved, earliest first. Ended meetings keep the former expert.
 */
async function reprojectUpcomingConsultations(
  tx: DbTx,
  engagementId: string,
  toExpertProfileId: string
): Promise<UpcomingMeeting[]> {
  const upcoming = await selectEngagementMeetings(tx, engagementId, ['scheduled']);
  if (upcoming.length === 0) return [];
  const moved = await tx
    .update(consultations)
    .set({ expertProfileId: toExpertProfileId })
    .where(
      and(
        inArray(
          consultations.meetingId,
          upcoming.map((meeting) => meeting.meetingId)
        ),
        eq(consultations.status, 'confirmed'),
        isNull(consultations.deletedAt)
      )
    )
    .returning({ meetingId: consultations.meetingId });
  const movedIds = new Set(moved.map((row) => row.meetingId));
  return upcoming
    .filter((meeting) => movedIds.has(meeting.meetingId))
    .sort((a, b) => a.scheduledStart.getTime() - b.scheduledStart.getTime());
}

/** The latest time the former expert's membership of the agency ended, or null. */
async function findDepartedAt(
  tx: DbTx,
  agencyId: string,
  fromExpertProfileId: string
): Promise<Date | null> {
  const [row] = await tx
    .select({ deletedAt: agencyMembers.deletedAt })
    .from(agencyMembers)
    .innerJoin(expertProfiles, eq(expertProfiles.userId, agencyMembers.userId))
    .where(
      and(
        eq(agencyMembers.agencyId, agencyId),
        eq(expertProfiles.id, fromExpertProfileId),
        isNotNull(agencyMembers.deletedAt)
      )
    )
    .orderBy(desc(agencyMembers.deletedAt))
    .limit(1);
  return row?.deletedAt ?? null;
}

/** The case's title, or the project request's. */
async function findWorkTitle(tx: DbTx, engagementId: string): Promise<string | null> {
  const [row] = await tx
    .select({ caseTitle: caseEngagements.title, requestTitle: projectRequests.title })
    .from(engagements)
    .leftJoin(
      caseEngagements,
      and(eq(caseEngagements.engagementId, engagements.id), isNull(caseEngagements.deletedAt))
    )
    .leftJoin(
      projectEngagements,
      and(eq(projectEngagements.engagementId, engagements.id), isNull(projectEngagements.deletedAt))
    )
    .leftJoin(
      projectRequests,
      and(
        eq(projectRequests.id, projectEngagements.projectRequestId),
        isNull(projectRequests.deletedAt)
      )
    )
    .where(eq(engagements.id, engagementId));
  return row?.caseTitle ?? row?.requestTitle ?? null;
}

/** A project's requester: the creator of the request the engagement came from; null when unlinked. */
async function findProjectRequesterUserId(tx: DbTx, engagementId: string): Promise<string | null> {
  const [row] = await tx
    .select({ createdByUserId: projectRequests.createdByUserId })
    .from(projectEngagements)
    .innerJoin(
      projectRequests,
      and(
        eq(projectRequests.id, projectEngagements.projectRequestId),
        isNull(projectRequests.deletedAt)
      )
    )
    .where(
      and(eq(projectEngagements.engagementId, engagementId), isNull(projectEngagements.deletedAt))
    );
  return row?.createdByUserId ?? null;
}

/** A case's most recent meeting by scheduled start; null when it has none. */
async function findLatestMeetingId(tx: DbTx, engagementId: string): Promise<string | null> {
  const [latest] = await tx
    .selectDistinct({ meetingId: meetings.id, scheduledStart: meetings.scheduledStart })
    .from(meetingContexts)
    .innerJoin(meetings, eq(meetings.id, meetingContexts.meetingId))
    .where(
      and(
        eq(meetingContexts.contextId, engagementId),
        inArray(meetingContexts.contextType, engagementGrainLabels()),
        isNull(meetingContexts.deletedAt),
        isNull(meetings.deletedAt)
      )
    )
    .orderBy(desc(meetings.scheduledStart), desc(meetings.id))
    .limit(1);
  return latest?.meetingId ?? null;
}

async function reassign(
  tx: DbTx,
  input: ReassignDeliveringExpertInput
): Promise<ReassignDeliveringExpertResult> {
  const locked = await lockEngagement(tx, input.engagementId);
  if (locked === undefined) return { outcome: 'not_found' };
  if (!(await actorMayHandOver(tx, locked.deliveringAgencyId, input.actorUserId))) {
    return { outcome: 'no_permission' };
  }
  if (locked.status !== 'active') return { outcome: 'not_live' };
  if (locked.expertProfileId !== input.expectedFromExpertProfileId) {
    return classifyMismatch(tx, locked, input.toUserId);
  }

  const gate = await gateHandover(tx, locked, input);
  if (!gate.ok) return { outcome: gate.outcome };

  const written = await writeEngagementExpert(
    tx,
    locked.id,
    locked.expertProfileId,
    gate.toExpertProfileId
  );
  if (!written) return { outcome: 'stale' };

  const upcomingMeetings = await reprojectUpcomingConsultations(
    tx,
    locked.id,
    gate.toExpertProfileId
  );
  const departedAt = await findDepartedAt(tx, locked.deliveringAgencyId, locked.expertProfileId);
  const title = await findWorkTitle(tx, locked.id);
  const isProject = locked.engagementType === 'project';
  const requesterUserId = isProject ? await findProjectRequesterUserId(tx, locked.id) : null;
  const latestMeetingId = isProject ? null : await findLatestMeetingId(tx, locked.id);
  const audit = await auditEventsRepository.record(
    {
      actorUserId: input.actorUserId,
      action: HANDOVER_AUDIT_ACTION,
      entityType: 'engagement',
      entityId: locked.id,
      metadata: {
        fromExpertProfileId: locked.expertProfileId,
        toExpertProfileId: gate.toExpertProfileId,
        deliveringAgencyId: locked.deliveringAgencyId,
        reprojectedMeetingCount: upcomingMeetings.length,
      },
    },
    tx
  );

  return {
    outcome: 'reassigned',
    auditEventId: audit.id,
    engagementType: locked.engagementType,
    companyId: locked.companyId,
    deliveringAgencyId: locked.deliveringAgencyId,
    title,
    fromExpertProfileId: locked.expertProfileId,
    toExpertProfileId: gate.toExpertProfileId,
    toExpertRateCents: gate.toExpertRateCents,
    requesterUserId,
    latestMeetingId,
    departedAt,
    upcomingMeetings,
  };
}

export const engagementHandoversRepository = {
  /**
   * Hand an engagement whose expert left the agency to `toUserId`, in ONE transaction. Locks the
   * engagement, then decides, in this order and with no write before the last refusal:
   *
   *   · missing, soft-deleted, not a case or project, or with no agency pin → `not_found`
   *   · the actor's live agency role lacks `MANAGE_MEMBERS` → `no_permission`
   *   · status other than `active` → `not_live`
   *   · the current expert differs from `expectedFromExpertProfileId` → `already_assigned` when
   *     that is the new expert's profile, else `stale`
   *   · the current expert still holds a live membership → `expert_still_on_team`
   *   · the new expert lacks a live membership, an approved profile linked to the agency, or a
   *     live login, or (on a case) has a null or non-positive `rate_cents` → `ineligible_expert`
   *   · any review → `has_reviews`; a running call → `call_in_progress`
   *
   * Otherwise it moves the engagement and its upcoming consultations to the new expert and writes
   * one `engagement.expert_reassigned` audit row (ids only). The caller owns the capability check
   * that the actor may act on this engagement, and everything after commit.
   */
  reassignDeliveringExpert: async (
    input: ReassignDeliveringExpertInput,
    exec?: DbTx
  ): Promise<ReassignDeliveringExpertResult> =>
    exec ? reassign(exec, input) : db.transaction((tx) => reassign(tx, input)),
};
