import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { PlatformCapability } from '@balo/shared/authz';

const REQUEST_ID = 'a0000000-0000-4000-8000-000000000001';
const EXPERT_A = 'b0000000-0000-4000-8000-00000000000a';
const EXPERT_B = 'b0000000-0000-4000-8000-00000000000b';
const COMPANY_ID = 'c0000000-0000-4000-8000-0000000000c1';

vi.mock('server-only', () => ({}));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));

const mockFindById = vi.fn();
const mockTransitionStatus = vi.fn();
const mockInvite = vi.fn();
const mockInviteToPropose = vi.fn();
const mockFindNewWorkEligibility = vi.fn();
vi.mock('@balo/db', () => ({
  expertsRepository: {
    findNewWorkEligibility: (...args: unknown[]) => mockFindNewWorkEligibility(...args),
  },
  projectRequestsRepository: {
    findById: (...args: unknown[]) => mockFindById(...args),
    transitionStatus: (...args: unknown[]) => mockTransitionStatus(...args),
  },
  requestExpertRelationshipsRepository: {
    invite: (...args: unknown[]) => mockInvite(...args),
    inviteToPropose: (...args: unknown[]) => mockInviteToPropose(...args),
  },
}));

const mockCompanyAwaitsClaim = vi.fn();
vi.mock('@/lib/client-setup/company-awaiting-claim', () => ({
  companyAwaitsClaim: (...args: unknown[]) => mockCompanyAwaitsClaim(...args),
}));

const mockTrackServer = vi.fn();
vi.mock('@/lib/analytics/server', () => ({
  PROPOSAL_SHARING_SERVER_EVENTS: { EXPERT_INVITED_TO_PROPOSE: 'expert_invited_to_propose' },
  trackServerAndFlush: (...args: unknown[]) => mockTrackServer(...args),
}));

const mockGetCurrentUser = vi.fn();
vi.mock('@/lib/auth/session', () => ({
  getCurrentUser: () => mockGetCurrentUser(),
}));

/**
 * BAL-558 — the LIVE-ROW platform gate `requireRequestStaffCapability` runs after its
 * synchronous session check. Mocked to GRANT by default, so every pre-existing case below still
 * exercises exactly what it did before: the session gate is still what decides them.
 */
const mockActorHoldsLive = vi.fn<
  (userId: string, capability: PlatformCapability) => Promise<boolean>
>(async () => true);
vi.mock('@/lib/authz/live-platform-capability', () => ({
  actorHoldsPlatformCapability: (userId: string, capability: PlatformCapability) =>
    mockActorHoldsLive(userId, capability),
}));

const mockPublish = vi.fn().mockResolvedValue(undefined);
vi.mock('@/lib/notifications/publish', () => ({
  publishNotificationEvent: (...args: unknown[]) => mockPublish(...args),
}));

import { inviteExpertsAction } from './invite-experts';
import { revalidatePath } from 'next/cache';
import { log } from '@/lib/logging';

const ADMIN = { id: 'admin-1', platformRole: 'admin' as const };
const PERMISSION_DENIED = 'You do not have permission to do this.';

function requestRow(status: string) {
  return {
    id: REQUEST_ID,
    status,
    title: 'CPQ implementation',
    companyId: COMPANY_ID,
    createdAt: new Date(Date.now() - 60_000),
  };
}

describe('inviteExpertsAction', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockGetCurrentUser.mockResolvedValue(ADMIN);
    mockActorHoldsLive.mockImplementation(async () => true);
    mockFindById.mockResolvedValue(requestRow('requested'));
    mockTransitionStatus.mockResolvedValue(undefined);
    mockFindNewWorkEligibility.mockResolvedValue({ eligible: true });
    mockCompanyAwaitsClaim.mockResolvedValue(false);
    let n = 0;
    mockInvite.mockImplementation((input: { expertProfileId: string }) => {
      n += 1;
      return Promise.resolve({ id: `rel-${n}`, expertProfileId: input.expertProfileId });
    });
  });

  it('denies an unauthenticated caller; no repo/publish/revalidate call', async () => {
    mockGetCurrentUser.mockResolvedValue(null);
    const result = await inviteExpertsAction({
      requestId: REQUEST_ID,
      expertProfileIds: [EXPERT_A],
    });
    expect(result).toEqual({ success: false, error: PERMISSION_DENIED });
    expect(mockInvite).not.toHaveBeenCalled();
    expect(mockFindById).not.toHaveBeenCalled();
    expect(mockPublish).not.toHaveBeenCalled();
    expect(revalidatePath).not.toHaveBeenCalled();
  });

  it('denies a session-uncapable caller (platformRole "user"); live gate NOT called', async () => {
    mockGetCurrentUser.mockResolvedValue({ id: 'user-1', platformRole: 'user' });
    const result = await inviteExpertsAction({
      requestId: REQUEST_ID,
      expertProfileIds: [EXPERT_A],
    });
    expect(result).toEqual({ success: false, error: PERMISSION_DENIED });
    expect(mockActorHoldsLive).not.toHaveBeenCalled();
    expect(mockInvite).not.toHaveBeenCalled();
  });

  it('BAL-560/BAL-558: denies when the LIVE row has revoked the capability, though the cookie still grants', async () => {
    mockActorHoldsLive.mockResolvedValueOnce(false);
    const result = await inviteExpertsAction({
      requestId: REQUEST_ID,
      expertProfileIds: [EXPERT_A],
    });
    expect(result).toEqual({ success: false, error: PERMISSION_DENIED });
    expect(mockInvite).not.toHaveBeenCalled();
    expect(mockFindById).not.toHaveBeenCalled();
    expect(mockPublish).not.toHaveBeenCalled();
    expect(revalidatePath).not.toHaveBeenCalled();
    expect(mockTransitionStatus).not.toHaveBeenCalled();
    expect(mockActorHoldsLive).toHaveBeenCalledWith(ADMIN.id, 'manage_any_request_sourcing');
  });

  it('ordering: an uncapable caller with INVALID input gets the permission denial, not the validation message', async () => {
    mockGetCurrentUser.mockResolvedValue({ id: 'user-1', platformRole: 'user' });
    const result = await inviteExpertsAction({ requestId: REQUEST_ID, expertProfileIds: [] });
    expect(result).toEqual({ success: false, error: PERMISSION_DENIED });
  });

  it('a thrown session read resolves to the permission denial, not an unhandled rejection', async () => {
    mockGetCurrentUser.mockRejectedValueOnce(new Error('bad seal'));
    await expect(
      inviteExpertsAction({ requestId: REQUEST_ID, expertProfileIds: [EXPERT_A] })
    ).resolves.toEqual({ success: false, error: PERMISSION_DENIED });
  });

  it('rejects empty / invalid input', async () => {
    const result = await inviteExpertsAction({ requestId: REQUEST_ID, expertProfileIds: [] });
    expect(result).toEqual({ success: false, error: 'Invalid request.' });
  });

  it('rejects when the request is gone', async () => {
    mockFindById.mockResolvedValue(undefined);
    const result = await inviteExpertsAction({
      requestId: REQUEST_ID,
      expertProfileIds: [EXPERT_A],
    });
    expect(result).toEqual({ success: false, error: 'This request no longer exists.' });
  });

  it('rejects inviting once the window has closed (proposal_requested)', async () => {
    mockFindById.mockResolvedValue(requestRow('proposal_requested'));
    const result = await inviteExpertsAction({
      requestId: REQUEST_ID,
      expertProfileIds: [EXPERT_A],
    });
    expect(result).toEqual({
      success: false,
      error: 'Experts can no longer be invited to this request.',
    });
    expect(mockInvite).not.toHaveBeenCalled();
  });

  it('invites each expert and publishes project.expert_invited per invite', async () => {
    const result = await inviteExpertsAction({
      requestId: REQUEST_ID,
      expertProfileIds: [EXPERT_A, EXPERT_B],
    });
    expect(mockInvite).toHaveBeenCalledTimes(2);
    expect(mockInvite).toHaveBeenCalledWith({
      projectRequestId: REQUEST_ID,
      expertProfileId: EXPERT_A,
      invitedByUserId: 'admin-1',
    });
    expect(mockPublish).toHaveBeenCalledWith('project.expert_invited', {
      correlationId: 'rel-1',
      projectRequestId: REQUEST_ID,
      expertProfileId: EXPERT_A,
      title: 'CPQ implementation',
    });
    expect(result.success && result.invitedCount).toBe(2);
    expect(result.success && result.mode).toBe('invite');
    expect(mockCompanyAwaitsClaim).toHaveBeenCalledWith(COMPANY_ID);
    expect(mockInviteToPropose).not.toHaveBeenCalled();
    expect(mockTrackServer).not.toHaveBeenCalled();
  });

  it('transitions the request once (requested → experts_invited) on first invite', async () => {
    const result = await inviteExpertsAction({
      requestId: REQUEST_ID,
      expertProfileIds: [EXPERT_A],
    });
    expect(mockTransitionStatus).toHaveBeenCalledTimes(1);
    expect(mockTransitionStatus).toHaveBeenCalledWith({
      id: REQUEST_ID,
      to: 'experts_invited',
      expectedFrom: 'requested',
    });
    expect(result.success && result.transitioned).toBe(true);
    if (result.success) {
      expect(result.from).toBe('requested');
      expect(result.to).toBe('experts_invited');
      expect(result.firstAdminActionMs).toBeGreaterThanOrEqual(0);
    }
  });

  it('transitions from exploratory_meeting_requested too', async () => {
    mockFindById.mockResolvedValue(requestRow('exploratory_meeting_requested'));
    const result = await inviteExpertsAction({
      requestId: REQUEST_ID,
      expertProfileIds: [EXPERT_A],
    });
    expect(mockTransitionStatus).toHaveBeenCalledWith({
      id: REQUEST_ID,
      to: 'experts_invited',
      expectedFrom: 'exploratory_meeting_requested',
    });
    if (result.success) {
      expect(result.from).toBe('exploratory_meeting_requested');
      // firstAdminActionMs is only computed for the requested → ... move.
      expect(result.firstAdminActionMs).toBeUndefined();
    }
  });

  it('does NOT transition on the invite-another path (already experts_invited)', async () => {
    mockFindById.mockResolvedValue(requestRow('experts_invited'));
    const result = await inviteExpertsAction({
      requestId: REQUEST_ID,
      expertProfileIds: [EXPERT_A],
    });
    expect(mockTransitionStatus).not.toHaveBeenCalled();
    expect(result.success && result.transitioned).toBe(false);
  });

  it('skips a live-duplicate invite (invite() → undefined) without aborting the batch', async () => {
    // A live duplicate now resolves to `undefined` (ON CONFLICT DO NOTHING), not a throw.
    mockInvite
      .mockResolvedValueOnce(undefined)
      .mockResolvedValueOnce({ id: 'rel-2', expertProfileId: EXPERT_B });
    const result = await inviteExpertsAction({
      requestId: REQUEST_ID,
      expertProfileIds: [EXPERT_A, EXPERT_B],
    });
    expect(result.success && result.invitedCount).toBe(1);
    expect(mockPublish).toHaveBeenCalledTimes(1);
    expect(mockTransitionStatus).toHaveBeenCalledTimes(1);
  });

  describe('a client company nobody has joined (BAL-720)', () => {
    beforeEach(() => {
      mockCompanyAwaitsClaim.mockResolvedValue(true);
      let n = 0;
      mockInviteToPropose.mockImplementation((input: { expertProfileId: string }) => {
        n += 1;
        return Promise.resolve({ id: `rel-${n}`, expertProfileId: input.expertProfileId });
      });
      // The repository's rollup moved the request on to proposal_requested.
      mockFindById
        .mockResolvedValueOnce(requestRow('requested'))
        .mockResolvedValue(requestRow('proposal_requested'));
    });

    it('invites straight to a proposal and never uses invite() or transitionStatus', async () => {
      const result = await inviteExpertsAction({
        requestId: REQUEST_ID,
        expertProfileIds: [EXPERT_A, EXPERT_B],
      });
      expect(mockInviteToPropose).toHaveBeenCalledTimes(2);
      expect(mockInviteToPropose).toHaveBeenCalledWith({
        projectRequestId: REQUEST_ID,
        expertProfileId: EXPERT_A,
        invitedByUserId: 'admin-1',
      });
      expect(mockInvite).not.toHaveBeenCalled();
      expect(mockTransitionStatus).not.toHaveBeenCalled();
      expect(result).toMatchObject({
        success: true,
        invitedCount: 2,
        mode: 'invite_to_propose',
        transitioned: true,
        from: 'requested',
        to: 'proposal_requested',
      });
    });

    it('publishes one project.proposal_requested per expert, flagged, with no recipientId, and no expert_invited', async () => {
      await inviteExpertsAction({ requestId: REQUEST_ID, expertProfileIds: [EXPERT_A] });
      expect(mockPublish).toHaveBeenCalledTimes(1);
      expect(mockPublish).toHaveBeenCalledWith('project.proposal_requested', {
        correlationId: 'rel-1',
        projectRequestId: REQUEST_ID,
        relationshipId: 'rel-1',
        expertProfileId: EXPERT_A,
        title: 'CPQ implementation',
        initiatedBy: 'admin',
        invitedToPropose: true,
      });
      expect(mockPublish).not.toHaveBeenCalledWith('project.expert_invited', expect.anything());
    });

    it('fires the analytics event once per invited expert with the batch size', async () => {
      await inviteExpertsAction({
        requestId: REQUEST_ID,
        expertProfileIds: [EXPERT_A, EXPERT_B],
      });
      expect(mockTrackServer).toHaveBeenCalledTimes(2);
      expect(mockTrackServer).toHaveBeenCalledWith('expert_invited_to_propose', {
        batch_size: 2,
        request_id: REQUEST_ID,
        relationship_id: 'rel-1',
        distinct_id: 'admin-1',
      });
      expect(mockTrackServer).toHaveBeenCalledWith('expert_invited_to_propose', {
        batch_size: 2,
        request_id: REQUEST_ID,
        relationship_id: 'rel-2',
        distinct_id: 'admin-1',
      });
    });

    it('logs the flag and revalidates the request page', async () => {
      await inviteExpertsAction({ requestId: REQUEST_ID, expertProfileIds: [EXPERT_A] });
      expect(log.info).toHaveBeenCalledWith(
        'Experts invited to request',
        expect.objectContaining({ invitedToPropose: true, invitedCount: 1 })
      );
      expect(revalidatePath).toHaveBeenCalledWith(`/projects/${REQUEST_ID}`);
    });

    it('skips a live duplicate without publishing or tracking', async () => {
      mockInviteToPropose.mockReset();
      mockInviteToPropose.mockResolvedValue(undefined);
      const result = await inviteExpertsAction({
        requestId: REQUEST_ID,
        expertProfileIds: [EXPERT_A],
      });
      expect(result).toMatchObject({
        success: true,
        invitedCount: 0,
        mode: 'invite_to_propose',
        transitioned: false,
      });
      expect(mockPublish).not.toHaveBeenCalled();
      expect(mockTrackServer).not.toHaveBeenCalled();
      expect(log.warn).toHaveBeenCalledWith(
        'Duplicate invite skipped (live relationship already exists)',
        expect.objectContaining({ expertProfileId: EXPERT_A })
      );
    });

    it('reports no transition when the stored status did not move (legacy request already at proposal_requested rollup)', async () => {
      mockFindById.mockReset();
      mockFindById.mockResolvedValue(requestRow('experts_invited'));
      const result = await inviteExpertsAction({
        requestId: REQUEST_ID,
        expertProfileIds: [EXPERT_A],
      });
      expect(result).toMatchObject({ success: true, transitioned: false, to: undefined });
    });

    it('surfaces a real invite-to-propose failure as the generic error', async () => {
      mockInviteToPropose.mockReset();
      mockInviteToPropose.mockRejectedValue(new Error('connection reset'));
      const result = await inviteExpertsAction({
        requestId: REQUEST_ID,
        expertProfileIds: [EXPERT_A],
      });
      expect(result).toEqual({
        success: false,
        error: 'Could not invite experts. Please try again.',
      });
      expect(mockPublish).not.toHaveBeenCalled();
    });
  });

  describe('experts who cannot take new work (BAL-591)', () => {
    it('refuses the WHOLE batch when one expert is paused: no invite, no event, no transition', async () => {
      mockFindNewWorkEligibility.mockImplementation(async (id: string) =>
        id === EXPERT_B ? { eligible: false, reason: 'not_available' } : { eligible: true }
      );
      const result = await inviteExpertsAction({
        requestId: REQUEST_ID,
        expertProfileIds: [EXPERT_A, EXPERT_B],
      });
      expect(result).toEqual({
        success: false,
        error: "One or more of these experts aren't taking on new work right now.",
        code: 'expert_unavailable',
        unavailableExpertProfileIds: [EXPERT_B],
      });
      expect(mockInvite).not.toHaveBeenCalled();
      expect(mockPublish).not.toHaveBeenCalled();
      expect(mockTransitionStatus).not.toHaveBeenCalled();
      expect(revalidatePath).not.toHaveBeenCalled();
    });

    it('checks every selected expert and logs the reasons as a warning', async () => {
      mockFindNewWorkEligibility.mockResolvedValue({ eligible: false, reason: 'owner_not_live' });
      const result = await inviteExpertsAction({
        requestId: REQUEST_ID,
        expertProfileIds: [EXPERT_A, EXPERT_B],
      });
      expect(mockFindNewWorkEligibility).toHaveBeenCalledWith(EXPERT_A);
      expect(mockFindNewWorkEligibility).toHaveBeenCalledWith(EXPERT_B);
      expect(result).toMatchObject({
        code: 'expert_unavailable',
        unavailableExpertProfileIds: [EXPERT_A, EXPERT_B],
      });
      expect(log.warn).toHaveBeenCalledWith(
        'Expert invite refused — expert not taking on new work',
        expect.objectContaining({
          unavailable: [
            { id: EXPERT_A, reason: 'owner_not_live' },
            { id: EXPERT_B, reason: 'owner_not_live' },
          ],
        })
      );
    });

    it('does not read eligibility when the request is outside the invite window', async () => {
      mockFindById.mockResolvedValue(requestRow('closed'));
      await inviteExpertsAction({ requestId: REQUEST_ID, expertProfileIds: [EXPERT_A] });
      expect(mockFindNewWorkEligibility).not.toHaveBeenCalled();
    });
  });

  it('returns invitedCount 0 with no transition when all are live dups', async () => {
    mockInvite.mockResolvedValue(undefined);
    const result = await inviteExpertsAction({
      requestId: REQUEST_ID,
      expertProfileIds: [EXPERT_A, EXPERT_B],
    });
    expect(result).toMatchObject({ success: true, invitedCount: 0, transitioned: false });
    expect(mockTransitionStatus).not.toHaveBeenCalled();
    expect(mockPublish).not.toHaveBeenCalled();
    expect(revalidatePath).toHaveBeenCalledWith(`/projects/${REQUEST_ID}`);
  });

  it('surfaces a real invite failure instead of masking it as a dup-skip', async () => {
    // A genuine error (FK / connection) must NOT be swallowed as a duplicate.
    mockInvite
      .mockResolvedValueOnce({ id: 'rel-1', expertProfileId: EXPERT_A })
      .mockRejectedValueOnce(new Error('connection reset'));
    const result = await inviteExpertsAction({
      requestId: REQUEST_ID,
      expertProfileIds: [EXPERT_A, EXPERT_B],
    });
    expect(result).toEqual({
      success: false,
      error: 'Could not invite experts. Please try again.',
    });
    // A failed batch performs no request-level transition.
    expect(mockTransitionStatus).not.toHaveBeenCalled();
  });

  // fix round R1 — `requestExpertRelationshipsRepository.invite` is one of the twelve writers
  // serialised on the per-request advisory lock (`_shared/request-lock.ts`) — the racer named
  // in `close()`'s own KNOWN RESIDUAL block.
  it('maps a Postgres lock timeout (55P03) to retryable copy and a WARN, not an error', async () => {
    mockInvite.mockRejectedValue(
      Object.assign(new Error('canceling statement due to lock timeout'), { code: '55P03' })
    );
    const result = await inviteExpertsAction({
      requestId: REQUEST_ID,
      expertProfileIds: [EXPERT_A],
    });
    expect(result).toEqual({
      success: false,
      error: 'Something ran at the same moment — please try again.',
    });
    expect(log.warn).toHaveBeenCalledWith(
      'Expert invite aborted by lock contention — retryable',
      expect.objectContaining({ requestId: REQUEST_ID, adminUserId: 'admin-1' })
    );
    expect(log.error).not.toHaveBeenCalled();
  });

  it('returns a generic error on an unexpected failure', async () => {
    mockFindById.mockRejectedValue(new Error('DB down'));
    const result = await inviteExpertsAction({
      requestId: REQUEST_ID,
      expertProfileIds: [EXPERT_A],
    });
    expect(result).toEqual({
      success: false,
      error: 'Could not invite experts. Please try again.',
    });
  });
});
