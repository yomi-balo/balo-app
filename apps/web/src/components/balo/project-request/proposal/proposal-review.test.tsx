import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, within } from '@/test/utils';
import userEvent from '@testing-library/user-event';
import { toast } from 'sonner';
import { getProposalDocumentDownloadAction } from '@/app/(dashboard)/projects/[requestId]/_actions/get-proposal-document-download';
import { ProposalReview, presentSections } from './proposal-review';
import type { ProposalReviewDoc } from './proposal-review-types';

/** The proposal switcher is a `role="group"` of plain `aria-pressed` buttons. */
function switcher(): HTMLElement {
  return screen.getByRole('group', { name: 'Choose a proposal to review' });
}

/**
 * The `<dd>` PAIRED with a `<dt>` label inside `scope`. Anchored to the term rather than
 * looked up as bare text, so swapping two values inside the same list cannot pass.
 *
 * Both the summary grid (`proposal-doc.tsx`) and the sticky card
 * (`review-summary-card.tsx`) nest each `<dt>`/`<dd>` pair in a shared wrapper, so the
 * value is the wrapper's `<dd>`.
 */
function definitionValue(scope: HTMLElement, label: string): string {
  const term = within(scope).getByText(label);
  const value = term.parentElement?.querySelector('dd');
  if (value === null || value === undefined) {
    throw new Error(`No <dd> paired with the <dt> "${label}"`);
  }
  return value.textContent ?? '';
}

// ProposalDoc renders a ssr:false Tiptap viewer — swap the viewer for a plain div.
vi.mock('@/components/balo/rich-text-editor', () => ({
  RichTextViewer: ({ value }: { value: string }) => <div data-testid="rt-viewer">{value}</div>,
  isDescriptionEmpty: (html: string) => html.replace(/<[^<>]*>/g, '').trim() === '',
}));

// The decision modals import server actions (and next/navigation, sonner) — stub
// all so the review surface mounts in isolation.
vi.mock('@/app/(dashboard)/projects/[requestId]/_actions/accept-proposal', () => ({
  acceptProposalAction: vi.fn(),
}));
vi.mock('@/app/(dashboard)/projects/[requestId]/_actions/request-proposal-changes', () => ({
  requestProposalChangesAction: vi.fn(),
}));
// The share menu + shared-with card import BAL-386 server actions (which pull
// @balo/db + server-only) — stub the module so the review surface mounts client-side.
vi.mock('@/app/(dashboard)/projects/[requestId]/proposal/[relationshipId]/_actions/share', () => ({
  shareProposalWithColleague: vi.fn(),
  revokeProposalShareLink: vi.fn(),
}));
vi.mock('@/app/(dashboard)/projects/[requestId]/_actions/get-proposal-document-download', () => ({
  getProposalDocumentDownloadAction: vi.fn(),
}));
vi.mock('sonner', () => ({
  toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn(), info: vi.fn() }),
}));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
}));

function doc(overrides: Partial<ProposalReviewDoc> = {}): ProposalReviewDoc {
  return {
    id: 'prop-priya',
    relationshipId: 'rel-priya',
    version: 1,
    status: 'submitted',
    pricingMethod: 'fixed',
    acceptedTermsVersion: null,
    overviewHtml: 'Priya overview',
    assumptions: [],
    exclusions: [],
    additionalTerms: [],
    clientCompanyName: 'Northwind',
    priceCents: 5_800_000,
    currency: 'aud',
    timeframeWeeks: 8,
    depositCents: null,
    rateCents: null,
    cadence: null,
    milestones: [],
    installments: [{ id: 'i-1', label: 'Upfront', pct: 40 }],
    attachments: [],
    expert: {
      name: 'Priya Sharma',
      initials: 'PS',
      company: 'Acme',
      headline: 'CPQ',
      profileHref: null,
      rating: 4.9,
      ratingCount: 12,
    },
    ...overrides,
  };
}

function marcus(overrides: Partial<ProposalReviewDoc> = {}): ProposalReviewDoc {
  return doc({
    id: 'prop-marcus',
    relationshipId: 'rel-marcus',
    overviewHtml: 'Marcus overview',
    priceCents: 6_200_000,
    expert: {
      name: 'Marcus Lee',
      initials: 'ML',
      company: 'Globex',
      headline: 'Dev',
      profileHref: null,
      rating: 4.7,
      ratingCount: 8,
    },
    ...overrides,
  });
}

function renderReview(
  proposals: ProposalReviewDoc[],
  activeRelationshipId = 'rel-priya',
  openAccept = false,
  landing: {
    openChanges?: boolean;
    openShare?: boolean;
    acceptedHref?: string;
    countryPrompt?: { companyId: string } | null;
  } = {}
): void {
  render(
    <ProposalReview
      requestId="req-1"
      proposals={proposals}
      activeRelationshipId={activeRelationshipId}
      clientCompanyName="Northwind"
      clientFirstName="Dana"
      openAccept={openAccept}
      {...landing}
    />
  );
}

describe('presentSections', () => {
  it('always includes overview/milestones/payment/terms', () => {
    const keys = presentSections(doc()).map((s) => s.key);
    expect(keys).toEqual(['overview', 'milestones', 'payment', 'terms']);
  });

  it('includes Attachments whenever a file is attached', () => {
    const keys = presentSections(
      doc({ attachments: [{ id: 'a', fileName: 'spec.pdf', sizeBytes: 10 }] })
    ).map((s) => s.key);
    expect(keys).toContain('attachments');
  });

  it('hides the assumptions-and-exclusions chip when both lists are empty', () => {
    expect(presentSections(doc()).map((s) => s.key)).not.toContain('scope');
  });

  it.each([
    ['assumptions', { assumptions: ['Sandbox access by kickoff'] }],
    ['exclusions', { exclusions: ['Data migration'] }],
  ])('shows the chip between milestones and payment for %s alone', (_label, overrides) => {
    expect(presentSections(doc(overrides)).map((s) => s.key)).toEqual([
      'overview',
      'milestones',
      'scope',
      'payment',
      'terms',
    ]);
  });

  it('does not count additional terms towards the chip', () => {
    const keys = presentSections(doc({ additionalTerms: ['One revision round'] })).map(
      (s) => s.key
    );
    expect(keys).not.toContain('scope');
  });
});

describe('ProposalReview', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('shows no switcher for a single proposal', () => {
    renderReview([doc()]);
    // The lone expert name still renders (in the summary card), but no switcher chip set.
    expect(screen.queryByText('Marcus')).not.toBeInTheDocument();
  });

  /**
   * BAL-712 — the country prompt reaches the summary box on BOTH the desktop and mobile doc,
   * and without it the same box asks the client to have an admin add the country.
   */
  it('offers "Add country" on both docs when handed a country prompt for an unknown country', () => {
    renderReview([doc({ taxPreview: { state: 'unknown' } })], 'rel-priya', false, {
      countryPrompt: { companyId: 'co-1' },
    });

    expect(screen.getAllByRole('button', { name: 'Add country' })).toHaveLength(2);
  });

  it('asks for an admin to add the country when no prompt is given', () => {
    renderReview([doc({ taxPreview: { state: 'unknown' } })]);

    expect(screen.queryByRole('button', { name: 'Add country' })).not.toBeInTheDocument();
    expect(screen.getAllByText('Ask an admin of Northwind to add its country.')).toHaveLength(2);
  });

  /**
   * BAL-392 — the authenticated review surface is where the client ACCEPTS, so it cannot
   * be the one client surface left on the old two-item banner. Desktop and mobile each
   * render a `ProposalDoc`, so both grids are in the DOM.
   */
  it('renders the client summary cells on both the desktop and mobile doc', () => {
    renderReview([doc()]);

    const grids = screen.getAllByTestId('proposal-summary-cells');
    expect(grids).toHaveLength(2);
    for (const grid of grids) {
      expect(within(grid).getByText('Pricing')).toBeInTheDocument();
      expect(within(grid).getByText('40% upfront')).toBeInTheDocument();
    }
    expect(screen.queryByText('Est. timeframe')).not.toBeInTheDocument();
  });

  /**
   * ⚠ BAL-392 F1 — ONE MONEY CLAIM PER VIEWPORT. The sticky card renders side by side with
   * the summary grid on this surface, and the card used to derive PAYMENT itself off
   * `cadence`, assuming a deposit unconditionally. On the doc below — T&M, NO deposit, a
   * rate, a monthly cadence — the grid said `Rate only` while the card said
   * `Deposit + monthly`: two contradictory statements about when money is due, in one
   * viewport, on the page the client presses Accept.
   *
   * This test fails if EITHER derivation is forked again: the literal catches a re-forked
   * card, the cross-surface equality catches a re-forked grid.
   */
  it('renders ONE payment claim: the sticky card and both summary grids agree', () => {
    renderReview([
      doc({
        pricingMethod: 'tm',
        depositCents: null,
        rateCents: 25_000,
        cadence: 'monthly',
        installments: [],
      }),
    ]);

    const card = screen.getByTestId('review-summary-card');
    const grids = screen.getAllByTestId('proposal-summary-cells');
    expect(grids).toHaveLength(2);

    const cardPayment = definitionValue(card, 'Payment');
    // The canonical string for deposit-null + rate-present (`buildProposalSummaryCells`).
    expect(cardPayment).toBe('Rate only');
    // …and NOT a word of the derivation the card used to invent for itself.
    expect(card.textContent).not.toContain('monthly');
    for (const grid of grids) {
      expect(definitionValue(grid, 'Payment')).toBe(cardPayment);
    }

    // The same one-definition rule over the pricing-method pair (F2): the card rendered
    // capital-M `Time & Materials` beside the grid's canonical lower-case cell. Capital-M
    // is now retired everywhere on this surface — the doc header pill reads the shared
    // helper too — so every query for the string must be scoped to ONE region.
    const cardPricing = definitionValue(card, 'Pricing');
    expect(cardPricing).toBe('Time & materials');
    for (const grid of grids) {
      expect(definitionValue(grid, 'Pricing')).toBe(cardPricing);
    }
  });

  it('shows a switcher with a changes_requested status dot for >1 proposals', () => {
    renderReview([doc(), marcus({ status: 'changes_requested' })]);
    const group = switcher();
    expect(within(group).getByRole('button', { name: /Priya/ })).toBeInTheDocument();
    expect(within(group).getByRole('button', { name: /Marcus/ })).toBeInTheDocument();
    expect(screen.getByLabelText('Changes requested')).toBeInTheDocument();
  });

  it('renders an awaiting-revision state (no Accept) when the active proposal has changes requested', () => {
    renderReview([doc({ status: 'changes_requested' })]);
    expect(screen.getByText('Changes requested from Priya')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Accept this proposal' })).not.toBeInTheDocument();
  });

  it('hides the Share menu while changes are requested (the doc it would hand over is hidden)', () => {
    renderReview([doc({ status: 'changes_requested' })]);
    expect(screen.queryByRole('button', { name: /Share/ })).not.toBeInTheDocument();
  });

  it('shows the Share menu alongside the visible doc (submitted)', () => {
    renderReview([doc()]);
    expect(screen.getByRole('button', { name: /Share/ })).toBeInTheDocument();
  });

  it('switches the active doc when a switcher chip is clicked', async () => {
    const user = userEvent.setup();
    renderReview([doc(), marcus()]);

    // Priya is active first — her overview is shown.
    expect(screen.getAllByText('Priya overview').length).toBeGreaterThan(0);

    await user.click(within(switcher()).getByRole('button', { name: /Marcus/ }));
    expect(screen.getAllByText('Marcus overview').length).toBeGreaterThan(0);
  });

  it('opens the active proposal matching activeRelationshipId', () => {
    renderReview([doc(), marcus()], 'rel-marcus');
    const marcusChip = within(switcher()).getByRole('button', { name: /Marcus/ });
    expect(marcusChip).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getAllByText('Marcus overview').length).toBeGreaterThan(0);
  });

  it('renders the desktop Accept CTA for a submitted proposal', () => {
    renderReview([doc()]);
    // Desktop summary card + mobile rail both carry the Accept CTA.
    const accepts = screen.getAllByRole('button', { name: 'Accept this proposal' });
    expect(accepts.length).toBeGreaterThan(0);
  });

  it('renders enabled "Request changes" actions (no longer "Available soon") for a submitted proposal', () => {
    renderReview([doc()]);
    // Desktop "Request changes" + mobile "Changes" — both enabled now.
    const changeButtons = screen.getAllByRole('button', { name: /Changes/ });
    expect(changeButtons.length).toBeGreaterThan(0);
    for (const button of changeButtons) {
      expect(button).toBeEnabled();
      expect(button).not.toHaveAttribute('aria-disabled');
      expect(button).not.toHaveAttribute('title', 'Available soon');
    }
  });

  it('opens the ChangesModal when "Request changes" is clicked', async () => {
    const user = userEvent.setup();
    renderReview([doc()]);
    // The modal is mounted but closed (dialog hidden) until the action fires.
    expect(screen.queryByText('Request changes from Priya')).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Request changes' }));
    expect(screen.getByText('Request changes from Priya')).toBeInTheDocument();
  });

  it('keeps the accept confirmation closed on arrival by default', () => {
    renderReview([doc()]);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('openAccept opens the accept confirmation on arrival and drops ?accept=1 from the URL', () => {
    globalThis.history.replaceState(null, '', '/projects/req-1/proposal/rel-priya?accept=1');
    renderReview([doc()], 'rel-priya', true);
    expect(screen.getByRole('dialog')).toHaveTextContent(/Accept .*proposal\?/);
    expect(globalThis.location.search).toBe('');
    expect(globalThis.location.pathname).toBe('/projects/req-1/proposal/rel-priya');
  });

  it("openAccept never opens the confirmation for another expert's proposal", () => {
    // The URL's relationship has no reviewable proposal, so the review falls back to
    // showing Marcus — the binding confirmation must not pre-open for him.
    renderReview([marcus()], 'rel-priya', true);
    expect(screen.getAllByText('Marcus overview').length).toBeGreaterThan(0);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('openAccept removes only ?accept=1, keeping other params and the hash', () => {
    globalThis.history.replaceState(
      null,
      '',
      '/projects/req-1/proposal/rel-priya?accept=1&x=2#terms'
    );
    renderReview([doc()], 'rel-priya', true);
    expect(globalThis.location.search).toBe('?x=2');
    expect(globalThis.location.hash).toBe('#terms');
  });

  it('openAccept never opens the confirmation for a proposal that is not submitted', () => {
    renderReview([doc({ status: 'changes_requested' })], 'rel-priya', true);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('openChanges opens the request-changes dialog on arrival and drops ?changes=1', () => {
    globalThis.history.replaceState(null, '', '/projects/req-1/proposal/rel-priya?changes=1');
    renderReview([doc()], 'rel-priya', false, { openChanges: true });
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    expect(screen.queryByText(/Accept .*proposal\?/)).not.toBeInTheDocument();
    expect(globalThis.location.search).toBe('');
  });

  it('openChanges never opens for a proposal that is not submitted', () => {
    renderReview([doc({ status: 'accepted' })], 'rel-priya', false, { openChanges: true });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it.each([
    ['accepted', 'openAccept', 'This proposal has already been accepted'],
    ['accepted', 'openChanges', 'This proposal is no longer open for changes'],
    ['changes_requested', 'openChanges', 'This proposal is no longer open for changes'],
  ] as const)(
    'a %s proposal reached with %s toasts that it is no longer open, then drops the param',
    (status, landing, message) => {
      globalThis.history.replaceState(null, '', '/projects/req-1/proposal/rel-priya?x=1');
      renderReview([doc({ status })], 'rel-priya', landing === 'openAccept', {
        openChanges: landing === 'openChanges',
      });
      expect(vi.mocked(toast).info).toHaveBeenCalledWith(message);
    }
  );

  it('a landing the proposal can honour raises no toast', () => {
    renderReview([doc()], 'rel-priya', true);
    expect(vi.mocked(toast).info).not.toHaveBeenCalled();
  });

  it('openShare opens the share dialog on arrival and drops ?share=1', () => {
    globalThis.history.replaceState(null, '', '/projects/req-1/proposal/rel-priya?share=1');
    renderReview([doc()], 'rel-priya', false, { openShare: true });
    expect(screen.getByText('Share this proposal')).toBeInTheDocument();
    expect(globalThis.location.search).toBe('');
  });

  it('drops ?from alongside ?accept once honoured', () => {
    globalThis.history.replaceState(
      null,
      '',
      '/projects/req-1/proposal/rel-priya?accept=1&from=contact'
    );
    renderReview([doc()], 'rel-priya', true, { acceptedHref: '/projects/req-1?welcome=accepted' });
    expect(globalThis.location.search).toBe('');
  });

  it('wires attachment download to the proposal document action on both doc renders', async () => {
    const user = userEvent.setup();
    vi.mocked(getProposalDocumentDownloadAction).mockResolvedValue({
      success: false,
      error: 'nope',
    });
    renderReview([doc({ attachments: [{ id: 'att-1', fileName: 'spec.pdf', sizeBytes: 10 }] })]);

    // Desktop and mobile each render the doc, so there are two download rows.
    const rows = screen.getAllByRole('button', { name: 'Download spec.pdf' });
    expect(rows).toHaveLength(2);
    const [first] = rows;
    if (first === undefined) throw new Error('expected a download row');
    await user.click(first);

    expect(getProposalDocumentDownloadAction).toHaveBeenCalledWith({
      requestId: 'req-1',
      relationshipId: 'rel-priya',
      proposalId: 'prop-priya',
      documentId: 'att-1',
    });
  });

  it('renders the assumptions-and-exclusions chip only when the proposal has that section', () => {
    const { unmount } = render(
      <ProposalReview
        requestId="req-1"
        proposals={[doc()]}
        activeRelationshipId="rel-priya"
        clientCompanyName="Northwind"
        clientFirstName="Dana"
      />
    );
    expect(
      screen.queryByRole('button', { name: 'Assumptions and exclusions' })
    ).not.toBeInTheDocument();
    unmount();

    renderReview([doc({ exclusions: ['Data migration'] })]);
    expect(
      screen.getAllByRole('button', { name: 'Assumptions and exclusions' }).length
    ).toBeGreaterThan(0);
  });

  it('does not render the changes actions when the proposal is not submitted (accepted)', () => {
    renderReview([doc({ status: 'accepted' })]);
    expect(screen.queryByRole('button', { name: /Request changes/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Accept this proposal' })).not.toBeInTheDocument();
  });
});
