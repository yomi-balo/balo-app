import type { Metadata } from 'next';
import Link from 'next/link';
import { resolveIsLoggedIn } from '@/lib/marketing/resolve-is-logged-in';
import { MarketingFooter } from '../_home/marketing-footer';
import { FaqAccordion } from '../_shared/faq-accordion';
import { FeatureTiles } from '../_shared/feature-tiles';
import { HomePanelProvider } from '../_shared/home-panel-provider';
import { MarketingCtaBand } from '../_shared/marketing-cta-band';
import { MarketingPageLink } from '../_shared/marketing-page-link';
import { StartProjectButton } from '../_shared/start-project-button';
import { BAND_COPY, COUNT_ON_TILES, COUNT_ON_TITLE, FAQ, FAQ_COPY } from './_components/copy';
import { HeroSection } from './_components/hero-section';
import { JourneySection } from './_components/journey-section';
import { TestimonialSection } from './_components/testimonial-section';
// `MarketingFooter` still styles itself from the v3 sheet (`.mk-footer*`, `.mk-wrap`).
import '../_home/marketing-home.css';
import '../_shared/marketing-v4.css';
import './_components/how-it-works.css';

// TODO(MJ): confirm the title and description.
export const metadata: Metadata = {
  title: 'How it works — Balo',
  description:
    'Describe the job. Vetted Salesforce experts send proposals. You pay for outcomes, not meetings about meetings.',
  alternates: { canonical: '/how-it-works' },
};

/**
 * BAL-716 — /how-it-works. Async server component: it awaits only the session read, which tells
 * the shared project panel whether to gate Submit behind the auth modal. One `HomePanelProvider`
 * wraps every "Start a project" control (hero, bigger-job card, closing band) so a draft started
 * from any of them is the draft each of them reopens. `<header>` comes from the group layout;
 * the only `<footer>` is `MarketingFooter`.
 */
export default async function HowItWorksPage(): Promise<React.JSX.Element> {
  const isLoggedIn = await resolveIsLoggedIn();

  return (
    <main className="mk4-page">
      <HomePanelProvider isLoggedIn={isLoggedIn}>
        <HeroSection />
        <JourneySection />
        <section className="mk4-section mk4-section--alt">
          <div className="mk4-wrap mk4-stack">
            <h2 className="mk4-h2 mk4-hiw-center">{COUNT_ON_TITLE}</h2>
            <FeatureTiles items={COUNT_ON_TILES} />
          </div>
        </section>
        <TestimonialSection />
        <section className="mk4-section mk4-hiw-faq-section">
          <div className="mk4-wrap mk4-hiw-faq">
            <div className="mk4-hiw-faq-intro">
              <h2 className="mk4-h2">{FAQ_COPY.title}</h2>
              <p className="mk4-body">{FAQ_COPY.sub}</p>
              <Link href="/contact" className="mk4-link">
                {FAQ_COPY.contact} →
              </Link>
            </div>
            <div className="mk4-hiw-faq-list">
              <FaqAccordion page="how-it-works" items={FAQ} />
            </div>
          </div>
        </section>
        <MarketingCtaBand
          id="final"
          title={BAND_COPY.title}
          subtitle={BAND_COPY.subtitle}
          actions={
            <>
              <StartProjectButton
                cta={{ surface: 'page', page: 'how-it-works', placement: 'final' }}
                className="mk4-btn mk4-btn-white"
              />
              <MarketingPageLink
                page="how-it-works"
                placement="final"
                label={BAND_COPY.contact}
                href="/contact"
                className="mk4-btn mk4-btn-outline-light"
              >
                {BAND_COPY.contact}
              </MarketingPageLink>
            </>
          }
        />
      </HomePanelProvider>
      <MarketingFooter />
    </main>
  );
}
