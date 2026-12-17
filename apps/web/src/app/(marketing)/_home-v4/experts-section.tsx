import { ArrowRight } from 'lucide-react';
import type { ExpertCardData } from '@/components/expert/expert-card.types';
import { CtaLink } from '../_home/cta-link';
import { ExpertSpotlightCards } from './expert-spotlight-cards';

interface ExpertsSectionProps {
  /** 0..`FEATURED_EXPERT_LIMIT` — `loadHomeData()`'s `spotlight`. */
  readonly experts: readonly ExpertCardData[];
}

/**
 * BAL-715 — "Meet a few of the top 1%." With no spotlight experts (none configured, or the data
 * load degraded) the whole section, "Browse all experts" included, is omitted rather than shown
 * empty. One to three cards flow in the same grid.
 */
export function ExpertsSection({
  experts,
}: Readonly<ExpertsSectionProps>): React.JSX.Element | null {
  if (experts.length === 0) return null;

  return (
    <section id="experts" className="mk4-section">
      <div className="mk4-wrap mk4-stack">
        <div className="mk4-head">
          <h2 className="mk4-h2">Meet a few of the top 1%.</h2>
          <CtaLink
            homeVersion="v4"
            placement="experts"
            label="Browse all experts"
            href="/experts"
            className="mk4-link"
          >
            Browse all experts
            <ArrowRight size={16} aria-hidden="true" />
          </CtaLink>
        </div>
        <ExpertSpotlightCards experts={experts} />
      </div>
    </section>
  );
}
