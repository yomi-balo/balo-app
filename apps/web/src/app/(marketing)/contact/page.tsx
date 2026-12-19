import type { Metadata } from 'next';
import { resolveIsLoggedIn } from '@/lib/marketing/resolve-is-logged-in';
import { MarketingFooter } from '../_home/marketing-footer';
import { HomePanelProvider } from '../_shared/home-panel-provider';
import { ContactDetails } from './_components/contact-details';
import { ContactForm } from './_components/contact-form';
import { HERO_COPY } from './_components/copy';
import { SkipFormCard } from './_components/skip-form-card';
// `MarketingFooter` still styles itself from the v3 sheet (`.mk-footer*`, `.mk-wrap`).
import '../_home/marketing-home.css';
import '../_shared/marketing-v4.css';
import './_components/contact.css';

// TODO(MJ): confirm the title and description.
export const metadata: Metadata = {
  title: 'Contact — Balo',
  description: 'Talk to the Balo team about a project, a partnership or joining as an expert.',
  alternates: { canonical: '/contact' },
};

/**
 * BAL-717 — /contact. Public and indexable; reads the session only to tell the shared project
 * panel whether to open the signed-in or signed-out flow. A hero split (intro and contact
 * details beside the form) and a "skip the form" card. DOM order puts the details first, so they
 * also lead when the two columns stack on a phone. `<header>` comes from the marketing layout and
 * `<footer>` from `MarketingFooter`, so this `<main>` is the only landmark this file owns.
 */
export default async function ContactPage(): Promise<React.JSX.Element> {
  const isLoggedIn = await resolveIsLoggedIn();

  return (
    <main className="mk4-page">
      <HomePanelProvider isLoggedIn={isLoggedIn}>
        <section className="mk4-ct-hero">
          <div className="mk4-wrap mk4-ct-hero-inner">
            <div className="mk4-ct-aside">
              <div className="mk4-ct-intro">
                <span className="mk4-ct-chip">{HERO_COPY.chip}</span>
                <h1 className="mk4-h1">{HERO_COPY.headline}</h1>
                <p className="mk4-lede">{HERO_COPY.sub}</p>
              </div>
              <ContactDetails />
            </div>
            <ContactForm />
          </div>
        </section>
        <SkipFormCard />
      </HomePanelProvider>
      <MarketingFooter />
    </main>
  );
}
