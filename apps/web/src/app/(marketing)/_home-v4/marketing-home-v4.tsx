import { Suspense } from 'react';
import type { HomeBucket } from '@balo/shared/marketing';
import { MarketingFooter } from '../_home/marketing-footer';
import { SectionViewTracker } from '../_home/section-view-tracker';
import { HomePanelProvider } from '../_shared/home-panel-provider';
import { ExpertsSectionSkeleton } from './experts-section-skeleton';
import { FeaturedExperts } from './featured-experts';
import { FinalCtaSection } from './final-cta-section';
import { HeroSection } from './hero-section';
import { HowItWorksSection } from './how-it-works-section';
import { PackagesSection } from './packages-section';
import { PathsSection } from './paths-section';
import { ProofSection } from './proof-section';
import { V4_SECTIONS } from './sections';
import { ValueSection } from './value-section';
import { WhySection } from './why-section';
// `MarketingFooter` still styles itself from the v3 sheet (`.mk-footer*`, `.mk-wrap`). The root
// below never carries `mk-page`, so none of v3's page-scoped rules apply to this tree.
import '../_home/marketing-home.css';
import '../_shared/marketing-v4.css';
import './marketing-home-v4.css';

export interface MarketingHomeV4Props {
  readonly isLoggedIn: boolean;
  /** The visitor's country bucket, so featured experts from their country come first. */
  readonly bucket?: HomeBucket;
}

/**
 * BAL-715 — the project-led marketing home served at `/` (signed-in route and the static anon
 * prerender alike). It takes no data prop: the featured experts stream in behind `<Suspense>`
 * (see `featured-experts.tsx`), so the rest of the page never waits on that query. Section order
 * is `V4_SECTIONS`; `<header>` comes from each route's layout and `<footer>` from
 * `<MarketingFooter>`, so this `<main>` is the only landmark this file owns. The single `<h1>` is
 * in `<HeroSection>`.
 */
export function MarketingHomeV4({
  isLoggedIn,
  bucket,
}: Readonly<MarketingHomeV4Props>): React.JSX.Element {
  return (
    <main className="mk4-page">
      <HomePanelProvider isLoggedIn={isLoggedIn}>
        <HeroSection />
        <ProofSection />
        <ValueSection />
        <Suspense fallback={<ExpertsSectionSkeleton />}>
          <FeaturedExperts bucket={bucket} />
        </Suspense>
        <HowItWorksSection />
        <WhySection />
        <PackagesSection />
        <PathsSection />
        <FinalCtaSection bucket={bucket} />
      </HomePanelProvider>
      <MarketingFooter />
      <SectionViewTracker sections={V4_SECTIONS} homeVersion="v4" />
    </main>
  );
}
