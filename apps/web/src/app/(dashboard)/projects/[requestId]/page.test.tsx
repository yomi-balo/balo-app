import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@/test/utils';
import type { ProjectRequestWithRelations } from '@balo/db';
import type { SessionUser } from '@/lib/auth/session';

// `rich-text.tsx` (reached through the real shell) imports `server-only`.
vi.mock('server-only', () => ({}));

// ── Seams the page composes (mirrors the BAL-247/251 RSC page-test precedent) ──
const {
  mockFindByIdWithRelations,
  mockGetCurrentUser,
  mockNotFound,
  mockRedirect,
  mockLogWarn,
  mockLogError,
  mockTrackServerAndFlush,
  mockGetMemberRole,
  mockFindNamesByIds,
  mockFindLatestByEntityAndAction,
  mockLoadBaloPanel,
} = vi.hoisted(() => ({
  mockFindByIdWithRelations: vi.fn(),
  mockGetCurrentUser: vi.fn(),
  // notFound()/redirect() must THROW so control flow stops, exactly like Next.
  mockNotFound: vi.fn(() => {
    throw new Error('NEXT_NOT_FOUND');
  }),
  mockRedirect: vi.fn(() => {
    throw new Error('NEXT_REDIRECT');
  }),
  mockLogWarn: vi.fn(),
  mockLogError: vi.fn(),
  mockTrackServerAndFlush: vi.fn(),
  // BAL-540 — `hasCapability` (real implementation, pure `@balo/shared/authz` map) needs its one
  // DB read controlled, mirroring `close-request.test.ts`'s precedent.
  mockGetMemberRole: vi.fn<(...args: unknown[]) => Promise<string | undefined>>(() =>
    Promise.resolve(undefined)
  ),
  // BAL-540 — `loadClosedSummaryInput`'s two reads. Only exercised when a fixture's `status` is
  // `'closed'`; every pre-existing (non-closed) fixture never reaches them.
  mockFindNamesByIds: vi.fn<
    (
      ...args: unknown[]
    ) => Promise<Array<{ id: string; firstName: string | null; lastName: string | null }>>
  >(() => Promise.resolve([])),
  mockFindLatestByEntityAndAction: vi.fn<
    (
      ...args: unknown[]
    ) => Promise<{ actorUserId: string | null; createdAt: Date; metadata: unknown } | undefined>
  >(() => Promise.resolve(undefined)),
  // BAL-541 — the "Balo" staff panel's loader. Its own unit tests (`load-balo-panel.test.ts`)
  // cover the real implementation, which reaches `internalNotesRepository.listForEntity` and
  // `usersRepository.listPlatformStaff` — NEITHER is mocked at the `@balo/db` level in this
  // file (mirroring the `loadRequestFiles` / `loadConversationView` module-level mock
  // precedent just below). Defaults to `null` (no panel) for every fixture below.
  mockLoadBaloPanel: vi.fn<(...args: unknown[]) => Promise<unknown>>(() => Promise.resolve(null)),
}));

vi.mock('@balo/db', () => ({
  projectRequestsRepository: { findByIdWithRelations: mockFindByIdWithRelations },
  companyBillingRepository: { findByCompanyId: () => Promise.resolve(undefined) },
  projectEngagementsRepository: {
    findByProjectRequestId: (...a: unknown[]) => mockFindEngagementIdByRequest(...a),
  },
  engagementsRepository: {
    findById: (id: string) =>
      Promise.resolve({ id, expertProfileId: 'expert-won', deliveringAgencyId: null }),
  },
  partyMembershipsRepository: { getMemberRole: (...a: unknown[]) => mockGetMemberRole(...a) },
  usersRepository: { findNamesByIds: (...a: unknown[]) => mockFindNamesByIds(...a) },
  auditEventsRepository: {
    findLatestByEntityAndAction: (...a: unknown[]) => mockFindLatestByEntityAndAction(...a),
  },
}));
vi.mock('@/lib/auth/session', () => ({ getCurrentUser: mockGetCurrentUser }));

// BAL-494 / ADR-1053 — the cross-workspace deep-link resolver. Default to `null` (no
// alternate workspace) so every pre-existing denial test's behaviour is unaffected.
const mockResolveWorkspaceForEntity = vi.hoisted(() => vi.fn());
vi.mock('@/lib/workspaces/resolve-workspace-for-entity', () => ({
  resolveWorkspaceForEntity: (...args: unknown[]) => mockResolveWorkspaceForEntity(...args),
  // Async since BAL-494's fix: the path now carries a SEALED token minted per navigation.
  // Stubbed to a readable projection so the assertion below can pin WHAT gets sealed.
  workspaceSwitchRedirectPath: async (
    userId: string,
    workspace: { key: string },
    returnTo: string
  ) => {
    const sealed = `sealed(${userId}|${workspace.key}|${returnTo})`;
    return `/api/auth/switch-workspace?t=${encodeURIComponent(sealed)}&returnTo=${encodeURIComponent(returnTo)}`;
  },
}));
vi.mock('next/navigation', () => ({
  notFound: mockNotFound,
  redirect: mockRedirect,
  useRouter: () => ({ push: vi.fn() }),
  // BAL-499 — the page now renders <EntityCrumb>, which calls usePathname(). Not asserted on
  // here (that lives in breadcrumbs.test.tsx); this mock only needs to exist so the render
  // doesn't throw.
  usePathname: () => '/projects/req-1',
}));
vi.mock('@/lib/logging', () => ({ log: { warn: mockLogWarn, error: mockLogError } }));
// Server analytics seam (BAL-276): the denial boundary emits the
// project_request_access_denied event ONLY for a declined expert. The seam wraps
// trackServer + a next/server after() flush — the page only knows trackServerAndFlush.
vi.mock('@/lib/analytics/server', () => ({
  trackServerAndFlush: mockTrackServerAndFlush,
  PROJECT_SERVER_EVENTS: { REQUEST_ACCESS_DENIED: 'project_request_access_denied' },
}));

// Phase-2 conversation loader (BAL-271) — its own unit tests cover the real
// implementation; here we only assert WHEN the page calls it.
const mockLoadConversationView = vi.hoisted(() => vi.fn());
vi.mock('@/lib/project-request/conversation-view', () => ({
  loadConversationView: (...args: unknown[]) => mockLoadConversationView(...args),
}));

// BAL-431 / ADR-1048 — the request-file audience panel's loader. Its own unit/integration
// tests cover the real implementation (it runs its own `authorizeRequestFileScope` gate and
// several `@balo/db` reads this page-level test does not otherwise mock); here we only need
// the page to render without throwing. Defaults to `null` (no panel) for every fixture below.
const mockLoadRequestFiles = vi.hoisted(() => vi.fn());
vi.mock('@/lib/request-files/load-request-files', () => ({
  loadRequestFiles: (...args: unknown[]) => mockLoadRequestFiles(...args),
}));

// BAL-541 — see the `mockLoadBaloPanel` docblock above for why this loader is mocked at the
// module level rather than via its underlying `@balo/db` reads.
vi.mock('@/lib/project-request/load-balo-panel', () => ({
  loadBaloPanel: (...args: unknown[]) => mockLoadBaloPanel(...args),
}));

// BAL-720 — the "nobody at the client has joined" read. Defaults to `false` (the ordinary
// invite copy) in `beforeEach`; the awaiting-claim cases below flip it.
const mockCompanyAwaitsClaim = vi.hoisted(() => vi.fn());
vi.mock('@/lib/client-setup/company-awaiting-claim', () => ({
  companyAwaitsClaim: (...args: unknown[]) => mockCompanyAwaitsClaim(...args),
}));

// useIsMobile (inside the conversation island) reads window.matchMedia.
vi.mock('@/hooks/use-mobile', () => ({ useIsMobile: () => false }));

// BAL-616 — the kickoff board's next-call read and the engagement id the conversation loader gets.
const mockListUpcomingCallsByThread = vi.hoisted(() => vi.fn());
vi.mock('@/lib/project-request/upcoming-calls', () => ({
  listUpcomingCallsByThread: (...args: unknown[]) => mockListUpcomingCallsByThread(...args),
}));
const mockFindEngagementIdByRequest = vi.hoisted(() => vi.fn());
// The admin observer's billing panel loader reads proposals; this file only needs the page to
// render for that lens.
vi.mock('@/lib/project-request/load-admin-kickoff-billing', () => ({
  loadAdminKickoffBilling: () => Promise.resolve(null),
}));

const mockLoadKickoffUpfront = vi.hoisted(() => vi.fn());
vi.mock('@/lib/project-request/kickoff-upfront', () => ({
  loadKickoffUpfront: (...args: unknown[]) => mockLoadKickoffUpfront(...args),
}));

// BAL-706 — the EOI card's steps block. The loader is the seam under test; the block's own
// behaviour is covered in its component suites, so it renders as a stub here.
const mockLoadBookableStepsView = vi.fn<(...args: unknown[]) => Promise<unknown>>();
vi.mock('@/lib/expert/load-bookable-steps', () => ({
  loadBookableStepsView: (...args: unknown[]) => mockLoadBookableStepsView(...args),
}));
vi.mock('@/components/balo/bookable-steps/use-bookable-steps', () => ({
  useBookableSteps: () => ({ visible: true }),
}));
vi.mock('@/components/balo/bookable-steps/bookable-steps', () => ({
  BookableSteps: () => <div data-testid="bookable-steps" />,
}));

import { thread as conversationThread } from '@/test/fixtures/conversation';
import RequestDetailPage, { generateMetadata } from './page';

const REQUEST_ID = 'req-1';
const COMPANY_ID = 'company-1';
const OTHER_COMPANY_ID = 'company-2';
const EXPERT_PROFILE_ID = 'expert-1';
const CONTACT_NAME = 'Dana Whitfield';
const REQUEST_TITLE = 'CPQ implementation';

function request(
  overrides: Partial<ProjectRequestWithRelations> = {}
): ProjectRequestWithRelations {
  return {
    id: REQUEST_ID,
    companyId: COMPANY_ID,
    expertProfileId: null,
    createdByUserId: 'user-client',
    sendTo: 'match',
    status: 'requested',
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
    relationships: [],
    ...overrides,
  } as ProjectRequestWithRelations;
}

function user(overrides: Partial<SessionUser> = {}): SessionUser {
  return {
    id: 'user-x',
    email: 'x@example.com',
    firstName: 'X',
    lastName: 'Y',
    avatarUrl: null,
    activeMode: 'client',
    onboardingCompleted: true,
    platformRole: 'user',
    companyId: COMPANY_ID,
    companyName: 'Northwind Industrial',
    companyRole: 'owner',
    ...overrides,
  };
}

function liveRelationship(): ProjectRequestWithRelations['relationships'][number] {
  return {
    id: 'rel-1',
    expertProfileId: EXPERT_PROFILE_ID,
    status: 'invited',
    invitedAt: new Date('2025-01-01T00:00:00Z'),
    expertProfile: {
      id: EXPERT_PROFILE_ID,
      user: { id: 'user-expert', firstName: 'Priya', lastName: 'Nair' },
    },
  } as ProjectRequestWithRelations['relationships'][number];
}

// A declined relationship stays live at the DB layer but grants no access — the
// expert resolves to NO lens and the denial boundary fires the BAL-276 event.
function declinedRelationship(): ProjectRequestWithRelations['relationships'][number] {
  return { ...liveRelationship(), status: 'declined' };
}

type PageQuery = {
  thread?: string | string[];
  open?: string | string[];
  welcome?: string;
  calendar_connected?: string;
  calendar_error?: string;
};

async function renderPage(requestId = REQUEST_ID, query: PageQuery = {}) {
  const ui = await RequestDetailPage({
    params: Promise.resolve({ requestId }),
    searchParams: Promise.resolve(query),
  });
  return render(ui);
}

beforeEach(() => {
  vi.clearAllMocks();
  mockLoadBookableStepsView.mockResolvedValue(null);
  mockCompanyAwaitsClaim.mockResolvedValue(false);
  mockResolveWorkspaceForEntity.mockResolvedValue(null);
  mockFindEngagementIdByRequest.mockResolvedValue(undefined);
  mockListUpcomingCallsByThread.mockResolvedValue(new Map());
  mockLoadConversationView.mockResolvedValue({
    viewerUserId: 'user-x',
    threads: [],
    defaultThreadId: null,
    initialMessages: [],
    initialHasEarlier: false,
    initialFiles: [],
    realtimeEnabled: false,
  });
});

describe('RequestDetailPage (RSC) — auth + lens gating', () => {
  it('redirects to /login when there is no current user', async () => {
    mockGetCurrentUser.mockResolvedValue(null);
    await expect(renderPage()).rejects.toThrow('NEXT_REDIRECT');
    expect(mockRedirect).toHaveBeenCalledWith('/login');
    expect(mockFindByIdWithRelations).not.toHaveBeenCalled();
  });

  it('calls notFound() when the request is missing (undefined)', async () => {
    mockGetCurrentUser.mockResolvedValue(user());
    mockFindByIdWithRelations.mockResolvedValue(undefined);
    await expect(renderPage()).rejects.toThrow('NEXT_NOT_FOUND');
    expect(mockNotFound).toHaveBeenCalledTimes(1);
  });

  it('logs a warning and notFound()s for an authenticated stranger (no leak)', async () => {
    // Different company, no invite, not admin → resolver returns null.
    mockGetCurrentUser.mockResolvedValue(
      user({ companyId: OTHER_COMPANY_ID, expertProfileId: undefined })
    );
    mockFindByIdWithRelations.mockResolvedValue(request());

    await expect(renderPage()).rejects.toThrow('NEXT_NOT_FOUND');
    expect(mockLogWarn).toHaveBeenCalledWith(
      'Project request access denied',
      expect.objectContaining({ requestId: REQUEST_ID, reason: 'not_a_participant' })
    );
    // A plain stranger is not a declined expert → no analytics event.
    expect(mockTrackServerAndFlush).not.toHaveBeenCalled();
    // The contact name must never reach the rendered tree for a stranger.
    expect(screen.queryByText(CONTACT_NAME)).not.toBeInTheDocument();
  });

  it('emits project_request_access_denied for a DECLINED expert (BAL-276) and notFound()s', async () => {
    // A dropped/declined expert hitting the wall — distinct from a plain stranger.
    const expertUser = user({
      id: 'user-declined-expert',
      companyId: OTHER_COMPANY_ID,
      expertProfileId: EXPERT_PROFILE_ID,
      activeMode: 'expert',
    });
    mockGetCurrentUser.mockResolvedValue(expertUser);
    mockFindByIdWithRelations.mockResolvedValue(
      request({ status: 'proposal_submitted', relationships: [declinedRelationship()] })
    );

    await expect(renderPage()).rejects.toThrow('NEXT_NOT_FOUND');
    expect(mockNotFound).toHaveBeenCalledTimes(1);
    expect(mockTrackServerAndFlush).toHaveBeenCalledTimes(1);
    expect(mockTrackServerAndFlush).toHaveBeenCalledWith('project_request_access_denied', {
      request_id: REQUEST_ID,
      reason: 'declined_relationship',
      lens_attempted: 'expert',
      distinct_id: 'user-declined-expert',
    });
    expect(mockLogWarn).toHaveBeenCalledWith(
      'Project request access denied',
      expect.objectContaining({ requestId: REQUEST_ID, reason: 'declined_relationship' })
    );
  });

  it('never emits the denial event for an authorised viewer (client owner)', async () => {
    mockGetCurrentUser.mockResolvedValue(user({ companyId: COMPANY_ID }));
    mockFindByIdWithRelations.mockResolvedValue(request());

    await renderPage();
    expect(mockTrackServerAndFlush).not.toHaveBeenCalled();
  });

  it('BAL-494 — redirects to the switch-workspace route when another workspace owns the request, BEFORE the denial analytics', async () => {
    mockGetCurrentUser.mockResolvedValue(
      user({ companyId: OTHER_COMPANY_ID, expertProfileId: undefined })
    );
    mockFindByIdWithRelations.mockResolvedValue(request());
    const otherWorkspace = {
      type: 'company' as const,
      key: `company:${COMPANY_ID}`,
      companyId: COMPANY_ID,
      name: 'Northwind Industrial',
      via: 'membership' as const,
      isPersonal: false,
    };
    mockResolveWorkspaceForEntity.mockResolvedValue(otherWorkspace);

    await expect(renderPage()).rejects.toThrow('NEXT_REDIRECT');

    expect(mockResolveWorkspaceForEntity).toHaveBeenCalledWith(
      expect.objectContaining({ companyId: OTHER_COMPANY_ID }),
      { companyId: COMPANY_ID }
    );
    const expectedToken = `sealed(user-x|company:${COMPANY_ID}|/projects/${REQUEST_ID})`;
    const expectedReturnTo = `/projects/${REQUEST_ID}`;
    expect(mockRedirect).toHaveBeenCalledWith(
      `/api/auth/switch-workspace?t=${encodeURIComponent(expectedToken)}&returnTo=${encodeURIComponent(expectedReturnTo)}`
    );
    // Never a denial — the deep-link redirect wins, no notFound(), no analytics.
    expect(mockNotFound).not.toHaveBeenCalled();
    expect(mockTrackServerAndFlush).not.toHaveBeenCalled();
    expect(mockLogWarn).not.toHaveBeenCalled();
  });

  it('BAL-494 — a genuine stranger (no alternate workspace) still gets notFound() + REQUEST_ACCESS_DENIED', async () => {
    const expertUser = user({
      id: 'user-declined-expert',
      companyId: OTHER_COMPANY_ID,
      expertProfileId: EXPERT_PROFILE_ID,
      activeMode: 'expert',
    });
    mockGetCurrentUser.mockResolvedValue(expertUser);
    mockFindByIdWithRelations.mockResolvedValue(
      request({ status: 'proposal_submitted', relationships: [declinedRelationship()] })
    );
    mockResolveWorkspaceForEntity.mockResolvedValue(null); // no alternate workspace owns it

    await expect(renderPage()).rejects.toThrow('NEXT_NOT_FOUND');

    expect(mockNotFound).toHaveBeenCalledTimes(1);
    expect(mockTrackServerAndFlush).toHaveBeenCalledWith(
      'project_request_access_denied',
      expect.objectContaining({ reason: 'declined_relationship' })
    );
  });

  it('BAL-494 — no redirect loop: when the target is already active, the resolver returns null and the page 404s', async () => {
    // resolveWorkspaceForEntity's OWN loop guard already returns null when the caller is
    // already in the target workspace — the page must simply fall through, never bounce.
    mockGetCurrentUser.mockResolvedValue(
      user({ companyId: OTHER_COMPANY_ID, expertProfileId: undefined })
    );
    mockFindByIdWithRelations.mockResolvedValue(request());
    mockResolveWorkspaceForEntity.mockResolvedValue(null);

    await expect(renderPage()).rejects.toThrow('NEXT_NOT_FOUND');
    expect(mockRedirect).not.toHaveBeenCalled();
  });

  it('logs an error and rethrows (to error.tsx) when the load throws', async () => {
    mockGetCurrentUser.mockResolvedValue(user());
    mockFindByIdWithRelations.mockRejectedValue(new Error('db down'));

    await expect(renderPage()).rejects.toThrow('db down');
    expect(mockLogError).toHaveBeenCalledWith(
      'Failed to load project request detail',
      expect.objectContaining({ requestId: REQUEST_ID })
    );
    expect(mockNotFound).not.toHaveBeenCalled();
  });
});

describe('RequestDetailPage (RSC) — BAL-540 ended-track view (deviation V1)', () => {
  function endedRelationship(
    overrides: Partial<ProjectRequestWithRelations['relationships'][number]> = {}
  ): ProjectRequestWithRelations['relationships'][number] {
    return {
      ...declinedRelationship(),
      declinedAt: new Date('2026-09-05T00:00:00Z'),
      declineReason: 'client_declined',
      declinedByUserId: 'user-client',
      proposals: [],
      ...overrides,
    } as ProjectRequestWithRelations['relationships'][number];
  }

  it('renders ExpertEndedTrackView instead of notFound() when declinedAt/declineReason are stamped', async () => {
    const expertUser = user({
      id: 'user-declined-expert',
      companyId: OTHER_COMPANY_ID,
      expertProfileId: EXPERT_PROFILE_ID,
      activeMode: 'expert',
    });
    mockGetCurrentUser.mockResolvedValue(expertUser);
    mockFindByIdWithRelations.mockResolvedValue(
      request({ status: 'proposal_submitted', relationships: [endedRelationship()] })
    );

    await renderPage();

    expect(mockNotFound).not.toHaveBeenCalled();
    expect(screen.getByText(/isn.t proceeding with you/i)).toBeInTheDocument();
    // No brief, no contact, no conversation — the request title is not rendered as a heading.
    expect(
      screen.queryByRole('heading', { name: new RegExp(REQUEST_TITLE, 'i') })
    ).not.toBeInTheDocument();
  });

  it('mode is request_closed when declineReason is request_closed', async () => {
    const expertUser = user({
      id: 'user-declined-expert',
      companyId: OTHER_COMPANY_ID,
      expertProfileId: EXPERT_PROFILE_ID,
      activeMode: 'expert',
    });
    mockGetCurrentUser.mockResolvedValue(expertUser);
    mockFindByIdWithRelations.mockResolvedValue(
      request({
        status: 'closed',
        relationships: [endedRelationship({ declineReason: 'request_closed' })],
      })
    );

    await renderPage();
    expect(screen.getByText(/closed this request/i)).toBeInTheDocument();
  });

  it('falls back to the old notFound() denial when declinedAt/declineReason are absent (D13 unchanged)', async () => {
    const expertUser = user({
      id: 'user-declined-expert',
      companyId: OTHER_COMPANY_ID,
      expertProfileId: EXPERT_PROFILE_ID,
      activeMode: 'expert',
    });
    mockGetCurrentUser.mockResolvedValue(expertUser);
    mockFindByIdWithRelations.mockResolvedValue(
      request({ status: 'proposal_submitted', relationships: [declinedRelationship()] })
    );

    await expect(renderPage()).rejects.toThrow('NEXT_NOT_FOUND');
  });
});

describe('RequestDetailPage (RSC) — authorised lenses render the shell', () => {
  it('renders the client view (owner) with the request title', async () => {
    mockGetCurrentUser.mockResolvedValue(user({ companyId: COMPANY_ID }));
    mockFindByIdWithRelations.mockResolvedValue(request());

    await renderPage();
    expect(
      screen.getByRole('heading', { name: new RegExp(REQUEST_TITLE, 'i') })
    ).toBeInTheDocument();
    expect(screen.getByText('Client')).toBeInTheDocument();
    // Client never sees their own identity as a "Contact".
    expect(screen.queryByText(CONTACT_NAME)).not.toBeInTheDocument();
  });

  it('renders the expert view for an invited expert (live relationship)', async () => {
    mockGetCurrentUser.mockResolvedValue(
      user({
        companyId: OTHER_COMPANY_ID,
        expertProfileId: EXPERT_PROFILE_ID,
        activeMode: 'expert',
      })
    );
    mockFindByIdWithRelations.mockResolvedValue(
      request({ status: 'experts_invited', relationships: [liveRelationship()] })
    );

    await renderPage();
    expect(screen.getByText('Expert')).toBeInTheDocument();
    // Expert lens sees the named contact.
    expect(screen.getByText(CONTACT_NAME)).toBeInTheDocument();
  });

  it('renders the admin observer view', async () => {
    mockGetCurrentUser.mockResolvedValue(
      user({ companyId: OTHER_COMPANY_ID, platformRole: 'admin' })
    );
    mockFindByIdWithRelations.mockResolvedValue(request({ status: 'eoi_submitted' }));

    await renderPage();
    expect(screen.getByText('Admin')).toBeInTheDocument();
  });

  describe('BAL-720 — invite to send a proposal', () => {
    it('shows the admin the invite-to-propose nudge when nobody at the client has joined', async () => {
      mockCompanyAwaitsClaim.mockResolvedValue(true);
      mockGetCurrentUser.mockResolvedValue(
        user({ companyId: OTHER_COMPANY_ID, platformRole: 'admin' })
      );
      mockFindByIdWithRelations.mockResolvedValue(request({ status: 'requested' }));

      await renderPage();
      expect(mockCompanyAwaitsClaim).toHaveBeenCalledWith(COMPANY_ID);
      expect(
        screen.getByRole('button', { name: /invite to send a proposal/i })
      ).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /^invite experts$/i })).not.toBeInTheDocument();
    });

    it('keeps the ordinary invite nudge once someone has joined', async () => {
      mockGetCurrentUser.mockResolvedValue(
        user({ companyId: OTHER_COMPANY_ID, platformRole: 'admin' })
      );
      mockFindByIdWithRelations.mockResolvedValue(request({ status: 'requested' }));

      await renderPage();
      expect(screen.getByRole('button', { name: /^invite experts$/i })).toBeInTheDocument();
      expect(
        screen.queryByRole('button', { name: /invite to send a proposal/i })
      ).not.toBeInTheDocument();
    });

    it('never reads the claim state for a non-observer viewer', async () => {
      mockGetCurrentUser.mockResolvedValue(user({ companyId: COMPANY_ID }));
      mockFindByIdWithRelations.mockResolvedValue(request());

      await renderPage();
      expect(mockCompanyAwaitsClaim).not.toHaveBeenCalled();
    });
  });

  it('BAL-540: renders the ClosedBanner for a closed request, resolving the closer name + audit counts', async () => {
    mockGetCurrentUser.mockResolvedValue(user({ companyId: COMPANY_ID }));
    mockFindByIdWithRelations.mockResolvedValue(
      request({
        status: 'closed',
        closedAt: new Date('2026-09-05T10:00:00Z'),
        closedByUserId: 'user-admin',
        closeReason: 'unfilled',
        closeNote: 'Two of three tracks went quiet.',
      } as Partial<ProjectRequestWithRelations>)
    );
    mockFindNamesByIds.mockResolvedValue([
      { id: 'user-admin', firstName: 'Adeeb', lastName: null },
    ]);
    mockFindLatestByEntityAndAction.mockResolvedValue({
      actorUserId: 'user-admin',
      createdAt: new Date('2026-09-05T10:00:00Z'),
      metadata: { counts: { tracksDeclined: 2, proposalsWithdrawn: 1, meetingsCancelled: 1 } },
    });

    await renderPage();

    expect(mockFindNamesByIds).toHaveBeenCalledWith(['user-admin']);
    expect(screen.getByText(/Closed on 5 Sept 2026/)).toBeInTheDocument();
    expect(screen.getByText(/Adeeb @ Balo/)).toBeInTheDocument();
    // D11: close_note is staff-only — a plain client member never sees it.
    expect(screen.queryByText(/Two of three tracks went quiet/)).not.toBeInTheDocument();
  });

  it('BAL-540: close_note IS shown to an admin who holds CLOSE_ANY_REQUEST', async () => {
    mockGetCurrentUser.mockResolvedValue(
      user({ companyId: OTHER_COMPANY_ID, platformRole: 'admin' })
    );
    mockFindByIdWithRelations.mockResolvedValue(
      request({
        status: 'closed',
        closedAt: new Date('2026-09-05T10:00:00Z'),
        closedByUserId: 'user-admin',
        closeReason: 'unfilled',
        closeNote: 'Two of three tracks went quiet.',
      } as Partial<ProjectRequestWithRelations>)
    );
    mockFindNamesByIds.mockResolvedValue([
      { id: 'user-admin', firstName: 'Adeeb', lastName: null },
    ]);
    mockFindLatestByEntityAndAction.mockResolvedValue({
      actorUserId: 'user-admin',
      createdAt: new Date('2026-09-05T10:00:00Z'),
      metadata: { counts: { tracksDeclined: 2, proposalsWithdrawn: 1, meetingsCancelled: 1 } },
    });

    await renderPage();
    expect(screen.getByText(/Two of three tracks went quiet/)).toBeInTheDocument();
  });
});

/**
 * ⚠⚠ THE SEAM TEST. BAL-540's client-lens decline control shipped UNREACHABLE on the first
 * pass: every component below `ConversationStage` was built and unit-tested by INJECTING
 * `canDecline` / `declineSlot` directly, while nothing between `page.tsx` and the stage ever
 * resolved or forwarded the capability — so `canDecline` kept its `false` default in
 * production and 11,024 green tests said nothing.
 *
 * These two cases exercise the WHOLE chain for real — page → `resolveCloseCapabilities` →
 * `RequestDetailShell` → `ConversationStage` → `deriveThreadActions` → `ThreadHeader` — with
 * NOTHING between the page and the button stubbed. The only controlled seams are the ones the
 * rest of this file already controls (the session, the request row, the membership read and
 * the conversation payload). Do not "simplify" either case by rendering a lower component and
 * passing `canDecline` in: that is precisely the test shape that missed the defect.
 */
describe('RequestDetailPage (RSC) — BAL-540 client decline control reaches the thread header', () => {
  function phase2Request() {
    return request({ status: 'eoi_submitted', relationships: [liveRelationship()] });
  }

  function conversationWithOneLiveThread() {
    return {
      viewerUserId: 'user-x',
      threads: [conversationThread({ relationshipStatus: 'eoi_submitted', stage: 'active' })],
      defaultThreadId: 'rel-1',
      initialMessages: [],
      initialHasEarlier: false,
      initialFiles: [],
      realtimeEnabled: false,
    };
  }

  it('a client member WITH MANAGE_REQUESTS sees the decline control on the live thread', async () => {
    mockGetCurrentUser.mockResolvedValue(user({ companyId: COMPANY_ID }));
    mockFindByIdWithRelations.mockResolvedValue(phase2Request());
    mockLoadConversationView.mockResolvedValue(conversationWithOneLiveThread());
    // The ONE membership read behind `hasCapability(MANAGE_REQUESTS)` — a plain member holds it.
    mockGetMemberRole.mockResolvedValue('member');

    await renderPage();

    expect(mockGetMemberRole).toHaveBeenCalled();
    expect(screen.getAllByRole('button', { name: /Decline Priya Nair/i }).length).toBeGreaterThan(
      0
    );
  });

  it('a client viewer WITHOUT the capability sees no decline control (the gate is real)', async () => {
    mockGetCurrentUser.mockResolvedValue(user({ companyId: COMPANY_ID }));
    mockFindByIdWithRelations.mockResolvedValue(phase2Request());
    mockLoadConversationView.mockResolvedValue(conversationWithOneLiveThread());
    // No live membership row → `hasCapability` fails closed.
    mockGetMemberRole.mockResolvedValue(undefined);

    await renderPage();

    expect(screen.queryByRole('button', { name: /Decline Priya Nair/i })).not.toBeInTheDocument();
    // …and the thread itself DID render, so the negative above is not vacuous.
    expect(screen.getAllByText(/Priya/).length).toBeGreaterThan(0);
  });
});

describe('RequestDetailPage (RSC) — Phase-2 conversation payload (BAL-271)', () => {
  it('loads the conversation for a Phase-2 participant', async () => {
    mockGetCurrentUser.mockResolvedValue(user({ companyId: COMPANY_ID }));
    mockFindByIdWithRelations.mockResolvedValue(request({ status: 'eoi_submitted' }));

    await renderPage();
    expect(mockLoadConversationView).toHaveBeenCalledTimes(1);
    // Zero-thread payload → invitation empty state, never a blank panel.
    expect(screen.getByText(/Your conversation lives here/i)).toBeInTheDocument();
  });

  it("BAL-616: loads the conversation for a closed request's client and hands the view to the shell", async () => {
    mockGetCurrentUser.mockResolvedValue(user({ companyId: COMPANY_ID }));
    mockFindByIdWithRelations.mockResolvedValue(
      request({
        status: 'closed',
        closedAt: new Date('2026-09-05T10:00:00Z'),
        closedByUserId: 'user-admin',
        closeReason: 'unfilled',
      } as Partial<ProjectRequestWithRelations>)
    );
    mockLoadConversationView.mockResolvedValue({
      viewerUserId: 'user-x',
      threads: [conversationThread({ relationshipStatus: 'declined', stage: 'request_closed' })],
      defaultThreadId: 'rel-1',
      initialMessages: [],
      initialHasEarlier: false,
      initialFiles: [],
      realtimeEnabled: false,
    });

    await renderPage();

    expect(mockLoadConversationView).toHaveBeenCalledTimes(1);
    // The surviving thread reached the stage: its read-only composer is on the page.
    expect(screen.getByPlaceholderText(/This request is closed/i)).toBeDisabled();
  });

  it('BAL-616: never loads the conversation for the admin observer on a closed request', async () => {
    mockGetCurrentUser.mockResolvedValue(
      user({ companyId: OTHER_COMPANY_ID, platformRole: 'admin' })
    );
    mockFindByIdWithRelations.mockResolvedValue(
      request({
        status: 'closed',
        closedAt: new Date('2026-09-05T10:00:00Z'),
        closedByUserId: 'user-admin',
        closeReason: 'unfilled',
      } as Partial<ProjectRequestWithRelations>)
    );
    mockFindNamesByIds.mockResolvedValue([
      { id: 'user-admin', firstName: 'Adeeb', lastName: null },
    ]);
    mockFindLatestByEntityAndAction.mockResolvedValue(undefined);

    await renderPage();
    expect(mockLoadConversationView).not.toHaveBeenCalled();
  });

  it('never loads the conversation in Phase 1', async () => {
    mockGetCurrentUser.mockResolvedValue(user({ companyId: COMPANY_ID }));
    mockFindByIdWithRelations.mockResolvedValue(request({ status: 'requested' }));

    await renderPage();
    expect(mockLoadConversationView).not.toHaveBeenCalled();
  });

  it('never loads the conversation for the admin observer (even at Phase 2)', async () => {
    mockGetCurrentUser.mockResolvedValue(
      user({ companyId: OTHER_COMPANY_ID, platformRole: 'admin' })
    );
    mockFindByIdWithRelations.mockResolvedValue(request({ status: 'eoi_submitted' }));

    await renderPage();
    expect(mockLoadConversationView).not.toHaveBeenCalled();
  });
});

describe('RequestDetailPage — generateMetadata (Fix 1: no existence/title leak)', () => {
  async function meta(requestId = REQUEST_ID) {
    return generateMetadata({ params: Promise.resolve({ requestId }) });
  }

  it('returns the GENERIC title for a null user (never echoes the title)', async () => {
    mockGetCurrentUser.mockResolvedValue(null);
    const result = await meta();
    expect(result.title).toBe('Project request — Balo');
    expect(result.robots).toMatchObject({ index: false, follow: false });
    // Must not have loaded the request to derive a title.
    expect(mockFindByIdWithRelations).not.toHaveBeenCalled();
  });

  it('returns the GENERIC title for an authenticated stranger (existence not confirmed)', async () => {
    mockGetCurrentUser.mockResolvedValue(
      user({ companyId: OTHER_COMPANY_ID, expertProfileId: undefined })
    );
    mockFindByIdWithRelations.mockResolvedValue(request());

    const result = await meta();
    // The real title must NOT appear — a non-participant can't distinguish
    // doesn't-exist from exists-but-not-yours.
    expect(result.title).toBe('Project request — Balo');
    expect(result.title).not.toContain(REQUEST_TITLE);
  });

  it('returns the GENERIC title when the request is missing', async () => {
    mockGetCurrentUser.mockResolvedValue(user());
    mockFindByIdWithRelations.mockResolvedValue(undefined);
    expect((await meta()).title).toBe('Project request — Balo');
  });

  it('returns the REAL title only for an authorised participant', async () => {
    mockGetCurrentUser.mockResolvedValue(user({ companyId: COMPANY_ID }));
    mockFindByIdWithRelations.mockResolvedValue(request());

    const result = await meta();
    expect(result.title).toBe(`${REQUEST_TITLE} — Balo`);
    expect(result.robots).toMatchObject({ index: false, follow: false });
  });

  it('falls back to the GENERIC title (leak-free) when the load throws', async () => {
    mockGetCurrentUser.mockResolvedValue(user({ companyId: COMPANY_ID }));
    mockFindByIdWithRelations.mockRejectedValue(new Error('db down'));
    expect((await meta()).title).toBe('Project request — Balo');
  });

  it('BAL-494 — generateMetadata is UNTOUCHED: still GENERIC for a cross-workspace stranger, never redirects', async () => {
    // Even when the viewer holds another workspace that owns the request (the page body
    // would redirect), generateMetadata performs no derivation, no redirect, no write —
    // it keeps returning the leak-free generic title exactly as before BAL-494.
    mockGetCurrentUser.mockResolvedValue(
      user({ companyId: OTHER_COMPANY_ID, expertProfileId: undefined })
    );
    mockFindByIdWithRelations.mockResolvedValue(request());

    const result = await meta();

    expect(result.title).toBe('Project request — Balo');
    expect(mockResolveWorkspaceForEntity).not.toHaveBeenCalled();
    expect(mockRedirect).not.toHaveBeenCalled();
  });
});

describe('RequestDetailPage (RSC) — kickoff upfront amount audience', () => {
  const acceptedRel = (): ProjectRequestWithRelations['relationships'][number] =>
    ({
      ...liveRelationship(),
      status: 'accepted',
    }) as ProjectRequestWithRelations['relationships'][number];

  function shellProps(node: unknown): { kickoffUpfront?: { amountCents: number | null } | null } {
    const found: Array<{ kickoffUpfront?: { amountCents: number | null } | null }> = [];
    const walk = (n: unknown): void => {
      if (n === null || n === undefined || typeof n !== 'object') return;
      if (Array.isArray(n)) {
        n.forEach(walk);
        return;
      }
      const el = n as React.ReactElement<Record<string, unknown>>;
      if (el.props && 'kickoffUpfront' in el.props) found.push(el.props);
      walk(el.props?.children);
    };
    walk(node);
    return found[0] ?? {};
  }

  beforeEach(() => {
    mockLoadKickoffUpfront.mockReset();
    mockFindByIdWithRelations.mockResolvedValue(
      request({ status: 'accepted', relationships: [acceptedRel()] })
    );
  });

  it('withholds the amount from the expert lens', async () => {
    mockLoadKickoffUpfront.mockResolvedValue({ amountCents: 522_000, currency: 'aud' });
    mockGetCurrentUser.mockResolvedValue(
      user({
        companyId: OTHER_COMPANY_ID,
        expertProfileId: EXPERT_PROFILE_ID,
        activeMode: 'expert',
      })
    );
    const ui = await RequestDetailPage({
      params: Promise.resolve({ requestId: REQUEST_ID }),
      searchParams: Promise.resolve({}),
    });
    expect(shellProps(ui).kickoffUpfront).toEqual({ amountCents: null, currency: 'aud' });
  });

  it('gives the client lens the amount', async () => {
    mockLoadKickoffUpfront.mockResolvedValue({ amountCents: 522_000, currency: 'aud' });
    mockGetCurrentUser.mockResolvedValue(user({ companyId: COMPANY_ID }));
    const ui = await RequestDetailPage({
      params: Promise.resolve({ requestId: REQUEST_ID }),
      searchParams: Promise.resolve({}),
    });
    expect(shellProps(ui).kickoffUpfront).toEqual({ amountCents: 522_000, currency: 'aud' });
  });
});

describe('RequestDetailPage (RSC) — sign-in landing params', () => {
  const acceptedRel = (): ProjectRequestWithRelations['relationships'][number] =>
    ({
      ...liveRelationship(),
      id: 'rel-1',
      status: 'accepted',
    }) as ProjectRequestWithRelations['relationships'][number];

  function shellPropsWith(node: unknown, key: string): Record<string, unknown> {
    const found: Array<Record<string, unknown>> = [];
    const walk = (n: unknown): void => {
      if (n === null || n === undefined || typeof n !== 'object') return;
      if (Array.isArray(n)) {
        n.forEach(walk);
        return;
      }
      const el = n as React.ReactElement<Record<string, unknown>>;
      if (el.props && key in el.props) found.push(el.props);
      walk(el.props?.children);
    };
    walk(node);
    return found[0] ?? {};
  }

  async function pageUi(query: PageQuery): Promise<unknown> {
    return RequestDetailPage({
      params: Promise.resolve({ requestId: REQUEST_ID }),
      searchParams: Promise.resolve(query),
    });
  }

  beforeEach(() => {
    mockGetCurrentUser.mockResolvedValue(user({ companyId: COMPANY_ID }));
    mockFindByIdWithRelations.mockResolvedValue(
      request({ status: 'accepted', relationships: [acceptedRel()] })
    );
    mockLoadKickoffUpfront.mockResolvedValue({ amountCents: 150_000, currency: 'aud' });
  });

  it('passes ?thread to the loader as the preferred thread', async () => {
    await pageUi({ thread: 'rel-1', open: 'message' });
    expect(mockLoadConversationView).toHaveBeenCalledWith(
      expect.anything(),
      expect.anything(),
      expect.anything(),
      null,
      { preferredThreadId: 'rel-1' }
    );
  });

  it('ignores a repeated ?thread rather than guessing one', async () => {
    await pageUi({ thread: ['rel-1', 'rel-2'] });
    expect(mockLoadConversationView).toHaveBeenCalledWith(
      expect.anything(),
      expect.anything(),
      expect.anything(),
      null,
      { preferredThreadId: undefined }
    );
  });

  it.each([
    ['message', 'message'],
    ['call', 'call'],
    ['book', undefined],
    [['message', 'call'], undefined],
  ] as const)('maps ?open=%j to initialAction %s', async (open, expected) => {
    const ui = await pageUi({ open: open as string | string[] });
    expect(shellPropsWith(ui, 'initialAction').initialAction).toBe(expected);
  });

  it('builds the welcome view for a client on ?welcome=accepted, naming a Google session', async () => {
    mockGetCurrentUser.mockResolvedValue(
      user({ companyId: COMPANY_ID, authMethod: 'oauth_google' } as never)
    );
    const ui = await pageUi({ welcome: 'accepted' });
    expect(shellPropsWith(ui, 'acceptedWelcome').acceptedWelcome).toMatchObject({
      invoiceAmount: 'A$1,500',
      signInMethod: 'google',
      companyName: expect.any(String),
    });
  });

  it('omits the sign-in method for an emailed-code session', async () => {
    const ui = await pageUi({ welcome: 'accepted' });
    expect(shellPropsWith(ui, 'acceptedWelcome').acceptedWelcome).toMatchObject({
      signInMethod: null,
    });
  });

  it('falls back to a generic invoice line when nothing is due upfront', async () => {
    mockLoadKickoffUpfront.mockResolvedValue(null);
    const ui = await pageUi({ welcome: 'accepted' });
    expect(shellPropsWith(ui, 'acceptedWelcome').acceptedWelcome).toMatchObject({
      invoiceAmount: null,
    });
  });

  it('builds no welcome without ?welcome=accepted', async () => {
    const ui = await pageUi({ welcome: 'yes' });
    expect(shellPropsWith(ui, 'acceptedWelcome').acceptedWelcome).toBeNull();
  });

  it('builds no welcome for the expert lens', async () => {
    mockGetCurrentUser.mockResolvedValue(
      user({
        companyId: OTHER_COMPANY_ID,
        expertProfileId: EXPERT_PROFILE_ID,
        activeMode: 'expert',
      })
    );
    const ui = await pageUi({ welcome: 'accepted' });
    expect(shellPropsWith(ui, 'acceptedWelcome').acceptedWelcome).toBeNull();
  });
});

describe('RequestDetailPage (RSC) — BAL-616 kickoff next call + project calls', () => {
  const acceptedRel = (): ProjectRequestWithRelations['relationships'][number] =>
    ({
      ...liveRelationship(),
      status: 'accepted',
      expressionsOfInterest: [],
      conversationMessages: [],
      updatedAt: new Date('2025-01-02T00:00:00Z'),
      invitedAt: new Date('2025-01-01T00:00:00Z'),
    }) as ProjectRequestWithRelations['relationships'][number];

  function shellPropsWith(node: unknown, key: string): Record<string, unknown> {
    const found: Array<Record<string, unknown>> = [];
    const walk = (n: unknown): void => {
      if (n === null || n === undefined || typeof n !== 'object') return;
      if (Array.isArray(n)) {
        n.forEach(walk);
        return;
      }
      const el = n as React.ReactElement<Record<string, unknown>>;
      if (el.props && key in el.props) found.push(el.props);
      walk(el.props?.children);
    };
    walk(node);
    return found[0] ?? {};
  }

  async function pageUi(query: PageQuery = {}): Promise<unknown> {
    return RequestDetailPage({
      params: Promise.resolve({ requestId: REQUEST_ID }),
      searchParams: Promise.resolve(query),
    });
  }

  beforeEach(() => {
    mockLoadKickoffUpfront.mockResolvedValue(null);
    mockGetCurrentUser.mockResolvedValue(user({ companyId: COMPANY_ID }));
  });

  it('passes the soonest pre-kickoff call of the accepted thread as kickoffNextCallStartIso', async () => {
    mockFindByIdWithRelations.mockResolvedValue(
      request({ status: 'accepted', relationships: [acceptedRel()] })
    );
    mockListUpcomingCallsByThread.mockResolvedValue(
      new Map([
        [
          'rel-1',
          [
            {
              meetingId: 'm-1',
              scheduledStartIso: '2999-09-01T04:00:00.000Z',
              contextType: 'request_interaction',
            },
          ],
        ],
      ])
    );
    const ui = await pageUi();
    expect(mockListUpcomingCallsByThread).toHaveBeenCalledWith({
      relationshipIds: ['rel-1'],
      projectCall: null,
      nowMs: expect.any(Number),
    });
    expect(shellPropsWith(ui, 'kickoffNextCallStartIso').kickoffNextCallStartIso).toBe(
      '2999-09-01T04:00:00.000Z'
    );
  });

  it('is read for the admin lens too (an admin has no conversation stage)', async () => {
    mockGetCurrentUser.mockResolvedValue(
      user({ companyId: OTHER_COMPANY_ID, platformRole: 'admin' })
    );
    mockFindByIdWithRelations.mockResolvedValue(
      request({ status: 'accepted', relationships: [acceptedRel()] })
    );
    await pageUi();
    expect(mockListUpcomingCallsByThread).toHaveBeenCalledTimes(1);
  });

  it('passes null when the accepted thread has no upcoming call', async () => {
    mockFindByIdWithRelations.mockResolvedValue(
      request({ status: 'accepted', relationships: [acceptedRel()] })
    );
    const ui = await pageUi();
    expect(shellPropsWith(ui, 'kickoffNextCallStartIso').kickoffNextCallStartIso).toBeNull();
  });

  it('skips the read once kickoff is approved', async () => {
    mockFindByIdWithRelations.mockResolvedValue(
      request({ status: 'kickoff_approved', relationships: [acceptedRel()] })
    );
    mockFindEngagementIdByRequest.mockResolvedValue({ id: 'eng-1', status: 'active' });
    const ui = await pageUi();
    expect(mockListUpcomingCallsByThread).not.toHaveBeenCalled();
    expect(shellPropsWith(ui, 'kickoffNextCallStartIso').kickoffNextCallStartIso).toBeNull();
  });

  it('skips the read when the request has no kickoff', async () => {
    mockFindByIdWithRelations.mockResolvedValue(request({ status: 'eoi_submitted' }));
    await pageUi();
    expect(mockListUpcomingCallsByThread).not.toHaveBeenCalled();
  });

  it('degrades to null and warns when the next-call read fails', async () => {
    mockFindByIdWithRelations.mockResolvedValue(
      request({ status: 'accepted', relationships: [acceptedRel()] })
    );
    mockListUpcomingCallsByThread.mockRejectedValue(new Error('db down'));
    const ui = await pageUi();
    expect(shellPropsWith(ui, 'kickoffNextCallStartIso').kickoffNextCallStartIso).toBeNull();
    expect(mockLogWarn).toHaveBeenCalledWith(
      expect.stringContaining('Kickoff next-call read failed'),
      expect.objectContaining({ requestId: REQUEST_ID, error: 'db down' })
    );
  });

  it('resolves the engagement id BEFORE the conversation load and passes it in', async () => {
    mockFindByIdWithRelations.mockResolvedValue(
      request({ status: 'kickoff_approved', relationships: [acceptedRel()] })
    );
    mockFindEngagementIdByRequest.mockResolvedValue({ id: 'eng-1', status: 'active' });
    await pageUi();
    expect(mockLoadConversationView).toHaveBeenCalledWith(
      expect.anything(),
      expect.anything(),
      expect.anything(),
      'eng-1',
      expect.anything()
    );
  });

  it.each([
    ['active', true],
    ['completed', false],
    ['cancelled', false],
  ])('passes deliveryActive for a %s engagement as %s', async (status, expected) => {
    mockFindByIdWithRelations.mockResolvedValue(
      request({ status: 'kickoff_approved', relationships: [acceptedRel()] })
    );
    mockFindEngagementIdByRequest.mockResolvedValue({ id: 'eng-1', status });
    const ui = await pageUi();
    expect(shellPropsWith(ui, 'deliveryActive').deliveryActive).toBe(expected);
  });

  it('passes null for the engagement before kickoff', async () => {
    mockFindByIdWithRelations.mockResolvedValue(request({ status: 'eoi_submitted' }));
    await pageUi();
    expect(mockLoadConversationView).toHaveBeenCalledWith(
      expect.anything(),
      expect.anything(),
      expect.anything(),
      null,
      expect.anything()
    );
    expect(mockFindEngagementIdByRequest).not.toHaveBeenCalled();
  });
});

describe('RequestDetailPage (RSC) — BAL-706 EOI bookable steps', () => {
  const STEPS_VIEW = {
    bookable: false,
    missing: ['phone', 'calendar'],
    blockedBeyondSteps: null,
    viewerIsExpert: true,
    unverifiedPhone: null,
    calendarState: 'not_connected',
  };

  function expertUser(): SessionUser {
    return user({
      companyId: OTHER_COMPANY_ID,
      expertProfileId: EXPERT_PROFILE_ID,
      activeMode: 'expert',
    });
  }

  function invitedRequest(): ProjectRequestWithRelations {
    return request({ status: 'experts_invited', relationships: [liveRelationship()] });
  }

  it('loads the steps for the expert’s own relationship and renders the block on the EOI card', async () => {
    const viewer = expertUser();
    mockGetCurrentUser.mockResolvedValue(viewer);
    mockFindByIdWithRelations.mockResolvedValue(invitedRequest());
    mockLoadBookableStepsView.mockResolvedValue(STEPS_VIEW);

    await renderPage();

    expect(mockLoadBookableStepsView).toHaveBeenCalledWith(viewer, EXPERT_PROFILE_ID);
    expect(screen.getAllByTestId('bookable-steps').length).toBeGreaterThan(0);
  });

  async function calendarReturnProp(query: PageQuery): Promise<unknown> {
    const ui = await RequestDetailPage({
      params: Promise.resolve({ requestId: REQUEST_ID }),
      searchParams: Promise.resolve(query),
    });
    let value: unknown;
    const walk = (n: unknown): void => {
      if (n === null || n === undefined || typeof n !== 'object' || value !== undefined) return;
      if (Array.isArray(n)) {
        n.forEach(walk);
        return;
      }
      const el = n as React.ReactElement<Record<string, unknown>>;
      if (el.props && 'calendarReturn' in el.props) value = el.props.calendarReturn;
      walk(el.props?.children);
    };
    walk(ui);
    return value;
  }

  it.each([
    [{ calendar_connected: 'true' }, true],
    [{ calendar_error: 'callback_failed' }, true],
    [{}, false],
  ] as const)(
    'flags a calendar return for the steps when the query is %j',
    async (query, expected) => {
      mockGetCurrentUser.mockResolvedValue(expertUser());
      mockFindByIdWithRelations.mockResolvedValue(invitedRequest());
      mockLoadBookableStepsView.mockResolvedValue(STEPS_VIEW);

      expect(await calendarReturnProp(query)).toBe(expected);
    }
  );

  it('flags no calendar return when there are no steps to show it', async () => {
    mockGetCurrentUser.mockResolvedValue(expertUser());
    mockFindByIdWithRelations.mockResolvedValue(invitedRequest());

    expect(await calendarReturnProp({ calendar_connected: 'true' })).toBe(false);
  });

  it('renders the card without a block when the loader returns null', async () => {
    mockGetCurrentUser.mockResolvedValue(expertUser());
    mockFindByIdWithRelations.mockResolvedValue(invitedRequest());

    await renderPage();

    expect(mockLoadBookableStepsView).toHaveBeenCalled();
    expect(screen.queryByTestId('bookable-steps')).not.toBeInTheDocument();
  });

  it('degrades to the plain card and logs when the loader throws', async () => {
    mockGetCurrentUser.mockResolvedValue(expertUser());
    mockFindByIdWithRelations.mockResolvedValue(invitedRequest());
    mockLoadBookableStepsView.mockRejectedValue(new Error('db down'));

    await renderPage();

    expect(mockLogError).toHaveBeenCalledWith(
      'Failed to load EOI bookable steps',
      expect.objectContaining({ requestId: REQUEST_ID, relationshipId: 'rel-1', error: 'db down' })
    );
    expect(screen.getByText('Expert')).toBeInTheDocument();
    expect(screen.queryByTestId('bookable-steps')).not.toBeInTheDocument();
  });

  it('does not load the steps for the client lens', async () => {
    mockGetCurrentUser.mockResolvedValue(user({ companyId: COMPANY_ID }));
    mockFindByIdWithRelations.mockResolvedValue(invitedRequest());

    await renderPage();

    expect(mockLoadBookableStepsView).not.toHaveBeenCalled();
  });

  it('loads the steps even when the expert has a live EOI, so a withdraw → compose still gates Send', async () => {
    mockGetCurrentUser.mockResolvedValue(expertUser());
    mockFindByIdWithRelations.mockResolvedValue(
      request({
        status: 'eoi_submitted',
        relationships: [
          {
            ...liveRelationship(),
            status: 'eoi_submitted',
            expressionsOfInterest: [
              { id: 'eoi-1', submittedAt: new Date('2025-01-02T00:00:00Z'), message: '<p>Hi</p>' },
            ],
          } as ProjectRequestWithRelations['relationships'][number],
        ],
      })
    );

    await renderPage();

    expect(mockLoadBookableStepsView).toHaveBeenCalledTimes(1);
  });
});
