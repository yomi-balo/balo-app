'use client';

import { useCallback, useEffect, useOptimistic, useRef, useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import * as Sentry from '@sentry/nextjs';
import { toast } from 'sonner';
import { AlertTriangle, Lock } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { InfoNote, SectionCard } from '@/components/balo/section/section-states';
import { FEATURED_EXPERT_LIMIT, FEATURED_EXPERT_POOL_MAX } from '@balo/shared/marketing';
import { setExpertFeaturedOnHomeAction } from '../_actions/set-expert-featured-on-home';
import type { FeaturedExpertDto, FeaturingSource } from '../_lib/featured-experts-types';
import { fewerThanLimitCopy, summarizeFeatured } from '../_lib/featured-summary';
import { FeaturedCoverage } from './featured-coverage';
import { FeaturedExpertList } from './featured-expert-list';
import { FeaturedExpertSearch } from './featured-expert-search';

const UNEXPECTED_ERROR = 'Something went wrong. Check the list before trying again.';

type FeaturingOp = 'add' | 'remove';

type OptimisticAction =
  | { type: 'add'; expert: FeaturedExpertDto }
  | { type: 'remove'; expertProfileId: string };

type RunFeaturing = (op: FeaturingOp, expert: FeaturedExpertDto, source: FeaturingSource) => void;

function applyOptimisticAction(
  current: readonly FeaturedExpertDto[],
  action: OptimisticAction
): readonly FeaturedExpertDto[] {
  if (action.type === 'remove') {
    return current.filter((expert) => expert.expertProfileId !== action.expertProfileId);
  }
  if (current.some((expert) => expert.expertProfileId === action.expert.expertProfileId)) {
    return current;
  }
  return [action.expert, ...current];
}

interface FeaturedExpertsWorkspaceProps {
  featured: readonly FeaturedExpertDto[];
  canManage: boolean;
}

/**
 * The staff page body: the featured list, a search to add, and the country coverage. The only
 * writes are the staff Server Actions; this component applies each change optimistically, toasts
 * the outcome and refreshes to the saved state.
 */
export function FeaturedExpertsWorkspace({
  featured,
  canManage,
}: Readonly<FeaturedExpertsWorkspaceProps>): React.JSX.Element {
  const router = useRouter();
  const [, startTransition] = useTransition();
  const [optimisticFeatured, applyOptimistic] = useOptimistic(featured, applyOptimisticAction);
  const [pendingIds, setPendingIds] = useState<ReadonlySet<string>>(new Set());
  const runRef = useRef<RunFeaturing | null>(null);

  const summary = summarizeFeatured(optimisticFeatured);
  const featuredIds = new Set(optimisticFeatured.map((expert) => expert.expertProfileId));

  const setPending = useCallback((expertProfileId: string, pending: boolean): void => {
    setPendingIds((current) => {
      const next = new Set(current);
      if (pending) next.add(expertProfileId);
      else next.delete(expertProfileId);
      return next;
    });
  }, []);

  const run = useCallback<RunFeaturing>(
    (op, expert, source) => {
      // Outside the transition: React holds state set inside an async transition until it settles.
      setPending(expert.expertProfileId, true);
      startTransition(async () => {
        applyOptimistic(
          op === 'add'
            ? { type: 'add', expert }
            : { type: 'remove', expertProfileId: expert.expertProfileId }
        );
        try {
          const result = await setExpertFeaturedOnHomeAction({
            expertProfileId: expert.expertProfileId,
            featured: op === 'add',
            source,
          });
          if (!result.success) {
            toast.error(result.error);
          } else if (!result.changed) {
            toast.info(result.message);
          } else if (op === 'add') {
            toast.success(`Added ${expert.name}. They can now appear on the home page.`);
          } else {
            // Featuring needs the expert to be public now, so Undo would always be refused.
            toast.success(
              `Removed ${expert.name} from the home page.`,
              expert.isPublic
                ? {
                    action: {
                      label: 'Undo',
                      onClick: () => runRef.current?.('add', expert, 'undo'),
                    },
                  }
                : undefined
            );
          }
        } catch (error) {
          Sentry.captureException(error);
          toast.error(UNEXPECTED_ERROR);
        } finally {
          setPending(expert.expertProfileId, false);
        }
        // The write may have committed before a throw, so always show what is actually saved.
        router.refresh();
      });
    },
    [applyOptimistic, router, setPending]
  );

  useEffect(() => {
    runRef.current = run;
  }, [run]);

  const handleAdd = useCallback(
    (expert: FeaturedExpertDto): void => run('add', expert, 'search'),
    [run]
  );
  const handleSearchRemove = useCallback(
    (expert: FeaturedExpertDto): void => run('remove', expert, 'search'),
    [run]
  );
  const handleListRemove = useCallback(
    (expert: FeaturedExpertDto): void => run('remove', expert, 'list'),
    [run]
  );

  return (
    <div className="mx-auto flex max-w-3xl flex-col gap-4">
      <header>
        <h1 className="text-foreground text-xl font-semibold tracking-tight">Home page experts</h1>
        <p className="text-muted-foreground mt-1 text-sm leading-relaxed">
          The home page shows {FEATURED_EXPERT_LIMIT} of these at a time, drawn at random, with
          experts from the visitor&apos;s country first.
        </p>
      </header>

      <SectionCard
        title="Featured"
        description="Only add experts who have agreed to appear on the home page. Their photo, headline and rate are shown publicly."
        headerRight={
          <Badge variant={summary.full ? 'warning' : 'outline'} className="tabular-nums">
            {summary.total} of {FEATURED_EXPERT_POOL_MAX}
          </Badge>
        }
      >
        {canManage && (
          <FeaturedExpertSearch
            featuredIds={featuredIds}
            full={summary.full}
            pendingIds={pendingIds}
            onAdd={handleAdd}
            onRemove={handleSearchRemove}
          />
        )}

        {summary.total > 0 && summary.liveCount < FEATURED_EXPERT_LIMIT && (
          <div
            role="status"
            className="border-warning/30 bg-warning/10 text-warning-strong mb-4 flex items-start gap-2.5 rounded-xl border px-3.5 py-3 text-[13px]"
          >
            <AlertTriangle className="mt-0.5 size-4 flex-none" aria-hidden="true" />
            <span>{fewerThanLimitCopy(summary.liveCount)}</span>
          </div>
        )}

        <FeaturedExpertList
          featured={optimisticFeatured}
          canManage={canManage}
          pendingIds={pendingIds}
          onRemove={handleListRemove}
        />

        <FeaturedCoverage buckets={summary.buckets} noCountry={summary.noCountry} />
      </SectionCard>

      {!canManage && (
        <InfoNote icon={Lock}>
          You can see this list but not change it. Changing it needs the Choose which experts appear
          on the home page permission.
        </InfoNote>
      )}
    </div>
  );
}
