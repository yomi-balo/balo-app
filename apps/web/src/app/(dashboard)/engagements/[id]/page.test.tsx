import { describe, it, expect, vi, beforeEach } from 'vitest';
import { fireEvent, render, screen } from '@/test/utils';
import type { ProjectEngagementWithMilestones } from '@balo/db';
import type { SessionUser } from '@/lib/auth/session';

// `rich-text.tsx` (reached through the workspace → milestone rail) imports
// `server-only`; the vitest alias stubs it, but keep the mock explicit for parity
// with the sibling projects page test.
vi.mock('server-only', () => ({}));

// A `completed` + client-lens render reaches `EngagementRatingCard` → `RatingBlock`
// (`StateSwap`'s `AnimatePresence mode="wait"`), so stub `motion/react` and the write
// action the same way `rating-block.test.tsx` does, keeping this composition test out
// of that Server Action's `@balo/db` module graph.
vi.mock('motion/react', async () => {
  const { createMotionStub } = await import('@/test/motion-stub');
  return createMotionStub();
});
vi.mock('@/app/(dashboard)/engagements/[id]/_actions/submit-engagement-review', () => ({
  submitEngagementReviewAction: vi.fn(),
}));

// ── Seams the page composes (mirrors the projects RSC page-test precedent) ──
const {
  mockFindWithMilestones,
  mockFindIdByProjectRequestId,
  mockListActionItems,
  mockGetCurrentUser,
  mockNotFound,
  mockRedirect,
  mockLogWarn,
  mockLogError,
  mockTrackServerAndFlush,
  mockReadRatingCard,
  mockListChangeOrders,
  mockListContentEdits,
  mockFindAgreedTerms,
  mockLoadProjectSettlement,
  mockHasCapability,
  mockHasDeliveryCapability,
  mockDeliveringStanding,
  mockFindPublicUsernames,
  mockResolveTaxBasis,
} = vi.hoisted(() => ({
  mockFindWithMilestones: vi.fn(),
  mockFindIdByProjectRequestId: vi.fn(),
  mockListActionItems: vi.fn(),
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
  mockReadRatingCard: vi.fn(),
  mockListChangeOrders: vi.fn(),
  mockListContentEdits: vi.fn(),
  mockFindAgreedTerms: vi.fn(),
  mockLoadProjectSettlement: vi.fn(),
  mockHasCapability: vi.fn(),
  mockHasDeliveryCapability: vi.fn(),
  mockDeliveringStanding: vi.fn(),
  mockFindPublicUsernames: vi.fn(),
  mockResolveTaxBasis: vi.fn(),
}));

// `engagement-view.ts` value-imports `AUTO_ACCEPT_DAYS` from `@balo/db`; provide it
// so the real view mapper (unmocked) derives copy without a NaN/undefined leak.
vi.mock('@balo/db', () => ({
  AUTO_ACCEPT_DAYS: 7,
  blocksMarkReady: () => false,
  engagementChangeOrdersRepository: { listForEngagement: mockListChangeOrders },
  engagementMilestonesRepository: { listProposalContentEdits: mockListContentEdits },
  engagementClausesRepository: { findAgreedTerms: mockFindAgreedTerms },
  projectEngagementsRepository: {
    findWithMilestones: mockFindWithMilestones,
    findByProjectRequestId: mockFindIdByProjectRequestId,
  },
  // BAL-391: the page loads live action items as a separate read and maps them
  // into the panel view (real, unmocked mapper) — default to an empty list.
  actionItemsRepository: {
    listByEngagement: mockListActionItems,
  },
  expertsRepository: { findPublicUsernamesByProfileIds: mockFindPublicUsernames },
}));
vi.mock('@/lib/auth/session', () => ({ getCurrentUser: mockGetCurrentUser }));
vi.mock('@/lib/tax/company-tax-basis', () => ({ resolveCompanyTaxBasis: mockResolveTaxBasis }));
vi.mock('@/lib/authz', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/authz')>()),
  hasCapability: mockHasCapability,
}));
vi.mock('@/lib/authz/engagement', () => ({
  hasExpertDeliveryCapability: mockHasDeliveryCapability,
  deliveringExpertStandingFor: mockDeliveringStanding,
}));
vi.mock('next/navigation', () => ({
  notFound: mockNotFound,
  redirect: mockRedirect,
  useRouter: () => ({ push: vi.fn() }),
  // BAL-499 — the page now renders <EntityCrumb>, which calls usePathname(). Not asserted on
  // here (that lives in breadcrumbs.test.tsx); this mock only needs to exist so the render
  // doesn't throw.
  usePathname: () => '/engagements/eng-1',
}));
vi.mock('@/lib/logging', () => ({ log: { warn: mockLogWarn, error: mockLogError } }));
vi.mock('@/lib/analytics/server', () => ({
  trackServerAndFlush: mockTrackServerAndFlush,
  ENGAGEMENT_SERVER_EVENTS: { WORKSPACE_VIEWED: 'engagement_workspace_viewed' },
}));
vi.mock('@/lib/reviews/read-rating-card', () => ({ readRatingCard: mockReadRatingCard }));
vi.mock('@/lib/engagement/change-order-settlement', () => ({
  loadProjectSettlement: mockLoadProjectSettlement,
}));

import { deriveProjectSettlement } from '@balo/shared/engagements';
import { makeOrder } from '@/test/change-order-fixtures';
import { buildReviewCaptureSeeds } from '@/test/fixtures/review-capture-seeds';
import EngagementWorkspacePage, { generateMetadata } from './page';

const ENGAGEMENT_ID = 'eng-1';
const COMPANY_ID = 'company-1';
const OTHER_COMPANY_ID = 'company-2';
const EXPERT_PROFILE_ID = 'expert-1';
const ENGAGEMENT_TITLE = 'CPQ implementation';

function engagement(
  overrides: Partial<ProjectEngagementWithMilestones> = {}
): ProjectEngagementWithMilestones {
  return {
    id: ENGAGEMENT_ID,
    companyId: COMPANY_ID,
    expertProfileId: EXPERT_PROFILE_ID,
    deliveringAgencyId: null,
    deliveringAgency: null,
    projectRequestId: 'req-1',
    status: 'active',
    pricingMethod: 'fixed',
    priceCents: 5_800_000,
    currency: 'aud',
    depositCents: null,
    rateCents: null,
    cadence: null,
    billingModel: 'fixed',
    approvalModel: 'client',
    activatedAt: new Date('2026-06-01T00:00:00Z'),
    completionRequestedByUserId: null,
    completionRequestedAt: null,
    acceptedByUserId: null,
    acceptedAt: null,
    acceptanceMethod: null,
    changeRequestNote: null,
    changeRequestedByUserId: null,
    changeRequestedAt: null,
    cancelledByUserId: null,
    cancelledAt: null,
    cancellationReason: null,
    createdAt: new Date('2026-06-01T00:00:00Z'),
    updatedAt: new Date('2026-06-01T00:00:00Z'),
    milestones: [],
    expertProfile: {
      id: EXPERT_PROFILE_ID,
      type: 'independent',
      headline: 'Salesforce CPQ specialist',
      user: {
        id: 'user-expert',
        firstName: 'Priya',
        lastName: 'Sharma',
        avatarUrl: null,
      },
    },
    company: { id: COMPANY_ID, name: 'Northwind Industrial' },
    projectRequest: { id: 'req-1', title: ENGAGEMENT_TITLE },
    acceptedBy: null,
    changeRequestedBy: null,
    completionRequestedBy: null,
    changeRequestRounds: [],
    latestChangeRequest: null,
    changeRequestRoundCount: 0,
    ...overrides,
  } as ProjectEngagementWithMilestones;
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

async function renderPage(from?: string, id = ENGAGEMENT_ID) {
  const ui = await EngagementWorkspacePage({
    params: Promise.resolve({ id }),
    searchParams: Promise.resolve(from === undefined ? {} : { from }),
  });
  return render(ui);
}

beforeEach(() => {
  vi.clearAllMocks();
  mockDeliveringStanding.mockResolvedValue('holds');
  mockListActionItems.mockResolvedValue([]);
  mockReadRatingCard.mockResolvedValue(null);
  mockListChangeOrders.mockResolvedValue([]);
  mockListContentEdits.mockResolvedValue([]);
  mockFindAgreedTerms.mockResolvedValue({
    clauses: [],
    proposalAcceptedAt: null,
    proposalAcceptedBy: null,
  });
  mockHasCapability.mockResolvedValue(true);
  mockResolveTaxBasis.mockResolvedValue({ state: 'no_rule' });
  mockHasDeliveryCapability.mockResolvedValue(false);
  mockFindPublicUsernames.mockResolvedValue(new Map());
  mockLoadProjectSettlement.mockResolvedValue(
    deriveProjectSettlement({
      acceptedPriceCents: 5_800_000,
      approvedDeltasInOrder: [],
      baloFeeBps: 2500,
      upfrontDueClientCents: 2_900_000,
    })
  );
});

describe('EngagementWorkspacePage (RSC) — auth + lens gating', () => {
  it('redirects to /login when there is no current user', async () => {
    mockGetCurrentUser.mockResolvedValue(null);
    await expect(renderPage()).rejects.toThrow('NEXT_REDIRECT');
    expect(mockRedirect).toHaveBeenCalledWith('/login');
    expect(mockFindWithMilestones).not.toHaveBeenCalled();
  });

  it('calls notFound() when the engagement is missing (undefined)', async () => {
    mockGetCurrentUser.mockResolvedValue(user());
    mockFindWithMilestones.mockResolvedValue(undefined);
    await expect(renderPage()).rejects.toThrow('NEXT_NOT_FOUND');
    expect(mockNotFound).toHaveBeenCalledTimes(1);
    expect(mockTrackServerAndFlush).not.toHaveBeenCalled();
  });

  it('logs a warning and notFound()s for an authenticated stranger (no leak)', async () => {
    // Different company, not the delivering expert, not admin → resolver null.
    mockGetCurrentUser.mockResolvedValue(
      user({ companyId: OTHER_COMPANY_ID, expertProfileId: undefined })
    );
    mockFindWithMilestones.mockResolvedValue(engagement());

    await expect(renderPage()).rejects.toThrow('NEXT_NOT_FOUND');
    expect(mockLogWarn).toHaveBeenCalledWith(
      'Engagement access denied',
      expect.objectContaining({
        engagementId: ENGAGEMENT_ID,
        userId: 'user-x',
        companyId: OTHER_COMPANY_ID,
      })
    );
    expect(mockTrackServerAndFlush).not.toHaveBeenCalled();
  });

  it('notFound()s a delivering expert whose membership of the delivering agency ended', async () => {
    mockGetCurrentUser.mockResolvedValue(
      user({ companyId: OTHER_COMPANY_ID, expertProfileId: EXPERT_PROFILE_ID })
    );
    mockFindWithMilestones.mockResolvedValue(engagement());
    mockDeliveringStanding.mockResolvedValue('membership_ended');
    mockHasDeliveryCapability.mockResolvedValue(false);

    await expect(renderPage()).rejects.toThrow('NEXT_NOT_FOUND');
    expect(mockTrackServerAndFlush).not.toHaveBeenCalled();
  });

  it('admits an agency owner/admin (no lens, manage_engagement held) with the expert-side view and no staff money', async () => {
    mockGetCurrentUser.mockResolvedValue(
      user({ id: 'user-agency-admin', companyId: OTHER_COMPANY_ID, expertProfileId: undefined })
    );
    mockFindWithMilestones.mockResolvedValue(engagement());
    mockHasDeliveryCapability.mockResolvedValue(true);

    await renderPage('request_detail');

    expect(mockHasDeliveryCapability).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'user-agency-admin' }),
      'manage_engagement',
      expect.objectContaining({
        expertProfileId: EXPERT_PROFILE_ID,
        agency: expect.objectContaining({ from: 'engagement' }),
      }),
      { contextType: 'project', contextId: ENGAGEMENT_ID }
    );
    expect(mockNotFound).not.toHaveBeenCalled();
    expect(mockTrackServerAndFlush).toHaveBeenCalledWith(
      'engagement_workspace_viewed',
      expect.objectContaining({ lens: 'expert', acting_as: 'agency_admin' })
    );
    expect(mockLoadProjectSettlement).not.toHaveBeenCalled();
    expect(screen.queryByText('Balo staff only')).not.toBeInTheDocument();
  });

  it('logs an error and rethrows (to error.tsx) when the load throws', async () => {
    mockGetCurrentUser.mockResolvedValue(user());
    mockFindWithMilestones.mockRejectedValue(new Error('db down'));

    await expect(renderPage()).rejects.toThrow('db down');
    expect(mockLogError).toHaveBeenCalledWith(
      'Failed to load engagement workspace',
      expect.objectContaining({ engagementId: ENGAGEMENT_ID })
    );
    expect(mockNotFound).not.toHaveBeenCalled();
    expect(mockTrackServerAndFlush).not.toHaveBeenCalled();
  });
});

describe('EngagementWorkspacePage (RSC) — authorised lenses render the header title', () => {
  it('renders the client-owner view with the engagement title', async () => {
    mockGetCurrentUser.mockResolvedValue(user({ companyId: COMPANY_ID }));
    mockFindWithMilestones.mockResolvedValue(engagement());

    await renderPage();
    expect(
      screen.getByRole('heading', { name: new RegExp(ENGAGEMENT_TITLE, 'i') })
    ).toBeInTheDocument();
  });

  it('renders the delivering-expert view', async () => {
    mockGetCurrentUser.mockResolvedValue(
      user({
        companyId: OTHER_COMPANY_ID,
        expertProfileId: EXPERT_PROFILE_ID,
        activeMode: 'expert',
      })
    );
    mockFindWithMilestones.mockResolvedValue(engagement());

    await renderPage();
    expect(
      screen.getByRole('heading', { name: new RegExp(ENGAGEMENT_TITLE, 'i') })
    ).toBeInTheDocument();
  });

  it('renders the admin observer view', async () => {
    mockGetCurrentUser.mockResolvedValue(
      user({ companyId: OTHER_COMPANY_ID, platformRole: 'admin' })
    );
    mockFindWithMilestones.mockResolvedValue(engagement());

    await renderPage();
    expect(
      screen.getByRole('heading', { name: new RegExp(ENGAGEMENT_TITLE, 'i') })
    ).toBeInTheDocument();
  });
});

describe('EngagementWorkspacePage (RSC) — header line expert profile link', () => {
  const PUBLIC = new Map([[EXPERT_PROFILE_ID, 'priya-sharma']]);

  it('client lens links the expert name to the public profile the shared rule resolves', async () => {
    mockGetCurrentUser.mockResolvedValue(user({ companyId: COMPANY_ID }));
    mockFindWithMilestones.mockResolvedValue(engagement());
    mockFindPublicUsernames.mockResolvedValue(PUBLIC);

    await renderPage();
    expect(mockFindPublicUsernames).toHaveBeenCalledWith([EXPERT_PROFILE_ID]);
    expect(screen.getByRole('link', { name: 'Priya Sharma' })).toHaveAttribute(
      'href',
      '/experts/priya-sharma'
    );
  });

  it('admin lens links the expert name too', async () => {
    mockGetCurrentUser.mockResolvedValue(
      user({ companyId: OTHER_COMPANY_ID, platformRole: 'admin' })
    );
    mockFindWithMilestones.mockResolvedValue(engagement());
    mockFindPublicUsernames.mockResolvedValue(PUBLIC);

    await renderPage();
    expect(screen.getByRole('link', { name: 'Priya Sharma' })).toHaveAttribute(
      'href',
      '/experts/priya-sharma'
    );
  });

  it('expert lens reads nothing and links no expert', async () => {
    mockGetCurrentUser.mockResolvedValue(
      user({
        companyId: OTHER_COMPANY_ID,
        expertProfileId: EXPERT_PROFILE_ID,
        activeMode: 'expert',
      })
    );
    mockFindWithMilestones.mockResolvedValue(engagement());
    mockFindPublicUsernames.mockResolvedValue(PUBLIC);

    await renderPage();
    expect(mockFindPublicUsernames).not.toHaveBeenCalled();
    expect(screen.queryByRole('link', { name: 'Priya Sharma' })).not.toBeInTheDocument();
  });

  it('leaves the name unlinked when the profile is not public', async () => {
    mockGetCurrentUser.mockResolvedValue(user({ companyId: COMPANY_ID }));
    mockFindWithMilestones.mockResolvedValue(engagement());

    await renderPage();
    expect(mockFindPublicUsernames).toHaveBeenCalledWith([EXPERT_PROFILE_ID]);
    expect(screen.queryByRole('link', { name: 'Priya Sharma' })).not.toBeInTheDocument();
    expect(screen.getByText(/^Delivered by Priya Sharma/)).toBeInTheDocument();
  });

  it('a failed profile read logs a warning and renders the page with the name unlinked', async () => {
    mockGetCurrentUser.mockResolvedValue(user({ companyId: COMPANY_ID }));
    mockFindWithMilestones.mockResolvedValue(engagement());
    mockFindPublicUsernames.mockRejectedValue(new Error('db down'));

    await renderPage();
    expect(mockLogWarn).toHaveBeenCalledWith(
      'Expert profile link unavailable for engagement header',
      expect.objectContaining({
        engagementId: ENGAGEMENT_ID,
        expertProfileId: EXPERT_PROFILE_ID,
        error: 'db down',
      })
    );
    expect(screen.queryByRole('link', { name: 'Priya Sharma' })).not.toBeInTheDocument();
    expect(
      screen.getByRole('heading', { name: new RegExp(ENGAGEMENT_TITLE, 'i') })
    ).toBeInTheDocument();
  });
});

describe('EngagementWorkspacePage (RSC) — analytics wiring', () => {
  it('fires engagement_workspace_viewed once with the resolved lens + status', async () => {
    mockGetCurrentUser.mockResolvedValue(user({ companyId: COMPANY_ID }));
    mockFindWithMilestones.mockResolvedValue(engagement());

    await renderPage('request_detail');
    expect(mockTrackServerAndFlush).toHaveBeenCalledTimes(1);
    expect(mockTrackServerAndFlush).toHaveBeenCalledWith('engagement_workspace_viewed', {
      engagement_id: ENGAGEMENT_ID,
      lens: 'client',
      entry: 'request_detail',
      engagement_status: 'active',
      distinct_id: 'user-x',
    });
  });

  it('records acting_as delivering_expert for the delivering expert', async () => {
    mockGetCurrentUser.mockResolvedValue(
      user({ id: 'user-expert', companyId: OTHER_COMPANY_ID, expertProfileId: EXPERT_PROFILE_ID })
    );
    mockFindWithMilestones.mockResolvedValue(engagement());

    await renderPage();
    expect(mockTrackServerAndFlush).toHaveBeenCalledWith(
      'engagement_workspace_viewed',
      expect.objectContaining({ lens: 'expert', acting_as: 'delivering_expert' })
    );
  });

  it('omits acting_as for a platform admin observer', async () => {
    mockGetCurrentUser.mockResolvedValue(
      user({ platformRole: 'admin', companyId: OTHER_COMPANY_ID, expertProfileId: undefined })
    );
    mockFindWithMilestones.mockResolvedValue(engagement());

    await renderPage();
    const [, props] = mockTrackServerAndFlush.mock.calls[0] ?? [];
    expect(props).not.toHaveProperty('acting_as');
  });

  it('whitelists the entry: ?from=inbox passes through', async () => {
    mockGetCurrentUser.mockResolvedValue(user({ companyId: COMPANY_ID }));
    mockFindWithMilestones.mockResolvedValue(engagement());

    await renderPage('inbox');
    expect(mockTrackServerAndFlush).toHaveBeenCalledWith(
      'engagement_workspace_viewed',
      expect.objectContaining({ entry: 'inbox' })
    );
  });

  it('?from=agency records the agency entry and sends the back link to the agency lens', async () => {
    mockGetCurrentUser.mockResolvedValue(user({ companyId: COMPANY_ID }));
    mockFindWithMilestones.mockResolvedValue(engagement({ deliveringAgencyId: 'agency-1' }));

    await renderPage('agency');
    expect(mockTrackServerAndFlush).toHaveBeenCalledWith(
      'engagement_workspace_viewed',
      expect.objectContaining({ entry: 'agency' })
    );
    expect(screen.getByRole('link', { name: 'Projects' })).toHaveAttribute(
      'href',
      '/projects?lens=agency&agency=agency-1'
    );
  });

  it('keeps the plain projects back link when the engagement has no agency', async () => {
    mockGetCurrentUser.mockResolvedValue(user({ companyId: COMPANY_ID }));
    mockFindWithMilestones.mockResolvedValue(engagement());

    await renderPage('agency');
    expect(screen.getByRole('link', { name: 'Projects' })).toHaveAttribute('href', '/projects');
  });

  it('collapses an unknown ?from to direct', async () => {
    mockGetCurrentUser.mockResolvedValue(user({ companyId: COMPANY_ID }));
    mockFindWithMilestones.mockResolvedValue(engagement());

    await renderPage('bogus');
    expect(mockTrackServerAndFlush).toHaveBeenCalledWith(
      'engagement_workspace_viewed',
      expect.objectContaining({ entry: 'direct' })
    );
  });

  it('defaults to direct when ?from is absent', async () => {
    mockGetCurrentUser.mockResolvedValue(user({ companyId: COMPANY_ID }));
    mockFindWithMilestones.mockResolvedValue(engagement());

    await renderPage();
    expect(mockTrackServerAndFlush).toHaveBeenCalledWith(
      'engagement_workspace_viewed',
      expect.objectContaining({ entry: 'direct' })
    );
  });
});

describe('EngagementWorkspacePage — generateMetadata (no existence/title leak)', () => {
  async function meta(id = ENGAGEMENT_ID) {
    return generateMetadata({
      params: Promise.resolve({ id }),
      searchParams: Promise.resolve({}),
    });
  }

  it('returns the GENERIC title for a null user (never echoes the title)', async () => {
    mockGetCurrentUser.mockResolvedValue(null);
    const result = await meta();
    expect(result.title).toBe('Delivery workspace — Balo');
    expect(result.robots).toMatchObject({ index: false, follow: false });
    expect(mockFindWithMilestones).not.toHaveBeenCalled();
  });

  it('returns the GENERIC title for an authenticated stranger (existence not confirmed)', async () => {
    mockGetCurrentUser.mockResolvedValue(
      user({ companyId: OTHER_COMPANY_ID, expertProfileId: undefined })
    );
    mockFindWithMilestones.mockResolvedValue(engagement());

    const result = await meta();
    expect(result.title).toBe('Delivery workspace — Balo');
    expect(result.title).not.toContain(ENGAGEMENT_TITLE);
  });

  it('returns the REAL title for an agency owner/admin who holds manage_engagement', async () => {
    mockGetCurrentUser.mockResolvedValue(
      user({ companyId: OTHER_COMPANY_ID, expertProfileId: undefined })
    );
    mockFindWithMilestones.mockResolvedValue(engagement());
    mockHasDeliveryCapability.mockResolvedValue(true);

    expect((await meta()).title).toBe(`${ENGAGEMENT_TITLE} — Balo`);
  });

  it('returns the GENERIC title when the engagement is missing', async () => {
    mockGetCurrentUser.mockResolvedValue(user());
    mockFindWithMilestones.mockResolvedValue(undefined);
    expect((await meta()).title).toBe('Delivery workspace — Balo');
  });

  it('returns the REAL title only for an authorised participant', async () => {
    mockGetCurrentUser.mockResolvedValue(user({ companyId: COMPANY_ID }));
    mockFindWithMilestones.mockResolvedValue(engagement());

    const result = await meta();
    expect(result.title).toBe(`${ENGAGEMENT_TITLE} — Balo`);
    expect(result.robots).toMatchObject({ index: false, follow: false });
  });

  it('falls back to the GENERIC title (leak-free) when the load throws', async () => {
    mockGetCurrentUser.mockResolvedValue(user({ companyId: COMPANY_ID }));
    mockFindWithMilestones.mockRejectedValue(new Error('db down'));
    expect((await meta()).title).toBe('Delivery workspace — Balo');
  });
});

describe('EngagementWorkspacePage (RSC) — readRatingCard wiring', () => {
  it('client + completed calls readRatingCard with the viewer id, no consultation required', async () => {
    mockGetCurrentUser.mockResolvedValue(user({ companyId: COMPANY_ID }));
    mockFindWithMilestones.mockResolvedValue(engagement({ status: 'completed' }));
    mockReadRatingCard.mockResolvedValue({
      engagementId: ENGAGEMENT_ID,
      state: { kind: 'none' },
      existingBody: null,
      capture: buildReviewCaptureSeeds(),
    });

    await renderPage();

    expect(mockReadRatingCard).toHaveBeenCalledWith({
      engagementId: ENGAGEMENT_ID,
      viewerUserId: 'user-x',
      requireHeldConsultation: false,
      now: expect.any(Date),
    });
    expect(screen.getByText(/How was working with/)).toBeInTheDocument();
  });

  it('expert + completed never calls readRatingCard', async () => {
    mockGetCurrentUser.mockResolvedValue(
      user({ companyId: OTHER_COMPANY_ID, expertProfileId: EXPERT_PROFILE_ID })
    );
    mockFindWithMilestones.mockResolvedValue(engagement({ status: 'completed' }));

    await renderPage();

    expect(mockReadRatingCard).not.toHaveBeenCalled();
  });

  it('admin + completed never calls readRatingCard', async () => {
    mockGetCurrentUser.mockResolvedValue(
      user({ companyId: OTHER_COMPANY_ID, platformRole: 'admin' })
    );
    mockFindWithMilestones.mockResolvedValue(engagement({ status: 'completed' }));

    await renderPage();

    expect(mockReadRatingCard).not.toHaveBeenCalled();
  });

  it('client + active never calls readRatingCard', async () => {
    mockGetCurrentUser.mockResolvedValue(user({ companyId: COMPANY_ID }));
    mockFindWithMilestones.mockResolvedValue(engagement({ status: 'active' }));

    await renderPage();

    expect(mockReadRatingCard).not.toHaveBeenCalled();
  });
});

describe('EngagementWorkspacePage (RSC) — agreed terms', () => {
  it('reads the kickoff clauses and renders the "Agreed in the proposal" card', async () => {
    mockGetCurrentUser.mockResolvedValue(user({ companyId: COMPANY_ID }));
    mockFindWithMilestones.mockResolvedValue(engagement());
    mockFindAgreedTerms.mockResolvedValue({
      clauses: [{ kind: 'assumption', body: 'Sandbox access is provided.' }],
      proposalAcceptedAt: null,
      proposalAcceptedBy: null,
    });

    await renderPage();

    expect(mockFindAgreedTerms).toHaveBeenCalledWith(ENGAGEMENT_ID);
    expect(screen.getByRole('button', { name: /Agreed in the proposal/ })).toBeInTheDocument();
  });

  it('renders no card when the proposal carried no clauses', async () => {
    mockGetCurrentUser.mockResolvedValue(user({ companyId: COMPANY_ID }));
    mockFindWithMilestones.mockResolvedValue(engagement());

    await renderPage();

    expect(
      screen.queryByRole('button', { name: /Agreed in the proposal/ })
    ).not.toBeInTheDocument();
  });
});

describe('EngagementWorkspacePage (RSC) — change orders and the staff money view', () => {
  it('loads the engagement change orders alongside the other reads', async () => {
    mockGetCurrentUser.mockResolvedValue(user({ companyId: COMPANY_ID }));
    mockFindWithMilestones.mockResolvedValue(engagement());

    await renderPage();

    expect(mockListChangeOrders).toHaveBeenCalledWith(ENGAGEMENT_ID);
  });

  it('reads the wording edits only for milestones carrying the content-edited stamp', async () => {
    mockGetCurrentUser.mockResolvedValue(user({ companyId: COMPANY_ID }));
    const milestone = (id: string, contentEditedAt: Date | null): unknown => ({
      id,
      engagementId: ENGAGEMENT_ID,
      sourceProposalMilestoneId: null,
      sortOrder: 0,
      title: id,
      descriptionHtml: null,
      acceptanceCriteria: null,
      valueCents: null,
      status: 'pending',
      completedAt: null,
      completedBy: null,
      contentEditedAt,
    });
    mockFindWithMilestones.mockResolvedValue(
      engagement({
        milestones: [
          milestone('ms-edited', new Date('2026-06-30T00:00:00Z')),
          milestone('ms-plain', null),
        ] as ProjectEngagementWithMilestones['milestones'],
      })
    );

    await renderPage();

    expect(mockListContentEdits).toHaveBeenCalledWith(['ms-edited']);
  });

  describe('the tax label on an approved increase', () => {
    const APPROVED = {
      status: 'approved',
      sentAt: new Date('2026-10-18T00:00:00Z'),
      decidedAt: new Date('2026-10-19T00:00:00Z'),
      note: 'Adds a report',
      priceDeltaCents: 100_000,
    } as const;

    beforeEach(() => {
      mockFindWithMilestones.mockResolvedValue(
        engagement({ pricingMethod: 'fixed', priceCents: 1_000_000, baloFeeBps: 2500 })
      );
      mockListChangeOrders.mockResolvedValue([makeOrder(APPROVED)]);
      mockGetCurrentUser.mockResolvedValue(user({ companyId: COMPANY_ID }));
    });

    it("resolves the engagement company's basis and appends its label for the client", async () => {
      mockResolveTaxBasis.mockResolvedValue({
        state: 'applies',
        countryCode: 'AU',
        label: 'GST',
        rateBps: 1000,
      });

      await renderPage();
      fireEvent.click(screen.getByRole('button', { name: 'Details' }));

      expect(mockResolveTaxBasis).toHaveBeenCalledWith(COMPANY_ID);
      expect(screen.getByText(/\(\+A\$1,250\) \+ GST$/)).toBeInTheDocument();
    });

    it('appends nothing when no tax applies', async () => {
      mockResolveTaxBasis.mockResolvedValue({ state: 'unknown' });

      await renderPage();
      fireEvent.click(screen.getByRole('button', { name: 'Details' }));

      expect(screen.getByText(/Project price A\$12,500/)).toBeInTheDocument();
      expect(screen.queryByText(/\+ GST/)).not.toBeInTheDocument();
    });
  });

  describe('deciding on a sent change', () => {
    const NOTICE =
      'Anyone who can approve proposals for Northwind Industrial can approve or decline this.';

    beforeEach(() => {
      mockFindWithMilestones.mockResolvedValue(engagement());
      mockListChangeOrders.mockResolvedValue([
        makeOrder({
          status: 'sent',
          sentAt: new Date('2026-10-18T00:00:00Z'),
          note: 'Adds a report',
        }),
      ]);
    });

    it('shows the decide buttons to a client who holds approve_own_proposals', async () => {
      mockGetCurrentUser.mockResolvedValue(user({ companyId: COMPANY_ID }));

      await renderPage();

      expect(mockHasCapability).toHaveBeenCalledWith(
        expect.objectContaining({ companyId: COMPANY_ID }),
        'approve_own_proposals',
        { companyId: COMPANY_ID }
      );
      expect(screen.getByRole('button', { name: 'Approve change' })).toBeInTheDocument();
      expect(screen.queryByText(new RegExp(NOTICE))).not.toBeInTheDocument();
    });

    it('shows no buttons and names the party to a participant who cannot approve', async () => {
      mockHasCapability.mockResolvedValue(false);
      mockGetCurrentUser.mockResolvedValue(user({ companyId: COMPANY_ID, companyRole: 'member' }));

      await renderPage();

      expect(screen.queryByRole('button', { name: 'Approve change' })).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Decline' })).not.toBeInTheDocument();
      expect(screen.getByText(new RegExp(NOTICE))).toBeInTheDocument();
    });
  });

  it.each([
    ['client owner', user({ companyId: COMPANY_ID })],
    [
      'delivering expert',
      user({ companyId: OTHER_COMPANY_ID, expertProfileId: EXPERT_PROFILE_ID }),
    ],
  ])('never loads the settlement or renders the staff panel for the %s', async (_name, viewer) => {
    mockGetCurrentUser.mockResolvedValue(viewer);
    mockFindWithMilestones.mockResolvedValue(engagement());

    await renderPage();

    expect(mockLoadProjectSettlement).not.toHaveBeenCalled();
    expect(screen.queryByText('Balo staff only')).not.toBeInTheDocument();
  });

  it('loads the settlement and renders the staff panel for a platform admin', async () => {
    mockGetCurrentUser.mockResolvedValue(
      user({ companyId: OTHER_COMPANY_ID, platformRole: 'admin' })
    );
    mockFindWithMilestones.mockResolvedValue(engagement());

    await renderPage();

    expect(mockLoadProjectSettlement).toHaveBeenCalledWith(ENGAGEMENT_ID);
    expect(screen.getByText('Balo staff only')).toBeInTheDocument();
  });
});
