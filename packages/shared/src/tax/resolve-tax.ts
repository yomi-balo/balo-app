import { EU_COUNTRY_CODES, normalizeCountryCode, routeBillingEntity } from './regions';
import {
  BILLING_ENTITY_HOME,
  type BillingEntityCode,
  type BillingEntityStatus,
  type BillingRegion,
  type TaxClientScope,
  type TaxIdCondition,
  type TaxIdState,
} from './vocabulary';

export interface TaxRuleForResolution {
  id: string;
  billingEntityCode: BillingEntityCode;
  clientScope: TaxClientScope;
  taxIdCondition: TaxIdCondition;
  taxLabel: string;
  rateBps: number | null;
  invoiceNote: string | null;
  enabled: boolean;
}

/** Stripe Tax's `taxability_reason` vocabulary, restricted to the values this resolver emits. */
export type TaxabilityReason = 'standard_rated' | 'reverse_charge' | 'not_subject_to_tax';

export type NoRuleReason =
  | 'no_route'
  | 'unknown_country'
  | 'entity_inactive'
  | 'no_matching_rule'
  | 'rule_disabled'
  | 'rate_not_set';

export type TaxRuleResolution = {
  outcome: 'rule';
  billingEntityCode: BillingEntityCode;
  clientScope: TaxClientScope;
  ruleId: string;
  label: string;
  rateBps: number;
  note: string | null;
  taxabilityReason: TaxabilityReason;
};

export type TaxNoRuleResolution = {
  outcome: 'no_rule';
  billingEntityCode: BillingEntityCode | null;
  clientScope: TaxClientScope | null;
  reason: NoRuleReason;
};

export type TaxResolution = TaxRuleResolution | TaxNoRuleResolution;

/**
 * Where the client sits relative to the issuing company. A client in the company's home country
 * is `domestic`; so is any client for Balo AU when the work is delivered to Australia. An EU
 * client of an EU company is `eu_other`. Everyone else is `foreign`.
 */
export function clientScopeFor(input: {
  entityCode: BillingEntityCode;
  clientCountry: string;
  deliveredToAustralia: boolean;
}): TaxClientScope | null {
  const country = normalizeCountryCode(input.clientCountry);
  if (country === null) {
    return null;
  }
  const home = BILLING_ENTITY_HOME[input.entityCode];
  if (country === home.countryCode || (input.entityCode === 'AU' && input.deliveredToAustralia)) {
    return 'domestic';
  }
  if (home.taxArea === 'EU' && EU_COUNTRY_CODES.has(country)) {
    return 'eu_other';
  }
  return 'foreign';
}

function conditionMatches(condition: TaxIdCondition, taxIdState: TaxIdState): boolean {
  if (condition === 'any') {
    return true;
  }
  if (condition === 'valid') {
    return taxIdState === 'valid';
  }
  return taxIdState === 'invalid' || taxIdState === 'missing';
}

function taxabilityReasonFor(rateBps: number, condition: TaxIdCondition): TaxabilityReason {
  if (rateBps > 0) {
    return 'standard_rated';
  }
  if (condition === 'valid') {
    return 'reverse_charge';
  }
  return 'not_subject_to_tax';
}

/**
 * Picks the tax rule for one billing company and client. A specific tax-id condition beats `any`.
 * The chosen rule is used whether or not it is enabled: a disabled rule never falls back to
 * `any`, and a rule with no rate never defaults to zero.
 */
export function resolveTax(input: {
  entityCode: BillingEntityCode;
  clientCountry: string;
  taxIdState: TaxIdState;
  deliveredToAustralia: boolean;
  rules: readonly TaxRuleForResolution[];
}): TaxResolution {
  const clientScope = clientScopeFor({
    entityCode: input.entityCode,
    clientCountry: input.clientCountry,
    deliveredToAustralia: input.deliveredToAustralia,
  });
  if (clientScope === null) {
    return {
      outcome: 'no_rule',
      billingEntityCode: input.entityCode,
      clientScope: null,
      reason: 'unknown_country',
    };
  }
  const candidates = input.rules.filter(
    (rule) =>
      rule.billingEntityCode === input.entityCode &&
      rule.clientScope === clientScope &&
      conditionMatches(rule.taxIdCondition, input.taxIdState)
  );
  const rule =
    candidates.find((candidate) => candidate.taxIdCondition !== 'any') ??
    candidates.find((candidate) => candidate.taxIdCondition === 'any');

  if (rule === undefined) {
    return {
      outcome: 'no_rule',
      billingEntityCode: input.entityCode,
      clientScope,
      reason: 'no_matching_rule',
    };
  }
  if (!rule.enabled) {
    return {
      outcome: 'no_rule',
      billingEntityCode: input.entityCode,
      clientScope,
      reason: 'rule_disabled',
    };
  }
  if (rule.rateBps === null) {
    return {
      outcome: 'no_rule',
      billingEntityCode: input.entityCode,
      clientScope,
      reason: 'rate_not_set',
    };
  }
  return {
    outcome: 'rule',
    billingEntityCode: input.entityCode,
    clientScope,
    ruleId: rule.id,
    label: rule.taxLabel,
    rateBps: rule.rateBps,
    note: rule.invoiceNote,
    taxabilityReason: taxabilityReasonFor(rule.rateBps, rule.taxIdCondition),
  };
}

/** Routes the client to a billing company, then resolves the tax rule for that company. */
export function resolveClientTax(input: {
  routing: readonly { region: BillingRegion; billingEntityCode: BillingEntityCode }[];
  entities: readonly { code: BillingEntityCode; status: BillingEntityStatus }[];
  rules: readonly TaxRuleForResolution[];
  clientCountry: string;
  taxIdState: TaxIdState;
  deliveredToAustralia: boolean;
}): TaxResolution {
  if (normalizeCountryCode(input.clientCountry) === null) {
    return {
      outcome: 'no_rule',
      billingEntityCode: null,
      clientScope: null,
      reason: 'unknown_country',
    };
  }
  const entityCode = routeBillingEntity(input.clientCountry, input.routing);
  if (entityCode === null) {
    return { outcome: 'no_rule', billingEntityCode: null, clientScope: null, reason: 'no_route' };
  }
  const entity = input.entities.find((candidate) => candidate.code === entityCode);
  if (entity?.status !== 'active') {
    return {
      outcome: 'no_rule',
      billingEntityCode: entityCode,
      clientScope: null,
      reason: 'entity_inactive',
    };
  }
  return resolveTax({
    entityCode,
    clientCountry: input.clientCountry,
    taxIdState: input.taxIdState,
    deliveredToAustralia: input.deliveredToAustralia,
    rules: input.rules,
  });
}
