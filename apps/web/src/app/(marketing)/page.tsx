import type { Metadata } from 'next';
import { loadHomeData } from '@/lib/marketing/load-home-data';
import { resolveIsLoggedIn } from '@/lib/marketing/resolve-is-logged-in';
import { MarketingHomeV4 } from './_home-v4/marketing-home-v4';
import { MARKETING_HOME_METADATA } from './_home/marketing-home-metadata';

export const metadata: Metadata = MARKETING_HOME_METADATA;

/**
 * BAL-493 §12.4 / BAL-715 — the marketing home route for a signed-in visitor, or one whose
 * session read failed (`resolveIsLoggedIn` fails open to `false`). Server component: one
 * `loadHomeData()` fetch (`lib/marketing/load-home-data.ts`) feeds `<MarketingHomeV4>`
 * (`_home-v4/marketing-home-v4.tsx`), the tree this route shares byte-for-byte with the static
 * anonymous prerender at `(marketing-anon)/anon/page.tsx` (BAL-504). Today's home is served,
 * unchanged, at `/v3` (`v3/page.tsx`). `<header>` comes from `(marketing)/layout.tsx`'s
 * `MarketingHeader`.
 *
 * BAL-582 — also resolves `isLoggedIn` (§4, D1) in parallel with `loadHomeData()`, so the home's
 * project panel knows whether to gate Submit/upload behind the auth modal.
 */
export default async function MarketingHomePage(): Promise<React.JSX.Element> {
  const [data, isLoggedIn] = await Promise.all([loadHomeData(), resolveIsLoggedIn()]);

  return <MarketingHomeV4 data={data} isLoggedIn={isLoggedIn} />;
}
