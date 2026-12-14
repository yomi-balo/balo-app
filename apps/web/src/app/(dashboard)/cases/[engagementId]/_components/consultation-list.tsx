'use client';

import { useCallback } from 'react';
import type { RefObject } from 'react';
import Link from 'next/link';
import {
  ArrowRight,
  CalendarClock,
  CircleSlash,
  Clock,
  FileText,
  Paperclip,
  Users,
  Video,
} from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { SectionHead } from '@/components/balo/section/section-states';
import { LocalDateTime } from '@/components/balo/date/local-date-time';
import { useViewerClock } from '@/hooks/use-viewer-clock';
import { useAbsoluteConsultationTime } from '@/hooks/use-consultation-time-label';
import { track, RECAP_EVENTS } from '@/lib/analytics';
import { cn } from '@/lib/utils';
import { CALL_NOW_COPY } from '@/lib/call-now/call-now-copy';
import { formatScheduledStartLabel } from '@/lib/meetings/format-scheduled-start';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { NOBODY_JOINED_LABEL, NOBODY_JOINED_NOTE } from '@/lib/meetings/nobody-joined-copy';
import { ROOM_SETTING_UP_ROW_LABEL } from '@/lib/meetings/room-setting-up-copy';
import {
  VENUE_UNAVAILABLE_LABEL,
  VENUE_UNAVAILABLE_NOTE,
} from '@/lib/meetings/venue-unavailable-copy';
import type {
  CaseConsultationRowView,
  CaseConsultationStateLabel,
} from '@/lib/cases/case-view-types';
import {
  ConsultationRowMenu,
  type ConsultationRowActionVerb,
  type ConsultationRowTriggerSlot,
} from './consultation-row-menu';

/**
 * BAL-421 — the consultation list.
 *
 * ⚠ THE EMPTY STATE IS AN INVITATION. A case opened by a message (BAL-705) has no call yet, so
 * the card says a call can be booked when the client is ready rather than "none yet". The
 * surface mounts the card with zero rows only where booking is actually possible, so the
 * invitation never points at a dead end. A cancelled consultation is MARKED, never deleted.
 *
 * ⚠ NEWEST LAST. The list reads as a story of the case, which is the opposite of the Files
 * card's newest-first. Both orderings are applied SERVER-SIDE; this component never sorts.
 *
 * ⚠ NO MONEY IN ANY ROW (owner decision, 2026-07-31): no per-consultation charge, and no
 * client-lens running total anywhere on this surface. Money lives on the recap, the receipt
 * and billing history. `durationMinutes` stays because it is about the WORK, not the bill.
 */
export function ConsultationList({
  consultations,
  lens,
  counterpartyLabel,
  onRowAction,
  registerTrigger,
  headingRef,
  onBookCall,
}: Readonly<{
  consultations: readonly CaseConsultationRowView[];
  lens: 'client' | 'expert';
  counterpartyLabel: string;
  /** The slot names WHICH control fired, so a dialog can return focus to it rather than to a
   *  derived guess. */
  onRowAction: (
    verb: ConsultationRowActionVerb,
    row: CaseConsultationRowView,
    slot: ConsultationRowTriggerSlot
  ) => void;
  /** Keyed by `meetingId` AND the control's slot; `case-surface.tsx` uses it to restore focus
   *  to the control that opened a dialog after it closes without success. */
  registerTrigger: (
    meetingId: string,
    slot: ConsultationRowTriggerSlot,
    node: HTMLButtonElement | null
  ) => void;
  /** Forwarded to `SectionHead`, the focus target for a row-sourced cancel. */
  headingRef?: RefObject<HTMLHeadingElement | null>;
  /** Books a call in-page. Omitted ⇒ a list with no rows renders nothing. */
  onBookCall?: () => void;
}>): React.JSX.Element | null {
  /* ⚠ ONE CLOCK FOR THE WHOLE LIST, not a timer inside each date. Without a tick the relative
     labels decay: a case left open overnight keeps calling a call that is now today
     "Tomorrow at 9:00 am". `null` until mount, which is the absolute first paint. */
  const clock = useViewerClock();

  if (consultations.length === 0) {
    // Nothing to book and nothing held: an invitation with no action is a dead end.
    if (onBookCall === undefined) return null;
    return (
      <section className="bg-card border-border rounded-xl border px-5 py-4">
        <SectionHead icon={Clock} title="Consultations" headingRef={headingRef} />
        <p className="text-muted-foreground text-sm">
          Book a call with {counterpartyLabel} when you&apos;re ready. It lands here.
        </p>
        <Button type="button" variant="outline" size="sm" className="mt-3" onClick={onBookCall}>
          Book a call
        </Button>
      </section>
    );
  }

  return (
    <section className="bg-card border-border rounded-xl border px-5 py-4">
      <SectionHead
        icon={Clock}
        title="Consultations"
        meta={`${consultations.length} · newest last`}
        headingRef={headingRef}
      />
      <ul className="list-none">
        {consultations.map((row, index) => (
          <li key={row.meetingId}>
            <ConsultationRow
              row={row}
              lens={lens}
              counterpartyLabel={counterpartyLabel}
              now={clock?.now}
              last={index === consultations.length - 1}
              onRowAction={onRowAction}
              registerTrigger={(slot, node) => registerTrigger(row.meetingId, slot, node)}
            />
          </li>
        ))}
      </ul>
    </section>
  );
}

/**
 * The pill's colour, mapped to `Badge` variants below so the palette lives in one table.
 *
 * ⚠ Colour marks the exception, not the norm: most rows on a healthy case are `held`, so a
 * saturated tone there would bury the one row that needs attention. `held` stays the quietest
 * of the coloured tones.
 *
 * ⚠ `--destructive` is deliberately unused. A consultation that did not happen is a fact with a
 * settlement story, not an error, and red reads as blame on a surface both parties read about
 * themselves — see `stateLabel`. `cancelled` is not even `warning`: it is a supported action
 * used correctly.
 */
type StateTone = 'neutral' | 'muted' | 'primary' | 'info' | 'success' | 'warning';

const TONE_VARIANT: Readonly<
  Record<StateTone, 'outline' | 'secondary' | 'default' | 'info' | 'success' | 'warning'>
> = {
  neutral: 'outline',
  muted: 'secondary',
  primary: 'default',
  info: 'info',
  success: 'success',
  warning: 'warning',
};

/**
 * Per-state presentation, as a LOOKUP rather than a chain of ternaries (SonarCloud).
 *
 * ⚠⚠ `no_show_client` AND `missed_call` ARE SEPARATE ENTRIES WITH DIFFERENT COPY. They are
 * genuinely different events — `no_show_client` means the expert waited and nobody
 * client-side arrived; `missed_call` means THE EXPERT NEVER JOINED (`meetingOutcomeEnum` in
 * `enums.ts` — NOT "the call never connected", which reads as nobody's fault) while somebody
 * client-side did, or while that is unknown. Folding them into one "not held" label would tell
 * the wronged party that the call failed without saying who failed to show, which is the
 * single most load-bearing fact in the row.
 *
 * ⚠ `nobody_joined` IS A NOT-HELD STATE WITH NO WRONGED PARTY — the expert never joined AND
 * nobody client-side did either, so there is no one to blame for an absence. It takes the
 * `muted` tone `cancelled` and `outcome_pending` use, never `warning`: there is no absence to
 * flag to either reader. (`venue_unavailable`, below, is the other no-wronged-party state — for
 * the opposite reason: BOTH sides tried, and Balo's own room wasn't ready for either of them.)
 *
 * ⚠ `outcome_pending` IS REPRESENTABLE, NOT IMPOSSIBLE. `meeting_outcome_requires_ended` is
 * one-directional, so `ended` with a NULL outcome is legal. It renders neutrally rather than
 * being silently folded into `held`, which would misreport an unrecorded call as delivered.
 *
 * ⚠ `venue_unavailable` (BAL-581) is BALO'S FAILURE, never a party's — the call room was never
 * ready, so nobody could join. Lens-neutral (both lenses read the identical presentation), and
 * `muted`/`nobody_joined`'s tone — never `warning` — because there is no absent PARTY to flag.
 * No money prose belongs here either: what a `venue_unavailable` consultation settles to (always
 * nothing) is the recap's not-held panel's to state, never this row's.
 */
const STATE_PRESENTATION: Readonly<
  Record<CaseConsultationStateLabel, { icon: LucideIcon; muted: boolean; tone: StateTone }>
> = {
  scheduled: { icon: CalendarClock, muted: false, tone: 'neutral' },
  // BAL-411 — same icon/weight as `scheduled` (the booking still stands); `stateNote` below
  // carries the one distinguishing fact.
  pending_reschedule: { icon: CalendarClock, muted: false, tone: 'info' },
  in_progress: { icon: Video, muted: false, tone: 'primary' },
  held: { icon: Video, muted: false, tone: 'success' },
  no_show_client: { icon: CircleSlash, muted: true, tone: 'warning' },
  missed_call: { icon: CircleSlash, muted: true, tone: 'warning' },
  nobody_joined: { icon: CircleSlash, muted: true, tone: 'muted' },
  venue_unavailable: { icon: CircleSlash, muted: true, tone: 'muted' },
  cancelled: { icon: CircleSlash, muted: true, tone: 'muted' },
  outcome_pending: { icon: CircleSlash, muted: true, tone: 'muted' },
};

/**
 * The states whose row is an APPOINTMENT rather than a record: these show a clock time and may
 * say "Today"/"Tomorrow".
 *
 * ⚠ Everything terminal keeps its absolute date — `local-date-time.tsx` rules that a case is a
 * record and never speaks in relative time, and a past call is exactly that record.
 */
const FORWARD_LOOKING: ReadonlySet<CaseConsultationStateLabel> = new Set([
  'scheduled',
  'pending_reschedule',
  'in_progress',
]);

/**
 * The pill's text, lens-aware for the two states where who-did-not-join is the load-bearing fact.
 *
 * ⚠ The two "did not join" states stay distinct, for the same reason `stateNote` keeps them
 * distinct: one means the CLIENT never arrived and the other the EXPERT, and one shared "Not
 * held" would tell the wronged party the call failed without saying who.
 *
 * ⚠ Never second person, and never name the reader as the one who failed — `stateNote`'s
 * `missed_call` arm is impersonal for exactly this reason. The party who missed it reads a
 * statement of the event; the other party reads who was absent.
 *
 * ⚠ `nobody_joined` is NOT lens-aware: neither side joined, so there is no "other party" to
 * name, and both lenses read the same words the recap's not-held panel uses.
 *
 * ⚠ `venue_unavailable` (BAL-581) is likewise lens-neutral and names nobody — Balo's own
 * failure, not a party's absence. And a `scheduled` row INSIDE the join window (`live`) no
 * longer promises "Starting soon" when the call room itself isn't ready yet — it says so.
 */
/** `pending_reschedule` deliberately keeps its own pill inside the join window too — its
 *  Cancel-only state there is a different reason than the join window. */
/**
 * The Call now line under a row. A moved call whose booked time cannot be formatted reads as a
 * plain unscheduled call rather than naming no time.
 */
function callNowNoteText(note: NonNullable<CaseConsultationRowView['callNowNote']>): string {
  if (note.kind === 'moved') {
    const bookedFor = formatScheduledStartLabel(note.bookedForIso);
    if (bookedFor !== null) return CALL_NOW_COPY.rowNoteMoved(bookedFor);
  }
  return CALL_NOW_COPY.rowNote;
}

function stateLabel(
  state: CaseConsultationStateLabel,
  lens: 'client' | 'expert',
  live: boolean,
  roomReady: boolean
): string {
  switch (state) {
    case 'scheduled':
      if (!live) return 'Upcoming';
      return roomReady ? 'Starting soon' : ROOM_SETTING_UP_ROW_LABEL;
    case 'pending_reschedule':
      return 'New times proposed';
    case 'in_progress':
      return 'Live now';
    case 'held':
      return 'Completed';
    case 'no_show_client':
      // The CLIENT never arrived: impersonal for the client, explicit for the expert.
      return lens === 'client' ? 'Not joined' : "Client didn't join";
    case 'missed_call':
      // The EXPERT never joined: impersonal for the expert, explicit for the client.
      return lens === 'expert' ? "Didn't start" : "Expert didn't join";
    case 'nobody_joined':
      return NOBODY_JOINED_LABEL;
    case 'venue_unavailable':
      return VENUE_UNAVAILABLE_LABEL;
    case 'cancelled':
      return 'Cancelled';
    case 'outcome_pending':
      return 'Not recorded';
  }
}

/**
 * The one line under the date. `null` ⇒ the row's indicators speak for it (the `held` case).
 *
 * ⚠ `venue_unavailable` (BAL-581) reads identically on both lenses — Balo's own failure, lens-
 * neutral, and no money prose (the recap's money block states the settlement, never this note).
 */
function stateNote(
  state: CaseConsultationStateLabel,
  lens: 'client' | 'expert',
  counterpartyLabel: string
): string | null {
  switch (state) {
    case 'scheduled':
      return null;
    // BAL-411 — the original time still stands; the proposal card above the list is where
    // either side actually acts. This note only says WHY the badge differs from a plain
    // `scheduled` row — it never restates the option count or the deadline.
    case 'pending_reschedule':
      return lens === 'client'
        ? `${counterpartyLabel} suggested some new times — see above`
        : 'Waiting on a reply to your suggested times';
    case 'in_progress':
      return 'Happening now';
    case 'cancelled':
      return 'Cancelled — nothing charged';
    case 'no_show_client':
      return lens === 'client'
        ? `${counterpartyLabel} waited — billed at the minimum`
        : "Client didn't join — settled at the minimum";
    case 'missed_call':
      // ⚠ `missed_call` = THE EXPERT NEVER JOINED (`meetingOutcomeEnum` in `enums.ts`) while
      // somebody client-side did, or while that is unknown — the mirror image of
      // `no_show_client`, so it is LENS-AWARE for the same reason. Strings taken from the
      // recap's not-held panel (`resolveNotHeld` in `resolve-recap-state.ts`), and they carry
      // its two deliberate rules:
      //   · NON-SCOLDING — an expert reading their OWN `missed_call` is never told they
      //     failed, which is why the expert arm is impersonal, not "you didn't join".
      //   · NO MONEY PROSE — the recap DELETED it rather than reworded it (there is no
      //     no-show-policy page to link to). What a missed call settles to is the money
      //     block's to state (`durationLine`, on the recap and the receipt), never this row's.
      //     This is why it reads asymmetrically against `no_show_client` above, which states
      //     its settled minimum (BAL-412).
      return lens === 'client'
        ? `${counterpartyLabel} wasn't able to join`
        : "The call didn't start";
    case 'nobody_joined':
      // Neither side joined: one neutral sentence for both lenses that names nobody — no
      // counterparty, no second person — and, like `missed_call`, no money prose.
      return NOBODY_JOINED_NOTE;
    case 'venue_unavailable':
      return VENUE_UNAVAILABLE_NOTE;
    case 'outcome_pending':
      return 'Outcome not recorded';
    default:
      return null;
  }
}

function ConsultationRow({
  row,
  lens,
  counterpartyLabel,
  now,
  last,
  onRowAction,
  registerTrigger,
}: Readonly<{
  row: CaseConsultationRowView;
  lens: 'client' | 'expert';
  counterpartyLabel: string;
  /** The list's ticking "now", or `undefined` before it resolves. */
  now: Date | undefined;
  last: boolean;
  onRowAction: (
    verb: ConsultationRowActionVerb,
    row: CaseConsultationRowView,
    slot: ConsultationRowTriggerSlot
  ) => void;
  registerTrigger: (slot: ConsultationRowTriggerSlot, node: HTMLButtonElement | null) => void;
}>): React.JSX.Element {
  const onViewRecap = useCallback(() => {
    track(RECAP_EVENTS.CASE_ACTION_CLICKED, { action: 'view_recap', lens });
  }, [lens]);
  const onOpenInvite = useCallback(() => {
    onRowAction('invite', row, 'guests');
  }, [onRowAction, row]);

  const { icon: Icon, muted, tone } = STATE_PRESENTATION[row.state];
  const note = stateNote(row.state, lens, counterpartyLabel);
  // Held rows carry the ACTUAL length (`durationMinutes`); upcoming ones have none yet, so they
  // carry the BOOKED one instead. Every other state shows neither.
  const minutes =
    row.durationMinutes ?? (FORWARD_LOOKING.has(row.state) ? row.scheduledMinutes : null);
  const absoluteTime = useAbsoluteConsultationTime(row.scheduledStartIso);
  const guestText = `${row.guestCount} guest${row.guestCount === 1 ? '' : 's'}`;

  return (
    <div className={cn('flex items-start gap-3 py-3', last ? undefined : 'border-border border-b')}>
      <span
        aria-hidden="true"
        className={cn(
          'mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg',
          muted ? 'bg-muted' : 'bg-primary/10'
        )}
      >
        <Icon size={14} className={muted ? 'text-muted-foreground' : 'text-primary'} />
      </span>

      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-baseline gap-x-2">
          <span
            className={cn(
              'text-sm font-medium',
              muted ? 'text-muted-foreground' : 'text-foreground'
            )}
          >
            {row.ordinal !== null && <span className="sr-only">Consultation {row.ordinal}: </span>}
            {/* ⚠ Every row carries its time — several calls on one day are otherwise
                indistinguishable. Relative day ("Today at …") on appointments only; a past row
                is a record, so it stays absolute ("21 Oct – 9:15 pm"). */}
            <LocalDateTime
              iso={row.scheduledStartIso}
              variant={FORWARD_LOOKING.has(row.state) ? 'day-month-time' : 'day-month-dash-time'}
              relativeDays={FORWARD_LOOKING.has(row.state)}
              now={now}
            />
          </span>
          {minutes !== null && <span className="text-muted-foreground text-xs">{minutes} min</span>}
          {/* ⚠ Colour on the pill, not the row: shading whole rows turns the card into a stripe
              of tinted blocks and makes the row needing attention compete with its background. */}
          <Badge variant={TONE_VARIANT[tone]} className="text-[11px]">
            {stateLabel(row.state, lens, row.live, row.roomReady)}
          </Badge>
        </div>

        {/* ⚠ THE RECAP LINK FOLLOWS `recapHref`, NOT `state === 'held'`. `recapHrefOf` emits a
            href for `held`, `no_show_client` (its minimum charge) and `outcome_pending` — never
            for a call nothing came of (`missed_call`, `nobody_joined`, `venue_unavailable`,
            `cancelled`), whose recap would only repeat this row's note. CONTENT INDICATORS
            below still gate on `held`: a
            transcript or file count on a call that never happened would promise artefacts that
            cannot exist. */}
        {(row.recapHref !== null || row.state === 'held') && (
          <div className="mt-1.5 flex flex-wrap items-center gap-2">
            {row.recapHref !== null && (
              <Link
                href={row.recapHref}
                onClick={onViewRecap}
                className="text-primary focus-visible:ring-ring inline-flex items-center gap-1 rounded text-xs font-medium focus-visible:ring-2 focus-visible:outline-none"
              >
                View recap <ArrowRight size={11} aria-hidden="true" />
              </Link>
            )}
            {/* ⚠ NO RECORDING INDICATOR. `hasRecording` is hard-false platform-wide (no
                recording exists anywhere — BAL-126 / BAL-140 own capture), so rendering one
                would be a promise of an artefact that does not exist. */}
            {row.state === 'held' && row.hasTranscript && (
              <Indicator icon={FileText} label="Transcript available" />
            )}
            {row.state === 'held' && row.fileCount > 0 && (
              <Indicator
                icon={Paperclip}
                label={`${row.fileCount} file${row.fileCount === 1 ? '' : 's'}`}
              />
            )}
            {row.state === 'held' && row.actionItemCount > 0 && (
              <span className="text-muted-foreground text-xs">
                {row.actionItemCount} action item{row.actionItemCount === 1 ? '' : 's'}
              </span>
            )}
          </div>
        )}

        {/* BAL-573 — guest state takes the slot the retired `scheduled` note held, so an
            invitation is never invisible state behind a menu. ⚠ COUNT ONLY — ADR-1044: names
            may cross the party boundary, email addresses never do, and this row shows neither.
            A CONTROL when the viewer may invite, plain text when they may not: an absent action
            beats a dead one, and a disabled count would be a dead one. */}
        {row.guestCount > 0 && (
          <div className="mt-1.5">
            {row.canInvite ? (
              <button
                type="button"
                ref={(node) => registerTrigger('guests', node)}
                onClick={onOpenInvite}
                aria-label={`${guestText} invited to the consultation on ${absoluteTime} — manage`}
                className="text-muted-foreground hover:text-foreground focus-visible:ring-ring inline-flex items-center gap-1.5 rounded text-xs focus-visible:ring-2 focus-visible:outline-none"
              >
                <Users size={12} aria-hidden="true" /> {guestText}
              </button>
            ) : (
              <span className="text-muted-foreground inline-flex items-center gap-1.5 text-xs">
                <Users size={12} aria-hidden="true" /> {guestText}
              </span>
            )}
          </div>
        )}

        {note !== null && <p className="text-muted-foreground mt-0.5 text-xs">{note}</p>}
        {row.callNowNote !== null && (
          <p className="text-muted-foreground mt-0.5 text-xs" suppressHydrationWarning>
            {callNowNoteText(row.callNowNote)}
          </p>
        )}
      </div>

      <ConsultationRowMenu
        row={row}
        onAction={onRowAction}
        registerTrigger={(node) => registerTrigger('menu', node)}
      />
    </div>
  );
}

/** A compact content indicator. The label is the ACCESSIBLE NAME, never a hover-only title. */
function Indicator({ icon: Icon, label }: Readonly<{ icon: LucideIcon; label: string }>) {
  return (
    <span className="bg-muted text-muted-foreground inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-xs">
      <Icon size={11} aria-hidden="true" />
      <span className="sr-only">{label}</span>
    </span>
  );
}
