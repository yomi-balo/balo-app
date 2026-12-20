import { describe, it, expect } from 'vitest';
import type {
  Proposal,
  ProposalClause,
  ProposalMilestone,
  ProposalPaymentInstallment,
  ProposalDocument,
  ProjectRequestWithRelations,
} from '@balo/db';
import type { CompanyTaxBasis } from '@/lib/tax/proposal-tax-preview';
import { expertIdentityOf, hydrateReviewDoc } from './proposal-audience-view';
import type { ProposalAudience } from './proposal-audience-view';

const NO_RULE: CompanyTaxBasis = { state: 'no_rule' };

/** The audience part of a hydrate context; only the client arm takes a tax basis. */
function audienceContext(
  audience: ProposalAudience
): { audience: 'client'; taxBasis: CompanyTaxBasis } | { audience: 'expert' | 'admin' } {
  return audience === 'client' ? { audience, taxBasis: NO_RULE } : { audience };
}

/**
 * BAL-357 audience-boundary invariant. The serializer resolves money per audience
 * and NEVER leaks the Balo fee rate to expert/client docs. The idioms below
 * (`Object.keys` allow-list check + `.not.toHaveProperty` at every level) mirror
 * the leak-guard precedent in `engagements.integration.test.ts`.
 */

const NOW = new Date('2026-01-01T00:00:00.000Z');

function makeProposal(overrides: Partial<Proposal> = {}): Proposal {
  return {
    id: 'proposal-1',
    relationshipId: 'rel-1',
    projectRequestId: 'req-1',
    expertProfileId: 'exp-1',
    status: 'submitted',
    pricingMethod: 'tm',
    version: 1,
    isCurrent: true,
    overview: '<p>Overview</p>',
    timeframeWeeks: 6,
    priceCents: 100_000,
    currency: 'aud',
    baloFeeBps: 2500,
    depositCents: 40_000,
    rateCents: 20_000,
    cadence: 'monthly',
    submittedAt: NOW,
    acceptedAt: null,
    acceptedByUserId: null,
    acceptedTermsVersion: null,
    createdAt: NOW,
    updatedAt: NOW,
    deletedAt: null,
    ...overrides,
  };
}

function makeMilestone(overrides: Partial<ProposalMilestone> = {}): ProposalMilestone {
  return {
    id: 'ms-1',
    proposalId: 'proposal-1',
    sortOrder: 0,
    title: 'Discovery',
    descriptionHtml: null,
    acceptanceCriteria: null,
    valueCents: 60_000,
    estimatedMinutes: 120,
    createdAt: NOW,
    updatedAt: NOW,
    deletedAt: null,
    ...overrides,
  };
}

function makeInstallment(
  overrides: Partial<ProposalPaymentInstallment> = {}
): ProposalPaymentInstallment {
  return {
    id: 'inst-1',
    proposalId: 'proposal-1',
    sortOrder: 0,
    label: 'Upfront',
    pct: 40,
    createdAt: NOW,
    updatedAt: NOW,
    deletedAt: null,
    ...overrides,
  };
}

function makeDocument(overrides: Partial<ProposalDocument> = {}): ProposalDocument {
  return {
    id: 'doc-1',
    proposalId: 'proposal-1',
    uploadedByUserId: 'user-1',
    kind: 'ref',
    r2Key: 'r2/doc-1',
    fileName: 'brief.pdf',
    contentType: 'application/pdf',
    sizeBytes: 1024,
    createdAt: NOW,
    updatedAt: NOW,
    deletedAt: null,
    ...overrides,
  };
}

function makeClause(
  overrides: Pick<ProposalClause, 'kind' | 'body'> & Partial<ProposalClause>
): ProposalClause {
  return {
    id: `clause-${overrides.kind}-${overrides.body}`,
    proposalId: 'proposal-1',
    sortOrder: 0,
    createdAt: NOW,
    updatedAt: NOW,
    deletedAt: null,
    ...overrides,
  };
}

type Relationship = ProjectRequestWithRelations['relationships'][number];

function makeRelationship(): Relationship {
  return {
    id: 'rel-1',
    expertProfileId: 'exp-1',
    status: 'proposal_submitted',
    invitedAt: NOW,
    updatedAt: NOW,
    // BAL-283 — the render-path projection carries "has the expert shared availability on
    // this thread". Nothing in the proposal audience view reads it; `null` (never shared) is
    // the shape every pre-BAL-283 row has.
    availabilitySharedAt: null,
    // BAL-540 — D3's per-track decline attribution columns. `null` on every row here: none of
    // these fixtures represent a declined track.
    declinedAt: null,
    declinedByUserId: null,
    declineReason: null,
    openedAt: NOW,
    expertProfile: {
      id: 'exp-1',
      // ⚠ `rating_average` is `numeric(2,1)`, so Drizzle's relational `columns:` hands back
      // the STRING '4.3'. The fixture mirrors the raw row precisely so the mapper's
      // `parseRatingAverage` is genuinely exercised rather than bypassed by a pre-parsed
      // number — that string→number seam is the whole trap this feature had to avoid.
      ratingAverage: '4.3',
      ratingCount: 2,
      user: { id: 'user-9', firstName: 'Priya', lastName: 'Sharma' },
    },
    expressionsOfInterest: [],
    conversationMessages: [],
    // BAL-540 — existence-only projection (whether this track EVER had a proposal). Empty here:
    // nothing in the proposal audience view reads it.
    proposals: [],
  };
}

const proposal = makeProposal();
const milestones = [makeMilestone()];
const installments = [makeInstallment()];
const documents = [makeDocument()];
const COMPANY = 'Northwind Industrial';
// Interleaved on purpose: the lists must group by kind and keep each kind's own order.
const CLAUSES = [
  makeClause({ kind: 'exclusion', body: 'Data migration', sortOrder: 0 }),
  makeClause({ kind: 'assumption', body: 'A sandbox is provided', sortOrder: 0 }),
  makeClause({ kind: 'additional_term', body: 'Net 14 days', sortOrder: 0 }),
  makeClause({ kind: 'assumption', body: 'Two rounds of review', sortOrder: 1 }),
  makeClause({ kind: 'exclusion', body: 'Training', sortOrder: 1 }),
];
const relationship = makeRelationship();

/**
 * BAL-422 — the expert's rating is now hydrated from the relationship graph rather than
 * degrading to `null`. The parse is the point: `findByIdWithRelations` uses a relational
 * `columns:` allow-list, which cannot reshape a `numeric(2,1)` column, so the raw row carries
 * the STRING `'4.3'` and the mapper must turn it into a number.
 */
describe('hydrateReviewDoc — the expert rating aggregate', () => {
  const hydrate = (rel = relationship) =>
    hydrateReviewDoc(proposal, rel, {
      audience: 'client',
      taxBasis: NO_RULE,
      milestones,
      installments,
      documents,
      clauses: CLAUSES,
      clientCompanyName: COMPANY,
    });

  it('parses the numeric rating STRING into a number and carries the count', () => {
    const doc = hydrate();
    expect(doc.expert.rating).toBe(4.3);
    expect(typeof doc.expert.rating).toBe('number');
    expect(doc.expert.ratingCount).toBe(2);
  });

  /** ⚠ NULL MEANS NO REVIEWS — never coalesced to 0, which would fabricate a bad score. */
  it('keeps an unrated expert null, and never fabricates a zero', () => {
    const unrated = {
      ...relationship,
      expertProfile: {
        ...relationship.expertProfile,
        ratingAverage: null,
        ratingCount: 0,
      },
    };

    const doc = hydrate(unrated);
    expect(doc.expert.rating).toBeNull();
    expect(doc.expert.ratingCount).toBe(0);
  });

  /**
   * ⚠ THE RATING IS AUDIENCE-INDEPENDENT. Unlike money, it is not marked up, concealed or
   * re-keyed per audience — the same aggregate is public on the expert's card.
   */
  it('is identical across every audience', () => {
    const ratings = (['client', 'expert', 'admin'] as const).map(
      (audience) =>
        hydrateReviewDoc(proposal, relationship, {
          ...audienceContext(audience),
          milestones,
          installments,
          documents,
          clauses: CLAUSES,
          clientCompanyName: COMPANY,
        }).expert
    );
    for (const expert of ratings) {
      expect(expert.rating).toBe(4.3);
      expect(expert.ratingCount).toBe(2);
    }
  });
});

describe('expertIdentityOf', () => {
  it('equals the expert block of hydrateReviewDoc for the same relationship', () => {
    const doc = hydrateReviewDoc(proposal, relationship, {
      audience: 'expert',
      milestones,
      installments,
      documents,
      clauses: CLAUSES,
      clientCompanyName: COMPANY,
    });
    expect(expertIdentityOf(relationship)).toEqual(doc.expert);
  });

  it('builds name, initials, parsed rating and count, with company and headline null', () => {
    expect(expertIdentityOf(relationship)).toEqual({
      name: 'Priya Sharma',
      initials: 'PS',
      company: null,
      headline: null,
      profileHref: null,
      rating: 4.3,
      ratingCount: 2,
    });
  });

  it('falls back to "Your expert" / "EX" when the name is blank', () => {
    const blank = {
      ...relationship,
      expertProfile: {
        ...relationship.expertProfile,
        user: { id: 'user-9', firstName: ' ', lastName: null },
      },
    } as unknown as Relationship;
    const identity = expertIdentityOf(blank);
    expect(identity.name).toBe('Your expert');
    expect(identity.initials).toBe('EX');
  });
});

describe('hydrateReviewDoc — the expert profile link', () => {
  const hrefFor = (
    audience: 'client' | 'expert' | 'admin',
    publicUsername?: string | null
  ): string | null =>
    hydrateReviewDoc(proposal, relationship, {
      ...audienceContext(audience),
      milestones,
      installments,
      documents,
      clauses: CLAUSES,
      clientCompanyName: COMPANY,
      publicUsername,
    }).expert.profileHref;

  it('links the client header to the public profile when it resolves', () => {
    expect(hrefFor('client', 'priya-sharma')).toBe('/experts/priya-sharma');
  });

  it('leaves the client header plain when the profile does not resolve', () => {
    expect(hrefFor('client', null)).toBeNull();
    expect(hrefFor('client')).toBeNull();
  });

  it('never links the header for the expert or admin audience, even given a username', () => {
    expect(hrefFor('expert', 'priya-sharma')).toBeNull();
    expect(hrefFor('admin', 'priya-sharma')).toBeNull();
  });
});

describe('hydrateReviewDoc — audience boundary (BAL-357)', () => {
  it('expert: raw figures, no adminPricing, no fee rate at any level', () => {
    const doc = hydrateReviewDoc(proposal, relationship, {
      audience: 'expert',
      milestones,
      installments,
      documents,
      clauses: CLAUSES,
      clientCompanyName: COMPANY,
    });

    // Raw expert quote passes through untouched.
    expect(doc.priceCents).toBe(100_000);
    expect(doc.depositCents).toBe(40_000);
    expect(doc.rateCents).toBe(20_000);
    expect(doc.milestones[0]?.valueCents).toBe(60_000);

    // No admin breakdown, no fee rate — structurally absent at every level.
    expect(Object.keys(doc)).not.toContain('adminPricing');
    expect(doc).not.toHaveProperty('adminPricing');
    expect(doc).not.toHaveProperty('baloFeeBps');
    expect(doc.milestones[0]).not.toHaveProperty('baloFeeBps');
    expect(doc.installments[0]).not.toHaveProperty('baloFeeBps');
    expect(doc.expert).not.toHaveProperty('baloFeeBps');
  });

  it('client: every money figure marked up, no adminPricing, no fee rate', () => {
    const doc = hydrateReviewDoc(proposal, relationship, {
      audience: 'client',
      taxBasis: NO_RULE,
      milestones,
      installments,
      documents,
      clauses: CLAUSES,
      clientCompanyName: COMPANY,
    });

    // applyBaloFee(x, 2500) grosses up by 25%.
    expect(doc.priceCents).toBe(125_000);
    expect(doc.depositCents).toBe(50_000);
    expect(doc.rateCents).toBe(25_000);
    expect(doc.milestones[0]?.valueCents).toBe(75_000);
    // Installments stay pct-only (amounts derive downstream from priceCents).
    expect(doc.installments[0]?.pct).toBe(40);

    expect(Object.keys(doc)).not.toContain('adminPricing');
    expect(doc).not.toHaveProperty('adminPricing');
    expect(doc).not.toHaveProperty('baloFeeBps');
    expect(doc.milestones[0]).not.toHaveProperty('baloFeeBps');
    expect(doc.installments[0]).not.toHaveProperty('baloFeeBps');
    expect(doc.expert).not.toHaveProperty('baloFeeBps');
  });

  it('admin: raw base figures PLUS an adminPricing breakdown with both sides + margin', () => {
    const doc = hydrateReviewDoc(proposal, relationship, {
      audience: 'admin',
      milestones,
      installments,
      documents,
      clauses: CLAUSES,
      clientCompanyName: COMPANY,
    });

    // Admin base body stays the raw expert quote.
    expect(doc.priceCents).toBe(100_000);
    expect(doc.depositCents).toBe(40_000);
    expect(doc.rateCents).toBe(20_000);
    expect(doc.milestones[0]?.valueCents).toBe(60_000);

    // The fee/margin breakdown is present — admin only.
    expect(Object.keys(doc)).toContain('adminPricing');
    expect(doc.adminPricing).toBeDefined();
    expect(doc.adminPricing?.baloFeeBps).toBe(2500);
    expect(doc.adminPricing?.expertPriceCents).toBe(100_000);
    expect(doc.adminPricing?.clientPriceCents).toBe(125_000);
    expect(doc.adminPricing?.marginCents).toBe(25_000);
    expect(doc.adminPricing?.expertDepositCents).toBe(40_000);
    expect(doc.adminPricing?.clientDepositCents).toBe(50_000);
    expect(doc.adminPricing?.expertRateCents).toBe(20_000);
    expect(doc.adminPricing?.clientRateCents).toBe(25_000);

    // The fee rate never appears as a top-level doc field.
    expect(doc).not.toHaveProperty('baloFeeBps');
  });

  it('client: null-safe markup leaves null deposit/rate/milestone values null', () => {
    const nullTerms = makeProposal({ depositCents: null, rateCents: null });
    const nullMilestone = [makeMilestone({ valueCents: null })];
    const doc = hydrateReviewDoc(nullTerms, relationship, {
      audience: 'client',
      taxBasis: NO_RULE,
      milestones: nullMilestone,
      installments,
      documents,
      clauses: CLAUSES,
      clientCompanyName: COMPANY,
    });

    expect(doc.depositCents).toBeNull();
    expect(doc.rateCents).toBeNull();
    expect(doc.milestones[0]?.valueCents).toBeNull();
    // The total still marks up.
    expect(doc.priceCents).toBe(125_000);
  });

  it('admin: null-safe breakdown carries null client deposit/rate when the raw terms are null', () => {
    const nullTerms = makeProposal({ depositCents: null, rateCents: null });
    const doc = hydrateReviewDoc(nullTerms, relationship, {
      audience: 'admin',
      milestones,
      installments,
      documents,
      clauses: CLAUSES,
      clientCompanyName: COMPANY,
    });

    expect(doc.adminPricing?.expertDepositCents).toBeNull();
    expect(doc.adminPricing?.clientDepositCents).toBeNull();
    expect(doc.adminPricing?.expertRateCents).toBeNull();
    expect(doc.adminPricing?.clientRateCents).toBeNull();
  });
});

describe('hydrateReviewDoc — clauses and attachments', () => {
  const hydrate = (audience: 'client' | 'expert' | 'admin', company = COMPANY) =>
    hydrateReviewDoc(proposal, relationship, {
      ...audienceContext(audience),
      milestones,
      installments,
      documents,
      clauses: CLAUSES,
      clientCompanyName: company,
    });

  it('groups the clauses by kind, each list in its own order', () => {
    const doc = hydrate('client');
    expect(doc.assumptions).toEqual(['A sandbox is provided', 'Two rounds of review']);
    expect(doc.exclusions).toEqual(['Data migration', 'Training']);
    expect(doc.additionalTerms).toEqual(['Net 14 days']);
  });

  it('gives all three lists empty when the proposal has no clauses', () => {
    const doc = hydrateReviewDoc(proposal, relationship, {
      audience: 'client',
      taxBasis: NO_RULE,
      milestones,
      installments,
      documents,
      clauses: [],
      clientCompanyName: COMPANY,
    });
    expect([doc.assumptions, doc.exclusions, doc.additionalTerms]).toEqual([[], [], []]);
  });

  it('serialises identical lists for the client, the expert and the admin', () => {
    const lists = (['client', 'expert', 'admin'] as const).map((audience) => {
      const { assumptions, exclusions, additionalTerms } = hydrate(audience);
      return { assumptions, exclusions, additionalTerms };
    });
    expect(lists[1]).toEqual(lists[0]);
    expect(lists[2]).toEqual(lists[0]);
  });

  it('no longer carries the retired exclusions HTML field', () => {
    expect(hydrate('client')).not.toHaveProperty('exclusionsHtml');
  });

  it('passes the client company name through, whatever the audience', () => {
    expect(hydrate('client').clientCompanyName).toBe(COMPANY);
    expect(hydrate('expert').clientCompanyName).toBe(COMPANY);
    expect(hydrate('admin', 'the client').clientCompanyName).toBe('the client');
  });

  it('lists every live document as an attachment without a kind', () => {
    const doc = hydrateReviewDoc(proposal, relationship, {
      audience: 'client',
      taxBasis: NO_RULE,
      milestones,
      installments,
      documents: [
        makeDocument({ id: 'doc-ref', kind: 'ref', fileName: 'brief.pdf', sizeBytes: 10 }),
        makeDocument({ id: 'doc-terms', kind: 'terms', fileName: 'terms.pdf', sizeBytes: 20 }),
      ],
      clauses: CLAUSES,
      clientCompanyName: COMPANY,
    });
    expect(doc.attachments).toEqual([
      { id: 'doc-ref', fileName: 'brief.pdf', sizeBytes: 10 },
      { id: 'doc-terms', fileName: 'terms.pdf', sizeBytes: 20 },
    ]);
    for (const attachment of doc.attachments) {
      expect(attachment).not.toHaveProperty('kind');
    }
  });
});

describe('hydrateReviewDoc — the client tax preview (BAL-712)', () => {
  const APPLIES: CompanyTaxBasis = {
    state: 'applies',
    countryCode: 'AU',
    label: 'GST',
    rateBps: 1000,
  };
  const FIXED_QUOTE = makeProposal({
    pricingMethod: 'fixed',
    priceCents: 10_000,
    baloFeeBps: 2500,
  });
  const hydrateClient = (taxBasis: CompanyTaxBasis, p: Proposal = FIXED_QUOTE) =>
    hydrateReviewDoc(p, relationship, {
      audience: 'client',
      taxBasis,
      milestones,
      installments,
      documents,
      clauses: CLAUSES,
      clientCompanyName: COMPANY,
    });

  it('works the tax out on the grossed-up price, not the expert quote', () => {
    // 10_000 at a 25% fee grosses up to 12_500; 10% GST on that is 1_250.
    const doc = hydrateClient(APPLIES);
    expect(doc.priceCents).toBe(12_500);
    expect(doc.taxPreview).toEqual({
      ...APPLIES,
      taxCents: 1250,
      totalCents: 13_750,
    });
  });

  it.each<CompanyTaxBasis>([
    { state: 'none', countryCode: 'NZ', label: 'GST', note: 'GST-free export' },
    { state: 'unknown' },
    { state: 'no_rule' },
  ])('passes the $state basis through unchanged', (basis) => {
    expect(hydrateClient(basis).taxPreview).toEqual(basis);
  });

  it('gives expert and admin docs no taxPreview key at all', () => {
    for (const audience of ['expert', 'admin'] as const) {
      const doc = hydrateReviewDoc(FIXED_QUOTE, relationship, {
        audience,
        milestones,
        installments,
        documents,
        clauses: CLAUSES,
        clientCompanyName: COMPANY,
      });
      expect(Object.keys(doc)).not.toContain('taxPreview');
    }
  });

  it('cannot be handed a tax basis on the expert audience', () => {
    const doc = hydrateReviewDoc(FIXED_QUOTE, relationship, {
      audience: 'expert',
      // @ts-expect-error — only the client audience carries a taxBasis
      taxBasis: APPLIES,
      milestones,
      installments,
      documents,
      clauses: CLAUSES,
      clientCompanyName: COMPANY,
    });
    expect(doc).not.toHaveProperty('taxPreview');
  });
});
