import { FileText } from 'lucide-react';
import { MarketingPageLink } from '../../_shared/marketing-page-link';
import { APPLY_HREF, HERO_COPY, HERO_MOCK, JOIN_ANCHOR } from './copy';

/**
 * BAL-716 — the navy /for-experts hero. The request card and the "payment terms · set by you"
 * card beside the copy are decorative mocks, so the wrapper is `aria-hidden`. Server component.
 */
export function HeroSection(): React.JSX.Element {
  return (
    <section className="mk4-navy mk4-fe-hero">
      <div className="mk4-wrap mk4-fe-hero-grid">
        <div className="mk4-fe-hero-copy">
          <span className="mk4-fe-eyebrow">{HERO_COPY.eyebrow}</span>
          <h1 className="mk4-h1">
            {HERO_COPY.headlineLead}
            <span className="mk4-fe-accent">{HERO_COPY.headlineAccent}</span>
          </h1>
          <p className="mk4-lede mk4-fe-lede">{HERO_COPY.sub}</p>
          <div className="mk4-fe-hero-actions">
            <MarketingPageLink
              page="for-experts"
              placement="hero"
              label={HERO_COPY.applyLabel}
              href={APPLY_HREF}
              className="mk4-btn mk4-btn-white"
            >
              {HERO_COPY.applyLabel}
            </MarketingPageLink>
            <MarketingPageLink
              page="for-experts"
              placement="hero"
              label={HERO_COPY.howLabel}
              href={JOIN_ANCHOR}
              className="mk4-btn mk4-btn-outline-light"
            >
              {HERO_COPY.howLabel}
            </MarketingPageLink>
          </div>
        </div>

        <div className="mk4-fe-mocks" aria-hidden="true">
          <div className="mk4-fe-request">
            <div className="mk4-fe-request-head">
              <span className="mk4-pill">{HERO_MOCK.requestTag}</span>
              <span className="mk4-fe-request-age">{HERO_MOCK.requestAge}</span>
            </div>
            <div className="mk4-fe-request-title">{HERO_MOCK.requestTitle}</div>
            <div className="mk4-pill-row">
              {HERO_MOCK.requestChips.map((chip) => (
                <span key={chip} className="mk4-pill">
                  {chip}
                </span>
              ))}
            </div>
            <div className="mk4-fe-attach">
              <FileText size={16} />
              {HERO_MOCK.attachment}
            </div>
            <div className="mk4-fe-request-actions">
              <span className="mk4-fe-mock-btn">{HERO_MOCK.secondaryAction}</span>
              <span className="mk4-fe-mock-btn mk4-fe-mock-btn--primary">
                {HERO_MOCK.primaryAction}
              </span>
            </div>
          </div>
          <div className="mk4-fe-terms">
            <div>
              <div className="mk4-fe-terms-caption">{HERO_MOCK.termsCaption}</div>
              <div className="mk4-fe-terms-value">{HERO_MOCK.termsValue}</div>
            </div>
            <span className="mk4-fe-terms-note">{HERO_MOCK.termsNote}</span>
          </div>
        </div>
      </div>
    </section>
  );
}
