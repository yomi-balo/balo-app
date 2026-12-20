/**
 * Audience-keyed proposal serialiser (BAL-357). Extracted from the proposal RSC
 * page so it is importable and unit-testable without the route. Maps a persisted
 * proposal (+ its children) into the presentation-only {@link ProposalReviewDoc},
 * applying the Balo fee at the serializer boundary keyed by audience:
 *
 *  - `expert` → identity: every money figure is the raw 100%-payout quote.
 *  - `client` → `applyBaloFee` grosses up `priceCents`, `depositCents`, `rateCents`,
 *               and each milestone `valueCents` (null-safe). The fee rate is NEVER
 *               copied into the doc.
 *  - `admin`  → identity base numbers (the admin reads the expert quote in the body)
 *               PLUS an {@link AdminProposalPricing} breakdown carrying both sides,
 *               the fee rate, and the derived margin.
 *
 * The fee rate (`proposal.baloFeeBps`) is structurally absent from expert/client
 * docs — only `admin` docs carry it, inside `adminPricing`. The same holds for the tax
 * preview (BAL-712): only `client` docs carry `taxPreview`, worked out on the grossed-up
 * `priceCents` from a caller-resolved `CompanyTaxBasis`, so the expert's quote never feeds it
 * and an expert/admin context cannot be handed a basis. Installments keep `pct`
 * only; their amounts derive downstream from the (already audience-correct)
 * `priceCents`, so the existing `round(total × pct / 100)` sites need no change.
 *
 * Money stays in integer cents; no dates cross the boundary (the review shows none).
 */

import type {
  Proposal,
  ProposalMilestone,
  ProposalPaymentInstallment,
  ProposalDocument,
  ProposalClause,
  ProjectRequestWithRelations,
} from '@balo/db';
import { applyBaloFee } from '@balo/shared/pricing';
import { groupClauseBodies } from '@balo/shared/project-requests';
import { parseRatingAverage } from '@balo/shared/reviews';
import type {
  ProposalReviewDoc,
  ProposalExpertIdentity,
  AdminProposalPricing,
} from '@/components/balo/project-request/proposal/proposal-review-types';
import { buildProposalTaxPreview } from '@/lib/tax/proposal-tax-preview';
import type { CompanyTaxBasis } from '@/lib/tax/proposal-tax-preview';

/** Which viewer a proposal doc is serialised for. Drives the fee-application rule. */
export type ProposalAudience = 'expert' | 'client' | 'admin';

type Relationship = ProjectRequestWithRelations['relationships'][number];

/** Full display name from first/last, or the given fallback when both are blank. */
function fullNameOf(
  firstName: string | null | undefined,
  lastName: string | null | undefined,
  fallback: string
): string {
  const full = [firstName, lastName]
    .map((part) => (part ?? '').trim())
    .filter((part) => part.length > 0)
    .join(' ');
  return full.length > 0 ? full : fallback;
}

/** 1-2 char avatar fallback from first/last initials, or 'EX' when both blank. */
function initialsOf(
  firstName: string | null | undefined,
  lastName: string | null | undefined
): string {
  const initials = [firstName, lastName]
    .map((part) => (part ?? '').trim().charAt(0).toUpperCase())
    .filter((char) => char.length > 0)
    .join('');
  return initials.length > 0 ? initials : 'EX';
}

/**
 * Build the admin-only pricing breakdown from the raw proposal. Both sides of every
 * figure: the raw expert quote (payout basis) and the `applyBaloFee`'d client price,
 * plus the fee rate and the derived margin. Admin-only — never attached to
 * expert/client docs.
 */
function buildAdminPricing(proposal: Proposal): AdminProposalPricing {
  const feeBps = proposal.baloFeeBps;
  const expertPriceCents = proposal.priceCents;
  const clientPriceCents = applyBaloFee(expertPriceCents, feeBps);
  return {
    baloFeeBps: feeBps,
    expertPriceCents,
    clientPriceCents,
    marginCents: clientPriceCents - expertPriceCents,
    expertDepositCents: proposal.depositCents,
    clientDepositCents:
      proposal.depositCents === null ? null : applyBaloFee(proposal.depositCents, feeBps),
    expertRateCents: proposal.rateCents,
    clientRateCents: proposal.rateCents === null ? null : applyBaloFee(proposal.rateCents, feeBps),
  };
}

/**
 * The expert as the proposal header shows them, from the fields
 * `findByIdWithRelations` hydrates on a relationship. `company` and `headline` are
 * still NOT on that graph and degrade to `null` (the read components omit those rows
 * when null — do NOT invent fields). Shared by {@link hydrateReviewDoc} and the
 * composer page so the preview shows the identity the client will see.
 */
export function expertIdentityOf(relationship: Relationship): ProposalExpertIdentity {
  const expertUser = relationship.expertProfile.user;
  return {
    name: fullNameOf(expertUser.firstName, expertUser.lastName, 'Your expert'),
    initials: initialsOf(expertUser.firstName, expertUser.lastName),
    company: null,
    headline: null,
    // Set only by `hydrateReviewDoc` for the client audience; every other surface stays plain.
    profileHref: null,
    // BAL-422 — `numeric` ⇒ string off the driver, so one shared parse.
    rating: parseRatingAverage(relationship.expertProfile.ratingAverage),
    ratingCount: relationship.expertProfile.ratingCount,
  };
}

/** The proposal's children and the viewing context that {@link hydrateReviewDoc} resolves against. */
interface HydrateReviewDocBase {
  milestones: ProposalMilestone[];
  installments: ProposalPaymentInstallment[];
  documents: ProposalDocument[];
  clauses: readonly ProposalClause[];
  clientCompanyName: string;
  publicUsername?: string | null;
}

/**
 * The client audience carries the company's resolved {@link CompanyTaxBasis}; the expert and
 * admin audiences cannot be given one (BAL-712), so a tax figure is unrepresentable for them.
 */
export type HydrateReviewDocContext = HydrateReviewDocBase &
  ({ audience: 'client'; taxBasis: CompanyTaxBasis } | { audience: 'expert' | 'admin' });

/**
 * Map a persisted proposal (+ its children) into the serialisable, presentation-
 * only {@link ProposalReviewDoc} the read/submitted views render, resolving money
 * for `audience` (see the module doc). Expert identity is derived from the fields
 * `findByIdWithRelations` hydrates on each relationship:
 * `expertProfile.user.{firstName,lastName}` plus, since BAL-422,
 * `expertProfile.{ratingAverage,ratingCount}`. `company` and `headline` are still NOT on
 * that graph and degrade to `null` — the read components hide those rows when null (no
 * invented fields).
 *
 * ⚠ `ratingAverage` ARRIVES AS A STRING. The relational `columns:` allow-list on
 * `findByIdWithRelations` cannot reshape a `numeric(2,1)` column, so Drizzle hands back
 * `'4.3'`. It goes through `parseRatingAverage` (`@balo/shared/reviews`) HERE — the ONE
 * parse, just called at the view boundary rather than in the repository. Never `Number()`
 * it inline.
 *
 * ⚠ `null` RATING MEANS NO REVIEWS, NEVER 0.0, and the count travels with it everywhere.
 *
 * `clauses` are the proposal's live clause rows; the lists they group into carry no money, so
 * every audience gets the same ones. `clientCompanyName` is the client company's display name
 * (`request.company?.name ?? 'the client'`).
 *
 * `publicUsername` is the expert's username ONLY when their public profile resolves (from
 * `expertsRepository.findPublicUsernamesByProfileIds`). It becomes `expert.profileHref` on a
 * `client` doc alone; the expert and admin audiences never link the header, whatever is passed.
 */
export function hydrateReviewDoc(
  proposal: Proposal,
  relationship: Relationship,
  context: HydrateReviewDocContext
): ProposalReviewDoc {
  const { audience, milestones, installments, documents, clauses, clientCompanyName } = context;
  const publicUsername = context.publicUsername ?? null;
  // Client sees the grossed-up figure; expert + admin-base stay at the raw quote.
  const priceFn =
    audience === 'client'
      ? (cents: number): number => applyBaloFee(cents, proposal.baloFeeBps)
      : (cents: number): number => cents;
  const priceFnNullable = (cents: number | null): number | null =>
    cents === null ? null : priceFn(cents);

  const doc: ProposalReviewDoc = {
    id: proposal.id,
    relationshipId: proposal.relationshipId,
    version: proposal.version,
    status: proposal.status,
    pricingMethod: proposal.pricingMethod,
    acceptedTermsVersion: proposal.acceptedTermsVersion,
    overviewHtml: proposal.overview,
    ...groupClauseBodies(clauses),
    clientCompanyName,
    priceCents: priceFn(proposal.priceCents),
    currency: proposal.currency,
    timeframeWeeks: proposal.timeframeWeeks,
    depositCents: priceFnNullable(proposal.depositCents),
    rateCents: priceFnNullable(proposal.rateCents),
    cadence: proposal.cadence,
    milestones: milestones.map((m) => ({
      id: m.id,
      title: m.title,
      descriptionHtml: m.descriptionHtml,
      acceptanceCriteria: m.acceptanceCriteria,
      valueCents: priceFnNullable(m.valueCents),
    })),
    installments: installments.map((i) => ({ id: i.id, label: i.label, pct: i.pct })),
    attachments: documents.map((d) => ({
      id: d.id,
      fileName: d.fileName,
      sizeBytes: d.sizeBytes,
    })),
    expert: {
      ...expertIdentityOf(relationship),
      profileHref:
        audience === 'client' && publicUsername !== null ? `/experts/${publicUsername}` : null,
    },
  };

  // Admin lens ONLY: attach the fee/margin breakdown. Expert/client docs never get
  // this key (the audience-boundary invariant — asserted absent in the unit test).
  if (audience === 'admin') {
    doc.adminPricing = buildAdminPricing(proposal);
  }

  // Client lens ONLY: the tax preview is worked out on the grossed-up price above, never the
  // raw quote. Expert/admin docs never get this key.
  if (context.audience === 'client') {
    doc.taxPreview = buildProposalTaxPreview(context.taxBasis, doc.priceCents);
  }

  return doc;
}
