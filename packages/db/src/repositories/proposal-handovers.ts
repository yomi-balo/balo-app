import { and, desc, eq, gte, isNull, lte, sql } from 'drizzle-orm';
import { mapWithConcurrency } from '@balo/shared/async';
import { CANCELLABLE_MEETING_STATUSES } from '@balo/shared/meetings';
import { db } from '../client';
import {
  agencyMembers,
  expertProfiles,
  expressionsOfInterest,
  meetingContexts,
  projectRequests,
  proposalChangeRequests,
  proposals,
  requestExpertRelationships,
  type Meeting,
} from '../schema';
import { cancelMeetingTx } from './_shared/cancel-meeting-tx';
import type { DbTx } from './_shared/engagement-supertype';
import { expertOwnerIsLive } from './_shared/expert-owner-live';
import { actorMayHandOver, lockEligibleProfile } from './_shared/handover-eligibility';
import { relationshipIsLive } from './_shared/relationship-live';
import { acquireRequestLockViaProposalTx } from './_shared/request-lock';
import { auditEventsRepository } from './audit-events';
import { conversationsRepository } from './conversations';
import { meetingContextsRepository } from './meeting-contexts';
import { insertClausesTx, listClausesByProposalTx } from './proposal-clauses';
import { listByProposalTx as listMilestonesTx, insertMilestonesTx } from './proposal-milestones';
import {
  insertInstallmentsTx,
  listByProposalTx as listInstallmentsTx,
} from './proposal-payment-installments';
import { revokeLiveForRelationshipTx } from './proposal-share-links';
import { OPEN_PROPOSAL_STATUSES, REQUEST_STATUSES_OUT_OF_PLAY } from './proposals';
import { advanceRelationshipStatus } from './request-expert-relationships';
import { copyClientGrantsToRelationshipTx } from './request-shared-files';

/**
 * proposal-handovers (BAL-702, ADR-1046) — handing an OPEN proposal left by a departed expert
 * (the login was retired) to an approved teammate of the same agency, in ONE transaction under
 * the per-request advisory lock. `@balo/db` never notifies, tracks, calls R2 or touches a
 * calendar: the caller maps the result to those effects after commit
 * (`engagement-handovers.ts` states the same rule).
 *
 * NEW ROWS, OLD ONES RETIRED. The composite FKs (`proposals_rel_expert_match_fk`,
 * `eoi_rel_expert_match_fk`) tie a proposal to its relationship's expert and cannot be updated
 * in place, so the teammate gets a NEW relationship and a copy of the proposal. The departed
 * expert's EOI and every proposal version are soft-deleted; their relationship is MARKED
 * (`handed_over_at`), not deleted, at the same instant. A marked relationship is closed to every
 * live read (`_shared/relationship-live.ts`) but stays readable as history through the retained
 * reads: the client's thread with the former expert and the owner lookup behind past calls'
 * recaps and files. It keeps its slot in the live-unique index, which the composite FKs of its
 * soft-deleted proposals and EOI still point at.
 *
 * WHAT IS COPIED. The proposal header (status, pricing, `version`, `balo_fee_bps` and
 * `submitted_at` are kept: the fee is immutable within a version), the current version's
 * milestones, clauses and installments, its change requests, and the client's file grants on the
 * old relationship. Every version stays on the retired relationship, soft-deleted and readable
 * as history through `proposalsRepository.listHandedOverVersions`. Proposal
 * documents are NOT copied here: they are R2 objects, so the caller copies them after commit.
 *
 * WHAT IS NOT. The new relationship has its own empty conversation (the old thread is untouched),
 * no EOI, and no `availability_shared_at`. Every live share link of the old relationship is
 * revoked, staff-sent contact links included; the result lists them so the caller can tell
 * whoever sent them to send a new one from the teammate's track. Nothing re-mints a link.
 *
 * ALSO IN THE SAME TRANSACTION. A direct request's `expert_profile_id` is repointed to the
 * teammate (the retired relationship is marked, not declined, so `relationshipDeniesHosting`
 * is not triggered for anyone). Calls booked on the retired relationship (`request_interaction`)
 * and, on a direct request that names the departed expert, `project_discovery` calls that are
 * still `scheduled` are cancelled;
 * the result lists them so the caller tears down what lives outside the database and tells the
 * client. A call already running refuses the handover (`call_in_progress`). Ended calls keep
 * the former expert: a `request_interaction` call through the marked relationship, and every
 * live `project_discovery` context of a repointed request through
 * `meeting_contexts.pinned_expert_profile_id`, written here with the departed expert's profile.
 *
 * STATUS REPLAY. `advanceRelationshipStatus` is the only writer of `opened_at` and
 * `proposal_requested_at`, so the new relationship reaches the old one's status through the legal
 * edges (`invited → proposal_requested → proposal_submitted`, the first being BAL-315's edge)
 * rather than by an insert at that status. The new rows are written BEFORE the old ones are
 * retired, so the request rollup sees both tracks at the same status.
 *
 * REFUSALS RETURN BEFORE ANY WRITE, in this order: the actor lacks `MANAGE_MEMBERS` →
 * `no_permission`; the proposal is missing → `not_found`; no ended membership of the agency
 * covers the proposal → `not_found` (so another agency's proposal, live or retired, reads like a
 * missing one); the proposal was retired → `already_handed_over` / `stale`; not current →
 * `stale`; the proposal, relationship or request is no longer open → `not_live`;
 * the expert's login is live, or they hold a live membership again (a BAL-692 put-back) →
 * `expert_still_on_team`; the teammate is not eligible → `ineligible_expert`; the teammate
 * already has a live relationship on the request → `teammate_already_on_request`; a call is
 * running → `call_in_progress`.
 *
 * LOCK ORDER: the request advisory lock → the proposal → the actor's membership (share) → the old
 * relationship → the teammate's membership, `users` row and profile (share) → the request row
 * (inside `advanceRelationshipStatus`) → meeting rows → grant and link rows. An agency departure
 * takes membership → `users` → profile (`agencyDeparturesRepository.endAgencyMembership`) and no
 * request-domain lock, so the shared tail has the same order and the two cannot deadlock. Every
 * other request-domain writer queues on the advisory lock.
 */

export type ProposalHandoverRefusal =
  | 'not_found'
  | 'no_permission'
  | 'not_live'
  | 'stale'
  | 'expert_still_on_team'
  | 'ineligible_expert'
  | 'teammate_already_on_request'
  | 'call_in_progress';

export interface HandOverOpenProposalInput {
  proposalId: string;
  /** The agency the departed expert left and the teammate belongs to. */
  agencyId: string;
  /** The teammate taking the proposal over. */
  toUserId: string;
  /** Who is handing it over. Their live agency role is re-read inside the transaction. */
  actorUserId: string;
}

/** A scheduled call the handover cancelled; the caller discharges what lives outside the database. */
export interface CancelledHandoverMeeting {
  meetingId: string;
  expertProfileId: string | null;
  cancelAuditId: string;
  scheduledStart: Date;
}

/**
 * A staff-sent contact link (BAL-694) the handover revoked. Nothing replaces it: the caller tells
 * the request's Balo owner (or, with none, the sender) to send the proposal again from the
 * teammate's track.
 */
export interface RevokedHandoverContactLink {
  linkId: string;
  /** Lowercased at send. */
  recipientEmail: string;
  recipientFirstName: string | null;
  /** The staff member who sent it. */
  sentByUserId: string;
}

export type HandOverOpenProposalResult =
  | {
      outcome: 'handed_over';
      /** The `proposal.expert_reassigned` audit row — the notification's correlation id. */
      auditEventId: string;
      projectRequestId: string;
      companyId: string;
      title: string | null;
      requestCreatedByUserId: string;
      /** The request's Balo owner (`project_requests.balo_owner_user_id`); null when unassigned. */
      baloOwnerUserId: string | null;
      fromExpertProfileId: string;
      toExpertProfileId: string;
      fromProposalId: string;
      toProposalId: string;
      toRelationshipId: string;
      proposalStatus: 'draft' | 'submitted' | 'changes_requested';
      /** When the departed expert's membership ended. */
      departedAt: Date;
      repointedDirectRequest: boolean;
      /** Every live link of the old relationship revoked, colleague and contact links alike. */
      revokedShareLinkCount: number;
      /**
       * The staff-sent contact links among them. At most one today: a relationship has at most
       * one live contact link (`proposal_share_link_contact_live_idx`).
       */
      revokedContactLinks: RevokedHandoverContactLink[];
      /** Live `project_discovery` contexts pinned to the departed expert (repointed requests only). */
      pinnedDiscoveryContextCount: number;
      copiedGrantCount: number;
      /** The calls cancelled, earliest first. */
      cancelledMeetings: CancelledHandoverMeeting[];
    }
  | { outcome: 'already_handed_over' }
  | { outcome: ProposalHandoverRefusal };

const HANDOVER_AUDIT_ACTION = 'proposal.expert_reassigned';

/**
 * The relationship statuses a proposal can be handed over from, each with the path the new
 * relationship takes from `invited`.
 */
const REPLAY_PATH = {
  proposal_requested: ['proposal_requested'],
  proposal_submitted: ['proposal_requested', 'proposal_submitted'],
} as const;

type ReplayableStatus = keyof typeof REPLAY_PATH;

const isReplayableStatus = (status: string): status is ReplayableStatus =>
  Object.hasOwn(REPLAY_PATH, status);

/** Meeting states from which a call has begun and not yet ended. */
const RUNNING_MEETING_STATUSES: ReadonlySet<Meeting['status']> = new Set([
  'waiting_for_participants',
  'in_progress',
]);

type OpenProposalStatus = (typeof OPEN_PROPOSAL_STATUSES)[number];

const isOpenProposalStatus = (status: string): status is OpenProposalStatus =>
  (OPEN_PROPOSAL_STATUSES as readonly string[]).includes(status);

interface LockedProposal {
  id: string;
  relationshipId: string;
  projectRequestId: string;
  expertProfileId: string;
  status: string;
  isCurrent: boolean;
  createdAt: Date;
  deletedAt: Date | null;
}

interface RequestFacts {
  status: string;
  companyId: string;
  title: string;
  createdByUserId: string;
  baloOwnerUserId: string | null;
  sendTo: 'direct' | 'match';
  /** The expert a direct request names; null on a match request. */
  expertProfileId: string | null;
}

type Gate =
  | {
      ok: true;
      proposalStatus: OpenProposalStatus;
      replay: readonly ('proposal_requested' | 'proposal_submitted')[];
      departedAt: Date;
      request: RequestFacts;
      toExpertProfileId: string;
      meetingsToCancel: Meeting[];
    }
  | { ok: false; outcome: ProposalHandoverRefusal };

const refuse = (outcome: ProposalHandoverRefusal): Gate => ({ ok: false, outcome });

/** The proposal row `FOR UPDATE`, soft-deleted rows included. */
async function lockProposal(tx: DbTx, proposalId: string): Promise<LockedProposal | undefined> {
  const [row] = await tx
    .select({
      id: proposals.id,
      relationshipId: proposals.relationshipId,
      projectRequestId: proposals.projectRequestId,
      expertProfileId: proposals.expertProfileId,
      status: proposals.status,
      isCurrent: proposals.isCurrent,
      createdAt: proposals.createdAt,
      deletedAt: proposals.deletedAt,
    })
    .from(proposals)
    .where(eq(proposals.id, proposalId))
    .for('update');
  return row;
}

/**
 * A retired proposal: `already_handed_over` when the teammate already holds a live relationship
 * on its request, else `stale`.
 */
async function classifyRetired(
  tx: DbTx,
  proposal: LockedProposal,
  input: HandOverOpenProposalInput
): Promise<HandOverOpenProposalResult> {
  const [row] = await tx
    .select({ id: requestExpertRelationships.id })
    .from(requestExpertRelationships)
    .innerJoin(expertProfiles, eq(expertProfiles.id, requestExpertRelationships.expertProfileId))
    .where(
      and(
        eq(requestExpertRelationships.projectRequestId, proposal.projectRequestId),
        relationshipIsLive(),
        eq(expertProfiles.userId, input.toUserId),
        eq(expertProfiles.agencyId, input.agencyId)
      )
    )
    .limit(1);
  return row === undefined ? { outcome: 'stale' } : { outcome: 'already_handed_over' };
}

/**
 * When the ended membership of `agencyId` that covers the proposal ended: the expert's
 * `departed_expert_profile_id` row whose window (`joined_at` to `deleted_at`) holds the
 * proposal's creation. Null when there is none.
 */
async function findDepartedAt(
  tx: DbTx,
  agencyId: string,
  proposalExpertProfileId: string,
  proposalCreatedAt: Date
): Promise<Date | null> {
  const [row] = await tx
    .select({ deletedAt: agencyMembers.deletedAt })
    .from(agencyMembers)
    .where(
      and(
        eq(agencyMembers.agencyId, agencyId),
        eq(agencyMembers.departedExpertProfileId, proposalExpertProfileId),
        lte(agencyMembers.joinedAt, proposalCreatedAt),
        gte(agencyMembers.deletedAt, proposalCreatedAt)
      )
    )
    .orderBy(desc(agencyMembers.deletedAt))
    .limit(1);
  return row?.deletedAt ?? null;
}

/**
 * The old relationship, locked `FOR UPDATE`; undefined unless it is live (neither deleted nor
 * handed over) and still open.
 */
async function lockOpenRelationship(
  tx: DbTx,
  relationshipId: string
): Promise<{ status: ReplayableStatus } | undefined> {
  const [row] = await tx
    .select({
      status: requestExpertRelationships.status,
      declinedAt: requestExpertRelationships.declinedAt,
      notSelectedAt: requestExpertRelationships.notSelectedAt,
    })
    .from(requestExpertRelationships)
    .where(and(eq(requestExpertRelationships.id, relationshipId), relationshipIsLive()))
    .for('update');
  if (row?.declinedAt !== null || row.notSelectedAt !== null) return undefined;
  return isReplayableStatus(row.status) ? { status: row.status } : undefined;
}

async function findRequestFacts(
  tx: DbTx,
  projectRequestId: string
): Promise<RequestFacts | undefined> {
  const [row] = await tx
    .select({
      status: projectRequests.status,
      companyId: projectRequests.companyId,
      title: projectRequests.title,
      createdByUserId: projectRequests.createdByUserId,
      baloOwnerUserId: projectRequests.baloOwnerUserId,
      sendTo: projectRequests.sendTo,
      expertProfileId: projectRequests.expertProfileId,
    })
    .from(projectRequests)
    .where(and(eq(projectRequests.id, projectRequestId), isNull(projectRequests.deletedAt)));
  return row;
}

/**
 * Whether the proposal's expert can still take work: the login is live, or they hold a live
 * membership of the agency again (a BAL-692 put-back leaves `departed_expert_profile_id` set).
 */
async function expertStillOnTeam(
  tx: DbTx,
  agencyId: string,
  expertProfileId: string
): Promise<boolean> {
  const [owner] = await tx
    .select({
      userId: expertProfiles.userId,
      ownerLive: sql<boolean>`${expertOwnerIsLive}`,
    })
    .from(expertProfiles)
    .where(eq(expertProfiles.id, expertProfileId));
  if (owner === undefined || owner.ownerLive) return true;
  const [member] = await tx
    .select({ id: agencyMembers.id })
    .from(agencyMembers)
    .where(
      and(
        eq(agencyMembers.agencyId, agencyId),
        eq(agencyMembers.userId, owner.userId),
        isNull(agencyMembers.deletedAt)
      )
    )
    .limit(1);
  return member !== undefined;
}

/**
 * Whether the teammate already holds a relationship on the request that occupies the live-unique
 * slot (`request_expert_relationship_unique_idx`, partial on `deleted_at IS NULL`). A handed-over
 * track of theirs counts too: it keeps that slot, so a new relationship could not be inserted.
 */
async function teammateOnRequest(
  tx: DbTx,
  projectRequestId: string,
  expertProfileId: string
): Promise<boolean> {
  const [row] = await tx
    .select({ id: requestExpertRelationships.id })
    .from(requestExpertRelationships)
    .where(
      and(
        eq(requestExpertRelationships.projectRequestId, projectRequestId),
        eq(requestExpertRelationships.expertProfileId, expertProfileId),
        isNull(requestExpertRelationships.deletedAt)
      )
    )
    .limit(1);
  return row !== undefined;
}

/**
 * The live calls tied to the retired relationship (`request_interaction`) and, only when the
 * request is direct AND names the departed expert, to the request itself (`project_discovery`),
 * each once, earliest first. A direct request aimed at another expert keeps its discovery call:
 * that call is the target's, not the departed invitee's.
 */
async function listHandoverMeetings(
  tx: DbTx,
  relationshipId: string,
  request: { id: string; sendTo: 'direct' | 'match'; expertProfileId: string | null },
  departedExpertProfileId: string
): Promise<Meeting[]> {
  const targetsDeparted =
    request.sendTo === 'direct' && request.expertProfileId === departedExpertProfileId;
  const rows = await meetingContextsRepository.listMeetingsForContexts(
    [
      { contextType: 'request_interaction', contextId: relationshipId },
      ...(targetsDeparted
        ? [{ contextType: 'project_discovery' as const, contextId: request.id }]
        : []),
    ],
    tx
  );
  const byId = new Map<string, Meeting>();
  for (const row of rows) byId.set(row.meeting.id, row.meeting);
  return [...byId.values()];
}

/**
 * Every refusal of a live proposal once the actor and the agency's departure window are
 * established, in order. Locks the old relationship and the teammate's membership, login and
 * profile. Writes nothing.
 */
async function gateHandover(
  tx: DbTx,
  proposal: LockedProposal,
  input: HandOverOpenProposalInput,
  departedAt: Date
): Promise<Gate> {
  if (!proposal.isCurrent) return refuse('stale');
  if (!isOpenProposalStatus(proposal.status)) return refuse('not_live');
  const relationship = await lockOpenRelationship(tx, proposal.relationshipId);
  const request = await findRequestFacts(tx, proposal.projectRequestId);
  if (relationship === undefined || request === undefined) return refuse('not_live');
  if ((REQUEST_STATUSES_OUT_OF_PLAY as readonly string[]).includes(request.status)) {
    return refuse('not_live');
  }

  if (await expertStillOnTeam(tx, input.agencyId, proposal.expertProfileId)) {
    return refuse('expert_still_on_team');
  }
  const teammate = await lockEligibleProfile(tx, input.agencyId, input.toUserId);
  if (teammate === undefined) return refuse('ineligible_expert');
  if (await teammateOnRequest(tx, proposal.projectRequestId, teammate.id)) {
    return refuse('teammate_already_on_request');
  }

  const meetings = await listHandoverMeetings(
    tx,
    proposal.relationshipId,
    {
      id: proposal.projectRequestId,
      sendTo: request.sendTo,
      expertProfileId: request.expertProfileId,
    },
    proposal.expertProfileId
  );
  if (meetings.some((meeting) => RUNNING_MEETING_STATUSES.has(meeting.status))) {
    return refuse('call_in_progress');
  }
  return {
    ok: true,
    proposalStatus: proposal.status,
    replay: REPLAY_PATH[relationship.status],
    departedAt,
    request,
    toExpertProfileId: teammate.id,
    meetingsToCancel: meetings.filter((meeting) =>
      (CANCELLABLE_MEETING_STATUSES as readonly string[]).includes(meeting.status)
    ),
  };
}

/**
 * Insert the teammate's relationship with its own empty thread, then replay the old one's status
 * through the legal edges. Returns the new relationship's id.
 */
async function createReplayedRelationship(
  tx: DbTx,
  input: {
    projectRequestId: string;
    toExpertProfileId: string;
    actorUserId: string;
    replay: readonly ('proposal_requested' | 'proposal_submitted')[];
  }
): Promise<string> {
  const [created] = await tx
    .insert(requestExpertRelationships)
    .values({
      projectRequestId: input.projectRequestId,
      expertProfileId: input.toExpertProfileId,
      invitedByUserId: input.actorUserId,
    })
    .returning({ id: requestExpertRelationships.id });
  if (created === undefined) {
    throw new Error('Failed to create the handover relationship');
  }
  await conversationsRepository.ensureForContext(
    { contextType: 'relationship', contextId: created.id },
    tx
  );
  // Concurrency 1: order is load-bearing, each step starts from the status the previous wrote.
  await mapWithConcurrency([...input.replay], 1, (to) =>
    advanceRelationshipStatus(tx, { id: created.id, to, actorUserId: input.actorUserId })
  );
  return created.id;
}

/** Copy the header and the current version's children to the new relationship. Returns the new id and the change-request count. */
async function copyProposal(
  tx: DbTx,
  from: LockedProposal,
  toRelationshipId: string,
  toExpertProfileId: string
): Promise<{ proposalId: string; changeRequestCount: number }> {
  const [source] = await tx.select().from(proposals).where(eq(proposals.id, from.id));
  if (source === undefined) throw new Error(`Proposal vanished under lock: ${from.id}`);
  const [header] = await tx
    .insert(proposals)
    .values({
      relationshipId: toRelationshipId,
      projectRequestId: source.projectRequestId,
      expertProfileId: toExpertProfileId,
      status: source.status,
      pricingMethod: source.pricingMethod,
      version: source.version,
      isCurrent: true,
      overview: source.overview,
      timeframeWeeks: source.timeframeWeeks,
      priceCents: source.priceCents,
      currency: source.currency,
      baloFeeBps: source.baloFeeBps,
      depositCents: source.depositCents,
      rateCents: source.rateCents,
      cadence: source.cadence,
      submittedAt: source.submittedAt,
    })
    .returning({ id: proposals.id });
  if (header === undefined) throw new Error('Failed to copy the proposal header');

  const [milestones, clauses, installments, changeRequests] = await Promise.all([
    listMilestonesTx(tx, from.id),
    listClausesByProposalTx(tx, from.id),
    listInstallmentsTx(tx, from.id),
    tx
      .select()
      .from(proposalChangeRequests)
      .where(
        and(
          eq(proposalChangeRequests.proposalId, from.id),
          isNull(proposalChangeRequests.deletedAt)
        )
      ),
  ]);
  await insertMilestonesTx(tx, header.id, milestones);
  await insertClausesTx(tx, header.id, clauses);
  await insertInstallmentsTx(tx, header.id, installments);
  if (changeRequests.length > 0) {
    await tx.insert(proposalChangeRequests).values(
      changeRequests.map((change) => ({
        proposalId: header.id,
        requestedByUserId: change.requestedByUserId,
        section: change.section,
        note: change.note,
        proposalVersion: change.proposalVersion,
        createdAt: change.createdAt,
      }))
    );
  }
  return { proposalId: header.id, changeRequestCount: changeRequests.length };
}

/** Point a direct request at the teammate. False when it is a match request or names someone else. */
async function repointDirectRequest(
  tx: DbTx,
  projectRequestId: string,
  fromExpertProfileId: string,
  toExpertProfileId: string
): Promise<boolean> {
  const updated = await tx
    .update(projectRequests)
    .set({ expertProfileId: toExpertProfileId })
    .where(
      and(
        eq(projectRequests.id, projectRequestId),
        eq(projectRequests.sendTo, 'direct'),
        eq(projectRequests.expertProfileId, fromExpertProfileId)
      )
    )
    .returning({ id: projectRequests.id });
  return updated.length > 0;
}

/** Cancel the scheduled calls one at a time on this connection; a compare-and-set miss is skipped. */
async function cancelCalls(
  tx: DbTx,
  meetings: Meeting[],
  actorUserId: string
): Promise<CancelledHandoverMeeting[]> {
  const results = await mapWithConcurrency(meetings, 1, (meeting) =>
    cancelMeetingTx(tx, meeting.id, { actorUserId, actorRole: 'expert' })
  );
  return results.flatMap((cancelled) =>
    cancelled === undefined
      ? []
      : [
          {
            meetingId: cancelled.meeting.id,
            expertProfileId: cancelled.expertProfileId,
            cancelAuditId: cancelled.cancelAuditId,
            scheduledStart: cancelled.meeting.scheduledStart,
          },
        ]
  );
}

/**
 * Pin every live, still unpinned `project_discovery` context of the request to the departed
 * expert, so calls booked while the request named them keep resolving to them after the repoint
 * (owner lookup, recap and file access, the consultation projection). A context pinned by an
 * earlier handover already names the expert it was booked with and is left alone. Returns how
 * many were pinned.
 */
async function pinDiscoveryContexts(
  tx: DbTx,
  projectRequestId: string,
  departedExpertProfileId: string
): Promise<number> {
  const pinned = await tx
    .update(meetingContexts)
    .set({ pinnedExpertProfileId: departedExpertProfileId, updatedAt: new Date() })
    .where(
      and(
        eq(meetingContexts.contextType, 'project_discovery'),
        eq(meetingContexts.contextId, projectRequestId),
        isNull(meetingContexts.pinnedExpertProfileId),
        isNull(meetingContexts.deletedAt)
      )
    )
    .returning({ id: meetingContexts.id });
  return pinned.length;
}

/**
 * Soft-delete every live proposal version and the EOI, and mark the relationship handed over,
 * all at one instant. The relationship is not soft-deleted: it stays readable as history.
 */
async function retireOldTrack(tx: DbTx, relationshipId: string): Promise<void> {
  const now = new Date();
  await tx
    .update(proposals)
    .set({ deletedAt: now, updatedAt: now })
    .where(and(eq(proposals.relationshipId, relationshipId), isNull(proposals.deletedAt)));
  await tx
    .update(expressionsOfInterest)
    .set({ deletedAt: now, updatedAt: now })
    .where(
      and(
        eq(expressionsOfInterest.relationshipId, relationshipId),
        isNull(expressionsOfInterest.deletedAt)
      )
    );
  await tx
    .update(requestExpertRelationships)
    .set({ handedOverAt: now, updatedAt: now })
    .where(and(eq(requestExpertRelationships.id, relationshipId), relationshipIsLive()));
}

async function handOver(
  tx: DbTx,
  input: HandOverOpenProposalInput
): Promise<HandOverOpenProposalResult> {
  const proposal = await lockProposal(tx, input.proposalId);
  if (!(await actorMayHandOver(tx, input.agencyId, input.actorUserId))) {
    return { outcome: 'no_permission' };
  }
  if (proposal === undefined) return { outcome: 'not_found' };
  const departedAt = await findDepartedAt(
    tx,
    input.agencyId,
    proposal.expertProfileId,
    proposal.createdAt
  );
  if (departedAt === null) return { outcome: 'not_found' };
  if (proposal.deletedAt !== null) return classifyRetired(tx, proposal, input);

  const gate = await gateHandover(tx, proposal, input, departedAt);
  if (!gate.ok) return { outcome: gate.outcome };

  const toRelationshipId = await createReplayedRelationship(tx, {
    projectRequestId: proposal.projectRequestId,
    toExpertProfileId: gate.toExpertProfileId,
    actorUserId: input.actorUserId,
    replay: gate.replay,
  });
  const copy = await copyProposal(tx, proposal, toRelationshipId, gate.toExpertProfileId);
  const copiedGrantCount = await copyClientGrantsToRelationshipTx(tx, {
    fromRelationshipId: proposal.relationshipId,
    toRelationshipId,
  });
  const revokedLinks = await revokeLiveForRelationshipTx(tx, {
    relationshipId: proposal.relationshipId,
    revokedByUserId: input.actorUserId,
  });
  const revokedShareLinkCount = revokedLinks.length;
  const revokedContactLinks = revokedLinks.flatMap((link) =>
    link.isContactLink
      ? [
          {
            linkId: link.linkId,
            recipientEmail: link.recipientEmail,
            recipientFirstName: link.recipientFirstName,
            sentByUserId: link.createdByUserId,
          },
        ]
      : []
  );
  const repointedDirectRequest = await repointDirectRequest(
    tx,
    proposal.projectRequestId,
    proposal.expertProfileId,
    gate.toExpertProfileId
  );
  const pinnedDiscoveryContextCount = repointedDirectRequest
    ? await pinDiscoveryContexts(tx, proposal.projectRequestId, proposal.expertProfileId)
    : 0;
  const cancelledMeetings = await cancelCalls(tx, gate.meetingsToCancel, input.actorUserId);
  await retireOldTrack(tx, proposal.relationshipId);

  const audit = await auditEventsRepository.record(
    {
      actorUserId: input.actorUserId,
      action: HANDOVER_AUDIT_ACTION,
      entityType: 'proposal',
      entityId: proposal.id,
      metadata: {
        toProposalId: copy.proposalId,
        fromRelationshipId: proposal.relationshipId,
        toRelationshipId,
        fromExpertProfileId: proposal.expertProfileId,
        toExpertProfileId: gate.toExpertProfileId,
        agencyId: input.agencyId,
        projectRequestId: proposal.projectRequestId,
        cancelledMeetingCount: cancelledMeetings.length,
        revokedShareLinkCount,
        revokedContactLinkIds: revokedContactLinks.map((link) => link.linkId),
        copiedGrantCount,
        copiedChangeRequestCount: copy.changeRequestCount,
        repointedDirectRequest,
        pinnedDiscoveryContextCount,
      },
    },
    tx
  );

  return {
    outcome: 'handed_over',
    auditEventId: audit.id,
    projectRequestId: proposal.projectRequestId,
    companyId: gate.request.companyId,
    title: gate.request.title,
    requestCreatedByUserId: gate.request.createdByUserId,
    baloOwnerUserId: gate.request.baloOwnerUserId,
    fromExpertProfileId: proposal.expertProfileId,
    toExpertProfileId: gate.toExpertProfileId,
    fromProposalId: proposal.id,
    toProposalId: copy.proposalId,
    toRelationshipId,
    proposalStatus: gate.proposalStatus,
    departedAt: gate.departedAt,
    repointedDirectRequest,
    revokedShareLinkCount,
    revokedContactLinks,
    pinnedDiscoveryContextCount,
    copiedGrantCount,
    cancelledMeetings: [...cancelledMeetings].sort(
      (a, b) => a.scheduledStart.getTime() - b.scheduledStart.getTime()
    ),
  };
}

export const proposalHandoversRepository = {
  /**
   * Hand an open proposal of a departed expert to `toUserId`, in ONE transaction. See the file
   * docblock for what is copied, what is retired, and the order refusals are decided in. The
   * caller owns everything after commit: copying proposal documents, tearing down the cancelled
   * calls, notifying and tracking.
   *
   * The transaction takes the per-request advisory lock first (`acquireRequestLockViaProposalTx`),
   * like every request-domain writer. When that returns `undefined` the proposal was missing or
   * already retired at read time and no lock is held; the read that follows still tells those
   * apart.
   */
  async handOverOpenProposal(
    input: HandOverOpenProposalInput
  ): Promise<HandOverOpenProposalResult> {
    return db.transaction(async (tx) => {
      await acquireRequestLockViaProposalTx(tx, input.proposalId);
      return handOver(tx, input);
    });
  },
};
