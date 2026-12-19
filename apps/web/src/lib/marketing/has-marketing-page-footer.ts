import { isMarketingHomePath } from '@/lib/marketing/is-marketing-home-path';

/**
 * BAL-716 — the marketing content pages that render their own `MarketingFooter`. Each is a real
 * route (`app/(marketing)/{how-it-works,for-experts,pricing,contact}`), so the path is an exact match.
 */
export const MARKETING_PAGE_FOOTER_PATHS = [
  '/how-it-works',
  '/for-experts',
  '/pricing',
  '/contact',
] as const;

/**
 * BAL-716 — does this pathname render its OWN page footer (`MarketingFooter`)? True for the
 * marketing home (`isMarketingHomePath`) and the four content pages above. `AppFooter` uses it to
 * stand down there: two `<footer>` landmarks on one page is an axe violation
 * (`landmark-no-duplicate-contentinfo`) and a real screen-reader defect.
 *
 * ⚠ DISTINCT FROM `isMarketingHomePath`, which `MarketingHeader` also uses for its glass-over-hero
 * state. The four pages have no hero-glass header, so widening that predicate would change the
 * header; this one is for the footer only.
 *
 * ⚠ NO REGEX. A query/hash strip via `split` is linear and carries no S5852 exposure.
 */
export function hasMarketingPageFooter(pathname: string): boolean {
  if (isMarketingHomePath(pathname)) return true;
  const withoutHash = pathname.split('#')[0] ?? '';
  const withoutQuery = withoutHash.split('?')[0] ?? '';
  return (MARKETING_PAGE_FOOTER_PATHS as readonly string[]).includes(withoutQuery);
}
