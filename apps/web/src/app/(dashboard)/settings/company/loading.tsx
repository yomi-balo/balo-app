import { BaloCard } from '@/components/balo/card/balo-card';

/**
 * BAL-712 — the company profile's loading skeleton: the card shell, a name row and a country row
 * with a save-button-shaped bar, in the same order the form renders them.
 */
export default function Loading(): React.JSX.Element {
  return (
    <div className="mx-auto max-w-3xl">
      <BaloCard className="p-6" data-testid="company-profile-skeleton">
        <div className="bg-muted mb-5 h-4 w-40 animate-pulse rounded" />
        <div className="space-y-5">
          <div className="space-y-2">
            <div className="bg-muted h-3 w-24 animate-pulse rounded" />
            <div className="bg-muted h-4 w-56 animate-pulse rounded" />
          </div>
          <div className="space-y-2">
            <div className="bg-muted h-3 w-20 animate-pulse rounded" />
            <div className="bg-muted h-9 w-full animate-pulse rounded-md" />
          </div>
          <div className="bg-muted ml-auto h-9 w-20 animate-pulse rounded-md" />
        </div>
      </BaloCard>
    </div>
  );
}
