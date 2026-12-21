import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@/test/utils';
import type {
  ProjectRequestWithRelations,
  Proposal,
  ProposalMilestone,
  ProposalPaymentInstallment,
  ProposalDocument,
  ProposalClause,
} from '@balo/db';
import type { SessionUser } from '@/lib/auth/session';

// `proposal-composer-state` (reached through the real module graph) is pure; the
// composer + review + submitted views are stubbed below so we assert the props
// the page hands them, not their (separately-tested) internals.
vi.mock('server-only', () => ({}));

// ── Seams the page composes (mirrors the BAL-247/251 RSC page-test precedent) ──
const {
  mockFindByIdWithRelations,
  mockFindCurrentByRelationship,
  mockListMilestones,
  mockListInstallments,
  mockListDocuments,
  mockListClauses,
  mockListChangeRequests,
  mockGetCurrentUser,
  mockNotFound,
  mockRedirect,
  mockResolveRequestLens,
  mockLogWarn,
  mockLogError,
  mockLoadDraftGeneration,
  mockFindPublicUsernames,
  mockListActiveShareLinks,
  mockLoadSendToClientCard,
  mockResolveTaxBasis,
  mockHasCapability,
  mockResolveRequester,
  mockCompanyAwaitsClaim,
} = vi.hoisted(() => ({
  mockFindByIdWithRelations: vi.fn(),
  mockFindCurrentByRelationship: vi.fn(),
  mockListMilestones: vi.fn(),
  mockListInstallments: vi.fn(),
  mockListDocuments: vi.fn(),
  mockListClauses: vi.fn(),
  mockListChangeRequests: vi.fn(),
  mockResolveRequester: vi.fn(),
  mockCompanyAwaitsClaim: vi.fn(),
  mockGetCurrentUser: vi.fn(),
  // notFound()/redirect() must THROW so control flow stops, exactly like Next.
  mockNotFound: vi.fn(() => {
    throw new Error('NEXT_NOT_FOUND');
  }),
  mockRedirect: vi.fn(() => {
    throw new Error('NEXT_REDIRECT');
  }),
  mockResolveRequestLens: vi.fn(),
  mockLogWarn: vi.fn(),
  mockLogError: vi.fn(),
  mockLoadDraftGeneration: vi.fn(),
  mockFindPublicUsernames: vi.fn(),
  mockListActiveShareLinks: vi.fn(),
  mockLoadSendToClientCard: vi.fn(),
  mockResolveTaxBasis: vi.fn(),
  mockHasCapability: vi.fn(),
}));

vi.mock('@balo/db', () => ({
  expertsRepository: { findPublicUsernamesByProfileIds: mockFindPublicUsernames },
  projectRequestsRepository: { findByIdWithRelations: mockFindByIdWithRelations },
  proposalsRepository: { findCurrentByRelationship: mockFindCurrentByRelationship },
  proposalMilestonesRepository: { listByProposal: mockListMilestones },
  proposalPaymentInstallmentsRepository: { listByProposal: mockListInstallments },
  proposalDocumentsRepository: { listByProposal: mockListDocuments },
  proposalClausesRepository: { listByProposal: mockListClauses },
  proposalChangeRequestsRepository: { listByProposal: mockListChangeRequests },
  proposalShareLinksRepository: { listActiveByRelationship: mockListActiveShareLinks },
}));
vi.mock('@/lib/project-request/proposal/proposal-draft-view', () => ({
  loadProposalDraftGenerationView: (...args: unknown[]) => mockLoadDraftGeneration(...args),
}));
vi.mock('@/lib/project-request/proposal/contact-send/load-send-to-client-card', () => ({
  loadSendToClientCard: (...args: unknown[]) => mockLoadSendToClientCard(...args),
}));
vi.mock('@/components/balo/project-request/proposal/send-to-client/send-to-client-card', () => ({
  SendToClientCard: ({ view }: { view: { relationshipId: string } }) => (
    <div data-testid="send-card-stub">{view.relationshipId}</div>
  ),
  SendToClientCardUnavailable: () => <div data-testid="send-card-unavailable-stub" />,
}));
vi.mock('@/lib/auth/session', () => ({ getCurrentUser: mockGetCurrentUser }));
vi.mock('@/lib/tax/company-tax-basis', () => ({
  resolveCompanyTaxBasis: (...args: unknown[]) => mockResolveTaxBasis(...args),
}));
vi.mock('@/lib/authz', () => ({
  hasCapability: (...args: unknown[]) => mockHasCapability(...args),
  CAPABILITIES: { MANAGE_BILLING: 'manage_billing' },
}));
vi.mock('next/navigation', () => ({
  notFound: mockNotFound,
  redirect: mockRedirect,
  useRouter: () => ({ push: vi.fn() }),
}));
vi.mock('@/lib/logging', () => ({ log: { warn: mockLogWarn, error: mockLogError } }));
vi.mock('@/lib/client-setup/company-awaiting-claim', () => ({
  companyAwaitsClaim: (...args: unknown[]) => mockCompanyAwaitsClaim(...args),
}));
vi.mock('@/lib/project-request/change-request-requester', () => ({
  resolveChangeRequester: (...args: unknown[]) => mockResolveRequester(...args),
}));
vi.mock('@/lib/project-request/resolve-request-lens-server', () => ({
  resolveRequestLens: (...args: unknown[]) => mockResolveRequestLens(...args),
}));

// Stub the three leaf surfaces so we assert the *props* the loader serialises,
// never their own (separately-tested) internals.
const mockComposer = vi.hoisted(() => vi.fn());
const mockReview = vi.hoisted(() => vi.fn());
const mockSubmitted = vi.hoisted(() => vi.fn());
vi.mock('@/components/balo/project-request/proposal/proposal-composer', () => ({
  ProposalComposer: (props: { header: React.ReactNode }) => {
    mockComposer(props);
    return <div data-testid="composer-stub">{props.header}</div>;
  },
}));
const mockSent = vi.hoisted(() => vi.fn());
vi.mock('@/components/balo/project-request/proposal/proposal-sent', () => ({
  ProposalSent: (props: unknown) => {
    mockSent(props);
    return <div data-testid="sent-stub" />;
  },
}));
vi.mock('@/components/balo/project-request/proposal/proposal-review', () => ({
  ProposalReview: (props: unknown) => {
    mockReview(props);
    return <div data-testid="review-stub" />;
  },
}));
vi.mock('@/components/balo/project-request/proposal/submitted-view', () => ({
  SubmittedView: (props: unknown) => {
    mockSubmitted(props);
    return <div data-testid="submitted-stub" />;
  },
}));

import ProposalComposerPage from './page';

const REQUEST_ID = 'req-1';
const RELATIONSHIP_ID = 'rel-1';
const OTHER_RELATIONSHIP_ID = 'rel-2';
const COMPANY_ID = 'company-1';
const EXPERT_PROFILE_ID = 'expert-1';
const PROPOSAL_ID = 'prop-1';
const REQUEST_TITLE = 'CPQ implementation';

/** A hydrated relationship row as `findByIdWithRelations` shapes it. */
function relationship(
  overrides: Partial<ProjectRequestWithRelations['relationships'][number]> = {}
): ProjectRequestWithRelations['relationships'][number] {
  return {
    id: RELATIONSHIP_ID,
    expertProfileId: EXPERT_PROFILE_ID,
    status: 'proposal_requested',
    expertProfile: {
      id: EXPERT_PROFILE_ID,
      user: { id: 'user-expert', firstName: 'Priya', lastName: 'Nair' },
    },
    ...overrides,
  } as ProjectRequestWithRelations['relationships'][number];
}

function request(
  overrides: Partial<ProjectRequestWithRelations> = {}
): ProjectRequestWithRelations {
  return {
    id: REQUEST_ID,
    companyId: COMPANY_ID,
    expertProfileId: null,
    createdByUserId: 'user-client',
    sendTo: 'match',
    status: 'proposal_requested',
    source: 'manual',
    title: REQUEST_TITLE,
    description: '<p>Brief</p>',
    budgetMinCents: null,
    budgetMaxCents: null,
    budgetCurrency: 'aud',
    timeline: null,
    createdAt: new Date('2025-01-01T00:00:00Z'),
    updatedAt: new Date('2025-01-01T00:00:00Z'),
    company: { id: COMPANY_ID, name: 'Northwind Industrial' },
    createdByUser: {
      id: 'user-client',
      firstName: 'Dana',
      lastName: 'Whitfield',
      email: 'dana@northwind.test',
    },
    tags: [],
    products: [],
    documents: [],
    relationships: [relationship()],
    ...overrides,
  } as ProjectRequestWithRelations;
}

function user(overrides: Partial<SessionUser> = {}): SessionUser {
  return {
    id: 'user-expert',
    email: 'expert@example.com',
    firstName: 'Priya',
    lastName: 'Nair',
    avatarUrl: null,
    activeMode: 'expert',
    onboardingCompleted: true,
    platformRole: 'user',
    companyId: 'company-2',
    companyName: null,
    companyRole: null,
    expertProfileId: EXPERT_PROFILE_ID,
    ...overrides,
  } as SessionUser;
}

/** The expert lens that opens the composer / submitted view. */
function expertCtx(relationshipId: string | null = RELATIONSHIP_ID): unknown {
  return {
    lens: 'expert',
    archetype: 'participant',
    isOwner: false,
    isInvitedExpert: true,
    relationshipId,
    canSeeContact: true,
  };
}

/** The client lens (owns the request). */
function clientCtx(): unknown {
  return {
    lens: 'client',
    archetype: 'participant',
    isOwner: true,
    isInvitedExpert: false,
    relationshipId: null,
    canSeeContact: false,
  };
}

/** The admin observer lens. */
function adminCtx(): unknown {
  return {
    lens: 'admin',
    archetype: 'observer',
    isOwner: false,
    isInvitedExpert: false,
    relationshipId: null,
    canSeeContact: true,
  };
}

function draft(overrides: Partial<Proposal> = {}): Proposal {
  return {
    id: PROPOSAL_ID,
    relationshipId: RELATIONSHIP_ID,
    version: 1,
    status: 'submitted',
    pricingMethod: 'fixed',
    overview: '<p>Overview</p>',
    priceCents: 1_200_000,
    currency: 'aud',
    baloFeeBps: 2500,
    timeframeWeeks: 6,
    depositCents: null,
    rateCents: null,
    cadence: null,
    ...overrides,
  } as Proposal;
}

function milestone(overrides: Partial<ProposalMilestone> = {}): ProposalMilestone {
  return {
    id: 'ms-1',
    proposalId: PROPOSAL_ID,
    title: 'Discovery',
    descriptionHtml: '<p>Map current state</p>',
    acceptanceCriteria: 'Signed off',
    valueCents: 500_000,
    ...overrides,
  } as ProposalMilestone;
}

function installment(
  overrides: Partial<ProposalPaymentInstallment> = {}
): ProposalPaymentInstallment {
  return {
    id: 'in-1',
    proposalId: PROPOSAL_ID,
    label: 'Upfront',
    pct: 30,
    ...overrides,
  } as ProposalPaymentInstallment;
}

function clause(kind: ProposalClause['kind'], body: string, sortOrder = 0): ProposalClause {
  return {
    id: `clause-${kind}-${sortOrder}`,
    proposalId: PROPOSAL_ID,
    kind,
    sortOrder,
    body,
  } as ProposalClause;
}

function document(overrides: Partial<ProposalDocument> = {}): ProposalDocument {
  return {
    id: 'doc-1',
    proposalId: PROPOSAL_ID,
    kind: 'ref',
    fileName: 'case-study.pdf',
    contentType: 'application/pdf',
    sizeBytes: 1024,
    uploadedByUserId: 'user-expert',
    createdAt: new Date('2025-02-01T00:00:00Z'),
    ...overrides,
  } as ProposalDocument;
}

async function renderPage(
  ids: {
    requestId?: string;
    relationshipId?: string;
    sent?: string | string[];
    accept?: string | string[];
    changes?: string | string[];
    share?: string | string[];
    from?: string | string[];
  } = {}
): Promise<void> {
  const ui = await ProposalComposerPage({
    params: Promise.resolve({
      requestId: ids.requestId ?? REQUEST_ID,
      relationshipId: ids.relationshipId ?? RELATIONSHIP_ID,
    }),
    searchParams: Promise.resolve({
      ...(ids.sent === undefined ? {} : { sent: ids.sent }),
      ...(ids.accept === undefined ? {} : { accept: ids.accept }),
      ...(ids.changes === undefined ? {} : { changes: ids.changes }),
      ...(ids.share === undefined ? {} : { share: ids.share }),
      ...(ids.from === undefined ? {} : { from: ids.from }),
    }),
  });
  render(ui);
}

/** Seed the child-load mocks (used by every review/submitted branch). */
function seedChildren(): void {
  mockListMilestones.mockResolvedValue([milestone()]);
  mockListInstallments.mockResolvedValue([
    installment({ id: 'in-1', label: 'Upfront', pct: 30 }),
    installment({ id: 'in-2', label: 'On delivery', pct: 70 }),
  ]);
  mockListDocuments.mockResolvedValue([document()]);
}

beforeEach(() => {
  vi.clearAllMocks();
  mockListClauses.mockResolvedValue([]);
  mockListChangeRequests.mockResolvedValue([]);
  mockCompanyAwaitsClaim.mockResolvedValue(false);
  mockResolveRequester.mockResolvedValue({
    firstName: 'Dana',
    raisedByBalo: false,
    label: 'Dana @ Northwind Industrial',
  });
  mockFindPublicUsernames.mockResolvedValue(new Map());
  mockListActiveShareLinks.mockResolvedValue([]);
  mockLoadSendToClientCard.mockResolvedValue(null);
  mockResolveTaxBasis.mockResolvedValue({ state: 'no_rule' });
  mockHasCapability.mockResolvedValue(false);
  mockNotFound.mockImplementation(() => {
    throw new Error('NEXT_NOT_FOUND');
  });
  mockRedirect.mockImplementation(() => {
    throw new Error('NEXT_REDIRECT');
  });
});

describe('ProposalSurfacePage (RSC) — auth + dispatch gating', () => {
  it('redirects to /login when there is no current user', async () => {
    mockGetCurrentUser.mockResolvedValue(null);
    await expect(renderPage()).rejects.toThrow('NEXT_REDIRECT');
    expect(mockRedirect).toHaveBeenCalledWith('/login');
    expect(mockFindByIdWithRelations).not.toHaveBeenCalled();
  });

  it('logs an error and rethrows (to error.tsx) when the request load throws', async () => {
    mockGetCurrentUser.mockResolvedValue(user());
    mockFindByIdWithRelations.mockRejectedValue(new Error('db down'));

    await expect(renderPage()).rejects.toThrow('db down');
    expect(mockLogError).toHaveBeenCalledWith(
      'Failed to load request for proposal surface',
      expect.objectContaining({ requestId: REQUEST_ID, relationshipId: RELATIONSHIP_ID })
    );
    expect(mockNotFound).not.toHaveBeenCalled();
  });

  it('calls notFound() when the request is missing', async () => {
    mockGetCurrentUser.mockResolvedValue(user());
    mockFindByIdWithRelations.mockResolvedValue(undefined);
    await expect(renderPage()).rejects.toThrow('NEXT_NOT_FOUND');
    expect(mockNotFound).toHaveBeenCalledTimes(1);
  });

  it('redirects when the viewer is unauthorised (resolveRequestLens → null)', async () => {
    mockGetCurrentUser.mockResolvedValue(user());
    mockFindByIdWithRelations.mockResolvedValue(request());
    mockResolveRequestLens.mockReturnValue(null);

    await expect(renderPage()).rejects.toThrow('NEXT_REDIRECT');
    expect(mockRedirect).toHaveBeenCalledWith(`/projects/${REQUEST_ID}`);
    expect(mockFindCurrentByRelationship).not.toHaveBeenCalled();
  });

  it('redirects when the relationship is missing from the request', async () => {
    mockGetCurrentUser.mockResolvedValue(user());
    mockFindByIdWithRelations.mockResolvedValue(request({ relationships: [] }));
    mockResolveRequestLens.mockReturnValue(expertCtx(RELATIONSHIP_ID));

    await expect(renderPage()).rejects.toThrow('NEXT_REDIRECT');
    expect(mockRedirect).toHaveBeenCalledWith(`/projects/${REQUEST_ID}`);
    expect(mockFindCurrentByRelationship).not.toHaveBeenCalled();
  });
});

describe('ProposalSurfacePage (RSC) — expert composer branch', () => {
  beforeEach(() => {
    mockLoadDraftGeneration.mockReset();
    mockLoadDraftGeneration.mockResolvedValue({ status: 'none' });
  });

  it('loads the AI draft generation view when no proposal exists yet', async () => {
    mockGetCurrentUser.mockResolvedValue(user());
    mockFindByIdWithRelations.mockResolvedValue(request());
    mockResolveRequestLens.mockReturnValue(expertCtx(RELATIONSHIP_ID));
    mockFindCurrentByRelationship.mockResolvedValue(undefined);
    mockListMilestones.mockResolvedValue([]);
    mockListInstallments.mockResolvedValue([]);
    mockListDocuments.mockResolvedValue([]);
    const generation = { status: 'pending', generationId: 'gen-1' };
    mockLoadDraftGeneration.mockResolvedValue(generation);

    await renderPage();

    expect(mockLoadDraftGeneration).toHaveBeenCalledWith(RELATIONSHIP_ID);
    const props = mockComposer.mock.calls[0]?.[0] as Record<string, unknown>;
    expect(props.draftGeneration).toEqual(generation);
  });

  it.each([true, false])('passes awaitingClientClaim=%s to the composer', async (awaiting) => {
    mockGetCurrentUser.mockResolvedValue(user());
    mockFindByIdWithRelations.mockResolvedValue(request());
    mockResolveRequestLens.mockReturnValue(expertCtx(RELATIONSHIP_ID));
    mockFindCurrentByRelationship.mockResolvedValue(undefined);
    mockListMilestones.mockResolvedValue([]);
    mockListInstallments.mockResolvedValue([]);
    mockListDocuments.mockResolvedValue([]);
    mockCompanyAwaitsClaim.mockResolvedValue(awaiting);

    await renderPage();

    const props = mockComposer.mock.calls[0]?.[0] as Record<string, unknown>;
    expect(props.awaitingClientClaim).toBe(awaiting);
  });

  it('offers no AI draft to an agency owner/admin covering for the expert', async () => {
    mockGetCurrentUser.mockResolvedValue(user());
    mockFindByIdWithRelations.mockResolvedValue(request());
    mockResolveRequestLens.mockReturnValue({
      ...(expertCtx(RELATIONSHIP_ID) as Record<string, unknown>),
      isInvitedExpert: false,
    });
    mockFindCurrentByRelationship.mockResolvedValue(undefined);
    mockListMilestones.mockResolvedValue([]);
    mockListInstallments.mockResolvedValue([]);
    mockListDocuments.mockResolvedValue([]);

    await renderPage();

    expect(mockLoadDraftGeneration).not.toHaveBeenCalled();
    const props = mockComposer.mock.calls[0]?.[0] as Record<string, unknown>;
    expect(props.draftGeneration).toBeNull();
  });

  it('passes no draft generation once a proposal exists and never loads one', async () => {
    mockGetCurrentUser.mockResolvedValue(user());
    mockFindByIdWithRelations.mockResolvedValue(request());
    mockResolveRequestLens.mockReturnValue(expertCtx(RELATIONSHIP_ID));
    mockFindCurrentByRelationship.mockResolvedValue(draft({ status: 'draft' }));
    mockListMilestones.mockResolvedValue([milestone()]);
    mockListInstallments.mockResolvedValue([installment()]);
    mockListDocuments.mockResolvedValue([]);

    await renderPage();

    expect(mockLoadDraftGeneration).not.toHaveBeenCalled();
    const props = mockComposer.mock.calls[0]?.[0] as Record<string, unknown>;
    expect(props.draftGeneration).toBeNull();
  });

  it('redirects when the expert is on a DIFFERENT relationship than the URL', async () => {
    mockGetCurrentUser.mockResolvedValue(user());
    mockFindByIdWithRelations.mockResolvedValue(request());
    mockResolveRequestLens.mockReturnValue(expertCtx(OTHER_RELATIONSHIP_ID));

    await expect(renderPage()).rejects.toThrow('NEXT_REDIRECT');
    expect(mockRedirect).toHaveBeenCalledWith(`/projects/${REQUEST_ID}`);
    // Never loads a proposal for a mismatched relationship.
    expect(mockFindCurrentByRelationship).not.toHaveBeenCalled();
  });

  it('redirects when the expert opens a non-(requested/submitted/accepted) relationship', async () => {
    mockGetCurrentUser.mockResolvedValue(user());
    mockFindByIdWithRelations.mockResolvedValue(
      request({ relationships: [relationship({ status: 'eoi_submitted' })] })
    );
    mockResolveRequestLens.mockReturnValue(expertCtx(RELATIONSHIP_ID));

    await expect(renderPage()).rejects.toThrow('NEXT_REDIRECT');
    expect(mockRedirect).toHaveBeenCalledWith(`/projects/${REQUEST_ID}`);
  });

  it('hydrates an existing draft (+ children via Promise.all) and renders the composer', async () => {
    mockGetCurrentUser.mockResolvedValue(user());
    mockFindByIdWithRelations.mockResolvedValue(request());
    mockResolveRequestLens.mockReturnValue(expertCtx(RELATIONSHIP_ID));
    mockFindCurrentByRelationship.mockResolvedValue(draft({ status: 'draft' }));
    mockListMilestones.mockResolvedValue([milestone()]);
    mockListInstallments.mockResolvedValue([
      installment({ label: 'Upfront', pct: 30 }),
      installment({ id: 'in-2', label: 'On delivery', pct: 70 }),
    ]);
    mockListDocuments.mockResolvedValue([document()]);

    await renderPage();

    expect(mockListMilestones).toHaveBeenCalledWith(PROPOSAL_ID);
    expect(mockListInstallments).toHaveBeenCalledWith(PROPOSAL_ID);
    expect(mockListDocuments).toHaveBeenCalledWith(PROPOSAL_ID);

    expect(screen.getByTestId('composer-stub')).toBeInTheDocument();
    expect(screen.getByText(/Back to CPQ implementation/i)).toBeInTheDocument();
    expect(screen.getByText('Northwind Industrial')).toBeInTheDocument();
    expect(screen.getByText(/Proposal for/)).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 1, name: REQUEST_TITLE })).toBeInTheDocument();
    // The draft shell carries neither the version chip nor the revise save note.
    expect(screen.queryByText(/^Version \d+$/)).not.toBeInTheDocument();
    expect(screen.queryByText(/Not saved until you resend/i)).not.toBeInTheDocument();

    const props = mockComposer.mock.calls[0]?.[0] as Record<string, unknown>;
    expect(props).toMatchObject({
      requestId: REQUEST_ID,
      relationshipId: RELATIONSHIP_ID,
      clientFirstName: 'Dana',
      clientName: 'Dana Whitfield',
      companyName: 'Northwind Industrial',
      clientCompanyName: 'Northwind Industrial',
      requestTitle: REQUEST_TITLE,
      requestSummary: 'Brief',
      expert: {
        name: 'Priya Nair',
        initials: 'PN',
        company: null,
        headline: null,
        rating: null,
      },
    });
    expect(props.requestDescription).toBeTruthy();
    const initialState = props.initialState as Record<string, unknown>;
    expect(initialState).toMatchObject({
      proposalId: PROPOSAL_ID,
      overview: '<p>Overview</p>',
      pricingMethod: 'fixed',
      timeframeWeeks: 6,
    });
    expect(initialState.milestones as unknown[]).toHaveLength(1);
    expect(initialState.installments as unknown[]).toHaveLength(2);
    expect((initialState.documents as Array<{ fileName: string }>)[0]?.fileName).toBe(
      'case-study.pdf'
    );
  });

  it('hydrates the three clause lists from the draft’s clauses, in order, as keyed rows', async () => {
    mockGetCurrentUser.mockResolvedValue(user());
    mockFindByIdWithRelations.mockResolvedValue(request());
    mockResolveRequestLens.mockReturnValue(expertCtx(RELATIONSHIP_ID));
    mockFindCurrentByRelationship.mockResolvedValue(draft({ status: 'draft' }));
    seedChildren();
    mockListClauses.mockResolvedValue([
      clause('assumption', 'A sandbox is provided', 0),
      clause('assumption', 'Two rounds of review', 1),
      clause('exclusion', 'Data migration', 0),
      clause('additional_term', 'Net 14 days', 0),
    ]);

    await renderPage();

    expect(mockListClauses).toHaveBeenCalledWith(PROPOSAL_ID);
    const props = mockComposer.mock.calls[0]?.[0] as Record<string, unknown>;
    const initialState = props.initialState as Record<string, Array<{ key: string; body: string }>>;
    expect(initialState.assumptions?.map((row) => row.body)).toEqual([
      'A sandbox is provided',
      'Two rounds of review',
    ]);
    expect(initialState.exclusions?.map((row) => row.body)).toEqual(['Data migration']);
    expect(initialState.additionalTerms?.map((row) => row.body)).toEqual(['Net 14 days']);
    const keys = [
      ...(initialState.assumptions ?? []),
      ...(initialState.exclusions ?? []),
      ...(initialState.additionalTerms ?? []),
    ].map((row) => row.key);
    expect(new Set(keys).size).toBe(keys.length);
    expect(keys.every((key) => key.length > 0)).toBe(true);
  });

  it('hydrates three empty lists when the draft has no clauses', async () => {
    mockGetCurrentUser.mockResolvedValue(user());
    mockFindByIdWithRelations.mockResolvedValue(request());
    mockResolveRequestLens.mockReturnValue(expertCtx(RELATIONSHIP_ID));
    mockFindCurrentByRelationship.mockResolvedValue(draft({ status: 'draft' }));
    seedChildren();

    await renderPage();

    const props = mockComposer.mock.calls[0]?.[0] as Record<string, unknown>;
    expect(props.initialState).toMatchObject({
      assumptions: [],
      exclusions: [],
      additionalTerms: [],
    });
  });

  it('reads no clauses when there is no draft yet', async () => {
    mockGetCurrentUser.mockResolvedValue(user());
    mockFindByIdWithRelations.mockResolvedValue(request());
    mockResolveRequestLens.mockReturnValue(expertCtx(RELATIONSHIP_ID));
    mockFindCurrentByRelationship.mockResolvedValue(undefined);
    mockLoadDraftGeneration.mockResolvedValue(null);

    await renderPage();

    expect(mockListClauses).not.toHaveBeenCalled();
    const props = mockComposer.mock.calls[0]?.[0] as Record<string, unknown>;
    expect((props.initialState as Record<string, unknown>).proposalId).toBeNull();
  });

  it('falls back to "the client" when the client has no first name', async () => {
    mockGetCurrentUser.mockResolvedValue(user());
    mockFindByIdWithRelations.mockResolvedValue(
      request({
        createdByUser: {
          id: 'user-client',
          firstName: '   ',
          lastName: 'Whitfield',
          email: 'dana@northwind.test',
        },
      })
    );
    mockResolveRequestLens.mockReturnValue(expertCtx(RELATIONSHIP_ID));
    mockFindCurrentByRelationship.mockResolvedValue(draft({ status: 'draft' }));
    mockListMilestones.mockResolvedValue([]);
    mockListInstallments.mockResolvedValue([]);
    mockListDocuments.mockResolvedValue([]);

    await renderPage();

    const props = mockComposer.mock.calls[0]?.[0] as Record<string, unknown>;
    expect(props.clientFirstName).toBe('the client');
  });

  it('falls back to "the client" for the company and the first name for the full name', async () => {
    mockGetCurrentUser.mockResolvedValue(user());
    mockFindByIdWithRelations.mockResolvedValue(
      request({
        company: undefined,
        createdByUser: { id: 'user-client', firstName: 'Dana', lastName: null, email: 'd@x.test' },
      })
    );
    mockResolveRequestLens.mockReturnValue(expertCtx(RELATIONSHIP_ID));
    mockFindCurrentByRelationship.mockResolvedValue(undefined);

    await renderPage();

    const props = mockComposer.mock.calls[0]?.[0] as Record<string, unknown>;
    expect(props.companyName).toBe('the client');
    expect(props.clientCompanyName).toBeNull();
    expect(props.clientName).toBe('Dana');
    expect(screen.getByText('the client')).toBeInTheDocument();
  });

  it('enables "Price each milestone" for a draft with a positive milestone amount', async () => {
    mockGetCurrentUser.mockResolvedValue(user());
    mockFindByIdWithRelations.mockResolvedValue(request());
    mockResolveRequestLens.mockReturnValue(expertCtx(RELATIONSHIP_ID));
    mockFindCurrentByRelationship.mockResolvedValue(draft({ status: 'draft' }));
    mockListMilestones.mockResolvedValue([milestone({ valueCents: 500_000 })]);
    mockListInstallments.mockResolvedValue([]);
    mockListDocuments.mockResolvedValue([]);

    await renderPage();

    const props = mockComposer.mock.calls[0]?.[0] as Record<string, unknown>;
    const initialState = props.initialState as {
      milestonePricingEnabled: boolean;
      milestones: Array<{ valueCents: number | null }>;
    };
    expect(initialState.milestonePricingEnabled).toBe(true);
    expect(initialState.milestones[0]?.valueCents).toBe(500_000);
  });

  it('hydrates a zero-seeded draft with the switch off and the amounts null', async () => {
    mockGetCurrentUser.mockResolvedValue(user());
    mockFindByIdWithRelations.mockResolvedValue(request());
    mockResolveRequestLens.mockReturnValue(expertCtx(RELATIONSHIP_ID));
    mockFindCurrentByRelationship.mockResolvedValue(draft({ status: 'draft' }));
    mockListMilestones.mockResolvedValue([
      milestone({ id: 'ms-1', valueCents: 0 }),
      milestone({ id: 'ms-2', valueCents: 0 }),
    ]);
    mockListInstallments.mockResolvedValue([]);
    mockListDocuments.mockResolvedValue([]);

    await renderPage();

    const props = mockComposer.mock.calls[0]?.[0] as Record<string, unknown>;
    const initialState = props.initialState as {
      milestonePricingEnabled: boolean;
      milestones: Array<{ valueCents: number | null }>;
    };
    expect(initialState.milestonePricingEnabled).toBe(false);
    expect(initialState.milestones.map((m) => m.valueCents)).toEqual([null, null]);
  });

  it('skips the child loads entirely when no draft exists yet (empty initial state)', async () => {
    mockGetCurrentUser.mockResolvedValue(user());
    mockFindByIdWithRelations.mockResolvedValue(request());
    mockResolveRequestLens.mockReturnValue(expertCtx(RELATIONSHIP_ID));
    mockFindCurrentByRelationship.mockResolvedValue(undefined);

    await renderPage();

    expect(mockListMilestones).not.toHaveBeenCalled();
    expect(mockListInstallments).not.toHaveBeenCalled();
    expect(mockListDocuments).not.toHaveBeenCalled();

    const props = mockComposer.mock.calls[0]?.[0] as Record<string, unknown>;
    const initialState = props.initialState as Record<string, unknown>;
    expect(initialState.proposalId).toBeNull();
    expect(initialState.pricingMethod).toBe('fixed');
    expect(initialState.overview).toBe('');
  });
});

describe('ProposalSurfacePage (RSC) — expert submitted view branch', () => {
  it('renders the SubmittedView (expert lens) once a proposal is submitted', async () => {
    mockGetCurrentUser.mockResolvedValue(user());
    mockFindByIdWithRelations.mockResolvedValue(
      request({ relationships: [relationship({ status: 'proposal_submitted' })] })
    );
    mockResolveRequestLens.mockReturnValue(expertCtx(RELATIONSHIP_ID));
    mockFindCurrentByRelationship.mockResolvedValue(draft({ status: 'submitted' }));
    seedChildren();

    await renderPage();

    expect(screen.getByTestId('submitted-stub')).toBeInTheDocument();
    const props = mockSubmitted.mock.calls[0]?.[0] as Record<string, unknown>;
    expect(props).toMatchObject({ lens: 'expert', clientName: 'Dana', otherProposalCount: 0 });
    const doc = props.doc as Record<string, unknown>;
    expect(doc).toMatchObject({
      id: PROPOSAL_ID,
      relationshipId: RELATIONSHIP_ID,
      status: 'submitted',
      pricingMethod: 'fixed',
      overviewHtml: '<p>Overview</p>',
      priceCents: 1_200_000,
      currency: 'aud',
    });
    // Expert identity derived from the hydrated user; ungiven fields → null.
    expect(doc.expert).toEqual({
      name: 'Priya Nair',
      initials: 'PN',
      company: null,
      headline: null,
      // The expert's own view never links their name.
      profileHref: null,
      rating: null,
    });
    expect(mockFindPublicUsernames).not.toHaveBeenCalled();
    expect(doc.milestones as unknown[]).toHaveLength(1);
    expect(doc.installments as unknown[]).toHaveLength(2);
    expect((doc.attachments as Array<{ fileName: string }>)[0]?.fileName).toBe('case-study.pdf');
    // The attachment carries no `kind`: every live document is an attachment.
    expect((doc.attachments as Array<object>)[0]).not.toHaveProperty('kind');
  });

  it('serialises the clause lists and the client company name onto the doc', async () => {
    mockGetCurrentUser.mockResolvedValue(user());
    mockFindByIdWithRelations.mockResolvedValue(
      request({ relationships: [relationship({ status: 'proposal_submitted' })] })
    );
    mockResolveRequestLens.mockReturnValue(expertCtx(RELATIONSHIP_ID));
    mockFindCurrentByRelationship.mockResolvedValue(draft({ status: 'submitted' }));
    seedChildren();
    mockListClauses.mockResolvedValue([
      clause('assumption', 'A sandbox is provided'),
      clause('exclusion', 'Data migration'),
      clause('additional_term', 'Net 14 days'),
    ]);

    await renderPage();

    const props = mockSubmitted.mock.calls[0]?.[0] as Record<string, unknown>;
    expect(props.doc).toMatchObject({
      assumptions: ['A sandbox is provided'],
      exclusions: ['Data migration'],
      additionalTerms: ['Net 14 days'],
      clientCompanyName: 'Northwind Industrial',
    });
    expect(props.doc).not.toHaveProperty('exclusionsHtml');
  });

  it('counts OTHER submitted/accepted relationships for the "alongside N" framing', async () => {
    mockGetCurrentUser.mockResolvedValue(user());
    mockFindByIdWithRelations.mockResolvedValue(
      request({
        relationships: [
          relationship({ status: 'proposal_submitted' }),
          relationship({ id: OTHER_RELATIONSHIP_ID, status: 'accepted' }),
          relationship({ id: 'rel-3', status: 'eoi_submitted' }),
        ],
      })
    );
    mockResolveRequestLens.mockReturnValue(expertCtx(RELATIONSHIP_ID));
    mockFindCurrentByRelationship.mockResolvedValue(draft({ status: 'submitted' }));
    seedChildren();

    await renderPage();

    const props = mockSubmitted.mock.calls[0]?.[0] as Record<string, unknown>;
    // rel-2 (accepted) counts; rel-3 (eoi_submitted) does not; self excluded.
    expect(props.otherProposalCount).toBe(1);
  });

  it('redirects when the expert relationship is submitted but no current proposal exists', async () => {
    mockGetCurrentUser.mockResolvedValue(user());
    mockFindByIdWithRelations.mockResolvedValue(
      request({ relationships: [relationship({ status: 'proposal_submitted' })] })
    );
    mockResolveRequestLens.mockReturnValue(expertCtx(RELATIONSHIP_ID));
    mockFindCurrentByRelationship.mockResolvedValue(undefined);

    await expect(renderPage()).rejects.toThrow('NEXT_REDIRECT');
    expect(mockRedirect).toHaveBeenCalledWith(`/projects/${REQUEST_ID}`);
  });
});

describe('ProposalSurfacePage (RSC) — in-place sent screen (?sent)', () => {
  function seedSubmitted(version: number): void {
    mockGetCurrentUser.mockResolvedValue(user());
    mockFindByIdWithRelations.mockResolvedValue(
      request({ relationships: [relationship({ status: 'proposal_submitted' })] })
    );
    mockResolveRequestLens.mockReturnValue(expertCtx(RELATIONSHIP_ID));
    mockFindCurrentByRelationship.mockResolvedValue(draft({ status: 'submitted', version }));
    seedChildren();
  }

  it('renders the sent screen, with no header, when ?sent equals the latest version', async () => {
    seedSubmitted(1);

    await renderPage({ sent: '1' });

    expect(screen.getByTestId('sent-stub')).toBeInTheDocument();
    expect(screen.queryByTestId('submitted-stub')).not.toBeInTheDocument();
    expect(screen.queryByRole('heading', { level: 1 })).not.toBeInTheDocument();
    expect(screen.queryByText(/Back to CPQ implementation/i)).not.toBeInTheDocument();
    expect(mockSent.mock.calls[0]?.[0]).toEqual({
      requestId: REQUEST_ID,
      companyName: 'Northwind Industrial',
      clientCompanyName: 'Northwind Industrial',
      clientName: 'Dana Whitfield',
      reviseMode: false,
      version: 1,
      awaitingClientClaim: false,
    });
    expect(mockCompanyAwaitsClaim).toHaveBeenCalledWith(COMPANY_ID);
  });

  it('tells the sent screen the client company is awaiting a claim', async () => {
    seedSubmitted(1);
    mockCompanyAwaitsClaim.mockResolvedValue(true);

    await renderPage({ sent: '1' });

    expect(mockSent.mock.calls[0]?.[0]).toMatchObject({ awaitingClientClaim: true });
  });

  it('passes no company to the person attribution when the request has none', async () => {
    seedSubmitted(1);
    mockFindByIdWithRelations.mockResolvedValue(
      request({
        company: undefined,
        relationships: [relationship({ status: 'proposal_submitted' })],
      })
    );

    await renderPage({ sent: '1' });

    expect(mockSent.mock.calls[0]?.[0]).toMatchObject({
      companyName: 'the client',
      clientCompanyName: null,
    });
  });

  it('falls through to the submitted view when the matching version has been decided', async () => {
    mockGetCurrentUser.mockResolvedValue(user());
    mockFindByIdWithRelations.mockResolvedValue(
      request({ relationships: [relationship({ status: 'accepted' })] })
    );
    mockResolveRequestLens.mockReturnValue(expertCtx(RELATIONSHIP_ID));
    mockFindCurrentByRelationship.mockResolvedValue(draft({ status: 'accepted', version: 1 }));
    seedChildren();

    await renderPage({ sent: '1' });

    expect(screen.getByTestId('submitted-stub')).toBeInTheDocument();
    expect(screen.queryByTestId('sent-stub')).not.toBeInTheDocument();
    expect(mockSent).not.toHaveBeenCalled();
  });

  it('marks a resend (version above 1) as revise mode', async () => {
    seedSubmitted(3);

    await renderPage({ sent: '3' });

    expect(mockSent.mock.calls[0]?.[0]).toMatchObject({ reviseMode: true, version: 3 });
  });

  it.each(['2', '0', '-1', '1.5', 'abc', ''])(
    'ignores a ?sent value (%s) that is not the latest version',
    async (sent) => {
      seedSubmitted(1);

      await renderPage({ sent });

      expect(screen.getByTestId('submitted-stub')).toBeInTheDocument();
      expect(mockSent).not.toHaveBeenCalled();
    }
  );

  it('ignores a repeated ?sent parameter', async () => {
    seedSubmitted(1);

    await renderPage({ sent: ['1', '1'] });

    expect(screen.getByTestId('submitted-stub')).toBeInTheDocument();
    expect(mockSent).not.toHaveBeenCalled();
  });

  it('shows the submitted view when ?sent is absent', async () => {
    seedSubmitted(1);

    await renderPage();

    expect(screen.getByTestId('submitted-stub')).toBeInTheDocument();
    expect(mockSent).not.toHaveBeenCalled();
  });
});

describe('ProposalSurfacePage (RSC) — expert revise composer branch (A6.4)', () => {
  it('prefills the revise composer from the current version’s clauses', async () => {
    mockGetCurrentUser.mockResolvedValue(user());
    mockFindByIdWithRelations.mockResolvedValue(
      request({ relationships: [relationship({ status: 'proposal_submitted' })] })
    );
    mockResolveRequestLens.mockReturnValue(expertCtx(RELATIONSHIP_ID));
    mockFindCurrentByRelationship.mockResolvedValue(
      draft({ status: 'changes_requested', version: 1 })
    );
    seedChildren();
    mockListClauses.mockResolvedValue([
      clause('exclusion', 'Data migration'),
      clause('additional_term', 'Net 14 days'),
    ]);

    await renderPage();

    expect(mockListClauses).toHaveBeenCalledWith(PROPOSAL_ID);
    const props = mockComposer.mock.calls[0]?.[0] as Record<string, unknown>;
    const initialState = props.initialState as Record<string, Array<{ body: string }>>;
    expect(initialState.assumptions).toEqual([]);
    expect(initialState.exclusions?.map((row) => row.body)).toEqual(['Data migration']);
    expect(initialState.additionalTerms?.map((row) => row.body)).toEqual(['Net 14 days']);
  });

  it('renders the composer in REVISE mode when the relationship is submitted but the current proposal is changes_requested', async () => {
    mockGetCurrentUser.mockResolvedValue(user());
    mockFindByIdWithRelations.mockResolvedValue(
      request({ relationships: [relationship({ status: 'proposal_submitted' })] })
    );
    mockResolveRequestLens.mockReturnValue(expertCtx(RELATIONSHIP_ID));
    mockFindCurrentByRelationship.mockResolvedValue(
      draft({ status: 'changes_requested', version: 1 })
    );
    mockListMilestones.mockResolvedValue([milestone()]);
    mockListInstallments.mockResolvedValue([installment()]);
    mockListDocuments.mockResolvedValue([]);
    mockListChangeRequests.mockResolvedValue([
      {
        id: 'cr-1',
        note: 'Lower the price, please.',
        section: 'pricing',
        requestedByUserId: 'client-1',
      },
    ]);

    await renderPage();

    // Loads the latest change-request note against the CURRENT proposal.
    expect(mockListChangeRequests).toHaveBeenCalledWith(PROPOSAL_ID);
    expect(mockCompanyAwaitsClaim).toHaveBeenCalledWith(COMPANY_ID);
    expect(mockLoadDraftGeneration).not.toHaveBeenCalled();
    expect(screen.getByTestId('composer-stub')).toBeInTheDocument();
    // The revise shell: company line, version chip and request title. The save note
    // belongs to the composer's save-status slot, never the server shell.
    expect(screen.getByText('Northwind Industrial')).toBeInTheDocument();
    expect(screen.getByText('Version 2')).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 1, name: REQUEST_TITLE })).toBeInTheDocument();
    expect(screen.queryByText(/Not saved until you resend/i)).not.toBeInTheDocument();

    const props = mockComposer.mock.calls[0]?.[0] as Record<string, unknown>;
    expect(props).toMatchObject({
      requestId: REQUEST_ID,
      relationshipId: RELATIONSHIP_ID,
      clientFirstName: 'Dana',
      fromProposalId: PROPOSAL_ID,
      currentVersion: 1,
      clientName: 'Dana Whitfield',
      companyName: 'Northwind Industrial',
      requestTitle: REQUEST_TITLE,
    });
    expect(props.changeRequest).toEqual({ note: 'Lower the price, please.', section: 'pricing' });
    // Hydrated from the CURRENT (changes_requested) proposal + its children.
    const initialState = props.initialState as Record<string, unknown>;
    expect(initialState).toMatchObject({ proposalId: PROPOSAL_ID, pricingMethod: 'fixed' });
    expect(initialState.milestones as unknown[]).toHaveLength(1);
  });

  it('marks a change request raised by Balo staff so the composer never names the client', async () => {
    mockGetCurrentUser.mockResolvedValue(user());
    mockFindByIdWithRelations.mockResolvedValue(
      request({ relationships: [relationship({ status: 'proposal_submitted' })] })
    );
    mockResolveRequestLens.mockReturnValue(expertCtx(RELATIONSHIP_ID));
    mockFindCurrentByRelationship.mockResolvedValue(
      draft({ status: 'changes_requested', version: 1 })
    );
    mockListMilestones.mockResolvedValue([]);
    mockListInstallments.mockResolvedValue([]);
    mockListDocuments.mockResolvedValue([]);
    mockListChangeRequests.mockResolvedValue([
      { id: 'cr-1', note: 'Lift the price.', section: 'pricing', requestedByUserId: 'staff-1' },
    ]);
    mockResolveRequester.mockResolvedValue({
      firstName: 'Luke',
      raisedByBalo: true,
      label: 'Luke @ Balo',
    });

    await renderPage();

    expect(mockResolveRequester).toHaveBeenCalledWith(
      expect.objectContaining({ requestedByUserId: 'staff-1' })
    );
    const props = mockComposer.mock.calls[0]?.[0] as Record<string, unknown>;
    expect(props.changeRequest).toEqual({
      note: 'Lift the price.',
      section: 'pricing',
      raisedByBalo: { firstName: 'Luke' },
    });
  });

  it('falls back to "Balo" for a staff requester with no first name', async () => {
    mockGetCurrentUser.mockResolvedValue(user());
    mockFindByIdWithRelations.mockResolvedValue(
      request({ relationships: [relationship({ status: 'proposal_submitted' })] })
    );
    mockResolveRequestLens.mockReturnValue(expertCtx(RELATIONSHIP_ID));
    mockFindCurrentByRelationship.mockResolvedValue(draft({ status: 'changes_requested' }));
    mockListMilestones.mockResolvedValue([]);
    mockListInstallments.mockResolvedValue([]);
    mockListDocuments.mockResolvedValue([]);
    mockListChangeRequests.mockResolvedValue([
      { id: 'cr-1', note: 'Lift the price.', section: 'pricing', requestedByUserId: 'staff-1' },
    ]);
    mockResolveRequester.mockResolvedValue({ firstName: '', raisedByBalo: true, label: 'Balo' });

    await renderPage();

    const props = mockComposer.mock.calls[0]?.[0] as Record<string, unknown>;
    expect(props.changeRequest).toMatchObject({ raisedByBalo: { firstName: 'Balo' } });
  });

  it('passes no changeRequest (undefined) when the proposal has no change-request rows', async () => {
    mockGetCurrentUser.mockResolvedValue(user());
    mockFindByIdWithRelations.mockResolvedValue(
      request({ relationships: [relationship({ status: 'proposal_submitted' })] })
    );
    mockResolveRequestLens.mockReturnValue(expertCtx(RELATIONSHIP_ID));
    mockFindCurrentByRelationship.mockResolvedValue(draft({ status: 'changes_requested' }));
    mockListMilestones.mockResolvedValue([]);
    mockListInstallments.mockResolvedValue([]);
    mockListDocuments.mockResolvedValue([]);
    mockListChangeRequests.mockResolvedValue([]);

    await renderPage();

    const props = mockComposer.mock.calls[0]?.[0] as Record<string, unknown>;
    expect(props.changeRequest).toBeUndefined();
  });
});

describe('ProposalSurfacePage (RSC) — client review branch', () => {
  it("asks for the share list without the contact's own link", async () => {
    mockGetCurrentUser.mockResolvedValue(
      user({ platformRole: 'user', expertProfileId: undefined })
    );
    mockFindByIdWithRelations.mockResolvedValue(
      request({ relationships: [relationship({ status: 'proposal_submitted' })] })
    );
    mockResolveRequestLens.mockReturnValue(clientCtx());
    mockFindCurrentByRelationship.mockResolvedValue(draft({ status: 'submitted' }));
    seedChildren();

    await renderPage();

    expect(mockListActiveShareLinks).toHaveBeenCalledWith(RELATIONSHIP_ID, {
      includeContactLinks: false,
    });
  });

  it('renders ProposalReview across every reviewable proposal on the request', async () => {
    mockGetCurrentUser.mockResolvedValue(
      user({ platformRole: 'user', expertProfileId: undefined })
    );
    mockFindByIdWithRelations.mockResolvedValue(
      request({
        relationships: [
          relationship({ status: 'proposal_submitted' }),
          relationship({
            id: OTHER_RELATIONSHIP_ID,
            status: 'proposal_submitted',
            expertProfileId: 'expert-2',
            expertProfile: {
              id: 'expert-2',
              // ⚠ `numeric` ⇒ a STRING off the driver — the fixture mirrors the raw row.
              ratingAverage: null,
              ratingCount: 0,
              user: { id: 'user-expert-2', firstName: 'Sam', lastName: 'Lee' },
            },
          }),
        ] as ProjectRequestWithRelations['relationships'],
      })
    );
    mockResolveRequestLens.mockReturnValue(clientCtx());
    // Both relationships carry a current, reviewable proposal.
    mockFindCurrentByRelationship
      .mockResolvedValueOnce(draft({ status: 'submitted', relationshipId: RELATIONSHIP_ID }))
      .mockResolvedValueOnce(
        draft({ id: 'prop-2', status: 'submitted', relationshipId: OTHER_RELATIONSHIP_ID })
      );
    mockListMilestones.mockResolvedValue([]);
    mockListInstallments.mockResolvedValue([]);
    mockListDocuments.mockResolvedValue([]);
    mockListClauses.mockResolvedValue([clause('assumption', 'A sandbox is provided')]);
    // Only the first expert's public profile resolves.
    mockFindPublicUsernames.mockResolvedValue(new Map([[EXPERT_PROFILE_ID, 'priya-nair']]));

    await renderPage();

    expect(screen.getByTestId('review-stub')).toBeInTheDocument();
    const props = mockReview.mock.calls[0]?.[0] as Record<string, unknown>;
    expect(props).toMatchObject({
      requestId: REQUEST_ID,
      activeRelationshipId: RELATIONSHIP_ID,
      clientCompanyName: 'Northwind Industrial',
      clientFirstName: 'Dana',
    });
    const proposals = props.proposals as Array<{ priceCents: number; adminPricing?: unknown }>;
    expect(proposals).toHaveLength(2);
    // audience='client' → hydrateReviewDoc grosses up: 1_200_000 @ 2500 bps → 1_500_000.
    const [firstDoc] = proposals;
    expect(firstDoc?.priceCents).toBe(1_500_000);
    // The fee/margin breakdown must NEVER reach the client audience.
    expect(firstDoc?.adminPricing).toBeUndefined();
    // Each doc carries the clause lists and the client company, never the retired HTML field.
    expect(proposals[0]).toMatchObject({
      assumptions: ['A sandbox is provided'],
      clientCompanyName: 'Northwind Industrial',
    });
    expect(proposals[0]).not.toHaveProperty('exclusionsHtml');
    // ONE batched public-profile read; a header links only where the profile resolves.
    expect(mockFindPublicUsernames).toHaveBeenCalledTimes(1);
    expect(mockFindPublicUsernames).toHaveBeenCalledWith([EXPERT_PROFILE_ID, 'expert-2']);
    const hrefs = (props.proposals as Array<{ expert: { profileHref: string | null } }>).map(
      (doc) => doc.expert.profileHref
    );
    expect(hrefs).toEqual(['/experts/priya-nair', null]);
  });

  describe('tax preview', () => {
    const APPLIES = { state: 'applies', countryCode: 'AU', label: 'GST', rateBps: 1000 };

    async function renderClientReview(): Promise<Record<string, unknown>> {
      mockGetCurrentUser.mockResolvedValue(user({ expertProfileId: undefined }));
      mockFindByIdWithRelations.mockResolvedValue(
        request({ relationships: [relationship({ status: 'proposal_submitted' })] })
      );
      mockResolveRequestLens.mockReturnValue(clientCtx());
      mockFindCurrentByRelationship.mockResolvedValue(draft({ status: 'submitted' }));
      seedChildren();
      await renderPage();
      return mockReview.mock.calls[0]?.[0] as Record<string, unknown>;
    }

    it("resolves the request company's basis once and puts the preview on each client doc", async () => {
      mockResolveTaxBasis.mockResolvedValue(APPLIES);

      const props = await renderClientReview();

      expect(mockResolveTaxBasis).toHaveBeenCalledTimes(1);
      expect(mockResolveTaxBasis).toHaveBeenCalledWith(COMPANY_ID);
      const [doc] = props.proposals as Array<{ priceCents: number; taxPreview?: unknown }>;
      // 1_200_000 grossed up at 2500 bps is 1_500_000; 10% on that is 150_000.
      expect(doc?.taxPreview).toEqual({ ...APPLIES, taxCents: 150_000, totalCents: 1_650_000 });
      expect(props.countryPrompt).toBeNull();
    });

    it('offers the add-country prompt to a billing manager when the country is unknown', async () => {
      mockResolveTaxBasis.mockResolvedValue({ state: 'unknown' });
      mockHasCapability.mockResolvedValue(true);

      const props = await renderClientReview();

      expect(mockHasCapability).toHaveBeenCalledWith(expect.anything(), 'manage_billing', {
        companyId: COMPANY_ID,
      });
      expect(props.countryPrompt).toEqual({ companyId: COMPANY_ID });
    });

    it('offers no prompt to a viewer without manage_billing', async () => {
      mockResolveTaxBasis.mockResolvedValue({ state: 'unknown' });
      mockHasCapability.mockResolvedValue(false);

      expect((await renderClientReview()).countryPrompt).toBeNull();
    });

    it('does not resolve a capability when the country is already known', async () => {
      mockResolveTaxBasis.mockResolvedValue(APPLIES);

      await renderClientReview();

      expect(mockHasCapability).not.toHaveBeenCalled();
    });
  });

  it('renders the review with unlinked headers when the username read fails', async () => {
    mockGetCurrentUser.mockResolvedValue(user({ expertProfileId: undefined }));
    mockFindByIdWithRelations.mockResolvedValue(
      request({ relationships: [relationship({ status: 'proposal_submitted' })] })
    );
    mockResolveRequestLens.mockReturnValue(clientCtx());
    mockFindCurrentByRelationship.mockResolvedValue(draft({ status: 'submitted' }));
    seedChildren();
    mockFindPublicUsernames.mockRejectedValue(new Error('db down'));

    await renderPage();

    const props = mockReview.mock.calls[0]?.[0] as {
      proposals: Array<{ expert: { profileHref: string | null } }>;
    };
    expect(props.proposals[0]?.expert.profileHref).toBeNull();
    expect(mockLogWarn).toHaveBeenCalledWith(
      'Failed to load expert public usernames for proposal review',
      expect.objectContaining({ requestId: REQUEST_ID, error: 'db down' })
    );
  });

  it('reads the public usernames alongside the proposals, not before them', async () => {
    mockGetCurrentUser.mockResolvedValue(user({ expertProfileId: undefined }));
    mockFindByIdWithRelations.mockResolvedValue(
      request({ relationships: [relationship({ status: 'proposal_submitted' })] })
    );
    mockResolveRequestLens.mockReturnValue(clientCtx());
    mockFindCurrentByRelationship.mockResolvedValue(draft({ status: 'submitted' }));
    seedChildren();
    let releaseUsernames: (usernames: Map<string, string>) => void = () => undefined;
    mockFindPublicUsernames.mockReturnValue(
      new Promise<Map<string, string>>((resolve) => {
        releaseUsernames = resolve;
      })
    );

    const pending = renderPage();
    // The proposal and its children load while the username read is still in flight.
    await vi.waitFor(() => {
      expect(mockListMilestones).toHaveBeenCalled();
    });
    expect(mockFindCurrentByRelationship).toHaveBeenCalled();
    expect(mockReview).not.toHaveBeenCalled();
    releaseUsernames(new Map([[EXPERT_PROFILE_ID, 'priya-nair']]));
    await pending;

    const props = mockReview.mock.calls[0]?.[0] as {
      proposals: Array<{ expert: { profileHref: string | null } }>;
    };
    expect(props.proposals[0]?.expert.profileHref).toBe('/experts/priya-nair');
  });

  it.each([
    [undefined, false],
    ['1', true],
    ['yes', false],
    [['1', '1'], false],
  ] as const)('passes openAccept for ?accept=%j → %s', async (accept, expected) => {
    mockGetCurrentUser.mockResolvedValue(user({ expertProfileId: undefined }));
    mockFindByIdWithRelations.mockResolvedValue(
      request({
        relationships: [
          relationship({ status: 'proposal_submitted' }),
        ] as ProjectRequestWithRelations['relationships'],
      })
    );
    mockResolveRequestLens.mockReturnValue(clientCtx());
    mockFindCurrentByRelationship.mockResolvedValue(draft({ status: 'submitted' }));
    seedChildren();

    await renderPage({ accept: accept as string | string[] | undefined });

    const props = mockReview.mock.calls[0]?.[0] as Record<string, unknown>;
    expect(props.openAccept).toBe(expected);
  });

  it.each([
    [{ changes: '1' }, { openChanges: true, openShare: false, acceptedHref: undefined }],
    [{ share: '1' }, { openChanges: false, openShare: true, acceptedHref: undefined }],
    [
      { changes: 'yes', share: '0' },
      { openChanges: false, openShare: false },
    ],
    [
      { accept: '1', from: 'contact' },
      { openAccept: true, acceptedHref: `/projects/${REQUEST_ID}?welcome=accepted` },
    ],
    [
      { accept: '1', from: 'elsewhere' },
      { openAccept: true, acceptedHref: undefined },
    ],
  ] as const)('passes the landing hints for %j', async (query, expected) => {
    mockGetCurrentUser.mockResolvedValue(user({ expertProfileId: undefined }));
    mockFindByIdWithRelations.mockResolvedValue(
      request({
        relationships: [
          relationship({ status: 'proposal_submitted' }),
        ] as ProjectRequestWithRelations['relationships'],
      })
    );
    mockResolveRequestLens.mockReturnValue(clientCtx());
    mockFindCurrentByRelationship.mockResolvedValue(draft({ status: 'submitted' }));
    seedChildren();

    await renderPage(query);

    const props = mockReview.mock.calls[0]?.[0] as Record<string, unknown>;
    expect(props).toMatchObject(expected);
  });

  it('filters out relationships with no reviewable current proposal', async () => {
    mockGetCurrentUser.mockResolvedValue(user({ expertProfileId: undefined }));
    mockFindByIdWithRelations.mockResolvedValue(
      request({
        relationships: [
          relationship({ status: 'proposal_submitted' }),
          relationship({ id: OTHER_RELATIONSHIP_ID, status: 'eoi_submitted' }),
        ] as ProjectRequestWithRelations['relationships'],
      })
    );
    mockResolveRequestLens.mockReturnValue(clientCtx());
    // First relationship: a withdrawn proposal (not reviewable). Second: none.
    mockFindCurrentByRelationship
      .mockResolvedValueOnce(draft({ status: 'withdrawn' }))
      .mockResolvedValueOnce(undefined);
    mockListMilestones.mockResolvedValue([]);
    mockListInstallments.mockResolvedValue([]);
    mockListDocuments.mockResolvedValue([]);

    // No reviewable docs → redirect (no empty review surface).
    await expect(renderPage()).rejects.toThrow('NEXT_REDIRECT');
    expect(mockRedirect).toHaveBeenCalledWith(`/projects/${REQUEST_ID}`);
  });

  it('falls back to "your company" when the request has no company name', async () => {
    mockGetCurrentUser.mockResolvedValue(user({ expertProfileId: undefined }));
    mockFindByIdWithRelations.mockResolvedValue(
      request({
        company: undefined,
        relationships: [relationship({ status: 'proposal_submitted' })],
      })
    );
    mockResolveRequestLens.mockReturnValue(clientCtx());
    mockFindCurrentByRelationship.mockResolvedValue(draft({ status: 'submitted' }));
    mockListMilestones.mockResolvedValue([]);
    mockListInstallments.mockResolvedValue([]);
    mockListDocuments.mockResolvedValue([]);

    await renderPage();

    const props = mockReview.mock.calls[0]?.[0] as Record<string, unknown>;
    expect(props.clientCompanyName).toBe('your company');
  });

  it('redirects a client viewing a relationship not yet at proposal_submitted', async () => {
    mockGetCurrentUser.mockResolvedValue(user({ expertProfileId: undefined }));
    mockFindByIdWithRelations.mockResolvedValue(request()); // default rel: proposal_requested
    mockResolveRequestLens.mockReturnValue(clientCtx());

    await expect(renderPage()).rejects.toThrow('NEXT_REDIRECT');
    expect(mockRedirect).toHaveBeenCalledWith(`/projects/${REQUEST_ID}`);
    expect(mockLogWarn).toHaveBeenCalledWith(
      'Proposal surface access denied',
      expect.objectContaining({ lens: 'client' })
    );
  });
});

describe('ProposalSurfacePage (RSC) — admin observer branch', () => {
  it('renders the SubmittedView (admin lens) for a submitted relationship', async () => {
    mockGetCurrentUser.mockResolvedValue(user({ platformRole: 'admin' }));
    mockFindByIdWithRelations.mockResolvedValue(
      request({ relationships: [relationship({ status: 'proposal_submitted' })] })
    );
    mockResolveRequestLens.mockReturnValue(adminCtx());
    mockFindCurrentByRelationship.mockResolvedValue(draft({ status: 'submitted' }));
    seedChildren();

    await renderPage();

    expect(screen.getByTestId('submitted-stub')).toBeInTheDocument();
    const props = mockSubmitted.mock.calls[0]?.[0] as Record<string, unknown>;
    expect(props).toMatchObject({ lens: 'admin', clientName: 'Dana' });
    // audience='admin' → the fee/margin breakdown is attached and populated.
    const doc = props.doc as { adminPricing?: { clientPriceCents: number; marginCents: number } };
    expect(doc.adminPricing).toBeDefined();
    // 1_200_000 @ 2500 bps → client 1_500_000; margin = 1_500_000 − 1_200_000.
    expect(doc.adminPricing?.clientPriceCents).toBe(1_500_000);
    expect(doc.adminPricing?.marginCents).toBe(300_000);
    expect((props.doc as { expert: { profileHref: string | null } }).expert.profileHref).toBeNull();
    expect(mockFindPublicUsernames).not.toHaveBeenCalled();
  });

  it('renders the send-to-client card above the SubmittedView with the loaded view', async () => {
    mockGetCurrentUser.mockResolvedValue(user({ platformRole: 'admin' }));
    mockFindByIdWithRelations.mockResolvedValue(
      request({ relationships: [relationship({ status: 'proposal_submitted' })] })
    );
    mockResolveRequestLens.mockReturnValue(adminCtx());
    mockFindCurrentByRelationship.mockResolvedValue(draft({ status: 'submitted' }));
    seedChildren();
    mockLoadSendToClientCard.mockResolvedValue({ relationshipId: RELATIONSHIP_ID });

    await renderPage();

    const card = screen.getByTestId('send-card-stub');
    expect(card).toHaveTextContent(RELATIONSHIP_ID);
    expect(
      card.compareDocumentPosition(screen.getByTestId('submitted-stub')) &
        Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy();
    const args = mockLoadSendToClientCard.mock.calls[0]?.[0] as Record<string, unknown>;
    expect(args).toMatchObject({
      relationship: { id: RELATIONSHIP_ID },
      actor: { platformRole: 'admin' },
      adminDoc: { status: 'submitted' },
    });
  });

  it('renders no card when the loader returns null', async () => {
    mockGetCurrentUser.mockResolvedValue(user({ platformRole: 'admin' }));
    mockFindByIdWithRelations.mockResolvedValue(
      request({ relationships: [relationship({ status: 'proposal_submitted' })] })
    );
    mockResolveRequestLens.mockReturnValue(adminCtx());
    mockFindCurrentByRelationship.mockResolvedValue(draft({ status: 'submitted' }));
    seedChildren();

    await renderPage();

    expect(screen.queryByTestId('send-card-stub')).not.toBeInTheDocument();
    expect(screen.queryByTestId('send-card-unavailable-stub')).not.toBeInTheDocument();
    expect(screen.getByTestId('submitted-stub')).toBeInTheDocument();
  });

  it('degrades to the unavailable notice, and still renders the page, when the card fails', async () => {
    mockGetCurrentUser.mockResolvedValue(user({ platformRole: 'admin' }));
    mockFindByIdWithRelations.mockResolvedValue(
      request({ relationships: [relationship({ status: 'proposal_submitted' })] })
    );
    mockResolveRequestLens.mockReturnValue(adminCtx());
    mockFindCurrentByRelationship.mockResolvedValue(draft({ status: 'submitted' }));
    seedChildren();
    mockLoadSendToClientCard.mockRejectedValue(new Error('db down'));

    await renderPage();

    expect(screen.getByTestId('send-card-unavailable-stub')).toBeInTheDocument();
    expect(screen.getByTestId('submitted-stub')).toBeInTheDocument();
    expect(mockLogError).toHaveBeenCalledWith(
      'Failed to load send-to-client card',
      expect.objectContaining({ requestId: REQUEST_ID, relationshipId: RELATIONSHIP_ID })
    );
  });

  it('redirects an admin viewing a relationship not yet at proposal_submitted', async () => {
    mockGetCurrentUser.mockResolvedValue(user({ platformRole: 'admin' }));
    mockFindByIdWithRelations.mockResolvedValue(request()); // default rel: proposal_requested
    mockResolveRequestLens.mockReturnValue(adminCtx());

    await expect(renderPage()).rejects.toThrow('NEXT_REDIRECT');
    expect(mockRedirect).toHaveBeenCalledWith(`/projects/${REQUEST_ID}`);
  });
});
