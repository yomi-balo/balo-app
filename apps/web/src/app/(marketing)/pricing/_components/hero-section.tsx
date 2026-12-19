import { HeroTicks } from '../../_shared/hero-ticks';
import { HERO_COPY } from './copy';

/**
 * BAL-716 — /pricing hero: the only `h1`, a lede and the three ticks. No CTA (the reference draws
 * none). Server component.
 */
export function HeroSection(): React.JSX.Element {
  return (
    <section className="mk4-pr-hero">
      <div className="mk4-wrap mk4-pr-hero-inner">
        <span className="mk4-pr-chip">{HERO_COPY.chip}</span>
        <h1 className="mk4-h1">
          {HERO_COPY.headlineLead}
          <br />
          <span className="mk4-h1-accent">{HERO_COPY.headlineAccent}</span>
        </h1>
        <p className="mk4-lede mk4-pr-lede">{HERO_COPY.sub}</p>
        <HeroTicks items={HERO_COPY.ticks} />
      </div>
    </section>
  );
}
