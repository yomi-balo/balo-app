'use server';

import 'server-only';

import { z } from 'zod';
import { revalidatePath } from 'next/cache';
import {
  clientPartyRecipientsRepository,
  projectRequestsRepository,
  requestExpertRelationshipsRepository,
  InvalidRelationshipTransitionError,
} from '@balo/db';
import {
  narrowToPassableRelationshipStatus,
  relationshipIsOpened,
} from '@balo/shared/project-requests';
import { requireOnboardedUser } from '@/lib/auth/session';
import { resolveApprovedExpert } from '@/lib/auth/approved-expert';
import { log } from '@/lib/logging';
import { publishNotificationEventNow } from '@/lib/notifications/publish';
import { runAfterResponse } from '@/lib/after-response';
import { PROJECT_TRACK_PASS_SURFACES } from '@balo/analytics/events';
import { trackServerAndFlush, PROJECT_SERVER_EVENTS } from '@/lib/analytics/server';
import { lockContentionFailure } from './_shared/deadlock';
import { expertDisplayName } from './_shared/expert-display-name';

// The relationship id is never client-supplied: it is derived server-side from the caller's own
// expert profile (mirrors `withdraw-eoi.ts`). `surface` is analytics only and authorizes nothing.
const inputSchema = z
  .object({ requestId: z.uuid(), surface: z.enum(PROJECT_TRACK_PASS_SURFACES) })
  .strict();

const NOT_SIGNED_IN = 'You are not signed in.';
const PERMISSION_DENIED = 'You do not have permission to do this.';
const NOT_PASSABLE = 'This project can no longer be passed on.';
const GENERIC_FAILURE = 'Could not pass on this project. Please try again.';

export type PassOnRequestActionResult =
  | { success: true }
  | { success: false; error: string; code?: 'denied' | 'not_passable' };

/**
 * An expert passes on a project request (BAL-604): their own live track ends as
 * `declined` / `expert_declined`, an open draft proposal is withdrawn, and the request status is
 * re-derived, all in one transaction under the per-request advisory lock.
 *
 * Authorized by identity: the loaded relationship's `expertProfileId` must be the caller's own
 * expert profile. The input is `{ requestId, surface }`. "Missing request", "not an expert" and "not
 * your track" leave as one opaque denial so the wire cannot be used as an existence oracle.
 *
 * Deliberately does NOT cancel the track's meetings or revoke file grants (decline precedent:
 * the file audience flips to historical-read off the columns this write stamps).
 */
/** The same direct-leg fact the request page reads (`deriveOnDirectLeg`). */
function isOnDirectLeg(
  request: { sendTo: string; expertProfileId: string | null },
  relationship: { expertProfileId: string }
): boolean {
  return request.sendTo === 'direct' && relationship.expertProfileId === request.expertProfileId;
}

/**
 * The `project.track_passed` client arm: addressed to the request's client contact, and only when
 * the track had been opened to them AND there is someone to address. `recipientId` falls back to
 * the creator solely to satisfy the payload shape: `clientSawTrack` is what gates the client arm.
 * `openedAt` survives the decline, so the post-pass row still answers whether the client could
 * see this track.
 */
async function resolveClientArm(
  request: { companyId: string; createdByUserId: string },
  passed: Parameters<typeof relationshipIsOpened>[0]
): Promise<{ clientSawTrack: boolean; recipientId: string }> {
  const clientRecipientId = await clientPartyRecipientsRepository.resolveRequestClientRecipientId({
    companyId: request.companyId,
    createdByUserId: request.createdByUserId,
  });
  return {
    clientSawTrack: clientRecipientId !== undefined && relationshipIsOpened(passed),
    recipientId: clientRecipientId ?? request.createdByUserId,
  };
}

export async function passOnRequestAction(
  input: z.infer<typeof inputSchema>
): Promise<PassOnRequestActionResult> {
  let user;
  try {
    user = await requireOnboardedUser();
  } catch {
    return { success: false, error: NOT_SIGNED_IN };
  }

  const parsed = inputSchema.safeParse(input);
  if (!parsed.success) {
    return { success: false, error: 'Invalid request.' };
  }
  const { requestId, surface } = parsed.data;

  try {
    const request = await projectRequestsRepository.findByIdWithRelations(requestId);
    if (request === undefined) {
      return { success: false, error: PERMISSION_DENIED, code: 'denied' };
    }

    const resolved = await resolveApprovedExpert(user);
    if (!resolved.ok) {
      return { success: false, error: PERMISSION_DENIED, code: 'denied' };
    }

    // One live row per expert per request, so `expertProfileId` alone finds the caller's track. A
    // row that is no longer passable (including `declined`) is a stale page, not a denial.
    const relationship = request.relationships.find(
      (r) => r.expertProfileId === resolved.expertProfileId
    );
    if (relationship === undefined) {
      return { success: false, error: PERMISSION_DENIED, code: 'denied' };
    }

    if (narrowToPassableRelationshipStatus(relationship.status) === null) {
      return { success: false, error: NOT_PASSABLE, code: 'not_passable' };
    }

    const relationshipId = relationship.id;
    const result = await requestExpertRelationshipsRepository.passTrack({
      relationshipId,
      actorUserId: user.id,
    });

    log.info('Request track passed', {
      requestId,
      relationshipId,
      actorUserId: user.id,
      fromStatus: result.previousStatus,
      withdrawnProposalCount: result.withdrawnProposalIds.length,
    });

    trackServerAndFlush(PROJECT_SERVER_EVENTS.PROJECT_TRACK_PASSED, {
      request_id: requestId,
      relationship_id: relationshipId,
      from_status: result.previousStatus,
      surface,
      distinct_id: user.id,
    });

    const clientArm = await resolveClientArm(request, result.relationship);

    // Deferred, not fire-and-forget: an un-awaited publish is at-most-once on Vercel and the pass
    // is already committed, so nothing would ever retry it. The publish helper logs its own
    // failures, so no `.catch` is needed.
    runAfterResponse('track pass fan-out', async () => {
      await publishNotificationEventNow('project.track_passed', {
        correlationId: result.auditId,
        projectRequestId: requestId,
        relationshipId,
        title: request.title,
        clientCompanyName: request.company.name,
        expertName: expertDisplayName(relationship),
        fromStatus: result.previousStatus,
        onDirectLeg: isOnDirectLeg(request, relationship),
        ...clientArm,
        baloOwnerUserId: request.baloOwnerUserId,
      });
    });

    revalidatePath(`/projects/${requestId}`);
    revalidatePath('/projects');

    return { success: true };
  } catch (error) {
    if (error instanceof InvalidRelationshipTransitionError) {
      return { success: false, error: NOT_PASSABLE, code: 'not_passable' };
    }
    const contention = lockContentionFailure(
      error,
      'Request track pass aborted by lock contention — retryable',
      { requestId, actorUserId: user.id }
    );
    if (contention !== null) return contention;
    log.error('Failed to pass on request track', {
      requestId,
      actorUserId: user.id,
      error: error instanceof Error ? error.message : String(error),
      stack: error instanceof Error ? error.stack : undefined,
    });
    return { success: false, error: GENERIC_FAILURE };
  }
}
