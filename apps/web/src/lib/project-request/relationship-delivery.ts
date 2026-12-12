import 'server-only';

import { ENGAGEMENT_CAPABILITIES } from '@balo/shared/authz';
import { hasExpertDeliveryCapability } from '@/lib/authz/engagement';

/**
 * Where the relationship's delivering agency is read from. `expert_profile` is the profile's
 * current agency (request-grain, before an engagement exists); `engagement` is the agency the
 * delivery engagement pinned, which a later change to the profile cannot move.
 */
export type RelationshipDeliveryAgency =
  | { readonly from: 'expert_profile' }
  | {
      readonly from: 'engagement';
      readonly engagementId: string;
      readonly deliveringAgencyId: string | null;
    };

const PROFILE_AGENCY: RelationshipDeliveryAgency = { from: 'expert_profile' };

/**
 * Is `actor` on the delivery side of this request↔expert relationship? True for the
 * relationship's own expert (with a live agency membership when the profile has an agency)
 * and for that agency's `owner`/`admin`; false for agency role `expert` who is not the
 * relationship's expert, and for everyone else.
 *
 * The request lens's agency arm (`resolve-request-lens-server.ts`, the read) and every
 * expert-side project Server Action (the act) both call this, so what a viewer may see and what
 * they may do agree by construction. It holds no rule of its own: the holder set lives in
 * `ENGAGEMENT_ROLE_CAPABILITIES` and is reached through `hasExpertDeliveryCapability`.
 *
 * A `true` authorizes the act, never the read: callers resolve tenancy and the relationship
 * through `resolveConversationAccess` / `resolveRequestLens` first.
 *
 * `agency` defaults to the profile's current agency. Once a delivery engagement exists, pass
 * `{ from: 'engagement', ... }` so the engagement's pinned agency decides, not the profile.
 */
export async function holdsRelationshipDelivery(
  actor: { id: string },
  relationship: { id: string; expertProfileId: string },
  agency: RelationshipDeliveryAgency = PROFILE_AGENCY
): Promise<boolean> {
  if (agency.from === 'engagement') {
    return hasExpertDeliveryCapability(
      actor,
      ENGAGEMENT_CAPABILITIES.MANAGE_ENGAGEMENT,
      {
        expertProfileId: relationship.expertProfileId,
        agency: { from: 'engagement', deliveringAgencyId: agency.deliveringAgencyId },
      },
      { contextType: 'engagement', contextId: agency.engagementId }
    );
  }
  return hasExpertDeliveryCapability(
    actor,
    ENGAGEMENT_CAPABILITIES.MANAGE_ENGAGEMENT,
    { expertProfileId: relationship.expertProfileId, agency: { from: 'expert_profile' } },
    { contextType: 'request_interaction', contextId: relationship.id }
  );
}
