'use client';

import { useCallback, useState } from 'react';
import Image from 'next/image';
import Link from 'next/link';
import type { ExpertCardData } from '@/components/expert/expert-card.types';
import { useMarketingHomeTracking } from '@/components/marketing/use-marketing-home-tracking';
import { getAvatarUrl } from '@/lib/storage/avatar-url';

const MAX_CHIPS = 2;

function ExpertPhoto({ expert }: Readonly<{ expert: ExpertCardData }>): React.JSX.Element {
  const [photoFailed, setPhotoFailed] = useState(false);
  const handleError = useCallback(() => setPhotoFailed(true), []);
  const photoUrl = getAvatarUrl(expert.avatarUrl, 'profile');

  if (photoUrl === null || photoFailed) {
    return (
      <div className="mk4-expert-photo mk4-expert-photo--initials" aria-hidden="true">
        {expert.initials}
      </div>
    );
  }

  return (
    <div className="mk4-expert-photo">
      <Image
        src={photoUrl}
        alt=""
        fill
        unoptimized
        className="mk4-expert-img"
        onError={handleError}
      />
    </div>
  );
}

function ExpertCardBody({ expert }: Readonly<{ expert: ExpertCardData }>): React.JSX.Element {
  const chips = expert.expertise.slice(0, MAX_CHIPS).map((item) => item.product);

  return (
    <>
      <ExpertPhoto expert={expert} />
      <div className="mk4-expert-info">
        <div>
          <div className="mk4-expert-name">{expert.name}</div>
          {expert.headline === null ? null : (
            <div className="mk4-expert-headline">{expert.headline}</div>
          )}
        </div>
        {chips.length === 0 ? null : (
          <div className="mk4-pill-row">
            {chips.map((chip) => (
              <span key={chip} className="mk4-pill">
                {chip}
              </span>
            ))}
          </div>
        )}
      </div>
    </>
  );
}

interface SpotlightCardProps {
  readonly expert: ExpertCardData;
  /** 0-based position within the grid (analytics ordering). */
  readonly position: number;
}

function SpotlightCard({ expert, position }: Readonly<SpotlightCardProps>): React.JSX.Element {
  const tracking = useMarketingHomeTracking('v4');

  const handleClick = useCallback(() => {
    tracking.spotlightExpertClicked(expert.id, 'profile', position);
  }, [tracking, expert.id, position]);

  // No username means no profile to open: a plain card, and nothing to track.
  if (expert.username === null) {
    return (
      <div className="mk4-expert-card">
        <ExpertCardBody expert={expert} />
      </div>
    );
  }

  return (
    <Link href={`/experts/${expert.username}`} className="mk4-expert-card" onClick={handleClick}>
      <ExpertCardBody expert={expert} />
    </Link>
  );
}

interface ExpertSpotlightCardsProps {
  readonly experts: readonly ExpertCardData[];
}

/**
 * BAL-715 — the v4 spotlight grid: whole-card links to the expert's profile. Deliberately lighter
 * than the v3 `ExpertCard`: photo, name, headline and up to two product chips, with no rate and no
 * Book or Message action. Client island only for the click tracking and the photo fallback.
 */
export function ExpertSpotlightCards({
  experts,
}: Readonly<ExpertSpotlightCardsProps>): React.JSX.Element {
  return (
    <div className="mk4-expert-grid">
      {experts.map((expert, index) => (
        <SpotlightCard key={expert.id} expert={expert} position={index} />
      ))}
    </div>
  );
}
