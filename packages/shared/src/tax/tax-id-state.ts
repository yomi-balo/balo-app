import type { TaxIdState } from './vocabulary';

/**
 * The tax-id state the resolver is given for a client's raw tax id (ADR-1066). Balo does not
 * validate tax ids yet, so any non-blank value counts as `valid` and a blank or absent one as
 * `missing`. The proposal preview (BAL-712) and the kickoff tax lock (BAL-713) both read it from
 * here, so the two can never disagree about the same client.
 */
export function taxIdStateFor(taxId: string | null | undefined): TaxIdState {
  return taxId?.trim() ? 'valid' : 'missing';
}
