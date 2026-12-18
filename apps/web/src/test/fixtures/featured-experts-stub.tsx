import type { ExpertCardData } from '@/components/expert/expert-card.types';
import { ExpertsSection } from '@/app/(marketing)/_home-v4/experts-section';
import { FacesRow } from '@/app/(marketing)/_shared/faces-row';

/**
 * Synchronous stand-ins for the two async server components that read the featured picks, which a
 * jsdom render cannot resolve: `FeaturedExperts` (`_home-v4/featured-experts.tsx`) and
 * `FeaturedFaces` (`_shared/featured-faces.tsx`). A suite mounts them with BOTH
 * `vi.mock('<rel>/_home-v4/featured-experts', () => import('@/test/fixtures/featured-experts-stub'))`
 * and `vi.mock('<rel>/_shared/featured-faces', () => import('@/test/fixtures/featured-experts-stub'))`
 * (a stale path silently renders the real DB-backed component) and sets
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
