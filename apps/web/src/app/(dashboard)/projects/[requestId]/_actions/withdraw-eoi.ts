'use server';

import 'server-only';

import { z } from 'zod';
import { revalidatePath } from 'next/cache';
import {
  projectRequestsRepository,
  expressionsOfInterestRepository,
  type ProjectRequestWithRelations,
} from '@balo/db';
import { requireOnboardedUser } from '@/lib/auth/session';
import { resolveRequestLens } from '@/lib/project-request/resolve-request-lens-server';
import { holdsRelationshipDelivery } from '@/lib/project-request/relationship-delivery';
import { log } from '@/lib/logging';

const inputSchema = z.object({ requestId: z.uuid(), relationshipId: z.uuid().optional() });

export type WithdrawEoiResult =
  | { success: true; relationshipId: string; expertProfileId: string }
  | { success: false; error: string };

type Relationship = ProjectRequestWithRelations['relationships'][number];

const NOT_INVITED = 'You are not an invited expert on this request.';

/**
 * Expert EOI withdrawal (BAL-270 / A3).
 *
 * IDOR-safe by construction: the optional `relationshipId` is a client CLAIM, not a trusted
 * value. It is only a hint to `resolveRequestLens`, whose agency arm validates it against the
 * request's relationships and the viewer's delivery standing; the relationship acted on is the
 * one the lens returns. The viewer must then hold delivery on that relationship
 * (`holdsRelationshipDelivery`): its own expert, or an owner/admin of that expert's agency
 * withdrawing on a teammate's behalf. Without a hint, an agency administrator resolves the
 * earliest-invited relationship they hold delivery of.
 *
 * Soft-deletes the live EOI ONLY (plan §4): NO relationship/request status revert
 * (the expert keeps participant access and may resubmit) and NO client
 * notification (withdraw is a quiet, reversible act). Idempotent — a stale/double
 * withdraw with no live EOI returns a friendly error rather than crashing.
 */
export async function withdrawEoiAction(
  input: z.infer<typeof inputSchema>
): Promise<WithdrawEoiResult> {
  let user;
  try {
    user = await requireOnboardedUser();
  } catch {
    return { success: false, error: 'You are not signed in.' };
  }

  const parsed = inputSchema.safeParse(input);
  if (!parsed.success) {
    return { success: false, error: 'Invalid request.' };
  }
  const { requestId, relationshipId: claimedRelationshipId } = parsed.data;

  try {
    const request = await projectRequestsRepository.findByIdWithRelations(requestId);
    if (request === undefined) {
      return { success: false, error: 'This request no longer exists.' };
    }

    const ctx = await resolveRequestLens(
      user,
      request,
      claimedRelationshipId === undefined ? undefined : { relationshipId: claimedRelationshipId }
    );
    const relationshipId = ctx?.relationshipId ?? null;
    if (relationshipId === null) {
      return { success: false, error: NOT_INVITED };
    }
    if (claimedRelationshipId !== undefined && claimedRelationshipId !== relationshipId) {
      return { success: false, error: NOT_INVITED };
    }

    const rel: Relationship | undefined = request.relationships.find(
      (r) => r.id === relationshipId
    );
    if (rel === undefined || !(await holdsRelationshipDelivery(user, rel))) {
      return { success: false, error: NOT_INVITED };
    }

    const removed = await expressionsOfInterestRepository.withdraw({ relationshipId });
    if (removed === undefined) {
      return { success: false, error: 'You have no active EOI to withdraw.' };
    }

    log.info('EOI withdrawn', {
      requestId,
      relationshipId,
      userId: user.id,
      actingForTeammate: user.expertProfileId !== rel.expertProfileId,
    });

    revalidatePath(`/projects/${requestId}`);

    return { success: true, relationshipId, expertProfileId: rel.expertProfileId };
  } catch (error) {
    log.error('Failed to withdraw EOI', {
      requestId,
      error: error instanceof Error ? error.message : String(error),
      stack: error instanceof Error ? error.stack : undefined,
    });
    return { success: false, error: 'Could not withdraw your interest. Please try again.' };
  }
}
