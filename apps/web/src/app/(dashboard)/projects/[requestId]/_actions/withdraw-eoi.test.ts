import { describe, it, expect, vi, beforeEach } from 'vitest';

const REQUEST_ID = 'a0000000-0000-4000-8000-000000000001';
const RELATIONSHIP_ID = 'b0000000-0000-4000-8000-000000000002';
const EXPERT_PROFILE_ID = 'c0000000-0000-4000-8000-000000000003';

vi.mock('server-only', () => ({}));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));

const mockFindByIdWithRelations = vi.fn();
const mockWithdraw = vi.fn();
const mockTransitionStatus = vi.fn();
vi.mock('@balo/db', () => ({
  projectRequestsRepository: {
    findByIdWithRelations: (...args: unknown[]) => mockFindByIdWithRelations(...args),
    transitionStatus: (...args: unknown[]) => mockTransitionStatus(...args),
  },
  expressionsOfInterestRepository: {
    withdraw: (...args: unknown[]) => mockWithdraw(...args),
  },
}));

// Spy over the real lens so a hint is observable while the arm still runs for real.
const mockResolveLens = vi.fn();
vi.mock('@/lib/project-request/resolve-request-lens-server', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('@/lib/project-request/resolve-request-lens-server')>();
  return {
    ...actual,
    resolveRequestLens: (...args: Parameters<typeof actual.resolveRequestLens>) => {
      mockResolveLens(...args);
      return actual.resolveRequestLens(...args);
    },
  };
});

const mockHoldsDelivery = vi.fn();
vi.mock('@/lib/project-request/relationship-delivery', () => ({
  holdsRelationshipDelivery: (...args: unknown[]) => mockHoldsDelivery(...args),
}));

const mockRequireUser = vi.fn();
vi.mock('@/lib/auth/session', () => ({
  requireOnboardedUser: () => mockRequireUser(),
}));

const mockPublish = vi.fn().mockResolvedValue(undefined);
vi.mock('@/lib/notifications/publish', () => ({
  publishNotificationEvent: (...args: unknown[]) => mockPublish(...args),
}));

import { withdrawEoiAction } from './withdraw-eoi';
import { revalidatePath } from 'next/cache';
import { log } from '@/lib/logging';

function requestGraph(relationshipExpertProfileId = EXPERT_PROFILE_ID): Record<string, unknown> {
  return {
    id: REQUEST_ID,
    companyId: 'company-1',
    createdByUserId: 'user-client',
    status: 'eoi_submitted',
    title: 'CPQ implementation',
    relationships: [
      {
        id: RELATIONSHIP_ID,
        expertProfileId: relationshipExpertProfileId,
        status: 'eoi_submitted',
        invitedAt: new Date(Date.now() - 60_000),
        expertProfile: {
          id: relationshipExpertProfileId,
          user: { id: 'user-expert', firstName: 'Priya', lastName: 'Nair' },
        },
        expressionsOfInterest: [{ id: 'eoi-1', submittedAt: new Date(), message: '<p>x</p>' }],
      },
    ],
  };
}

const EXPERT_USER = {
  id: 'user-expert',
  companyId: 'company-expert',
  platformRole: 'user',
  expertProfileId: EXPERT_PROFILE_ID,
};

describe('withdrawEoiAction', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockRequireUser.mockResolvedValue(EXPERT_USER);
    mockHoldsDelivery.mockResolvedValue(false);
    mockFindByIdWithRelations.mockResolvedValue(requestGraph());
    mockWithdraw.mockResolvedValue({ id: 'eoi-1', deletedAt: new Date() });
  });

  it('rejects an unauthenticated caller', async () => {
    mockRequireUser.mockRejectedValue(new Error('Unauthorized'));
    const result = await withdrawEoiAction({ requestId: REQUEST_ID });
    expect(result).toEqual({ success: false, error: 'You are not signed in.' });
    expect(mockWithdraw).not.toHaveBeenCalled();
  });

  it('rejects an un-onboarded caller and performs no write (BAL-365 gate)', async () => {
    mockRequireUser.mockRejectedValue(new Error('Onboarding not completed'));
    const result = await withdrawEoiAction({ requestId: REQUEST_ID });
    expect(result).toEqual({ success: false, error: 'You are not signed in.' });
    expect(mockWithdraw).not.toHaveBeenCalled();
    expect(mockTransitionStatus).not.toHaveBeenCalled();
    expect(mockFindByIdWithRelations).not.toHaveBeenCalled();
  });

  it('rejects an invalid requestId', async () => {
    const result = await withdrawEoiAction({ requestId: 'nope' });
    expect(result.success).toBe(false);
    expect(mockFindByIdWithRelations).not.toHaveBeenCalled();
  });

  it('rejects a non-invited expert (different expertProfileId → lens null)', async () => {
    mockFindByIdWithRelations.mockResolvedValue(requestGraph('someone-else'));
    const result = await withdrawEoiAction({ requestId: REQUEST_ID });
    expect(result).toEqual({
      success: false,
      error: 'You are not an invited expert on this request.',
    });
    expect(mockWithdraw).not.toHaveBeenCalled();
  });

  it('refuses a viewer who resolves a relationship but does not hold delivery on it', async () => {
    mockHoldsDelivery.mockResolvedValue(false);
    const result = await withdrawEoiAction({ requestId: REQUEST_ID });
    expect(result).toEqual({
      success: false,
      error: 'You are not an invited expert on this request.',
    });
    expect(mockHoldsDelivery).toHaveBeenCalledWith(
      EXPERT_USER,
      expect.objectContaining({ id: RELATIONSHIP_ID, expertProfileId: EXPERT_PROFILE_ID })
    );
    expect(mockWithdraw).not.toHaveBeenCalled();
  });

  it('lets an agency owner/admin withdraw a teammate’s EOI and logs the teammate acting', async () => {
    mockHoldsDelivery.mockResolvedValue(true);
    mockRequireUser.mockResolvedValue({
      ...EXPERT_USER,
      id: 'user-agency-admin',
      expertProfileId: undefined,
    });
    const result = await withdrawEoiAction({ requestId: REQUEST_ID });
    expect(result).toEqual({
      success: true,
      relationshipId: RELATIONSHIP_ID,
      expertProfileId: EXPERT_PROFILE_ID,
    });
    expect(mockWithdraw).toHaveBeenCalledWith({ relationshipId: RELATIONSHIP_ID });
    expect(log.info).toHaveBeenCalledWith(
      'EOI withdrawn',
      expect.objectContaining({ actingForTeammate: true })
    );
  });

  it('forwards the claimed relationshipId to the lens as a hint', async () => {
    mockHoldsDelivery.mockResolvedValue(true);
    await withdrawEoiAction({ requestId: REQUEST_ID, relationshipId: RELATIONSHIP_ID });
    expect(mockResolveLens).toHaveBeenCalledWith(
      EXPERT_USER,
      expect.objectContaining({ id: REQUEST_ID }),
      { relationshipId: RELATIONSHIP_ID }
    );
  });

  it('passes no hint when the input carries no relationshipId', async () => {
    mockHoldsDelivery.mockResolvedValue(true);
    await withdrawEoiAction({ requestId: REQUEST_ID });
    expect(mockResolveLens).toHaveBeenCalledWith(
      EXPERT_USER,
      expect.objectContaining({ id: REQUEST_ID }),
      undefined
    );
  });

  it('rejects a non-uuid relationshipId before loading the request', async () => {
    const result = await withdrawEoiAction({ requestId: REQUEST_ID, relationshipId: 'nope' });
    expect(result).toEqual({ success: false, error: 'Invalid request.' });
    expect(mockFindByIdWithRelations).not.toHaveBeenCalled();
  });

  it('lets an agency admin withdraw the hinted relationship’s EOI', async () => {
    mockHoldsDelivery.mockResolvedValue(true);
    mockRequireUser.mockResolvedValue({
      ...EXPERT_USER,
      id: 'user-agency-admin',
      expertProfileId: undefined,
    });
    const result = await withdrawEoiAction({
      requestId: REQUEST_ID,
      relationshipId: RELATIONSHIP_ID,
    });
    expect(result).toEqual({
      success: true,
      relationshipId: RELATIONSHIP_ID,
      expertProfileId: EXPERT_PROFILE_ID,
    });
    expect(mockWithdraw).toHaveBeenCalledWith({ relationshipId: RELATIONSHIP_ID });
  });

  it('refuses a non-holder who claims a relationship, with no write', async () => {
    mockHoldsDelivery.mockResolvedValue(false);
    mockRequireUser.mockResolvedValue({
      ...EXPERT_USER,
      id: 'user-agency-expert',
      expertProfileId: undefined,
    });
    const result = await withdrawEoiAction({
      requestId: REQUEST_ID,
      relationshipId: RELATIONSHIP_ID,
    });
    expect(result).toEqual({
      success: false,
      error: 'You are not an invited expert on this request.',
    });
    expect(mockWithdraw).not.toHaveBeenCalled();
  });

  it('refuses an invited expert who claims an unheld teammate relationship, with no write', async () => {
    const TEAMMATE_RELATIONSHIP_ID = 'd0000000-0000-4000-8000-000000000008';
    const graph = requestGraph();
    const [own] = graph.relationships as Array<Record<string, unknown>>;
    graph.relationships = [
      own,
      {
        ...own,
        id: TEAMMATE_RELATIONSHIP_ID,
        expertProfileId: 'teammate-profile',
        expertProfile: { id: 'teammate-profile', user: { id: 'user-teammate' } },
      },
    ];
    mockFindByIdWithRelations.mockResolvedValue(graph);
    mockHoldsDelivery.mockImplementation(
      async (_user: unknown, rel: { id: string }) => rel.id === RELATIONSHIP_ID
    );
    const result = await withdrawEoiAction({
      requestId: REQUEST_ID,
      relationshipId: TEAMMATE_RELATIONSHIP_ID,
    });
    expect(result).toEqual({
      success: false,
      error: 'You are not an invited expert on this request.',
    });
    expect(mockWithdraw).not.toHaveBeenCalled();
  });

  it('refuses a claim naming a relationship that is not on the request', async () => {
    mockHoldsDelivery.mockResolvedValue(true);
    mockRequireUser.mockResolvedValue({
      ...EXPERT_USER,
      id: 'user-agency-admin',
      expertProfileId: undefined,
    });
    const result = await withdrawEoiAction({
      requestId: REQUEST_ID,
      relationshipId: 'd0000000-0000-4000-8000-000000000009',
    });
    expect(result.success).toBe(false);
    expect(mockWithdraw).not.toHaveBeenCalled();
  });

  it('happy path: withdraws, returns success, NO publish, NO status transition', async () => {
    mockHoldsDelivery.mockResolvedValue(true);
    const result = await withdrawEoiAction({ requestId: REQUEST_ID });
    expect(mockWithdraw).toHaveBeenCalledWith({ relationshipId: RELATIONSHIP_ID });
    expect(mockPublish).not.toHaveBeenCalled();
    expect(mockTransitionStatus).not.toHaveBeenCalled();
    expect(result).toEqual({
      success: true,
      relationshipId: RELATIONSHIP_ID,
      expertProfileId: EXPERT_PROFILE_ID,
    });
    expect(revalidatePath).toHaveBeenCalledWith(`/projects/${REQUEST_ID}`);
  });

  it('no live EOI to withdraw → friendly error, no crash', async () => {
    mockHoldsDelivery.mockResolvedValue(true);
    mockWithdraw.mockResolvedValue(undefined);
    const result = await withdrawEoiAction({ requestId: REQUEST_ID });
    expect(result).toEqual({ success: false, error: 'You have no active EOI to withdraw.' });
    expect(revalidatePath).not.toHaveBeenCalled();
  });

  it('returns a generic error on an unexpected failure', async () => {
    mockHoldsDelivery.mockResolvedValue(true);
    mockWithdraw.mockRejectedValue(new Error('DB down'));
    const result = await withdrawEoiAction({ requestId: REQUEST_ID });
    expect(result).toEqual({
      success: false,
      error: 'Could not withdraw your interest. Please try again.',
    });
  });
});
