import 'server-only';

import { partyMembershipsRepository, usersRepository } from '@balo/db';
import { CAPABILITIES } from '@balo/shared/authz';
import { personDisplayName } from '@balo/shared/parties';

/**
 * BAL-699 — the name of the person who runs an agency, for the copy that points a member at
 * them ("An owner or admin at {agency} can ..."). The first holder of `manage_org`, resolved to a
 * display name; null when the agency has no such holder or the holder has no name. The ONE read of
 * it: the join card, the member dashboard and the Payouts member note all point at the same person.
 */
export async function resolveAgencyOwnerName(agencyId: string): Promise<string | null> {
  const [ownerUserId] = await partyMembershipsRepository.listUserIdsWithCapability(
    'agency',
    agencyId,
    CAPABILITIES.MANAGE_ORG
  );
  if (ownerUserId === undefined) return null;
  const owner = await usersRepository.findById(ownerUserId);
  const name = personDisplayName(owner?.firstName ?? null, owner?.lastName ?? null, '');
  return name === '' ? null : name;
}
