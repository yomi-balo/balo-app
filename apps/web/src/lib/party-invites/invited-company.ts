import 'server-only';

import { partyInvitesRepository } from '@balo/db';
import { toInvitedCompanyView } from './accept-view';
import { evaluateInvite } from './evaluate-invite';
import type { InvitedCompanyView } from './types';

/**
 * The waiting company invite for the signed-in user's address, shaped for the onboarding company
 * step, or null when there is none to act on. Waiting invites are found by the user's stored
 * address, newest first, and each is run through the same evaluation the accept screen uses; the
 * newest that is `ready` wins, so a newer invite that is closed (a closed party, an unverified
 * address) never hides an older one that can still be accepted.
 */
export async function resolveInvitedCompanyForSession(
  userId: string,
  email: string
): Promise<InvitedCompanyView | null> {
  const waiting = await partyInvitesRepository.listWaitingCompanyInvitesForEmail(
    email.toLowerCase()
  );

  // The evaluations are independent reads over a handful of invites, so they run together and
  // the newest-first order of `waiting` decides which ready one is chosen.
  const evaluations = await Promise.all(waiting.map((invite) => evaluateInvite(userId, invite.id)));
  const ready = evaluations.find((evaluation) => evaluation.state === 'ready');
  return ready === undefined ? null : toInvitedCompanyView(ready);
}
