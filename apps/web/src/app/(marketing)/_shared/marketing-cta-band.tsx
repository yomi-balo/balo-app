import { Suspense } from 'react';
import type { HomeBucket } from '@balo/shared/marketing';
import { FeaturedFaces } from './featured-faces';

interface MarketingCtaBandProps {
  /** Anchor id; the home's band is `final`. Omit for a band that is not an in-page target. */
  readonly id?: string;
  /** The visitor's country bucket, so the faces come from the same picks as the page's experts. */
  readonly bucket?: HomeBucket;
  readonly title: string;
  readonly subtitle: string;
  /** The band's buttons, rendered inside `.mk4-final-actions`. */
  readonly actions: React.ReactNode;
}

/**
 * BAL-715 / BAL-716 — the closing navy band shared by the home and the three marketing pages. The
 * faces row streams in behind its own `<Suspense>` (no fallback: the band reads fine without it)
 * from the same per-request featured picks as any experts section. Server component; the caller
 * supplies the action buttons.
 */
export function MarketingCtaBand({
  id,
  bucket,
  title,
  subtitle,
  actions,
}: Readonly<MarketingCtaBandProps>): React.JSX.Element {
  return (
    <section id={id} className="mk4-section mk4-section--final">
      <div className="mk4-wrap">
        <div className="mk4-final-card">
          <Suspense fallback={null}>
            <FeaturedFaces bucket={bucket} />
          </Suspense>
          <h2 className="mk4-final-title">{title}</h2>
          <p className="mk4-final-sub">{subtitle}</p>
          <div className="mk4-final-actions">{actions}</div>
        </div>
      </div>
    </section>
  );
}
