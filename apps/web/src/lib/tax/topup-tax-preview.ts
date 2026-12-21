import 'server-only';

import { companiesRepository, companyBillingRepository } from '@balo/db';
import { taxIdStateFor, topupTaxCountry, topupTaxPreviewFor } from '@balo/shared/tax';
import type { TopupTaxPreview } from '@balo/shared/tax';
import { log } from '@/lib/logging';
import { taxService } from './tax-service';

/**
 * BAL-714 — the tax a company's next top-up will carry, for the rail and the booking funding
 * block. The web twin of the api's `resolveTopupTax`: the same country rule (billing country,
 * else the company's, else `'AU'`), the same tax-id state and `deliveredToAustralia: false`, so
 * the figure shown is the figure the api pins.
 *
 * Never throws: a failed read is logged and answers `unavailable`, which disables Pay rather
 * than quoting a total that may be wrong. The api re-resolves and refuses a mismatch
 * (`tax_changed`), so this is advisory.
 */
export async function resolveTopupTaxPreview(companyId: string): Promise<TopupTaxPreview> {
  try {
    const [company, billing] = await Promise.all([
      companiesRepository.findById(companyId),
      companyBillingRepository.findByCompanyId(companyId),
    ]);
    const resolution = await taxService.resolveForClient({
      clientCountry: topupTaxCountry(billing?.countryCode, company?.countryCode),
      taxIdState: taxIdStateFor(billing?.taxId),
      deliveredToAustralia: false,
    });
    return topupTaxPreviewFor(resolution);
  } catch (error) {
    log.error('Top-up tax preview could not be resolved', {
      companyId,
      error: error instanceof Error ? error.message : String(error),
      stack: error instanceof Error ? error.stack : undefined,
    });
    return { state: 'unavailable' };
  }
}
