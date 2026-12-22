import type {
  CompanyBillingDetails,
  Proposal,
  ProposalMilestone,
  ProposalPaymentInstallment,
} from '@balo/db';
import { formatRatePercent } from '@balo/shared/tax';
import type { CompanyTaxBasis } from '@/lib/tax/proposal-tax-preview';

/** The upfront invoice split into amount, tax and total — the client's fee-inclusive figures. */
export interface UpfrontTax {
  amountCents: number;
  taxCents: number;
  totalCents: number;
  currency: string;
}

/** The "team in Australia" facts behind an unlocked tax. */
export interface TeamInAustraliaView {
  /** The request's company, whose admin page holds the company-wide flag. */
  companyId: string;
  /** The effective value: the request's flag OR the company's. */
  deliveredToAustralia: boolean;
  /** The request's own flag, which the per-request toggle edits. */
  requestDeliveredToAustralia: boolean;
  /** The company's id when its company-wide flag is on, else `null`. */
  companyFlagCompanyId: string | null;
}

/**
 * BAL-713 — the staff "Tax" section's four states. `locked` is what the kickoff gate wrote;
 * `preview` is the live read while the client has yet to confirm billing details; `held` is a
 * confirmed gate whose tax could not lock; `not_locked_approved` is a project approved with no
 * tax on file (nothing was due upfront, or it predates the lock).
 */
export type AdminKickoffTaxView =
  | {
      state: 'locked';
      headline: string;
      label: string;
      rateBps: number;
      lockedAtIso: string;
      billedBy: string;
      ruleAudience: string;
      upfront: UpfrontTax | null;
      differed: {
        companyCountryCode: string | null;
        billingCountryCode: string;
        previewTotalCents: number | null;
        /** The rate the client's preview showed; `null` when no rule matched then. */
        previewRateBps: number | null;
      } | null;
    }
  | ({ state: 'preview'; basis: CompanyTaxBasis; canFlag: boolean } & TeamInAustraliaView)
  | ({
      state: 'held';
      reasonSentence: string;
      /** True when editing tax rules can clear the hold; false when the client's billing details must change. */
      ruleGap: boolean;
      ruleAppliesNow: boolean;
      canFlag: boolean;
      canRetry: boolean;
    } & TeamInAustraliaView)
  | { state: 'not_locked_approved' };

/**
 * The bold line of a tax lock: "GST 10%" for a positive rate, otherwise the rule's invoice note
 * ("GST-free: export of services") with the label as the fallback.
 */
export function taxHeadline(lock: { label: string; rateBps: number; note: string | null }): string {
  if (lock.rateBps > 0) {
    return `${lock.label} ${formatRatePercent(lock.rateBps)}`;
  }
  return lock.note ?? lock.label;
}

/**
 * BAL-324 — the admin-only kickoff billing + payment-terms projection. Fully
 * serializable (plain data, no Date/undefined) so it crosses the RSC boundary
 * into the server-rendered panel. `billing` is `null` until the client captures
 * their company billing details; `terms` is `null` when no accepted proposal
 * resolves for the relationship.
 */
export interface AdminKickoffBillingView {
  billing: {
    legalName: string;
    countryCode: string;
    taxId: string | null;
    address: string | null;
    billingEmail: string;
  } | null;
  terms: {
    pricingMethod: 'fixed' | 'tm';
    currency: string;
    /** For `tm` this is a non-binding ESTIMATE, not a committed total. */
    priceCents: number;
    depositCents: number | null;
    rateCents: number | null;
    cadence: 'monthly' | 'fortnightly' | null;
    /** Fixed-only % splits; `amountCents` is DERIVED here (never stored). */
    installments: { id: string; label: string; pct: number; amountCents: number }[];
    milestones: {
      id: string;
      title: string;
      /** Fixed-only line value; `null` for T&M. */
      valueCents: number | null;
      /** T&M-only effort estimate in minutes; `null` for Fixed. */
      estimatedMinutes: number | null;
    }[];
  } | null;
  tax: AdminKickoffTaxView;
}

/**
 * Pure mapper: hydrated DB rows → serializable admin billing view-model. No I/O,
 * deterministic — the async loader (`load-admin-kickoff-billing.ts`) fetches, this
 * shapes. `undefined` billing/proposal collapse to `null`. Installment amounts are
 * derived `round(priceCents * pct / 100)` (the DB never stores them — BAL-294).
 */
export function mapAdminKickoffBillingView(
  billing: CompanyBillingDetails | null | undefined,
  proposal: Proposal | null | undefined,
  milestones: ProposalMilestone[],
  installments: ProposalPaymentInstallment[],
  tax: AdminKickoffTaxView
): AdminKickoffBillingView {
  return {
    tax,
    billing:
      billing == null
        ? null
        : {
            legalName: billing.legalName,
            countryCode: billing.countryCode,
            taxId: billing.taxId ?? null,
            address: billing.address ?? null,
            billingEmail: billing.billingEmail,
          },
    terms:
      proposal == null
        ? null
        : {
            pricingMethod: proposal.pricingMethod,
            currency: proposal.currency,
            priceCents: proposal.priceCents,
            depositCents: proposal.depositCents,
            rateCents: proposal.rateCents,
            cadence: proposal.cadence,
            installments: installments.map((inst) => ({
              id: inst.id,
              label: inst.label,
              pct: inst.pct,
              amountCents: Math.round((proposal.priceCents * inst.pct) / 100),
            })),
            milestones: milestones.map((m) => ({
              id: m.id,
              title: m.title,
              valueCents: m.valueCents,
              estimatedMinutes: m.estimatedMinutes,
            })),
          },
  };
}
