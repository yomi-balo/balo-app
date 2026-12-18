import { Suspense } from 'react';
import type { HomeBucket } from '@balo/shared/marketing';
import { CtaLink } from '../_home/cta-link';
import { FeaturedFaces } from './featured-experts';
import { StartProjectButton } from './start-project-button';

/**
 * BAL-715 — the closing "Tell us what you need." band. The faces row streams in behind its own
 * `<Suspense>` (no fallback: the band reads fine without it) from the same per-request featured
 * picks as the experts section.
 */
export function FinalCtaSection({ bucket }: Readonly<{ bucket?: HomeBucket }>): React.JSX.Element {
  return (
    <section id="final" className="mk4-section mk4-section--final">
      <div className="mk4-wrap">
        <div className="mk4-final-card">
          <Suspense fallback={null}>
            <FeaturedFaces bucket={bucket} />
          </Suspense>
          <h2 className="mk4-final-title">Tell us what you need.</h2>
          <p className="mk4-final-sub">Proposals from vetted experts in about two days.</p>
          <div className="mk4-final-actions">
            <StartProjectButton placement="final" className="mk4-btn mk4-btn-white" />
            <CtaLink
              homeVersion="v4"
              placement="final"
              label="Talk to our team"
              href="/contact"
              className="mk4-btn mk4-btn-outline-light"
            >
              Talk to our team
            </CtaLink>
          </div>
        </div>
      </div>
    </section>
  );
}
