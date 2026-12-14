'use client';

import { useCallback } from 'react';
import Link from 'next/link';
import { Video } from 'lucide-react';
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar';
import { Button } from '@/components/ui/button';
import {
  EXPERT_PROFILE_ROW,
  ExpertProfileAvatarLink,
  ExpertProfileLink,
} from '@/components/balo/expert-profile-link';
import { InlineRating } from '@/components/balo/rating-display';
import { track, RECAP_EVENTS } from '@/lib/analytics';
import { getAvatarUrl } from '@/lib/storage/avatar-url';
import { cn } from '@/lib/utils';
import type { CaseEarningsView, CasePartyView } from '@/lib/cases/case-view-types';
import { CALL_NOW_COPY } from '@/lib/call-now/call-now-copy';
import type { CaseCallNowView } from '@/lib/call-now/call-now-types';
import type { BookingFlowExpert } from '@/components/booking';
import type { ProductTaxonomy } from '@/lib/search/taxonomy';
import { CaseEarningsBlock } from './case-earnings-block';
import { CaseSlotQuickPick, type FollowUpRequest } from './case-slot-quick-pick';
import { CallNowEntry } from './call-now-entry';
import { HeightReveal } from './height-reveal';

/**
 * BAL-421 — the rail's counterparty card. ONE component for both lenses, because the two
 * differ only in which optional blocks appear; the SERVER already decided who the
 * counterparty is and what they are called.
 *
 * ⚠⚠ NO EMAIL ADDRESS ANYWHERE (ADR-1044). Not in the card, not in a `mailto:`, not in a
 * `title`, and not via a gravatar-style hash of one. The avatar is `users.avatar_url` or
 * initials — and NOTHING in `CasePartyView` can carry an address, by construction.
 *
 * ⚠ THE RATING LINE IS REAL DATA, AND IT IS CLIENT-LENS ONLY (BAL-422). It landed exactly as
 * the earlier docblock promised — ONE more null-gated line in this same stack, no structural
 * change, nothing faked. `party.ratingAverage` is `null` for an unrated expert AND on the
 * expert lens (where the counterparty is the client company), and the line simply does not
 * render. NEVER coalesce it to `0`: the scale starts at 1, so 0.0 would be a fabricated
 * rating, and nothing evaluative may appear on the expert lens at all.
 *
 * ⚠ THE EARNINGS BLOCK IS PASSED, NEVER DERIVED. A client-lens `CaseSurfaceView` has no
 * `earnings` field at all, so the caller cannot supply one — the fee-concealment invariant is
 * enforced by the type, not by a conditional here.
 */
interface CasePartyCardProps {
  party: CasePartyView;
  lens: 'client' | 'expert';
  /** Expert lens only — a client-lens view structurally cannot carry one. */
  earnings?: CaseEarningsView;
  /** Copy differs on a CLOSED case: booking then starts a NEW case, and says so. */
  isOpen: boolean;
  counterpartyFirstName: string;
  /** BAL-400 (D4a) — client lens + open case only; used by `CaseSlotQuickPick`. */
  engagementId: string;
  expertProfileId: string;
  caseTitle: string;
  /** Consultation ROWS on the case; zero ⇒ the CTA reads "Book a call" rather than "again". */
  consultationCount: number;
  openedAtIso: string;
  /**
   * The expert can be booked right now. On the client lens the Book CTA and the slot quick-pick
   * render only when true; an expert nobody can book gets a line pointing at the conversation.
   */
  expertBookable: boolean;
  /**
   * UX-2 (BAL-400 round 2) — the viewer's SESSION-derived email domain, passed through
   * unchanged to `CaseSlotQuickPick` → the guest composer. NOT case-view PII (`CasePartyView`
   * carries no email, by design) — it originates in the page's `getCurrentUser()` read.
   */
  viewerEmailDomain: string | null;
  /** Forwarded to `CaseSlotQuickPick` for a new case started from the booking dialog. */
  productsTaxonomy?: ProductTaxonomy;
  /**
   * Set whenever the case is OPEN (client lens): the CTA asks the case's own quick-pick dialog
   * (`scope="existing_work"`) to open on its calendar instead of linking out to the profile.
   */
  onBookFollowUp?: () => void;
  /** Raised by `onBookFollowUp`'s owner; forwarded to `CaseSlotQuickPick`. */
  followUpRequest?: FollowUpRequest;
  /**
   * BAL-651 — the loader's Call now read, or `null`/absent when the entry must not render (the
   * api said no, the hop failed, or the session is impersonated). Rendered from this alone.
   */
  callNow?: CaseCallNowView | null;
  /** Opens the Call now confirm. */
  onCallNow?: (attemptId: string) => void;
}

export function CasePartyCard({
  party,
  lens,
  earnings,
  isOpen,
  counterpartyFirstName,
  engagementId,
  expertProfileId,
  caseTitle,
  consultationCount,
  openedAtIso,
  expertBookable,
  viewerEmailDomain,
  productsTaxonomy,
  onBookFollowUp,
  followUpRequest,
  callNow = null,
  onCallNow,
}: Readonly<CasePartyCardProps>): React.JSX.Element {
  const onBookAnother = useCallback(() => {
    track(RECAP_EVENTS.CASE_ACTION_CLICKED, { action: 'book_another', lens });
  }, [lens]);

  const handleBookFollowUp = useCallback(() => {
    onBookAnother();
    onBookFollowUp?.();
  }, [onBookAnother, onBookFollowUp]);

  const avatarSrc = getAvatarUrl(party.avatarUrl, 'thumbnail');
  const clientCannotBook = lens === 'client' && !expertBookable;
  const bookLabel =
    consultationCount === 0 ? 'Book a call' : `Book with ${counterpartyFirstName} again`;

  // BAL-400 — the quick-pick's `BookingFlowExpert`, built from the party view's already-loaded
  // fields. `verified` has no equivalent on `CasePartyView`, so it defaults rather than
  // triggering a second read. `availableForWork` is `true` DELIBERATELY even though
  // `CasePartyView` now carries it: the strip reads `existing_work` availability, where a pause
  // does not apply, so wiring the real value here would wrongly suppress follow-ups on a paused
  // expert's open case.
  const quickPickExpert: BookingFlowExpert = {
    expertProfileId,
    name: party.name,
    firstName: counterpartyFirstName,
    initials: party.initials,
    avatarUrl: avatarSrc,
    partyLabel: party.orgLabel ?? party.name,
    verified: false,
    availableForWork: true,
  };

  return (
    <section className="bg-card border-border rounded-xl border px-5 py-4">
      <div className={cn('flex items-start gap-3', EXPERT_PROFILE_ROW)}>
        <ExpertProfileAvatarLink href={party.profileHref} surface="case_party_card">
          <Avatar size="lg" className="flex-none">
            {avatarSrc !== null && <AvatarImage src={avatarSrc} alt="" />}
            <AvatarFallback className="bg-primary/10 text-primary text-xs font-semibold">
              {party.initials}
            </AvatarFallback>
          </Avatar>
        </ExpertProfileAvatarLink>
        <div className="min-w-0">
          <p className="text-foreground text-sm font-semibold">
            <ExpertProfileLink href={party.profileHref} surface="case_party_card">
              {party.name}
            </ExpertProfileLink>
          </p>
          {party.headline !== null && (
            <p className="text-muted-foreground mt-0.5 text-xs leading-snug">{party.headline}</p>
          )}
          {party.orgLabel !== null && (
            <p className="text-muted-foreground mt-0.5 text-xs">{party.orgLabel}</p>
          )}
          {party.ratingAverage !== null && (
            <p className="text-muted-foreground mt-0.5 inline-flex items-center gap-1 text-xs">
              <InlineRating average={party.ratingAverage} count={party.ratingCount} />
            </p>
          )}
          <HeightReveal show={callNow?.onlineBadge === true}>
            <p className="text-success mt-1 inline-flex items-center gap-1.5 text-xs">
              <span aria-hidden="true" className="bg-success size-[7px] rounded-full" />
              {CALL_NOW_COPY.online}
            </p>
          </HeightReveal>
        </div>
      </div>

      {/*
        ⚠ ONLY A LIVE DESTINATION RENDERS, NEVER A DISABLED CTA. `profileHref` is
        `/experts/{username}` only when that public profile resolves, so a null means NO link
        rather than one that 404s. The in-page path (`onBookFollowUp`)
        never uses the href, so it renders regardless. The expert lens never has either: only a
        client can book.
      */}
      {!clientCannotBook && (onBookFollowUp !== undefined || party.profileHref !== null) && (
        <div className="mt-4">
          {onBookFollowUp === undefined ? (
            party.profileHref !== null && (
              <Button asChild className="min-h-11 w-full gap-2">
                <Link href={`${party.profileHref}?book=1&src=book_again`} onClick={onBookAnother}>
                  <Video className="h-4 w-4" aria-hidden="true" />
                  {bookLabel}
                </Link>
              </Button>
            )
          ) : (
            <Button type="button" className="min-h-11 w-full gap-2" onClick={handleBookFollowUp}>
              <Video className="h-4 w-4" aria-hidden="true" />
              {bookLabel}
            </Button>
          )}
          {!isOpen && (
            <p className="text-muted-foreground mt-2 text-center text-xs leading-relaxed">
              Starts a new case — this one stays as it is.
            </p>
          )}
        </div>
      )}

      {clientCannotBook && isOpen && (
        <p className="text-muted-foreground mt-4 text-sm leading-relaxed">
          Arrange a time with {counterpartyFirstName} in the conversation.
        </p>
      )}

      {/* BAL-400 (D4a entry point 3) — the next-available-slot quick-pick strip. Client lens,
          open case, publicly listed expert only; silently renders nothing without ready
          availability. */}
      {lens === 'client' && isOpen && expertBookable && party.profileHref !== null && (
        <CaseSlotQuickPick
          engagementId={engagementId}
          caseTitle={caseTitle}
          consultationCount={consultationCount}
          openedAtIso={openedAtIso}
          expertProfileId={expertProfileId}
          expert={quickPickExpert}
          viewerEmailDomain={viewerEmailDomain}
          newCaseAllowed={party.availableForWork}
          productsTaxonomy={productsTaxonomy}
          openRequest={followUpRequest}
        />
      )}

      {/* The entry streams in after the page renders, so it opens and closes its own room. The
          padding keeps the full-width button's focus ring inside the clipping box. */}
      <HeightReveal
        show={callNow !== null && onCallNow !== undefined}
        className="-mx-1 -mb-1 px-1 pb-1"
      >
        {callNow !== null && onCallNow !== undefined && (
          <CallNowEntry callNow={callNow} lens={lens} onCallNow={onCallNow} />
        )}
      </HeightReveal>

      {earnings !== undefined && <CaseEarningsBlock earnings={earnings} />}
    </section>
  );
}
