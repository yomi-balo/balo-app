import 'server-only';

import type { ProjectRequestWithRelations } from '@balo/db';
import type { SessionUser } from '@/lib/auth/session';
import { deliveringExpertStandingFor } from '@/lib/authz/engagement';
import { loadRequestDelivery } from './request-delivery';
import { classifyRequestLens, type RequestViewerContext } from './resolve-request-lens';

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
 */
export async function resolveRequestLens(
  user: SessionUser,
  request: ProjectRequestWithRelations
): Promise<RequestViewerContext | null> {
  const ctx = classifyRequestLens(user, request);
  if (ctx === null || !ctx.isInvitedExpert || request.status !== 'kickoff_approved') {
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
