'use client';

import { useCallback } from 'react';
import { ExpertCard, type ExpertCardData, type ExpertCardProfileTarget } from '@/components/expert';
import type { SearchResultSection } from '@balo/analytics/events';
import { track, SEARCH_EVENTS } from '@/lib/analytics';

interface SearchResultCardProps {
  expert: ExpertCardData;
  variant: 'grid' | 'list';
  /** 1-based position within the current page (for analytics). */
  position: number;
  /** The results section this card sits in (for analytics). */
  section: SearchResultSection;
  sort: string;
  page: number;
  /** `onStart` runs only if the booking accepts the click; this card tracks it there. */
  onBook: (username: string, onStart: () => void) => void;
  /** This card's booking is loading. */
  bookPending: boolean;
}

/**
 * Client wrapper around `ExpertCard` that emits `search_result_clicked` (action `'profile'`,
 * `'book'`, `'quote'` or `'message'`), each with the card's results `section`.
 *
 * The profile is a real link: the card passes `profileHref` (`/experts/{username}`) and the
 * whole-card link and "+N more products" link navigate natively. This wrapper only tracks them,
 * with the `target` that was followed.
 *
 * Request a quote is a link too, to the profile with `?project=1&src=search`, which opens the
 * project request panel on arrival (signing in first when needed); `src` tells the panel funnel
 * the request started on search.
 *
 * Book a call opens the booking flow in place: `onBook` (owned by `ResultsGrid`, which mounts the
 * one dialog) loads it for this expert's username. Same null-username guard as the profile links —
 * a null `username` means no links and no CTA at all, never a link to `/experts/null`.
 *
 * An expert who isn't bookable gets Message in place of Book a call: a link to the profile with
 * `?message=1`, which opens the message composer on arrival.
 */
export function SearchResultCard({
  expert,
  variant,
  position,
  section,
  sort,
  page,
  onBook,
  bookPending,
}: Readonly<SearchResultCardProps>): React.JSX.Element {
  const handleProfileLinkClick = useCallback(
    (target: ExpertCardProfileTarget) => {
      track(SEARCH_EVENTS.RESULT_CLICKED, {
        expert_id: expert.id,
        action: 'profile',
        target,
        position,
        section,
        sort,
        page,
      });
    },
    [expert.id, position, section, sort, page]
  );

  const handleBook = useCallback(() => {
    if (!expert.username) return;
    onBook(expert.username, () =>
      track(SEARCH_EVENTS.RESULT_CLICKED, {
        expert_id: expert.id,
        action: 'book',
        position,
        section,
        sort,
        page,
      })
    );
  }, [expert.id, expert.username, position, section, sort, page, onBook]);

  const handleQuote = useCallback(() => {
    track(SEARCH_EVENTS.RESULT_CLICKED, {
      expert_id: expert.id,
      action: 'quote',
      position,
      section,
      sort,
      page,
    });
  }, [expert.id, position, section, sort, page]);

  const handleMessage = useCallback(() => {
    track(SEARCH_EVENTS.RESULT_CLICKED, {
      expert_id: expert.id,
      action: 'message',
      position,
      section,
      sort,
      page,
    });
  }, [expert.id, position, section, sort, page]);

  const profileHref = expert.username ? `/experts/${expert.username}` : undefined;

  return (
    <ExpertCard
      expert={expert}
      variant={variant}
      profileHref={profileHref}
      onProfileLinkClick={profileHref ? handleProfileLinkClick : undefined}
      quoteHref={profileHref ? `${profileHref}?project=1&src=search` : undefined}
      onQuoteClick={profileHref ? handleQuote : undefined}
      onBook={expert.username ? handleBook : undefined}
      bookPending={bookPending}
      messageHref={profileHref ? `${profileHref}?message=1` : undefined}
      onMessageClick={profileHref ? handleMessage : undefined}
    />
  );
}
