/**
 * Route classification for middleware.
 * NO 'server-only' import — must be Edge Runtime compatible.
 */

import { ADD_TO_CALENDAR_PATH_PREFIX } from '@balo/shared/calendar';
import { isHomeBucket, type HomeBucket } from '@balo/shared/marketing';

/** Exact public paths (no auth required) */
export const PUBLIC_PATHS = new Set([
  '/',
  '/login',
  '/signup',
  '/reset-password',
  '/experts',
  // The public Projects MSA page. Exact path only: other `/legal/*` paths stay protected.
  '/legal/project-terms',
  // BAL-681 — the public Privacy Policy, Website T&Cs and User T&Cs pages. Exact paths only:
  // `/privacy/x` stays protected.
  '/privacy',
  '/terms',
  '/terms-client',
  '/help',
  '/about',
  '/pricing',
  '/contact',
  // BAL-716 — the marketing content pages (`/pricing`, `/how-it-works`, `/for-experts`). Static
  // copy; `/pricing` and `/how-it-works` read the session only to pick signed-in vs signed-out CTAs
  // (`resolveIsLoggedIn`, which fails open to signed-out) and nothing is written.
  '/how-it-works',
  '/for-experts',
  // BAL-502 — the expert-application entry point. EXACT PATH ONLY: `PUBLIC_PATHS` is matched
  // with `.has(pathname)` (see `isPublicRoute` below), so `/expert/apply/success` and
  // `/expert/apply/review` stay protected.
  //
  // ⚠ NOT the marketing header's "For experts" link anymore — that now goes to the `/for-experts`
  // page above (`marketing-nav.ts`: "For experts deliberately does NOT go to the expert
  // application"). This stays public because the homepage's expert-band section still links here
  // directly (`app/(marketing)/_home/expert-band-section.tsx`), and because of the reason below.
  //
  // ⚠ This one is GENUINELY reachable signed-out — it does not merely defer to a page-level
  // redirect. `(apply)/expert/apply/page.tsx` renders an anonymous preview for a null user
  // (BAL-502 §22): public taxonomy only, via `loadReferenceData()`. No draft is read, no user
  // is dereferenced, and there is NO anonymous write path — an anonymous draft lives in
  // `sessionStorage` and is replayed through the auth-owning flush endpoint only after
  // sign-in. The auth wall sits at SUBMIT (`step-terms.tsx`), not at view.
  //
  // `loadDraftAction` remains `withAuth`-wrapped, so the authenticated branch is unchanged.
  '/expert/apply',
  // BAL-510 — TEMPORARY. The `/v2` marketing-home direction preview. Unlinked and
  // `noindex`, but it must be reachable SIGNED OUT: it is a marketing home, so the whole
  // point is seeing it with the anonymous `MarketingHeader` variant, the same way `/` and
  // `/experts` are seen. Without this line middleware 307s anonymous visitors to
  // `/login?returnTo=%2Fv2` and it cannot be compared against `/` in a fresh browser.
  // Safe to expose: the page renders only hard-coded sample data plus the same PUBLIC
  // product taxonomy `/experts` already serves anonymously — no user is dereferenced and
  // there is no write path of any kind.
  // ⚠ PAIRED TEARDOWN: delete this line together with `app/(marketing)/v2/` (see BAL-493).
  '/v2',
  // BAL-715 — today's marketing home, kept at `/v3` while v4 settles at `/`. Public for the same
  // reason `/v2` is: the page is read-only marketing content that reads no user data, and
  // without this entry middleware 307s an anonymous visitor to `/login`. Exact match only. A
  // literal, not `V3_PREVIEW_HOME_PATH`: that const is declared below this set (TDZ).
  // ⚠ PAIRED TEARDOWN: delete this line together with `app/(marketing)/v3/` (see BAL-715).
  '/v3',
  // BAL-504 — the generated OG image with no hash suffix. No route serves this path today
  // (Next's file convention always appends a content hash), but it is public for the same
  // reason `/opengraph-image-` below is: an anonymous crawler unfurling `/` or `/anon` never
  // carries a session cookie, so any real path this string could ever name must never require
  // one either.
  '/opengraph-image',
  // The Apiroc OAuth callback, proxied to apps/api by the `rewrites()` block in `next.config.js`.
  // Public because the session is not what authenticates it: the API verifies the signed `state`
  // against the connect nonce cookie. An Edge redirect to `/login` here would park the vendor's
  // `state` and `endUserAccountId` in a `returnTo` URL and stall the connect behind a sign-in.
  '/auth/apiroc/callback',
]);

/** Prefix-based public paths */
export const PUBLIC_PREFIXES: readonly string[] = [
  '/api/auth/',
  '/api/webhooks/',
  '/api/health',
  '/experts/',
  '/help/',
  '/blog/',
  // The frozen Projects MSA PDFs (`public/legal/balo-projects-msa-<version>.pdf`). A PDF link opened
  // signed out must not bounce to /login. The page itself is the exact path `/legal/project-terms`.
  '/legal/balo-projects-msa-',
  // BAL-681 — the frozen PDFs of the Website T&Cs, User T&Cs and Privacy Policy
  // (`public/legal/balo-<document>-<version>.pdf`), reachable signed out like the MSA's.
  '/legal/balo-website-terms-',
  '/legal/balo-user-terms-',
  '/legal/balo-privacy-policy-',
  // BAL-386 — public, no-auth, email-bound magic-link proposal view.
  '/shared/proposals/',
  // The calendar invite email's "Add to calendar" page — reached from an email by members and
  // guests alike, so no session. Paired with `SENSITIVE_PATH_PREFIXES` (`@balo/shared/redaction`).
  ADD_TO_CALENDAR_PATH_PREFIX,
  // BAL-390 — public, no-auth, token-authenticated star-rating landing
  // (`/review/{token}`). The token NAMES the reviewer; it is not authorization — the
  // submit Server Action still evaluates PARTICIPATE on the engagement's company.
  // ⚠ PAIRED EDIT: `/review/` must ALSO be in SENSITIVE_PATH_PREFIXES
  // (@balo/shared/redaction). This entry without that one puts every raw token into
  // Axiom (Edge request logging) and PostHog ($current_url / $pathname / $referrer);
  // that one without this 302s every emailed reviewer to /login. One without the
  // other IS the defect — route-config.test.ts asserts the pairing.
  '/review/',
  // BAL-408 / ADR-1044 — public, no-auth, token-authenticated guest join landing
  // (`/join/{token}`). The token is an IDENTITY CLAIM ("who the visitor says they
  // are"), never an authorization grant: every read re-checks the guest row's live
  // state and the meeting's own state, so revocation is immediate and total.
  // ⚠ SAME PAIRED EDIT: `/join/` must ALSO be in SENSITIVE_PATH_PREFIXES
  // (@balo/shared/redaction). A guest token is deliberately NOT single-use, so a
  // single logged copy stays replayable for the whole 7-day window.
  '/join/',
  // ⚠ BAL-132 — `/join/m/{meetingId}`, the anonymous lobby. **REDUNDANT FOR ROUTING** (the
  // `/join/` entry above already matches it by `startsWith`) and present anyway, because the
  // paired-registry invariant below asserts EXACT containment: every entry in
  // `SENSITIVE_PATH_PREFIXES` must appear here verbatim. `/join/m/` had to be added there —
  // `redactSensitivePath` returns on its first matching prefix, so `/join/` alone redacts the
  // literal segment `m` and leaves the meeting id in the URL — and this line is what keeps
  // the two registries provably paired rather than "covered by a prefix that happens to
  // overlap". Do not delete it as dead weight; `route-config.test.ts` fails if you do.
  '/join/m/',
  // BAL-504 — the generated OG image (`/opengraph-image-<hash>`, produced by Next's file
  // convention) has no extension, so the middleware matcher's extension exemption doesn't catch
  // it either: an anonymous request would otherwise 307 to `/login?returnTo=%2Fopengraph-image-
  // <hash>` for BOTH `(marketing)`'s and `(marketing-anon)`'s image — a social-media crawler
  // unfurling `/` or `/anon` never has a session cookie, so it would never see the image at all.
  // A PREFIX, not an exact path, because the hash suffix is content-derived and changes whenever
  // the image's source changes — but the trailing `-` keeps it from also matching an unrelated
  // top-level route whose name merely starts with the same string (e.g. `/opengraph-images`).
  '/opengraph-image-',
];

/**
 * Admin path prefix. BAL-534 — the gate is the `VIEW_PLATFORM_ADMIN` platform CAPABILITY,
 * resolved in `middleware.ts` via `platformActorHasCapability` (ADR-1029/ADR-1035 — BAL-560: the
 * actor's platform role AND their per-user override); this module
 * only decides which paths the gate APPLIES to, never who passes it. The previous
 * "requires platformRole admin or super_admin" wording described the role-literal test that
 * middleware no longer performs.
 */
const ADMIN_PREFIX = '/admin';

export const ONBOARDING_PATH = '/onboarding';

/**
 * BAL-504 — the internal rewrite target for the static, session-free anonymous
 * marketing home. Edge-safe (no `server-only`), and the one definition `middleware.ts` and
 * `is-marketing-home-path.ts` both use, so the two can't drift.
 *
 * Deliberately NOT in `PUBLIC_PATHS`: a direct hit is redirected to `/` BEFORE public-route
 * classification runs (see `middleware.ts`), so an entry here would be dead — the redirect
 * always wins first.
 */
export const ANON_HOME_PATH = '/anon';

/**
 * The internal path the static anonymous home is served from for a country bucket:
 * `/anon/<bucket>` (`HOME_BUCKETS`). The middleware rewrite targets it; a visitor never sees it.
 */
export function anonHomePathForBucket(bucket: HomeBucket): string {
  return `${ANON_HOME_PATH}/${bucket}`;
}

/**
 * True for the internal anonymous-home paths: `/anon` itself and `/anon/<bucket>` for a known
 * bucket. A lookalike (`/anonymous`, `/anon/x`, `/anon/au/`) is NOT one, so it is neither
 * redirected away nor treated as the marketing home.
 */
export function isAnonHomePath(pathname: string): boolean {
  if (pathname === ANON_HOME_PATH) return true;
  const prefix = `${ANON_HOME_PATH}/`;
  return pathname.startsWith(prefix) && isHomeBucket(pathname.slice(prefix.length));
}

/**
 * BAL-715 — TEMPORARY. The previous marketing home, served at `/v3` (noindex) while v4 lives at
 * `/`. Declared here, next to `ANON_HOME_PATH`; `PUBLIC_PATHS` carries the same
 * string as a literal and `route-config.test.ts` pins the two together.
 */
export const V3_PREVIEW_HOME_PATH = '/v3';

/**
 * The onboarding wizard root OR any nested onboarding route (e.g. BAL-348's
 * `/onboarding/join-result` deep-link landing). Used to EXEMPT the not-onboarded
 * redirect: a request-mode requester who never finished onboarding must be able to
 * reach the join-result terminal screen rather than being bounced to the wizard root.
 * The completed-user bounce stays keyed on the exact wizard root (`=== ONBOARDING_PATH`),
 * so a completed user still sees the terminal screen and only the bare wizard bounces.
 */
export function isOnboardingRoute(pathname: string): boolean {
  return pathname === ONBOARDING_PATH || pathname.startsWith(ONBOARDING_PATH + '/');
}

export function isPublicRoute(pathname: string): boolean {
  return (
    PUBLIC_PATHS.has(pathname) || PUBLIC_PREFIXES.some((prefix) => pathname.startsWith(prefix))
  );
}

export function isAdminRoute(pathname: string): boolean {
  return pathname === ADMIN_PREFIX || pathname.startsWith(ADMIN_PREFIX + '/');
}

export function isApiRoute(pathname: string): boolean {
  return pathname.startsWith('/api/');
}

const WHITESPACE = /\s/;

/** ASCII control characters and any whitespace: URL parsing strips tab, CR and LF from a path. */
function hasControlOrWhitespace(path: string): boolean {
  for (const char of path) {
    const code = char.codePointAt(0) ?? 0;
    if (code <= 0x1f || code === 0x7f || WHITESPACE.test(char)) return true;
  }
  return false;
}

const PARSE_BASE = 'https://x.invalid';

/** True when a browser resolves the path against its own origin and keeps it a plain path. */
function staysOnOrigin(path: string): boolean {
  try {
    const resolved = new URL(path, PARSE_BASE);
    return (
      resolved.origin === PARSE_BASE &&
      resolved.pathname.startsWith('/') &&
      !resolved.pathname.startsWith('//')
    );
  } catch {
    return false;
  }
}

/**
 * Validate returnTo path to prevent open redirect attacks.
 * Single source of truth — validation.ts re-exports this for server-side code.
 */
export function isValidReturnTo(path: string): boolean {
  if (!path.startsWith('/')) return false;
  if (path.startsWith('//')) return false;
  if (path.includes('://')) return false;
  if (path.includes('\\')) return false;
  if (path.startsWith('/api/auth') || path.startsWith('/login') || path.startsWith('/signup')) {
    return false;
  }
  if (hasControlOrWhitespace(path)) return false;
  return staysOnOrigin(path);
}
