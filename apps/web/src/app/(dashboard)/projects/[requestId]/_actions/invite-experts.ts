'use server';

import 'server-only';

import { z } from 'zod';
import { revalidatePath } from 'next/cache';
import {
  expertsRepository,
  projectRequestsRepository,
  requestExpertRelationshipsRepository,
  type ProjectRequestWithRelations,
} from '@balo/db';
import { mapWithConcurrency } from '@balo/shared/async';
import { PLATFORM_CAPABILITIES } from '@/lib/authz/platform';
import { companyAwaitsClaim } from '@/lib/client-setup/company-awaiting-claim';
import { PROPOSAL_SHARING_SERVER_EVENTS, trackServerAndFlush } from '@/lib/analytics/server';
import { log } from '@/lib/logging';
import { publishNotificationEvent } from '@/lib/notifications/publish';
import { lockContentionFailure } from './_shared/deadlock';
import { requireRequestStaffCapability } from './_shared/require-request-staff-capability';

const inputSchema = z.object({
  requestId: z.uuid(),
  // 20 = a sane invite-batch cap.
  expertProfileIds: z.array(z.uuid()).min(1).max(20),
});

export interface InvitedExpert {
  relationshipId: string;
  expertProfileId: string;
}

export type InviteExpertsResult =
  | {
      success: true;
      invitedCount: number;
      /**
       * `invite_to_propose` when the client company has nobody who has joined (BAL-720): each
       * expert is asked for a proposal straight away. `invite` is the ordinary invite.
       */
      mode: 'invite' | 'invite_to_propose';
      /** Whether the request-level status advanced (to `experts_invited`, or on to `proposal_requested`). */
      transitioned: boolean;
      /** The status the request transitioned FROM (only when `transitioned`). */
      from?: ProjectRequestStatus;
      /** The status the request transitioned TO (only when `transitioned`). */
      to?: ProjectRequestStatus;
      /** ms from request creation → first admin action — only on the first move. */
      firstAdminActionMs?: number;
      invited: InvitedExpert[];
    }
  | {
      success: false;
      error: string;
      /** Set when the batch was refused because an expert cannot take new work. */
      code?: 'expert_unavailable';
      /** The `expert_profiles.id`s that cannot take new work — present with `code`. */
      unavailableExpertProfileIds?: string[];
    };

type ProjectRequestStatus = ProjectRequestWithRelations['status'];

/** Statuses from which the FIRST invite advances the request to `experts_invited`. */
const TRANSITION_FROM_STATUSES = new Set<string>(['requested', 'exploratory_meeting_requested']);
/** Statuses where inviting (first or another) is allowed. */
const INVITE_WINDOW_STATUSES = new Set<string>([
  'requested',
  'exploratory_meeting_requested',
  'experts_invited',
  'eoi_submitted',
]);

/**
 * The selected experts who cannot take new work (paused, suspended or deleted owner, not
 * published), with why. An invite opens new work, so one such expert refuses the whole batch.
 */
async function findUnavailableExperts(
  expertProfileIds: readonly string[]
): Promise<{ id: string; reason: string }[]> {
  const eligibilities = await Promise.all(
    expertProfileIds.map((id) => expertsRepository.findNewWorkEligibility(id))
  );
  const unavailable: { id: string; reason: string }[] = [];
  expertProfileIds.forEach((id, index) => {
    const eligibility = eligibilities[index];
    if (eligibility !== undefined && !eligibility.eligible) {
      unavailable.push({ id, reason: eligibility.reason });
    }
  });
  return unavailable;
}

/** The batch refusal when any selected expert cannot take new work, else `null`. */
async function refuseUnavailableExperts(
  requestId: string,
  adminUserId: string,
  expertProfileIds: readonly string[]
): Promise<Extract<InviteExpertsResult, { success: false }> | null> {
  const unavailable = await findUnavailableExperts(expertProfileIds);
  if (unavailable.length === 0) return null;
  log.warn('Expert invite refused — expert not taking on new work', {
    requestId,
    adminUserId,
    unavailable,
  });
  return {
    success: false,
    error: "One or more of these experts aren't taking on new work right now.",
    code: 'expert_unavailable',
    unavailableExpertProfileIds: unavailable.map((u) => u.id),
  };
}

/**
 * Invite each selected expert, returning only the ones newly invited. `invite()`
 * returns `undefined` for a LIVE duplicate (idempotent skip); a previously removed
 * (soft-deleted) expert is re-invited as a fresh row. A genuine error (FK /
 * connection) is NOT caught here — it propagates to the action's catch so the
 * admin sees a real failure rather than a silent "skipped".
 */
async function inviteEachExpert(
  requestId: string,
  expertProfileIds: readonly string[],
  invitedByUserId: string,
  title: string
): Promise<InvitedExpert[]> {
  return inviteBatch(requestId, expertProfileIds, async (expertProfileId) => {
    const rel = await requestExpertRelationshipsRepository.invite({
      projectRequestId: requestId,
      expertProfileId,
      invitedByUserId,
    });
    if (rel !== undefined) {
      // Fire-and-forget per successful invite — never blocks the batch.
      publishNotificationEvent('project.expert_invited', {
        correlationId: rel.id,
        projectRequestId: requestId,
        expertProfileId,
        title,
      }).catch(() => {
        // publishNotificationEvent logs internally.
      });
    }
    return rel;
  });
}

/**
 * BAL-720 — invite each selected expert STRAIGHT TO A PROPOSAL (ADR-1063): one transaction per
 * expert moves the track `invited → proposal_requested` and the request on with it, and the
 * expert gets ONE email, `project.proposal_requested` with `invitedToPropose` — never also
 * `project.expert_invited`. The client heads-up rule is suppressed by the flag, and there is no
 * `recipientId` because nobody at the client has joined.
 */
async function inviteEachExpertToPropose(
  requestId: string,
  expertProfileIds: readonly string[],
  invitedByUserId: string,
  title: string
): Promise<InvitedExpert[]> {
  return inviteBatch(requestId, expertProfileIds, async (expertProfileId) => {
    const rel = await requestExpertRelationshipsRepository.inviteToPropose({
      projectRequestId: requestId,
      expertProfileId,
      invitedByUserId,
    });
    if (rel !== undefined) {
      publishNotificationEvent('project.proposal_requested', {
        correlationId: rel.id,
        projectRequestId: requestId,
        relationshipId: rel.id,
        expertProfileId,
        title,
        initiatedBy: 'admin',
        invitedToPropose: true,
      }).catch(() => {
        // publishNotificationEvent logs internally.
      });
    }
    return rel;
  });
}

/**
 * Run `invitePerExpert` over the batch ONE AT A TIME — order is load-bearing: each invite takes the
 * per-request advisory lock and the later ones must see the earlier request-status rollup — and
 * collect the experts newly invited. A live duplicate (`undefined`) is skipped with a warning.
 */
async function inviteBatch(
  requestId: string,
  expertProfileIds: readonly string[],
  invitePerExpert: (expertProfileId: string) => Promise<{ id: string } | undefined>
): Promise<InvitedExpert[]> {
  const results = await mapWithConcurrency(expertProfileIds, 1, async (expertProfileId) => {
    const rel = await invitePerExpert(expertProfileId);
    if (rel === undefined) {
      log.warn('Duplicate invite skipped (live relationship already exists)', {
        requestId,
        expertProfileId,
      });
      return undefined;
    }
    return { relationshipId: rel.id, expertProfileId };
  });
  return results.filter((invited): invited is InvitedExpert => invited !== undefined);
}

type InvitableRequest = NonNullable<Awaited<ReturnType<typeof projectRequestsRepository.findById>>>;

/**
 * Single, idempotent request-level transition to `experts_invited` — only on the FIRST invite.
 * Returns whether it ran.
 */
async function transitionOnFirstInvite(
  request: InvitableRequest,
  invitedCount: number
): Promise<boolean> {
  const transitioned = TRANSITION_FROM_STATUSES.has(request.status) && invitedCount > 0;
  if (transitioned) {
    await projectRequestsRepository.transitionStatus({
      id: request.id,
      to: 'experts_invited',
      expectedFrom: request.status,
    });
  }
  return transitioned;
}

function buildSuccessResult(
  request: InvitableRequest,
  invited: InvitedExpert[],
  transition: { mode: 'invite' | 'invite_to_propose'; to: ProjectRequestStatus | undefined }
): Extract<InviteExpertsResult, { success: true }> {
  const transitioned = transition.to !== undefined;
  return {
    success: true,
    invitedCount: invited.length,
    mode: transition.mode,
    transitioned,
    from: transitioned ? request.status : undefined,
    to: transition.to,
    firstAdminActionMs:
      request.status === 'requested' ? Date.now() - request.createdAt.getTime() : undefined,
    invited,
  };
}

/**
 * The request status after an invite-to-propose batch, or `undefined` when it did not move. The
 * repository's `advanceRelationshipStatus` already re-derived the rollup inside each invite's
 * transaction, so the action issues NO `transitionStatus` here (its `expectedFrom` would be stale
 * and could regress the request): it re-reads instead.
 */
async function requestStatusAfterProposeInvites(
  request: InvitableRequest,
  invitedCount: number
): Promise<ProjectRequestStatus | undefined> {
  if (invitedCount === 0) return undefined;
  const after = await projectRequestsRepository.findById(request.id);
  return after !== undefined && after.status !== request.status ? after.status : undefined;
}

interface BatchOutcome {
  invited: InvitedExpert[];
  transition: { mode: 'invite' | 'invite_to_propose'; to: ProjectRequestStatus | undefined };
}

/**
 * Run the invite batch down the path the company's claim state picks: straight to a proposal
 * (BAL-720, no `transitionOnFirstInvite`) or the ordinary invite plus its single request-level
 * transition.
 */
async function inviteBatchFor(
  request: InvitableRequest,
  expertProfileIds: readonly string[],
  adminUserId: string,
  toPropose: boolean
): Promise<BatchOutcome> {
  if (!toPropose) {
    const invited = await inviteEachExpert(
      request.id,
      expertProfileIds,
      adminUserId,
      request.title
    );
    const transitioned = await transitionOnFirstInvite(request, invited.length);
    return {
      invited,
      transition: { mode: 'invite', to: transitioned ? 'experts_invited' : undefined },
    };
  }
  const invited = await inviteEachExpertToPropose(
    request.id,
    expertProfileIds,
    adminUserId,
    request.title
  );
  // One event per invited expert, each carrying the batch size, so a funnel counts experts.
  invited.forEach(({ relationshipId }) => {
    trackServerAndFlush(PROPOSAL_SHARING_SERVER_EVENTS.EXPERT_INVITED_TO_PROPOSE, {
      batch_size: invited.length,
      request_id: request.id,
      relationship_id: relationshipId,
      distinct_id: adminUserId,
    });
  });
  return {
    invited,
    transition: {
      mode: 'invite_to_propose',
      to: await requestStatusAfterProposeInvites(request, invited.length),
    },
  };
}

/**
 * Admin triage — invite one or more experts to a request.
 *
 * Invites each expert (live dup invites are skipped idempotently; removed experts
 * can be re-invited), then performs a SINGLE request-level transition to
 * `experts_invited` only when the request is currently
 * `requested`/`exploratory_meeting_requested` and at least one new invite landed.
 * `experts_invited → experts_invited` is illegal, so the "invite another" path
 * performs no transition.
 *
 * BAL-720 — when nobody has joined the client company (`companyAwaitsClaim`, ADR-1063) the same
 * action invites each expert straight to a proposal instead (see
 * {@link inviteEachExpertToPropose}). ACCEPTED RACE: someone claiming the company between that
 * check and the insert still sends an invite to propose; the proposal is simply waiting for them.
 */
export async function inviteExpertsAction(
  input: z.infer<typeof inputSchema>
): Promise<InviteExpertsResult> {
  const auth = await requireRequestStaffCapability(
    PLATFORM_CAPABILITIES.MANAGE_ANY_REQUEST_SOURCING
  );
  if (!auth.ok) {
    return { success: false, error: auth.error };
  }
  const admin = auth.user;

  const parsed = inputSchema.safeParse(input);
  if (!parsed.success) {
    return { success: false, error: 'Invalid request.' };
  }
  const { requestId, expertProfileIds } = parsed.data;

  try {
    const request = await projectRequestsRepository.findById(requestId);
    if (request === undefined) {
      return { success: false, error: 'This request no longer exists.' };
    }

    if (!INVITE_WINDOW_STATUSES.has(request.status)) {
      return { success: false, error: 'Experts can no longer be invited to this request.' };
    }

    const refusal = await refuseUnavailableExperts(requestId, admin.id, expertProfileIds);
    if (refusal !== null) return refusal;

    const toPropose = await companyAwaitsClaim(request.companyId);

    const { invited, transition } = await inviteBatchFor(
      request,
      expertProfileIds,
      admin.id,
      toPropose
    );

    if (invited.length > 0) {
      log.info('Experts invited to request', {
        requestId,
        adminUserId: admin.id,
        invitedCount: invited.length,
        transitioned: transition.to !== undefined,
        invitedToPropose: toPropose,
      });
    }

    revalidatePath(`/projects/${requestId}`);

    return buildSuccessResult(request, invited, transition);
  } catch (error) {
    // ⚠ fix round R1 — `requestExpertRelationshipsRepository.invite` is one of the twelve
    // writers serialised on the per-request advisory lock (`_shared/request-lock.ts`) — it is
    // the racer named in `close()`'s own KNOWN RESIDUAL block. A 55P03 here means the invite
    // never wrote anything and a retry queues again. WARN + retryable copy, checked BEFORE the
    // generic fallback below — never `log.error` for an expected-rare, self-healing event.
    const lockContention = lockContentionFailure(
      error,
      'Expert invite aborted by lock contention — retryable',
      { requestId, adminUserId: admin.id }
    );
    if (lockContention !== null) return lockContention;
    log.error('Failed to invite experts', {
      requestId,
      error: error instanceof Error ? error.message : String(error),
      stack: error instanceof Error ? error.stack : undefined,
    });
    return { success: false, error: 'Could not invite experts. Please try again.' };
  }
}
