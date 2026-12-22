import 'server-only';

import type { ProjectRequestWithRelations } from '@balo/db';
import type { SessionUser } from '@/lib/auth/session';
import { deliveringExpertStandingFor } from '@/lib/authz/engagement';
import { loadRequestDelivery, type RequestDelivery } from './request-delivery';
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
 *
 * ⚠ THE WON RELATIONSHIP IS NOT THE WON EXPERT (BAL-702). An expert handover moves a kicked-off
 * engagement to a teammate but keeps the won relationship `W` (`project_engagements.relationship_id`)
 * for its file lineage, so `W` still names the former expert. On a `kickoff_approved` request with
 * an engagement `E`:
 *
 *  - the engagement's current expert gets the expert lens ON `W` while they hold delivery
 *    standing, though no relationship names them, and `null` once their membership ended;
 *  - a viewer whose own lens is on `W` but who is not `E`'s expert (the former expert) loses it
 *    and falls to the agency arm;
 *  - the agency arm finds `W` by id and evaluates it against `E`'s expert and the pinned agency;
 *  - a losing candidate's relationship, any other relationship, behaves as before.
 *
 * Without a won relationship id the lookups fall back to matching the engagement's expert.
 */
export async function resolveRequestLens(
  user: SessionUser,
  request: ProjectRequestWithRelations,
  options?: { relationshipId?: string }
): Promise<RequestViewerContext | null> {
  const ctx = classifyRequestLens(user, request);
  const hintedId = options?.relationshipId;
  if (request.status === 'kickoff_approved' && (ctx === null || ctx.isInvitedExpert)) {
    return resolveKickedOffLens(user, request, ctx, hintedId);
  }
  if (ctx === null) {
    return resolveAgencyAdministratorLens(user, request, hintedId);
  }
  if (ctx.isInvitedExpert && hintedId !== undefined && hintedId !== ctx.relationshipId) {
    const administered = await resolveAgencyAdministratorLens(user, request, hintedId);
    if (administered !== null) {
      return administered;
    }
  }
  return ctx;
}

/** Does the delivery standing for this engagement still hold? Reaches `deliveringExpertStanding`. */
function standingOf(
  user: SessionUser,
  delivery: RequestDelivery
): ReturnType<typeof deliveringExpertStandingFor> {
  return deliveringExpertStandingFor(
    user,
    {
      expertProfileId: delivery.expertProfileId,
      agency: { from: 'engagement', deliveringAgencyId: delivery.deliveringAgencyId },
    },
    { engagementId: delivery.id, surface: 'request_lens' }
  );
}

/**
 * The lens on a `kickoff_approved` request, for a viewer the row alone does not admit (`ctx`
 * null) or an invited expert (BAL-687, BAL-702). Reads the engagement once a viewer could be
 * affected by it; a viewer with neither an expert profile nor a lens goes straight to the agency
 * arm, which reads it itself.
 */
async function resolveKickedOffLens(
  user: SessionUser,
  request: ProjectRequestWithRelations,
  ctx: RequestViewerContext | null,
  hintedId: string | undefined
): Promise<RequestViewerContext | null> {
  if (ctx === null && user.expertProfileId === undefined) {
    return resolveAgencyAdministratorLens(user, request, hintedId);
  }

  const delivery = await loadRequestDelivery(request.id);
  if (delivery === undefined) {
    return ctx;
  }

  const wonRelationshipId = delivery.wonRelationshipId;
  const won =
    wonRelationshipId === null
      ? undefined
      : request.relationships.find((r) => r.id === wonRelationshipId);
  const isDeliveringExpert = user.expertProfileId === delivery.expertProfileId;

  if (isDeliveringExpert && won !== undefined) {
    const standing = await standingOf(user, delivery);
    return standing === 'membership_ended' ? null : expertParticipantContext(user, won.id, true);
  }

  const ownLensIsStale = ctx !== null && won !== undefined && ctx.relationshipId === won.id;
  if (ctx === null || ownLensIsStale) {
    return resolveAgencyAdministratorLens(user, request, hintedId);
  }

  if (hintedId !== undefined && hintedId !== ctx.relationshipId) {
    const administered = await resolveAgencyAdministratorLens(user, request, hintedId);
    if (administered !== null) {
      return administered;
    }
  }
  const standing = await standingOf(user, delivery);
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
 * The agency arm once the request is kicked off: only the won relationship is evaluated, as the
 * engagement's CURRENT expert, and against the agency the engagement pinned, so a profile moved
 * to another agency since kickoff does not admit that agency's administrators. No engagement, or
 * no participating won relationship, admits nobody.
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
      (delivery.wonRelationshipId === null
        ? r.expertProfileId === delivery.expertProfileId
        : r.id === delivery.wonRelationshipId) &&
      (hintedId === undefined || r.id === hintedId)
  );
  if (won === undefined) {
    return null;
  }
  const holds = await holdsRelationshipDelivery(
    user,
    { id: won.id, expertProfileId: delivery.expertProfileId },
    {
      from: 'engagement',
      engagementId: delivery.id,
      deliveringAgencyId: delivery.deliveringAgencyId,
    }
  );
  return holds
    ? expertParticipantContext(user, won.id, user.expertProfileId === delivery.expertProfileId)
    : null;
}
