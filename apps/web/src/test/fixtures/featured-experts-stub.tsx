import type { ExpertCardData } from '@/components/expert/expert-card.types';
import { ExpertsSection } from '@/app/(marketing)/_home-v4/experts-section';
import { FacesRow } from '@/app/(marketing)/_home-v4/faces-row';

/**
 * Synchronous stand-ins for `_home-v4/featured-experts.tsx`'s async server components, which a
 * jsdom render cannot resolve. A suite mounts them with
 * `vi.mock('./featured-experts', () => import('@/test/fixtures/featured-experts-stub'))` and sets
 * `stubPicks.experts` to choose what the "streamed" section shows. They render the REAL
 * presentational `ExpertsSection` / `FacesRow`, so everything but the data read is exercised.
 */
export const stubPicks: { experts: ExpertCardData[] } = { experts: [] };

export function FeaturedExperts(): React.JSX.Element {
  return <ExpertsSection experts={stubPicks.experts} />;
}

export function FeaturedFaces(): React.JSX.Element | null {
  return <FacesRow experts={stubPicks.experts} />;
}
