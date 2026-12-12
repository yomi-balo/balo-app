import 'server-only';

import type { ProjectRequestWithRelations } from '@balo/db';
import type { SessionUser } from '@/lib/auth/session';
import { deliveringExpertStandingFor } from '@/lib/authz/engagement';
import { loadRequestDelivery } from './request-delivery';
import { holdsRelationshipDelivery } from './relationship-delivery';
import {
  classifyRequestLens,
  expertParticipantContext,
  isParticipatingRelationship,
  type RequestViewerContext,
} from './resolve-request-lens';

/**
 * Resolve the viewer's lens for this request, for SERVER code (BAL-687).
 *
 * `classifyRequestLens` decides from the row alone. Once the request has a delivery
 * engagement (`kickoff_approved`) the won expert's rights are the engagement's, and an expert
 * whose membership of the engagement's pinned delivering agency has ended no longer holds
 * them: this returns `null` (the same 404 as a stranger) rather than the expert lens, which
 * would otherwise keep the won thread, the client's contact and the `project_call` meetings
 * open to them. The rule is `deliveringExpertStanding`, reached through
 * `deliveringExpertStandingFor`; nothing here re-derives it.
 *
 * Before an engagement exists the request is request-grain and the lens is unchanged. The
 * engagement is read only for an invited expert on a `kickoff_approved` request; every other
 * viewer costs no read.
 *
 * A viewer the row alone does not admit gets one more chance: the agency arm
 * (`resolveAgencyAdministratorLens`) admits an agency `owner`/`admin` covering for an invited
 * teammate, through the same predicate the expert-side actions act on. A caller that names the
 * relationship it is about to act on passes `options.relationshipId`: the arm then evaluates
 * that relationship alone, so a viewer who administers more than one agency's relationship
 * resolves the one they are addressing, not the earliest. An invited expert addressing a
 * teammate's relationship gets the same chance; if they do not hold it they keep their own
 * lens. A client or admin lens never runs the arm. Once the request is kicked off the arm
 * reads the engagement's pinned delivering agency, not the profile's current one.
 */
export async function resolveRequestLens(
  user: SessionUser,
  request: ProjectRequestWithRelations,
  options?: { relationshipId?: string }
): Promise<RequestViewerContext | null> {
  const ctx = classifyRequestLens(user, request);
  const hintedId = options?.relationshipId;
  if (ctx === null) {
    return resolveAgencyAdministratorLens(user, request, hintedId);
  }
  if (ctx.isInvitedExpert && hintedId !== undefined && hintedId !== ctx.relationshipId) {
    const administered = await resolveAgencyAdministratorLens(user, request, hintedId);
    if (administered !== null) {
      return administered;
    }
  }
  return applyDeliveringExpertStanding(user, request, ctx);
}

/**
 * The BAL-687 step: an invited expert on a kicked-off request keeps their lens only while they
 * hold the engagement's delivery standing.
 */
async function applyDeliveringExpertStanding(
  user: SessionUser,
  request: ProjectRequestWithRelations,
  ctx: RequestViewerContext
): Promise<RequestViewerContext | null> {
  if (!ctx.isInvitedExpert || request.status !== 'kickoff_approved') {
    return ctx;
  }

  const delivery = await loadRequestDelivery(request.id);
  if (delivery === undefined) {
    return ctx;
  }

  const standing = await deliveringExpertStandingFor(
    user,
    {
      expertProfileId: delivery.expertProfileId,
      agency: { from: 'engagement', deliveringAgencyId: delivery.deliveringAgencyId },
    },
    { engagementId: delivery.id, surface: 'request_lens' }
  );
  return standing === 'membership_ended' ? null : ctx;
}

/**
 * The viewer holds no lens on the row, or is an invited expert addressing a teammate's
 * relationship, and may administer that expert's agency. With `hintedId` only that relationship
 * is evaluated, and only while it is on the request and participating. Without one, the
 * earliest-invited participating relationship the viewer holds delivery of wins, so the page,
 * the thread and every action agree on one relationship. The context is `isInvitedExpert:
 * false`: the viewer is covering for the expert, not the invited expert.
 */
async function resolveAgencyAdministratorLens(
  user: SessionUser,
  request: ProjectRequestWithRelations,
  hintedId: string | undefined
): Promise<RequestViewerContext | null> {
  const participating = request.relationships.filter(isParticipatingRelationship);
  if (participating.length === 0) {
    return null;
  }

  if (request.status === 'kickoff_approved') {
    return resolveKickedOffAgencyLens(user, participating, request.id, hintedId);
  }

  if (hintedId !== undefined) {
    const hinted = participating.find((r) => r.id === hintedId);
    if (hinted === undefined || !(await holdsRelationshipDelivery(user, hinted))) {
      return null;
    }
    return expertParticipantContext(user, hinted.id, false);
  }

  const candidates = participating.sort(
    (a, b) => a.invitedAt.getTime() - b.invitedAt.getTime() || a.id.localeCompare(b.id)
  );
  const holds = await Promise.all(candidates.map((r) => holdsRelationshipDelivery(user, r)));
  const winner = candidates[holds.indexOf(true)];
  return winner === undefined ? null : expertParticipantContext(user, winner.id, false);
}

/**
 * The agency arm once the request is kicked off: only the won expert's relationship is
 * evaluated, and against the agency the engagement pinned, so a profile moved to another agency
 * since kickoff does not admit that agency's administrators. No engagement, or no participating
 * relationship for its expert, admits nobody.
 */
async function resolveKickedOffAgencyLens(
  user: SessionUser,
  participating: ProjectRequestWithRelations['relationships'],
  requestId: string,
  hintedId: string | undefined
): Promise<RequestViewerContext | null> {
  const delivery = await loadRequestDelivery(requestId);
  if (delivery === undefined) {
    return null;
  }
  const won = participating.find(
    (r) =>
      r.expertProfileId === delivery.expertProfileId &&
      (hintedId === undefined || r.id === hintedId)
  );
  if (won === undefined) {
    return null;
  }
  const holds = await holdsRelationshipDelivery(user, won, {
    from: 'engagement',
    engagementId: delivery.id,
    deliveringAgencyId: delivery.deliveringAgencyId,
  });
  return holds ? expertParticipantContext(user, won.id, false) : null;
}
