import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import type { NextRequest } from 'next/server';
import { log as mockLog } from '@/lib/logging';

// ── Mocks ───────────────────────────────────────────────────────

const mockAuthenticateWithCode = vi.fn();
vi.mock('@/lib/auth/config', () => ({
  getWorkOS: () => ({
    userManagement: { authenticateWithCode: (...a: unknown[]) => mockAuthenticateWithCode(...a) },
  }),
  clientId: 'test-client-id',
}));

const mockSave = vi.fn();
let mockSessionObj: Record<string, unknown>;
vi.mock('@/lib/auth/session', () => ({ getSession: () => Promise.resolve(mockSessionObj) }));

const {
  mockFindByWorkosId,
  mockFindByEmail,
  mockRelinkWorkosId,
  mockCreateWithWorkspace,
  mockCreateClaimed,
  mockUpdate,
  mockFindWithCompany,
  mockExpertFindFirst,
  mockTrackServerAndFlush,
  mockTouch,
} = vi.hoisted(() => ({
  mockFindByWorkosId: vi.fn(),
  mockFindByEmail: vi.fn(),
  mockRelinkWorkosId: vi.fn(),
  mockCreateWithWorkspace: vi.fn(),
  mockCreateClaimed: vi.fn(),
  mockUpdate: vi.fn(),
  mockFindWithCompany: vi.fn(),
  mockExpertFindFirst: vi.fn(),
  mockTrackServerAndFlush: vi.fn(),
  mockTouch: vi.fn(),
}));
vi.mock('@balo/db', () => ({
  usersRepository: {
    findByWorkosId: mockFindByWorkosId,
    findByEmail: mockFindByEmail,
    relinkWorkosId: mockRelinkWorkosId,
    createWithWorkspace: mockCreateWithWorkspace,
    createWithClaimedOwnerInvite: mockCreateClaimed,
    update: mockUpdate,
    findWithCompany: mockFindWithCompany,
    touch: mockTouch,
  },
  db: { query: { expertProfiles: { findFirst: mockExpertFindFirst } } },
}));

// BAL-360/BAL-362: the route now emits method-agnostic server analytics on re-link /
// conflict. Mocking the seam keeps posthog-node / next/server `after()` out of the test.
const AUTH_SERVER_EVENTS = {
  AUTH_RELINK: 'auth_relink',
  AUTH_CONFLICT: 'auth_conflict',
} as const;
vi.mock('@/lib/analytics/server', () => ({
  trackServerAndFlush: (...a: unknown[]) => mockTrackServerAndFlush(...a),
  AUTH_SERVER_EVENTS: {
    AUTH_RELINK: 'auth_relink',
    AUTH_CONFLICT: 'auth_conflict',
  },
}));

// HIGH 3 (BAL-502 FIX round) — a controllable mock so the returnTo-threading
// tests below can exercise a VALID returnTo; every pre-existing test in this
// file relies on the original always-false default (no returnTo in play).
const { mockIsValidReturnTo } = vi.hoisted(() => ({
  mockIsValidReturnTo: vi.fn<(...a: unknown[]) => boolean>(() => false),
}));
vi.mock('@/lib/auth/validation', () => ({
  isValidReturnTo: (...a: unknown[]) => mockIsValidReturnTo(...a),
}));
vi.mock('@/lib/logging', () => ({
  log: { error: vi.fn(), info: vi.fn(), warn: vi.fn() },
  // BAL-489 — route.ts imports `errorMessage` (used inside the `after()` linkage
  // `.catch`). The REAL implementation, not a `vi.fn()` — see setup.ts's global
  // mock for why: several assertions below check the exact serialized error string.
  errorMessage: (err: unknown): string => {
    if (err instanceof Error) return err.message;
    if (typeof err === 'string') return err;
    try {
      return JSON.stringify(err) ?? 'Unknown error';
    } catch {
      return 'Unknown error';
    }
  },
}));
vi.mock('@/lib/notifications/publish', () => ({
  publishNotificationEvent: () => Promise.resolve(),
}));

const mockRunDomainJoinAndEmit = vi.fn<(...a: unknown[]) => Promise<void>>(() => Promise.resolve());
vi.mock('@/lib/domain-join/run-domain-join', () => ({
  runDomainJoinAndEmit: (...a: unknown[]) => mockRunDomainJoinAndEmit(...a),
}));

// BAL-489 — the guest→member linkage helper. Mocked so this suite never loads the real
// repository (the `@balo/db` factory mock above has no `meetingGuestsRepository`, and a
// missing export would be swallowed by the helper's own catch — a silent false green).
const mockRunGuestConversionAndEmit = vi.fn<(...a: unknown[]) => Promise<void>>(() =>
  Promise.resolve()
);
vi.mock('@/lib/guest-conversion/run-guest-conversion', () => ({
  runGuestConversionAndEmit: (...a: unknown[]) => mockRunGuestConversionAndEmit(...a),
}));

// BAL-494 — the workspace hydration seam. Default to `null` (no company at all) so every
// pre-existing test's `SessionUser` shape is untouched unless a test opts in.
const mockDeriveWorkspacesForUser = vi.fn();
vi.mock('@/lib/workspaces/derive-workspaces', () => ({
  deriveWorkspacesForUser: (...a: unknown[]) => mockDeriveWorkspacesForUser(...a),
}));

const mockRedirect = vi.fn((url: URL) => ({ url: url.toString(), cookies: { delete: vi.fn() } }));
// BAL-489 — the guest-conversion call is scheduled with `after()`, not awaited inline. Capture callbacks rather than running them, so a new-user request can be
// asserted NOT to have called the helper synchronously; tests run the captured callback(s)
// explicitly to exercise the scheduled work.
let capturedAfter: Array<() => unknown> = [];
vi.mock('next/server', () => ({
  NextResponse: { redirect: (url: URL) => mockRedirect(url) },
  after: (cb: () => unknown) => {
    capturedAfter.push(cb);
  },
}));

/** Run every callback captured via `after()` so far, awaiting each in turn. */
async function runCapturedAfterCallbacks(): Promise<void> {
  const callbacks = capturedAfter;
  capturedAfter = [];
  for (const cb of callbacks) {
    await cb();
  }
}

// The account-creation seams: no claimable owner invite by default, so the create path is the
// ordinary personal-workspace one; the contact seams are mocked so this suite stays on the route.
const mockFindClaimable = vi.fn<(...a: unknown[]) => Promise<unknown>>(() => Promise.resolve(null));
vi.mock('@/lib/party-invites/claimable-contact-invite', () => ({
  findClaimableContactInvite: (...a: unknown[]) => mockFindClaimable(...a),
}));
vi.mock('@/lib/party-invites/accept-company-invite', () => ({
  runInviteAcceptedEffects: vi.fn(() => Promise.resolve()),
}));

const mockReadContactIntent = vi.fn<(...a: unknown[]) => Promise<unknown>>(() =>
  Promise.resolve(undefined)
);
vi.mock('@/lib/proposal-contact/contact-intent', () => ({
  CONTACT_INTENT_COOKIE: 'balo_contact_intent',
  readContactIntent: (...a: unknown[]) => mockReadContactIntent(...a),
}));
const mockApplyContactIntent = vi.fn<(...a: unknown[]) => Promise<string>>(() =>
  Promise.resolve('/landing')
);
vi.mock('@/lib/proposal-contact/complete-contact-sign-in', () => ({
  applyContactIntent: (...a: unknown[]) => mockApplyContactIntent(...a),
}));

import { GET } from './route';

// ── Helpers ─────────────────────────────────────────────────────

function makeReq(code: string | null, cookies: Record<string, string> = {}): NextRequest {
  return {
    nextUrl: {
      searchParams: { get: (k: string) => (k === 'code' ? code : null) },
      pathname: '/api/auth/callback',
    },
    url: 'https://app.test/api/auth/callback',
    cookies: { get: (name: string) => (name in cookies ? { value: cookies[name] } : undefined) },
  } as unknown as NextRequest;
}

function workosUser(over: Record<string, unknown> = {}) {
  return {
    id: 'workos-1',
    email: 'jane@corp.io',
    firstName: 'Jane',
    lastName: 'Doe',
    profilePictureUrl: null,
    emailVerified: true,
    ...over,
  };
}

function newUserCreateResult() {
  return {
    user: {
      id: 'user-1',
      email: 'jane@corp.io',
      firstName: 'Jane',
      lastName: 'Doe',
      avatarUrl: null,
      activeMode: 'client',
      onboardingCompleted: false,
      platformRole: 'user',
    },
    company: { id: 'co-1', name: 'Corp' },
    membership: { role: 'owner' },
  };
}

function setupNewUser(over: Record<string, unknown> = {}) {
  mockAuthenticateWithCode.mockResolvedValue({
    user: workosUser(over),
    accessToken: 'at',
    refreshToken: 'rt',
  });
  mockFindByWorkosId.mockResolvedValue(null);
  // BAL-360: default the email fallback to a miss so the create path is unaffected.
  mockFindByEmail.mockResolvedValue(null);
  mockCreateWithWorkspace.mockResolvedValue(newUserCreateResult());
  mockExpertFindFirst.mockResolvedValue(null);
}

beforeEach(() => {
  vi.clearAllMocks();
  capturedAfter = [];
  mockSessionObj = { save: mockSave };
  mockDeriveWorkspacesForUser.mockResolvedValue(null);
  mockIsValidReturnTo.mockReturnValue(false);
  mockTouch.mockResolvedValue(undefined);
});

// ── Tests ───────────────────────────────────────────────────────

describe('OAuth callback — last active stamp', () => {
  it('stamps last_active_at for the signed-in user', async () => {
    setupNewUser();
    await GET(makeReq('auth-code'));
    expect(mockTouch).toHaveBeenCalledWith('user-1');
  });

  it('a failed stamp is logged and never fails the sign-in', async () => {
    setupNewUser();
    mockTouch.mockRejectedValue(new Error('db down'));
    await GET(makeReq('auth-code'));
    await Promise.resolve();
    await Promise.resolve();
    const redirectedTo = mockRedirect.mock.calls.at(-1)?.[0].toString() ?? '';
    expect(redirectedTo).not.toContain('error=auth_failed');
    expect(vi.mocked(mockLog.warn)).toHaveBeenCalledWith(
      'Failed to update last active timestamp',
      expect.objectContaining({ userId: 'user-1', error: 'db down' })
    );
  });
});

describe('OAuth callback — domain auto-join wiring (BAL-345)', () => {
  it('runs the match engine for a NEW user with the real WorkOS emailVerified flag (true)', async () => {
    setupNewUser({ emailVerified: true });
    await GET(makeReq('auth-code'));
    expect(mockRunDomainJoinAndEmit).toHaveBeenCalledWith({
      userId: 'user-1',
      email: 'jane@corp.io',
      emailVerified: true,
    });
  });

  it('passes emailVerified: false when WorkOS reports an unverified OAuth email', async () => {
    setupNewUser({ emailVerified: false });
    await GET(makeReq('auth-code'));
    expect(mockRunDomainJoinAndEmit).toHaveBeenCalledWith(
      expect.objectContaining({ emailVerified: false })
    );
  });

  it('does NOT run the match engine for an EXISTING user', async () => {
    mockAuthenticateWithCode.mockResolvedValue({
      user: workosUser(),
      accessToken: 'at',
      refreshToken: 'rt',
    });
    mockFindByWorkosId.mockResolvedValue({ id: 'user-1', email: 'jane@corp.io' });
    mockUpdate.mockResolvedValue({
      id: 'user-1',
      email: 'jane@corp.io',
      firstName: 'Jane',
      lastName: 'Doe',
      avatarUrl: null,
      activeMode: 'client',
      onboardingCompleted: true,
      platformRole: 'user',
      emailVerified: true,
    });
    mockFindWithCompany.mockResolvedValue({
      companyMemberships: [{ role: 'owner', company: { id: 'co-1', name: 'Corp' } }],
    });
    mockExpertFindFirst.mockResolvedValue(null);

    await GET(makeReq('auth-code'));
    expect(mockRunDomainJoinAndEmit).not.toHaveBeenCalled();
  });

  it('swallows a match-engine throw — the callback still redirects (auth unaffected)', async () => {
    setupNewUser();
    mockRunDomainJoinAndEmit.mockRejectedValueOnce(new Error('engine boom'));

    await GET(makeReq('auth-code'));

    // New user → redirect to /onboarding, NOT the /login error page.
    const redirectedTo = mockRedirect.mock.calls.at(-1)?.[0].toString() ?? '';
    expect(redirectedTo).toContain('/onboarding');
    expect(redirectedTo).not.toContain('error=auth_failed');
  });
});

describe('OAuth callback — guest → member linkage wiring (BAL-489)', () => {
  // BAL-489 — linkage is SCHEDULED with `after()`, not awaited inline. These cases assert the helper is never called synchronously and that the
  // scheduled callback carries the right identity when it eventually runs.
  it('runs the helper with the SAME facts as domain-join, scheduled once, not called synchronously', async () => {
    setupNewUser({ emailVerified: true });
    await GET(makeReq('auth-code'));

    expect(mockRunGuestConversionAndEmit).not.toHaveBeenCalled();
    expect(capturedAfter).toHaveLength(1);

    await runCapturedAfterCallbacks();

    expect(mockRunGuestConversionAndEmit).toHaveBeenCalledTimes(1);
    expect(mockRunGuestConversionAndEmit).toHaveBeenCalledWith({
      userId: 'user-1',
      email: 'jane@corp.io',
      emailVerified: true,
    });
  });

  it('passes emailVerified: false when WorkOS reports an unverified OAuth email', async () => {
    setupNewUser({ emailVerified: false });
    await GET(makeReq('auth-code'));
    await runCapturedAfterCallbacks();
    expect(mockRunGuestConversionAndEmit).toHaveBeenCalledWith(
      expect.objectContaining({ emailVerified: false })
    );
  });

  it('does NOT run for an EXISTING user', async () => {
    mockAuthenticateWithCode.mockResolvedValue({
      user: workosUser(),
      accessToken: 'at',
      refreshToken: 'rt',
    });
    mockFindByWorkosId.mockResolvedValue({ id: 'user-1', email: 'jane@corp.io' });
    mockUpdate.mockResolvedValue({
      id: 'user-1',
      email: 'jane@corp.io',
      firstName: 'Jane',
      lastName: 'Doe',
      avatarUrl: null,
      activeMode: 'client',
      onboardingCompleted: true,
      platformRole: 'user',
      emailVerified: true,
    });
    mockFindWithCompany.mockResolvedValue({
      companyMemberships: [{ role: 'owner', company: { id: 'co-1', name: 'Corp' } }],
    });
    mockExpertFindFirst.mockResolvedValue(null);

    await GET(makeReq('auth-code'));
    await runCapturedAfterCallbacks();
    expect(mockRunGuestConversionAndEmit).not.toHaveBeenCalled();
  });

  it('a linkage rejection inside the scheduled callback is swallowed — logged without the email', async () => {
    setupNewUser();
    mockRunGuestConversionAndEmit.mockRejectedValueOnce(new Error('linkage boom'));

    await GET(makeReq('auth-code'));

    // The route already redirected before the scheduled callback ever runs.
    const redirectedTo = mockRedirect.mock.calls.at(-1)?.[0].toString() ?? '';
    expect(redirectedTo).toContain('/onboarding');
    expect(redirectedTo).not.toContain('error=auth_failed');

    await expect(runCapturedAfterCallbacks()).resolves.toBeUndefined();

    expect(vi.mocked(mockLog.warn)).toHaveBeenCalled();
    const warnCall = vi
      .mocked(mockLog.warn)
      .mock.calls.find(
        ([, data]) => (data as Record<string, unknown> | undefined)?.userId === 'user-1'
      );
    expect(warnCall).toBeDefined();
    const serialized = JSON.stringify(warnCall);
    expect(serialized).toContain('user-1');
    expect(serialized).not.toContain('jane@corp.io');
  });

  it('independence (R10): a domain-join rejection does not stop the linkage from being scheduled', async () => {
    setupNewUser();
    mockRunDomainJoinAndEmit.mockRejectedValueOnce(new Error('domain-join boom'));

    await GET(makeReq('auth-code'));

    expect(capturedAfter).toHaveLength(1);
    const redirectedTo = mockRedirect.mock.calls.at(-1)?.[0].toString() ?? '';
    expect(redirectedTo).toContain('/onboarding');

    await runCapturedAfterCallbacks();
    expect(mockRunGuestConversionAndEmit).toHaveBeenCalledTimes(1);
  });
});

describe('OAuth callback — identity re-link + conflict resolution (BAL-360)', () => {
  const returningMembership = {
    companyMemberships: [{ role: 'owner', company: { id: 'co-1', name: 'Corp' } }],
  };
  const returningUpdatedUser = {
    id: 'user-1',
    email: 'jane@corp.io',
    firstName: 'Jane',
    lastName: 'Doe',
    avatarUrl: null,
    activeMode: 'client',
    onboardingCompleted: true,
    platformRole: 'user',
    emailVerified: true,
  };

  it('(a) re-links a workosId miss onto a LIVE verified-email user and takes the returning path', async () => {
    mockAuthenticateWithCode.mockResolvedValue({
      user: workosUser({ emailVerified: true }),
      accessToken: 'at',
      refreshToken: 'rt',
    });
    mockFindByWorkosId.mockResolvedValue(null);
    // BAL-362: the existing row must be verified for the re-link precheck to pass.
    mockFindByEmail.mockResolvedValue({
      id: 'user-1',
      workosId: 'W1',
      email: 'jane@corp.io',
      emailVerified: true,
    });
    mockRelinkWorkosId.mockResolvedValue({ ...returningUpdatedUser, workosId: 'workos-1' });
    mockUpdate.mockResolvedValue(returningUpdatedUser);
    mockFindWithCompany.mockResolvedValue(returningMembership);
    mockExpertFindFirst.mockResolvedValue(null);

    await GET(makeReq('auth-code'));

    expect(mockRelinkWorkosId).toHaveBeenCalledWith('user-1', 'workos-1', {
      actorUserId: 'user-1',
      oldWorkosId: 'W1',
      email: 'jane@corp.io',
      emailVerified: true,
    });
    expect(mockCreateWithWorkspace).not.toHaveBeenCalled();
    expect(mockTrackServerAndFlush).toHaveBeenCalledWith(AUTH_SERVER_EVENTS.AUTH_RELINK, {
      distinct_id: 'user-1',
      method: 'oauth',
    });
    // Re-linked user is NOT a new user — no welcome email / domain-join / guest linkage.
    expect(mockRunDomainJoinAndEmit).not.toHaveBeenCalled();
    expect(mockRunGuestConversionAndEmit).not.toHaveBeenCalled();

    const redirectedTo = mockRedirect.mock.calls.at(-1)?.[0].toString() ?? '';
    expect(redirectedTo).not.toContain('error=account_exists');
    // onboardingCompleted: true → dashboard (returning path), not /onboarding.
    expect(redirectedTo).toContain('/dashboard');
  });

  it('(b) refuses to re-link an UNVERIFIED profile onto a live email — redirects account_exists', async () => {
    mockAuthenticateWithCode.mockResolvedValue({
      user: workosUser({ emailVerified: false }),
      accessToken: 'at',
      refreshToken: 'rt',
    });
    mockFindByWorkosId.mockResolvedValue(null);
    mockFindByEmail.mockResolvedValue({ id: 'user-9', workosId: 'W1', email: 'jane@corp.io' });

    await GET(makeReq('auth-code'));

    expect(mockRelinkWorkosId).not.toHaveBeenCalled();
    expect(mockCreateWithWorkspace).not.toHaveBeenCalled();
    expect(mockTrackServerAndFlush).toHaveBeenCalledWith(AUTH_SERVER_EVENTS.AUTH_CONFLICT, {
      distinct_id: 'user-9',
      method: 'oauth',
    });

    const redirectedTo = mockRedirect.mock.calls.at(-1)?.[0].toString() ?? '';
    expect(redirectedTo).toContain('error=account_exists');
    expect(redirectedTo).not.toContain('error=auth_failed');
  });

  it('(b2) refuses to re-link onto an UNVERIFIED existing row (verified incoming) — account_exists', async () => {
    mockAuthenticateWithCode.mockResolvedValue({
      user: workosUser({ emailVerified: true }),
      accessToken: 'at',
      refreshToken: 'rt',
    });
    mockFindByWorkosId.mockResolvedValue(null);
    // BAL-362 existing-row guard: the incoming profile is verified, but the live row
    // that owns this email is NOT — the resolver precheck refuses the re-link.
    mockFindByEmail.mockResolvedValue({
      id: 'user-9',
      workosId: 'W1',
      email: 'jane@corp.io',
      emailVerified: false,
    });

    await GET(makeReq('auth-code'));

    expect(mockRelinkWorkosId).not.toHaveBeenCalled();
    expect(mockCreateWithWorkspace).not.toHaveBeenCalled();
    expect(mockTrackServerAndFlush).toHaveBeenCalledWith(AUTH_SERVER_EVENTS.AUTH_CONFLICT, {
      distinct_id: 'user-9',
      method: 'oauth',
    });

    const redirectedTo = mockRedirect.mock.calls.at(-1)?.[0].toString() ?? '';
    expect(redirectedTo).toContain('error=account_exists');
    expect(redirectedTo).not.toContain('error=auth_failed');
  });

  it('(c) creates a brand-new user when neither workosId nor email match (unchanged)', async () => {
    setupNewUser();

    await GET(makeReq('auth-code'));

    expect(mockCreateWithWorkspace).toHaveBeenCalledWith(
      expect.objectContaining({ acceptedUserTermsVersion: '2025-07-23' })
    );
    expect(mockRelinkWorkosId).not.toHaveBeenCalled();
    expect(mockTrackServerAndFlush).not.toHaveBeenCalled();

    const redirectedTo = mockRedirect.mock.calls.at(-1)?.[0].toString() ?? '';
    expect(redirectedTo).toContain('/onboarding');
  });

  it('(d) resolves an existing workosId hit without consulting the email fallback (unchanged)', async () => {
    mockAuthenticateWithCode.mockResolvedValue({
      user: workosUser(),
      accessToken: 'at',
      refreshToken: 'rt',
    });
    mockFindByWorkosId.mockResolvedValue({ id: 'user-1', email: 'jane@corp.io', avatarUrl: null });
    mockUpdate.mockResolvedValue(returningUpdatedUser);
    mockFindWithCompany.mockResolvedValue(returningMembership);
    mockExpertFindFirst.mockResolvedValue(null);

    await GET(makeReq('auth-code'));

    expect(mockFindByEmail).not.toHaveBeenCalled();
    expect(mockRelinkWorkosId).not.toHaveBeenCalled();
    expect(mockTrackServerAndFlush).not.toHaveBeenCalled();

    const redirectedTo = mockRedirect.mock.calls.at(-1)?.[0].toString() ?? '';
    expect(redirectedTo).toContain('/dashboard');
    expect(redirectedTo).not.toContain('error=');
  });
});

describe('OAuth callback — BAL-494 / ADR-1053 workspace hydration', () => {
  const membershipWorkspace = {
    type: 'company' as const,
    key: 'company:co-1',
    companyId: 'co-1',
    name: 'Corp',
    via: 'membership' as const,
    isPersonal: false,
  };
  // BAL-507 (R-A) — the ROUTE writes the narrow pointer via `applyWorkspaceDerivationToSession
  // User`, never the full `membershipWorkspace` above (`via` / `isPersonal` are dropped).
  // `toMatchObject` requires every expected key to be present on the received value, so the
  // assertion below must compare against this 4-key shape.
  const membershipWorkspacePointer = {
    type: 'company' as const,
    key: 'company:co-1',
    companyId: 'co-1',
    name: 'Corp',
  };
  const returningMembership = {
    companyMemberships: [{ role: 'owner', company: { id: 'co-1', name: 'Corp' } }],
  };
  const returningUpdatedUser = {
    id: 'user-1',
    email: 'jane@corp.io',
    firstName: 'Jane',
    lastName: 'Doe',
    avatarUrl: null,
    activeMode: 'client',
    onboardingCompleted: true,
    platformRole: 'user',
    emailVerified: true,
  };

  it('session gains activeWorkspace + the projection on login (the LIST is never sealed)', async () => {
    mockAuthenticateWithCode.mockResolvedValue({
      user: workosUser(),
      accessToken: 'at',
      refreshToken: 'rt',
    });
    mockFindByWorkosId.mockResolvedValue({ id: 'user-1', email: 'jane@corp.io', avatarUrl: null });
    mockUpdate.mockResolvedValue(returningUpdatedUser);
    mockFindWithCompany.mockResolvedValue(returningMembership);
    mockExpertFindFirst.mockResolvedValue(null);
    mockDeriveWorkspacesForUser.mockResolvedValue({
      workspaces: [membershipWorkspace],
      activeWorkspace: membershipWorkspace,
      session: {
        activeMode: 'client',
        companyId: 'co-1',
        companyName: 'Corp',
        companyRole: 'owner',
      },
    });

    await GET(makeReq('auth-code'));

    expect(mockDeriveWorkspacesForUser).toHaveBeenCalledWith('user-1');
    expect(mockSessionObj.user).toMatchObject({
      activeWorkspace: membershipWorkspacePointer,
      companyId: 'co-1',
      companyName: 'Corp',
      companyRole: 'owner',
    });
    // ⚠ The derivation HAS a `workspaces` list (mocked above) and login must NOT seal it:
    // the cookie's 4096-byte ceiling is crossed at five company workspaces, and a browser
    // silently discards an oversized `Set-Cookie` — an unrecoverable sign-in loop. The list
    // is re-derived per request via `getWorkspacesForCurrentUser()`.
    expect(mockSessionObj.user).not.toHaveProperty('workspaces');
  });

  it('a stored active_company_id is honoured on login (not companyMemberships[0])', async () => {
    // The FIRST membership is `co-1` (companyMemberships[0]) per findWithCompany, but the
    // user previously switched to `co-2` — the derivation (mocked here) reflects that
    // STORED choice, and the session must follow it, not the raw membership order.
    const storedChoiceWorkspace = {
      type: 'company' as const,
      key: 'company:co-2',
      companyId: 'co-2',
      name: 'Northwind',
      via: 'membership' as const,
      isPersonal: false,
    };
    mockAuthenticateWithCode.mockResolvedValue({
      user: workosUser(),
      accessToken: 'at',
      refreshToken: 'rt',
    });
    mockFindByWorkosId.mockResolvedValue({ id: 'user-1', email: 'jane@corp.io', avatarUrl: null });
    mockUpdate.mockResolvedValue(returningUpdatedUser);
    mockFindWithCompany.mockResolvedValue(returningMembership); // companyMemberships[0] = co-1
    mockExpertFindFirst.mockResolvedValue(null);
    mockDeriveWorkspacesForUser.mockResolvedValue({
      workspaces: [membershipWorkspace, storedChoiceWorkspace],
      activeWorkspace: storedChoiceWorkspace,
      session: {
        activeMode: 'client',
        companyId: 'co-2',
        companyName: 'Northwind',
        companyRole: 'owner',
      },
    });

    await GET(makeReq('auth-code'));

    expect(mockSessionObj.user).toMatchObject({ companyId: 'co-2', companyName: 'Northwind' });
  });

  it("DB active_mode='expert' with no approved profile lands as 'client' (fail-safe correction)", async () => {
    mockAuthenticateWithCode.mockResolvedValue({
      user: workosUser(),
      accessToken: 'at',
      refreshToken: 'rt',
    });
    mockFindByWorkosId.mockResolvedValue({ id: 'user-1', email: 'jane@corp.io', avatarUrl: null });
    mockUpdate.mockResolvedValue({ ...returningUpdatedUser, activeMode: 'expert' });
    mockFindWithCompany.mockResolvedValue(returningMembership);
    mockExpertFindFirst.mockResolvedValue(null); // no expert profile
    mockDeriveWorkspacesForUser.mockResolvedValue({
      workspaces: [membershipWorkspace],
      activeWorkspace: membershipWorkspace,
      session: {
        activeMode: 'client',
        companyId: 'co-1',
        companyName: 'Corp',
        companyRole: 'owner',
      },
    });

    await GET(makeReq('auth-code'));

    expect(mockSessionObj.user).toMatchObject({ activeMode: 'client' });
  });

  it('leaves the session exactly as built when derivation resolves null (no company at all)', async () => {
    setupNewUser();
    mockDeriveWorkspacesForUser.mockResolvedValue(null);

    await GET(makeReq('auth-code'));

    expect(mockSessionObj.user).not.toHaveProperty('activeWorkspace');
    expect(mockSessionObj.user).not.toHaveProperty('workspaces');
  });
});

describe('OAuth callback — HIGH 3 (BAL-502 FIX round): pending apply-intent threaded through onboarding', () => {
  it('a NEW user with a valid auth_return_to=/expert/apply cookie is redirected to /onboarding?returnTo=%2Fexpert%2Fapply — never dropped', async () => {
    setupNewUser();
    mockIsValidReturnTo.mockReturnValue(true);

    await GET(makeReq('auth-code', { auth_return_to: '/expert/apply' }));

    const redirectedTo = mockRedirect.mock.calls.at(-1)?.[0].toString() ?? '';
    expect(redirectedTo).toContain('/onboarding?returnTo=%2Fexpert%2Fapply');
  });

  it('ordinary signup population: a NEW user with NO auth_return_to cookie still lands on plain /onboarding (unaffected)', async () => {
    setupNewUser();

    await GET(makeReq('auth-code'));

    const redirectedTo = mockRedirect.mock.calls.at(-1)?.[0].toString() ?? '';
    expect(redirectedTo).toContain('/onboarding');
    expect(redirectedTo).not.toContain('returnTo');
  });

  it('a NEW user with an auth_return_to cookie pointed somewhere OTHER than /expert/apply is not threaded through onboarding (narrow, not a generic returnTo)', async () => {
    setupNewUser();
    mockIsValidReturnTo.mockReturnValue(true);

    await GET(makeReq('auth-code', { auth_return_to: '/experts' }));

    const redirectedTo = mockRedirect.mock.calls.at(-1)?.[0].toString() ?? '';
    expect(redirectedTo).toContain('/onboarding');
    expect(redirectedTo).not.toContain('returnTo');
  });

  it('an INVALID (unsafe) auth_return_to cookie is never threaded through, even if it happens to read /expert/apply verbatim', async () => {
    setupNewUser();
    mockIsValidReturnTo.mockReturnValue(false); // isValidReturnTo rejects it

    await GET(makeReq('auth-code', { auth_return_to: '/expert/apply' }));

    const redirectedTo = mockRedirect.mock.calls.at(-1)?.[0].toString() ?? '';
    expect(redirectedTo).toContain('/onboarding');
    expect(redirectedTo).not.toContain('returnTo');
  });

  it('a RETURNING (already-onboarded) user still gets the plain returnTo redirect — this branch is unchanged', async () => {
    mockAuthenticateWithCode.mockResolvedValue({
      user: workosUser(),
      accessToken: 'at',
      refreshToken: 'rt',
    });
    mockFindByWorkosId.mockResolvedValue({ id: 'user-1', email: 'jane@corp.io', avatarUrl: null });
    mockUpdate.mockResolvedValue({
      id: 'user-1',
      email: 'jane@corp.io',
      firstName: 'Jane',
      lastName: 'Doe',
      avatarUrl: null,
      activeMode: 'client',
      onboardingCompleted: true,
      platformRole: 'user',
      emailVerified: true,
    });
    mockFindWithCompany.mockResolvedValue({
      companyMemberships: [{ role: 'owner', company: { id: 'co-1', name: 'Corp' } }],
    });
    mockExpertFindFirst.mockResolvedValue(null);
    mockIsValidReturnTo.mockReturnValue(true);

    await GET(makeReq('auth-code', { auth_return_to: '/expert/apply' }));

    const redirectedTo = mockRedirect.mock.calls.at(-1)?.[0].toString() ?? '';
    // Returning user: the raw returnTo wins directly, no /onboarding wrapping.
    expect(redirectedTo).toContain('/expert/apply');
    expect(redirectedTo).not.toContain('/onboarding');
  });
});

describe('OAuth callback — a contact signing in from a proposal link (BAL-695)', () => {
  const REQUEST_ID = '11111111-1111-4111-8111-111111111111';
  const REL_ID = '22222222-2222-4222-8222-222222222222';
  const CONTACT_PATH = `/projects/${REQUEST_ID}/proposal/${REL_ID}?accept=1&from=contact`;
  const INTENT = {
    v: 1,
    linkId: '33333333-3333-4333-8333-333333333333',
    requestId: REQUEST_ID,
    relationshipId: REL_ID,
    companyId: '44444444-4444-4444-8444-444444444444',
    recipientEmail: 'jane@corp.io',
    action: 'accept',
    timezone: 'Australia/Sydney',
  };
  const CLAIMABLE = {
    invite: { id: 'invite-1', partyId: 'co-9' },
    companyName: 'Northwind',
    joinMode: 'off',
  };

  function setupClaimedNewUser(): void {
    setupNewUser();
    mockFindClaimable.mockResolvedValue(CLAIMABLE);
    mockCreateClaimed.mockResolvedValue({
      outcome: 'claimed',
      user: { ...newUserCreateResult().user, onboardingCompleted: true },
      companyId: 'co-9',
      membership: { role: 'owner' },
      auditEventId: 'audit-1',
      invite: CLAIMABLE.invite,
    });
  }

  afterEach(() => {
    mockFindClaimable.mockResolvedValue(null);
    mockReadContactIntent.mockResolvedValue(undefined);
  });

  it('a new account that claims its owner invite skips the domain join and the personal workspace', async () => {
    setupClaimedNewUser();

    await GET(makeReq('auth-code'));

    expect(mockCreateClaimed).toHaveBeenCalledWith(
      expect.objectContaining({ email: 'jane@corp.io', emailVerified: true }),
      'invite-1',
      expect.any(Date)
    );
    expect(mockCreateWithWorkspace).not.toHaveBeenCalled();
    expect(mockRunDomainJoinAndEmit).not.toHaveBeenCalled();
    // The welcome email and the guest linkage still run.
    expect(capturedAfter).toHaveLength(1);
  });

  it('a claimed new account skips onboarding and follows the stored return path', async () => {
    setupClaimedNewUser();
    mockIsValidReturnTo.mockReturnValue(true);

    await GET(makeReq('auth-code', { auth_return_to: CONTACT_PATH }));

    expect(mockRedirect.mock.calls.at(-1)?.[0].toString()).toBe(`https://app.test${CONTACT_PATH}`);
  });

  it('a new account that did not claim carries a contact path through onboarding', async () => {
    setupNewUser();
    mockIsValidReturnTo.mockReturnValue(true);

    await GET(makeReq('auth-code', { auth_return_to: CONTACT_PATH }));

    const redirectedTo = mockRedirect.mock.calls.at(-1)?.[0].toString() ?? '';
    expect(redirectedTo).toContain(`/onboarding?returnTo=${encodeURIComponent(CONTACT_PATH)}`);
  });

  it('an unverified address never claims: it gets the personal workspace and onboarding', async () => {
    setupNewUser({ emailVerified: false });
    mockFindClaimable.mockResolvedValue(CLAIMABLE);

    await GET(makeReq('auth-code'));

    expect(mockCreateClaimed).not.toHaveBeenCalled();
    expect(mockCreateWithWorkspace).toHaveBeenCalledTimes(1);
  });

  it('an invite that stops being claimable falls back to the personal workspace', async () => {
    setupNewUser();
    mockFindClaimable.mockResolvedValue(CLAIMABLE);
    mockCreateClaimed.mockResolvedValue({ outcome: 'unclaimable' });

    await GET(makeReq('auth-code'));

    expect(mockCreateWithWorkspace).toHaveBeenCalledTimes(1);
    expect(mockRunDomainJoinAndEmit).toHaveBeenCalledTimes(1);
  });

  it('applies the sealed intent and redirects to the path it returns, clearing both cookies', async () => {
    setupClaimedNewUser();
    mockAuthenticateWithCode.mockResolvedValue({
      user: workosUser(),
      accessToken: 'at',
      refreshToken: 'rt',
      authenticationMethod: 'GoogleOAuth',
    });
    mockReadContactIntent.mockResolvedValue(INTENT);
    mockApplyContactIntent.mockResolvedValue(CONTACT_PATH);

    await GET(makeReq('auth-code'));

    expect(mockApplyContactIntent).toHaveBeenCalledWith(
      expect.objectContaining({
        intent: INTENT,
        method: 'google',
        firstTime: true,
        user: expect.objectContaining({ id: 'user-1', email: 'jane@corp.io' }),
      })
    );
    expect(mockRedirect.mock.calls.at(-1)?.[0].toString()).toBe(`https://app.test${CONTACT_PATH}`);
    const response = mockRedirect.mock.results.at(-1)?.value as {
      cookies: { delete: ReturnType<typeof vi.fn> };
    };
    expect(response.cookies.delete).toHaveBeenCalledWith('auth_return_to');
    expect(response.cookies.delete).toHaveBeenCalledWith('balo_contact_intent');
  });

  it('reports a Microsoft sign-in as such', async () => {
    setupNewUser();
    mockAuthenticateWithCode.mockResolvedValue({
      user: workosUser(),
      accessToken: 'at',
      refreshToken: 'rt',
      authenticationMethod: 'MicrosoftOAuth',
    });
    mockReadContactIntent.mockResolvedValue(INTENT);

    await GET(makeReq('auth-code'));

    expect(mockApplyContactIntent).toHaveBeenCalledWith(
      expect.objectContaining({ method: 'microsoft' })
    );
  });

  it('records no sign-in method for a provider a contact cannot start from the link', async () => {
    setupNewUser();
    mockAuthenticateWithCode.mockResolvedValue({
      user: workosUser(),
      accessToken: 'at',
      refreshToken: 'rt',
      authenticationMethod: 'Password',
    });
    mockReadContactIntent.mockResolvedValue(INTENT);

    await GET(makeReq('auth-code'));

    expect(mockApplyContactIntent).toHaveBeenCalledWith(
      expect.objectContaining({ method: undefined })
    );
  });

  it('claims the intent company only when the sign-in names one', async () => {
    setupClaimedNewUser();
    mockReadContactIntent.mockResolvedValue(INTENT);

    await GET(makeReq('auth-code'));

    expect(mockFindClaimable).toHaveBeenCalledWith('jane@corp.io', expect.any(Date), {
      companyId: INTENT.companyId,
    });
  });

  it.each([
    ['a missing code', null, 'no_code'],
    ['a failed exchange', 'auth-code', 'auth_failed'],
  ] as const)('drops the contact intent cookie on %s', async (_label, code, error) => {
    mockAuthenticateWithCode.mockRejectedValue(new Error('workos down'));

    await GET(makeReq(code));

    expect(mockRedirect.mock.calls.at(-1)?.[0].toString()).toContain(`error=${error}`);
    const response = mockRedirect.mock.results.at(-1)?.value as {
      cookies: { delete: ReturnType<typeof vi.fn> };
    };
    expect(response.cookies.delete).toHaveBeenCalledWith('balo_contact_intent');
  });

  it('drops the contact intent cookie when the address belongs to another identity', async () => {
    mockAuthenticateWithCode.mockResolvedValue({
      user: workosUser({ emailVerified: false }),
      accessToken: 'at',
      refreshToken: 'rt',
    });
    mockFindByWorkosId.mockResolvedValue(null);
    mockFindByEmail.mockResolvedValue({ id: 'user-9', workosId: 'W1', email: 'jane@corp.io' });

    await GET(makeReq('auth-code'));

    const response = mockRedirect.mock.results.at(-1)?.value as {
      cookies: { delete: ReturnType<typeof vi.fn> };
    };
    expect(mockRedirect.mock.calls.at(-1)?.[0].toString()).toContain('error=account_exists');
    expect(response.cookies.delete).toHaveBeenCalledWith('balo_contact_intent');
  });

  it('passes the intent time zone to account creation', async () => {
    setupClaimedNewUser();
    mockReadContactIntent.mockResolvedValue(INTENT);

    await GET(makeReq('auth-code'));

    expect(mockCreateClaimed).toHaveBeenCalledWith(
      expect.objectContaining({ timezone: 'Australia/Sydney' }),
      'invite-1',
      expect.any(Date)
    );
  });

  it('does not apply an intent when there is none', async () => {
    setupNewUser();

    await GET(makeReq('auth-code'));

    expect(mockApplyContactIntent).not.toHaveBeenCalled();
  });
});
