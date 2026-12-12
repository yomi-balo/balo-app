import { describe, it, expect, vi, beforeEach } from 'vitest';
import { log } from '@/lib/logging';

// ── Mocks ───────────────────────────────────────────────────────

vi.mock('server-only', () => ({}));

const mockResolve = vi.fn();
const mockFindById = vi.fn();
// BAL-568 — the account-liveness gate reads the LIVE row through `readLiveUserRow`.
const mockFindForSessionSync = vi.fn();
vi.mock('@balo/db', () => ({
  usersRepository: {
    findById: (...args: unknown[]) => mockFindById(...args),
    findForSessionSync: (...args: unknown[]) => mockFindForSessionSync(...args),
  },
  expertAgencyLinkRepository: { resolve: (...args: unknown[]) => mockResolve(...args) },
  partyMembershipsRepository: {},
}));

// `readLiveUserRow` is `React.cache()`'d; a unit test has no request scope, so pass it through.
vi.mock('react', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react')>();
  return { ...actual, cache: <T>(fn: T): T => fn };
});
vi.mock('@/lib/analytics/server', () => ({
  trackServerAndFlush: vi.fn(),
  AUTH_SERVER_EVENTS: { SESSION_INVALIDATED: 'auth_session_invalidated' },
}));

let mockSessionObj: Record<string, unknown> | null;
vi.mock('@/lib/auth/session', () => ({
  getSession: vi.fn(() => Promise.resolve(mockSessionObj)),
}));

import { resolveAgencySetupAction } from './resolve-agency-setup';

const LIVE_ROW = { status: 'active', deletedAt: null };

beforeEach(() => {
  vi.clearAllMocks();
  mockSessionObj = { user: { id: 'user-1', email: 'session-copy@acme.io' } };
  mockFindForSessionSync.mockResolvedValue(LIVE_ROW);
  mockFindById.mockResolvedValue({
    id: 'user-1',
    email: 'elena@cloudlinepartners.com',
    emailVerified: true,
    onboardingCompleted: false,
    firstName: 'Elena',
    lastName: 'Morris',
  });
  mockResolve.mockResolvedValue({ kind: 'provision', name: 'Cloudline Partners' });
});

describe('resolveAgencySetupAction', () => {
  it('resolves from the DB-sourced email and verified flag, never the session copy', async () => {
    await resolveAgencySetupAction();

    expect(mockResolve).toHaveBeenCalledWith('elena@cloudlinepartners.com', true);
  });

  it('provision: the suggested agency name and the email domain', async () => {
    expect(await resolveAgencySetupAction()).toEqual({
      kind: 'provision',
      agencyName: 'Cloudline Partners',
      domain: 'cloudlinepartners.com',
    });
  });

  it('provision with no suggested name falls back to the person-derived agency name', async () => {
    mockResolve.mockResolvedValue({ kind: 'provision', name: '' });

    const preview = await resolveAgencySetupAction();

    expect(preview).toMatchObject({ kind: 'provision' });
    expect(preview).toHaveProperty('agencyName', expect.stringContaining('Elena'));
  });

  it('join: the agency and its member count', async () => {
    mockResolve.mockResolvedValue({
      kind: 'join',
      agency: { id: 'agency-1', name: 'Cloudline Partners', memberCount: 6 },
    });
    mockFindById.mockResolvedValue({
      id: 'user-1',
      email: 'marcus@cloudlinepartners.com',
      emailVerified: true,
      onboardingCompleted: false,
    });

    expect(await resolveAgencySetupAction()).toEqual({
      kind: 'join',
      agencyName: 'Cloudline Partners',
      memberCount: 6,
    });
  });

  it.each(['unverified', 'personal_domain', 'company_domain'] as const)(
    'refused (%s): carries the reason, the email and its domain',
    async (reason) => {
      mockResolve.mockResolvedValue({ kind: 'solo', reason });

      expect(await resolveAgencySetupAction()).toEqual({
        kind: 'refused',
        reason,
        email: 'elena@cloudlinepartners.com',
        domain: 'cloudlinepartners.com',
      });
    }
  );

  describe('fails closed, never to a solo fallback', () => {
    it('no session', async () => {
      mockSessionObj = null;
      expect(await resolveAgencySetupAction()).toEqual({ kind: 'error' });
      expect(mockResolve).not.toHaveBeenCalled();
    });

    it('an account that has finished onboarding gets no preview', async () => {
      mockFindById.mockResolvedValue({
        id: 'user-1',
        email: 'elena@cloudlinepartners.com',
        emailVerified: true,
        onboardingCompleted: true,
        firstName: 'Elena',
        lastName: 'Morris',
      });
      mockResolve.mockResolvedValue({
        kind: 'join',
        agency: { id: 'agency-1', name: 'Cloudline Partners', memberCount: 6 },
      });

      expect(await resolveAgencySetupAction()).toEqual({ kind: 'error' });
      expect(mockResolve).not.toHaveBeenCalled();
    });

    it('a suspended account learns nothing and nothing is resolved', async () => {
      mockFindForSessionSync.mockResolvedValue({ status: 'suspended', deletedAt: null });

      expect(await resolveAgencySetupAction()).toEqual({ kind: 'error' });
      expect(mockFindById).not.toHaveBeenCalled();
      expect(mockResolve).not.toHaveBeenCalled();
    });

    it('no user row', async () => {
      mockFindById.mockResolvedValue(undefined);
      expect(await resolveAgencySetupAction()).toEqual({ kind: 'error' });
    });

    it('a thrown resolve is an error, logged as a warning', async () => {
      mockResolve.mockRejectedValue(new Error('db down'));

      expect(await resolveAgencySetupAction()).toEqual({ kind: 'error' });
      expect(log.warn).toHaveBeenCalledWith(
        'Agency set-up preview failed',
        expect.objectContaining({ userId: 'user-1', error: 'db down' })
      );
    });
  });
});
