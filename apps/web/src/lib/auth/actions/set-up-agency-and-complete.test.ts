import { describe, it, expect, vi, beforeEach } from 'vitest';
import { log } from '@/lib/logging';

// ── Mocks ───────────────────────────────────────────────────────

vi.mock('server-only', () => ({}));

const { MockCaptureConflict } = vi.hoisted(() => ({
  MockCaptureConflict: class MockCaptureConflict extends Error {},
}));

const mockSetUpMembership = vi.fn();
const mockGetSummaryById = vi.fn();
const mockUpdate = vi.fn();
const mockFindById = vi.fn();
// BAL-568 — the account-liveness gate reads the LIVE row through `readLiveUserRow`.
const mockFindForSessionSync = vi.fn();
vi.mock('@balo/db', () => ({
  usersRepository: {
    findById: (...args: unknown[]) => mockFindById(...args),
    update: (...args: unknown[]) => mockUpdate(...args),
    findForSessionSync: (...args: unknown[]) => mockFindForSessionSync(...args),
  },
  agenciesRepository: { getSummaryById: (...args: unknown[]) => mockGetSummaryById(...args) },
  expertAgencyLinkRepository: {
    setUpMembership: (...args: unknown[]) => mockSetUpMembership(...args),
  },
  AgencyDomainCaptureConflictError: MockCaptureConflict,
}));

vi.mock('react', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react')>();
  return { ...actual, cache: <T>(fn: T): T => fn };
});
vi.mock('@/lib/analytics/server', () => ({
  trackServerAndFlush: vi.fn(),
  AUTH_SERVER_EVENTS: { SESSION_INVALIDATED: 'auth_session_invalidated' },
}));

const mockPublish = vi.fn();
vi.mock('@/lib/expert-agency/link-expert-agency', () => ({
  publishAgencyResolutionNotifications: (...args: unknown[]) => mockPublish(...args),
}));

const mockEmitOrgIntent = vi.fn();
vi.mock('@/lib/analytics/org-intent', () => ({
  emitOrgCreatedAtIntent: (...args: unknown[]) => mockEmitOrgIntent(...args),
}));

const mockSave = vi.fn();
let mockSessionObj: Record<string, unknown> | null;
vi.mock('@/lib/auth/session', () => ({
  getSession: vi.fn(() => Promise.resolve(mockSessionObj)),
}));

import { setUpAgencyAndCompleteAction } from './set-up-agency-and-complete';

const LIVE_ROW = { status: 'active', deletedAt: null };

function sessionUser(): Record<string, unknown> {
  const session = mockSessionObj as { user: Record<string, unknown> };
  return session.user;
}

beforeEach(() => {
  vi.clearAllMocks();
  mockUpdate.mockResolvedValue({});
  mockSave.mockResolvedValue(undefined);
  mockFindForSessionSync.mockResolvedValue(LIVE_ROW);
  mockPublish.mockResolvedValue(undefined);
  mockGetSummaryById.mockResolvedValue({ id: 'agency-1', name: 'Cloudline Partners' });
  mockFindById.mockResolvedValue({
    id: 'user-1',
    email: 'elena@cloudlinepartners.com',
    emailVerified: true,
    firstName: 'Elena',
    lastName: 'Morris',
  });
  mockSetUpMembership.mockResolvedValue({
    outcome: 'provision',
    agencyId: 'agency-1',
    fresh: true,
    membershipId: 'membership-1',
  });
  mockSessionObj = {
    user: { id: 'user-1', activeMode: 'client', onboardingCompleted: false },
    save: mockSave,
  };
});

describe('setUpAgencyAndCompleteAction', () => {
  describe('the write', () => {
    it('sends the DB-sourced email, verified flag and name, and nothing from the client', async () => {
      await setUpAgencyAndCompleteAction();

      expect(mockSetUpMembership).toHaveBeenCalledWith({
        userId: 'user-1',
        email: 'elena@cloudlinepartners.com',
        emailVerified: true,
        firstName: 'Elena',
        lastName: 'Morris',
      });
    });

    it('on success sets expert mode, marks onboarding complete, mirrors both onto the session and saves', async () => {
      const result = await setUpAgencyAndCompleteAction();

      expect(mockUpdate).toHaveBeenCalledWith('user-1', {
        activeMode: 'expert',
        onboardingCompleted: true,
      });
      expect(sessionUser()).toMatchObject({ activeMode: 'expert', onboardingCompleted: true });
      expect(mockSave).toHaveBeenCalledTimes(1);
      expect(result).toEqual({
        success: true,
        outcome: 'provision',
        agencyName: 'Cloudline Partners',
        redirectTo: '/dashboard',
      });
    });

    it('writes the membership before the mode', async () => {
      const order: string[] = [];
      mockSetUpMembership.mockImplementation(() => {
        order.push('setUp');
        return Promise.resolve({ outcome: 'join', agencyId: 'agency-1', fresh: true });
      });
      mockUpdate.mockImplementation(() => {
        order.push('update');
        return Promise.resolve({});
      });

      await setUpAgencyAndCompleteAction();

      expect(order).toEqual(['setUp', 'update']);
    });

    it('keeps the confirmation working when the agency name cannot be read', async () => {
      mockGetSummaryById.mockRejectedValue(new Error('read failed'));

      const result = await setUpAgencyAndCompleteAction();

      expect(result).toMatchObject({ success: true, agencyName: 'your agency' });
      expect(log.warn).toHaveBeenCalled();
    });
  });

  describe('a refusal', () => {
    it.each(['unverified', 'personal_domain', 'company_domain'] as const)(
      '%s returns the refusal and does not touch the user',
      async (reason) => {
        mockSetUpMembership.mockResolvedValue({ outcome: 'refused', reason });

        const result = await setUpAgencyAndCompleteAction();

        expect(result).toEqual({ success: false, refusal: reason });
        expect(mockUpdate).not.toHaveBeenCalled();
        expect(mockSave).not.toHaveBeenCalled();
        expect(mockPublish).not.toHaveBeenCalled();
        expect(sessionUser()).toMatchObject({ activeMode: 'client', onboardingCompleted: false });
      }
    );
  });

  describe('notifications and analytics', () => {
    it('a fresh provision publishes once and emits the org-created event', async () => {
      await setUpAgencyAndCompleteAction();

      expect(mockPublish).toHaveBeenCalledTimes(1);
      expect(mockPublish).toHaveBeenCalledWith(
        { outcome: 'provision', agencyId: 'agency-1', fresh: true, membershipId: 'membership-1' },
        'user-1'
      );
      expect(mockEmitOrgIntent).toHaveBeenCalledWith('agency', 'corporate', 'user-1');
    });

    it('a fresh join publishes but emits no org-created event (no new org)', async () => {
      mockSetUpMembership.mockResolvedValue({
        outcome: 'join',
        agencyId: 'agency-1',
        fresh: true,
        membershipId: 'membership-2',
      });

      await setUpAgencyAndCompleteAction();

      expect(mockPublish).toHaveBeenCalledTimes(1);
      expect(mockEmitOrgIntent).not.toHaveBeenCalled();
    });

    it('a join that was not fresh publishes nothing', async () => {
      mockSetUpMembership.mockResolvedValue({
        outcome: 'join',
        agencyId: 'agency-1',
        fresh: false,
      });

      await setUpAgencyAndCompleteAction();

      expect(mockPublish).not.toHaveBeenCalled();
      expect(mockEmitOrgIntent).not.toHaveBeenCalled();
    });

    it('already_member completes onboarding and publishes nothing', async () => {
      mockSetUpMembership.mockResolvedValue({
        outcome: 'already_member',
        agencyId: 'agency-1',
        fresh: false,
      });

      const result = await setUpAgencyAndCompleteAction();

      expect(result).toMatchObject({ success: true, outcome: 'already_member' });
      expect(mockUpdate).toHaveBeenCalledTimes(1);
      expect(mockPublish).not.toHaveBeenCalled();
      expect(mockEmitOrgIntent).not.toHaveBeenCalled();
    });

    it('logs the set-up with its outcome', async () => {
      await setUpAgencyAndCompleteAction();

      expect(log.info).toHaveBeenCalledWith('Agency set up without an expert profile', {
        userId: 'user-1',
        outcome: 'provision',
        agencyId: 'agency-1',
      });
    });
  });

  describe('failures', () => {
    it('a thrown write returns retryable copy and never changes the mode', async () => {
      mockSetUpMembership.mockRejectedValue(new Error('db down'));

      const result = await setUpAgencyAndCompleteAction();

      expect(result).toMatchObject({ success: false, error: expect.stringMatching(/try again/i) });
      expect(mockUpdate).not.toHaveBeenCalled();
      expect(mockPublish).not.toHaveBeenCalled();
      expect(log.error).toHaveBeenCalledWith(
        'Agency set-up failed',
        expect.objectContaining({ userId: 'user-1', isCaptureConflict: false })
      );
    });

    it('a lost domain-capture race is flagged in the log and is retryable', async () => {
      mockSetUpMembership.mockRejectedValue(new MockCaptureConflict('lost the race'));

      const result = await setUpAgencyAndCompleteAction();

      expect(result).toMatchObject({ success: false, error: expect.stringMatching(/try again/i) });
      expect(log.error).toHaveBeenCalledWith(
        'Agency set-up failed',
        expect.objectContaining({ isCaptureConflict: true })
      );
    });

    it('a failed mode write after a fresh membership is retryable, and the notices already went out once', async () => {
      mockUpdate.mockRejectedValue(new Error('update failed'));

      const result = await setUpAgencyAndCompleteAction();

      expect(result).toMatchObject({ success: false, error: expect.stringMatching(/try again/i) });
      expect(mockPublish).toHaveBeenCalledTimes(1);
      expect(mockEmitOrgIntent).toHaveBeenCalledTimes(1);
    });

    it('the retry after a failed mode write resolves already_member and publishes nothing more', async () => {
      mockUpdate.mockRejectedValueOnce(new Error('update failed'));
      await setUpAgencyAndCompleteAction();
      mockPublish.mockClear();
      mockEmitOrgIntent.mockClear();
      mockSetUpMembership.mockResolvedValue({
        outcome: 'already_member',
        agencyId: 'agency-1',
        fresh: false,
      });

      const retry = await setUpAgencyAndCompleteAction();

      expect(retry).toMatchObject({ success: true, outcome: 'already_member' });
      expect(mockPublish).not.toHaveBeenCalled();
      expect(mockEmitOrgIntent).not.toHaveBeenCalled();
    });

    it('a missing user row is retryable and writes nothing', async () => {
      mockFindById.mockResolvedValue(undefined);

      const result = await setUpAgencyAndCompleteAction();

      expect(result).toMatchObject({ success: false });
      expect(mockSetUpMembership).not.toHaveBeenCalled();
    });
  });

  describe('gates', () => {
    it('refuses with no session', async () => {
      mockSessionObj = null;

      expect(await setUpAgencyAndCompleteAction()).toEqual({
        success: false,
        error: 'Unauthorized',
      });
      expect(mockSetUpMembership).not.toHaveBeenCalled();
    });

    it('⚠ a SUSPENDED account does no work at all', async () => {
      mockFindForSessionSync.mockResolvedValue({ status: 'suspended', deletedAt: null });

      expect(await setUpAgencyAndCompleteAction()).toEqual({
        success: false,
        error: 'Unauthorized',
      });
      expect(mockFindById).not.toHaveBeenCalled();
      expect(mockSetUpMembership).not.toHaveBeenCalled();
      expect(mockUpdate).not.toHaveBeenCalled();
    });

    it('refuses when the DB row says onboarding is complete, whatever the session says', async () => {
      mockFindById.mockResolvedValue({
        id: 'user-1',
        email: 'elena@cloudlinepartners.com',
        emailVerified: true,
        firstName: 'Elena',
        lastName: 'Morris',
        onboardingCompleted: true,
      });

      expect(await setUpAgencyAndCompleteAction()).toEqual({
        success: false,
        error: 'Onboarding already completed',
      });
      expect(mockSetUpMembership).not.toHaveBeenCalled();
      expect(mockUpdate).not.toHaveBeenCalled();
    });

    it('refuses once onboarding is complete', async () => {
      sessionUser().onboardingCompleted = true;

      expect(await setUpAgencyAndCompleteAction()).toEqual({
        success: false,
        error: 'Onboarding already completed',
      });
      expect(mockSetUpMembership).not.toHaveBeenCalled();
    });
  });
});
