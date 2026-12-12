import { describe, it, expect, vi, beforeEach } from 'vitest';

// BAL-568 — the seams re-read the LIVE `users` row; this suite is not about that gate.
vi.mock('@/lib/auth/live-user', async () => (await import('@/test/live-user-double')).mock);

vi.mock('server-only', () => ({}));

const mockSave = vi.fn();
let mockSessionObj: Record<string, unknown>;

vi.mock('@/lib/auth/session', () => ({
  getSession: vi.fn(() => Promise.resolve(mockSessionObj)),
}));

vi.mock('@/lib/logging', () => ({
  log: { info: vi.fn(), error: vi.fn(), warn: vi.fn() },
  errorMessage: (e: unknown) => (e instanceof Error ? e.message : String(e)),
}));

const mockCountWorkInFlight = vi.fn();
const mockFindApprovalById = vi.fn();
const mockFindPublicVisibility = vi.fn();
vi.mock('@balo/db', () => ({
  expertsRepository: {
    findApprovalById: (...args: unknown[]) => mockFindApprovalById(...args),
    countWorkInFlight: (...args: unknown[]) => mockCountWorkInFlight(...args),
    findPublicVisibility: (...args: unknown[]) => mockFindPublicVisibility(...args),
  },
}));

const mockInternalApiFetch = vi.fn();
vi.mock('@/lib/api/internal-api', () => ({
  internalApiFetch: (...args: unknown[]) => mockInternalApiFetch(...args),
}));

import { getScheduleAction } from './get-schedule';
import { log } from '@/lib/logging';
import {
  APPROVED_PROFILE_ROW,
  itEnforcesApprovedExpertGate,
} from '@/test/fixtures/approved-expert-gate-cases';

const EXPERT_SESSION = {
  user: {
    onboardingCompleted: true,
    id: 'user-1',
    email: 'expert@example.com',
    activeMode: 'expert',
    expertProfileId: 'profile-1',
  },
  save: mockSave,
};

const SCHEDULE = {
  timezone: 'Australia/Melbourne',
  bookingSettings: {
    bufferBeforeMinutes: 0,
    bufferAfterMinutes: 0,
    minimumNoticeMinutes: 0,
  },
  rules: [{ dayOfWeek: 1, startTime: '09:00', endTime: '17:00' }],
  availableForWork: true,
};

const WORK_IN_FLIGHT = { upcomingConsultations: 2, activeProjects: 1 };

describe('getScheduleAction', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockSessionObj = { ...EXPERT_SESSION };
    mockCountWorkInFlight.mockResolvedValue(WORK_IN_FLIGHT);
    mockFindPublicVisibility.mockResolvedValue({ availableForWork: true });
    mockFindApprovalById.mockResolvedValue(APPROVED_PROFILE_ROW);
  });

  it('throws when there is no session user', async () => {
    mockSessionObj = { save: mockSave };
    await expect(getScheduleAction()).rejects.toThrow('Unauthorized');
  });

  describe('approved expert guard', () => {
    itEnforcesApprovedExpertGate({
      setSessionUser: (u) => {
        mockSessionObj = {
          user: { ...EXPERT_SESSION.user, ...u, expertProfileId: u.expertProfileId ?? undefined },
          save: mockSave,
        };
      },
      setProfileRow: (row) => mockFindApprovalById.mockResolvedValue(row),
      findApprovalById: mockFindApprovalById,
      run: () => {
        mockInternalApiFetch.mockResolvedValue(SCHEDULE);
        return getScheduleAction();
      },
      expectAllowed: (result) =>
        expect(result).toEqual(expect.objectContaining({ expertProfileId: 'profile-1' })),
      expectRefused: (result) => expect(result).toBeNull(),
      expectNoSideEffect: () => expect(mockInternalApiFetch).not.toHaveBeenCalled(),
    });

    it('returns null, without throwing, when the guard read fails', async () => {
      mockFindApprovalById.mockRejectedValue(new Error('DB down'));
      expect(await getScheduleAction()).toBeNull();
      expect(mockInternalApiFetch).not.toHaveBeenCalled();
    });
  });

  it('sends only the session-derived expertProfileId and returns the schedule', async () => {
    mockInternalApiFetch.mockResolvedValueOnce(SCHEDULE);

    const result = await getScheduleAction();

    expect(result).toEqual({
      ...SCHEDULE,
      expertProfileId: 'profile-1',
      workInFlight: WORK_IN_FLIGHT,
      publiclyVisible: true,
    });
    expect(mockCountWorkInFlight).toHaveBeenCalledWith('profile-1', expect.any(Date));
    expect(mockInternalApiFetch).toHaveBeenCalledWith(
      '/api/experts/profile-1/schedule',
      {},
      'schedule-api'
    );
  });

  it('reports publiclyVisible false when the public visibility read finds nothing', async () => {
    mockInternalApiFetch.mockResolvedValueOnce(SCHEDULE);
    mockFindPublicVisibility.mockResolvedValueOnce(null);

    const result = await getScheduleAction();

    expect(mockFindPublicVisibility).toHaveBeenCalledWith('profile-1');
    expect(result?.publiclyVisible).toBe(false);
  });

  it('falls back to publiclyVisible true and warns when the visibility read fails', async () => {
    mockInternalApiFetch.mockResolvedValueOnce(SCHEDULE);
    mockFindPublicVisibility.mockRejectedValueOnce(new Error('db down'));

    const result = await getScheduleAction();

    expect(result?.publiclyVisible).toBe(true);
    expect(log.warn).toHaveBeenCalled();
    expect(log.error).not.toHaveBeenCalled();
  });

  it('returns the paused flag from the API', async () => {
    mockInternalApiFetch.mockResolvedValueOnce({ ...SCHEDULE, availableForWork: false });

    const result = await getScheduleAction();

    expect(result?.availableForWork).toBe(false);
  });

  it('falls back to zero counts and warns when the in-flight count fails', async () => {
    mockInternalApiFetch.mockResolvedValueOnce(SCHEDULE);
    mockCountWorkInFlight.mockRejectedValueOnce(new Error('db down'));

    const result = await getScheduleAction();

    expect(result).toEqual({
      ...SCHEDULE,
      expertProfileId: 'profile-1',
      workInFlight: { upcomingConsultations: 0, activeProjects: 0 },
      publiclyVisible: true,
    });
    expect(log.warn).toHaveBeenCalled();
    expect(log.error).not.toHaveBeenCalled();
  });

  it('returns null and logs on API failure', async () => {
    mockInternalApiFetch.mockRejectedValueOnce(new Error('Network error'));

    const result = await getScheduleAction();

    expect(result).toBeNull();
    expect(log.error).toHaveBeenCalled();
  });
});
