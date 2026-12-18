import type { Metadata } from 'next';
import { resolveIsLoggedIn } from '@/lib/marketing/resolve-is-logged-in';
import { resolveVisitorBucket } from '@/lib/marketing/resolve-visitor-bucket';
import { MarketingHomeV4 } from './_home-v4/marketing-home-v4';
import { MARKETING_HOME_METADATA } from './_home/marketing-home-metadata';

export const metadata: Metadata = MARKETING_HOME_METADATA;

/**
 * BAL-493 §12.4 / BAL-715 — the marketing home route for a signed-in visitor, or one whose
 * session read failed (`resolveIsLoggedIn` fails open to `false`). Server component that renders
 * `<MarketingHomeV4>` (`_home-v4/marketing-home-v4.tsx`), the tree this route shares byte-for-byte
 * with the static anonymous prerender at `(marketing-anon)/anon/page.tsx` (BAL-504). Today's home
 * is served, unchanged, at `/v3` (`v3/page.tsx`). `<header>` comes from `(marketing)/layout.tsx`'s
 * `MarketingHeader`.
 *
 * ⚠ THIS PAGE AWAITS ONLY THE SESSION READ. The featured experts are read inside the tree, behind
 * `<Suspense>` (`_home-v4/featured-experts.tsx`), so the rest of the page streams without waiting
 * on that query. `bucket` is the visitor's country (Vercel's country header), so featured experts
 * from their country are picked first; the static anonymous route gets the same from its URL.
 * BAL-582 — `isLoggedIn` (§4, D1) tells the home's project panel whether to gate
 * Submit/upload behind the auth modal.
 */
export default async function MarketingHomePage(): Promise<React.JSX.Element> {
  const [isLoggedIn, bucket] = await Promise.all([resolveIsLoggedIn(), resolveVisitorBucket()]);

  return <MarketingHomeV4 isLoggedIn={isLoggedIn} bucket={bucket} />;
}
