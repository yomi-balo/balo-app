/**
 * backfill-company-country (BAL-712 / ADR-1066) — the core of the one-off script that copies a
 * company's billing-details country onto `companies.country_code` where the company has none.
 *
 * A candidate is a company with a NULL country and a billing-details row (the repository's inner
 * join). Each is filled with `fillCountryIfNull`, a conditional UPDATE, so a re-run is idempotent
 * and a country a client set in the meantime is never overwritten (that row reports `skipped`).
 * It publishes NO event and writes NO audit row: the client already gave this country on their
 * billing details, and an operator must be able to dry-run and re-run it freely.
 *
 * `fillCountryIfNull` refuses a malformed legacy billing code (`assertCompanyCountryCode`). That
 * is caught per row, logged, and reported as `failed` so one bad row never hides the rest; the
 * runner exits 1 when any row failed.
 *
 * Dry-run by default: a dry run lists the candidates and never writes.
 */
import { companiesRepository } from '@balo/db';
import { createLogger } from '@balo/shared/logging';
import { mapWithConcurrency } from '../../lib/map-with-concurrency.js';

const log = createLogger('backfill-company-country');

/** Companies filled at once; small enough not to starve the DB pool of other work. */
const BACKFILL_CONCURRENCY = 4;

export type BackfillRow =
  | { mode: 'dry_run'; companyId: string; countryCode: string }
  | { mode: 'applied'; companyId: string; countryCode: string }
  | { mode: 'skipped'; companyId: string; countryCode: string }
  | { mode: 'failed'; companyId: string; countryCode: string; error: string };

async function fillOne(
  candidate: { companyId: string; billingCountryCode: string },
  apply: boolean
): Promise<BackfillRow> {
  const { companyId, billingCountryCode: countryCode } = candidate;
  if (!apply) {
    return { mode: 'dry_run', companyId, countryCode };
  }
  try {
    const filled = await companiesRepository.fillCountryIfNull(companyId, countryCode);
    return { mode: filled ? 'applied' : 'skipped', companyId, countryCode };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    log.error(
      {
        companyId,
        countryCode,
        error: message,
        stack: error instanceof Error ? error.stack : undefined,
      },
      'Company country backfill failed for a company — continuing with the rest'
    );
    return { mode: 'failed', companyId, countryCode, error: message };
  }
}

export async function runCompanyCountryBackfill(options: {
  apply: boolean;
}): Promise<BackfillRow[]> {
  const candidates = await companiesRepository.listCountryBackfillCandidates();
  return mapWithConcurrency(candidates, BACKFILL_CONCURRENCY, (candidate) =>
    fillOne(candidate, options.apply)
  );
}
