import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('server-only', () => ({}));

const mocks = vi.hoisted(() => ({
  loadInputs: vi.fn(),
  findById: vi.fn(),
  reconcileFromRead: vi.fn(),
  logWarn: vi.fn(),
  logError: vi.fn(),
}));

vi.mock('@balo/db', () => ({
  expertSearchabilityRepository: { loadInputs: (...a: unknown[]) => mocks.loadInputs(...a) },
  usersRepository: { findById: (...a: unknown[]) => mocks.findById(...a) },
}));
vi.mock('@/lib/expert/searchability', () => ({
  reconcileFromRead: (...a: unknown[]) => mocks.reconcileFromRead(...a),
}));
vi.mock('@/lib/logging', () => ({
  log: { warn: mocks.logWarn, error: mocks.logError, info: vi.fn() },
}));

import type { SessionUser } from '@/lib/auth/session';
import { loadBookableStepsView, loadUnverifiedPhone } from './load-bookable-steps';

const FULL_INPUTS = {
  headline: 'Salesforce architect',
  bio: 'Ten years of delivery.',
  avatarUrl: 'https://example.com/a.png',
  rateCents: 5000,
  phoneVerifiedAt: null,
  userDeletedAt: null,
  agencyDepartedAt: null,
  calendarConnections: [],
  hasActiveAvailabilityRules: false,
  hasPayoutDetails: false,
};

function snapshot(inputs: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    inputs: { ...FULL_INPUTS, ...inputs },
    currentSearchable: false,
    currentBookable: false,
  };
}

function viewer(overrides: Partial<SessionUser> = {}): SessionUser {
  return { id: 'user-1', expertProfileId: 'profile-1', ...overrides } as SessionUser;
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.loadInputs.mockResolvedValue(snapshot());
  mocks.findById.mockResolvedValue({ phone: '+61412345678', phoneVerifiedAt: null });
  mocks.reconcileFromRead.mockResolvedValue({ changed: false });
});

describe('loadUnverifiedPhone', () => {
  it('returns a saved number that is not yet verified', async () => {
    expect(await loadUnverifiedPhone('user-1')).toBe('+61412345678');
  });

  it('returns null once the number is verified', async () => {
    mocks.findById.mockResolvedValue({ phone: '+61412345678', phoneVerifiedAt: new Date() });
    expect(await loadUnverifiedPhone('user-1')).toBeNull();
  });

  it('returns null when there is no number or no user', async () => {
    mocks.findById.mockResolvedValue({ phone: null, phoneVerifiedAt: null });
    expect(await loadUnverifiedPhone('user-1')).toBeNull();
    mocks.findById.mockResolvedValue(undefined);
    expect(await loadUnverifiedPhone('user-1')).toBeNull();
  });
});

describe('loadBookableStepsView', () => {
  it('derives the live steps and prefills the owner’s unverified number', async () => {
    const view = await loadBookableStepsView(viewer(), 'profile-1');

    expect(view).toEqual({
      bookable: false,
      missing: ['phone', 'calendar', 'availability'],
      blockedBeyondSteps: null,
      viewerIsExpert: true,
      unverifiedPhone: '+61412345678',
      calendarState: 'not_connected',
    });
    expect(mocks.loadInputs).toHaveBeenCalledWith('profile-1', undefined, { userId: 'user-1' });
  });

  it('reconciles the stored flags for the owner, carrying the impersonation fields', async () => {
    await loadBookableStepsView(
      viewer({ isImpersonating: true, impersonatorUserId: 'staff-1' }),
      'profile-1'
    );

    expect(mocks.reconcileFromRead).toHaveBeenCalledWith(
      expect.objectContaining({
        expertProfileId: 'profile-1',
        actorUserId: 'user-1',
        currentSearchable: false,
        currentBookable: false,
        actorImpersonating: true,
        actorImpersonatorUserId: 'staff-1',
      })
    );
  });

  it('never writes or reads a phone for a viewer who is not the expert', async () => {
    const view = await loadBookableStepsView(viewer({ id: 'admin-1' }), 'profile-2');

    expect(mocks.loadInputs).toHaveBeenCalledWith('profile-2', undefined, undefined);
    expect(mocks.reconcileFromRead).not.toHaveBeenCalled();
    expect(mocks.findById).not.toHaveBeenCalled();
    expect(view).toMatchObject({ viewerIsExpert: false, unverifiedPhone: null });
  });

  it.each([
    [[{ id: 'c1', credentialStatus: 'SYNC_PENDING' }], 'pending'],
    [[{ id: 'c1', credentialStatus: 'EXPIRED' }], 'needs_reconnect'],
  ] as const)(
    'reports the calendar state from the live connections (%#)',
    async (connections, expected) => {
      mocks.loadInputs.mockResolvedValue(snapshot({ calendarConnections: connections }));

      expect((await loadBookableStepsView(viewer(), 'profile-1'))?.calendarState).toBe(expected);
      expect(
        (await loadBookableStepsView(viewer({ id: 'admin-1' }), 'profile-2'))?.calendarState
      ).toBe(expected);
    }
  );

  it('skips the phone read when the number is already verified', async () => {
    mocks.loadInputs.mockResolvedValue(snapshot({ phoneVerifiedAt: new Date() }));

    const view = await loadBookableStepsView(viewer(), 'profile-1');

    expect(mocks.findById).not.toHaveBeenCalled();
    expect(view?.missing).toEqual(['calendar', 'availability']);
    expect(view?.unverifiedPhone).toBeNull();
  });

  it('still returns the view and logs when the reconcile throws', async () => {
    mocks.reconcileFromRead.mockRejectedValue(new Error('db down'));

    const view = await loadBookableStepsView(viewer(), 'profile-1');

    expect(view).not.toBeNull();
    expect(mocks.logError).toHaveBeenCalledWith(
      'Bookable steps: searchability reconcile failed',
      expect.objectContaining({ expertProfileId: 'profile-1', error: 'db down' })
    );
  });

  it('returns null and warns when the profile is gone', async () => {
    mocks.loadInputs.mockResolvedValue(undefined);

    expect(await loadBookableStepsView(viewer(), 'profile-1')).toBeNull();
    expect(mocks.logWarn).toHaveBeenCalledWith(
      'Bookable steps: expert profile not found',
      expect.objectContaining({ expertProfileId: 'profile-1' })
    );
  });

  it('reports an incomplete profile beyond the steps', async () => {
    mocks.loadInputs.mockResolvedValue(snapshot({ headline: null }));

    const view = await loadBookableStepsView(viewer({ id: 'admin-1' }), 'profile-2');

    expect(view?.blockedBeyondSteps).toBe('profile');
  });
});
