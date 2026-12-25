import 'server-only';

import { companiesRepository, companyBillingRepository } from '@balo/db';
import {
  effectiveDeliveredToAustralia,
  normalizeCountryCode,
  taxIdStateFor,
} from '@balo/shared/tax';
import { log } from '@/lib/logging';
import { taxService } from './tax-service';
import type { CompanyTaxBasis } from './proposal-tax-preview';

/**
 * BAL-712 (ADR-1066) — which tax applies to a client company, for the proposal's tax preview.
 *
 * Country = the billing-details country when present, else the company's own country; neither
 * → `unknown` and the service is never called (a blank country must never read as foreign or
 * GST-free). The company's "team in Australia" flag (BAL-719) always applies. Only the staff panel
 * passes `deliveredToAustralia`, to add the request's own flag; client-facing previews do not.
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

    const { deliveredToAustralia } = effectiveDeliveredToAustralia({
      request: options.deliveredToAustralia ?? false,
      company: company?.deliveredToAustralia ?? false,
    });
    const resolution = await taxService.resolveForClient({
      clientCountry: countryCode,
      taxIdState: taxIdStateFor(billing?.taxId),
      deliveredToAustralia,
    });

    if (resolution.outcome === 'no_rule') {
      return resolution.reason === 'unknown_country' ? { state: 'unknown' } : { state: 'no_rule' };
    }
    if (resolution.rateBps === 0) {
      return { state: 'none', countryCode, label: resolution.label, note: resolution.note };
    }
    // Balo AU treats an overseas client as domestic only when the team is in Australia.
    const teamInAustralia =
      countryCode !== 'AU' &&
      resolution.billingEntityCode === 'AU' &&
      resolution.clientScope === 'domestic';
    return {
      state: 'applies',
      countryCode,
      label: resolution.label,
      rateBps: resolution.rateBps,
      ...(teamInAustralia ? { teamInAustralia } : {}),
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
