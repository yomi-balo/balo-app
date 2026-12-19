import type { Metadata } from 'next';
import { MarketingFooter } from '../_home/marketing-footer';
import { FeatureTiles } from '../_shared/feature-tiles';
import { MarketingCtaBand } from '../_shared/marketing-cta-band';
import { MarketingPageLink } from '../_shared/marketing-page-link';
import { AgencySection } from './_components/agency-section';
import { APPLY_HREF, CONTACT_HREF, FINAL_COPY, WHY_HEADING, WHY_TILES } from './_components/copy';
import { HeroSection } from './_components/hero-section';
import { JoinSection } from './_components/join-section';
import { WhoWeLookForSection } from './_components/who-we-look-for-section';
// `MarketingFooter` still styles itself from the v3 sheet; the root below never carries `mk-page`.
import '../_home/marketing-home.css';
import '../_shared/marketing-v4.css';
import './_components/for-experts.css';

// TODO(MJ): confirm the title and description.
export const metadata: Metadata = {
  title: 'For Salesforce experts — Balo',
  description:
    'Pick your projects, set your own rate and terms, and get paid without chasing invoices.',
  alternates: { canonical: '/for-experts' },
};

/**
 * BAL-716 — /for-experts, the supply-side page. A sync server component with NO project panel
 * provider: every call to action here goes to the expert application (or the contact page), and a
 * `StartProjectButton` outside a provider would throw. `<header>` comes from the group layout and
 * `<footer>` from `<MarketingFooter>`, so the root `AppFooter` is suppressed on this path.
 */
export default function ForExpertsPage(): React.JSX.Element {
  return (
    <main className="mk4-page">
      <HeroSection />
      <section className="mk4-section">
        <div className="mk4-wrap mk4-stack">
          <h2 className="mk4-h2 mk4-fe-center">{WHY_HEADING}</h2>
          <FeatureTiles items={WHY_TILES} />
        </div>
      </section>
      <JoinSection />
      <WhoWeLookForSection />
      <AgencySection />
      <MarketingCtaBand
        title={FINAL_COPY.title}
        subtitle={FINAL_COPY.subtitle}
        actions={
          <>
            <MarketingPageLink
              page="for-experts"
              placement="final"
              label={FINAL_COPY.applyLabel}
              href={APPLY_HREF}
              className="mk4-btn mk4-btn-white"
            >
              {FINAL_COPY.applyLabel}
            </MarketingPageLink>
            <MarketingPageLink
              page="for-experts"
              placement="final"
              label={FINAL_COPY.contactLabel}
              href={CONTACT_HREF}
              className="mk4-btn mk4-btn-outline-light"
            >
              {FINAL_COPY.contactLabel}
            </MarketingPageLink>
          </>
        }
      />
      <MarketingFooter />
    </main>
  );
}
