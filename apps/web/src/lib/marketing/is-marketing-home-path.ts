import { V3_PREVIEW_HOME_PATH, isAnonHomePath } from '@/lib/auth/route-config';

/**
 * BAL-493 §13.3 / N1 — is this pathname the marketing home (`/`)?
 *
 * ⚠⚠ THE ONE DEFINITION OF "IS THE MARKETING HOME", SHARED BY TWO CONSUMERS. Before this file
 * existed, `marketing-header.tsx` computed `pathname === '/'` inline for its transparent-over-
 * hero glass state (D3 §9.3), and `app-footer.tsx` independently needed the exact same check
 * for its duplicate-`contentinfo` fix (§13.3) — two definitions of the same predicate is
 * precisely the drift this repo's invariant scans exist to prevent. Both now import this.
 *
 * ⚠ A NAMED, UNIT-TESTED PREDICATE RATHER THAN AN INLINE MAGIC STRING in a shared component —
 * the same pattern `isMeetingCallPath` (`lib/meetings/is-meeting-call-path.ts`) already
 * established for `AppFooter`'s in-call suppression.
 *
 * ⚠ BAL-504 — ALSO MATCHES THE ANONYMOUS HOME (`/anon` and `/anon/<bucket>`, `isAnonHomePath`).
 * The anonymous home is a genuinely separate route (`(marketing-anon)/anon/[bucket]/page.tsx`),
 * rewritten in transparently from `/` by middleware. Both `MarketingHeader` and `AppFooter` are
 * CLIENT components: a static prerender of `/anon/au` renders with the real route pathname
 * (`/anon/au`), while a hydrated browser
 * reads the URL bar, which middleware kept at `/`. Without this widening the two disagree on
 * `overHero`/`isMarketingHome`, which is a hydration mismatch, not just a cosmetic flash.
 *
 * ⚠ BAL-715 — ALSO MATCHES `V3_PREVIEW_HOME_PATH` (`/v3`), the previous home kept as a noindex
 * preview. It is the same hero-first page as before, so the header's glass state and the
 * footer suppression must behave exactly as they did on `/`. TEMPORARY: removed with `v3/`.
 *
 * ⚠ NO REGEX. A query/hash strip via `split` is linear and carries no S5852 exposure.
 */
export function isMarketingHomePath(pathname: string): boolean {
  const withoutHash = pathname.split('#')[0] ?? '';
  const withoutQuery = withoutHash.split('?')[0] ?? '';
  return (
    withoutQuery === '/' || isAnonHomePath(withoutQuery) || withoutQuery === V3_PREVIEW_HOME_PATH
  );
}
