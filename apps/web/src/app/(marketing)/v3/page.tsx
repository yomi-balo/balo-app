// TEMPORARY — today's marketing home, kept at `/v3` while v4 settles at `/` (see BAL-715).

import type { Metadata } from 'next';
import { loadHomeData } from '@/lib/marketing/load-home-data';
import { resolveIsLoggedIn } from '@/lib/marketing/resolve-is-logged-in';
import { MarketingHome } from '../_home/marketing-home';

/**
 * BAL-715 — the previous (v3) marketing home, byte-for-byte, at `/v3`. Unlinked and `noindex`:
 * `/` is the canonical home, so this page carries no canonical and is kept out of search results.
 *
 * ⚠ PAIRED TEARDOWN. Deleting this directory also means deleting `V3_PREVIEW_HOME_PATH` and its
 * `PUBLIC_PATHS` entry in `lib/auth/route-config.ts`, and the `/v3` case in
 * `lib/marketing/is-marketing-home-path.ts`. `route-config.test.ts` goes red until the registry
 * line is removed. Before deleting `_home/`, relocate what the v4 tree imports from it (the
 * shared panel hook, `home-project-panel.tsx`, `marketing-footer.tsx`, `cta-link.tsx`,
 * `section-view-tracker.tsx` and `marketing-home-metadata.ts`).
 */
export const metadata: Metadata = {
  title: 'Top Salesforce experts, on demand — Balo',
  description:
    'Book a vetted Salesforce expert by the minute. Consultations, projects and packages — ' +
    'one all-in rate, service fee included.',
  robots: { index: false, follow: false },
};

export default async function MarketingHomeV3Page(): Promise<React.JSX.Element> {
  const [data, isLoggedIn] = await Promise.all([loadHomeData(), resolveIsLoggedIn()]);

  return <MarketingHome data={data} isLoggedIn={isLoggedIn} />;
}
