import { describe, it, expect, vi, beforeEach } from 'vitest';
import { NextRequest } from 'next/server';
import type { ActiveWorkspacePointer } from '@balo/shared/workspaces';
import {
  encodeSealedPlatformCapabilities,
  type SealedPlatformCapabilityIndexes,
} from '@balo/shared/authz';

// ── Mocks ───────────────────────────────────────────────────────

const mockFindForSessionSync = vi.fn();
const mockUpdate = vi.fn();
vi.mock('@balo/db', () => ({
  usersRepository: {
    findForSessionSync: (...args: unknown[]) => mockFindForSessionSync(...args),
    update: (...args: unknown[]) => mockUpdate(...args),
  },
}));

const mockGetSession = vi.fn();
vi.mock('@/lib/auth/session', () => ({
  getSession: () => mockGetSession(),
}));

const { mockLogInfo, mockLogWarn } = vi.hoisted(() => ({
  mockLogInfo: vi.fn(),
  mockLogWarn: vi.fn(),
}));
vi.mock('@/lib/logging', () => ({
  log: {
    info: mockLogInfo,
    warn: mockLogWarn,
    error: vi.fn(),
  },
}));

// BAL-568 — this route emits the `page` arm of `auth_session_invalidated`. ⚠ THE MOCK IS
// REQUIRED, not merely convenient: `trackServerAndFlush` calls next/server's `after()`, which
// THROWS outside a request scope ("`after` was called outside a request scope").
const { mockTrackServerAndFlush } = vi.hoisted(() => ({ mockTrackServerAndFlush: vi.fn() }));
vi.mock('@/lib/analytics/server', () => ({
  trackServerAndFlush: mockTrackServerAndFlush,
  AUTH_SERVER_EVENTS: { SESSION_INVALIDATED: 'auth_session_invalidated' },
}));

const PERSONAL_ID = 'company-1';
// BAL-507 (R-A) — the ROUTE writes the narrow pointer via `applyWorkspaceDerivationToSession
// User`, never a full `Workspace` (`via` / `isPersonal` / `role`). Assertions that read
// `session.user.activeWorkspace` after the route runs must compare against this 4-key shape.
const COMPANY_WORKSPACE_POINTER = {
  type: 'company' as const,
  key: `company:${PERSONAL_ID}`,
  companyId: PERSONAL_ID,
  name: 'Test Company',
};
const EXPERT_WORKSPACE = { type: 'expert' as const, key: 'expert' };

type ExpertFacts = {
  expertProfile: 'none' | 'unapproved' | 'approved';
  hasLiveAgencyMembership: boolean;
  managesNonSoloAgency: boolean;
};

/** The facts `holdsExpertWorkspace` decides from, one per population the session sync sees. */
const FACTS = {
  approvedExpert: {
    expertProfile: 'approved',
    hasLiveAgencyMembership: false,
    managesNonSoloAgency: false,
  },
  /** A pending solo applicant, and a pending base member of an agency, look identical here. */
  pendingApplicant: {
    expertProfile: 'unapproved',
    hasLiveAgencyMembership: true,
    managesNonSoloAgency: false,
  },
  /** An owner or admin of a non-solo agency whose own application is in review. */
  pendingAgencyManager: {
    expertProfile: 'unapproved',
    hasLiveAgencyMembership: true,
    managesNonSoloAgency: true,
  },
  agencyMemberNoProfile: {
    expertProfile: 'none',
    hasLiveAgencyMembership: true,
    managesNonSoloAgency: false,
  },
  noProfileNoMembership: {
    expertProfile: 'none',
    hasLiveAgencyMembership: false,
    managesNonSoloAgency: false,
  },
} satisfies Record<string, ExpertFacts>;

function materials(overrides: Record<string, unknown> = {}) {
  return {
    input: {
      expertWorkspace: FACTS.noProfileNoMembership,
      memberships: [
        { companyId: PERSONAL_ID, name: 'Test Company', isPersonal: true, role: 'owner' },
      ],
      eligibleCompanyIds: [PERSONAL_ID],
      representedCompanies: [],
    },
    stored: { activeMode: 'client', activeCompanyId: null },
    ...overrides,
  };
}

/**
 * Materials for an actor whose DB row still says `active_mode:'expert'`. `facts` decides
 * whether an expert workspace is derivable — i.e. whether the route's narrow repair write
 * fires. Hoisted because three cases need the identical block (Sonar duplication gate).
 */
function expertModeMaterials(facts: ExpertFacts) {
  return materials({
    input: {
      expertWorkspace: facts,
      memberships: [
        { companyId: PERSONAL_ID, name: 'Test Company', isPersonal: true, role: 'owner' },
      ],
      eligibleCompanyIds: [PERSONAL_ID],
      representedCompanies: [],
    },
    stored: { activeMode: 'expert', activeCompanyId: null },
  });
}

const mockLoadWorkspaceDerivationMaterials = vi.fn();
vi.mock('@/lib/workspaces/derive-workspaces', () => ({
  loadWorkspaceDerivationMaterials: (...args: unknown[]) =>
    mockLoadWorkspaceDerivationMaterials(...args),
}));

import { GET } from './route';

// ── Helpers ─────────────────────────────────────────────────────

const BASE_URL = 'http://localhost:3000';

function makeRequest(queryString = ''): NextRequest {
  const suffix = queryString ? `?${queryString}` : '';
  const url = `${BASE_URL}/api/auth/session-sync${suffix}`;
  return new NextRequest(new URL(url));
}

function createMockSession(userOverrides: Record<string, unknown> = {}) {
  return {
    user: {
      id: 'user-1',
      email: 'test@example.com',
      firstName: 'Test',
      lastName: 'User',
      activeMode: 'client',
      platformRole: 'user',
      onboardingCompleted: true,
      companyId: 'company-1',
      companyName: 'Test Company',
      companyRole: 'owner',
      expertProfileId: undefined,
      // BAL-494 / ADR-1053 — typed (not left to inference) so the route's mutations of
      // `session.user.activeWorkspace` (asserted on below) typechecks. BAL-507 (R-A): the
      // sealed field is an `ActiveWorkspacePointer`, not a `Workspace`.
      activeWorkspace: undefined as ActiveWorkspacePointer | undefined,
      // BAL-560 — typed (not left to inference) so the override patch assertions typecheck.
      // BAL-558 — carries seal-order INDEXES, not token strings.
      platformCapabilities: undefined as SealedPlatformCapabilityIndexes | undefined,
      // BAL-553 — typed (not left to inference) so the AC 4 survival assertions typecheck.
      isImpersonating: undefined as boolean | undefined,
      impersonatorUserId: undefined as string | undefined,
      impersonationExpiresAt: undefined as number | undefined,
      ...userOverrides,
    },
    save: vi.fn().mockResolvedValue(undefined),
    destroy: vi.fn(),
  };
}

function createDbUser(overrides: Record<string, unknown> = {}) {
  return {
    status: 'active',
    activeMode: 'client',
    platformRole: 'user',
    onboardingCompleted: true,
    deletedAt: null,
    expertProfileId: null,
    ...overrides,
  };
}

function getRedirectLocation(response: Response): string {
  return (
    new URL(response.headers.get('Location')!).pathname +
    new URL(response.headers.get('Location')!).search
  );
}

// ── Tests ───────────────────────────────────────────────────────

beforeEach(() => {
  vi.clearAllMocks();
  mockLoadWorkspaceDerivationMaterials.mockResolvedValue(materials());
  mockUpdate.mockResolvedValue({});
});

describe('GET /api/auth/session-sync', () => {
  describe('no session', () => {
    it('redirects to /login when session has no user', async () => {
      mockGetSession.mockResolvedValue({ user: undefined, save: vi.fn(), destroy: vi.fn() });

      const response = await GET(makeRequest('returnTo=/dashboard'));

      expect(response.status).toBe(307);
      expect(getRedirectLocation(response)).toBe('/login');
    });

    it('redirects to /login when session is null-ish', async () => {
      mockGetSession.mockResolvedValue({ save: vi.fn(), destroy: vi.fn() });

      const response = await GET(makeRequest());

      expect(response.status).toBe(307);
      expect(getRedirectLocation(response)).toBe('/login');
    });
  });

  describe('user not found in DB', () => {
    it('destroys session and redirects to /login with error', async () => {
      const session = createMockSession();
      mockGetSession.mockResolvedValue(session);
      mockFindForSessionSync.mockResolvedValue(undefined);

      const response = await GET(makeRequest('returnTo=/dashboard'));

      expect(session.destroy).toHaveBeenCalled();
      expect(response.status).toBe(307);
      expect(getRedirectLocation(response)).toBe('/login?error=account_deleted');
    });
  });

  describe('deleted user', () => {
    it('destroys session and redirects to /login with account_deleted error', async () => {
      const session = createMockSession();
      mockGetSession.mockResolvedValue(session);
      mockFindForSessionSync.mockResolvedValue(createDbUser({ deletedAt: new Date('2025-06-01') }));

      const response = await GET(makeRequest('returnTo=/settings'));

      expect(session.destroy).toHaveBeenCalled();
      expect(response.status).toBe(307);
      expect(getRedirectLocation(response)).toBe('/login?error=account_deleted');
    });
  });

  describe('suspended user', () => {
    it('destroys session and redirects to /login with account_suspended error', async () => {
      const session = createMockSession();
      mockGetSession.mockResolvedValue(session);
      mockFindForSessionSync.mockResolvedValue(createDbUser({ status: 'suspended' }));

      const response = await GET(makeRequest('returnTo=/dashboard'));

      expect(session.destroy).toHaveBeenCalled();
      expect(response.status).toBe(307);
      expect(getRedirectLocation(response)).toBe('/login?error=account_suspended');
    });

    it('destroys session for inactive users and redirects to the retired-login notice', async () => {
      const session = createMockSession();
      mockGetSession.mockResolvedValue(session);
      mockFindForSessionSync.mockResolvedValue(createDbUser({ status: 'inactive' }));

      const response = await GET(makeRequest());

      expect(session.destroy).toHaveBeenCalled();
      expect(response.status).toBe(307);
      expect(getRedirectLocation(response)).toBe('/login?error=account_inactive');
    });
  });

  /**
   * ── BAL-568 — this route is now the `page` ARM of one shared classifier ────────────────
   *
   * The two hand-written branches were replaced by `classifyAccountRefusal`, so what has to be
   * pinned is that NOTHING OBSERVABLE CHANGED (both redirect targets and both `log.info` strings
   * are BAL-197's, byte-for-byte) and that the analytics arm this route never had now fires.
   */
  describe('BAL-568 — the page arm', () => {
    it('⚠ keeps the shipped log.info string byte-identical for a DELETED account', async () => {
      const session = createMockSession();
      mockGetSession.mockResolvedValue(session);
      mockFindForSessionSync.mockResolvedValue(createDbUser({ deletedAt: new Date('2025-06-01') }));

      await GET(makeRequest());

      expect(mockLogInfo).toHaveBeenCalledWith('Session invalidated: user deleted', {
        userId: 'user-1',
        reason: 'deleted',
      });
    });

    it('⚠ keeps the shipped log.info string AND the `status` field for a SUSPENDED account', async () => {
      const session = createMockSession();
      mockGetSession.mockResolvedValue(session);
      mockFindForSessionSync.mockResolvedValue(createDbUser({ status: 'suspended' }));

      await GET(makeRequest());

      expect(mockLogInfo).toHaveBeenCalledWith('Session invalidated: user suspended', {
        userId: 'user-1',
        reason: 'suspended',
        status: 'suspended',
      });
    });

    it('logs a retired login with its status and the inactive reason, and emits that reason', async () => {
      const session = createMockSession();
      mockGetSession.mockResolvedValue(session);
      mockFindForSessionSync.mockResolvedValue(createDbUser({ status: 'inactive' }));

      await GET(makeRequest());

      expect(mockLogInfo).toHaveBeenCalledWith('Session invalidated: login retired', {
        userId: 'user-1',
        reason: 'inactive',
        status: 'inactive',
      });
      expect(mockTrackServerAndFlush).toHaveBeenCalledTimes(1);
      expect(mockTrackServerAndFlush).toHaveBeenCalledWith('auth_session_invalidated', {
        distinct_id: 'user-1',
        path: 'page',
        reason: 'inactive',
      });
    });

    it('⚠ emits session_invalidated { path: page } ONCE, with the FULL literal payload', async () => {
      const session = createMockSession();
      mockGetSession.mockResolvedValue(session);
      mockFindForSessionSync.mockResolvedValue(createDbUser({ status: 'suspended' }));

      await GET(makeRequest());

      expect(mockTrackServerAndFlush).toHaveBeenCalledTimes(1);
      expect(mockTrackServerAndFlush).toHaveBeenCalledWith('auth_session_invalidated', {
        distinct_id: 'user-1',
        path: 'page',
        reason: 'suspended',
      });
    });

    it('emits the deleted reason for a soft-deleted account', async () => {
      const session = createMockSession();
      mockGetSession.mockResolvedValue(session);
      mockFindForSessionSync.mockResolvedValue(createDbUser({ deletedAt: new Date('2025-06-01') }));

      await GET(makeRequest());

      expect(mockTrackServerAndFlush).toHaveBeenCalledWith('auth_session_invalidated', {
        distinct_id: 'user-1',
        path: 'page',
        reason: 'deleted',
      });
    });

    /**
     * ⚠ THE MISSING-ROW ARM IS A DISTINCT BRANCH AND MUST STAY ONE. It `warn`s its own string
     * where the other two `info`; folding it into the shared classifier would silently change the
     * level and the message.
     */
    it('⚠ the MISSING-row arm keeps its own warn string and is not folded in', async () => {
      const session = createMockSession();
      mockGetSession.mockResolvedValue(session);
      mockFindForSessionSync.mockResolvedValue(null);

      const response = await GET(makeRequest());

      expect(mockLogWarn).toHaveBeenCalledWith(
        'Session sync: user not found in DB, destroying session',
        { userId: 'user-1' }
      );
      expect(mockLogInfo).not.toHaveBeenCalledWith(
        'Session invalidated: user deleted',
        expect.anything()
      );
      expect(getRedirectLocation(response)).toBe('/login?error=account_deleted');
    });

    it('a LIVE account emits no session_invalidated at all', async () => {
      const session = createMockSession();
      mockGetSession.mockResolvedValue(session);
      mockFindForSessionSync.mockResolvedValue(createDbUser());

      await GET(makeRequest());

      expect(mockTrackServerAndFlush).not.toHaveBeenCalled();
    });

    /**
     * ⚠ PRECEDENCE, AGAINST THE ROUTE ITSELF. A row that is BOTH suspended and soft-deleted must
     * land on `account_deleted` — BAL-197's shipped order. This is the one case where the two
     * conditions disagree, and it is the only reason the classifier's branch order is pinned.
     */
    it('⚠ a suspended AND soft-deleted account still redirects to account_deleted', async () => {
      const session = createMockSession();
      mockGetSession.mockResolvedValue(session);
      mockFindForSessionSync.mockResolvedValue(
        createDbUser({ status: 'suspended', deletedAt: new Date('2025-06-01') })
      );

      const response = await GET(makeRequest());

      expect(getRedirectLocation(response)).toBe('/login?error=account_deleted');
      expect(mockTrackServerAndFlush).toHaveBeenCalledWith('auth_session_invalidated', {
        distinct_id: 'user-1',
        path: 'page',
        reason: 'deleted',
      });
    });
  });

  describe('successful sync', () => {
    it('patches session fields and redirects to returnTo', async () => {
      const session = createMockSession({
        activeMode: 'client',
        platformRole: 'user',
        onboardingCompleted: false,
        expertProfileId: undefined,
      });
      mockGetSession.mockResolvedValue(session);
      mockFindForSessionSync.mockResolvedValue(
        createDbUser({
          activeMode: 'expert',
          platformRole: 'admin',
          onboardingCompleted: true,
          expertProfileId: 'ep-789',
        })
      );
      // This user genuinely holds an approved expert profile (unlike the beforeEach
      // default), so no BAL-494 repair-demotion fires and activeMode stays 'expert'.
      mockLoadWorkspaceDerivationMaterials.mockResolvedValue(
        expertModeMaterials(FACTS.approvedExpert)
      );

      const response = await GET(makeRequest('returnTo=/settings'));

      expect(session.user.activeMode).toBe('expert');
      expect(session.user.platformRole).toBe('admin');
      expect(session.user.onboardingCompleted).toBe(true);
      expect(session.user.expertProfileId).toBe('ep-789');
      expect(session.save).toHaveBeenCalled();
      expect(response.status).toBe(307);
      expect(getRedirectLocation(response)).toBe('/settings');
    });

    /**
     * BAL-560 — the patch is ASSIGN **OR DELETE**. The delete arm is the load-bearing one: a
     * REVOKED override must LEAVE the cookie, or it survives the full seven days on a session
     * that passes every other drift check.
     */
    it('BAL-560: SETS a fresh per-user override from the DB row', async () => {
      const session = createMockSession({ platformRole: 'admin' });
      mockGetSession.mockResolvedValue(session);
      mockFindForSessionSync.mockResolvedValue(
        createDbUser({ platformRole: 'admin', platformCapabilities: ['view_platform_admin'] })
      );

      await GET(makeRequest('returnTo=/settings'));

      expect(session.user.platformCapabilities).toEqual(
        encodeSealedPlatformCapabilities(['view_platform_admin'])
      );
      expect(session.save).toHaveBeenCalled();
    });

    it('BAL-560: DELETES a revoked override — the column went back to NULL', async () => {
      const session = createMockSession({
        platformRole: 'admin',
        platformCapabilities: encodeSealedPlatformCapabilities(['view_platform_admin']),
      });
      mockGetSession.mockResolvedValue(session);
      mockFindForSessionSync.mockResolvedValue(
        createDbUser({ platformRole: 'admin', platformCapabilities: null })
      );

      await GET(makeRequest('returnTo=/settings'));

      // The FIELD must be gone, not merely undefined — an absent field is the encoding, and a
      // present `undefined` would re-seal a key that costs bytes and reads as a lie.
      expect(session.user).not.toHaveProperty('platformCapabilities');
      expect(session.save).toHaveBeenCalled();
    });

    it('sets expertProfileId to undefined when DB value is null', async () => {
      const session = createMockSession({ expertProfileId: 'ep-old' });
      mockGetSession.mockResolvedValue(session);
      mockFindForSessionSync.mockResolvedValue(createDbUser({ expertProfileId: null }));

      const response = await GET(makeRequest('returnTo=/dashboard'));

      expect(session.user.expertProfileId).toBeUndefined();
      expect(session.save).toHaveBeenCalled();
      expect(response.status).toBe(307);
      expect(getRedirectLocation(response)).toBe('/dashboard');
    });
  });

  describe('returnTo handling', () => {
    it('defaults to /dashboard when returnTo is missing', async () => {
      const session = createMockSession();
      mockGetSession.mockResolvedValue(session);
      mockFindForSessionSync.mockResolvedValue(createDbUser());

      const response = await GET(makeRequest());

      expect(response.status).toBe(307);
      expect(getRedirectLocation(response)).toBe('/dashboard');
    });

    it('defaults to /dashboard when returnTo is empty string', async () => {
      const session = createMockSession();
      mockGetSession.mockResolvedValue(session);
      mockFindForSessionSync.mockResolvedValue(createDbUser());

      const response = await GET(makeRequest('returnTo='));

      expect(response.status).toBe(307);
      expect(getRedirectLocation(response)).toBe('/dashboard');
    });

    it('rejects absolute URL returnTo (open redirect)', async () => {
      const session = createMockSession();
      mockGetSession.mockResolvedValue(session);
      mockFindForSessionSync.mockResolvedValue(createDbUser());

      const response = await GET(makeRequest('returnTo=https://evil.com'));

      expect(response.status).toBe(307);
      expect(getRedirectLocation(response)).toBe('/dashboard');
    });

    it('rejects protocol-relative returnTo', async () => {
      const session = createMockSession();
      mockGetSession.mockResolvedValue(session);
      mockFindForSessionSync.mockResolvedValue(createDbUser());

      const response = await GET(makeRequest('returnTo=//evil.com'));

      expect(response.status).toBe(307);
      expect(getRedirectLocation(response)).toBe('/dashboard');
    });

    it('allows same-origin path with colon (not a real redirect)', async () => {
      const session = createMockSession();
      mockGetSession.mockResolvedValue(session);
      mockFindForSessionSync.mockResolvedValue(createDbUser());

      const response = await GET(makeRequest('returnTo=/foo://bar'));

      // URL parsing confirms this is a same-origin path, not an open redirect
      expect(response.status).toBe(307);
      expect(getRedirectLocation(response)).toBe('/foo://bar');
    });

    it('rejects returnTo pointing to /login', async () => {
      const session = createMockSession();
      mockGetSession.mockResolvedValue(session);
      mockFindForSessionSync.mockResolvedValue(createDbUser());

      const response = await GET(makeRequest('returnTo=/login'));

      expect(response.status).toBe(307);
      expect(getRedirectLocation(response)).toBe('/dashboard');
    });

    it('rejects returnTo pointing to /signup', async () => {
      const session = createMockSession();
      mockGetSession.mockResolvedValue(session);
      mockFindForSessionSync.mockResolvedValue(createDbUser());

      const response = await GET(makeRequest('returnTo=/signup'));

      expect(response.status).toBe(307);
      expect(getRedirectLocation(response)).toBe('/dashboard');
    });

    it('normalizes backslash in returnTo to forward slash', async () => {
      const session = createMockSession();
      mockGetSession.mockResolvedValue(session);
      mockFindForSessionSync.mockResolvedValue(createDbUser());

      const response = await GET(makeRequest('returnTo=/foo\\bar'));

      // URL parsing normalizes backslash to forward slash — safe same-origin path
      expect(response.status).toBe(307);
      expect(getRedirectLocation(response)).toBe('/foo/bar');
    });

    it('accepts valid relative path returnTo', async () => {
      const session = createMockSession();
      mockGetSession.mockResolvedValue(session);
      mockFindForSessionSync.mockResolvedValue(createDbUser());

      const response = await GET(makeRequest('returnTo=/projects/123'));

      expect(response.status).toBe(307);
      expect(getRedirectLocation(response)).toBe('/projects/123');
    });
  });

  describe('BAL-494 / ADR-1053 — workspace repopulation + repair', () => {
    it('repopulates activeWorkspace on the session — and does NOT seal the list', async () => {
      const session = createMockSession();
      mockGetSession.mockResolvedValue(session);
      mockFindForSessionSync.mockResolvedValue(createDbUser());
      mockLoadWorkspaceDerivationMaterials.mockResolvedValue(materials());

      await GET(makeRequest('returnTo=/dashboard'));

      expect(session.user.activeWorkspace).toEqual(COMPANY_WORKSPACE_POINTER);
      // The cookie's hard 4096-byte limit is crossed at five company workspaces and an
      // oversized `Set-Cookie` is silently discarded — so the sync route repopulates the
      // POINTER only. See `lib/auth/session-cookie-size.test.ts`.
      expect(session.user).not.toHaveProperty('workspaces');
    });

    it('demotes activeMode to client in the DB EXACTLY ONCE when the expert workspace vanished', async () => {
      const session = createMockSession();
      mockGetSession.mockResolvedValue(session);
      mockFindForSessionSync.mockResolvedValue(createDbUser({ activeMode: 'expert' }));
      mockLoadWorkspaceDerivationMaterials.mockResolvedValue(
        expertModeMaterials(FACTS.noProfileNoMembership)
      );

      await GET(makeRequest('returnTo=/dashboard'));

      expect(mockUpdate).toHaveBeenCalledTimes(1);
      expect(mockUpdate).toHaveBeenCalledWith(session.user.id, { activeMode: 'client' });
      expect(mockLogInfo).toHaveBeenCalledWith(
        'Workspace repair: activeMode demoted to client',
        expect.objectContaining({ userId: session.user.id })
      );
      expect(session.user.activeMode).toBe('client');
      expect(session.user.activeWorkspace).toEqual(COMPANY_WORKSPACE_POINTER);
    });

    it('does NOT write to the DB when the expert workspace still exists', async () => {
      const session = createMockSession();
      mockGetSession.mockResolvedValue(session);
      mockFindForSessionSync.mockResolvedValue(createDbUser({ activeMode: 'expert' }));
      mockLoadWorkspaceDerivationMaterials.mockResolvedValue(
        expertModeMaterials(FACTS.approvedExpert)
      );

      await GET(makeRequest('returnTo=/dashboard'));

      expect(mockUpdate).not.toHaveBeenCalled();
      expect(session.user.activeMode).toBe('expert');
      expect(session.user.activeWorkspace).toEqual(EXPERT_WORKSPACE);
    });

    describe('BAL-699 — who keeps the expert workspace', () => {
      async function syncExpertModeWith(
        facts: ExpertFacts
      ): Promise<ReturnType<typeof createMockSession>> {
        const session = createMockSession();
        mockGetSession.mockResolvedValue(session);
        mockFindForSessionSync.mockResolvedValue(createDbUser({ activeMode: 'expert' }));
        mockLoadWorkspaceDerivationMaterials.mockResolvedValue(expertModeMaterials(facts));
        await GET(makeRequest('returnTo=/dashboard'));
        return session;
      }

      it.each([
        [
          'an expert-mode member with no profile and a live membership',
          FACTS.agencyMemberNoProfile,
        ],
        ['an owner with a pending application on a non-solo agency', FACTS.pendingAgencyManager],
      ])('%s is NOT demoted', async (_label, facts) => {
        const session = await syncExpertModeWith(facts);

        expect(mockUpdate).not.toHaveBeenCalled();
        expect(session.user.activeMode).toBe('expert');
        expect(session.user.activeWorkspace).toMatchObject({ type: 'expert', key: 'expert' });
      });

      it.each([
        ['a pending solo applicant or a pending base member', FACTS.pendingApplicant],
        ['a member with no profile and no membership', FACTS.noProfileNoMembership],
      ])('%s IS demoted, exactly as before', async (_label, facts) => {
        const session = await syncExpertModeWith(facts);

        expect(mockUpdate).toHaveBeenCalledTimes(1);
        expect(mockUpdate).toHaveBeenCalledWith(session.user.id, { activeMode: 'client' });
        expect(session.user.activeMode).toBe('client');
      });
    });

    it('still redirects to the safe returnTo after a repair write', async () => {
      const session = createMockSession();
      mockGetSession.mockResolvedValue(session);
      mockFindForSessionSync.mockResolvedValue(createDbUser({ activeMode: 'expert' }));
      mockLoadWorkspaceDerivationMaterials.mockResolvedValue(
        expertModeMaterials(FACTS.noProfileNoMembership)
      );

      const response = await GET(makeRequest('returnTo=/projects/123'));

      expect(response.status).toBe(307);
      expect(getRedirectLocation(response)).toBe('/projects/123');
    });

    // BAL-553 AC 4 — the impersonation fields must survive the drift repair. The route patches
    // `session.user` IN PLACE (never rebuilds it), so this proves that continues to hold once
    // the fields exist, plus a mutation control (delete the fields from the seeded session) so
    // the assertion cannot be vacuous.
    it('AC 4 — isImpersonating / impersonatorUserId / impersonationExpiresAt survive the repair, with repaired values patched in', async () => {
      const session = createMockSession({
        activeMode: 'client',
        platformRole: 'user',
        onboardingCompleted: false,
        expertProfileId: undefined,
        isImpersonating: true,
        impersonatorUserId: 'admin-1',
        impersonationExpiresAt: 1_700_000_000_000,
      });
      mockGetSession.mockResolvedValue(session);
      // BAL-553 fix round 2, F3 — `platformRole` stays `'user'` here (NOT `'admin'`, its
      // pre-F3 value) so this general "the repair patches survive" test doesn't collide with
      // the NEW staff-promotion fail-closed guard below, which has its own dedicated test.
      mockFindForSessionSync.mockResolvedValue(
        createDbUser({
          activeMode: 'expert',
          platformRole: 'user',
          onboardingCompleted: true,
          expertProfileId: 'ep-789',
        })
      );
      mockLoadWorkspaceDerivationMaterials.mockResolvedValue(
        expertModeMaterials(FACTS.approvedExpert)
      );

      await GET(makeRequest('returnTo=/settings'));

      // The repaired values landed…
      expect(session.user.activeMode).toBe('expert');
      expect(session.user.platformRole).toBe('user');
      expect(session.user.onboardingCompleted).toBe(true);
      // …and the three impersonation fields survived, untouched.
      expect(session.user.isImpersonating).toBe(true);
      expect(session.user.impersonatorUserId).toBe('admin-1');
      expect(session.user.impersonationExpiresAt).toBe(1_700_000_000_000);
      expect(session.save).toHaveBeenCalled();
    });

    it('AC 4 mutation control — a session seeded WITHOUT the impersonation fields does NOT have them after the repair (proves the assertion above is not vacuous)', async () => {
      const session = createMockSession({
        activeMode: 'client',
        platformRole: 'user',
        onboardingCompleted: false,
        expertProfileId: undefined,
      });
      mockGetSession.mockResolvedValue(session);
      mockFindForSessionSync.mockResolvedValue(
        createDbUser({
          activeMode: 'expert',
          platformRole: 'admin',
          onboardingCompleted: true,
          expertProfileId: 'ep-789',
        })
      );
      mockLoadWorkspaceDerivationMaterials.mockResolvedValue(
        expertModeMaterials(FACTS.approvedExpert)
      );

      await GET(makeRequest('returnTo=/settings'));

      expect(session.user.isImpersonating).toBeUndefined();
      expect(session.user.impersonatorUserId).toBeUndefined();
      expect(session.user.impersonationExpiresAt).toBeUndefined();
    });

    it('AC 4 — the repair-write and sync-line log payloads gain impersonatorUserId when present', async () => {
      const impersonatedSession = createMockSession({
        activeMode: 'expert',
        impersonatorUserId: 'admin-1',
        isImpersonating: true,
      });
      mockGetSession.mockResolvedValue(impersonatedSession);
      mockFindForSessionSync.mockResolvedValue(createDbUser({ activeMode: 'expert' }));
      mockLoadWorkspaceDerivationMaterials.mockResolvedValue(
        expertModeMaterials(FACTS.noProfileNoMembership)
      );

      await GET(makeRequest('returnTo=/dashboard'));

      expect(mockLogInfo).toHaveBeenCalledWith(
        'Workspace repair: activeMode demoted to client',
        expect.objectContaining({
          userId: impersonatedSession.user.id,
          impersonatorUserId: 'admin-1',
        })
      );
      expect(mockLogInfo).toHaveBeenCalledWith(
        'Session synced: drift detected and patched',
        expect.objectContaining({
          userId: impersonatedSession.user.id,
          impersonatorUserId: 'admin-1',
        })
      );
    });

    // BAL-553 fix round 1, B2 — the sibling half of the test above. Replacing BOTH conditional
    // spreads in `route.ts` with an unconditional `impersonatorUserId: session.user.impersonatorUserId`
    // makes every test in this file pass unchanged, because nothing pinned the ABSENT case to an
    // EXACT key set — `objectContaining` only ever asserted the present half. `Object.keys(...)
    // .toEqual([...])`, not `objectContaining`, is what a mutant adding an
    // `impersonatorUserId: undefined` key cannot satisfy.
    it('AC 4 — the repair-write and sync-line log payloads carry EXACTLY {userId} for a normal (non-impersonated) session', async () => {
      const normalSession = createMockSession({ activeMode: 'expert' });
      mockGetSession.mockResolvedValue(normalSession);
      mockFindForSessionSync.mockResolvedValue(createDbUser({ activeMode: 'expert' }));
      mockLoadWorkspaceDerivationMaterials.mockResolvedValue(
        expertModeMaterials(FACTS.noProfileNoMembership)
      );

      await GET(makeRequest('returnTo=/dashboard'));

      const repairCall = mockLogInfo.mock.calls.find(
        (call) => call[0] === 'Workspace repair: activeMode demoted to client'
      );
      const syncCall = mockLogInfo.mock.calls.find(
        (call) => call[0] === 'Session synced: drift detected and patched'
      );
      if (repairCall === undefined) throw new Error('expected the repair log call to fire');
      if (syncCall === undefined) throw new Error('expected the sync log call to fire');

      expect(Object.keys(repairCall[1] as Record<string, unknown>)).toEqual(['userId']);
      expect(Object.keys(syncCall[1] as Record<string, unknown>)).toEqual(['userId']);
    });

    // BAL-553 fix round 2, F3 — a SECOND super_admin promoting the impersonation TARGET to
    // staff mid-session must not hand the impersonated session `/admin` (or any
    // `hasPlatformCapability` gate) while `isImpersonating` stays true. Fail closed: destroy +
    // redirect, exactly like the other invalidation arms (deleted/suspended) above.
    it('F3 — fails closed when the impersonation target is promoted to staff mid-session', async () => {
      const session = createMockSession({
        activeMode: 'client',
        platformRole: 'user',
        onboardingCompleted: true,
        isImpersonating: true,
        impersonatorUserId: 'admin-1',
        impersonationExpiresAt: 1_700_000_000_000,
      });
      mockGetSession.mockResolvedValue(session);
      mockFindForSessionSync.mockResolvedValue(createDbUser({ platformRole: 'admin' }));

      const response = await GET(makeRequest('returnTo=/dashboard'));

      expect(session.destroy).toHaveBeenCalledTimes(1);
      expect(session.save).not.toHaveBeenCalled();
      expect(mockUpdate).not.toHaveBeenCalled();
      expect(response.status).toBe(307);
      expect(getRedirectLocation(response)).toBe('/login?error=session_expired');
      expect(mockLogWarn).toHaveBeenCalledWith(
        'Session invalidated: impersonation target promoted to staff mid-session',
        expect.objectContaining({
          userId: session.user.id,
          impersonatorUserId: 'admin-1',
          newPlatformRole: 'admin',
        })
      );
    });

    it('F3 — a NON-impersonated session promoted to staff patches normally (no false positive)', async () => {
      const session = createMockSession({
        activeMode: 'client',
        platformRole: 'user',
        onboardingCompleted: true,
      });
      mockGetSession.mockResolvedValue(session);
      mockFindForSessionSync.mockResolvedValue(createDbUser({ platformRole: 'admin' }));
      mockLoadWorkspaceDerivationMaterials.mockResolvedValue(materials());

      await GET(makeRequest('returnTo=/dashboard'));

      expect(session.destroy).not.toHaveBeenCalled();
      expect(session.user.platformRole).toBe('admin');
      expect(session.save).toHaveBeenCalled();
    });

    it('leaves workspace fields absent (no crash) when the derivation resolves null', async () => {
      const session = createMockSession();
      mockGetSession.mockResolvedValue(session);
      mockFindForSessionSync.mockResolvedValue(createDbUser());
      mockLoadWorkspaceDerivationMaterials.mockResolvedValue(
        materials({
          input: {
            expertWorkspace: FACTS.noProfileNoMembership,
            memberships: [],
            eligibleCompanyIds: [],
            representedCompanies: [],
          },
        })
      );

      const response = await GET(makeRequest('returnTo=/dashboard'));

      expect(response.status).toBe(307);
      expect(session.user.activeWorkspace).toBeUndefined();
    });
  });
});
