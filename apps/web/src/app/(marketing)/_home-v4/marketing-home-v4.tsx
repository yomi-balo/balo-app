import type { MarketingHomeData } from '@/lib/marketing/load-home-data';
import { MarketingFooter } from '../_home/marketing-footer';
import { SectionViewTracker } from '../_home/section-view-tracker';
import { ExpertsSection } from './experts-section';
import { FinalCtaSection } from './final-cta-section';
import { HeroSection } from './hero-section';
import { HomePanelProvider } from './home-panel-provider';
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
import './marketing-home-v4.css';

export interface MarketingHomeV4Props {
  readonly data: MarketingHomeData;
  readonly isLoggedIn: boolean;
}

/**
 * BAL-715 — the project-led marketing home served at `/` (signed-in route and the static anon
 * prerender alike). One `loadHomeData()` fetch feeds it; only the spotlight experts are used.
 * Section order is `V4_SECTIONS`; `<header>` comes from each route's layout and `<footer>` from
 * `<MarketingFooter>`, so this `<main>` is the only landmark this file owns. The single `<h1>` is
 * in `<HeroSection>`.
 */
export function MarketingHomeV4({
  data,
  isLoggedIn,
}: Readonly<MarketingHomeV4Props>): React.JSX.Element {
  return (
    <main className="mk4-page">
      <HomePanelProvider isLoggedIn={isLoggedIn}>
        <HeroSection />
        <ProofSection />
        <ValueSection />
        <ExpertsSection experts={data.spotlight} />
        <HowItWorksSection />
        <WhySection />
        <PackagesSection />
        <PathsSection />
        <FinalCtaSection experts={data.spotlight} />
      </HomePanelProvider>
      <MarketingFooter />
      <SectionViewTracker sections={V4_SECTIONS} homeVersion="v4" />
    </main>
  );
}
