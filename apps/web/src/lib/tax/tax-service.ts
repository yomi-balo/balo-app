import 'server-only';

import { billingConfigRepository } from '@balo/db';
import { resolveClientTax } from '@balo/shared/tax';
import type { TaxIdState, TaxResolution } from '@balo/shared/tax';

/**
 * TaxService (BAL-711, ADR-1066): resolves which Balo company bills a client and which tax rule
 * applies. A fetch-and-call wrapper over `@balo/shared/tax` so apps/web and apps/api cannot fork
 * the logic. It does no logging and swallows nothing: consumers own their `no_rule` handling and
 * a repository error propagates.
 */
export const taxService = {
  resolveForClient: async (input: {
    clientCountry: string;
    taxIdState: TaxIdState;
    deliveredToAustralia: boolean;
  }): Promise<TaxResolution> => {
    const { entities, routing, rules } = await billingConfigRepository.loadConfig();
    return resolveClientTax({ routing, entities, rules, ...input });
  },
};
