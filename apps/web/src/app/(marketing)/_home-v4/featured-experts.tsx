import { getFeaturedPicks } from '@/lib/marketing/load-featured-experts';
import { ExpertsSection } from './experts-section';
import { FacesRow } from './faces-row';

/**
 * BAL-715 — the two async server components that read the featured picks. Each sits inside its own
 * `<Suspense>` in `marketing-home-v4.tsx`, so the rest of the page streams without waiting on the
 * experts query. Both call `getFeaturedPicks()`, which React memoises per request, so the cards
 * and the faces row always show the same experts. Streamed content is part of the same HTML
 * response (no client fetch), so crawlers receive the cards.
 */
export async function FeaturedExperts(): Promise<React.JSX.Element> {
  const { experts } = await getFeaturedPicks();
  return <ExpertsSection experts={experts} />;
}

export async function FeaturedFaces(): Promise<React.JSX.Element> {
  const { experts } = await getFeaturedPicks();
  return <FacesRow experts={experts} />;
}
