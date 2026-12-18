import { HOME_DEFAULT_BUCKET, type HomeBucket } from '@balo/shared/marketing';
import { getFeaturedPicks } from '@/lib/marketing/load-featured-experts';
import { FacesRow } from './faces-row';

/**
 * BAL-715 / BAL-716 — the closing band's faces row, as an async server component that reads the
 * featured picks. Each CTA band mounts it inside its own `<Suspense>`, so the rest of the page
 * streams without waiting on the experts query. `getFeaturedPicks()` is memoised per request, so
 * the home's experts cards and this row always show the same experts. Lives in `_shared` so a
 * page that has no experts section (How it works, For experts, Pricing) can use it too.
 *
 * `bucket` is the visitor's country bucket; it must match the experts section's, or the two rows
 * would not match.
 */
export async function FeaturedFaces({
  bucket = HOME_DEFAULT_BUCKET,
}: Readonly<{ bucket?: HomeBucket }>): Promise<React.JSX.Element> {
  const { experts } = await getFeaturedPicks(bucket);
  return <FacesRow experts={experts} />;
}
