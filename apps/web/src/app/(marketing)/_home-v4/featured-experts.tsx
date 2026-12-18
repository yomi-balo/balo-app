import { HOME_DEFAULT_BUCKET, type HomeBucket } from '@balo/shared/marketing';
import { getFeaturedPicks } from '@/lib/marketing/load-featured-experts';
import { ExpertsSection } from './experts-section';

/**
 * BAL-715 — the async server component that reads the featured picks for the experts section. It
 * sits inside its own `<Suspense>` in `marketing-home-v4.tsx`, so the rest of the page streams
 * without waiting on the experts query. `getFeaturedPicks()` is memoised per request, so the
 * cards and the closing band's faces row (`../_shared/featured-faces.tsx`) always show the same
 * experts. Streamed content is part of the same HTML response (no client fetch), so crawlers
 * receive the cards.
 *
 * `bucket` is the visitor's country bucket: experts from that country are picked first. The closing
 * band's faces row must be given the same one, or the two rows would not match.
 */
interface FeaturedProps {
  readonly bucket?: HomeBucket;
}

export async function FeaturedExperts({
  bucket = HOME_DEFAULT_BUCKET,
}: Readonly<FeaturedProps>): Promise<React.JSX.Element> {
  const { experts } = await getFeaturedPicks(bucket);
  return <ExpertsSection experts={experts} />;
}
