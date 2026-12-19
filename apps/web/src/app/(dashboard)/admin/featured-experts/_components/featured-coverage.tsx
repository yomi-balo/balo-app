import { cn } from '@/lib/utils';
import { FEATURED_EXPERT_LIMIT } from '@balo/shared/marketing';
import type { FeaturedSummary } from '../_lib/featured-summary';

interface FeaturedCoverageProps {
  buckets: FeaturedSummary['buckets'];
  noCountry: number;
}

/** Public featured experts per home country bucket, so staff can see who a visitor sees first. */
export function FeaturedCoverage({
  buckets,
  noCountry,
}: Readonly<FeaturedCoverageProps>): React.JSX.Element {
  return (
    <div className="border-border mt-5 border-t pt-4">
      <p className="text-muted-foreground mb-2 text-xs">
        Shown first to visitors from their own country. Anyone else sees a random{' '}
        {FEATURED_EXPERT_LIMIT}.
      </p>
      <ul aria-label="Featured experts by country" className="flex flex-wrap items-center gap-1.5">
        {buckets.map(({ code, count }) => (
          <li
            key={code}
            className={cn(
              'bg-card inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs',
              count > 0 ? 'text-foreground border-border' : 'text-muted-foreground border-border/60'
            )}
          >
            {code} <b className="font-semibold tabular-nums">{count}</b>
          </li>
        ))}
        {noCountry > 0 && (
          <li className="text-muted-foreground ml-1 text-xs">· {noCountry} with no country set</li>
        )}
      </ul>
    </div>
  );
}
