import 'server-only';

import { cache } from 'react';
import { agenciesRepository } from '@balo/db';

/**
 * BAL-699 — the agency's expert standing (live members, consulting, approved, in review), read
 * once per request. The workspace derivation, the dashboard, the Team and Payouts tabs and the
 * payout gates all read the same agency in one render, so they share this read instead of each
 * counting the members again. `cache()` is keyed on the agency id string. A failed read is shared
 * too: every caller sees the same rejection and decides its own fallback.
 */
export const getAgencyExpertStanding = cache(
  (agencyId: string): ReturnType<typeof agenciesRepository.getExpertStanding> =>
    agenciesRepository.getExpertStanding(agencyId)
);
