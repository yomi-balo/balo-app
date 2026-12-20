import 'server-only';

import { companiesRepository, companyBillingRepository } from '@balo/db';
import { normalizeCountryCode, taxIdStateFor } from '@balo/shared/tax';
import { log } from '@/lib/logging';
import { taxService } from './tax-service';
import type { CompanyTaxBasis } from './proposal-tax-preview';

/**
 * BAL-712 (ADR-1066) — which tax applies to a client company, for the proposal's tax preview.
 *
 * Country = the billing-details country when present, else the company's own country; neither
 * → `unknown` and the service is never called (a blank country must never read as foreign or
 * GST-free). `deliveredToAustralia` is `false` unless the caller passes staff's BAL-713 flag, so
 * the client-facing previews stay unchanged and only the staff panel honours it.
 *
 * Never throws: a preview must not fail a page, the PDF or an email. A repository or service
 * error is logged and degrades to `no_rule`, which shows no tax line.
 */
export async function resolveCompanyTaxBasis(
  companyId: string,
  options: { deliveredToAustralia?: boolean } = {}
): Promise<CompanyTaxBasis> {
  try {
    const [company, billing] = await Promise.all([
      companiesRepository.findById(companyId),
      companyBillingRepository.findByCompanyId(companyId),
    ]);

    const billingCountry = billing === undefined ? null : normalizeCountryCode(billing.countryCode);
    const companyCountry =
      company?.countryCode === null || company?.countryCode === undefined
        ? null
        : normalizeCountryCode(company.countryCode);
    const countryCode = billingCountry ?? companyCountry;
    if (countryCode === null) {
      return { state: 'unknown' };
    }

    const resolution = await taxService.resolveForClient({
      clientCountry: countryCode,
      taxIdState: taxIdStateFor(billing?.taxId),
      deliveredToAustralia: options.deliveredToAustralia ?? false,
    });

    if (resolution.outcome === 'no_rule') {
      return resolution.reason === 'unknown_country' ? { state: 'unknown' } : { state: 'no_rule' };
    }
    if (resolution.rateBps === 0) {
      return { state: 'none', countryCode, label: resolution.label, note: resolution.note };
    }
    return {
      state: 'applies',
      countryCode,
      label: resolution.label,
      rateBps: resolution.rateBps,
    };
  } catch (error) {
    log.error('Tax preview could not be resolved', {
      companyId,
      error: error instanceof Error ? error.message : String(error),
      stack: error instanceof Error ? error.stack : undefined,
    });
    return { state: 'no_rule' };
  }
}
