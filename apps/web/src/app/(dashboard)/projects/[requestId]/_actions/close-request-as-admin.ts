'use server';

import 'server-only';

import { z } from 'zod';
import { revalidatePath } from 'next/cache';
import {
  clientPartyRecipientsRepository,
  projectRequestsRepository,
  InvalidStatusTransitionError,
} from '@balo/db';
import { BALO_CLOSE_REASONS, type BaloCloseReason } from '@balo/shared/project-requests';
import { requireOnboardedUser } from '@/lib/auth/session';
import { hasPlatformCapability, PLATFORM_CAPABILITIES } from '@/lib/authz/platform';
import { actorHoldsPlatformCapability } from '@/lib/authz/live-platform-capability';
import { log } from '@/lib/logging';
import { runCloseRequestFanout } from './_shared/close-request-fanout';
import { deadlockFailure } from './_shared/deadlock';

const inputSchema = z
  .object({
    requestId: z.uuid(),
    // ⚠ NEVER 'withdrawn' — that is the client's own reason (close-request.ts).
    reason: z.enum(BALO_CLOSE_REASONS),
    // REQUIRED, min 8 (design ref `request-close.jsx:690`) — staff-only, never client/expert
    // lens-serialised (D11).
    note: z.string().trim().min(8).max(2000),
  })
  .strict();

const NOT_SIGNED_IN = 'You are not signed in.';
const PERMISSION_DENIED = 'You do not have permission to do this.';
const REQUEST_GONE = 'This request no longer exists.';
const NOT_CLOSABLE = 'This request can no longer be closed.';
const GENERIC_FAILURE = 'Could not close the request. Please try again.';

export type CloseRequestAsAdminActionResult =
  | {
      success: true;
      analytics: {
        reason: BaloCloseReason;
        actorKind: 'balo';
        stageAtClose: string;
        openTracks: number;
        openProposals: number;
        /** Tracks ENDED, not experts notified — see `close-request.ts` for why. */
        tracksEnded: number;
      };
    }
  | { success: false; error: string; code?: 'not_closable' | 'gone' | 'denied' };

/**
 * Balo closes a request on the client's behalf (BAL-540). Gated on the platform capability
 * `CLOSE_ANY_REQUEST` (D7) — the shape is `override-balo-fee.ts`'s (`hasPlatformCapability` +
 * `PLATFORM_CAPABILITIES`), NOT a platform-role set read (the since-deleted `requireAdmin()`,
 * which `request-proposal-as-admin.ts` used until BAL-558).
 *
 * The fan-out sets `recipientId` to the request's client contact — the client arm of the
 * `project.request_closed` rule is conditioned on it, so a Balo-initiated close is the ONLY
 * case that emails the client (a client closing their own request gets a toast, not an email).
 */
export async function closeRequestAsAdminAction(
  input: z.infer<typeof inputSchema>
): Promise<CloseRequestAsAdminActionResult> {
  let user;
  try {
    user = await requireOnboardedUser();
  } catch {
    return { success: false, error: NOT_SIGNED_IN };
  }

  if (!hasPlatformCapability(user, PLATFORM_CAPABILITIES.CLOSE_ANY_REQUEST)) {
    return { success: false, error: PERMISSION_DENIED, code: 'denied' };
  }
  // ⚠ BAL-560 fix round 3 (R3) — THE SESSION GATE ABOVE IS NOT A REVOCATION BOUNDARY.
  // `checkSessionDrift` only runs during a page RENDER; this action POSTs straight to its own
  // endpoint, so a per-user override revoked days ago is still sealed in the cookie. Re-read the
  // LIVE row before mutating — the same reason, and the same shape, as the eight actions
  // converted in fix round 1 and as the impersonation entry point
  // (`lib/auth/actions/impersonation.ts`). The cheap synchronous check above stays: it fails
  // closed on an unauthenticated caller before this query is spent.
  if (!(await actorHoldsPlatformCapability(user.id, PLATFORM_CAPABILITIES.CLOSE_ANY_REQUEST))) {
    return { success: false, error: PERMISSION_DENIED, code: 'denied' };
  }

  const parsed = inputSchema.safeParse(input);
  if (!parsed.success) {
    return { success: false, error: 'Invalid request.' };
  }
  const { requestId, reason, note } = parsed.data;

  try {
    // BAL-546 (D4) — this pre-flight read was PREVIOUSLY outside this try: a rejection (e.g. a
    // connection reset) threw an unhandled rejection instead of the generic failure below.
    const request = await projectRequestsRepository.findByIdWithRelations(requestId);
    if (request === undefined) {
      return { success: false, error: REQUEST_GONE, code: 'gone' };
    }

    const result = await projectRequestsRepository.close({
      requestId,
      actorUserId: user.id,
      actorKind: 'balo',
      reason,
      note,
    });

    // ⚠ NEVER `note` — the staff note stays in the DB only (D11).
    log.info('Project request closed', {
      requestId,
      actorUserId: user.id,
      actorKind: 'balo',
      reason,
      previousStatus: result.previousStatus,
      tracksDeclined: result.declinedTracks.length,
      proposalsWithdrawn: result.withdrawnProposalIds.length,
      meetingsCancelled: result.cancelledMeetings.length,
    });

    const clientRecipientId = await clientPartyRecipientsRepository.resolveRequestClientRecipientId(
      { companyId: request.companyId, createdByUserId: request.createdByUserId }
    );

    runCloseRequestFanout(result, {
      title: request.title,
      clientCompanyName: request.company.name,
      clientRecipientId,
      closedBy: 'balo',
      reason,
    });

    revalidatePath(`/projects/${requestId}`);
    revalidatePath('/projects');

    return {
      success: true,
      analytics: {
        reason,
        actorKind: 'balo',
        stageAtClose: result.previousStatus,
        openTracks: result.declinedTracks.length,
        openProposals: result.withdrawnProposalIds.length,
        tracksEnded: result.declinedTracks.length,
      },
    };
  } catch (error) {
    if (error instanceof InvalidStatusTransitionError) {
      return { success: false, error: NOT_CLOSABLE, code: 'not_closable' };
    }
    // See `close-request.ts` (F6) — BAL-546's per-request advisory lock makes the AB/BA cycle
    // this used to describe against `promoteToSubmit` unreachable; the mapping stays as a
    // cheap backstop over the residual left by writers outside the serialised set
    // (orchestrator D6). Neutral "lock contention" message, not a hardcoded SQLSTATE (fix round
    // R5) — the actual code is logged as its own `sqlstate` field instead.
    const deadlock = deadlockFailure(
      error,
      'Project request close aborted by lock contention — retryable',
      { requestId, actorUserId: user.id }
    );
    if (deadlock !== null) return deadlock;
    log.error('Failed to close project request as admin', {
      requestId,
      actorUserId: user.id,
      error: error instanceof Error ? error.message : String(error),
      stack: error instanceof Error ? error.stack : undefined,
    });
    return { success: false, error: GENERIC_FAILURE };
  }
}
