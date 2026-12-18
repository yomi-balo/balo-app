'use client';

import { useCallback } from 'react';
import { useRouter } from 'next/navigation';
import { ExpertCard, type ExpertCardData } from '@/components/expert';
import { useMarketingHomeTracking } from '@/components/marketing/use-marketing-home-tracking';
import type { MarketingHomeVersion } from '@/lib/analytics';

interface SpotlightCardProps {
  readonly expert: ExpertCardData;
  /** 0-based position within the spotlight grid (analytics ordering). */
  readonly position: number;
  readonly homeVersion: MarketingHomeVersion;
}

/**
 * One spotlight card: the canonical `<ExpertCard variant="grid">` (UNMODIFIED — plan §8.3, no
 * third variant), wrapped in `.mk-xc-frame` for the marketing page's elevation/hover-lift, and
 * in `.mk-reveal` for the scroll-in stagger (its ancestor `<RevealGroup>` lives in
 * `experts-section.tsx`). Mirrors `search-result-card.tsx`'s CTA wiring exactly — same deep
 * links, same null-username guard — except `onViewProfile`/`onBook`/`onMessageClick`
 * fire `spotlight_expert_clicked` (action `'profile'`/`'book'`/`'message'`) instead of
 * `search_result_clicked`. A not-bookable expert's primary CTA is Message, a link to the profile
 * composer (`?message=1`) that exists only when the expert has a username.
 */
function SpotlightCard({
  expert,
  position,
  homeVersion,
}: Readonly<SpotlightCardProps>): React.JSX.Element {
  const router = useRouter();
  const tracking = useMarketingHomeTracking(homeVersion);

  const handleViewProfile = useCallback(() => {
    tracking.spotlightExpertClicked(expert.id, 'profile', position);
    if (expert.username) {
      router.push(`/experts/${expert.username}`);
    }
  }, [tracking, expert.id, expert.username, position, router]);

  const handleBook = useCallback(() => {
    tracking.spotlightExpertClicked(expert.id, 'book', position);
    if (expert.username) {
      router.push(`/experts/${expert.username}?book=1&src=home_spotlight`);
    }
  }, [tracking, expert.id, expert.username, position, router]);

  const handleMessage = useCallback(() => {
    tracking.spotlightExpertClicked(expert.id, 'message', position);
  }, [tracking, expert.id, position]);

  const messageHref =
    expert.username && !expert.bookable ? `/experts/${expert.username}?message=1` : undefined;

  const card = (
    <ExpertCard
      expert={expert}
      variant="grid"
      onViewProfile={expert.username ? handleViewProfile : undefined}
      onBook={expert.username ? handleBook : undefined}
      messageHref={messageHref}
      onMessageClick={messageHref ? handleMessage : undefined}
    />
  );

  // v4 has no scroll-in stagger and no hover-lift: one flat frame (`.mk4-expert-frame`).
  if (homeVersion === 'v4') return <div className="mk4-expert-frame">{card}</div>;

  return (
    <div className="mk-reveal" style={{ '--i': position + 3 } as React.CSSProperties}>
      <div className="mk-xc-frame">{card}</div>
    </div>
  );
}

interface SpotlightGridProps {
  readonly experts: readonly ExpertCardData[];
  /** `.mk-experts` / `.mk-experts--2` / `.mk-experts--1`, computed by `experts-section.tsx`
   * from `experts.length` (the 2/3-card layout decision belongs to the server parent, which
   * also decides the 0-card invitation state and never mounts this component in that case). */
  readonly className: string;
  /** Which home tree mounts the grid: stamps `home_version` on the click events and picks the
   * frame markup. Defaults to `'v3'`, the original caller. */
  readonly homeVersion?: MarketingHomeVersion;
}

/**
 * BAL-493 §3 / §8.3 — the spotlight grid. Client island: `ExpertCard` is itself `'use client'`
 * and takes `onBook`/`onViewProfile`, and this owns `spotlight_expert_clicked` + the
 * `router.push` navigation — reasons this can't be a server component. Receives `experts` as
 * plain `ExpertCardData[]` (never a `@balo/db` row — the client-bundle `tls` footgun).
 */
export function SpotlightGrid({
  experts,
  className,
  homeVersion = 'v3',
}: Readonly<SpotlightGridProps>): React.JSX.Element {
  return (
    <div className={className}>
      {experts.map((expert, index) => (
        <SpotlightCard key={expert.id} expert={expert} position={index} homeVersion={homeVersion} />
      ))}
    </div>
  );
}
