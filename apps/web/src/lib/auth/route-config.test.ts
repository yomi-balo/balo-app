import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, it, expect } from 'vitest';
import { HOME_BUCKETS } from '@balo/shared/marketing';
import { SENSITIVE_PATH_PREFIXES } from '@balo/shared/redaction';
import {
  anonHomePathForBucket,
  isAnonHomePath,
  isPublicRoute,
  isAdminRoute,
  isApiRoute,
  isOnboardingRoute,
  isValidReturnTo,
  PUBLIC_PATHS,
  PUBLIC_PREFIXES,
  ONBOARDING_PATH,
  V3_PREVIEW_HOME_PATH,
} from './route-config';

describe('isPublicRoute', () => {
  it('matches exact public paths', () => {
    for (const path of PUBLIC_PATHS) {
      expect(isPublicRoute(path)).toBe(true);
    }
  });

  it('serves the help centre index and guides without a session', () => {
    expect(isPublicRoute('/help')).toBe(true);
    expect(isPublicRoute('/help/')).toBe(true);
  });

  it('matches prefix-based public paths', () => {
    expect(isPublicRoute('/api/auth/callback')).toBe(true);
    expect(isPublicRoute('/api/webhooks/stripe')).toBe(true);
    expect(isPublicRoute('/api/health')).toBe(true);
    expect(isPublicRoute('/experts/abc-123')).toBe(true);
    expect(isPublicRoute('/help/booking-a-consultation')).toBe(true);
    expect(isPublicRoute('/blog/some-post')).toBe(true);
    // BAL-386 — public email-bound magic-link proposal view.
    expect(isPublicRoute('/shared/proposals/some-token')).toBe(true);
    // BAL-390 — public token-authenticated star-rating landing. Without this the
    // middleware 302s every emailed reviewer to /login and the feature is dead.
    expect(isPublicRoute('/review/some-token')).toBe(true);
    expect(isPublicRoute('/review/some-token?r=3')).toBe(true);
    // BAL-408 — public token-authenticated guest join landing. Without this the
    // middleware 302s every invited guest to /login, and a guest has no account to
    // log in WITH, so the feature is not merely degraded — it is unreachable.
    expect(isPublicRoute('/join/some-token')).toBe(true);
    // BAL-662 — the public Projects MSA page and its frozen PDFs.
    expect(isPublicRoute('/legal/project-terms')).toBe(true);
    expect(isPublicRoute('/legal/balo-projects-msa-2025-07-23.pdf')).toBe(true);
    expect(isPublicRoute('/legal/other')).toBe(false);
    expect(isPublicRoute('/legal/')).toBe(false);
    // BAL-681 — the Privacy Policy, Website T&Cs and User T&Cs pages and their frozen PDFs.
    expect(isPublicRoute('/privacy')).toBe(true);
    expect(isPublicRoute('/terms')).toBe(true);
    expect(isPublicRoute('/terms-client')).toBe(true);
    expect(isPublicRoute('/legal/balo-website-terms-2025-01-24.pdf')).toBe(true);
    expect(isPublicRoute('/legal/balo-user-terms-2025-07-23.pdf')).toBe(true);
    expect(isPublicRoute('/legal/balo-privacy-policy-2026-12-06.pdf')).toBe(true);
    expect(isPublicRoute('/privacy/x')).toBe(false);
  });

  it('rejects protected routes', () => {
    expect(isPublicRoute('/dashboard')).toBe(false);
    expect(isPublicRoute('/settings')).toBe(false);
    expect(isPublicRoute('/cases/123')).toBe(false);
    expect(isPublicRoute('/projects/456')).toBe(false);
    expect(isPublicRoute('/onboarding')).toBe(false);
    expect(isPublicRoute('/admin')).toBe(false);
    expect(isPublicRoute('/admin/users')).toBe(false);
  });

  // BAL-502 §22 — the marketing header's supply-side link target. Public so the page (not
  // the Edge) owns the anonymous experience: `/expert/apply` renders a genuine anonymous
  // preview (public taxonomy only, via `loadReferenceData()`) rather than redirecting to
  // /login — the auth wall moved to SUBMIT. See `route-config.ts`'s own comment on this
  // entry for the full detail.
  it('makes /expert/apply public, exact match only', () => {
    expect(isPublicRoute('/expert/apply')).toBe(true);
    // ⚠ EXACT MATCH ONLY — the children must stay protected.
    expect(isPublicRoute('/expert/apply/success')).toBe(false);
    expect(isPublicRoute('/expert/apply/review')).toBe(false);
    // And the singular prefix must not have opened the plural directory or vice-versa.
    expect(isPublicRoute('/expert')).toBe(false);
    expect(isPublicRoute('/expert/settings')).toBe(false);
  });

  // BAL-510 — TEMPORARY, and the pairing is the whole point of this test.
  //
  // `/v2` is the marketing-home direction preview. It is granted anonymous access so it can be
  // read with the signed-out `MarketingHeader`, the way `/` and `/experts` are. That grant is
  // only defensible while the preview page is actually there: a `PUBLIC_PATHS` entry that
  // outlives its route is a permanently unauthenticated path sitting in the registry, waiting
  // for some future surface to be mounted at exactly `/v2` and silently inherit it.
  //
  // The two facts must move together. When the V1-vs-V2 decision lands and
  // `app/(marketing)/v2/` is deleted, THIS TEST GOES RED until the registry line goes too —
  // which is the only mechanism that survives whoever does the teardown not having read the
  // ticket.
  it('keeps /v2 public only while the preview page exists (paired teardown)', () => {
    const previewPage = join(
      dirname(fileURLToPath(import.meta.url)),
      '../../app/(marketing)/v2/page.tsx'
    );
    expect(PUBLIC_PATHS.has('/v2')).toBe(existsSync(previewPage));
    // ⚠ EXACT MATCH ONLY — no `PUBLIC_PREFIXES` entry was added, so children stay protected.
    expect(isPublicRoute('/v2/anything')).toBe(false);
    expect(isPublicRoute('/v2x')).toBe(false);
  });

  // BAL-715 — same pairing for the temporary `/v3` home. `V3_PREVIEW_HOME_PATH` is the one name
  // `isMarketingHomePath` reads; `PUBLIC_PATHS` holds the same string as a literal, so this pins them.
  it('keeps /v3 public only while the v3 page exists (paired teardown)', () => {
    const v3Page = join(
      dirname(fileURLToPath(import.meta.url)),
      '../../app/(marketing)/v3/page.tsx'
    );
    expect(V3_PREVIEW_HOME_PATH).toBe('/v3');
    expect(PUBLIC_PATHS.has(V3_PREVIEW_HOME_PATH)).toBe(existsSync(v3Page));
    // ⚠ EXACT MATCH ONLY — children stay protected.
    expect(isPublicRoute('/v3/anything')).toBe(false);
    expect(isPublicRoute('/v3x')).toBe(false);
  });

  // BAL-549 — `/admin-dev` sat in `PUBLIC_PATHS` alongside an unauthenticated cascading
  // hard-delete of any user. The route was deleted wholesale in this ticket; the public-path
  // grant must never come back on its own.
  it('/admin-dev is NOT public — the route was deleted in BAL-549', () => {
    expect(PUBLIC_PATHS.has('/admin-dev')).toBe(false);
  });

  it('does not match similar-but-different paths', () => {
    // /experts is exact match, /experts/ is prefix — /expertsx should not match
    expect(isPublicRoute('/expertsx')).toBe(false);
    expect(isPublicRoute('/helpdesk')).toBe(false);
    expect(isPublicRoute('/loginx')).toBe(false);
    expect(isPublicRoute('/api/cases')).toBe(false);
    // BAL-390 — `/review/` is a prefix, so neither the bare word nor a plural
    // sibling route opens up.
    expect(isPublicRoute('/review')).toBe(false);
    expect(isPublicRoute('/reviews/123')).toBe(false);
    // BAL-408 — same treatment for `/join/`.
    expect(isPublicRoute('/join')).toBe(false);
    expect(isPublicRoute('/joins/123')).toBe(false);
  });
});

/**
 * BAL-390 — the paired-registry guard. A token-in-URL route has to be BOTH public
 * (or the recipient is bounced to /login) AND redacted (or the raw token lands in
 * Axiom and PostHog). Registering one without the other is the defect this test
 * exists to catch, so it asserts containment rather than a hand-listed pair.
 */
describe('token-in-URL routes are public AND redacted', () => {
  it('every sensitive path prefix is also a public prefix', () => {
    for (const prefix of SENSITIVE_PATH_PREFIXES) {
      expect(PUBLIC_PREFIXES).toContain(prefix);
      expect(isPublicRoute(`${prefix}a-token`)).toBe(true);
    }
  });

  it('registers the token-bearing landings in both registries', () => {
    expect(SENSITIVE_PATH_PREFIXES).toContain('/add-to-calendar/');
    expect(PUBLIC_PREFIXES).toContain('/add-to-calendar/');
    expect(SENSITIVE_PATH_PREFIXES).toContain('/shared/proposals/');
    expect(SENSITIVE_PATH_PREFIXES).toContain('/review/');
    expect(SENSITIVE_PATH_PREFIXES).toContain('/join/');
    expect(PUBLIC_PREFIXES).toContain('/shared/proposals/');
    expect(PUBLIC_PREFIXES).toContain('/review/');
    expect(PUBLIC_PREFIXES).toContain('/join/');
  });
});

describe('isAdminRoute', () => {
  it('matches /admin exactly', () => {
    expect(isAdminRoute('/admin')).toBe(true);
  });

  it('matches /admin/* paths', () => {
    expect(isAdminRoute('/admin/users')).toBe(true);
    expect(isAdminRoute('/admin/settings/roles')).toBe(true);
  });

  it('does not match similar paths', () => {
    expect(isAdminRoute('/administrator')).toBe(false);
    expect(isAdminRoute('/admin-panel')).toBe(false);
    expect(isAdminRoute('/dashboard/admin')).toBe(false);
  });
});

describe('anon home paths', () => {
  it('names the internal path for every bucket', () => {
    for (const bucket of HOME_BUCKETS) {
      expect(anonHomePathForBucket(bucket)).toBe(`/anon/${bucket}`);
    }
  });

  it('recognises /anon and /anon/<bucket> for every bucket', () => {
    expect(isAnonHomePath('/anon')).toBe(true);
    for (const bucket of HOME_BUCKETS) {
      expect(isAnonHomePath(`/anon/${bucket}`)).toBe(true);
    }
  });

  it.each([
    '/',
    '/anonymous',
    '/anon/x',
    '/anon/AU',
    '/anon/au/',
    '/anon/au/extra',
    '/anon/',
    '/experts/anon',
  ])('does not recognise the lookalike %s', (path) => {
    expect(isAnonHomePath(path)).toBe(false);
  });

  it('round-trips every bucket path', () => {
    for (const bucket of HOME_BUCKETS) {
      expect(isAnonHomePath(anonHomePathForBucket(bucket))).toBe(true);
    }
  });
});

describe('isOnboardingRoute (BAL-348)', () => {
  it('matches the wizard root exactly', () => {
    expect(isOnboardingRoute(ONBOARDING_PATH)).toBe(true);
    expect(isOnboardingRoute('/onboarding')).toBe(true);
  });

  it('matches nested onboarding routes (the join-result landing)', () => {
    expect(isOnboardingRoute('/onboarding/join-result')).toBe(true);
    expect(isOnboardingRoute('/onboarding/anything/deeper')).toBe(true);
  });

  it('does not match similar-but-different paths (so the not-onboarded redirect still applies)', () => {
    expect(isOnboardingRoute('/onboardingx')).toBe(false);
    expect(isOnboardingRoute('/dashboard')).toBe(false);
    expect(isOnboardingRoute('/onboard')).toBe(false);
  });
});

describe('isApiRoute', () => {
  it('matches /api/* paths', () => {
    expect(isApiRoute('/api/cases')).toBe(true);
    expect(isApiRoute('/api/auth/callback')).toBe(true);
    expect(isApiRoute('/api/health')).toBe(true);
  });

  it('does not match non-api paths', () => {
    expect(isApiRoute('/dashboard')).toBe(false);
    expect(isApiRoute('/apiary')).toBe(false);
  });
});

describe('isValidReturnTo', () => {
  it('accepts valid relative paths', () => {
    expect(isValidReturnTo('/dashboard')).toBe(true);
    expect(isValidReturnTo('/cases/123')).toBe(true);
    expect(isValidReturnTo('/cases/5b1f6a0e-8c2d-4f3a-9b7e-1d2c3e4f5a6b')).toBe(true);
    expect(isValidReturnTo('/dashboard?tab=billing')).toBe(true);
    expect(isValidReturnTo('/settings/profile')).toBe(true);
    expect(isValidReturnTo('/expert/dashboard')).toBe(true);
  });

  it('rejects absolute URLs (open redirect)', () => {
    expect(isValidReturnTo('https://evil.com')).toBe(false);
    expect(isValidReturnTo('http://evil.com')).toBe(false);
  });

  it('rejects protocol-relative URLs', () => {
    expect(isValidReturnTo('//evil.com')).toBe(false);
  });

  it('rejects paths with embedded protocols', () => {
    expect(isValidReturnTo('/redirect?url=https://evil.com')).toBe(false);
  });

  it('rejects backslash-based bypasses', () => {
    expect(isValidReturnTo(String.raw`/\evil.com`)).toBe(false);
  });

  it.each([
    ['tab', '/\t/evil.com'],
    ['newline', '/\n/evil.com'],
    ['carriage return', '/\r/evil.com'],
    ['space', '/ /evil.com'],
    ['null byte', '/\u0000/evil.com'],
    ['delete', '/\u007F/evil.com'],
    ['non-breaking space', '/ /evil.com'],
    ['trailing tab', '/dashboard\t'],
  ])('rejects a path with a %s (URL parsing strips it into //host)', (_label, path) => {
    expect(isValidReturnTo(path)).toBe(false);
  });

  it('keeps a percent-encoded tab same-origin', () => {
    const path = '/%09/evil.com';
    const resolved = new URL(path, 'https://app.example');
    expect(resolved.origin).toBe('https://app.example');
    expect(isValidReturnTo(path)).toBe(true);
  });

  it('accepts the invite accept route', () => {
    expect(isValidReturnTo('/onboarding/invite/3f2b8c1e-5a4d-4e6f-9b7a-1c2d3e4f5a6b')).toBe(true);
  });

  it('rejects auth-related paths to prevent redirect loops', () => {
    expect(isValidReturnTo('/login')).toBe(false);
    expect(isValidReturnTo('/login?foo=bar')).toBe(false);
    expect(isValidReturnTo('/signup')).toBe(false);
    expect(isValidReturnTo('/api/auth/callback')).toBe(false);
  });

  it('rejects paths not starting with /', () => {
    expect(isValidReturnTo('dashboard')).toBe(false);
    expect(isValidReturnTo('')).toBe(false);
  });
});

describe('constants', () => {
  it('ONBOARDING_PATH is /onboarding', () => {
    expect(ONBOARDING_PATH).toBe('/onboarding');
  });

  it('PUBLIC_PREFIXES does not include /_next/ (handled by matcher)', () => {
    expect(PUBLIC_PREFIXES).not.toContain('/_next/');
  });
});
