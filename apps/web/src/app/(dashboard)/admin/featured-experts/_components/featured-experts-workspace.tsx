'use client';

import { useCallback, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import * as Sentry from '@sentry/nextjs';
import { toast } from 'sonner';
import { Lock, Sparkles, UserPlus } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Switch } from '@/components/ui/switch';
import { InfoNote, SectionCard, SectionEmpty } from '@/components/balo/section/section-states';
import { FEATURED_EXPERT_LIMIT } from '@balo/shared/marketing';
import { setExpertFeaturedOnHomeAction } from '../_actions/set-expert-featured-on-home';
import type { FeaturingCandidateDto } from '../_lib/featured-experts-types';

const UNEXPECTED_ERROR = 'Something went wrong. Check the list before trying again.';

interface FeaturedExpertsWorkspaceProps {
  candidates: readonly FeaturingCandidateDto[];
  canManage: boolean;
}

function summaryLine(featuredCount: number): string {
  if (featuredCount === 0) {
    return 'No experts are featured yet, so the home page invites visitors to browse every expert.';
  }
  const shown = Math.min(featuredCount, FEATURED_EXPERT_LIMIT);
  return `${featuredCount} featured. The home page shows ${shown} at a time, drawn at random, with experts from the visitor's country first.`;
}

/**
 * The staff page body: every approved, public expert with a switch for "on the home page". The
 * only write is the staff Server Action; this component renders its result.
 */
export function FeaturedExpertsWorkspace({
  candidates,
  canManage,
}: Readonly<FeaturedExpertsWorkspaceProps>): React.JSX.Element {
  const router = useRouter();
  const [busyId, setBusyId] = useState<string | null>(null);

  const featuredCount = candidates.filter((candidate) => candidate.featured).length;

  const change = useCallback(
    async (candidate: FeaturingCandidateDto, featured: boolean): Promise<void> => {
      setBusyId(candidate.expertProfileId);
      try {
        const result = await setExpertFeaturedOnHomeAction({
          expertProfileId: candidate.expertProfileId,
          featured,
        });
        if (result.success) {
          toast.success(result.message);
        } else {
          toast.error(result.error);
        }
        router.refresh();
      } finally {
        setBusyId(null);
      }
    },
    [router]
  );

  const handleChange = useCallback(
    (candidate: FeaturingCandidateDto, featured: boolean): void => {
      change(candidate, featured).catch((error: unknown) => {
        Sentry.captureException(error);
        toast.error(UNEXPECTED_ERROR);
        // The write may have committed before the throw, so show what is actually saved.
        router.refresh();
      });
    },
    [change, router]
  );

  return (
    <div className="mx-auto flex max-w-3xl flex-col gap-4">
      <header>
        <h1 className="text-foreground text-xl font-semibold tracking-tight">Home page experts</h1>
        <p className="text-muted-foreground mt-1 text-sm leading-relaxed">
          {summaryLine(featuredCount)}
        </p>
      </header>

      <InfoNote icon={Sparkles}>
        Featuring puts an expert&apos;s photo, headline and rate on the public home page. Only
        feature experts who have agreed to it. Experts who leave search or are suspended drop off
        the home page on their own.
      </InfoNote>

      <SectionCard title="Approved experts" description="Switch on the ones to feature.">
        {candidates.length === 0 ? (
          <SectionEmpty
            icon={UserPlus}
            title="Approve an expert to feature them"
            body="Experts appear here once they are approved and visible in search."
          >
            <Link href="/admin/applications" className="text-primary text-sm font-medium">
              Review applications
            </Link>
          </SectionEmpty>
        ) : (
          <ul className="divide-border divide-y">
            {candidates.map((candidate) => {
              const labelId = `featured-${candidate.expertProfileId}`;
              return (
                <li key={candidate.expertProfileId} className="flex items-center gap-4 py-3.5">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span id={labelId} className="text-foreground text-sm font-medium">
                        {candidate.name}
                      </span>
                      {candidate.countryCode !== null && (
                        <Badge variant="outline">{candidate.countryCode}</Badge>
                      )}
                    </div>
                    {candidate.headline !== null && (
                      <p className="text-muted-foreground truncate text-[13px]">
                        {candidate.headline}
                      </p>
                    )}
                    <Link
                      href={`/experts/${candidate.username}`}
                      className="text-primary text-xs font-medium"
                      target="_blank"
                      rel="noreferrer"
                    >
                      View profile
                    </Link>
                  </div>
                  <Switch
                    aria-labelledby={labelId}
                    aria-busy={busyId === candidate.expertProfileId}
                    checked={candidate.featured}
                    onCheckedChange={(featured) => handleChange(candidate, featured)}
                    disabled={!canManage || busyId !== null}
                  />
                </li>
              );
            })}
          </ul>
        )}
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
