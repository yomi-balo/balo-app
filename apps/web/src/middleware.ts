import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';
import type { SessionData } from '@/lib/auth/session';
import {
  getMiddlewareSession,
  refreshSessionIfNeeded,
  clearMiddlewareSession,
} from '@/lib/auth/middleware-session';
import {
  isPublicRoute,
  isAdminRoute,
  isApiRoute,
  isOnboardingRoute,
  isValidReturnTo,
  ONBOARDING_PATH,
  anonHomePathForBucket,
  isAnonHomePath,
} from '@/lib/auth/route-config';
import { COOKIE_NAME } from '@/lib/auth/session-config';
import { redactSensitivePath } from '@balo/shared/redaction';
import { VISITOR_COUNTRY_HEADER, homeBucketForCountry } from '@balo/shared/marketing';
import {
  decodeSealedPlatformCapabilities,
  platformActorHasCapability,
  PLATFORM_CAPABILITIES,
} from '@balo/shared/authz';

export async function middleware(request: NextRequest): Promise<NextResponse> {
  const { pathname } = request.nextUrl;
  const requestId = crypto.randomUUID();

  // A secret-bearing path (e.g. the `/shared/proposals/{token}` magic link) must never
  // be logged verbatim — redact the token segment before it reaches Axiom (BAL-386).
  const safePath = redactSensitivePath(pathname);

  // Structured JSON log compatible with Axiom ingestion.
  // Pino is not available in Edge Runtime, so we use console.log with JSON.
  console.log(
    JSON.stringify({
      level: 'info',
      msg: 'Request',
      requestId,
      method: request.method,
      path: safePath,
      timestamp: new Date().toISOString(),
    })
  );

  const addRequestId = (res: NextResponse): NextResponse => {
    res.headers.set('x-request-id', requestId);
    return res;
  };

  // ── BAL-504 — direct hit on the internal anon rewrite target ──
  // `/anon` is never a real destination: it exists only so the rewrite below can hand an
  // anonymous `/` request to a static, session-free tree. A direct hit (bookmarked, crawled,
  // or guessed) is bounced back to `/` with a PERMANENT redirect — 308, not 307, because this
  // internal path should never be treated as a distinct, revisitable resource — with or
  // without a session cookie. This runs BEFORE public/fast-path classification, so `/anon`
  // stays out of `PUBLIC_PATHS` without going dead: adding it there would never fire, because
  // this check always wins first.
  if (isAnonHomePath(pathname)) {
    const url = request.nextUrl.clone();
    url.pathname = '/';
    return addRequestId(NextResponse.redirect(url, 308));
  }

  const publicRoute = isPublicRoute(pathname);
  const hasSessionCookie = request.cookies.has(COOKIE_NAME);

  // ── Anonymous visitor on a public route → fast path, no session decode ──
  // Preserves the zero-iron-session-work path for logged-out marketing/SEO traffic.
  if (publicRoute && !hasSessionCookie) {
    // BAL-504 — the anonymous marketing home is served by the static, session-free
    // `(marketing-anon)` tree at `/anon`, rewritten in transparently: the browser URL and
    // `PUBLIC_PATHS`/nav classification all stay `/`. Cloning (not
    // `new URL('/anon', request.url)`) preserves the query string and any `_rsc` param a
    // client-side prefetch attaches. THIS FAST PATH IS LOAD-BEARING — it's the only place
    // the rewrite fires, so a stale/invalid cookie (which skips this branch) still gets the
    // dynamic `/` (an accepted gap), never the static one.
    if (pathname === '/') {
      const url = request.nextUrl.clone();
      url.pathname = anonHomePathForBucket(
        homeBucketForCountry(request.headers.get(VISITOR_COUNTRY_HEADER))
      );
      return addRequestId(NextResponse.rewrite(url));
    }
    return addRequestId(NextResponse.next());
  }

  // Everything else needs the session decoded:
  //  - protected routes (always), and
  //  - public routes WITH a session cookie (so the fail-closed onboarding gate
  //    runs on public routes too — an authenticated un-onboarded user cannot slip
  //    through to /experts, /pricing, /, …).
  try {
    const result = await handleSessionedRoute(request, pathname, publicRoute);
    return addRequestId(result);
  } catch (error) {
    console.log(
      JSON.stringify({
        level: 'error',
        msg: 'Middleware session error',
        requestId,
        path: safePath,
        error: error instanceof Error ? error.message : 'Unknown',
        timestamp: new Date().toISOString(),
      })
    );
    // A decode failure on a public route must NOT trap the user — serve it anonymously.
    if (publicRoute) return addRequestId(NextResponse.next());
    return addRequestId(await redirectToLogin(request, pathname));
  }
}

// ── Sessioned route handling ─────────────────────────────────────

async function handleSessionedRoute(
  request: NextRequest,
  pathname: string,
  publicRoute: boolean
): Promise<NextResponse> {
  const { session, response } = await getMiddlewareSession(request);

  if (!session?.user?.id) {
    // Cookie present but no valid session (stale/expired). Public → view anonymously;
    // protected → login (which clears the dead cookie).
    if (publicRoute) return NextResponse.next();
    return redirectToLogin(request, pathname);
  }

  // BAL-553 fix round 2, F2 — the Edge mirror of `getSession()`'s in-memory expiry guard
  // (`lib/auth/session.ts`). Middleware decodes its OWN session via `getMiddlewareSession`, so
  // the same absolute-deadline check has to be repeated here rather than relied on transitively.
  // Plain field reads only (`impersonatorUserId` as the "is this impersonated" proxy, exactly
  // like `checkRouteGuards` below and `middleware-session.ts`'s S3 fix) — Edge cannot import
  // `@/lib/auth/impersonation` (it pulls in the Node-only structured logger).
  if (
    session.user.impersonatorUserId !== undefined &&
    (session.user.impersonationExpiresAt ?? 0) <= Date.now()
  ) {
    if (publicRoute) return NextResponse.next();
    return redirectToLogin(request, pathname);
  }

  const refresh = await refreshSessionIfNeeded(request, session);

  // WorkOS ended the session, so its tokens can never refresh: treat the visitor exactly like
  // the no-session branch above. Public → continue anonymously on the destroyed cookie;
  // protected → login.
  if (refresh.status === 'ended') {
    if (publicRoute) return refresh.response;
    return redirectToLogin(request, pathname);
  }

  const activeResponse = refresh.status === 'refreshed' ? refresh.response : response;

  const guardRedirect = checkRouteGuards(session.user, pathname, request.url, activeResponse);
  return guardRedirect ?? activeResponse;
}

function checkRouteGuards(
  user: NonNullable<SessionData['user']>,
  pathname: string,
  baseUrl: string,
  activeResponse: NextResponse
): NextResponse | null {
  // BAL-534 / ADR-1029 — the /admin prefix gates on a CAPABILITY, never on a role literal.
  // `@balo/shared/authz` is pure and dependency-free (no `server-only`, no `node:`, no
  // `postgres`, no `@balo/db`), so it is legal in Edge — the same property that lets
  // `@balo/shared/redaction` be imported above.
  //
  // ⚠ RUNTIME-SAFE WITHOUT A `??`, ON BOTH ARGUMENTS. `SessionUser.platformRole` is typed
  // non-optional, but a stale sealed cookie can carry `undefined` (middleware.test.ts seeds
  // exactly that). `PLATFORM_ROLE_CAPABILITIES[role] ?? []` inside the predicate denies any
  // absent or unknown key, so a nullish coalesce here would be dead code that lint flags as
  // unnecessary. BAL-560 — `user.platformCapabilities` is likewise safe ABSENT: every cookie
  // sealed before BAL-560 carries it not at all, and a non-array (including `undefined`)
  // normalises to "inherit the role bundle", which is byte-identically today's behaviour.
  //
  // ⚠ BAL-560 — THIS GATE STAYS ON THE DIRECT `@balo/shared/authz` IMPORT AND DOES NOT ADOPT
  // THE WEB SEAM (`@/lib/authz/platform`). That seam IS technically Edge-legal today (its only
  // `SessionUser` import is type-only), but routing the Edge gate through an `apps/web` module
  // means a future runtime import added there breaks middleware at BUILD time with no local
  // signal. `@balo/shared/authz` is pure and dependency-free by contract. This is the only
  // app-level direct caller of the core, and it is argued.
  //
  // ⚠ IT IS ALSO THE ONLY GATE THAT CAN EVER HONOUR AN OVERRIDE AT THE `/admin` PREFIX — Edge
  // cannot do a live read at all (see `invariants/middleware-admin-capability-gated.test.ts`),
  // so the cookie is the only carrier. `admin/layout.tsx` is the second, defence-in-depth gate
  // and already routes through `hasPlatformCapability`, so it picks the override up for free.
  // BAL-553 fix round 2, F3 — belt-and-braces: an impersonated session must never reach
  // `/admin`, independent of whatever `platformRole` the sync route may have just copied onto
  // it (e.g. a second super_admin promoting the target mid-impersonation — the sync route fails
  // closed on that case too, `session-sync/route.ts`). Plain field, Edge-safe.
  if (
    isAdminRoute(pathname) &&
    (user.impersonatorUserId !== undefined ||
      !platformActorHasCapability(
        user.platformRole,
        decodeSealedPlatformCapabilities(user.platformCapabilities),
        PLATFORM_CAPABILITIES.VIEW_PLATFORM_ADMIN
      ))
  ) {
    return redirectWithCookies(new URL('/dashboard', baseUrl), activeResponse);
  }

  // API routes never HTTP-redirect (would break XHR/RSC fetches); route-level auth
  // enforces authorization. This also keeps /api/auth/* (session-sync, callback, and
  // the sign-out Server Action target) reachable during onboarding.
  if (isApiRoute(pathname)) {
    return null;
  }

  // ── FAIL-CLOSED onboarding gate — redirect UNLESS onboardingCompleted === true.
  // Runs for every non-API route incl. public marketing/marketplace routes, so an
  // authenticated un-onboarded user can reach ONLY onboarding routes (+ sign-out,
  // which POSTs to /onboarding as a Server Action). undefined/null now redirect.
  if (user.onboardingCompleted !== true && !isOnboardingRoute(pathname)) {
    return redirectToOnboarding(pathname, baseUrl, activeResponse);
  }

  // Completed-user bounce off the bare wizard root (keyed on the exact path — a
  // completed user who opens /onboarding/join-result still sees the terminal screen).
  if (user.onboardingCompleted === true && pathname === ONBOARDING_PATH) {
    return redirectWithCookies(new URL('/dashboard', baseUrl), activeResponse);
  }

  return null;
}

// ── Helpers ─────────────────────────────────────────────────────

/** Transfer Set-Cookie headers from a source response to a redirect response. */
function redirectWithCookies(url: URL, source: NextResponse): NextResponse {
  const redirect = NextResponse.redirect(url);
  for (const cookie of source.headers.getSetCookie()) {
    redirect.headers.append('set-cookie', cookie);
  }
  return redirect;
}

/**
 * BAL-361: redirect an un-onboarded authenticated user to the wizard, tagging the
 * origin so the landing can emit analytics (Edge can't run posthog-node). The `from`
 * value is an analytics string only — it is never used for navigation.
 *
 * ⚠ REDACTED BEFORE IT IS STASHED, AND THAT IS NOT BELT-AND-BRACES. The gate above is
 * fail-closed for EVERY non-API route, including the public token-in-URL landings
 * (`/join/{token}`, `/review/{token}`, `/shared/proposals/{token}`). An authenticated
 * but un-onboarded visitor who opens one of those would otherwise have the raw secret
 * copied into this query value, from where it reaches (1) the `Location:` header and so
 * every edge/CDN access log, (2) the browser address bar on `/onboarding`, which is NOT
 * covered by the `referrer: 'no-referrer'` that only the landing's own layout sets, and
 * (3) PostHog — `onboarding-wizard.tsx` reads `?from=` back and passes it as a CUSTOM
 * property to `track()`, and `sanitizeAnalyticsEvent` only rewrites `$current_url` /
 * `$pathname` / `$referrer`, never custom properties.
 *
 * Redaction costs nothing precisely because the value is analytics-only: the wizard
 * buckets on the PREFIX, and `/join/[redacted]` buckets identically to `/join/{token}`.
 * (`redactSensitivePath` also matches the percent-encoded form, so the encoding
 * `URLSearchParams` applies below cannot reintroduce the leak.)
 */
function redirectToOnboarding(
  fromPathname: string,
  baseUrl: string,
  source: NextResponse
): NextResponse {
  const url = new URL(ONBOARDING_PATH, baseUrl);
  url.searchParams.set('forced', '1');
  url.searchParams.set('from', redactSensitivePath(fromPathname));
  return redirectWithCookies(url, source);
}

/**
 * ⚠ `returnTo` IS REDACTED FOR THE SAME REASON `from` IS, one function up.
 *
 * This is UNREACHABLE TODAY and the redaction is still correct. All three token-in-URL
 * landings are registered in `PUBLIC_PREFIXES`, so `middleware` returns before this function
 * on any of them — meaning the only thing standing between a raw guest token and the
 * `Location:` header is a route-registry entry in a DIFFERENT file, guarded by one
 * containment test (`route-config.test.ts`). That is a thin guarantee for a live credential:
 * de-register `/join/` as public, or add a fourth sensitive prefix and forget the public
 * entry, and this line starts copying the token into the login URL, the CDN access log and
 * the browser address bar — with nothing failing to say so.
 *
 * Redaction costs nothing here because `returnTo` only has to survive `isValidReturnTo` and
 * name a destination; and a redacted `/join/[redacted]` is not a valid destination anyway,
 * which is the honest outcome — a guest link cannot be resumed through a login round-trip,
 * so the correct behaviour is to send them to `/login` plainly rather than to leak the token
 * in the attempt.
 */
async function redirectToLogin(request: NextRequest, pathname: string): Promise<NextResponse> {
  const loginUrl = new URL('/login', request.url);
  const returnTo = redactSensitivePath(pathname + request.nextUrl.search);
  if (isValidReturnTo(returnTo)) {
    loginUrl.searchParams.set('returnTo', returnTo);
  }

  // Only clear session if a cookie actually exists (avoid unnecessary iron-session work
  // on every anonymous page hit)
  const hasCookie = request.cookies.has(COOKIE_NAME);
  if (!hasCookie) {
    return NextResponse.redirect(loginUrl);
  }

  try {
    const clearedResponse = await clearMiddlewareSession(request);
    const redirectResponse = NextResponse.redirect(loginUrl);
    for (const cookie of clearedResponse.headers.getSetCookie()) {
      redirectResponse.headers.append('set-cookie', cookie);
    }
    return redirectResponse;
  } catch {
    return NextResponse.redirect(loginUrl);
  }
}

export const config = {
  matcher: [
    // Match all routes except static files
    '/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico)$).*)',
  ],
};
