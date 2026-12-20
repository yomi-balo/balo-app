// @vitest-environment node
import { describe, it, expect } from 'vitest';
import { Text, View } from '@react-pdf/renderer';
import type {
  Proposal,
  ProposalMilestone,
  ProposalPaymentInstallment,
  ProposalDocument,
  ProposalClause,
  ProjectRequestWithRelations,
} from '@balo/db';
import {
  BALO_TERMS_ADDITIVE_SENTENCE,
  BALO_TERMS_PRECEDENCE_SENTENCE,
  STANDARD_TERMS,
} from '@/components/balo/project-request/proposal/proposal-standard-terms';
import { hydrateReviewDoc } from '@/lib/project-request/proposal-audience-view';
import type { CompanyTaxBasis } from '@/lib/tax/proposal-tax-preview';
import { ProposalPdfDocument, renderProposalPdfToBuffer } from './proposal-pdf-document';

const NOW = new Date('2026-01-01T00:00:00.000Z');
const PROJECT_TERMS_URL = 'https://balo.example/legal/project-terms';

/** Expert quote 100_000 @ 2500 bps → client price 125_000 (marked-up). */
function makeProposal(overrides: Partial<Proposal> = {}): Proposal {
  return {
    id: 'proposal-1',
    relationshipId: 'rel-1',
    projectRequestId: 'req-1',
    expertProfileId: 'exp-1',
    status: 'submitted',
    pricingMethod: 'fixed',
    version: 1,
    isCurrent: true,
    overview: '<p>Rebuild lead routing with proper assignment rules.</p>',
    timeframeWeeks: 8,
    priceCents: 100_000,
    currency: 'aud',
    baloFeeBps: 2500,
    depositCents: null,
    rateCents: null,
    cadence: null,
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
    descriptionHtml: '<p>Audit the org.</p>',
    acceptanceCriteria: 'Findings documented',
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
    fileName: 'appendix.pdf',
    contentType: 'application/pdf',
    sizeBytes: 1024,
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
    // this thread". The PDF reads none of it; `null` = never shared.
    availabilitySharedAt: null,
    // BAL-540 — D3's per-track decline attribution columns. The PDF reads none of it.
    declinedAt: null,
    declinedByUserId: null,
    declineReason: null,
    openedAt: NOW,
    expertProfile: {
      id: 'exp-1',
      // ⚠ `numeric` ⇒ a STRING off the driver — the fixture mirrors the raw row.
      ratingAverage: null,
      ratingCount: 0,
      user: { id: 'user-9', firstName: 'Dana', lastName: 'Okafor' },
    },
    expressionsOfInterest: [],
    conversationMessages: [],
    // BAL-540 — existence-only projection. The PDF reads none of it.
    proposals: [],
  };
}

function makeClause(kind: ProposalClause['kind'], body: string, sortOrder: number): ProposalClause {
  return {
    id: `clause-${kind}-${sortOrder}`,
    proposalId: 'proposal-1',
    kind,
    sortOrder,
    body,
    createdAt: NOW,
    updatedAt: NOW,
    deletedAt: null,
  };
}

interface ClientDocLists {
  milestones?: ProposalMilestone[];
  installments?: ProposalPaymentInstallment[];
  documents?: ProposalDocument[];
  clauses?: ProposalClause[];
}

function clientDoc(
  proposalOverrides: Partial<Proposal> = {},
  lists: ClientDocLists = {},
  taxBasis: CompanyTaxBasis = { state: 'no_rule' }
) {
  return hydrateReviewDoc(makeProposal(proposalOverrides), makeRelationship(), {
    audience: 'client',
    taxBasis,
    milestones: lists.milestones ?? [makeMilestone()],
    installments: lists.installments ?? [makeInstallment()],
    documents: lists.documents ?? [makeDocument()],
    clauses: lists.clauses ?? [],
    clientCompanyName: 'Northwind Industrial',
  });
}

/**
 * Recursively collect all rendered text across the document element tree. react-pdf
 * primitives (Document/Page/View/Text/Link) are STRING host types, so we recurse into
 * their children; our own pure presentational sub-components (PaymentTerms,
 * StandardTerms, MilestoneRow, …) are FUNCTION types, so we invoke them to reach the
 * text they emit (they use no hooks/context, so a plain call is safe).
 */
function collectText(node: React.ReactNode): string {
  if (typeof node === 'string') return node;
  if (typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(collectText).join('');
  if (typeof node === 'object' && node !== null && 'type' in node && 'props' in node) {
    const el = node as { type: unknown; props: { children?: React.ReactNode } };
    if (typeof el.type === 'function') {
      const renderComponent = el.type as (props: unknown) => React.ReactNode;
      return collectText(renderComponent(el.props));
    }
    return collectText(el.props.children);
  }
  return '';
}

describe('ProposalPdfDocument — money-safety at the mapping boundary (BAL-385)', () => {
  it('consumes a client-audience doc with the fee/expert-quote structurally absent', () => {
    const doc = clientDoc();

    // The marked-up client figures — never the raw expert quote.
    expect(doc.priceCents).toBe(125_000);
    expect(doc.milestones[0]?.valueCents).toBe(75_000);

    // The fee/margin breakdown and the fee rate can never reach the template.
    expect(doc.adminPricing).toBeUndefined();
    expect(Object.keys(doc)).not.toContain('adminPricing');
    expect(doc).not.toHaveProperty('baloFeeBps');

    // Sanity: the same proposal at the admin audience WOULD carry the fee — proof the
    // difference is the audience argument, and the PDF is built with `client`.
    const adminView = hydrateReviewDoc(makeProposal(), makeRelationship(), {
      audience: 'admin',
      milestones: [makeMilestone()],
      installments: [makeInstallment()],
      documents: [makeDocument()],
      clauses: [],
      clientCompanyName: 'Northwind Industrial',
    });
    expect(adminView.adminPricing?.baloFeeBps).toBe(2500);
  });

  it('renders "{name} @ {org}" prepared-by when an org name is supplied, plain name otherwise', () => {
    // Structural (no render): the doc carries only the person; the org is a separate prop.
    const doc = clientDoc();
    expect(doc.expert.name).toBe('Dana Okafor');
    // A React element is produced for both org / no-org cases without throwing.
    expect(
      ProposalPdfDocument({
        doc,
        title: 'CRM Cleanup',
        clientCompanyName: 'Northwind Industrial',
        preparedByOrgName: 'CloudPeak',
        generatedAtIso: NOW.toISOString(),
        projectTermsUrl: PROJECT_TERMS_URL,
      })
    ).toBeTruthy();
    expect(
      ProposalPdfDocument({
        doc,
        title: 'CRM Cleanup',
        clientCompanyName: 'Northwind Industrial',
        preparedByOrgName: null,
        generatedAtIso: NOW.toISOString(),
        projectTermsUrl: PROJECT_TERMS_URL,
      })
    ).toBeTruthy();
  });
});

describe('ProposalPdfDocument — render smoke', () => {
  it('renders a Fixed-price proposal to a non-empty PDF buffer (Geist embedded)', async () => {
    const buffer = await renderProposalPdfToBuffer({
      doc: clientDoc(),
      title: 'CRM Cleanup',
      clientCompanyName: 'Northwind Industrial',
      preparedByOrgName: 'CloudPeak',
      generatedAtIso: '2026-07-15T00:00:00.000Z',
      projectTermsUrl: PROJECT_TERMS_URL,
    });
    expect(buffer.byteLength).toBeGreaterThan(1000);
    expect(buffer.subarray(0, 5).toString('latin1')).toBe('%PDF-');
    // Each weight carries its own PostScript name; a shared one makes the renderer reuse one face.
    const fonts = new Set(
      [...buffer.toString('latin1').matchAll(/\/BaseFont \/[A-Z]{6}\+(Geist-\w+)/g)].map(
        (m) => m[1]
      )
    );
    expect(fonts.size).toBeGreaterThan(1);
  });

  it('renders a T&M proposal with clauses and null timeframe without throwing', async () => {
    const doc = clientDoc(
      {
        pricingMethod: 'tm',
        depositCents: 20_000,
        rateCents: 30_000,
        cadence: 'monthly',
        timeframeWeeks: null,
      },
      {
        clauses: [
          makeClause('assumption', 'Sandbox access by kickoff', 0),
          makeClause('exclusion', 'Data migration is out of scope.', 0),
          makeClause('additional_term', 'One revision round per milestone', 0),
        ],
      }
    );
    const buffer = await renderProposalPdfToBuffer({
      doc,
      title: 'Ongoing Support',
      clientCompanyName: 'your company',
      preparedByOrgName: null,
      generatedAtIso: '2026-07-15T00:00:00.000Z',
      projectTermsUrl: PROJECT_TERMS_URL,
    });
    expect(buffer.subarray(0, 5).toString('latin1')).toBe('%PDF-');
  });

  /**
   * The summary-box value cell is clamped with `maxLines: 1` + `textOverflow: 'ellipsis'`
   * (BAL-392). This proves the clamp survives real layout at the pinned react-pdf version
   * with an over-long installment label and an em-dash timeline.
   */
  it('renders a summary box with an over-long payment label and no timeframe', async () => {
    const buffer = await renderProposalPdfToBuffer({
      doc: clientDoc(
        { timeframeWeeks: null },
        { installments: [makeInstallment({ label: 'On contract signature', pct: 30 })] }
      ),
      title: 'CRM Cleanup',
      clientCompanyName: 'Northwind Industrial',
      preparedByOrgName: 'CloudPeak',
      generatedAtIso: '2026-07-15T00:00:00.000Z',
      projectTermsUrl: PROJECT_TERMS_URL,
    });
    expect(buffer.subarray(0, 5).toString('latin1')).toBe('%PDF-');
  });
});

describe('ProposalPdfDocument — conditional branches', () => {
  function renderTree(doc: ReturnType<typeof clientDoc>): string {
    return collectText(
      ProposalPdfDocument({
        doc,
        title: 'CRM Cleanup',
        clientCompanyName: 'Northwind Industrial',
        preparedByOrgName: 'CloudPeak',
        generatedAtIso: NOW.toISOString(),
        projectTermsUrl: PROJECT_TERMS_URL,
      })
    );
  }

  describe('the tax preview (BAL-712)', () => {
    const APPLIES: CompanyTaxBasis = {
      state: 'applies',
      countryCode: 'AU',
      label: 'GST',
      rateBps: 1000,
    };
    const NONE: CompanyTaxBasis = {
      state: 'none',
      countryCode: 'NZ',
      label: 'GST',
      note: 'No GST applies to this export.',
    };

    // Quote 100_000 @ 2500 bps → client price 125_000 (A$1,250); 10% is A$125; total A$1,375.
    it('prints the strip rows and fine print under the total, and + GST on the amount', () => {
      const text = renderTree(clientDoc({}, {}, APPLIES));

      expect(text).toContain('A$1,250 + GST');
      expect(text).toContain('GST (10%)A$125');
      expect(text).toContain('Total including GSTA$1,375');
      expect(text).toContain(
        'Worked out for a company in Australia. Confirmed when you add billing details.'
      );
    });

    it('puts + GST on each installment and the invoice note under the schedule', () => {
      const text = renderTree(
        clientDoc(
          {},
          {
            installments: [
              makeInstallment({ label: 'Upfront', pct: 40 }),
              makeInstallment({ id: 'inst-2', label: 'Final', pct: 60 }),
            ],
          },
          APPLIES
        )
      );

      expect(text).toContain('Upfront — A$500 + GST');
      expect(text).toContain('Final — A$750 + GST');
      expect(text).toContain('Each invoice adds GST at 10%.');
    });

    it('puts + GST on the T&M deposit, rate and estimate, and says GST is added to each invoice', () => {
      const text = renderTree(
        clientDoc({ pricingMethod: 'tm', depositCents: 20_000, rateCents: 30_000 }, {}, APPLIES)
      );

      expect(text).toContain('A$250 + GST deposit on acceptance');
      expect(text).toContain('A$375/hr + GST');
      expect(text).toContain('A$1,250 + GST is an estimate, not a cap.');
      expect(text).toContain('Estimated total including GSTabout A$1,375');
      expect(text).toContain('GST is added to each invoice.');
    });

    it('prints a zero-rate rule note then the total, with no suffix or invoice note', () => {
      const text = renderTree(clientDoc({}, {}, NONE));

      expect(text).toContain('No GST applies to this export.');
      expect(text).toContain('TotalA$1,250');
      expect(text).not.toContain('+ GST');
      expect(text).not.toContain('Each invoice adds');
    });

    it('prints only the billing-details sentence when the country is unknown', () => {
      const text = renderTree(clientDoc({}, {}, { state: 'unknown' }));

      expect(text).toContain('Any tax is confirmed when billing details are added.');
      expect(text).not.toContain("Add your company's country");
      expect(text).not.toContain('Worked out for a company');
    });

    it('prints nothing for no_rule', () => {
      const text = renderTree(clientDoc());

      expect(text).not.toContain('GST');
      expect(text).not.toContain('Worked out for a company');
    });

    it('renders the taxed document to a real PDF', async () => {
      const buffer = await renderProposalPdfToBuffer({
        doc: clientDoc({}, {}, APPLIES),
        title: 'CRM Cleanup',
        clientCompanyName: 'Northwind Industrial',
        preparedByOrgName: 'CloudPeak',
        generatedAtIso: NOW.toISOString(),
        projectTermsUrl: PROJECT_TERMS_URL,
      });
      expect(buffer.subarray(0, 5).toString('latin1')).toBe('%PDF-');
    });
  });

  it('prints the full Project T&Cs URL under the standard terms', () => {
    const text = renderTree(clientDoc());
    expect(text).toContain('Read the Project T&Cs at');
    expect(text).toContain(PROJECT_TERMS_URL);
  });

  it('renders an italic overview without throwing (no italic Geist face is registered)', async () => {
    const buffer = await renderProposalPdfToBuffer({
      doc: clientDoc({ overview: '<p>An <em>emphasised</em> word in the overview.</p>' }),
      title: 'CRM Cleanup',
      clientCompanyName: 'Northwind Industrial',
      preparedByOrgName: 'CloudPeak',
      generatedAtIso: NOW.toISOString(),
      projectTermsUrl: PROJECT_TERMS_URL,
    });
    expect(buffer.subarray(0, 5).toString('latin1')).toBe('%PDF-');
  });

  it('shows the "revised" version note for version 2', () => {
    const text = renderTree(clientDoc({ version: 2 }));
    // Version > 1 → the "· revised" note (not the bare "Version 2").
    expect(text).toContain('Version 2 · revised');
  });

  it('lists every attachment, whatever its stored kind, with no supplement line', () => {
    const doc = clientDoc(
      {},
      {
        documents: [
          makeDocument({ id: 'ref-1', kind: 'ref', fileName: 'appendix.pdf' }),
          makeDocument({ id: 'terms-1', kind: 'terms', fileName: 'MSA.pdf' }),
        ],
      }
    );
    const text = renderTree(doc);
    expect(text).toContain('ATTACHMENTSappendix.pdfMSA.pdf');
    expect(text).not.toContain('Additional terms attached');
  });

  describe('assumptions, exclusions and terms', () => {
    const clauses = [
      makeClause('assumption', 'Sandbox access by kickoff', 0),
      makeClause('assumption', 'Price list is final', 1),
      makeClause('exclusion', 'Data migration', 0),
      makeClause('additional_term', 'One revision round per milestone', 0),
      makeClause('additional_term', 'Net 14', 1),
    ];

    it('orders the sections: overview, milestones, scope, payment, terms, attachments', () => {
      const text = renderTree(clientDoc({}, { clauses }));
      // `TERMS` alone also matches inside `PAYMENT TERMS`, so match it standing on its own.
      const order = [
        /OVERVIEW/,
        /MILESTONES & DELIVERABLES/,
        /ASSUMPTIONS AND EXCLUSIONS/,
        /PAYMENT TERMS/,
        /(?<!PAYMENT )TERMS/,
        /ATTACHMENTS/,
      ].map((label) => text.search(label));
      expect(order.every((index) => index >= 0)).toBe(true);
      expect([...order].sort((a, b) => a - b)).toEqual(order);
    });

    it('numbers each list from 1, with the text exactly as typed', () => {
      const text = renderTree(clientDoc({}, { clauses }));
      expect(text).toContain(
        'ASSUMPTIONS1.Sandbox access by kickoff2.Price list is finalNOT INCLUDED1.Data migration'
      );
    });

    it('prints markup in a body literally, with no rich-text conversion', () => {
      const text = renderTree(
        clientDoc({}, { clauses: [makeClause('exclusion', '<b>Data</b> & more', 0)] })
      );
      expect(text).toContain('1.<b>Data</b> & more');
    });

    it('omits the section when both lists are empty, even with additional terms', () => {
      const text = renderTree(
        clientDoc({}, { clauses: [makeClause('additional_term', 'Net 14', 0)] })
      );
      expect(text).not.toContain('ASSUMPTIONS AND EXCLUSIONS');
      expect(text).not.toContain('NOT INCLUDED');
      expect(text).toContain('Net 14');
    });

    it('prints Balo’s Project T&Cs, the fixed-price rule and the summary bullets', () => {
      const text = renderTree(clientDoc({}, { clauses }));
      expect(text).toContain('Balo Project T&Cs apply');
      expect(text).toContain('The same terms for every project on Balo.');
      expect(text).toContain(
        'This is a fixed-price project. Any increase in cost is only charged if Northwind Industrial approves it.'
      );
      for (const term of STANDARD_TERMS) expect(text).toContain(term);
      expect(text).not.toContain(BALO_TERMS_PRECEDENCE_SENTENCE);
    });

    it('prints the time-and-materials rule for a T&M proposal', () => {
      const text = renderTree(clientDoc({ pricingMethod: 'tm' }));
      expect(text).toContain(
        "This is a time and materials project. Northwind Industrial is billed for the hours logged each billing period. If a milestone goes over its estimate, Northwind Industrial is told, and raising an estimate needs Northwind Industrial's approval."
      );
    });

    it('prints the expert’s additional terms, numbered, after the additive sentence', () => {
      const text = renderTree(clientDoc({}, { clauses }));
      expect(text).toContain(
        `Dana Okafor’s additional terms${BALO_TERMS_ADDITIVE_SENTENCE}1.One revision round per milestone2.Net 14`
      );
    });

    it('omits the additional-terms block when the expert added none', () => {
      const text = renderTree(clientDoc());
      expect(text).not.toContain('additional terms');
      expect(text).not.toContain(BALO_TERMS_ADDITIVE_SENTENCE);
    });
  });

  it('renders no milestone amount for a null or zero value, and still renders a positive one', () => {
    const doc = clientDoc(
      {},
      {
        milestones: [
          makeMilestone({ id: 'ms-1', title: 'Discovery', valueCents: null }),
          makeMilestone({ id: 'ms-2', title: 'Build', valueCents: 0 }),
          makeMilestone({ id: 'ms-3', title: 'Handover', valueCents: 80_000 }),
        ],
      }
    );
    const text = renderTree(doc);
    expect(text).toContain('1. Discovery');
    expect(text).toContain('2. Build');
    // 80_000 marked up 25% = 100_000 → A$1,000; the null and 0 rows add no amount text.
    expect(text).toContain('3. HandoverA$1,000');
    expect(text).not.toContain('1. DiscoveryA$');
    expect(text).not.toContain('2. BuildA$');
    expect(text).not.toContain('A$0');
  });

  it('renders a full-amount line (not an empty box) for a Fixed proposal with zero installments', () => {
    const doc = clientDoc({}, { installments: [] });
    const text = renderTree(doc);
    // client price = 100_000 marked up 25% = 125_000 → $1,250 (aud, whole).
    expect(doc.installments).toHaveLength(0);
    expect(text).toContain('Full amount:');
    expect(text).toContain('due in full');
    expect(text).toContain('$1,250');
  });

  // ── Summary box (BAL-392) ──────────────────────────────────────────────────────
  //
  // ⚠ `collectText` sees the RAW source strings, so the cell labels assert as
  // sentence-case ('Est. timeline'); both surfaces uppercase them presentationally.
  //
  // ⚠ Each cell's label and value are ADJACENT `Text` siblings, so `collectText`
  // concatenates them. Asserting the pair (`Est. timeline—`) pins a value to ITS OWN
  // cell — a bare `toContain('—')` would also match the installment row's em dash and
  // pass vacuously.

  it('renders all four summary cells, in the reference order', () => {
    const text = renderTree(clientDoc());
    expect(text).toContain('PricingFixed price');
    expect(text).toContain('Est. timeline~8 weeks');
    expect(text).toContain('Payment40% upfront');
    // Bounded on BOTH sides: `Deliverables1 item` alone is a prefix match that the
    // plural `1 items` would also satisfy, so the singular would not be pinned here.
    // DELIVERABLES is the last cell, so its right boundary is the next section label.
    expect(text).toContain('Deliverables1 itemOVERVIEW');
  });

  it('labels the Fixed total row "Total amount" and retires the old banner labels', () => {
    const text = renderTree(clientDoc());
    expect(text).toContain('Total amount');
    // The method moved to the PRICING cell, so the old total label is gone…
    expect(text).not.toContain('FIXED PRICE');
    // …as is the two-item banner's timeframe label.
    expect(text).not.toContain('EST. TIMEFRAME');
  });

  it('keeps the T&M total treatment — "Estimated total" plus the est. suffix', () => {
    const text = renderTree(
      clientDoc({ pricingMethod: 'tm', depositCents: 20_000, rateCents: 30_000 })
    );
    expect(text).toContain('Estimated total');
    expect(text).toContain(' est.');
    // Lower-case `m` in the PRICING cell — and, since BAL-392, in the header pill too.
    expect(text).toContain('PricingTime & materials');
  });

  /**
   * ⚠ THE PILL, NOT THE CELL. The every-page header pill prints on the same document as
   * the SummaryBox, so it reads `pricingMethodLabel` — a client can no longer read
   * `Time & Materials` in the header against `Time & materials` in the box. Capital-M is
   * RETIRED here.
   *
   * Anchoring on the wordmark (`Balo` + pill) and counting occurrences is what makes this
   * fail if the pill is hardcoded back; the cell assertion above would pass either way.
   */
  it('spells the header pill with the canonical lower-case "Time & materials"', () => {
    const text = renderTree(clientDoc({ pricingMethod: 'tm' }));

    expect(text).toContain('BaloTime & materials');
    expect(text.split('Time & materials')).toHaveLength(3); // the pill + the PRICING cell
    expect(text).not.toContain('Time & Materials');
  });

  it('falls back to an em dash in the timeline cell when no timeframe was given', () => {
    expect(renderTree(clientDoc({ timeframeWeeks: null }))).toContain('Est. timeline—');
  });

  it('counts deliverables from the milestone list', () => {
    const three = clientDoc(
      {},
      {
        milestones: [
          makeMilestone({ id: 'ms-1' }),
          makeMilestone({ id: 'ms-2', title: 'Build' }),
          makeMilestone({ id: 'ms-3', title: 'Handover' }),
        ],
      }
    );
    expect(renderTree(three)).toContain('Deliverables3 items');
    expect(renderTree(clientDoc({}, { milestones: [] }))).toContain('Deliverables—');
  });

  it('derives the Fixed payment cell from the first installment', () => {
    // No schedule at all → the price is due in full.
    expect(renderTree(clientDoc({}, { installments: [] }))).toContain('PaymentDue in full');

    // A blank label cannot be composed → the neutral count, pluralised.
    const blank = clientDoc(
      {},
      {
        installments: [
          makeInstallment({ label: '   ' }),
          makeInstallment({ id: 'inst-2', label: 'Final', pct: 60 }),
        ],
      }
    );
    expect(renderTree(blank)).toContain('Payment2 payments');

    // Too long for one line → the count, SINGULARISED for a lone installment. Bounded on
    // both sides by the neighbouring labels: `Payment1 payment` alone is a prefix match
    // that `1 payments` would also satisfy, which would leave the singular unpinned.
    const long = clientDoc(
      {},
      { installments: [makeInstallment({ label: 'On contract signature', pct: 30 })] }
    );
    expect(renderTree(long)).toContain('Payment1 paymentDeliverables');
  });

  it('adapts the T&M payment cell to whichever of deposit / rate exists', () => {
    // All four D5 states — the cell must never assert money is due that isn't.
    const both = clientDoc({ pricingMethod: 'tm', depositCents: 20_000, rateCents: 30_000 });
    expect(renderTree(both)).toContain('PaymentDeposit + rate');

    const rateOnly = clientDoc({ pricingMethod: 'tm', depositCents: null, rateCents: 30_000 });
    expect(renderTree(rateOnly)).toContain('PaymentRate only');

    const depositOnly = clientDoc({ pricingMethod: 'tm', depositCents: 20_000, rateCents: null });
    expect(renderTree(depositOnly)).toContain('PaymentDeposit only');

    // Neither figure given → the same em dash the TIMELINE cell uses for "not specified".
    const neither = clientDoc({ pricingMethod: 'tm', depositCents: null, rateCents: null });
    expect(renderTree(neither)).toContain('Payment—');
  });
});

type PdfStyle = Record<string, unknown>;

function flattenStyle(style: unknown): PdfStyle {
  if (Array.isArray(style)) return Object.assign({}, ...style.map(flattenStyle)) as PdfStyle;
  return typeof style === 'object' && style !== null ? (style as PdfStyle) : {};
}

/** Every Text styled `flex: 1`, with the flexDirection of the View that lays it out. */
function flexTexts(
  node: React.ReactNode,
  direction: unknown = 'column'
): { text: string; direction: unknown }[] {
  if (Array.isArray(node))
    return node.flatMap((child: React.ReactNode) => flexTexts(child, direction));
  if (typeof node !== 'object' || node === null || !('type' in node) || !('props' in node))
    return [];
  const el = node as { type: unknown; props: { children?: React.ReactNode; style?: unknown } };
  if (typeof el.type === 'function') {
    const renderComponent = el.type as (props: unknown) => React.ReactNode;
    return flexTexts(renderComponent(el.props), direction);
  }
  const style = flattenStyle(el.props.style);
  if (el.type === Text) {
    return style.flex === 1 ? [{ text: collectText(el.props.children), direction }] : [];
  }
  const childDirection = el.type === View ? (style.flexDirection ?? 'column') : direction;
  return flexTexts(el.props.children, childDirection);
}

describe('ProposalPdfDocument — layout', () => {
  it('stretches text with flex 1 only inside a row, where it cannot collapse to no height', () => {
    const doc = clientDoc(
      {},
      {
        clauses: [
          makeClause('assumption', 'Sandbox access by kickoff', 0),
          makeClause('exclusion', 'Data migration is out of scope.', 0),
          makeClause('additional_term', 'One revision round per milestone', 0),
        ],
      }
    );
    const texts = flexTexts(
      ProposalPdfDocument({
        doc,
        title: 'CRM Cleanup',
        clientCompanyName: 'Northwind Industrial',
        preparedByOrgName: 'CloudPeak',
        generatedAtIso: NOW.toISOString(),
        projectTermsUrl: PROJECT_TERMS_URL,
      })
    );
    expect(texts.map((t) => t.text)).toContain('One revision round per milestone');
    expect(texts.filter((t) => t.direction !== 'row')).toEqual([]);
  });
});
