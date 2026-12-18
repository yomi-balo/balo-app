import { describe, it, expect, vi, beforeEach } from 'vitest';
import { NextRequest, NextResponse } from 'next/server';
import type { IronSession } from 'iron-session';
import type { SessionData, SessionUser } from '@/lib/auth/session';
import { COOKIE_NAME } from '@/lib/auth/session-config';
import { middleware } from './middleware';
import { PLATFORM_CAPABILITIES, encodeSealedPlatformCapabilities } from '@balo/shared/authz';

// ── Mocks ───────────────────────────────────────────────────────

const mockGetMiddlewareSession = vi.fn();
const mockRefreshSessionIfNeeded = vi.fn();
const mockClearMiddlewareSession = vi.fn();

vi.mock('@/lib/auth/middleware-session', () => ({
  getMiddlewareSession: (...args: unknown[]) => mockGetMiddlewareSession(...args),
  refreshSessionIfNeeded: (...args: unknown[]) => mockRefreshSessionIfNeeded(...args),
  clearMiddlewareSession: (...args: unknown[]) => mockClearMiddlewareSession(...args),
}));

// ── Helpers ─────────────────────────────────────────────────────

const BASE_URL = 'http://localhost:3000';

function createRequest(
  path: string,
  method = 'GET',
  headers?: Record<string, string>
): NextRequest {
  return new NextRequest(new URL(path, BASE_URL), { method, headers });
}

/**
 * BAL-361: a request carrying a `balo_session` cookie. This flips the middleware out
 * of the anonymous fast path and into the sessioned branch — so the fail-closed
 * onboarding gate runs even on PUBLIC routes.
 */
function createRequestWithCookie(path: string, method = 'GET'): NextRequest {
  return new NextRequest(new URL(path, BASE_URL), {
    method,
    headers: { cookie: `${COOKIE_NAME}=test-session-value` },
  });
}

function mockSessionUser(overrides: Partial<SessionUser> = {}): SessionUser {
  return {
    id: 'user-123',
    email: 'test@example.com',
    firstName: 'Test',
    lastName: 'User',
    avatarUrl: null,
    activeMode: 'client',
    onboardingCompleted: true,
    platformRole: 'user',
    companyId: 'company-1',
    companyName: 'Test Co',
    companyRole: 'owner',
    ...overrides,
  };
}

function mockSession(
  user: SessionUser | undefined,
  overrides: Partial<SessionData> = {}
): { session: IronSession<SessionData>; response: Response } {
  const session = {
    user,
    accessToken: 'at_valid',
    refreshToken: 'rt_valid',
    ...overrides,
    save: vi.fn(),
    destroy: vi.fn(),
    updateConfig: vi.fn(),
  } as unknown as IronSession<SessionData>;
  return { session, response: NextResponse.next() };
}

function setupAuthenticatedSession(userOverrides: Partial<SessionUser> = {}): void {
  const user = mockSessionUser(userOverrides);
  mockGetMiddlewareSession.mockResolvedValue(mockSession(user));
  mockRefreshSessionIfNeeded.mockResolvedValue({ status: 'unchanged' });
}

function setupUnauthenticatedSession(): void {
  mockGetMiddlewareSession.mockResolvedValue(mockSession(undefined));
  mockClearMiddlewareSession.mockResolvedValue(new Response(null, { headers: new Headers() }));
}

/** Extract redirect Location as a URL. Fails the test if header is missing. */
function getRedirectUrl(res: Response): URL {
  const location = res.headers.get('location');
  expect(location).toBeTruthy();
  return new URL(location ?? '');
}

/** Assert response is a 307 redirect to /login with the given returnTo param. */
async function expectLoginRedirect(path: string, expectedReturnTo: string): Promise<Response> {
  const res = await middleware(createRequest(path));
  expect(res.status).toBe(307);
  const location = getRedirectUrl(res);
  expect(location.pathname).toBe('/login');
  expect(location.searchParams.get('returnTo')).toBe(expectedReturnTo);
  return res;
}

/** Assert response is a 307 redirect to the given pathname. */
async function expectRedirectTo(path: string, expectedPathname: string): Promise<Response> {
  const res = await middleware(createRequest(path));
  expect(res.status).toBe(307);
  const location = getRedirectUrl(res);
  expect(location.pathname).toBe(expectedPathname);
  return res;
}

// ── Tests ───────────────────────────────────────────────────────

beforeEach(() => {
  vi.clearAllMocks();
  mockRefreshSessionIfNeeded.mockResolvedValue({ status: 'unchanged' });
  mockClearMiddlewareSession.mockResolvedValue(new Response(null, { headers: new Headers() }));
});

describe('middleware — public routes', () => {
  it.each([
    '/',
    '/experts',
    '/experts/abc-123',
    '/blog/some-post',
    '/api/health',
    '/api/auth/callback',
    '/login',
  ])('passes through %s without auth', async (path) => {
    const res = await middleware(createRequest(path));
    expect(res.status).toBe(200);
  });

  it('does not call getMiddlewareSession for public routes', async () => {
    await middleware(createRequest('/'));
    await middleware(createRequest('/experts'));
    expect(mockGetMiddlewareSession).not.toHaveBeenCalled();
  });

  it('always sets x-request-id on public routes', async () => {
    const res = await middleware(createRequest('/'));
    expect(res.headers.get('x-request-id')).toBeTruthy();
  });

  it('redacts the magic-link token from the request log (BAL-386)', async () => {
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    try {
      await middleware(createRequest('/shared/proposals/superSecretToken123'));
      const logged = logSpy.mock.calls.map((call) => String(call[0])).join('\n');
      expect(logged).toContain('/shared/proposals/[redacted]');
      expect(logged).not.toContain('superSecretToken123');
    } finally {
      logSpy.mockRestore();
    }
  });
});

describe('middleware — unauthenticated access', () => {
  beforeEach(() => {
    setupUnauthenticatedSession();
  });

  it.each([
    ['/dashboard', '/dashboard'],
    ['/settings/profile', '/settings/profile'],
    ['/admin/users', '/admin/users'],
    ['/dashboard?tab=billing', '/dashboard?tab=billing'],
  ])('redirects %s to /login with returnTo=%s', async (path, expectedReturnTo) => {
    await expectLoginRedirect(path, expectedReturnTo);
  });

  it('sets x-request-id on redirect responses', async () => {
    const res = await middleware(createRequest('/dashboard'));
    expect(res.headers.get('x-request-id')).toBeTruthy();
  });

  /**
   * ⚠ DEFENCE IN DEPTH, AND THE DEPENDENCY IS THE POINT. `redirectToLogin` is unreachable
   * for the three token landings today because each is registered in `PUBLIC_PREFIXES` and
   * the middleware returns before it. That makes the ONLY thing between a raw guest token
   * and the `Location:` header a registry entry in a different file, held up by a single
   * containment test — thin cover for a credential that stays replayable for 7 days.
   *
   * These tests call the redaction directly on the `returnTo` path so the guarantee no
   * longer depends on the public-route classification staying correct.
   */
  describe('returnTo never carries a URL secret, even off the public-route path', () => {
    const TOKEN = 'RAWTOKEN_do_not_log_9f3a';

    it.each([
      ['/join/', 'BAL-408 guest join'],
      ['/review/', 'BAL-390 review invite'],
      ['/shared/proposals/', 'BAL-386 proposal share'],
    ])('redacts the token segment of %s (%s)', async (prefix) => {
      const res = await middleware(createRequest(`${prefix}${TOKEN}`));

      // Whatever the routing decision is, the raw token must not reach the header.
      const location = res.headers.get('location') ?? '';
      expect(location).not.toContain(TOKEN);
      expect(location).not.toContain(encodeURIComponent(`${prefix}${TOKEN}`));
    });

    it('still round-trips an ordinary protected path unchanged', async () => {
      await expectLoginRedirect('/dashboard?tab=billing', '/dashboard?tab=billing');
    });
  });
});

describe('middleware — authenticated access', () => {
  it('passes through /dashboard for onboarded user', async () => {
    setupAuthenticatedSession();
    const res = await middleware(createRequest('/dashboard'));
    expect(res.status).toBe(200);
    expect(res.headers.get('x-request-id')).toBeTruthy();
  });

  it('passes through /cases/123 for onboarded user', async () => {
    setupAuthenticatedSession();
    const res = await middleware(createRequest('/cases/123'));
    expect(res.status).toBe(200);
  });

  it('calls refreshSessionIfNeeded on protected routes', async () => {
    setupAuthenticatedSession();
    await middleware(createRequest('/dashboard'));
    expect(mockRefreshSessionIfNeeded).toHaveBeenCalled();
  });
});

// BAL-553 fix round 2, F2 — the Edge mirror of `getSession()`'s in-memory absolute-deadline
// guard. Middleware decodes its OWN session (`getMiddlewareSession`), so the check has to be
// repeated here; plain-field reads only (`impersonatorUserId` / `impersonationExpiresAt`), Edge-safe.
describe('middleware — F2: impersonation absolute-deadline guard', () => {
  it("redirects to /login when an impersonated session's deadline has passed", async () => {
    setupAuthenticatedSession({
      impersonatorUserId: 'admin-1',
      impersonationExpiresAt: Date.now() - 1000,
    });
    await expectLoginRedirect('/dashboard', '/dashboard');
  });

  it("allows access when an impersonated session's deadline has NOT yet passed", async () => {
    setupAuthenticatedSession({
      impersonatorUserId: 'admin-1',
      impersonationExpiresAt: Date.now() + 15 * 60 * 1000,
    });
    const res = await middleware(createRequest('/dashboard'));
    expect(res.status).toBe(200);
  });

  it('does not affect a normal (non-impersonated) session — no impersonatorUserId at all', async () => {
    setupAuthenticatedSession({ impersonatorUserId: undefined, impersonationExpiresAt: undefined });
    const res = await middleware(createRequest('/dashboard'));
    expect(res.status).toBe(200);
  });

  it('serves an un-onboarded/public route anonymously when an expired impersonated session hits it with a cookie', async () => {
    setupAuthenticatedSession({
      impersonatorUserId: 'admin-1',
      impersonationExpiresAt: Date.now() - 1000,
    });
    const res = await middleware(createRequestWithCookie('/experts'));
    expect(res.status).toBe(200);
  });
});

describe('middleware — admin routes', () => {
  it('allows admin to access /admin/users', async () => {
    setupAuthenticatedSession({ platformRole: 'admin' });
    const res = await middleware(createRequest('/admin/users'));
    expect(res.status).toBe(200);
  });

  // BAL-553 fix round 2, F3 — belt-and-braces: even if a second super_admin promoted the
  // target mid-impersonation and the sync route's own fail-closed check somehow didn't run
  // first, middleware must deny `/admin` independent of `platformRole` whenever
  // `impersonatorUserId` is set. Plain field, Edge-safe.
  it('denies /admin to an impersonated session even when platformRole would otherwise grant it', async () => {
    setupAuthenticatedSession({
      platformRole: 'super_admin',
      impersonatorUserId: 'admin-1',
      // Not expired — proves this is `checkRouteGuards`' admin-route denial (F3), not F2's
      // expiry guard, which would ALSO redirect but to /login, not /dashboard.
      impersonationExpiresAt: Date.now() + 15 * 60 * 1000,
    });
    await expectRedirectTo('/admin/users', '/dashboard');
  });

  it('allows super_admin to access /admin', async () => {
    setupAuthenticatedSession({ platformRole: 'super_admin' });
    const res = await middleware(createRequest('/admin'));
    expect(res.status).toBe(200);
  });

  /**
   * BAL-560 / ADR-1035 §A1.2 — the per-user override rides the cookie and the EDGE gate honours
   * it. This is the only gate that can, and it is the whole reason the override is sealed rather
   * than read live (D5): `middleware.ts` cannot touch `@balo/db`.
   */
  it('redirects a staff member whose per-user override REVOKES view_platform_admin (BAL-560)', async () => {
    setupAuthenticatedSession({ platformRole: 'admin', platformCapabilities: [] });
    await expectRedirectTo('/admin/users', '/dashboard');
  });

  it('redirects a staff member whose override names OTHER tokens but not view_platform_admin', async () => {
    setupAuthenticatedSession({
      platformRole: 'super_admin',
      platformCapabilities: encodeSealedPlatformCapabilities([
        PLATFORM_CAPABILITIES.MANAGE_PLATFORM_FEES,
        PLATFORM_CAPABILITIES.MANAGE_PROMO_CODES,
      ]),
    });
    await expectRedirectTo('/admin/users', '/dashboard');
  });

  it('ALLOWS a staff session whose override still NAMES view_platform_admin (narrowed, not revoked)', async () => {
    // The paired non-over-rejection case: an override that drops most of the bundle but KEEPS
    // this token must not lose /admin. (It narrows rather than widens — `admin` already holds
    // `view_platform_admin` — so it is not the widening case; see the D1 arm below for the one
    // place at this gate where an override could otherwise widen.)
    setupAuthenticatedSession({
      platformRole: 'admin',
      platformCapabilities: encodeSealedPlatformCapabilities([
        PLATFORM_CAPABILITIES.VIEW_PLATFORM_ADMIN,
      ]),
    });
    const res = await middleware(createRequest('/admin/users'));
    expect(res.status).toBe(200);
  });

  /**
   * ⚠ BAL-560 / D1 AT THE EDGE — the arm the core covers but this gate did not (fix round 1,
   * review finding 11). A non-staff role IGNORES any override, so a cookie claiming
   * `platformRole: 'user'` plus `platformCapabilities: ['view_platform_admin']` must still be
   * redirected off `/admin`.
   *
   * This is the surface where it matters most: the `users_platform_capabilities_staff_array`
   * CHECK forbids that pairing in the DATABASE, but middleware reads a SEALED COOKIE, which can
   * be seven days stale (sealed before a demotion) and is the one input an attacker would try to
   * forge. The resolver's `platformRoleIsStaff` guard is the backstop, and this pins that the
   * Edge gate actually gets it.
   */
  it('BAL-560/D1: a platformRole "user" cookie carrying an override naming view_platform_admin is STILL redirected', async () => {
    setupAuthenticatedSession({
      platformRole: 'user',
      platformCapabilities: encodeSealedPlatformCapabilities([
        PLATFORM_CAPABILITIES.VIEW_PLATFORM_ADMIN,
      ]),
    });
    await expectRedirectTo('/admin/users', '/dashboard');
  });

  it('BAL-560/D1: the same holds for a cookie carrying the FULL axis on a non-staff role', async () => {
    setupAuthenticatedSession({
      platformRole: 'user',
      platformCapabilities: encodeSealedPlatformCapabilities(Object.values(PLATFORM_CAPABILITIES)),
    });
    await expectRedirectTo('/admin/users', '/dashboard');
  });

  it('BAL-558: an admin cookie carrying a LEGACY string override naming view_platform_admin is redirected', async () => {
    setupAuthenticatedSession({
      platformRole: 'admin',
      platformCapabilities: ['view_platform_admin'] as never,
    });
    await expectRedirectTo('/admin/users', '/dashboard');
  });

  it('BAL-558: an admin cookie with only an unknown index [999] is redirected', async () => {
    setupAuthenticatedSession({
      platformRole: 'admin',
      platformCapabilities: [999],
    });
    await expectRedirectTo('/admin/users', '/dashboard');
  });

  it('redirects non-admin to /dashboard (not /login)', async () => {
    setupAuthenticatedSession({ platformRole: 'user' });
    await expectRedirectTo('/admin/users', '/dashboard');
  });

  it('defaults undefined platformRole to user (deny admin)', async () => {
    // Simulate old session without platformRole
    const user = mockSessionUser({ platformRole: undefined });
    mockGetMiddlewareSession.mockResolvedValue(mockSession(user));
    mockRefreshSessionIfNeeded.mockResolvedValue({ status: 'unchanged' });
    await expectRedirectTo('/admin/users', '/dashboard');
  });

  it('allows admin to access /admin/catalogue (the shipped admin page)', async () => {
    setupAuthenticatedSession({ platformRole: 'admin' });
    const res = await middleware(createRequest('/admin/catalogue'));
    expect(res.status).toBe(200);
  });

  it('redirects a non-staff user from /admin/catalogue to /dashboard', async () => {
    setupAuthenticatedSession({ platformRole: 'user' });
    await expectRedirectTo('/admin/catalogue', '/dashboard');
  });
});

describe('middleware — onboarding', () => {
  it('redirects non-onboarded user from /dashboard to /onboarding', async () => {
    setupAuthenticatedSession({ onboardingCompleted: false });
    await expectRedirectTo('/dashboard', '/onboarding');
  });

  it('allows non-onboarded user to stay on /onboarding', async () => {
    setupAuthenticatedSession({ onboardingCompleted: false });
    const res = await middleware(createRequest('/onboarding'));
    expect(res.status).toBe(200);
  });

  it('bounces onboarded user from /onboarding to /dashboard', async () => {
    setupAuthenticatedSession({ onboardingCompleted: true });
    await expectRedirectTo('/onboarding', '/dashboard');
  });

  // BAL-348: a request-mode requester never finished onboarding but must reach the
  // join-result landing route — the not-onboarded redirect exempts nested onboarding
  // routes.
  it('allows non-onboarded user to reach /onboarding/join-result (deep-link landing)', async () => {
    setupAuthenticatedSession({ onboardingCompleted: false });
    const res = await middleware(createRequest('/onboarding/join-result?status=approved&party=c1'));
    expect(res.status).toBe(200);
  });

  // BAL-348: only the EXACT wizard root bounces a completed user — the join-result
  // terminal screen stays reachable so a completed (explored) requester still sees it.
  it('does NOT bounce an onboarded user off /onboarding/join-result', async () => {
    setupAuthenticatedSession({ onboardingCompleted: true });
    const res = await middleware(createRequest('/onboarding/join-result?status=approved&party=c1'));
    expect(res.status).toBe(200);
  });

  it('skips onboarding check for API routes', async () => {
    setupAuthenticatedSession({ onboardingCompleted: false });
    const res = await middleware(createRequest('/api/cases'));
    // Should NOT redirect to /onboarding for API routes
    expect(res.status).toBe(200);
  });
});

describe('middleware — token refresh', () => {
  it('uses refreshed response when token refresh succeeds', async () => {
    const user = mockSessionUser();
    mockGetMiddlewareSession.mockResolvedValue(mockSession(user));

    const refreshedResponse = NextResponse.next();
    refreshedResponse.headers.set('x-refreshed', 'true');
    mockRefreshSessionIfNeeded.mockResolvedValue({
      status: 'refreshed',
      response: refreshedResponse,
    });

    const res = await middleware(createRequest('/dashboard'));
    expect(res.headers.get('x-refreshed')).toBe('true');
  });

  it('uses original response when the session is unchanged', async () => {
    setupAuthenticatedSession();

    const res = await middleware(createRequest('/dashboard'));
    expect(res.status).toBe(200);
  });

  describe('WorkOS ended the session', () => {
    function setupEndedSession(): NextResponse {
      mockGetMiddlewareSession.mockResolvedValue(mockSession(mockSessionUser()));
      const endedResponse = NextResponse.next();
      endedResponse.headers.set('x-session-ended', 'true');
      mockRefreshSessionIfNeeded.mockResolvedValue({ status: 'ended', response: endedResponse });
      return endedResponse;
    }

    it('redirects a protected route to /login, clearing the cookie', async () => {
      setupEndedSession();
      const res = await middleware(createRequestWithCookie('/projects'));
      expect(res.status).toBe(307);
      const location = getRedirectUrl(res);
      expect(location.pathname).toBe('/login');
      expect(location.searchParams.get('returnTo')).toBe('/projects');
      expect(mockClearMiddlewareSession).toHaveBeenCalledOnce();
    });

    it('redirects a protected API route to /login rather than serving it on the dead session', async () => {
      setupEndedSession();
      const res = await middleware(createRequestWithCookie('/api/notifications'));
      expect(res.status).toBe(307);
      expect(getRedirectUrl(res).pathname).toBe('/login');
    });

    it('serves a public route anonymously on the destroyed cookie', async () => {
      setupEndedSession();
      const res = await middleware(createRequestWithCookie('/experts'));
      expect(res.status).toBe(200);
      expect(res.headers.get('x-session-ended')).toBe('true');
    });

    it('skips the route guards — an ended session is not bounced to /onboarding', async () => {
      mockGetMiddlewareSession.mockResolvedValue(
        mockSession(mockSessionUser({ onboardingCompleted: false }))
      );
      mockRefreshSessionIfNeeded.mockResolvedValue({
        status: 'ended',
        response: NextResponse.next(),
      });
      const res = await middleware(createRequestWithCookie('/experts'));
      expect(res.status).toBe(200);
    });
  });
});

describe('middleware — session errors', () => {
  it('redirects to /login when session decryption fails', async () => {
    mockGetMiddlewareSession.mockRejectedValue(new Error('Decryption failed'));
    await expectRedirectTo('/dashboard', '/login');
  });

  it('still sets x-request-id on error redirects', async () => {
    mockGetMiddlewareSession.mockRejectedValue(new Error('Decryption failed'));

    const res = await middleware(createRequest('/dashboard'));
    expect(res.headers.get('x-request-id')).toBeTruthy();
  });

  // BAL-361: a decode failure on a PUBLIC route (stale/garbage cookie) must serve the
  // page anonymously — never trap the user or send them to /login.
  it('serves a public route anonymously when session decode throws', async () => {
    mockGetMiddlewareSession.mockRejectedValue(new Error('Decryption failed'));
    const res = await middleware(createRequestWithCookie('/experts'));
    expect(res.status).toBe(200);
  });
});

// ── BAL-361: fail-closed onboarding gate ─────────────────────────

describe('middleware — fail-closed onboarding gate (BAL-361)', () => {
  it('redirects an un-onboarded user (undefined flag) from /dashboard to /onboarding', async () => {
    setupAuthenticatedSession({ onboardingCompleted: undefined });
    await expectRedirectTo('/dashboard', '/onboarding');
  });

  it('redirects an un-onboarded user (null flag) from /dashboard to /onboarding', async () => {
    const user = mockSessionUser({ onboardingCompleted: null as unknown as boolean });
    mockGetMiddlewareSession.mockResolvedValue(mockSession(user));
    mockRefreshSessionIfNeeded.mockResolvedValue({ status: 'unchanged' });
    await expectRedirectTo('/dashboard', '/onboarding');
  });

  it('redirects an un-onboarded user (false flag) from /dashboard to /onboarding', async () => {
    setupAuthenticatedSession({ onboardingCompleted: false });
    await expectRedirectTo('/dashboard', '/onboarding');
  });

  it('lets an onboarded user (true flag) through /dashboard', async () => {
    setupAuthenticatedSession({ onboardingCompleted: true });
    const res = await middleware(createRequest('/dashboard'));
    expect(res.status).toBe(200);
  });

  it('tags the forced redirect with ?forced=1 and the origin path', async () => {
    setupAuthenticatedSession({ onboardingCompleted: false });
    const res = await middleware(createRequest('/dashboard?tab=billing'));
    expect(res.status).toBe(307);
    const location = getRedirectUrl(res);
    expect(location.pathname).toBe('/onboarding');
    expect(location.searchParams.get('forced')).toBe('1');
    expect(location.searchParams.get('from')).toBe('/dashboard');
  });

  /**
   * ⚠ THE FAIL-CLOSED GATE RUNS ON THE TOKEN-IN-URL LANDINGS TOO. `/join/{token}`,
   * `/review/{token}` and `/shared/proposals/{token}` are PUBLIC, but an authenticated
   * un-onboarded visitor with a session cookie leaves the anonymous fast path and hits
   * this redirect — which used to copy the raw secret verbatim into `?from=`, and from
   * there into the `Location:` header (edge/CDN access logs), the `/onboarding` address
   * bar (no `no-referrer` there) and a custom PostHog property the analytics sanitizer
   * does not touch.
   *
   * `from` is documented as an analytics string that is never used for navigation, so
   * the redacted value buckets identically — the prefix is what the funnel reads.
   */
  describe('the ?from= tag never carries a URL secret', () => {
    const TOKEN = 'RAWTOKEN_do_not_log_9f3a';
    const SECRET_LANDINGS = [
      { prefix: '/join/', label: 'BAL-408 guest join' },
      { prefix: '/review/', label: 'BAL-390 review invite' },
      { prefix: '/shared/proposals/', label: 'BAL-386 proposal share' },
    ] as const;

    for (const { prefix, label } of SECRET_LANDINGS) {
      it(`redacts the token segment for ${label}`, async () => {
        setupAuthenticatedSession({ onboardingCompleted: false });
        const res = await middleware(createRequestWithCookie(`${prefix}${TOKEN}`));
        expect(res.status).toBe(307);

        const location = getRedirectUrl(res);
        expect(location.pathname).toBe('/onboarding');
        expect(location.searchParams.get('from')).toBe(`${prefix}[redacted]`);
        // The decoded value is redacted AND the raw header carries no encoded copy.
        expect(res.headers.get('location') ?? '').not.toContain(TOKEN);
        expect(res.headers.get('location') ?? '').not.toContain(
          encodeURIComponent(`${prefix}${TOKEN}`)
        );
      });
    }

    it('leaves a non-secret origin path exactly as-is', async () => {
      setupAuthenticatedSession({ onboardingCompleted: false });
      const res = await middleware(createRequestWithCookie('/experts/dana'));
      expect(getRedirectUrl(res).searchParams.get('from')).toBe('/experts/dana');
    });
  });
});

// ── BAL-504: the anon-home rewrite and its direct-hit redirect ──

describe('middleware — anon home rewrite (BAL-504)', () => {
  it('rewrites an anonymous / to the default country bucket internally', async () => {
    const res = await middleware(createRequest('/'));
    expect(res.status).toBe(200);
    expect(res.headers.get('x-middleware-rewrite')).toBe(`${BASE_URL}/anon/xx`);
    expect(res.headers.get('x-request-id')).toBeTruthy();
  });

  it('keeps the query string on the rewrite', async () => {
    const res = await middleware(createRequest('/?intent=project'));
    expect(res.headers.get('x-middleware-rewrite')).toBe(`${BASE_URL}/anon/xx?intent=project`);
  });

  it.each([
    ['AU', 'au'],
    ['au', 'au'],
    ['GB', 'gb'],
    ['SG', 'sg'],
  ])("rewrites to the visitor's country bucket: %s → %s", async (country, bucket) => {
    const res = await middleware(createRequest('/', 'GET', { 'x-vercel-ip-country': country }));
    expect(res.headers.get('x-middleware-rewrite')).toBe(`${BASE_URL}/anon/${bucket}`);
  });

  it.each(['FR', 'ZZ', '', 'AUS', '../au'])(
    'rewrites a country with no bucket (%j) to the default bucket',
    async (country) => {
      const res = await middleware(createRequest('/', 'GET', { 'x-vercel-ip-country': country }));
      expect(res.headers.get('x-middleware-rewrite')).toBe(`${BASE_URL}/anon/xx`);
    }
  );

  it('keeps the country bucket and the query string together', async () => {
    const res = await middleware(
      createRequest('/?intent=project', 'GET', { 'x-vercel-ip-country': 'AU' })
    );
    expect(res.headers.get('x-middleware-rewrite')).toBe(`${BASE_URL}/anon/au?intent=project`);
  });

  it('does not rewrite / when a session cookie is present', async () => {
    setupAuthenticatedSession();
    const res = await middleware(createRequestWithCookie('/'));
    expect(res.headers.get('x-middleware-rewrite')).toBeNull();
  });

  it('redirects a direct /anon hit to / with 308, without a cookie', async () => {
    const res = await middleware(createRequest('/anon'));
    expect(res.status).toBe(308);
    expect(getRedirectUrl(res).pathname).toBe('/');
    expect(res.headers.get('x-request-id')).toBeTruthy();
  });

  it('redirects a direct /anon hit to / with 308, WITH a cookie', async () => {
    setupAuthenticatedSession();
    const res = await middleware(createRequestWithCookie('/anon'));
    expect(res.status).toBe(308);
    expect(getRedirectUrl(res).pathname).toBe('/');
    // The redirect fires before session decode — an authenticated visitor is never trapped
    // into decoding the session just to bounce off an internal path.
    expect(mockGetMiddlewareSession).not.toHaveBeenCalled();
  });

  it('keeps the query string on the /anon redirect', async () => {
    const res = await middleware(createRequest('/anon?x=1'));
    expect(res.status).toBe(308);
    const location = getRedirectUrl(res);
    expect(location.pathname).toBe('/');
    expect(location.searchParams.get('x')).toBe('1');
  });

  it.each(['/anon/au', '/anon/xx', '/anon/gb?x=1'])(
    'redirects a direct hit on the internal bucket path %s to / with 308',
    async (path) => {
      const res = await middleware(createRequest(path));
      expect(res.status).toBe(308);
      expect(getRedirectUrl(res).pathname).toBe('/');
    }
  );

  it('redirects a direct bucket-path hit WITH a cookie too', async () => {
    setupAuthenticatedSession();
    const res = await middleware(createRequestWithCookie('/anon/au'));
    expect(res.status).toBe(308);
    expect(getRedirectUrl(res).pathname).toBe('/');
  });

  it.each(['/anonymous', '/anon/x', '/anon/AU', '/anon/au/'])(
    'does not redirect a lookalike path %s',
    async (path) => {
      setupUnauthenticatedSession();
      const res = await middleware(createRequest(path));
      expect(res.status).not.toBe(308);
    }
  );

  // No X-Robots-Tag anywhere on the anon path, on either the rewrite or the redirect: neither
  // route is noindexed (see `_home/marketing-home-metadata.ts`).
  it('carries no X-Robots-Tag header on the anonymous rewrite', async () => {
    const res = await middleware(createRequest('/'));
    expect(res.headers.get('x-robots-tag')).toBeNull();
  });

  it('carries no X-Robots-Tag header on the /anon redirect', async () => {
    const res = await middleware(createRequest('/anon'));
    expect(res.headers.get('x-robots-tag')).toBeNull();
  });
});

// BAL-504 — the generated OG image has no extension, so the matcher's extension exemption
// doesn't cover it either; `/opengraph-image-` is in PUBLIC_PREFIXES to keep it reachable by an
// anonymous social-media crawler.
describe('middleware — the generated OG image is public (BAL-504)', () => {
  it.each(['/opengraph-image-pwu6ef', '/opengraph-image-iixmu8'])(
    'passes through %s without auth, anonymously',
    async (path) => {
      const res = await middleware(createRequest(path));
      expect(res.status).toBe(200);
      expect(mockGetMiddlewareSession).not.toHaveBeenCalled();
    }
  );

  // A top-level route that merely STARTS WITH the same string must stay protected — the
  // trailing `-` on the PUBLIC_PREFIXES entry is what keeps this out.
  it('does not treat a lookalike path as public', async () => {
    setupUnauthenticatedSession();
    await expectLoginRedirect('/opengraph-imagefoo', '/opengraph-imagefoo');
  });
});

describe('middleware — public-route gate for authenticated users (BAL-361)', () => {
  it.each(['/experts', '/pricing', '/'])(
    'redirects an un-onboarded user with a cookie from public %s to /onboarding',
    async (path) => {
      setupAuthenticatedSession({ onboardingCompleted: false });
      const res = await middleware(createRequestWithCookie(path));
      expect(res.status).toBe(307);
      const location = getRedirectUrl(res);
      expect(location.pathname).toBe('/onboarding');
      expect(location.searchParams.get('forced')).toBe('1');
      expect(location.searchParams.get('from')).toBe(path);
    }
  );

  it('decodes the session for a public route WHEN a cookie is present', async () => {
    setupAuthenticatedSession({ onboardingCompleted: false });
    await middleware(createRequestWithCookie('/experts'));
    expect(mockGetMiddlewareSession).toHaveBeenCalled();
  });

  it('lets an onboarded user browse a public route (/experts) normally', async () => {
    setupAuthenticatedSession({ onboardingCompleted: true });
    const res = await middleware(createRequestWithCookie('/experts'));
    expect(res.status).toBe(200);
  });

  it('serves a public route anonymously when the cookie holds no valid user', async () => {
    mockGetMiddlewareSession.mockResolvedValue(mockSession(undefined));
    const res = await middleware(createRequestWithCookie('/experts'));
    expect(res.status).toBe(200);
  });

  it('never decodes the session for a public route with NO cookie (anonymous fast path)', async () => {
    const res = await middleware(createRequest('/experts'));
    expect(res.status).toBe(200);
    expect(mockGetMiddlewareSession).not.toHaveBeenCalled();
  });
});
