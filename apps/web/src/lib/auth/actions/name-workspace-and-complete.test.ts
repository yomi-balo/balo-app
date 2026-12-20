import { describe, it, expect, vi, beforeEach } from 'vitest';
import { log } from '@/lib/logging';

// ── Mocks ───────────────────────────────────────────────────────

const {
  mockUpdateName,
  mockPromote,
  mockFindById,
  mockUsersUpdate,
  mockPublish,
  mockEmitOrg,
  mockFindForSessionSync,
  mockGetMemberRole,
  mockTrack,
} = vi.hoisted(() => ({
  mockUpdateName: vi.fn(),
  mockPromote: vi.fn(),
  mockFindById: vi.fn(),
  mockUsersUpdate: vi.fn(),
  mockPublish: vi.fn<(...a: unknown[]) => Promise<void>>(() => Promise.resolve()),
  mockEmitOrg: vi.fn(),
  // BAL-568 — the account-liveness gate reads the LIVE row through `readLiveUserRow`.
  mockFindForSessionSync: vi.fn(),
  mockGetMemberRole: vi.fn(),
  mockTrack: vi.fn(),
}));

vi.mock('@balo/db', () => ({
  companiesRepository: { updateNameAndCountry: mockUpdateName, promoteToOrganization: mockPromote },
  usersRepository: {
    findById: mockFindById,
    update: mockUsersUpdate,
    findForSessionSync: mockFindForSessionSync,
  },
  partyMembershipsRepository: { getMemberRole: mockGetMemberRole },
}));

// `readLiveUserRow` is `React.cache()`'d; a unit test has no request scope, so pass it through.
vi.mock('react', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react')>();
  return { ...actual, cache: <T>(fn: T): T => fn };
});
vi.mock('@/lib/analytics/server', () => ({
  trackServerAndFlush: (...a: unknown[]) => mockTrack(...a),
  AUTH_SERVER_EVENTS: { SESSION_INVALIDATED: 'auth_session_invalidated' },
  COMPANY_SERVER_EVENTS: { COUNTRY_SET: 'company_country_set' },
}));

const LIVE_ROW = { status: 'active', deletedAt: null };
const SUSPENDED_ROW = { status: 'suspended', deletedAt: null };

// `@balo/shared/domains` runs for REAL (never the session copy): gmail.com →
// freemail, acme.io → corporate. Only the DB email drives the promote gate.
vi.mock('@/lib/notifications/publish', () => ({ publishNotificationEvent: mockPublish }));
vi.mock('@/lib/analytics/org-intent', () => ({ emitOrgCreatedAtIntent: mockEmitOrg }));

const mockSave = vi.fn();
let mockSessionObj: Record<string, unknown>;
vi.mock('@/lib/auth/session', () => ({
  getSession: vi.fn(() => Promise.resolve(mockSessionObj)),
}));

import { nameWorkspaceAndCompleteAction } from './name-workspace-and-complete';

const RETRYABLE = "We couldn't save that just now. Please try again.";

// ── Tests ───────────────────────────────────────────────────────

describe('nameWorkspaceAndCompleteAction', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockUpdateName.mockResolvedValue({ id: 'company-1', name: 'Acme Corp' });
    mockUsersUpdate.mockResolvedValue({});
    mockPublish.mockResolvedValue(undefined);
    mockSave.mockResolvedValue(undefined);
    // DEFAULT: freemail + verified → the personal-rename path (keeps the guard /
    // success-path suites unchanged). Corporate cases override per-test.
    mockFindById.mockResolvedValue({ id: 'user-1', email: 'jane@gmail.com', emailVerified: true });
    mockFindForSessionSync.mockResolvedValue(LIVE_ROW);
    mockGetMemberRole.mockResolvedValue('owner');
    mockSessionObj = {
      user: {
        id: 'user-1',
        companyId: 'company-1',
        companyName: 'Personal Workspace',
        companyRole: 'owner',
        activeMode: 'client',
        onboardingCompleted: false,
      },
      save: mockSave,
    };
  });

  describe('input validation', () => {
    it('rejects an empty / whitespace-only name without touching the DB', async () => {
      const result = await nameWorkspaceAndCompleteAction('   ', 'AU');
      expect(result).toEqual({ success: false, error: 'Enter a name for your workspace' });
      expect(mockFindById).not.toHaveBeenCalled();
      expect(mockUpdateName).not.toHaveBeenCalled();
      expect(mockPromote).not.toHaveBeenCalled();
      expect(mockUsersUpdate).not.toHaveBeenCalled();
    });

    it('rejects a name longer than 120 characters', async () => {
      const result = await nameWorkspaceAndCompleteAction('a'.repeat(121), 'AU');
      expect(result).toEqual({ success: false, error: 'That name is too long' });
      expect(mockFindById).not.toHaveBeenCalled();
      expect(mockUpdateName).not.toHaveBeenCalled();
    });
  });

  describe('BAL-712 — company country', () => {
    it('rejects a missing country without touching the DB', async () => {
      const result = await nameWorkspaceAndCompleteAction('Acme Corp', '');
      expect(result).toEqual({ success: false, error: "Choose your company's country" });
      expect(mockFindById).not.toHaveBeenCalled();
      expect(mockUpdateName).not.toHaveBeenCalled();
      expect(mockPromote).not.toHaveBeenCalled();
    });

    it('rejects an off-list country without touching the DB', async () => {
      const result = await nameWorkspaceAndCompleteAction('Acme Corp', 'ZZ');
      expect(result).toEqual({ success: false, error: "Choose your company's country" });
      expect(mockUpdateName).not.toHaveBeenCalled();
      expect(mockPromote).not.toHaveBeenCalled();
    });

    it('normalises the country to uppercase on the rename arm', async () => {
      await nameWorkspaceAndCompleteAction('Acme Corp', ' gb ');
      expect(mockUpdateName).toHaveBeenCalledWith('company-1', {
        name: 'Acme Corp',
        countryCode: 'GB',
      });
    });

    it('emits company_country_set with source onboarding after the session is saved', async () => {
      await nameWorkspaceAndCompleteAction('Acme Corp', 'AU');
      expect(mockTrack).toHaveBeenCalledWith('company_country_set', {
        source: 'onboarding',
        country_code: 'AU',
        company_id: 'company-1',
        distinct_id: 'user-1',
      });
      expect(mockSave.mock.invocationCallOrder[0]).toBeLessThan(
        mockTrack.mock.invocationCallOrder[0] ?? 0
      );
    });

    it('persists the country on the promote arm and emits the event', async () => {
      mockFindById.mockResolvedValue({ id: 'user-1', email: 'a@acme.io', emailVerified: true });
      mockPromote.mockResolvedValue({
        outcome: 'promoted',
        company: { id: 'company-1', name: 'Acme' },
      });

      await nameWorkspaceAndCompleteAction('Acme', 'NZ');

      expect(mockPromote).toHaveBeenCalledWith(expect.objectContaining({ countryCode: 'NZ' }));
      expect(mockTrack).toHaveBeenCalledWith(
        'company_country_set',
        expect.objectContaining({ source: 'onboarding', country_code: 'NZ' })
      );
    });

    it('persists the country on the conflict-fallback rename', async () => {
      mockFindById.mockResolvedValue({ id: 'user-1', email: 'a@acme.io', emailVerified: true });
      mockPromote.mockResolvedValue({ outcome: 'domain_conflict_same_type' });

      await nameWorkspaceAndCompleteAction('Acme', 'AU');

      expect(mockUpdateName).toHaveBeenCalledWith('company-1', {
        name: 'Acme',
        countryCode: 'AU',
      });
    });

    it('emits nothing when the write fails', async () => {
      mockUpdateName.mockRejectedValue(new Error('DB error'));
      await nameWorkspaceAndCompleteAction('Acme Corp', 'AU');
      expect(mockTrack).not.toHaveBeenCalled();
    });
  });

  /** BAL-568 — one of the bounded `getSession()`-only set; the gate runs before the write. */
  describe('BAL-568 — account liveness', () => {
    it('⚠ refuses a SUSPENDED actor before any repository read or write', async () => {
      mockFindForSessionSync.mockResolvedValue(SUSPENDED_ROW);

      const result = await nameWorkspaceAndCompleteAction('Acme Corp', 'AU');

      expect(result).toEqual({ success: false, error: 'Unauthorized' });
      expect(mockFindById).not.toHaveBeenCalled();
      expect(mockUpdateName).not.toHaveBeenCalled();
      expect(mockPromote).not.toHaveBeenCalled();
      expect(mockUsersUpdate).not.toHaveBeenCalled();
    });

    it('fails CLOSED when the live-row read throws', async () => {
      mockFindForSessionSync.mockRejectedValue(new Error('connection terminated'));

      const result = await nameWorkspaceAndCompleteAction('Acme Corp', 'AU');

      expect(result).toEqual({ success: false, error: 'Unauthorized' });
      expect(mockUpdateName).not.toHaveBeenCalled();
    });

    it('⚠ an unauthenticated caller pays ZERO live-row reads', async () => {
      mockSessionObj = { save: mockSave };

      await nameWorkspaceAndCompleteAction('Acme Corp', 'AU');

      expect(mockFindForSessionSync).not.toHaveBeenCalled();
    });
  });

  describe('authentication guards', () => {
    it('returns Unauthorized when there is no session user', async () => {
      mockSessionObj = { save: mockSave };
      const result = await nameWorkspaceAndCompleteAction('Acme Corp', 'AU');
      expect(result).toEqual({ success: false, error: 'Unauthorized' });
      expect(mockFindById).not.toHaveBeenCalled();
      expect(mockUpdateName).not.toHaveBeenCalled();
    });

    it('rejects when onboarding is already completed', async () => {
      (mockSessionObj.user as Record<string, unknown>).onboardingCompleted = true;
      const result = await nameWorkspaceAndCompleteAction('Acme Corp', 'AU');
      expect(result).toEqual({ success: false, error: 'Onboarding already completed' });
      expect(mockFindById).not.toHaveBeenCalled();
      expect(mockUpdateName).not.toHaveBeenCalled();
    });

    it('rejects a plain member without touching the DB (least-privilege)', async () => {
      mockGetMemberRole.mockResolvedValue('member');
      const result = await nameWorkspaceAndCompleteAction('Acme Corp', 'AU');
      expect(result).toEqual({ success: false, error: 'Unauthorized' });
      expect(mockFindById).not.toHaveBeenCalled();
      expect(mockUpdateName).not.toHaveBeenCalled();
      expect(mockPromote).not.toHaveBeenCalled();
      expect(mockUsersUpdate).not.toHaveBeenCalled();
    });

    it('allows an admin (holds manage_members)', async () => {
      mockGetMemberRole.mockResolvedValue('admin');
      const result = await nameWorkspaceAndCompleteAction('Acme Corp', 'AU');
      expect(result).toEqual({ success: true, data: { redirectTo: '/dashboard' } });
      expect(mockGetMemberRole).toHaveBeenCalledWith('company', 'company-1', 'user-1');
    });

    it('rejects a caller with no live membership', async () => {
      mockGetMemberRole.mockResolvedValue(undefined);
      const result = await nameWorkspaceAndCompleteAction('Acme Corp', 'AU');
      expect(result).toEqual({ success: false, error: 'Unauthorized' });
      expect(mockFindById).not.toHaveBeenCalled();
      expect(mockUsersUpdate).not.toHaveBeenCalled();
    });

    it('returns the retryable error without throwing when the membership read fails', async () => {
      mockGetMemberRole.mockRejectedValue(new Error('db down'));
      const result = await nameWorkspaceAndCompleteAction('Acme Corp', 'AU');
      expect(result).toEqual({ success: false, error: RETRYABLE });
      expect(mockFindById).not.toHaveBeenCalled();
      expect(mockUsersUpdate).not.toHaveBeenCalled();
    });
  });

  describe('personal workspace path (freemail / unverified)', () => {
    it('renames the company with the trimmed name (freemail default)', async () => {
      await nameWorkspaceAndCompleteAction('  Acme Corp  ', 'AU');
      expect(mockUpdateName).toHaveBeenCalledWith('company-1', {
        name: 'Acme Corp',
        countryCode: 'AU',
      });
      expect(mockPromote).not.toHaveBeenCalled();
    });

    it('completes onboarding in client mode', async () => {
      await nameWorkspaceAndCompleteAction('Acme Corp', 'AU');
      expect(mockUsersUpdate).toHaveBeenCalledWith('user-1', {
        activeMode: 'client',
        onboardingCompleted: true,
      });
    });

    it('refreshes the session and saves it, then returns the dashboard redirect', async () => {
      const result = await nameWorkspaceAndCompleteAction('Acme Corp', 'AU');
      const user = mockSessionObj.user as Record<string, unknown>;
      expect(user.onboardingCompleted).toBe(true);
      expect(user.activeMode).toBe('client');
      expect(user.companyName).toBe('Acme Corp'); // sourced from the returned row
      expect(mockSave).toHaveBeenCalledOnce();
      expect(result).toEqual({ success: true, data: { redirectTo: '/dashboard' } });
    });

    it('stays personal (never promotes) for a VERIFIED CORPORATE email that is nonetheless unverified-gated', async () => {
      // Corporate domain but the DB says the email is NOT verified → stays personal.
      mockFindById.mockResolvedValue({ id: 'user-1', email: 'a@acme.io', emailVerified: false });

      const result = await nameWorkspaceAndCompleteAction('Acme', 'AU');

      expect(mockPromote).not.toHaveBeenCalled();
      expect(mockUpdateName).toHaveBeenCalledWith('company-1', {
        name: 'Acme',
        countryCode: 'AU',
      });
      expect(mockEmitOrg).not.toHaveBeenCalled();
      expect(mockPublish).not.toHaveBeenCalled();
      expect(result).toEqual({ success: true, data: { redirectTo: '/dashboard' } });
    });

    it('does not emit or publish anything on the freemail path', async () => {
      await nameWorkspaceAndCompleteAction('Acme Corp', 'AU');
      expect(mockEmitOrg).not.toHaveBeenCalled();
      expect(mockPublish).not.toHaveBeenCalled();
    });
  });

  describe('corporate + verified → promote to organization', () => {
    beforeEach(() => {
      mockFindById.mockResolvedValue({ id: 'user-1', email: 'a@acme.io', emailVerified: true });
    });

    it('promotes with the extracted domain and does NOT call updateName', async () => {
      mockPromote.mockResolvedValue({
        outcome: 'promoted',
        company: { id: 'company-1', name: 'Acme' },
      });

      const result = await nameWorkspaceAndCompleteAction('Acme', 'AU');

      expect(mockPromote).toHaveBeenCalledWith({
        companyId: 'company-1',
        name: 'Acme',
        domain: 'acme.io',
        countryCode: 'AU',
        actorUserId: 'user-1',
      });
      expect(mockUpdateName).not.toHaveBeenCalled();
      expect(result).toEqual({ success: true, data: { redirectTo: '/dashboard' } });
    });

    it('emits org_created_at_intent and publishes company.provisioned (post-commit)', async () => {
      mockPromote.mockResolvedValue({
        outcome: 'promoted',
        company: { id: 'company-1', name: 'Acme' },
      });

      await nameWorkspaceAndCompleteAction('Acme', 'AU');

      expect(mockEmitOrg).toHaveBeenCalledWith('company', 'corporate', 'user-1');
      expect(mockPublish).toHaveBeenCalledWith('company.provisioned', {
        correlationId: 'company-1',
        companyId: 'company-1',
        ownerUserId: 'user-1',
      });
    });

    it('caches the promoted org name in the session and completes onboarding', async () => {
      mockPromote.mockResolvedValue({
        outcome: 'promoted',
        company: { id: 'company-1', name: 'Acme' },
      });

      await nameWorkspaceAndCompleteAction('Acme', 'AU');

      const user = mockSessionObj.user as Record<string, unknown>;
      expect(user.companyName).toBe('Acme');
      expect(user.onboardingCompleted).toBe(true);
      expect(user.activeMode).toBe('client');
      expect(mockUsersUpdate).toHaveBeenCalledWith('user-1', {
        activeMode: 'client',
        onboardingCompleted: true,
      });
      expect(mockSave).toHaveBeenCalledOnce();
    });

    it('same-type conflict (a live company owns the domain) → falls back to a personal rename (no error)', async () => {
      mockPromote.mockResolvedValue({ outcome: 'domain_conflict_same_type' });

      const result = await nameWorkspaceAndCompleteAction('Acme', 'AU');

      // Retry is futile (the live owner never disappears), so onboarding completes
      // NON-BLOCKED as a personal workspace — identical to the other-type branch.
      expect(mockUpdateName).toHaveBeenCalledWith('company-1', {
        name: 'Acme',
        countryCode: 'AU',
      });
      expect(mockEmitOrg).not.toHaveBeenCalled();
      expect(mockPublish).not.toHaveBeenCalled();
      expect(result).toEqual({ success: true, data: { redirectTo: '/dashboard' } });
    });

    it('retryable conflict (transient release race) → retryable error, nothing changed (no completion)', async () => {
      mockPromote.mockResolvedValue({ outcome: 'domain_conflict_retryable' });

      const result = await nameWorkspaceAndCompleteAction('Acme', 'AU');

      expect(result).toEqual({ success: false, error: RETRYABLE });
      expect(mockUpdateName).not.toHaveBeenCalled();
      expect(mockUsersUpdate).not.toHaveBeenCalled();
      expect(mockSave).not.toHaveBeenCalled();
      expect(mockEmitOrg).not.toHaveBeenCalled();
      expect(mockPublish).not.toHaveBeenCalled();
    });

    it('other-type conflict → falls back to a personal rename (stays personal, no error)', async () => {
      mockPromote.mockResolvedValue({ outcome: 'domain_conflict_other_type' });

      const result = await nameWorkspaceAndCompleteAction('Acme', 'AU');

      expect(mockUpdateName).toHaveBeenCalledWith('company-1', {
        name: 'Acme',
        countryCode: 'AU',
      });
      expect(mockEmitOrg).not.toHaveBeenCalled();
      expect(mockPublish).not.toHaveBeenCalled();
      expect(result).toEqual({ success: true, data: { redirectTo: '/dashboard' } });
    });

    it('swallows a notification publish rejection — promote still succeeds', async () => {
      mockPromote.mockResolvedValue({
        outcome: 'promoted',
        company: { id: 'company-1', name: 'Acme' },
      });
      mockPublish.mockRejectedValue(new Error('publish boom'));

      const result = await nameWorkspaceAndCompleteAction('Acme', 'AU');

      expect(result).toEqual({ success: true, data: { redirectTo: '/dashboard' } });
      expect(mockEmitOrg).toHaveBeenCalledWith('company', 'corporate', 'user-1');
    });
  });

  describe('error handling', () => {
    it('returns retryable and does NOT complete when the authoritative user row is missing', async () => {
      mockFindById.mockResolvedValue(undefined);

      const result = await nameWorkspaceAndCompleteAction('Acme Corp', 'AU');

      expect(result).toEqual({ success: false, error: RETRYABLE });
      expect(mockPromote).not.toHaveBeenCalled();
      expect(mockUpdateName).not.toHaveBeenCalled();
      expect(mockUsersUpdate).not.toHaveBeenCalled();
      expect(mockSave).not.toHaveBeenCalled();
    });

    it('returns a retryable error and logs when the rename throws', async () => {
      mockUpdateName.mockRejectedValue(new Error('DB error'));
      const result = await nameWorkspaceAndCompleteAction('Acme Corp', 'AU');
      expect(result).toEqual({ success: false, error: RETRYABLE });
      expect(mockSave).not.toHaveBeenCalled();
      expect(vi.mocked(log.error)).toHaveBeenCalled();
    });
  });

  describe('BAL-494 / ADR-1053 — workspace name patch', () => {
    it('the capability gate still passes with a NULL active_company_id (unchanged pre-onboarding behaviour)', async () => {
      // No `activeCompanyId` concept in the session at all — this pins that the guard
      // (`manage_members`) is untouched by BAL-494.
      const result = await nameWorkspaceAndCompleteAction('Acme Corp', 'AU');
      expect(result).toEqual({ success: true, data: { redirectTo: '/dashboard' } });
    });

    it('patches activeWorkspace.name alongside companyName', async () => {
      const workspace = {
        type: 'company' as const,
        key: 'company:company-1',
        companyId: 'company-1',
        name: 'Personal Workspace',
        via: 'membership' as const,
        isPersonal: true,
      };
      (mockSessionObj.user as Record<string, unknown>).activeWorkspace = workspace;

      await nameWorkspaceAndCompleteAction('Acme Corp', 'AU');

      const user = mockSessionObj.user as { activeWorkspace: typeof workspace };
      expect(user.activeWorkspace.name).toBe('Acme Corp');
      // Every other field on the workspace is preserved.
      expect(user.activeWorkspace).toMatchObject({ companyId: 'company-1', via: 'membership' });
    });

    it('does NOT patch activeWorkspace when it names a DIFFERENT company', async () => {
      const otherWorkspace = {
        type: 'company' as const,
        key: 'company:other-co',
        companyId: 'other-co',
        name: 'Other Co',
        via: 'membership' as const,
        isPersonal: false,
      };
      (mockSessionObj.user as Record<string, unknown>).activeWorkspace = otherWorkspace;

      await nameWorkspaceAndCompleteAction('Acme Corp', 'AU');

      const user = mockSessionObj.user as { activeWorkspace: typeof otherWorkspace };
      expect(user.activeWorkspace.name).toBe('Other Co');
    });

    it('never writes a workspace LIST onto the session (cookie budget)', async () => {
      // The rename used to re-map a sealed `workspaces[]` too. That field is gone: the list
      // crossed the browser's 4096-byte cookie limit at five company workspaces and an
      // oversized `Set-Cookie` is silently discarded. See `lib/auth/session-cookie-size.test.ts`.
      const workspace = {
        type: 'company' as const,
        key: 'company:company-1',
        companyId: 'company-1',
        name: 'Personal Workspace',
        via: 'membership' as const,
        isPersonal: true,
      };
      (mockSessionObj.user as Record<string, unknown>).activeWorkspace = workspace;

      await nameWorkspaceAndCompleteAction('Acme Corp', 'AU');

      expect(mockSessionObj.user).not.toHaveProperty('workspaces');
    });

    it('does not crash when the session carries no activeWorkspace yet (pre-BAL-494 mid-onboarding)', async () => {
      // activeWorkspace is simply absent — default mockSessionObj shape.
      const result = await nameWorkspaceAndCompleteAction('Acme Corp', 'AU');
      expect(result).toEqual({ success: true, data: { redirectTo: '/dashboard' } });
      expect((mockSessionObj.user as Record<string, unknown>).activeWorkspace).toBeUndefined();
    });
  });
});
