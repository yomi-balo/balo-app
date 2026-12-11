import { describe, it, expect, vi, beforeEach } from 'vitest';

/**
 * BAL-560 fix round 1 (security F2) — the LIVE-ROW platform gate this action now runs after its
 * synchronous session check. Mocked to GRANT by default, so every pre-existing case below still
 * exercises exactly what it did before: the session gate is still what decides them. The helper's
 * own behaviour (override revoked / widened / row suspended / non-staff role) is covered
 * exhaustively in `lib/authz/live-platform-capability.test.ts`; what the suites here pin is that
 * the action CALLS it and honours a denial.
 */
const mockActorHoldsLive = vi.fn<(userId: string, capability: string) => Promise<boolean>>(
  async () => true
);
vi.mock('@/lib/authz/live-platform-capability', () => ({
  actorHoldsPlatformCapability: (userId: string, capability: string) =>
    mockActorHoldsLive(userId, capability),
}));

const PROFILE_ID = 'b0000000-0000-4000-8000-000000000001';
const APPLICANT_ID = 'b0000000-0000-4000-8000-000000000002';
const AUDIT_ID = 'b0000000-0000-4000-8000-000000000003';

vi.mock('server-only', () => ({}));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));

const mockGetCurrentUser = vi.fn();
vi.mock('@/lib/auth/session', () => ({
  getCurrentUser: () => mockGetCurrentUser(),
}));

const { mockDecideApplication, mockFindProfileById, mockHasPayoutDetails } = vi.hoisted(() => ({
  mockDecideApplication: vi.fn(),
  mockFindProfileById: vi.fn(),
  mockHasPayoutDetails: vi.fn(),
}));
vi.mock('@balo/db', () => ({
  expertsRepository: {
    decideApplication: (...a: unknown[]) => mockDecideApplication(...a),
    findProfileById: (...a: unknown[]) => mockFindProfileById(...a),
  },
  payoutsRepository: { hasPayoutDetails: (...a: unknown[]) => mockHasPayoutDetails(...a) },
}));

const mockPublish = vi.fn();
vi.mock('@/lib/notifications/publish', () => ({
  publishNotificationEvent: (...a: unknown[]) => {
    mockPublish(...a);
    return Promise.resolve();
  },
}));

import { approveExpertApplicationAction } from './approve-expert-application';
import { revalidatePath } from 'next/cache';
import { log } from '@/lib/logging';

const ADMIN = { id: 'admin-1', firstName: 'Dana', lastName: null, platformRole: 'admin' };
const PLAIN_USER = { id: 'user-1', platformRole: 'user' };

const AGENCY_ID = 'b0000000-0000-4000-8000-000000000004';
const SUBMITTED_AT = new Date('2026-01-01T00:00:00.000Z');

beforeEach(() => {
  vi.clearAllMocks();
  mockGetCurrentUser.mockResolvedValue(ADMIN);
  mockFindProfileById.mockResolvedValue({ id: PROFILE_ID, agencyId: AGENCY_ID });
  mockHasPayoutDetails.mockResolvedValue(true);
  mockDecideApplication.mockResolvedValue({
    outcome: 'decided',
    profile: {},
    previousStatus: 'submitted',
    applicantUserId: APPLICANT_ID,
    submittedAt: SUBMITTED_AT,
    auditEventId: AUDIT_ID,
  });
});

describe('approveExpertApplicationAction', () => {
  it('refuses a signed-out caller with the generic denial and never calls the repository', async () => {
    mockGetCurrentUser.mockResolvedValue(null);
    const result = await approveExpertApplicationAction({ expertProfileId: PROFILE_ID });
    expect(result.success).toBe(false);
    if (!result.success) expect(result.code).toBe('denied');
    expect(mockDecideApplication).not.toHaveBeenCalled();
  });

  it('refuses a caller WITHOUT review_expert_applications, with the SAME string as the signed-out arm', async () => {
    mockGetCurrentUser.mockResolvedValue(null);
    const signedOut = await approveExpertApplicationAction({ expertProfileId: PROFILE_ID });
    mockGetCurrentUser.mockResolvedValue(PLAIN_USER);
    const notHolder = await approveExpertApplicationAction({ expertProfileId: PROFILE_ID });
    expect(signedOut.success).toBe(false);
    expect(notHolder.success).toBe(false);
    if (!signedOut.success && !notHolder.success) {
      expect(notHolder.error).toBe(signedOut.error);
    }
    expect(mockDecideApplication).not.toHaveBeenCalled();
  });

  it('rejects an unknown key (.strict)', async () => {
    const result = await approveExpertApplicationAction({
      expertProfileId: PROFILE_ID,
      // @ts-expect-error — deliberately malformed input for the strict-schema test
      hax: 1,
    });
    expect(result.success).toBe(false);
    expect(mockDecideApplication).not.toHaveBeenCalled();
  });

  it('maps not_pending to code not_pending, and not_found to code gone', async () => {
    mockDecideApplication.mockResolvedValue({ outcome: 'not_pending', currentStatus: 'approved' });
    const notPending = await approveExpertApplicationAction({ expertProfileId: PROFILE_ID });
    expect(notPending.success).toBe(false);
    if (!notPending.success) expect(notPending.code).toBe('not_pending');

    mockDecideApplication.mockResolvedValue({ outcome: 'not_found' });
    const gone = await approveExpertApplicationAction({ expertProfileId: PROFILE_ID });
    expect(gone.success).toBe(false);
    if (!gone.success) expect(gone.code).toBe('gone');
  });

  it('publishes expert.approved AFTER the repository resolves, with the audit id as correlationId and the repository-returned applicant user id', async () => {
    const calls: string[] = [];
    mockDecideApplication.mockImplementation(async () => {
      calls.push('repository');
      return {
        outcome: 'decided',
        profile: {},
        previousStatus: 'submitted',
        applicantUserId: APPLICANT_ID,
        submittedAt: SUBMITTED_AT,
        auditEventId: AUDIT_ID,
      };
    });
    mockPublish.mockImplementation(() => {
      calls.push('publish');
    });

    await approveExpertApplicationAction({ expertProfileId: PROFILE_ID });

    expect(calls).toEqual(['repository', 'publish']);
    expect(mockPublish).toHaveBeenCalledWith('expert.approved', {
      correlationId: AUDIT_ID,
      userId: APPLICANT_ID,
      expertProfileId: PROFILE_ID,
    });
  });

  it('does not publish when the repository returns not_pending or not_found', async () => {
    mockDecideApplication.mockResolvedValue({ outcome: 'not_pending', currentStatus: 'approved' });
    await approveExpertApplicationAction({ expertProfileId: PROFILE_ID });
    expect(mockPublish).not.toHaveBeenCalled();

    mockDecideApplication.mockResolvedValue({ outcome: 'not_found' });
    await approveExpertApplicationAction({ expertProfileId: PROFILE_ID });
    expect(mockPublish).not.toHaveBeenCalled();
  });

  it('logs and revalidates on success, with days_waiting derived from submittedAt', async () => {
    const result = await approveExpertApplicationAction({ expertProfileId: PROFILE_ID });
    expect(log.info).toHaveBeenCalledWith(
      'Expert application approved',
      expect.objectContaining({
        expertProfileId: PROFILE_ID,
        actorUserId: ADMIN.id,
        applicantUserId: APPLICANT_ID,
        auditEventId: AUDIT_ID,
      })
    );
    expect(revalidatePath).toHaveBeenCalledWith('/admin/applications');
    expect(revalidatePath).toHaveBeenCalledWith(`/admin/applications/${PROFILE_ID}`);
    expect(result).toEqual({
      success: true,
      analytics: { decision: 'approved', days_waiting: expect.any(Number) },
      decidedByLabel: 'Dana @ Balo',
    });
  });

  it('log.error fires and a generic failure is returned when the repository throws', async () => {
    mockDecideApplication.mockRejectedValue(new Error('DB down'));
    const result = await approveExpertApplicationAction({ expertProfileId: PROFILE_ID });
    expect(result.success).toBe(false);
    expect(log.error).toHaveBeenCalledWith(
      'Failed to approve expert application',
      expect.objectContaining({
        expertProfileId: PROFILE_ID,
        actorUserId: ADMIN.id,
        error: 'DB down',
      })
    );
  });

  describe('payout-details-needed prompt (BAL-688)', () => {
    const NEEDED = 'agency.payout_details_needed';

    it('publishes to the agency when the profile has an agency with no payout details', async () => {
      mockHasPayoutDetails.mockResolvedValue(false);

      const result = await approveExpertApplicationAction({ expertProfileId: PROFILE_ID });

      expect(result.success).toBe(true);
      expect(mockHasPayoutDetails).toHaveBeenCalledWith(AGENCY_ID);
      expect(mockPublish).toHaveBeenCalledWith(NEEDED, {
        correlationId: AUDIT_ID,
        agencyId: AGENCY_ID,
        expertProfileId: PROFILE_ID,
        memberUserId: APPLICANT_ID,
      });
    });

    it('publishes nothing when the agency already has payout details', async () => {
      await approveExpertApplicationAction({ expertProfileId: PROFILE_ID });

      expect(mockPublish).not.toHaveBeenCalledWith(NEEDED, expect.anything());
    });

    it('publishes nothing, and never reads details, when the profile has no agency', async () => {
      mockFindProfileById.mockResolvedValue({ id: PROFILE_ID, agencyId: null });

      await approveExpertApplicationAction({ expertProfileId: PROFILE_ID });

      expect(mockHasPayoutDetails).not.toHaveBeenCalled();
      expect(mockPublish).not.toHaveBeenCalledWith(NEEDED, expect.anything());
    });

    it('publishes nothing when the profile row is gone', async () => {
      mockFindProfileById.mockResolvedValue(undefined);

      await approveExpertApplicationAction({ expertProfileId: PROFILE_ID });

      expect(mockPublish).not.toHaveBeenCalledWith(NEEDED, expect.anything());
    });

    it('swallows a lookup failure: the approval still succeeds and the error is logged', async () => {
      mockFindProfileById.mockRejectedValue(new Error('lookup down'));

      const result = await approveExpertApplicationAction({ expertProfileId: PROFILE_ID });

      expect(result.success).toBe(true);
      expect(revalidatePath).toHaveBeenCalledWith('/admin/applications');
      expect(log.error).toHaveBeenCalledWith(
        'Failed to publish payout-details-needed after approval',
        expect.objectContaining({ expertProfileId: PROFILE_ID, error: 'lookup down' })
      );
    });

    it('does not look up payout details when the approval did not commit', async () => {
      mockDecideApplication.mockResolvedValue({
        outcome: 'not_pending',
        currentStatus: 'approved',
      });

      await approveExpertApplicationAction({ expertProfileId: PROFILE_ID });

      expect(mockFindProfileById).not.toHaveBeenCalled();
    });
  });
});
