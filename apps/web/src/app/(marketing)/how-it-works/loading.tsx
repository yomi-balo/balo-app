import { MarketingPageSkeleton } from '../_shared/marketing-page-skeleton';

/** BAL-716 — keeps the group-level (home-shaped) skeleton off this page's navigation. */
export default function HowItWorksLoading(): React.JSX.Element {
  return <MarketingPageSkeleton />;
}
