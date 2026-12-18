import type { Metadata } from 'next';
import { PHASE_PRODUCTION_BUILD } from 'next/constants';
import { getFeaturedPicks } from '@/lib/marketing/load-featured-experts';
import { log } from '@/lib/logging';
import { MarketingHomeV4 } from '../../(marketing)/_home-v4/marketing-home-v4';
import { MARKETING_HOME_METADATA } from '../../(marketing)/_home/marketing-home-metadata';

export const metadata: Metadata = MARKETING_HOME_METADATA;

// Segment config is parsed statically — these must stay literals, not derived values.
export const revalidate = 300;
export const dynamic = 'error';

/**
 * BAL-504 — the static, session-free anonymous marketing home. Middleware rewrites an anonymous
 * `/` here transparently; a direct hit is redirected back to `/` (see `middleware.ts`).
 * `dynamic = 'error'` makes the build itself fail if this tree ever touches
 * `cookies()`/`headers()`/`searchParams` — pinning "no cross-user content" at compile time, not
 * just by review. There is no `isLoggedIn` prop to resolve: this route only ever renders the
 * signed-out hero.
 *
 * ⚠⚠ THE DEGRADED GUARD. A degraded `getFeaturedPicks()` result must never get BAKED into the 300s
 * ISR cache — unlike the signed-in `(marketing)/page.tsx`, which re-resolves per request, a
 * stale/degraded `/anon` render would serve every anonymous visitor for the full revalidate
 * window. At RUNTIME, in production, a degraded result throws instead of rendering: ISR then
 * keeps the last known-good HTML and retries on the next request past the revalidate window
 * (documented Next.js behaviour). AT BUILD TIME (`NEXT_PHASE === PHASE_PRODUCTION_BUILD`),
 * throwing would fail the deploy over a down API/DB, which is worse than a degraded-but-live
 * front door — so the build renders degraded data and only logs. The `NODE_ENV === 'production'`
 * guard is a second, independent gate: in dev there is no ISR cache to protect, so a degraded
 * result should render (and be visibly debuggable) rather than throw.
 *
 * ⚠ THE GUARD AWAITS THE PICKS HERE, NOT INSIDE THE SUSPENSE TREE. The experts section and faces
 * row read the same `getFeaturedPicks()` under `<Suspense>`; React's per-request `cache()`
 * memoises it, so they resolve at once from this await. An error thrown inside a Suspense
 * boundary would not reliably stop ISR from storing the page, so the throw has to happen in the
 * page itself, before the tree is returned.
 *
 * ⚠ THE PICKS ARE RANDOM PER RENDER, AND THIS ROUTE RENDERS ONCE PER REGENERATION. Anonymous
 * visitors therefore all see the same three experts until the next ISR regeneration (at most
 * ~5 minutes after the cached pool refreshes); only the dynamic `/` route draws per visitor.
 */
export default async function AnonMarketingHomePage(): Promise<React.JSX.Element> {
  const { degraded } = await getFeaturedPicks();

  const isBuildPhase = process.env.NEXT_PHASE === PHASE_PRODUCTION_BUILD;
  if (degraded && process.env.NODE_ENV === 'production' && !isBuildPhase) {
    throw new Error('Marketing home data degraded; keeping the last good prerender');
  }
  if (degraded) {
    log.error('Marketing home data degraded; rendering the degraded anon home', {
      isBuildPhase,
      nodeEnv: process.env.NODE_ENV,
    });
  }

  return <MarketingHomeV4 isLoggedIn={false} />;
}
