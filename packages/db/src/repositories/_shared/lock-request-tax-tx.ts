import { and, desc, eq, isNotNull, isNull } from 'drizzle-orm';
import {
  effectiveDeliveredToAustralia,
  normalizeCountryCode,
  resolveClientTax,
  taxIdStateFor,
  type BillingEntityCode,
  type DeliveredToAustraliaSource,
  type NoRuleReason,
  type TaxIdState,
} from '@balo/shared/tax';
import {
  companies,
  companyBillingDetails,
  projectRequests,
  proposals,
  type ProjectRequest,
} from '../../schema';
import { auditEventsRepository } from '../audit-events';
import { billingConfigRepository, type BillingConfigSnapshot } from '../billing-config';
import type { DbExecutor } from './db-executor';

/** Why a confirmed gate left the tax unlocked: a resolver reason, or no billing row at all. */
export type KickoffTaxNoRuleReason = NoRuleReason | 'no_billing_details';

/** What one lock attempt did. Repositories return it; the web layer logs and tracks it. */
export type KickoffTaxLockOutcome =
  | {
      outcome: 'locked';
      billingEntityCode: BillingEntityCode;
      ruleId: string;
      rateBps: number;
      label: string;
      previewDiffered: boolean;
      deliveredToAustralia: boolean;
      deliveredToAustraliaSource: DeliveredToAustraliaSource;
    }
  | { outcome: 'already_locked' }
  | { outcome: 'no_rule'; reason: KickoffTaxNoRuleReason };

/** Who asked for the lock: the gate confirming, or a staff member using "Try again". */
export type KickoffTaxLockSource = 'billing_confirmed' | 'staff_retry';

/** `audit_events.action` for a written lock. */
const TAX_LOCKED_AUDIT_ACTION = 'project_request.tax_locked';

interface TaxPreview {
  differed: boolean;
  rateBps: number | null;
}

/** The inputs the client's proposal preview resolved tax from. */
interface PreviewBasis {
  countryCode: string | null;
  taxIdState: TaxIdState;
  /**
   * The company's flag, only if it was on before the client accepted. Staff set the request's
   * after acceptance, so no preview had that one.
   */
  deliveredToAustralia: boolean;
}

/**
 * What the client saw before the lock, rebuilt from `basis`. It differs from the lock when the
 * preview had a country and its rate is not the locked rate, or the preview had no rule. With no
 * preview country the client saw no tax line, so it is treated as a 0% preview and the lock
 * differs whenever it charges tax.
 */
function previewFor(
  snapshot: BillingConfigSnapshot,
  basis: PreviewBasis,
  lockedRateBps: number
): TaxPreview {
  const country = basis.countryCode === null ? null : normalizeCountryCode(basis.countryCode);
  if (country === null) {
    return { differed: lockedRateBps > 0, rateBps: 0 };
  }
  const preview = resolveClientTax({
    routing: snapshot.routing,
    entities: snapshot.entities,
    rules: snapshot.rules,
    clientCountry: country,
    taxIdState: basis.taxIdState,
    deliveredToAustralia: basis.deliveredToAustralia,
  });
  if (preview.outcome === 'no_rule') {
    return { differed: true, rateBps: null };
  }
  return { differed: preview.rateBps !== lockedRateBps, rateBps: preview.rateBps };
}

/**
 * THE ONE WRITER OF THE TAX LOCK (BAL-713, ADR-1066). Resolves the client's tax on the caller's
 * transaction and writes it onto `project_requests` with its `project_request.tax_locked` audit
 * row, both on `tx`.
 *
 * The caller must already hold the request row `FOR UPDATE` and pass that locked row as
 * `current`. That lock is what makes a gate confirm racing a staff "Try again" safe: the second
 * one in sees the first one's lock and returns `already_locked`.
 *
 * - Already locked → `already_locked`, nothing written. A lock is never rewritten: the write is
 *   guarded on `tax_locked_at IS NULL`, so a stale `current` cannot overwrite a lock either.
 * - No billing details on file → `no_rule` / `no_billing_details`, nothing written (fails
 *   closed: a missing country never reads as GST-free).
 * - A billing country that is not ISO alpha-2 → `no_rule` / `unknown_country`, nothing written.
 * - The resolver finds no rule → `no_rule` with its reason, nothing written.
 * - Otherwise → the lock columns, the preview comparison and the audit row.
 *
 * "Delivered to a team in Australia" is the request's flag OR the company's
 * (`effectiveDeliveredToAustralia`). The company row is read, not locked, so a later toggle
 * affects later locks only. The request's own flag is never written here; the audit row
 * records the effective value and which flag supplied it.
 *
 * The preview comparison counts the company's flag only if the client could have seen it: the
 * flag is on and either has no set time or was set before the accepted proposal's `acceptedAt`.
 * A flag set at or after acceptance therefore records `preview_differed` when it adds tax.
 *
 * Rules, routing and billing companies are read on `tx`, so the lock sees the same config the
 * transaction does. The upfront tax amount is never stored here: it is derived from the client
 * price on read, which keeps the expert's fee concealed.
 */
export async function lockRequestTaxTx(
  tx: DbExecutor,
  current: ProjectRequest,
  input: { actorUserId: string | null; source: KickoffTaxLockSource }
): Promise<{ request: ProjectRequest; taxLock: KickoffTaxLockOutcome }> {
  if (current.taxLockedAt !== null) {
    return { request: current, taxLock: { outcome: 'already_locked' } };
  }

  const [billing] = await tx
    .select({
      countryCode: companyBillingDetails.countryCode,
      taxId: companyBillingDetails.taxId,
      updatedAt: companyBillingDetails.updatedAt,
    })
    .from(companyBillingDetails)
    .where(eq(companyBillingDetails.companyId, current.companyId));
  if (billing === undefined) {
    return { request: current, taxLock: { outcome: 'no_rule', reason: 'no_billing_details' } };
  }

  const countryCode = normalizeCountryCode(billing.countryCode);
  if (countryCode === null) {
    return { request: current, taxLock: { outcome: 'no_rule', reason: 'unknown_country' } };
  }

  // Read once, before the snapshot: supplies the company flag and the preview's country fallback.
  const [company] = await tx
    .select({
      countryCode: companies.countryCode,
      deliveredToAustralia: companies.deliveredToAustralia,
      deliveredToAustraliaSetAt: companies.deliveredToAustraliaSetAt,
    })
    .from(companies)
    .where(eq(companies.id, current.companyId));
  const companyDeliveredToAustralia = company?.deliveredToAustralia ?? false;
  const delivered = effectiveDeliveredToAustralia({
    request: current.deliveredToAustralia,
    company: companyDeliveredToAustralia,
  });

  const snapshot = await billingConfigRepository.loadConfig(tx);
  const resolution = resolveClientTax({
    routing: snapshot.routing,
    entities: snapshot.entities,
    rules: snapshot.rules,
    clientCountry: countryCode,
    taxIdState: taxIdStateFor(billing.taxId),
    deliveredToAustralia: delivered.deliveredToAustralia,
  });
  if (resolution.outcome === 'no_rule') {
    return { request: current, taxLock: { outcome: 'no_rule', reason: resolution.reason } };
  }

  // The resolver only returns a rule for an active company it found in this snapshot.
  const entity = snapshot.entities.find((row) => row.code === resolution.billingEntityCode);
  if (entity === undefined) {
    throw new Error(
      `Billing company ${resolution.billingEntityCode} resolved a tax rule but has no live row`
    );
  }

  // The client's preview was built from the billing details when they were already on file at
  // acceptance (a repeat company, untouched since), else from the company's own country with no
  // tax id (`company-tax-basis.ts` on the web side).
  const [accepted] = await tx
    .select({ acceptedAt: proposals.acceptedAt })
    .from(proposals)
    .where(
      and(
        eq(proposals.projectRequestId, current.id),
        eq(proposals.status, 'accepted'),
        isNotNull(proposals.acceptedAt),
        isNull(proposals.deletedAt)
      )
    )
    .orderBy(desc(proposals.acceptedAt))
    .limit(1);
  const acceptedAt = accepted?.acceptedAt ?? null;
  let previewBasis: Omit<PreviewBasis, 'deliveredToAustralia'>;
  if (acceptedAt !== null && billing.updatedAt < acceptedAt) {
    previewBasis = { countryCode, taxIdState: taxIdStateFor(billing.taxId) };
  } else {
    previewBasis = { countryCode: company?.countryCode ?? null, taxIdState: 'missing' };
  }
  const flagSetAt = company?.deliveredToAustraliaSetAt ?? null;
  const flagPredatesAcceptance =
    flagSetAt === null || (acceptedAt !== null && flagSetAt < acceptedAt);
  const preview = previewFor(
    snapshot,
    {
      ...previewBasis,
      deliveredToAustralia: companyDeliveredToAustralia && flagPredatesAcceptance,
    },
    resolution.rateBps
  );

  const [updated] = await tx
    .update(projectRequests)
    .set({
      billingEntityId: entity.id,
      taxRuleId: resolution.ruleId,
      taxRateBps: resolution.rateBps,
      taxLabel: resolution.label,
      taxNote: resolution.note,
      taxCountryCode: countryCode,
      taxLockedAt: new Date(),
      taxPreviewDiffered: preview.differed,
      taxPreviewRateBps: preview.rateBps,
    })
    .where(and(eq(projectRequests.id, current.id), isNull(projectRequests.taxLockedAt)))
    .returning();
  if (updated === undefined) {
    // A lock landed after `current` was read: the stored one stands, and no audit row is written.
    const [stored] = await tx
      .select()
      .from(projectRequests)
      .where(eq(projectRequests.id, current.id));
    return { request: stored ?? current, taxLock: { outcome: 'already_locked' } };
  }

  await auditEventsRepository.record(
    {
      actorUserId: input.actorUserId,
      action: TAX_LOCKED_AUDIT_ACTION,
      entityType: 'project_request',
      entityId: current.id,
      metadata: {
        billing_entity_code: resolution.billingEntityCode,
        rule_id: resolution.ruleId,
        rate_bps: resolution.rateBps,
        label: resolution.label,
        country_code: countryCode,
        preview_differed: preview.differed,
        preview_rate_bps: preview.rateBps,
        delivered_to_australia: delivered.deliveredToAustralia,
        delivered_to_australia_source: delivered.source,
        source: input.source,
      },
    },
    tx
  );

  return {
    request: updated,
    taxLock: {
      outcome: 'locked',
      billingEntityCode: resolution.billingEntityCode,
      ruleId: resolution.ruleId,
      rateBps: resolution.rateBps,
      label: resolution.label,
      previewDiffered: preview.differed,
      deliveredToAustralia: delivered.deliveredToAustralia,
      deliveredToAustraliaSource: delivered.source,
    },
  };
}
