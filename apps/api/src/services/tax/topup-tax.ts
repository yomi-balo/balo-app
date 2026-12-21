import {
  billingConfigRepository,
  companiesRepository,
  companyBillingRepository,
  topupTaxPinsRepository,
} from '@balo/db';
import { createLogger } from '@balo/shared/logging';
import {
  computeTopupTax,
  resolveClientTax,
  taxIdStateFor,
  topupTaxCountry,
  type NoRuleReason,
  type TopupTaxPin,
} from '@balo/shared/tax';
import { raiseAdminAlert } from '../admin-alerts/raise.js';
import { formatAudMinor } from '../../notifications/channels/templates/credit-format.js';

const log = createLogger('topup-tax');

/** The executor the pin repository accepts: the pool or an open transaction. */
type PinExecutor = Parameters<typeof topupTaxPinsRepository.findByKey>[1];

/** The three charges that put cash on a wallet. */
export type TopupChargeKind = 'manual_purchase' | 'auto_topup' | 'overdraft_settlement';

/**
 * BAL-714 — resolve the tax on one top-up credit. Reads the company, its billing details and the
 * billing config once each, then asks BAL-711's resolver. A top-up is never delivered to
 * Australia (`deliveredToAustralia: false`), and a company with no country is taxed as `'AU'`.
 *
 * Unlike the web preview this THROWS: a charge must never go ahead on a degraded answer.
 */
export async function resolveTopupTax(input: {
  companyId: string;
  creditMinor: number;
}): Promise<TopupTaxPin> {
  const [company, billing, config] = await Promise.all([
    companiesRepository.findById(input.companyId),
    companyBillingRepository.findByCompanyId(input.companyId),
    billingConfigRepository.loadConfig(),
  ]);
  if (company === undefined) {
    throw new Error(`Company ${input.companyId} not found while resolving top-up tax`);
  }
  const resolution = resolveClientTax({
    routing: config.routing,
    entities: config.entities,
    rules: config.rules,
    clientCountry: topupTaxCountry(billing?.countryCode, company.countryCode),
    taxIdState: taxIdStateFor(billing?.taxId),
    deliveredToAustralia: false,
  });
  return computeTopupTax({
    creditMinor: input.creditMinor,
    resolution,
    entities: config.entities,
  });
}

export type PinTopupTaxResult = { pin: TopupTaxPin; created: boolean } | { refused: NoRuleReason };

/**
 * BAL-714 — the tax pin for one charge, keyed on the charge's Stripe idempotency key. A replay
 * reads the pin written first and never re-resolves, so Stripe sees identical params on every
 * retry. With `persistNoRule: false` a `no_rule` outcome is REFUSED and nothing is written
 * (a manual purchase is blocked, not charged without tax).
 */
export async function pinTopupTax(
  input: {
    idempotencyKey: string;
    walletId: string;
    companyId: string;
    creditMinor: number;
    persistNoRule: boolean;
  },
  exec?: PinExecutor
): Promise<PinTopupTaxResult> {
  const existing = await topupTaxPinsRepository.findByKey(input.idempotencyKey, exec);
  if (existing !== undefined) {
    if (existing.walletId !== input.walletId) {
      throw new Error(`Tax pin '${input.idempotencyKey}' belongs to another wallet`);
    }
    return { pin: existing.pin, created: false };
  }

  const resolved = await resolveTopupTax({
    companyId: input.companyId,
    creditMinor: input.creditMinor,
  });
  if (resolved.kind === 'no_rule' && !input.persistNoRule) {
    return { refused: resolved.reason };
  }

  const result = await topupTaxPinsRepository.pinOnce(
    { idempotencyKey: input.idempotencyKey, walletId: input.walletId, pin: resolved },
    exec
  );
  if (result.created) {
    log.info(
      {
        op: 'pinTopupTax',
        walletId: input.walletId,
        kind: result.pin.kind,
        creditMinor: result.pin.creditMinor,
        taxMinor: result.pin.taxMinor,
      },
      'Pinned top-up tax'
    );
  }
  return result;
}

/**
 * The ONE `raiseAdminAlert` call site for `topup.no_tax_rule`: an auto-top-up or end-of-call
 * charge is going out without tax because no rule covers the company. It fires when the pin is
 * first written, BEFORE the charge is attempted, so its copy holds whether or not the charge then
 * succeeds. Staff follow up; the charge is not undone. Best-effort (`raiseAdminAlert` swallows its own failure).
 */
export async function raiseTopupNoTaxRuleAlert(input: {
  companyId: string;
  walletId: string;
  chargeKind: Exclude<TopupChargeKind, 'manual_purchase'>;
  pin: Extract<TopupTaxPin, { kind: 'no_rule' }>;
}): Promise<void> {
  log.warn(
    {
      op: 'raiseTopupNoTaxRuleAlert',
      companyId: input.companyId,
      walletId: input.walletId,
      chargeKind: input.chargeKind,
      reason: input.pin.reason,
    },
    'Top-up is being charged without tax — no tax rule applies'
  );
  await raiseAdminAlert({
    kind: 'topup.no_tax_rule',
    entityType: 'company',
    entityId: input.companyId,
    detail: {
      title: 'Top-up is being charged without tax — no tax rule applies',
      entityLabel: `Company ${input.companyId}`,
      evidence: `An ${input.chargeKind.replace('_', '-')} charge of ${formatAudMinor(input.pin.creditMinor)} is being charged with no tax because no tax rule covers this company (${input.pin.reason}).`,
      facts: [
        ['Wallet', input.walletId],
        ['Charge', input.chargeKind],
        ['Credit', formatAudMinor(input.pin.creditMinor)],
        ['Reason', input.pin.reason],
      ],
    },
  });
}
