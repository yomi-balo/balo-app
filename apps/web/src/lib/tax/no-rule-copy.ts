import type { BillingEntityCode, NoRuleReason, TaxClientScope } from '@balo/shared/tax';

/** Why a lock found no rule: the resolver's reasons, plus a gate confirmed with no billing row. */
export type NoRuleCopyReason = NoRuleReason | 'no_billing_details';

export interface NoRuleCopyContext {
  entityCode: BillingEntityCode | null;
  clientScope: TaxClientScope | null;
  countryCode: string | null;
}

const ENTITY_NAME: Record<BillingEntityCode, string> = {
  AU: 'Balo AU',
  IE: 'Balo IE',
};

const AUDIENCE: Record<BillingEntityCode, Record<TaxClientScope, string>> = {
  AU: {
    domestic: 'clients in Australia',
    eu_other: 'other EU clients',
    foreign: 'clients outside Australia',
  },
  IE: {
    domestic: 'clients in Ireland',
    eu_other: 'other EU clients',
    foreign: 'clients outside the EU',
  },
};

function entityName(ctx: NoRuleCopyContext): string {
  return ctx.entityCode === null ? 'The billing company' : ENTITY_NAME[ctx.entityCode];
}

function audience(ctx: NoRuleCopyContext): string {
  if (ctx.entityCode === null || ctx.clientScope === null) {
    return 'this kind of client';
  }
  return AUDIENCE[ctx.entityCode][ctx.clientScope];
}

const COPY: Record<NoRuleCopyReason, (ctx: NoRuleCopyContext) => string> = {
  rule_disabled: (ctx) => `${entityName(ctx)}'s rule for ${audience(ctx)} is switched off`,
  rate_not_set: (ctx) => `${entityName(ctx)}'s rule for ${audience(ctx)} has no rate yet`,
  no_matching_rule: (ctx) => `No ${entityName(ctx)} rule covers this client`,
  entity_inactive: (ctx) => `${entityName(ctx)} is switched off`,
  no_route: (ctx) => `No billing company covers ${ctx.countryCode ?? 'this country'}`,
  unknown_country: () => "The billing country isn't recognised",
  no_billing_details: () => 'No billing details are on file',
};

const BILLING_DETAIL_REASONS: ReadonlySet<NoRuleCopyReason> = new Set([
  'no_billing_details',
  'unknown_country',
]);

/**
 * Whether staff can close the gap by editing tax rules. A missing or unrecognised billing country
 * is the client's to fix instead, so the rules page and a retry would change nothing.
 */
export function isRuleGap(reason: NoRuleCopyReason): boolean {
  return !BILLING_DETAIL_REASONS.has(reason);
}

/**
 * BAL-713 — the staff sentence for why no tax rule applied, e.g. "Balo AU's rule for clients in
 * Australia is switched off". It carries no trailing punctuation: the panel appends its own
 * clause ("…, so the tax can't lock and the invoice isn't created").
 */
export function describeNoRule(reason: NoRuleCopyReason, ctx: NoRuleCopyContext): string {
  return COPY[reason](ctx);
}
