import 'server-only';
import {
  billingConfigRepository,
  companiesRepository,
  companyBillingRepository,
  proposalsRepository,
  proposalMilestonesRepository,
  proposalPaymentInstallmentsRepository,
  type CompanyBillingDetails,
  type Proposal,
  type ProposalMilestone,
  type ProposalPaymentInstallment,
  type ProjectRequestWithRelations,
} from '@balo/db';
import {
  effectiveDeliveredToAustralia,
  normalizeCountryCode,
  taxIdStateFor,
  taxMinorFor,
} from '@balo/shared/tax';
import { ruleAudience } from '@/app/(dashboard)/admin/config/tax/_lib/tax-config-view';
import { resolveCompanyTaxBasis } from '@/lib/tax/company-tax-basis';
import { describeNoRule, isRuleGap } from '@/lib/tax/no-rule-copy';
import { taxService } from '@/lib/tax/tax-service';
import {
  mapAdminKickoffBillingView,
  taxHeadline,
  type AdminKickoffBillingView,
  type AdminKickoffTaxView,
} from './admin-kickoff-billing-view';
import { upfrontForProposal, upfrontTaxFor } from './kickoff-upfront';

/** The request columns this loader reads — the lifecycle, the gate, the flag and the tax lock. */
type TaxRequest = Pick<
  ProjectRequestWithRelations,
  | 'companyId'
  | 'status'
  | 'clientBillingConfirmedAt'
  | 'deliveredToAustralia'
  | 'billingEntityId'
  | 'taxRuleId'
  | 'taxRateBps'
  | 'taxLabel'
  | 'taxNote'
  | 'taxCountryCode'
  | 'taxLockedAt'
  | 'taxPreviewDiffered'
  | 'taxPreviewRateBps'
>;

interface LoadAdminKickoffBillingInput {
  request: TaxRequest;
  acceptedRelationshipId: string;
  /** UI only — the Server Actions re-gate on the platform capability. */
  canManageKickoff: boolean;
}

interface TaxViewContext {
  request: TaxRequest;
  billing: CompanyBillingDetails | undefined;
  companyCountryCode: string | null;
  proposal: Proposal | undefined;
  canManageKickoff: boolean;
  /** The request's "team in Australia" flag OR the company's — what a lock would apply. */
  deliveredToAustralia: boolean;
  /** The company's id when its company-wide flag is on, else `null`. */
  companyFlagCompanyId: string | null;
}

type LockedTaxView = Extract<AdminKickoffTaxView, { state: 'locked' }>;

const AU = 'AU';
const DASH = '—';

/** The country the client is taxed on: the billing details' when on file, else the company's own. */
function clientCountryOf(
  billing: CompanyBillingDetails | undefined,
  companyCountryCode: string | null
): string | null {
  const billingCountry = billing === undefined ? null : normalizeCountryCode(billing.countryCode);
  return billingCountry ?? companyCountryCode;
}

/** An overseas client's work can be flagged as delivered to Australia only before the lock. */
function canFlagFor(ctx: TaxViewContext, clientCountry: string | null): boolean {
  return (
    ctx.canManageKickoff &&
    ctx.request.status === 'accepted' &&
    ctx.request.taxLockedAt === null &&
    clientCountry !== null &&
    clientCountry !== AU
  );
}

async function loadLockedView(ctx: TaxViewContext, lockedAt: Date): Promise<LockedTaxView> {
  const { request, billing, companyCountryCode, proposal } = ctx;
  const rateBps = request.taxRateBps ?? 0;
  const label = request.taxLabel ?? DASH;

  const [config, upfront] = await Promise.all([
    billingConfigRepository.loadConfig(),
    proposal === undefined ? Promise.resolve(null) : upfrontForProposal(proposal),
  ]);
  const entity = config.entities.find((e) => e.id === request.billingEntityId);
  const rule = config.rules.find((r) => r.id === request.taxRuleId);
  const upfrontTax = upfrontTaxFor(upfront, rateBps);

  const billingCountryCode = request.taxCountryCode ?? billing?.countryCode ?? null;
  const differed: LockedTaxView['differed'] =
    request.taxPreviewDiffered && billingCountryCode !== null
      ? {
          companyCountryCode,
          billingCountryCode,
          previewRateBps: request.taxPreviewRateBps,
          previewTotalCents:
            upfront === null
              ? null
              : upfront.amountCents +
                taxMinorFor(upfront.amountCents, request.taxPreviewRateBps ?? 0),
        }
      : null;

  return {
    state: 'locked',
    headline: taxHeadline({ label, rateBps, note: request.taxNote }),
    label,
    rateBps,
    lockedAtIso: lockedAt.toISOString(),
    billedBy: entity?.displayName ?? DASH,
    ruleAudience: rule === undefined ? DASH : ruleAudience(rule),
    upfront: upfrontTax,
    differed,
  };
}

async function loadHeldView(
  ctx: TaxViewContext,
  clientCountry: string | null
): Promise<AdminKickoffTaxView> {
  const { request, billing, canManageKickoff } = ctx;
  const flag = {
    companyId: request.companyId,
    deliveredToAustralia: ctx.deliveredToAustralia,
    requestDeliveredToAustralia: request.deliveredToAustralia,
    companyFlagCompanyId: ctx.companyFlagCompanyId,
    canFlag: canFlagFor(ctx, clientCountry),
    canRetry: canManageKickoff,
  };

  if (billing === undefined) {
    return {
      state: 'held',
      reasonSentence: describeNoRule('no_billing_details', {
        entityCode: null,
        clientScope: null,
        countryCode: null,
      }),
      ruleGap: isRuleGap('no_billing_details'),
      ruleAppliesNow: false,
      ...flag,
    };
  }

  const resolution = await taxService.resolveForClient({
    clientCountry: billing.countryCode,
    taxIdState: taxIdStateFor(billing.taxId),
    deliveredToAustralia: ctx.deliveredToAustralia,
  });
  if (resolution.outcome === 'rule') {
    return { state: 'held', reasonSentence: '', ruleGap: true, ruleAppliesNow: true, ...flag };
  }
  return {
    state: 'held',
    reasonSentence: describeNoRule(resolution.reason, {
      entityCode: resolution.billingEntityCode,
      clientScope: resolution.clientScope,
      countryCode: normalizeCountryCode(billing.countryCode),
    }),
    ruleGap: isRuleGap(resolution.reason),
    ruleAppliesNow: false,
    ...flag,
  };
}

async function loadTaxView(ctx: TaxViewContext): Promise<AdminKickoffTaxView> {
  const { request } = ctx;
  const clientCountry = clientCountryOf(ctx.billing, ctx.companyCountryCode);

  if (request.taxLockedAt !== null) {
    return loadLockedView(ctx, request.taxLockedAt);
  }
  if (request.status !== 'accepted') {
    return { state: 'not_locked_approved' };
  }
  if (request.clientBillingConfirmedAt === null) {
    const basis = await resolveCompanyTaxBasis(request.companyId, {
      deliveredToAustralia: ctx.deliveredToAustralia,
    });
    return {
      state: 'preview',
      basis,
      companyId: request.companyId,
      deliveredToAustralia: ctx.deliveredToAustralia,
      requestDeliveredToAustralia: request.deliveredToAustralia,
      companyFlagCompanyId: ctx.companyFlagCompanyId,
      canFlag: canFlagFor(ctx, clientCountry),
    };
  }
  return loadHeldView(ctx, clientCountry);
}

async function loadProposalParts(
  proposal: Proposal | undefined
): Promise<{ milestones: ProposalMilestone[]; installments: ProposalPaymentInstallment[] }> {
  if (proposal === undefined) {
    return { milestones: [], installments: [] };
  }
  const [milestones, installments] = await Promise.all([
    proposalMilestonesRepository.listByProposal(proposal.id),
    proposalPaymentInstallmentsRepository.listByProposal(proposal.id),
  ]);
  return { milestones, installments };
}

/**
 * BAL-324 — server loader for the admin kickoff billing panel. Keeps repository calls out of
 * the component (reads flow through repositories only). Resolves the company, its billing
 * details and the accepted relationship's current proposal in parallel; the proposal's
 * milestones + installments and the BAL-713 tax view then load together (a second parallel
 * pair). Everything is shaped through the pure {@link mapAdminKickoffBillingView}.
 *
 * The tax view is a lock the gate wrote, a live preview, a held lock, or "nothing locked" (see
 * {@link AdminKickoffTaxView}). Only the locked arm reads the rules and the upfront amount.
 */
export async function loadAdminKickoffBilling({
  request,
  acceptedRelationshipId,
  canManageKickoff,
}: LoadAdminKickoffBillingInput): Promise<AdminKickoffBillingView> {
  const [company, billing, proposal] = await Promise.all([
    companiesRepository.findById(request.companyId),
    companyBillingRepository.findByCompanyId(request.companyId),
    proposalsRepository.findCurrentByRelationship(acceptedRelationshipId),
  ]);

  const rawCompanyCountry = company?.countryCode ?? null;
  const companyCountryCode =
    rawCompanyCountry === null ? null : normalizeCountryCode(rawCompanyCountry);
  const companyFlag = company?.deliveredToAustralia ?? false;
  const { deliveredToAustralia } = effectiveDeliveredToAustralia({
    request: request.deliveredToAustralia,
    company: companyFlag,
  });

  const [parts, tax] = await Promise.all([
    loadProposalParts(proposal),
    loadTaxView({
      request,
      billing,
      companyCountryCode,
      proposal,
      canManageKickoff,
      deliveredToAustralia,
      companyFlagCompanyId: companyFlag ? request.companyId : null,
    }),
  ]);

  return mapAdminKickoffBillingView(
    billing,
    proposal ?? null,
    parts.milestones,
    parts.installments,
    tax
  );
}
