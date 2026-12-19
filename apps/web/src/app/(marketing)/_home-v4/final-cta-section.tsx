import type { HomeBucket } from '@balo/shared/marketing';
import { CtaLink } from '../_home/cta-link';
import { MarketingCtaBand } from '../_shared/marketing-cta-band';
import { StartProjectButton } from '../_shared/start-project-button';

/**
 * BAL-715 — the closing "Tell us what you need." band: the shared `MarketingCtaBand` with the
 * home's two actions. The faces row streams in behind the band's own `<Suspense>`.
 */
export function FinalCtaSection({ bucket }: Readonly<{ bucket?: HomeBucket }>): React.JSX.Element {
  return (
    <MarketingCtaBand
      id="final"
      bucket={bucket}
      title="Tell us what you need."
      subtitle="Proposals from vetted experts in about two days."
      actions={
        <>
          <StartProjectButton
            cta={{ surface: 'home', placement: 'final' }}
            className="mk4-btn mk4-btn-white"
          />
          <CtaLink
            homeVersion="v4"
            placement="final"
            label="Talk to our team"
            href="/contact"
            className="mk4-btn mk4-btn-outline-light"
          >
            Talk to our team
          </CtaLink>
        </>
      }
    />
  );
}
