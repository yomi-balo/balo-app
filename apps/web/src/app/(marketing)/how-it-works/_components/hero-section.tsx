import { HERO_COPY } from './copy';
import { HeroTicks } from '../../_shared/hero-ticks';
import { MarketingPageLink } from '../../_shared/marketing-page-link';
import { StartProjectButton } from '../../_shared/start-project-button';

/** BAL-716 — the centred hero: h1, lede, the two CTAs and the tick row. */
export function HeroSection(): React.JSX.Element {
  return (
    <section className="mk4-hiw-hero">
      <div className="mk4-wrap mk4-hiw-hero-inner">
        <span className="mk4-hiw-eyebrow">{HERO_COPY.chip}</span>
        <h1 className="mk4-h1">
          {HERO_COPY.headlineLead}
          <span className="mk4-h1-accent">{HERO_COPY.headlineAccent}</span>
        </h1>
        <p className="mk4-lede mk4-hiw-lede">{HERO_COPY.sub}</p>
        <div className="mk4-hiw-hero-actions">
          <StartProjectButton
            cta={{ surface: 'page', page: 'how-it-works', placement: 'hero' }}
            className="mk4-btn mk4-btn-primary"
          />
          <MarketingPageLink
            page="how-it-works"
            placement="hero"
            label="Find an expert"
            href="/experts"
            className="mk4-btn mk4-hiw-btn-outline"
          >
            Find an expert
          </MarketingPageLink>
        </div>
        <HeroTicks items={HERO_COPY.ticks} />
      </div>
    </section>
  );
}
