import 'server-only';

import { cache } from 'react';
import { expertsRepository, partyMembershipsRepository } from '@balo/db';
import { log } from '@/lib/logging';

/**
 * BAL-699 — the viewer's agency, from ONE place. The agency the viewer's expert profile links,
 * else the agency they hold a live membership in. A member who does not consult has a membership
 * and no profile, so reading `expert_profiles.agency_id` alone would lose them.
 *
 * More than one live membership is out of scope but not prevented by the database: the OLDEST
 * membership wins, with a warning. Expert Settings, payouts, the Team list, the dashboard and the
 * nav all read the viewer's agency through here, so they cannot disagree about which agency that is.
 *
 * `cache()` is keyed on the two PRIMITIVES, never on the caller's user object, so two calls in one
 * render share a read whatever object they pass. Read errors propagate: a caller that falls back
 * on one decides what the fallback is.
 */
const resolveForIds = cache(
  async (userId: string, expertProfileId: string | null): Promise<string | null> => {
    if (expertProfileId !== null) {
      const profile = await expertsRepository.findProfileById(expertProfileId);
      if (profile?.agencyId) return profile.agencyId;
    }

    const agencyIds = await partyMembershipsRepository.listLiveAgencyIds(userId);
    const [oldest] = agencyIds;
    if (oldest === undefined) return null;
    if (agencyIds.length > 1) {
      log.warn('Viewer belongs to more than one agency; using the oldest', {
        userId,
        agencyCount: agencyIds.length,
      });
    }
    return oldest;
  }
);

export function resolveViewerAgencyId(user: {
  id: string;
  expertProfileId?: string;
}): Promise<string | null> {
  return resolveForIds(user.id, user.expertProfileId ?? null);
}
