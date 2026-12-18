import { getFeaturedPicks } from '@/lib/marketing/load-featured-experts';
import { ExpertsSection } from './experts-section';

/**
 * BAL-715 — the async server component that reads the featured picks for the experts section. It
 * sits inside its own `<Suspense>` in `marketing-home-v4.tsx`, so the rest of the page streams
 * without waiting on the experts query. `getFeaturedPicks()` is memoised per request, so the
 * cards and the closing band's faces row (`../_shared/featured-faces.tsx`) always show the same
 * experts. Streamed content is part of the same HTML response (no client fetch), so crawlers
 * receive the cards.
 */
export async function FeaturedExperts(): Promise<React.JSX.Element> {
  const { experts } = await getFeaturedPicks();
  return <ExpertsSection experts={experts} />;
}
