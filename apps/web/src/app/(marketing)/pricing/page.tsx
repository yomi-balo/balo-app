import type { Metadata } from 'next';
import Link from 'next/link';
import { resolveIsLoggedIn } from '@/lib/marketing/resolve-is-logged-in';
import { MarketingFooter } from '../_home/marketing-footer';
import { FaqAccordion } from '../_shared/faq-accordion';
import { HomePanelProvider } from '../_shared/home-panel-provider';
import { MarketingCtaBand } from '../_shared/marketing-cta-band';
import { MarketingPageLink } from '../_shared/marketing-page-link';
import { StartProjectButton } from '../_shared/start-project-button';
import { ComparisonTable } from './_components/comparison-table';
import { BAND_COPY, FAQ, FAQ_HEADING } from './_components/copy';
import { HeroSection } from './_components/hero-section';
import { HowYouPaySection } from './_components/how-you-pay-section';
// `MarketingFooter` still styles itself from the v3 sheet (`.mk-footer*`, `.mk-wrap`).
import '../_home/marketing-home.css';
import '../_shared/marketing-v4.css';
import './_components/pricing.css';

// TODO(MJ): confirm the title and description.
export const metadata: Metadata = {
  title: 'Pricing — Balo',
  description:
    'Experts price each job in their proposal. Free to send a brief, free intro calls, no minimum spend.',
  alternates: { canonical: '/pricing' },
};

/**
 * BAL-716 — /pricing. Public and indexable; reads the session only to tell the shared project
 * panel whether to open the signed-in or signed-out flow. Sections: hero, comparison table, how
 * you pay, FAQ, closing band. `<header>` comes from the marketing layout and `<footer>` from
 * `MarketingFooter`, so this `<main>` is the only landmark this file owns.
 */
export default async function PricingPage(): Promise<React.JSX.Element> {
  const isLoggedIn = await resolveIsLoggedIn();

  return (
    <main className="mk4-page">
      <HomePanelProvider isLoggedIn={isLoggedIn}>
        <HeroSection />
        <ComparisonTable />
        <HowYouPaySection />
        <section className="mk4-section">
          <div className="mk4-wrap mk4-pr-faq">
            <div className="mk4-pr-faq-head">
              <h2 className="mk4-h2">{FAQ_HEADING}</h2>
              <Link href="/contact" className="mk4-link">
                {BAND_COPY.talkLabel} →
              </Link>
            </div>
            <div className="mk4-pr-faq-list">
              <FaqAccordion page="pricing" items={FAQ} />
            </div>
          </div>
        </section>
        <MarketingCtaBand
          title={BAND_COPY.title}
          subtitle={BAND_COPY.subtitle}
          actions={
            <>
              <StartProjectButton
                cta={{ surface: 'page', page: 'pricing', placement: 'final' }}
                className="mk4-btn mk4-btn-white"
              />
              <MarketingPageLink
                page="pricing"
                placement="final"
                label={BAND_COPY.talkLabel}
                href="/contact"
                className="mk4-btn mk4-btn-outline-light"
              >
                {BAND_COPY.talkLabel}
              </MarketingPageLink>
            </>
          }
        />
      </HomePanelProvider>
      <MarketingFooter />
    </main>
  );
}
