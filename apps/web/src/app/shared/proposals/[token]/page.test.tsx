import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createHash } from 'node:crypto';
import { render, screen } from '@/test/utils';

const TOKEN = 'testtoken-abc-0123456789-ABCDEFGHIJKLMNOPQ';
const TOKEN_HASH = createHash('sha256').update(TOKEN).digest('hex');
const REQUEST_ID = 'a0000000-0000-4000-8000-000000000001';
const REL_ID = 'b0000000-0000-4000-8000-000000000002';
const USER_ID = 'e0000000-0000-4000-8000-000000000005';
const PROPOSAL_ID = 'c0000000-0000-4000-8000-000000000003';
const LINK_ID = 'd0000000-0000-4000-8000-000000000004';

const mockFindLive = vi.fn();
const mockFindRefreshable = vi.fn();
const mockRecordAccess = vi.fn();
const mockFindProposal = vi.fn();
const mockFindRelationship = vi.fn();
const mockFindRequest = vi.fn();
const mockFindDomain = vi.fn();
const mockFindUser = vi.fn();
const mockOrgName = vi.fn();

vi.mock('@balo/db', () => ({
  proposalShareLinksRepository: {
    findLiveByTokenHash: (...a: unknown[]) => mockFindLive(...a),
    findRefreshableContactLink: (...a: unknown[]) => mockFindRefreshable(...a),
    recordAccess: (...a: unknown[]) => mockRecordAccess(...a),
  },
  proposalsRepository: {
    findCurrentByRelationship: (...a: unknown[]) => mockFindProposal(...a),
    findExpertOrgName: (...a: unknown[]) => mockOrgName(...a),
  },
  requestExpertRelationshipsRepository: {
    findById: (...a: unknown[]) => mockFindRelationship(...a),
  },
  projectRequestsRepository: { findByIdWithRelations: (...a: unknown[]) => mockFindRequest(...a) },
  partyDomainsRepository: { findActiveByDomain: (...a: unknown[]) => mockFindDomain(...a) },
  usersRepository: { findById: (...a: unknown[]) => mockFindUser(...a) },
  proposalMilestonesRepository: { listByProposal: vi.fn().mockResolvedValue([]) },
  proposalPaymentInstallmentsRepository: { listByProposal: vi.fn().mockResolvedValue([]) },
  proposalDocumentsRepository: { listByProposal: vi.fn().mockResolvedValue([]) },
  proposalClausesRepository: { listByProposal: vi.fn().mockResolvedValue([]) },
}));

const mockHeaders = vi.fn();
vi.mock('next/headers', () => ({ headers: () => mockHeaders() }));

const mockCheckLimit = vi.fn();
vi.mock('@/lib/rate-limit/memory-window', () => ({
  checkMemoryLimit: (...a: unknown[]) => mockCheckLimit(...a),
}));

const mockHydrate = vi.fn();
let docOverrides: Record<string, unknown> = {};
const mockResolveTaxBasis = vi.fn();
vi.mock('@/lib/tax/company-tax-basis', () => ({
  resolveCompanyTaxBasis: (...a: unknown[]) => mockResolveTaxBasis(...a),
}));
vi.mock('@/lib/project-request/proposal-audience-view', () => ({
  hydrateReviewDoc: (...a: unknown[]) => {
    mockHydrate(...a);
    return {
      id: PROPOSAL_ID,
      version: 3,
      pricingMethod: 'fixed',
      priceCents: 300_000,
      currency: 'aud',
      additionalTerms: ['One round of revisions'],
      expert: { name: 'Priya Nair', company: 'Meridian Consulting' },
      ...docOverrides,
    };
  },
}));

const mockGetCurrentUser = vi.fn();
vi.mock('@/lib/auth/session', () => ({ getCurrentUser: () => mockGetCurrentUser() }));

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock('@sentry/nextjs', () => ({ captureException: vi.fn() }));
const mockRedirect = vi.fn((path: string) => {
  throw new Error(`NEXT_REDIRECT:${path}`);
});
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
  redirect: (path: string) => mockRedirect(path),
}));
vi.mock('@/components/layout/use-logout', () => ({ useLogout: () => vi.fn() }));
vi.mock('./_actions/join-from-proposal', () => ({
  joinCompanyFromProposal: vi.fn(),
  requestToJoinFromProposal: vi.fn(),
}));
vi.mock('./_actions/switch-contact-account', () => ({ switchContactAccount: vi.fn() }));
const mockResolveStanding = vi.fn();
vi.mock('@/lib/proposal-contact/viewer-standing', () => ({
  resolveProposalViewerStanding: (...a: unknown[]) => mockResolveStanding(...a),
}));
vi.mock('./_actions/contact-sign-in', () => ({
  continueSignedInContact: vi.fn(),
  startContactOAuth: vi.fn(),
  sendContactSignInCode: vi.fn(),
  verifyContactSignInCode: vi.fn(),
}));
vi.mock('./_actions/refresh-contact-link', () => ({ requestFreshContactLink: vi.fn() }));

// Prop-capturing (BAL-392): the recipient route is a CLIENT-audience surface, so it must
// opt into the summary cells. Capturing is how that is asserted without rendering the doc.
const mockProposalDocProps = vi.fn();
vi.mock('@/components/balo/project-request/proposal/proposal-doc', () => ({
  ProposalDoc: (props: Readonly<{ showSummaryCells?: boolean; termsViewer?: unknown }>) => {
    mockProposalDocProps(props);
    return <div data-testid="proposal-doc" />;
  },
}));

const mockTrack = vi.fn();
vi.mock('@/lib/analytics/server', async () => {
  const events = await import('@balo/analytics/events');
  return {
    trackServerAndFlush: (...a: unknown[]) => mockTrack(...a),
    PROJECT_SERVER_EVENTS: events.PROJECT_SERVER_EVENTS,
  };
});

const mockReportContactOpen = vi.fn();
vi.mock('@/lib/project-request/proposal/contact-send/report-contact-open', () => ({
  reportContactLinkOpen: (...a: unknown[]) => mockReportContactOpen(...a),
}));

import SharedProposalPage from './page';

function makeParams(
  token = TOKEN,
  search: { continue?: string | string[] } = {}
): {
  params: Promise<{ token: string }>;
  searchParams: Promise<{ continue?: string | string[] }>;
} {
  // params and searchParams are PROMISES (Next 16) — the page MUST await them.
  return { params: Promise.resolve({ token }), searchParams: Promise.resolve(search) };
}

function primeHappyPath(
  overrides: {
    status?: string;
    accessCount?: number;
    acceptedAt?: Date | null;
    isContactLink?: boolean;
  } = {}
): void {
  mockCheckLimit.mockReturnValue(true);
  mockResolveTaxBasis.mockResolvedValue({ state: 'unknown' });
  mockGetCurrentUser.mockResolvedValue(null);
  mockFindRefreshable.mockResolvedValue(undefined);
  mockHeaders.mockResolvedValue(new Headers({ 'x-forwarded-for': '1.2.3.4' }));
  mockFindLive.mockResolvedValue({
    id: LINK_ID,
    relationshipId: REL_ID,
    createdByUserId: USER_ID,
    recipientEmail: 'alex@northwind.com',
    recipientFirstName: 'Alex',
    tokenHash: TOKEN_HASH,
    accessCount: overrides.accessCount ?? 0,
    isContactLink: overrides.isContactLink ?? false,
    expiresAt: new Date('2026-08-13T00:00:00Z'),
  });
  // `recordAccess` returns the NEW count: the stored count plus this open.
  mockRecordAccess.mockResolvedValue((overrides.accessCount ?? 0) + 1);
  mockFindProposal.mockResolvedValue({
    id: PROPOSAL_ID,
    status: overrides.status ?? 'submitted',
    version: 3,
    acceptedAt: overrides.acceptedAt ?? null,
  });
  mockFindRelationship.mockResolvedValue({ id: REL_ID, projectRequestId: REQUEST_ID });
  mockFindRequest.mockResolvedValue({
    id: REQUEST_ID,
    title: 'Salesforce CPQ',
    companyId: 'company-1',
    company: { id: 'company-1', name: 'Acme Industrial' },
    relationships: [{ id: REL_ID }],
  });
  mockFindUser.mockResolvedValue({ firstName: 'Dana', lastName: 'Okafor', email: 'dana@acme.com' });
  mockOrgName.mockResolvedValue('Meridian Consulting');
  mockFindDomain.mockResolvedValue({ partyType: 'company', partyId: 'company-1' });
}

type ServerComponent = (props: Record<string, unknown>) => Promise<React.JSX.Element>;

/** React cannot render an async server component in jsdom, so await it the way the server does. */
async function resolveAsyncRoot(element: React.JSX.Element): Promise<React.JSX.Element> {
  const type = element.type as unknown;
  if (typeof type === 'function' && type.constructor.name === 'AsyncFunction') {
    return resolveAsyncRoot(
      await (type as ServerComponent)(element.props as Record<string, unknown>)
    );
  }
  return element;
}

async function renderPage(params = makeParams()): Promise<void> {
  render(await resolveAsyncRoot(await SharedProposalPage(params)));
}

describe('SharedProposalPage', () => {
  beforeEach(() => vi.clearAllMocks());

  it('renders the active proposal with provenance, doc, Join CTA, and footer', async () => {
    primeHappyPath();
    await renderPage();

    expect(
      screen.getByText('Shared with you by Dana Okafor at Acme Industrial')
    ).toBeInTheDocument();
    expect(screen.getByTestId('proposal-doc')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Join Acme Industrial on Balo' })).toBeInTheDocument();
    expect(screen.getByText(/This link works until 13 August 2026/)).toBeInTheDocument();
    expect(mockTrack).toHaveBeenCalledWith('project_proposal_share_opened', {
      share_link_id: LINK_ID,
      first_open: true,
      distinct_id: `share_${LINK_ID}`,
    });
    // BAL-392 — the recipient is the CLIENT audience, so the summary cells are on.
    expect(mockProposalDocProps).toHaveBeenCalledWith(
      expect.objectContaining({
        showSummaryCells: true,
        termsViewer: { surface: 'shared', lens: 'anonymous' },
      })
    );
    // Access is stamped once the proposal is confirmed renderable.
    expect(mockRecordAccess).toHaveBeenCalledWith(LINK_ID);
  });

  it("hydrates the client doc with the request company's live tax basis", async () => {
    primeHappyPath();
    mockResolveTaxBasis.mockResolvedValue({
      state: 'applies',
      countryCode: 'AU',
      label: 'GST',
      rateBps: 1000,
    });
    await renderPage();

    expect(mockResolveTaxBasis).toHaveBeenCalledWith('company-1');
    expect(mockHydrate).toHaveBeenCalledWith(
      expect.anything(),
      expect.anything(),
      expect.objectContaining({
        audience: 'client',
        taxBasis: { state: 'applies', countryCode: 'AU', label: 'GST', rateBps: 1000 },
      })
    );
  });

  it('never offers the add-country prompt on the shared page', async () => {
    primeHappyPath();
    await renderPage();

    const props = mockProposalDocProps.mock.calls[0]?.[0] as Record<string, unknown>;
    expect(props.countryPrompt ?? null).toBeNull();
  });

  it('reports the open to the contact-open alert with the new count, the link row and the request', async () => {
    primeHappyPath();
    await renderPage();
    expect(mockReportContactOpen).toHaveBeenCalledTimes(1);
    expect(mockReportContactOpen).toHaveBeenCalledWith({
      link: expect.objectContaining({ id: LINK_ID, relationshipId: REL_ID }),
      accessCount: 1,
      request: expect.objectContaining({ id: REQUEST_ID }),
    });
  });

  it('does not hold the render on the open report', async () => {
    primeHappyPath();
    mockReportContactOpen.mockReturnValue(new Promise(() => undefined));
    await renderPage();
    expect(screen.getByTestId('proposal-doc')).toBeInTheDocument();
  });

  it('says a Balo staffer sent the contact link, never a colleague at the client company', async () => {
    primeHappyPath({ isContactLink: true });
    mockFindUser.mockResolvedValue({
      firstName: 'Alex',
      lastName: 'Rivera',
      email: 'alex@balo.expert',
    });
    await renderPage();

    expect(screen.getByText('Alex Rivera @ Balo sent you this proposal')).toBeInTheDocument();
    expect(screen.queryByText(/Shared with you by/)).not.toBeInTheDocument();
    expect(screen.getByText(/sent you this proposal/).textContent).not.toContain('Acme');
  });

  it("falls back to Balo when the contact link's sender row is gone", async () => {
    primeHappyPath({ isContactLink: true });
    mockFindUser.mockResolvedValue(undefined);
    await renderPage();
    expect(screen.getByText('Balo sent you this proposal')).toBeInTheDocument();
  });

  it('passes a repeat open through with its higher count', async () => {
    primeHappyPath({ accessCount: 4 });
    await renderPage();
    expect(mockReportContactOpen).toHaveBeenCalledWith(expect.objectContaining({ accessCount: 5 }));
  });

  it('shows the accepted banner', async () => {
    primeHappyPath({ status: 'accepted', acceptedAt: new Date('2026-07-12T00:00:00Z') });
    await renderPage();
    expect(
      screen.getByText('This proposal was accepted by Acme Industrial on 12 July 2026.')
    ).toBeInTheDocument();
  });

  it('shows the withdrawn banner (expert org) and suppresses the Join CTA', async () => {
    primeHappyPath({ status: 'withdrawn' });
    await renderPage();
    expect(screen.getByText(/withdrawn by Meridian Consulting/)).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /Join/ })).not.toBeInTheDocument();
  });

  it('falls back to a neutral expert-side label (never the client company) when the expert org is null', async () => {
    primeHappyPath({ status: 'withdrawn' });
    mockOrgName.mockResolvedValue(null);
    await renderPage();
    expect(screen.getByText(/withdrawn by the expert/)).toBeInTheDocument();
    expect(screen.queryByText(/withdrawn by Acme Industrial/)).not.toBeInTheDocument();
  });

  it('hides the Join CTA when the recipient domain does not match the client company', async () => {
    primeHappyPath();
    mockFindDomain.mockResolvedValue({ partyType: 'company', partyId: 'someone-else' });
    await renderPage();
    expect(screen.queryByRole('link', { name: /Join/ })).not.toBeInTheDocument();
  });

  it('records first_open=false when the link was already opened', async () => {
    primeHappyPath({ accessCount: 4 });
    await renderPage();
    expect(mockTrack).toHaveBeenCalledWith(
      'project_proposal_share_opened',
      expect.objectContaining({ first_open: false })
    );
  });

  it('renders the generic inactive card on a token miss (no leak)', async () => {
    primeHappyPath();
    mockFindLive.mockResolvedValue(undefined);
    await renderPage();
    expect(screen.getByText("This link isn't active")).toBeInTheDocument();
    expect(screen.queryByTestId('proposal-doc')).not.toBeInTheDocument();
  });

  it('renders the inactive card on a token-hash mismatch', async () => {
    primeHappyPath();
    mockFindLive.mockResolvedValue({
      id: LINK_ID,
      relationshipId: REL_ID,
      createdByUserId: USER_ID,
      recipientEmail: 'alex@northwind.com',
      tokenHash: createHash('sha256').update('different').digest('hex'),
      accessCount: 0,
      expiresAt: new Date('2026-08-13T00:00:00Z'),
    });
    await renderPage();
    expect(screen.getByText("This link isn't active")).toBeInTheDocument();
  });

  it('renders the inactive card for a draft/no-current proposal', async () => {
    primeHappyPath({ status: 'draft' });
    await renderPage();
    expect(screen.getByText("This link isn't active")).toBeInTheDocument();
    // A non-renderable proposal must NOT stamp access or consume first-open — the
    // access is stamped only after the renderability guard (BAL-386 S3).
    expect(mockRecordAccess).not.toHaveBeenCalled();
    expect(mockTrack).not.toHaveBeenCalled();
    expect(mockReportContactOpen).not.toHaveBeenCalled();
  });

  it('does NOT stamp access or emit the opened event when a post-guard lookup is anomalous', async () => {
    // The proposal is renderable, but a data anomaly makes the relationship lookup
    // return undefined → LinkNotActive. Access must NOT be stamped and the opened
    // event must NOT fire, so a later real open still reports first_open truthfully.
    primeHappyPath();
    mockFindRelationship.mockResolvedValue(undefined);
    await renderPage();
    expect(screen.getByText("This link isn't active")).toBeInTheDocument();
    expect(mockRecordAccess).not.toHaveBeenCalled();
    expect(mockTrack).not.toHaveBeenCalled();
  });

  it('rate-limits to the inactive card WITHOUT looking up the token', async () => {
    primeHappyPath();
    mockCheckLimit.mockReturnValue(false);
    await renderPage();
    expect(screen.getByText("This link isn't active")).toBeInTheDocument();
    expect(mockFindLive).not.toHaveBeenCalled();
  });

  describe('contact link (BAL-695)', () => {
    it('renders the document and the four actions with no session', async () => {
      primeHappyPath({ isContactLink: true });
      await renderPage();

      expect(screen.getByTestId('proposal-doc')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Accept proposal' })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Ask for changes' })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Message Priya' })).toBeInTheDocument();
      expect(
        screen.getByRole('button', { name: 'Book a free call with Priya' })
      ).toBeInTheDocument();
      expect(screen.getByText("You're reading version 3 without signing in.")).toBeInTheDocument();
      expect(screen.getByRole('link', { name: 'Download PDF' })).toHaveAttribute(
        'href',
        `/shared/proposals/${TOKEN}/pdf`
      );
    });

    it('does not show the colleague Join CTA, nor look up the domain', async () => {
      primeHappyPath({ isContactLink: true });
      await renderPage();
      expect(screen.queryByRole('link', { name: /Join/ })).not.toBeInTheDocument();
      expect(mockFindDomain).not.toHaveBeenCalled();
    });

    it('drops the signed-out footer line once the contact has a session', async () => {
      primeHappyPath({ isContactLink: true });
      mockGetCurrentUser.mockResolvedValue({ id: USER_ID });
      await renderPage();
      expect(screen.queryByText(/without signing in/)).not.toBeInTheDocument();
      expect(screen.getByText(/This link works until 13 August 2026/)).toBeInTheDocument();
    });

    it('offers no actions once the proposal is accepted', async () => {
      primeHappyPath({ isContactLink: true, status: 'accepted', acceptedAt: new Date() });
      await renderPage();
      expect(screen.queryByRole('button', { name: 'Accept proposal' })).not.toBeInTheDocument();
      expect(screen.getByText(/This proposal was accepted by Acme Industrial/)).toBeInTheDocument();
    });

    it('stamps access and reports the open as for any link', async () => {
      primeHappyPath({ isContactLink: true });
      await renderPage();
      expect(mockRecordAccess).toHaveBeenCalledWith(LINK_ID);
      expect(mockReportContactOpen).toHaveBeenCalledTimes(1);
    });

    describe("the accept dialog's opening line (BAL-712)", () => {
      const APPLIES = {
        state: 'applies',
        label: 'GST',
        rateBps: 1000,
        countryCode: 'AU',
        taxCents: 30_000,
        totalCents: 330_000,
      };
      const openAccept = async (overrides: Record<string, unknown>): Promise<void> => {
        docOverrides = overrides;
        primeHappyPath({ isContactLink: true });
        await renderPage(makeParams(TOKEN, { continue: 'accept' }));
      };
      afterEach(() => {
        docOverrides = {};
      });

      it('adds the tax label to a fixed price when a tax applies', async () => {
        await openAccept({ taxPreview: APPLIES });
        expect(screen.getByText(/^A\$3,000 \+ GST, fixed price, with /)).toBeInTheDocument();
      });

      it('reads "est." before the tax label on a time-and-materials price', async () => {
        await openAccept({ pricingMethod: 'tm', taxPreview: APPLIES });
        expect(screen.getByText(/^A\$3,000 est\. \+ GST, /)).toBeInTheDocument();
      });

      it.each([
        ['none', { state: 'none', label: 'GST', note: null, countryCode: 'NZ' }],
        ['unknown', { state: 'unknown' }],
        ['no_rule', { state: 'no_rule', countryCode: 'ZZ' }],
        ['absent', undefined],
      ])('adds nothing when the preview is %s', async (_name, taxPreview) => {
        await openAccept({ taxPreview });
        expect(screen.getByText(/^A\$3,000, fixed price, with /)).toBeInTheDocument();
        expect(screen.queryByText(/\+ GST/)).not.toBeInTheDocument();
      });
    });

    it('leaves the colleague view unchanged: no actions, the old footer', async () => {
      primeHappyPath({ isContactLink: false });
      await renderPage();
      expect(screen.queryByRole('button', { name: 'Accept proposal' })).not.toBeInTheDocument();
      expect(screen.queryByRole('link', { name: 'Download PDF' })).not.toBeInTheDocument();
    });
  });

  describe('standing screens (BAL-696)', () => {
    const VIEWER = {
      id: USER_ID,
      email: 'jo@acme.com',
      onboardingCompleted: true,
    };

    function primeViewer(standing: unknown): void {
      primeHappyPath({ isContactLink: true });
      mockGetCurrentUser.mockResolvedValue(VIEWER);
      mockResolveStanding.mockResolvedValue(standing);
    }

    it('shows the outsider screen for a signed-in non-colleague who came to act', async () => {
      primeViewer({ kind: 'outsider' });
      await renderPage(makeParams(TOKEN, { continue: 'accept' }));

      expect(
        screen.getByRole('heading', { name: 'This proposal is for Acme Industrial' })
      ).toBeInTheDocument();
      expect(screen.queryByTestId('proposal-doc')).not.toBeInTheDocument();
      expect(mockResolveStanding).toHaveBeenCalledWith(VIEWER, {
        recipientEmail: 'alex@northwind.com',
        companyId: 'company-1',
      });
    });

    it('shows the colleague screen with the contact first name from the link', async () => {
      primeViewer({ kind: 'colleague', mode: 'auto', pendingRequest: false });
      await renderPage(makeParams(TOKEN, { continue: 'accept' }));

      expect(
        screen.getByRole('heading', { name: 'Join Acme Industrial to accept' })
      ).toBeInTheDocument();
      expect(screen.getAllByText(/Alex/).length).toBeGreaterThan(0);
    });

    it('renders the proposal without ?continue, whoever is signed in', async () => {
      primeViewer({ kind: 'outsider' });
      await renderPage();

      expect(screen.getByTestId('proposal-doc')).toBeInTheDocument();
      expect(mockResolveStanding).not.toHaveBeenCalled();
    });

    it('ignores a ?continue that is not a landing', async () => {
      primeViewer({ kind: 'outsider' });
      await renderPage(makeParams(TOKEN, { continue: 'steal' }));

      expect(screen.getByTestId('proposal-doc')).toBeInTheDocument();
      expect(mockResolveStanding).not.toHaveBeenCalled();
    });

    it('renders the proposal for the bound address or a member', async () => {
      primeViewer({ kind: 'contact' });
      await renderPage(makeParams(TOKEN, { continue: 'accept' }));

      expect(screen.getByTestId('proposal-doc')).toBeInTheDocument();
    });

    it('sends a colleague who has not onboarded through onboarding, carrying the action', async () => {
      primeViewer({ kind: 'needs_onboarding' });

      await expect(renderPage(makeParams(TOKEN, { continue: 'accept' }))).rejects.toThrow(
        /NEXT_REDIRECT:\/onboarding\?returnTo=/
      );
      expect(mockRedirect.mock.calls[0]?.[0]).toContain(
        encodeURIComponent(`/shared/proposals/${TOKEN}?continue=accept`)
      );
    });

    it('falls back to the proposal when the standing cannot be read', async () => {
      primeHappyPath({ isContactLink: true });
      mockGetCurrentUser.mockResolvedValue(VIEWER);
      mockResolveStanding.mockRejectedValue(new Error('db down'));
      await renderPage(makeParams(TOKEN, { continue: 'accept' }));

      expect(screen.getByTestId('proposal-doc')).toBeInTheDocument();
    });

    it('opens the sign-in for the chosen action when signed out', async () => {
      primeHappyPath({ isContactLink: true });
      await renderPage(makeParams(TOKEN, { continue: 'accept' }));

      expect(screen.getByRole('dialog')).toBeInTheDocument();
      expect(mockResolveStanding).not.toHaveBeenCalled();
    });
  });

  describe('lapsed contact link', () => {
    it('offers a fresh link, showing only the masked address', async () => {
      primeHappyPath();
      mockFindLive.mockResolvedValue(undefined);
      mockFindRefreshable.mockResolvedValue({ recipientEmail: 'sam@harbourline.com' });
      await renderPage();

      expect(
        screen.getByRole('heading', { name: 'This link has stopped working' })
      ).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Email me a fresh link' })).toBeInTheDocument();
      expect(screen.queryByText(/sam@harbourline\.com/)).not.toBeInTheDocument();
      expect(mockFindRefreshable).toHaveBeenCalledWith(TOKEN_HASH);
      expect(mockRecordAccess).not.toHaveBeenCalled();
    });

    it('shows the plain inactive card when the link is not refreshable', async () => {
      primeHappyPath();
      mockFindLive.mockResolvedValue(undefined);
      await renderPage();
      expect(screen.getByText("This link isn't active")).toBeInTheDocument();
      expect(
        screen.queryByRole('button', { name: 'Email me a fresh link' })
      ).not.toBeInTheDocument();
    });

    it('degrades to the plain inactive card when the lapsed lookup fails', async () => {
      primeHappyPath();
      mockFindLive.mockResolvedValue(undefined);
      mockFindRefreshable.mockRejectedValue(new Error('db down'));
      await renderPage();
      expect(screen.getByText("This link isn't active")).toBeInTheDocument();
    });

    it('does not look up a lapsed link on a hash mismatch', async () => {
      primeHappyPath();
      mockFindLive.mockResolvedValue({
        id: LINK_ID,
        relationshipId: REL_ID,
        createdByUserId: USER_ID,
        recipientEmail: 'alex@northwind.com',
        tokenHash: createHash('sha256').update('different').digest('hex'),
        accessCount: 0,
        expiresAt: new Date('2026-08-13T00:00:00Z'),
      });
      await renderPage();
      expect(mockFindRefreshable).not.toHaveBeenCalled();
    });
  });
});
