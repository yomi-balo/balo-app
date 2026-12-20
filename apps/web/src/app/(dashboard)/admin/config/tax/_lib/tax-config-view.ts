import {
  BILLING_CONFIG_AUDIT_ACTIONS,
  billingConfigAuditMetadataSchema,
  formatRatePercent,
  type ActivationBlocker,
  type BillingEntityCode,
  type BillingRegion,
} from '@balo/shared/tax';
import type { BillingEntityDto, TaxRuleDto } from './tax-config-types';

/** The two Balo companies by code, for copy that has no entity row to hand. */
export const ENTITY_NAME: Record<BillingEntityCode, string> = {
  AU: 'Balo AU',
  IE: 'Balo IE',
};

/** Who each region's clients are, and whether staff may re-route it. */
export const REGION_COPY: Record<BillingRegion, { label: string; sub: string; locked: boolean }> = {
  AU: { label: 'Australia', sub: 'Always billed by Balo AU', locked: true },
  EU: { label: 'European Union', sub: 'All 27 EU countries, including Ireland', locked: false },
  EUROPE_OTHER: {
    label: 'Rest of Europe',
    sub: 'The UK, Switzerland, Norway and other countries outside the EU',
    locked: false,
  },
  ROW: {
    label: 'Rest of the world',
    sub: 'Everywhere else, including the US and New Zealand',
    locked: false,
  },
};

/** The six seeded rules' audiences, keyed `${entityCode}:${clientScope}:${taxIdCondition}`. */
const RULE_AUDIENCE: Record<string, string> = {
  'AU:domestic:any': 'Clients in Australia',
  'AU:foreign:any': 'Clients outside Australia',
  'IE:domestic:any': 'Clients in Ireland',
  'IE:eu_other:valid': 'Other EU, with a valid VAT number',
  'IE:eu_other:invalid_or_missing': 'Other EU, no valid VAT number',
  'IE:foreign:any': 'Clients outside the EU',
};

/** Who a rule applies to, in staff words. Falls back to the raw scope and condition. */
export function ruleAudience(rule: {
  billingEntityCode: BillingEntityCode;
  clientScope: string;
  taxIdCondition: string;
}): string {
  const key = `${rule.billingEntityCode}:${rule.clientScope}:${rule.taxIdCondition}`;
  return RULE_AUDIENCE[key] ?? `${rule.clientScope} · ${rule.taxIdCondition}`;
}

interface EntityFormCopy {
  taxNumberLabel: string;
  taxNumberPlaceholder: string;
  taxNumberRequired: string;
  rateChecklist: string;
  detailsPlaceholder: string;
  activatePlaceholder: string;
}

/** Per-company wording for the details form and the "needed before switching on" checklist. */
export const ENTITY_FORM_COPY: Record<BillingEntityCode, EntityFormCopy> = {
  AU: {
    taxNumberLabel: 'ABN',
    taxNumberPlaceholder: '12 345 678 901',
    taxNumberRequired: 'Add the ABN.',
    rateChecklist: 'GST rate set in the tax rules below',
    detailsPlaceholder: 'For example: ABN confirmed against the ABN Lookup register.',
    activatePlaceholder: 'For example: Registration confirmed by the accountant.',
  },
  IE: {
    taxNumberLabel: 'VAT number',
    taxNumberPlaceholder: 'IE 1234567AB',
    taxNumberRequired: 'Add the VAT number Revenue issued.',
    rateChecklist: 'Irish VAT rate set in the tax rules below',
    detailsPlaceholder: 'For example: Irish company registered, VAT number issued 12 Jan.',
    activatePlaceholder: 'For example: VAT registration confirmed by Revenue.',
  },
};

/** Field length caps. Shared by the Server Action schemas and the inputs' `maxLength`. */
export const TAX_LABEL_MAX = 40;
export const RATE_INPUT_MAX = 10;
export const INVOICE_NOTE_MAX = 200;
export const LEGAL_NAME_MAX = 200;
export const TAX_NUMBER_MAX = 50;
export const ADDRESS_MAX = 500;

export const RATE_ERROR = 'Enter a rate from 0 to 100, with up to two decimals.';
export const LABEL_REQUIRED_ERROR = 'Name the tax, for example GST or VAT.';

export const LEGAL_NAME_REQUIRED = "Add the company's legal name.";
export const TAX_NUMBER_REQUIRED = 'Add the tax number.';
export const ADDRESS_REQUIRED = 'Add the registered address.';

/** What a rule charges: "GST 10%", "No tax", or "VAT — rate not set". */
export function chargeText(rule: { taxLabel: string; rateBps: number | null }): string {
  if (rule.rateBps === null) return `${rule.taxLabel} — rate not set`;
  if (rule.rateBps === 0) return 'No tax';
  return `${rule.taxLabel} ${formatRatePercent(rule.rateBps)}`;
}

/** The status line after a rule edit or switch: who it applies to, and what it now charges. */
export function ruleSavedMessage(rule: TaxRuleDto): string {
  const charge = rule.enabled ? chargeText(rule) : 'rule off';
  return `Saved. ${ruleAudience(rule)} billed by ${ENTITY_NAME[rule.billingEntityCode]}: ${charge}.`;
}

const NOT_SET_UP = 'Not set up yet. Add its details to switch it on.';

/** The grey line under a company's name: legal name, tax number and invoice currency. */
export function entityMetaLine(entity: BillingEntityDto): string {
  if (entity.legalName === null) return NOT_SET_UP;
  const parts = [entity.legalName];
  if (entity.taxNumber !== null) {
    parts.push(`${ENTITY_FORM_COPY[entity.code].taxNumberLabel} ${entity.taxNumber}`);
  }
  parts.push(`Invoices in ${entity.invoiceCurrency}`);
  return parts.join(' · ');
}

export type EntityBadgeKind = 'active' | 'ready' | 'off';

export function entityBadge(entity: BillingEntityDto): EntityBadgeKind {
  if (entity.status === 'active') return 'active';
  return entity.activationBlockers.length === 0 ? 'ready' : 'off';
}

export interface ChecklistItem {
  label: string;
  done: boolean;
}

/** The "needed before switching on" list, driven by the shared activation blockers. */
export function activationChecklist(entity: BillingEntityDto): ChecklistItem[] {
  const copy = ENTITY_FORM_COPY[entity.code];
  const open = new Set<ActivationBlocker>(entity.activationBlockers);
  return [
    { label: 'Legal name', done: !open.has('legal_name') },
    { label: copy.taxNumberLabel, done: !open.has('tax_number') },
    { label: 'Address', done: !open.has('address') },
    { label: copy.rateChecklist, done: !open.has('rule_rate_not_set') },
  ];
}

// ── Recent changes ─────────────────────────────────────────────────────────────────────

const GENERIC_CHANGE = 'Changed tax and billing settings';

interface ChangeRowLike {
  action: string;
  metadata: unknown;
}

/** "Edited Balo AU · Clients in Australia" and friends. Malformed metadata gets generic wording. */
export function changeWhat(
  row: ChangeRowLike,
  entities: readonly Pick<BillingEntityDto, 'code' | 'displayName'>[]
): string {
  const parsed = billingConfigAuditMetadataSchema.safeParse(row.metadata);
  if (!parsed.success) return GENERIC_CHANGE;
  const meta = parsed.data;
  const code = meta.billingEntityCode;
  const name = entities.find((entity) => entity.code === code)?.displayName ?? ENTITY_NAME[code];
  const audience =
    meta.clientScope === undefined || meta.taxIdCondition === undefined
      ? null
      : ruleAudience({
          billingEntityCode: code,
          clientScope: meta.clientScope,
          taxIdCondition: meta.taxIdCondition,
        });
  const ruleLabel = audience === null ? name : `${name} · ${audience}`;

  switch (row.action) {
    case BILLING_CONFIG_AUDIT_ACTIONS.RULE_UPDATED:
      return `Edited ${ruleLabel}`;
    case BILLING_CONFIG_AUDIT_ACTIONS.RULE_ENABLED_CHANGED:
      return `${meta.after.enabled === false ? 'Switched off' : 'Switched on'} ${ruleLabel}`;
    case BILLING_CONFIG_AUDIT_ACTIONS.ROUTING_CHANGED:
      return meta.region === undefined
        ? GENERIC_CHANGE
        : `${REGION_COPY[meta.region].label} now billed by ${name}`;
    case BILLING_CONFIG_AUDIT_ACTIONS.ENTITY_UPDATED:
      return `Updated ${name} details`;
    case BILLING_CONFIG_AUDIT_ACTIONS.ENTITY_ACTIVATED:
      return `Switched on ${name}`;
    default:
      return GENERIC_CHANGE;
  }
}

/** "First Last", or "Balo" when the change has no actor (the seed). */
export function actorName(first: string | null, last: string | null): string {
  const name = [first, last]
    .map((part) => part?.trim() ?? '')
    .filter((part) => part !== '')
    .join(' ');
  return name === '' ? 'Balo' : name;
}

/** `d MMM yyyy` in en-AU, pinned to Sydney so the server and browser render the same day. */
export function formatChangeDate(iso: string): string {
  return new Date(iso).toLocaleDateString('en-AU', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'Australia/Sydney',
  });
}
