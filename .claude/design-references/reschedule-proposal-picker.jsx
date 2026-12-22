import React, { useEffect, useRef, useState } from 'react';
import {
  ArrowRight,
  CalendarClock,
  Check,
  ChevronLeft,
  ChevronRight,
  Clock,
  Mail,
  RotateCcw,
  X,
} from 'lucide-react';

/**
 * Balo — Reschedule proposal: answer in the picker (design reference, v1)
 *
 * SCOPE: the CLIENT's answer to a reschedule proposal on the case surface — the client lens of
 * `RescheduleProposalCard` and a new "answering" mode of `RescheduleDialog` — plus the CTA of
 * the `reschedule-proposal-sent` email, and two sentences of nudge copy. The Consultations
 * card, the expert lens and the calendar itself are unchanged and drawn only as far as the
 * flow needs them.
 *
 * ── THE GAP THIS CLOSES ─────────────────────────────────────────────────────────────────
 * A client answering a proposal can accept an offered time or keep their own. The third
 * answer — "not that time, but this one" — takes two trips today: Keep my time, then
 * Reschedule, because Reschedule is withheld while a proposal is live (`canMove` in
 * `map-case-consultations.ts`). A proposal that starts in the expert's calendar (BAL-657)
 * offers ONE time, so the third answer becomes the common one.
 *
 * ── DECISIONS ───────────────────────────────────────────────────────────────────────────
 *  1. THREE ANSWERS ON THE CARD: Accept · Pick another time · Keep my time. The hierarchy is
 *     filled, outline, text. "Pick another time" outranks "Keep my time" because a move that
 *     suits both sides is the better outcome: the expert asked because the booked time no
 *     longer works for them. "Keep my time" drops from outline to a text button and is
 *     otherwise exactly as shipped.
 *  2. THE PICKER IS `RescheduleDialog`, NOT A NEW COMPONENT. It gains ONE optional prop,
 *     `answering` (see PROPS below). With it, the first view lists the expert's suggested
 *     time(s) FIRST, tinted and marked, then the usual one-per-day suggestions under "Other
 *     times", then "See more times". Every row is still one tap to the shipped confirm step.
 *     ⚠ "PRESELECTED" MEANS: first in the list, ticked, and holding initial focus, so Enter
 *     takes it. It does NOT skip the confirm step. With SEVERAL suggested times open, all are
 *     tinted, none is ticked, and the first holds focus. On the calendar view it means the
 *     shipped `initialSelection` prop of `ExpertAvailabilityCalendar` — that prop already
 *     exists ("its day, and its time if that time is still offered"), so the calendar is
 *     untouched.
 *  3. A SUGGESTED TIME THAT HAS GONE IS SAID, NOT HIDDEN. The picker reads live availability
 *     when it opens (`useSuggestedTimesPicker`), so it knows. Gone options leave the list and
 *     one quiet sentence names them. Nothing is preselected in that case. The card behind it
 *     still learns only on a failed Accept, as shipped (client state, never persisted).
 *  4. TAKING A SUGGESTED TIME IN THE PICKER IS AN ACCEPT — the existing accept route, the
 *     existing `booking.rescheduled` fan-out. TAKING ANY OTHER TIME is ONE new API action:
 *     move the meeting under the client's own reschedule authority AND close the proposal as
 *     `declined`, in one transaction. ⚠ Never one without the other: not a declined proposal
 *     with the meeting unmoved, and not a moved meeting with the proposal still pending.
 *     If the slot check fails nothing changes, the proposal stays pending and the picker
 *     reopens on fresh times ("That time was just taken. Pick another.").
 *  5. THE EXPERT GETS ONE MESSAGE FOR A PICKED-OTHER MOVE: the existing `booking.rescheduled`.
 *     ⚠ NOT `reschedule_proposal.declined` as well. "They declined" followed by "they moved
 *     it" is two emails that read as a refusal and then a surprise. The web action for this
 *     path publishes `booking.rescheduled` only (`publishBookingRescheduled`).
 *  6. ONE OPTION ⇒ ALREADY SELECTED ON THE CARD. A radio that must be clicked before Accept
 *     works is a wasted tap when there is nothing to choose between. With exactly one live
 *     option the row renders selected and Accept is enabled. Two or three options behave as
 *     shipped (nothing selected until the client picks).
 *  7. WHEN EVERY SUGGESTED TIME IS GONE, "Pick another time" BECOMES THE FILLED BUTTON. Today
 *     that state offers only "Keep my time" and "{expert} can suggest new ones" — a dead end
 *     the client can now walk out of alone.
 *  8. "KEEP MY ORIGINAL TIME" IS ALSO IN THE PICKER, as a text button under the lists. From
 *     the email the client lands in the picker with the card behind it; all three answers
 *     must be reachable without closing anything. It calls the existing decline action.
 *  9. THE EMAIL CTA OPENS THE PICKER. "View case →" becomes "Choose a time →" and the link
 *     carries `?proposal={proposalId}`. `case-surface.tsx` reads the param ONCE, drops it from
 *     the URL and opens the picker — the same pattern as `?call=1` and `?book=1`. It opens
 *     only if that proposal is still live for this viewer; otherwise the page loads as usual
 *     and says nothing. The link needs sign-in and survives the sign-in round trip. The bell
 *     item for the same event takes the same link.
 * 10. THE SAME PRESELECT SERVES BAL-659. When the person who booked proposes a time FROM
 *     THEIR CALENDAR, Balo emails them a confirm link. That link opens this dialog with
 *     `answering.kind === 'own_calendar_proposal'`: the same first view under the label "The
 *     time you proposed", no proposal row behind it, and confirming is the plain shipped
 *     reschedule. Toggle Entry to "Calendar reply". The email and its link belong to BAL-659;
 *     they are drawn here only so the picker's second caller is visible.
 * 11. THE NUDGE COUNTS, AND NAMES THE THIRD ANSWER. Its title says "some new times" even for
 *     one option today. One option ⇒ "{Expert} suggested a new time" and "Accept it below,
 *     pick another time, or keep your original time." Several ⇒ as shipped, with "pick another
 *     time" added. The reply-by sentence is untouched. The email already gets the singular
 *     right (`timesPhrase`).
 *
 * ── PROPS ───────────────────────────────────────────────────────────────────────────────
 *   RescheduleDialog
 *     answering?:
 *       | { kind: 'proposal'; proposalId; actorLabel; options: { optionId; startIso }[];
 *           via: 'picker' | 'email_link' }
 *       | { kind: 'own_calendar_proposal'; startIso }            (BAL-659)
 *     Omitted ⇒ the dialog is exactly as shipped.
 *   ExpertAvailabilityCalendar — NO CHANGE. Pass the first live suggested time as the
 *     existing `initialSelection`.
 *   RescheduleProposalCard — gains `onPickAnother(proposal)`; `case-surface.tsx` owns the
 *     dialog, as it does for Reschedule today.
 *
 * ── STATES ──────────────────────────────────────────────────────────────────────────────
 *   Loading   the shipped `AvailabilitySkeleton` while availability settles; the suggested
 *             time(s) are NOT drawn before it does, so a gone time never flashes as open.
 *   Empty     no suggested time left AND no other suggestion ⇒ the calendar, as shipped. It
 *             owns its own empty and error states.
 *   Error     the shipped toasts. A terminal failure (the proposal was withdrawn or expired
 *             meanwhile) closes the dialog and refreshes the page, as the card does today.
 *   Success   the shipped toast: "Consultation moved" with the new time.
 *
 * ── ACCESSIBILITY ───────────────────────────────────────────────────────────────────────
 *   Initial focus: the first live suggested time; with none, the dialog heading. Focus
 *   follows the step, as shipped (N14(b)). Each row's accessible name carries the day, the
 *   range, the length, and "suggested by {expert}" where it applies — the tint is never the
 *   only signal. The gone sentence is ordinary text above the list, read in order.
 *
 * ── ANALYTICS ───────────────────────────────────────────────────────────────────────────
 *   `reschedule_proposal_answered` gains `outcome: 'picked_other'` and
 *   `via: 'card' | 'picker' | 'email_link'`. A suggested time taken inside the picker is
 *   `outcome: 'accepted'` with `via: 'picker'` or `'email_link'`.
 *
 * ── COPY (MJ checkpoint) ────────────────────────────────────────────────────────────────
 *   New strings only: "Pick another time" · "Keep my original time" · "{Expert}’s suggested
 *   time(s)" · "Other times" · "{Expert} suggested a new time. Take it, or pick another — same
 *   length, same link." · the gone sentence · "This replaces {Expert}’s suggested time.
 *   {Expert} is told the new time." · the email CTA "Choose a time →" · the two nudge
 *   sentences (decision 11) · the card's all-gone sentence and slot-lost toast, which now
 *   name "pick another time". Gender-neutral; the expert is named, never "they". No countdown
 *   and no pressure: the reply-by date stays in the nudge, stated as a fact.
 *
 * ⚠ ICON: the shipped nudge and card use lucide's `CalendarSync`. This prototype draws
 * `CalendarClock` in its place, because the viewer these references are opened in ships an
 * older lucide build without `CalendarSync`. KEEP `CalendarSync` in the implementation.
 *
 * Carried decisions: a time is never shown without its length; the card stays flat (border,
 * no shadow); buttons are solid `--primary`, no gradient; cancelling is not offered anywhere
 * on this flow.
 */

const C = {
  bg: '#EEF0F3',
  card: '#FFFFFF',
  line: '#E6E8EC',
  text: '#171A1F',
  sub: '#5B6472',
  faint: '#9AA1AD',
  icon: '#7A8291',
  brand: '#2563EB',
  brandSoft: '#F6F8FE',
  brandLine: '#E3EBFB',
  good: '#12996B',
  warn: '#B25E09',
  warnSoft: '#FDF3E7',
  warnLine: '#F6E3CB',
  ink: '#0B0E13',
};

const CSS = `
@keyframes baloFadeIn  { from { opacity: 0; } to { opacity: 1; } }
@keyframes baloToastIn { from { opacity: 0; transform: translateY(8px); } to { opacity: 1; transform: none; } }
@keyframes baloSheetIn { from { transform: translateY(24px); opacity: 0; } to { transform: none; opacity: 1; } }
.balo-scrim { animation: baloFadeIn .12s ease-out; }
.balo-toast { animation: baloToastIn .18s ease-out; }
.balo-sheet { animation: baloSheetIn .18s ease-out; }
.balo-focus:focus-visible { outline: 2px solid ${C.brand}; outline-offset: 2px; }
.balo-tap { transition: background-color .12s ease, border-color .12s ease; }
.balo-tap:hover { background: #F7F8FA !important; border-color: #D8DCE3 !important; }
.balo-slot { transition: background-color .12s ease, border-color .12s ease; }
.balo-slot:hover { background: ${C.brandSoft}; border-color: ${C.brand} !important; }
.balo-text-btn { transition: background-color .12s ease; }
.balo-text-btn:hover { background: rgba(37,99,235,.08); }
.balo-close { color: ${C.icon}; transition: background-color .12s ease, color .12s ease; }
.balo-close:hover { background: #F1F3F6; color: ${C.text}; }
@media (prefers-reduced-motion: reduce) {
  .balo-scrim, .balo-toast, .balo-sheet { animation: none; }
}
`;

const CASE_TITLE = 'Salesforce records duplicate cleanup';
const EXPERT = { first: 'Sandy', person: 'Sandy Langworth @ Brightline' };
const CLIENT = { company: 'Northwind Industrial', first: 'Priya' };

/* Times are (day of Nov 2026, minutes from midnight) so labels, ranges and sorting come from
   one place. In production this is `LocalDateTime` with the `day-month-time-range` variant. */
const DAYS = { 24: 'Tue', 25: 'Wed', 26: 'Thu', 27: 'Fri', 30: 'Mon' };
const DURATION = 60;
const BOOKED = { ordinal: 3, day: 24, startMin: 14 * 60 };
const REPLY_BY = 'Wed, 25 Nov, 2:00 pm';

const slotId = (slot) => `${slot.day}-${slot.startMin}`;
const sameSlot = (a, b) => a.day === b.day && a.startMin === b.startMin;

/* What the expert suggested. ONE is what a calendar move (BAL-657) always produces; THREE is
   the in-app Propose dialog at its cap. The client sees no difference between the origins. */
const OPTION_SETS = {
  one: [{ day: 26, startMin: 14 * 60 + 15 }],
  three: [
    { day: 25, startMin: 10 * 60 },
    { day: 26, startMin: 14 * 60 + 15 },
    { day: 27, startMin: 16 * 60 },
  ],
};
/** The slot the "Taken" control removes from the expert's live availability. */
const TAKEN_SLOT = { day: 26, startMin: 14 * 60 + 15 };

/* What `useExpertAvailability` returns, already narrowed to slots that can hold the booked
   length. */
const AVAILABILITY = [
  [25, 10 * 60],
  [25, 11 * 60 + 30],
  [25, 15 * 60],
  [26, 9 * 60],
  [26, 14 * 60 + 15],
  [26, 16 * 60 + 30],
  [27, 11 * 60],
  [27, 14 * 60],
  [27, 16 * 60],
  [30, 13 * 60 + 30],
  [30, 14 * 60],
].map(([day, startMin]) => ({ day, startMin }));

const SUGGESTION_COUNT = 4;

const fmtTime = (min, withPeriod = true) => {
  const h24 = Math.floor(min / 60) % 24;
  const period = h24 < 12 ? 'am' : 'pm';
  const clock = `${h24 % 12 || 12}:${String(min % 60).padStart(2, '0')}`;
  return withPeriod ? `${clock} ${period}` : clock;
};
/** "10:00 – 11:00 am", and "11:30 am – 12:30 pm" when the range crosses noon. */
const fmtRange = (startMin, duration) => {
  const end = startMin + duration;
  const samePeriod = startMin % 1440 < 720 === end % 1440 < 720;
  return `${fmtTime(startMin, !samePeriod)} – ${fmtTime(end)}`;
};
const dayShort = (day) => `${DAYS[day]} ${day} Nov`;
const dayAbs = (day) => `${DAYS[day]}, ${day} Nov`;
/** The form every reschedule surface uses: a time is never shown without its length. */
const spanLabel = (slot) => `${dayAbs(slot.day)} · ${fmtRange(slot.startMin, DURATION)}`;
const startLabel = (slot) => `${dayAbs(slot.day)}, ${fmtTime(slot.startMin)}`;

/**
 * The shipped rule (`suggestTimes`): ONE PER DAY, the slot nearest the ORIGINAL time of day.
 * The only addition for this flow is `exclude` — the expert's own suggested times are listed
 * above, so they never appear twice.
 */
function suggestTimes(slots, original, exclude) {
  const bestByDay = new Map();
  slots.forEach((slot) => {
    if (exclude.some((taken) => sameSlot(taken, slot))) return;
    if (sameSlot(slot, original)) return;
    const best = bestByDay.get(slot.day);
    const gap = Math.abs(slot.startMin - original.startMin);
    if (!best || gap < Math.abs(best.startMin - original.startMin)) bestByDay.set(slot.day, slot);
  });
  return [...bestByDay.values()].sort((a, b) => a.day - b.day).slice(0, SUGGESTION_COUNT);
}

const liveAvailability = (taken) =>
  taken === 'taken' ? AVAILABILITY.filter((slot) => !sameSlot(slot, TAKEN_SLOT)) : AVAILABILITY;

/* ── prototype chrome ─────────────────────────────────────────────────────────────────── */

function Seg({ options, value, onChange }) {
  return (
    <div
      className="flex items-center gap-1 rounded-lg p-1"
      style={{ background: '#0d1017', border: '1px solid rgba(255,255,255,0.08)' }}
    >
      {options.map((option) => {
        const active = option.value === value;
        return (
          <button
            key={option.value}
            type="button"
            onClick={() => onChange(option.value)}
            className="rounded-md px-2.5 py-1 text-xs font-medium transition-colors"
            style={{
              background: active ? C.brand : 'transparent',
              color: active ? '#fff' : '#9AA2B0',
            }}
          >
            {option.label}
          </button>
        );
      })}
    </div>
  );
}

function Ctl({ label, children }) {
  return (
    <div className="flex items-center gap-2">
      <span className="text-xs font-medium tracking-wide uppercase" style={{ color: '#8A93A3' }}>
        {label}
      </span>
      {children}
    </div>
  );
}

function StandIn({ children }) {
  return (
    <p
      data-standin="true"
      className="rounded-xl px-3 py-2 text-xs leading-relaxed"
      style={{ border: '1px dashed #D3D8E0', color: C.sub, background: '#FAFBFC' }}
    >
      {children}
    </p>
  );
}

const Btn = React.forwardRef(function Btn(
  { variant = 'outline', grow = false, children, ...rest },
  ref
) {
  const styles = {
    primary: { background: C.brand, color: '#fff', border: `1px solid ${C.brand}` },
    outline: { background: '#fff', color: C.text, border: `1px solid ${C.line}` },
    // No inline background on the text button, or the hover class could never paint over it.
    text: { color: C.brand, border: '1px solid transparent' },
  };
  const hover = { outline: 'balo-tap', text: 'balo-text-btn' }[variant] || '';
  return (
    <button
      ref={ref}
      type="button"
      data-variant={variant}
      {...rest}
      className={`balo-focus ${hover} rounded-lg px-3.5 text-sm font-medium whitespace-nowrap`}
      style={{
        height: 36,
        flex: grow ? '1 1 auto' : undefined,
        opacity: rest.disabled ? 0.45 : 1,
        ...styles[variant],
      }}
    >
      {children}
    </button>
  );
});

/* ── the case surface: nudge (as shipped) and the proposal card (CHANGED) ─────────────── */

/**
 * `case-nudge.tsx`, kind `reschedule_proposal`. Layout unchanged; the COPY now counts and names
 * the third answer (decision 11).
 */
function ProposalNudge({ optionCount }) {
  const one = optionCount === 1;
  return (
    <section
      aria-label="Reschedule proposal"
      className="flex items-start gap-3 rounded-2xl px-4 py-3.5"
      style={{ background: C.brandSoft, border: `1px solid ${C.brandLine}` }}
    >
      <CalendarClock size={17} color={C.brand} className="mt-0.5 shrink-0" aria-hidden="true" />
      <div className="min-w-0 flex-1">
        <p className="text-sm font-semibold" style={{ color: C.text }}>
          {EXPERT.first} suggested {one ? 'a new time' : 'some new times'}
        </p>
        <p className="mt-0.5 text-sm leading-relaxed" style={{ color: C.sub }}>
          {one
            ? 'Accept it below, pick another time, or keep your original time.'
            : `${optionCount} times to choose from — pick one below, pick another time, or keep your original time.`}{' '}
          Reply by {REPLY_BY} — after that, your original time simply stands, no need to do
          anything.
        </p>
      </div>
    </section>
  );
}

function Placeholder({ children }) {
  return (
    <div
      data-standin="true"
      className="rounded-2xl px-4 py-3 text-xs leading-relaxed"
      style={{ border: '1px dashed #C9D0DB', color: C.sub }}
    >
      {children}
    </div>
  );
}

/**
 * `RescheduleProposalCard`, CLIENT lens. Changed: the third button, the hierarchy, the
 * one-option row, and the all-gone state. Accept, Keep my time and the slot-lost handling are
 * the shipped ones.
 */
function ProposalCard({
  booked,
  options,
  deadIds,
  selectedId,
  compact,
  onSelect,
  onAccept,
  onPickAnother,
  onKeep,
}) {
  const live = options.filter((option) => !deadIds.includes(slotId(option)));
  const single = options.length === 1;
  // DECISION 6 — one live option is already the choice; there is nothing to select between.
  const effectiveId = live.length === 1 ? slotId(live[0]) : selectedId;
  const allGone = live.length === 0;

  return (
    <section
      aria-label={`Reschedule proposal — consultation ${booked.ordinal}`}
      className="rounded-xl px-5 py-4"
      style={{ background: C.card, border: `1px solid ${C.line}` }}
    >
      <div className="flex items-center gap-2">
        <CalendarClock size={16} color={C.brand} aria-hidden="true" />
        <h3 className="text-sm font-semibold" style={{ color: C.text }}>
          Pick a new time
        </h3>
      </div>
      <p className="mt-0.5 text-xs" style={{ color: C.sub }}>
        Consultation {booked.ordinal} · currently {startLabel(booked)}
      </p>

      {allGone ? (
        <p className="mt-2 text-sm leading-relaxed" style={{ color: C.sub }}>
          {single ? 'That time is' : 'Those times are'} no longer free. Your original time on{' '}
          {dayShort(booked.day)} still stands — or pick another time that suits you both.
        </p>
      ) : (
        <fieldset className="mt-3" style={{ border: 0, padding: 0, margin: '12px 0 0' }}>
          <legend className="sr-only">Choose a new time</legend>
          <div className="flex flex-col gap-2">
            {options.map((option) => {
              const id = slotId(option);
              const dead = deadIds.includes(id);
              const checked = effectiveId === id;
              return (
                <label
                  key={id}
                  data-option={id}
                  className="flex items-center gap-2 rounded-lg px-3 py-2 text-sm"
                  style={{
                    border: `1px solid ${checked ? C.brand : C.line}`,
                    background: checked ? C.brandSoft : '#fff',
                    color: dead ? C.faint : C.text,
                    cursor: dead ? 'not-allowed' : 'pointer',
                    opacity: dead ? 0.7 : 1,
                  }}
                >
                  <input
                    type="radio"
                    name="balo-proposal-option"
                    value={id}
                    disabled={dead}
                    checked={checked}
                    onChange={() => onSelect(id)}
                    style={{ accentColor: C.brand }}
                  />
                  <span>
                    {spanLabel(option)}{' '}
                    <span className="whitespace-nowrap" style={{ color: C.sub }}>
                      · {DURATION} min
                    </span>
                  </span>
                  {dead && <span className="text-xs">no longer free</span>}
                </label>
              );
            })}
          </div>
        </fieldset>
      )}

      {/* DECISION 1 — filled · outline · text. Stacked full-width on a phone, Accept first. */}
      <div
        className="mt-3 flex gap-2"
        style={{ flexDirection: compact ? 'column' : 'row', flexWrap: 'wrap' }}
      >
        {!allGone && (
          <Btn
            variant="primary"
            disabled={effectiveId === null}
            onClick={() => onAccept(effectiveId)}
          >
            Accept
          </Btn>
        )}
        {/* DECISION 7 — with nothing left to accept, this is the filled button. */}
        <Btn
          variant={allGone ? 'primary' : 'outline'}
          data-action="pick-another"
          onClick={onPickAnother}
        >
          Pick another time
        </Btn>
        <Btn variant="text" onClick={onKeep}>
          Keep my time
        </Btn>
      </div>
    </section>
  );
}

/** `RescheduleProposalCard`, EXPERT lens — UNCHANGED. */
function ExpertCard({ booked, options }) {
  return (
    <section
      aria-label={`Your reschedule proposal — consultation ${booked.ordinal}`}
      className="rounded-xl px-5 py-4"
      style={{ background: C.card, border: `1px solid ${C.line}` }}
    >
      <div className="flex items-center gap-2">
        <CalendarClock size={16} color={C.brand} aria-hidden="true" />
        <h3 className="text-sm font-semibold" style={{ color: C.text }}>
          Waiting on {CLIENT.company}
        </h3>
      </div>
      <p className="mt-0.5 text-xs" style={{ color: C.sub }}>
        Consultation {booked.ordinal} · currently {startLabel(booked)}
      </p>
      <ul className="mt-3 flex list-none flex-col gap-2" style={{ padding: 0, margin: '12px 0 0' }}>
        {options.map((option) => (
          <li
            key={slotId(option)}
            className="rounded-lg px-3 py-2 text-sm"
            style={{ border: `1px solid ${C.line}`, color: C.text }}
          >
            {spanLabel(option)} · {DURATION} min
          </li>
        ))}
      </ul>
      <div className="mt-3">
        <Btn>Withdraw</Btn>
      </div>
    </section>
  );
}

/* ── the picker: `RescheduleDialog` in answering mode ─────────────────────────────────── */

/**
 * One open time. ALWAYS the range and the length. `suggested` tints the expert's own;
 * `checked` adds the tick, and is true only when ONE suggested time is open — several tinted
 * rows each with a tick would read as several selections.
 */
function TimeRow({ slot, showDay, suggested, checked, suggestedBy, autoFocus, onPick }) {
  return (
    <button
      type="button"
      data-slot={slotId(slot)}
      data-suggested={suggested ? 'true' : undefined}
      data-autofocus={autoFocus ? 'true' : undefined}
      // Spell the name out: the tint is never the only signal (see ACCESSIBILITY).
      aria-label={`${showDay ? `${dayAbs(slot.day)}, ` : ''}${fmtRange(slot.startMin, DURATION)}, ${DURATION} minutes${suggested ? `, ${suggestedBy}` : ''}`}
      onClick={() => onPick(slot)}
      className="balo-slot balo-focus flex w-full flex-wrap items-center justify-between gap-x-3 rounded-lg px-3.5 py-2 text-left"
      style={{
        minHeight: 44,
        border: `1px solid ${suggested ? C.brand : C.line}`,
        background: suggested ? C.brandSoft : '#fff',
        color: C.text,
      }}
    >
      <span className="inline-flex items-center gap-2 text-sm">
        {checked && (
          <span
            aria-hidden="true"
            className="flex shrink-0 items-center justify-center rounded-full"
            style={{ width: 16, height: 16, background: C.brand }}
          >
            <Check size={11} color="#fff" strokeWidth={3} />
          </span>
        )}
        <span>
          {showDay && <span className="font-medium">{dayShort(slot.day)} · </span>}
          <span className={showDay ? '' : 'font-medium'}>{fmtRange(slot.startMin, DURATION)}</span>
        </span>
      </span>
      <span className="inline-flex items-center gap-1.5 text-xs" style={{ color: C.sub }}>
        {DURATION} min
        <ChevronRight size={14} color={C.icon} aria-hidden="true" />
      </span>
    </button>
  );
}

/** Where "See more times" lands. The real thing is `ExpertAvailabilityCalendar`, untouched. */
function CalendarStandIn({ slots, preselect, suggestedBy, canGoBack, onBack, onPick }) {
  const days = [...new Set(slots.map((slot) => slot.day))];
  // The shipped `initialSelection`: the suggested time's DAY opens selected.
  const [day, setDay] = useState(
    preselect && days.includes(preselect.day) ? preselect.day : days[0]
  );
  const forDay = slots.filter((slot) => slot.day === day);

  return (
    <div>
      {canGoBack && (
        <button
          type="button"
          onClick={onBack}
          className="balo-text-btn balo-focus mb-2 inline-flex items-center gap-1 rounded-lg px-2.5 text-sm font-medium"
          style={{ height: 32, marginLeft: -10, color: C.brand }}
        >
          <ChevronLeft size={14} aria-hidden="true" /> Suggested times
        </button>
      )}
      <div data-standin="true" className="rounded-xl p-3" style={{ border: '1px dashed #C9D0DB' }}>
        <p className="mb-3 text-xs leading-relaxed" style={{ color: C.sub }}>
          <strong>ExpertAvailabilityCalendar</strong> (BAL-236), as shipped — month grid not drawn.
          It is passed the suggested time as its existing <code>initialSelection</code>, so that day
          opens selected and that time is marked.
        </p>
        <div className="mb-3 flex flex-wrap gap-1.5" role="group" aria-label="Day">
          {days.map((d) => (
            <button
              key={d}
              type="button"
              aria-pressed={d === day}
              onClick={() => setDay(d)}
              className="balo-focus rounded-full px-3 text-xs font-medium"
              style={{
                height: 32,
                background: d === day ? C.brand : '#fff',
                color: d === day ? '#fff' : C.text,
                border: `1px solid ${d === day ? C.brand : C.line}`,
              }}
            >
              {DAYS[d]} {d}
            </button>
          ))}
        </div>
        <p className="text-sm font-semibold" style={{ color: C.text }}>
          {dayAbs(day)}
        </p>
        <p className="mb-2 text-xs" style={{ color: C.sub }}>
          {forDay.length} time{forDay.length === 1 ? '' : 's'} available · {DURATION} min each
        </p>
        <div className="flex flex-col gap-1.5">
          {forDay.map((slot) => (
            <TimeRow
              key={slotId(slot)}
              slot={slot}
              suggested={Boolean(preselect) && sameSlot(slot, preselect)}
              checked={Boolean(preselect) && sameSlot(slot, preselect)}
              suggestedBy={suggestedBy}
              onPick={onPick}
            />
          ))}
        </div>
      </div>
    </div>
  );
}

/**
 * The dialog body. `answering.kind` is `'proposal'` (this ticket) or `'own_calendar_proposal'`
 * (BAL-659). Without `answering` the shipped dialog is unchanged and is not drawn here.
 */
function AnswerPicker({ booked, answering, slots, initialView, initialPicked, onTake, onKeep }) {
  const ownProposal = answering.kind === 'own_calendar_proposal';
  const offered = answering.options;
  // DECISION 3 — read against LIVE availability, so a gone time is said and never offered.
  const stillOpen = offered.filter((option) => slots.some((slot) => sameSlot(slot, option)));
  const gone = offered.filter((option) => !slots.some((slot) => sameSlot(slot, option)));
  const others = suggestTimes(slots, booked, offered);
  const nothingToList = stillOpen.length === 0 && others.length === 0;

  const [view, setView] = useState(nothingToList ? 'calendar' : initialView || 'suggested');
  const [picked, setPicked] = useState(initialPicked || null);
  const anchor = useRef(null);
  const back = useRef(null);
  const moved = useRef(false);

  // Focus follows the step (the shipped N14(b) rule): whatever was just activated unmounts.
  useEffect(() => {
    if (!moved.current) {
      moved.current = true;
      return;
    }
    const node = picked ? back.current : anchor.current;
    if (node) node.focus();
  }, [picked, view]);

  const suggestedBy = ownProposal ? 'the time you proposed' : `suggested by ${EXPERT.first}`;
  const isOffered = (slot) => offered.some((option) => sameSlot(option, slot));

  if (picked) {
    const takesSuggestion = isOffered(picked);
    let note = 'Same length, same link — nothing else about this consultation changes.';
    if (!ownProposal && !takesSuggestion) {
      note = `Same length, same link. This replaces ${EXPERT.first}’s suggested time. ${EXPERT.first} is told the new time.`;
    }
    return (
      <>
        <h3 className="mb-3 text-sm font-semibold" style={{ color: C.text }}>
          Confirm the new time
        </h3>
        <div
          className="mb-2 rounded-lg px-4 py-3"
          style={{ background: '#F7F8FA', border: `1px solid ${C.line}` }}
        >
          <p className="text-xs font-medium tracking-wide uppercase" style={{ color: C.sub }}>
            Currently
          </p>
          <p className="text-sm" style={{ color: C.text }}>
            {spanLabel(booked)} · {DURATION} min
          </p>
        </div>
        <div
          className="mb-4 rounded-lg px-4 py-3"
          style={{ background: C.brandSoft, border: `1px solid ${C.brandLine}` }}
        >
          <p className="text-xs font-medium tracking-wide uppercase" style={{ color: C.brand }}>
            Moving to
          </p>
          <p className="text-sm font-semibold" style={{ color: C.brand }}>
            {spanLabel(picked)} · {DURATION} min
          </p>
          {takesSuggestion && (
            <p className="mt-0.5 text-xs" style={{ color: C.sub }}>
              {ownProposal ? 'The time you proposed' : `${EXPERT.first}’s suggested time`}
            </p>
          )}
        </div>
        <p className="mb-4 text-sm leading-relaxed" style={{ color: C.sub }}>
          {note}
        </p>
        <div className="flex flex-wrap gap-2">
          <Btn ref={back} onClick={() => setPicked(null)}>
            Choose a different time
          </Btn>
          <Btn
            variant="primary"
            grow
            data-action="move"
            onClick={() => onTake(picked, takesSuggestion)}
          >
            Move consultation
          </Btn>
        </div>
        <div className="mt-4">
          <StandIn>
            {ownProposal && (
              <>
                <strong>Runs the shipped reschedule</strong> (
                <code>rescheduleConsultationAction</code>
                ), unchanged. There is no proposal row on this path (BAL-659).
              </>
            )}
            {!ownProposal && takesSuggestion && (
              <>
                <strong>Runs the shipped accept</strong> (
                <code>acceptRescheduleProposalAction</code>) for this option. Analytics:{' '}
                <code>outcome: 'accepted'</code> with <code>via: '{answering.via}'</code>.
              </>
            )}
            {!ownProposal && !takesSuggestion && (
              <>
                <strong>Runs the ONE new action</strong>: move the meeting under the client’s own
                reschedule authority and close the proposal as <code>declined</code>, in one
                transaction. The expert gets <code>booking.rescheduled</code> only. Analytics:{' '}
                <code>outcome: 'picked_other'</code> with <code>via: '{answering.via}'</code>.
              </>
            )}
          </StandIn>
        </div>
      </>
    );
  }

  let lead;
  if (ownProposal) {
    lead =
      'You proposed this time from your calendar. Confirm it, or pick another — same length, same link.';
  } else if (offered.length === 1) {
    lead = `${EXPERT.first} suggested a new time. Take it, or pick another — same length, same link.`;
  } else {
    lead = `${EXPERT.first} suggested some new times. Take one, or pick another — same length, same link.`;
  }
  let offeredLabel;
  if (ownProposal) offeredLabel = 'The time you proposed';
  else offeredLabel = `${EXPERT.first}’s suggested time${stillOpen.length === 1 ? '' : 's'}`;
  const goneSubject = ownProposal ? 'The time you proposed' : `${EXPERT.first}’s suggested time`;

  return (
    <>
      <p ref={anchor} tabIndex={-1} className="mb-1 text-sm outline-none" style={{ color: C.sub }}>
        Currently{' '}
        <span className="font-medium" style={{ color: C.text }}>
          {spanLabel(booked)}
        </span>{' '}
        <span className="whitespace-nowrap">· {DURATION} min</span>
      </p>
      <p className="mb-3 text-sm leading-relaxed" style={{ color: C.sub }}>
        {lead}
      </p>

      {/* DECISION 3 — said once, in order, above the list. Amber is for "changed since you
          were told", never for an error: nothing has failed. */}
      {gone.length > 0 && (
        <p
          data-gone="true"
          className="mb-3 rounded-lg px-3 py-2 text-sm leading-relaxed"
          style={{ background: C.warnSoft, border: `1px solid ${C.warnLine}`, color: C.warn }}
        >
          {goneSubject} — {gone.map(spanLabel).join('; ')} — {gone.length === 1 ? 'is' : 'are'} no
          longer free.
          {stillOpen.length === 0 ? ' Here are other times.' : ''}
        </p>
      )}

      {view === 'suggested' ? (
        <div>
          {stillOpen.length > 0 && (
            <div className="mb-3">
              <p className="mb-2 text-xs font-medium" style={{ color: C.sub }}>
                {offeredLabel}
              </p>
              <div className="flex flex-col gap-1.5">
                {stillOpen.map((slot, index) => (
                  <TimeRow
                    key={slotId(slot)}
                    slot={slot}
                    showDay
                    suggested
                    checked={stillOpen.length === 1}
                    suggestedBy={suggestedBy}
                    autoFocus={index === 0}
                    onPick={setPicked}
                  />
                ))}
              </div>
            </div>
          )}
          {others.length > 0 && (
            <>
              <p className="mb-2 text-xs font-medium" style={{ color: C.sub }}>
                Other times
              </p>
              <div className="flex flex-col gap-1.5">
                {others.map((slot) => (
                  <TimeRow key={slotId(slot)} slot={slot} showDay onPick={setPicked} />
                ))}
              </div>
            </>
          )}
          <button
            type="button"
            onClick={() => setView('calendar')}
            className="balo-tap balo-focus mt-2 w-full rounded-lg text-sm font-medium"
            style={{ height: 40, background: '#fff', border: `1px solid ${C.line}`, color: C.text }}
          >
            See more times
          </button>
        </div>
      ) : (
        <CalendarStandIn
          slots={slots}
          preselect={stillOpen[0] || null}
          suggestedBy={suggestedBy}
          canGoBack={!nothingToList}
          onBack={() => setView('suggested')}
          onPick={setPicked}
        />
      )}

      {/* DECISION 8 — the third answer, without closing anything. Not on BAL-659's path:
          there is no proposal to decline, and closing the dialog already keeps the time. */}
      {!ownProposal && (
        <div className="mt-3 flex justify-center">
          <Btn variant="text" data-action="keep" onClick={onKeep}>
            Keep my original time
          </Btn>
        </div>
      )}
    </>
  );
}

/** Desktop `Dialog` / phone bottom `Sheet`, as `RescheduleDialog` already does. */
function Modal({ title, compact, onClose, children }) {
  const panel = useRef(null);

  useEffect(() => {
    const node = panel.current;
    const target = node ? node.querySelector('[data-autofocus]') : null;
    if (target || node) (target || node).focus();
    const onKey = (event) => {
      if (event.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
    // Mount-only: the dialog is re-mounted per target, so `onClose` cannot go stale.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <div
      className="balo-scrim flex justify-center"
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 50,
        background: 'rgba(11,14,19,0.45)',
        alignItems: compact ? 'flex-end' : 'flex-start',
        padding: compact ? 0 : 16,
        paddingTop: compact ? 0 : '8vh',
      }}
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div
        ref={panel}
        role="dialog"
        aria-modal="true"
        aria-labelledby="balo-dialog-title"
        tabIndex={-1}
        className={`w-full px-5 py-4 outline-none ${compact ? 'balo-sheet' : ''}`}
        style={{
          maxWidth: compact ? 360 : 560,
          maxHeight: compact ? '94vh' : '85vh',
          overflowY: 'auto',
          borderRadius: compact ? '16px 16px 0 0' : 24,
          background: C.card,
          border: `1px solid ${C.line}`,
          boxShadow: '0 1px 2px rgba(16,20,28,0.04), 0 24px 60px rgba(16,20,28,0.18)',
        }}
      >
        <div className="mb-3 flex items-start justify-between gap-3">
          <h2 id="balo-dialog-title" className="text-base font-semibold" style={{ color: C.text }}>
            {title}
          </h2>
          <button
            type="button"
            aria-label="Close"
            onClick={onClose}
            className="balo-close balo-focus flex shrink-0 items-center justify-center rounded-lg"
            style={{ width: 28, height: 28 }}
          >
            <X size={16} aria-hidden="true" />
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}

/* ── the two emails that land in this picker ──────────────────────────────────────────── */

/**
 * `reschedule-proposal-sent` (shipped) with its ONE change — the CTA — and BAL-659's
 * "proposed time received" email, which is new and belongs to that ticket.
 */
function EmailStandIn({ kind, options, booked, onOpen }) {
  const proposal = kind === 'proposal';
  const timesPhrase = options.length === 1 ? 'another time' : 'a few other times';
  return (
    <div className="flex w-full flex-col gap-3" style={{ maxWidth: 560 }}>
      <div
        className="rounded-2xl px-6 py-5"
        style={{ background: C.card, border: `1px solid ${C.line}` }}
      >
        <div className="mb-4 flex items-center gap-2 text-xs" style={{ color: C.sub }}>
          <Mail size={14} aria-hidden="true" />
          {proposal
            ? `Subject: ${EXPERT.person} suggested a new time`
            : 'Subject: Confirm your new consultation time'}
        </div>
        <span
          className="rounded-full px-2 py-0.5 text-xs font-medium"
          style={{ background: C.brandSoft, color: C.brand, border: `1px solid ${C.brandLine}` }}
        >
          {proposal ? 'New time suggested' : 'Not moved yet'}
        </span>
        <h2 className="mt-3 text-lg font-semibold" style={{ color: C.text }}>
          {proposal ? 'A new time was suggested' : 'You asked to move your call'}
        </h2>
        <p className="mt-1 text-sm" style={{ color: C.sub }}>
          {proposal
            ? 'Pick a time that works, or keep your original booking.'
            : 'Confirm it in Balo, or pick another time.'}
        </p>
        <div className="mt-4 flex flex-col gap-2 text-sm leading-relaxed" style={{ color: C.text }}>
          <p>Hi {CLIENT.first},</p>
          {proposal ? (
            <>
              <p>
                {EXPERT.person} suggested {timesPhrase} for your consultation on {CASE_TITLE},
                currently set for {spanLabel(booked)} ({DURATION} min).
              </p>
              <p>
                Other times that work for {EXPERT.first}: {options.map(spanLabel).join(' · ')}.
              </p>
              <p>
                Pick one that suits, or keep your original time — no rush, and if it’s not answered
                your original time simply stands.
              </p>
            </>
          ) : (
            <>
              <p>
                You proposed {spanLabel(options[0])} from your calendar for your consultation on{' '}
                {CASE_TITLE}.
              </p>
              <p>
                Your call is still booked for {spanLabel(booked)} ({DURATION} min). It moves when
                you confirm the new time in Balo.
              </p>
            </>
          )}
        </div>
        <button
          type="button"
          data-action="email-cta"
          onClick={onOpen}
          className="balo-focus mt-5 inline-flex items-center gap-2 rounded-lg px-4 text-sm font-medium"
          style={{ height: 40, background: C.brand, color: '#fff' }}
        >
          {proposal ? 'Choose a time' : 'Confirm new time'}
          <ArrowRight size={14} aria-hidden="true" />
        </button>
      </div>
      <StandIn>
        {proposal ? (
          <>
            <strong>One change to the shipped email</strong>: the CTA was “View case →” to the bare
            case URL. It now reads “Choose a time →” and adds{' '}
            <code>?proposal={'{proposalId}'}</code>, which opens the picker (decision 9). Body copy
            is as shipped.
          </>
        ) : (
          <>
            <strong>BAL-659’s email, not this ticket’s.</strong> Drawn to show the picker’s second
            caller. Its link opens the same dialog with{' '}
            <code>answering.kind === 'own_calendar_proposal'</code> (decision 10).
          </>
        )}
      </StandIn>
    </div>
  );
}

/* ── the page ─────────────────────────────────────────────────────────────────────────── */

const OUTCOME_NOTES = {
  accepted: {
    title: 'Accepted',
    body: `The shipped accept. The meeting moved, and ${EXPERT.first} gets the existing booking.rescheduled message.`,
  },
  picked_other: {
    title: 'Picked another time',
    body: `The new action. The meeting moved to the client’s pick and the proposal closed as declined in the same transaction. ${EXPERT.first} gets ONE message — booking.rescheduled — and no reschedule_proposal.declined.`,
  },
  declined: {
    title: 'Kept the original time',
    body: `The shipped decline. Nothing moved, and ${EXPERT.first} gets the existing reschedule_proposal.declined message.`,
  },
  own_moved: {
    title: 'Confirmed from a calendar reply',
    body: `The shipped reschedule, opened from BAL-659’s confirm link. ${EXPERT.first} gets the existing booking.rescheduled message.`,
  },
};

/**
 * `initial` deep-links a state — `{ lens, options, entry, taken, width, stage, dialog, view,
 * picked }` — so every combination can be rendered and checked without clicking. It has no
 * product meaning.
 */
export default function App({ initial = {} }) {
  const [lens, setLens] = useState(initial.lens || 'client');
  const [optionSet, setOptionSet] = useState(initial.options || 'one');
  const [entry, setEntry] = useState(initial.entry || 'case');
  const [taken, setTaken] = useState(initial.taken || 'free');
  const [width, setWidth] = useState(initial.width || 'wide');
  const [stage, setStage] = useState(
    initial.stage || ((initial.entry || 'case') === 'case' ? 'page' : 'email')
  );
  const [booked, setBooked] = useState(BOOKED);
  const [outcome, setOutcome] = useState(null);
  const [deadIds, setDeadIds] = useState([]);
  const [selectedId, setSelectedId] = useState(null);
  const [dialog, setDialog] = useState(initial.dialog || null);
  const [toast, setToast] = useState(null);
  const heading = useRef(null);

  useEffect(() => {
    if (!toast) return undefined;
    const timer = setTimeout(() => setToast(null), 4200);
    return () => clearTimeout(timer);
  }, [toast]);

  const compact = width === 'narrow';
  const ownProposal = entry === 'reply';
  // BAL-659's path always carries exactly one time: the one the client proposed.
  const options = ownProposal ? OPTION_SETS.one : OPTION_SETS[optionSet];
  const slots = liveAvailability(taken);
  const pending = outcome === null;

  const reset = (next = {}) => {
    const nextEntry = next.entry || entry;
    setStage(nextEntry === 'case' ? 'page' : 'email');
    setBooked(BOOKED);
    setOutcome(null);
    setDeadIds([]);
    setSelectedId(null);
    setDialog(null);
    setToast(null);
  };

  const finish = (result, slot) => {
    if (slot) setBooked({ ...booked, day: slot.day, startMin: slot.startMin });
    setOutcome(result);
    setDialog(null);
    setToast(
      slot
        ? { title: 'Consultation moved', body: `New time: ${spanLabel(slot)}` }
        : { title: 'Your original time stands.', body: null }
    );
    requestAnimationFrame(() => {
      if (heading.current) heading.current.focus();
    });
  };

  // The shipped slot-lost path: Accept fails, the option is marked dead LOCALLY, and the toast
  // now names the way out.
  const acceptOnCard = (id) => {
    const option = options.find((candidate) => slotId(candidate) === id);
    if (!option) return;
    if (!slots.some((slot) => sameSlot(slot, option))) {
      const nextDead = [...deadIds, id];
      const stillLive = options.filter((candidate) => !nextDead.includes(slotId(candidate)));
      setDeadIds(nextDead);
      setSelectedId(null);
      setToast({
        title: 'That time was just taken.',
        body:
          stillLive.length > 0
            ? `${EXPERT.first}’s other suggested times are still open — pick one, pick another time, or keep your original time.`
            : 'Pick another time, or keep your original one.',
        tone: 'warn',
      });
      return;
    }
    finish('accepted', option);
  };

  const answering = ownProposal
    ? { kind: 'own_calendar_proposal', options }
    : { kind: 'proposal', options, via: dialog ? dialog.via : 'picker' };

  return (
    <div
      className="flex w-full flex-col items-center gap-4 p-4"
      style={{
        background: C.bg,
        minHeight: '100vh',
        fontFamily: 'ui-sans-serif, system-ui, -apple-system, Segoe UI, Roboto, sans-serif',
      }}
    >
      <style>{CSS}</style>

      <div
        className="flex flex-wrap items-center gap-x-5 gap-y-2 rounded-xl px-3 py-2.5"
        style={{ background: C.ink }}
      >
        <Ctl label="Lens">
          <Seg
            value={lens}
            onChange={(next) => {
              setLens(next);
              setDialog(null);
            }}
            options={[
              { value: 'client', label: 'Client' },
              { value: 'expert', label: 'Expert' },
            ]}
          />
        </Ctl>
        <Ctl label="Suggested">
          <Seg
            value={optionSet}
            onChange={(next) => {
              setOptionSet(next);
              reset();
            }}
            options={[
              { value: 'one', label: 'One time' },
              { value: 'three', label: 'Three' },
            ]}
          />
        </Ctl>
        <Ctl label="Entry">
          <Seg
            value={entry}
            onChange={(next) => {
              setEntry(next);
              reset({ entry: next });
            }}
            options={[
              { value: 'case', label: 'Case page' },
              { value: 'email', label: 'Email link' },
              { value: 'reply', label: 'Calendar reply' },
            ]}
          />
        </Ctl>
        <Ctl label="Thu 2:15 pm">
          <Seg
            value={taken}
            onChange={(next) => {
              setTaken(next);
              reset();
            }}
            options={[
              { value: 'free', label: 'Still free' },
              { value: 'taken', label: 'Taken' },
            ]}
          />
        </Ctl>
        <Ctl label="Column">
          <Seg
            value={width}
            onChange={setWidth}
            options={[
              { value: 'wide', label: 'Wide' },
              { value: 'narrow', label: 'Narrow' },
            ]}
          />
        </Ctl>
        <button
          type="button"
          onClick={() => reset()}
          className="inline-flex items-center gap-1.5 rounded-md px-2 py-1 text-xs font-medium"
          style={{ color: '#9AA2B0' }}
        >
          <RotateCcw size={12} aria-hidden="true" /> Reset
        </button>
      </div>

      {stage === 'email' && lens === 'client' ? (
        <EmailStandIn
          kind={ownProposal ? 'reply' : 'proposal'}
          options={options}
          booked={booked}
          onOpen={() => {
            setStage('page');
            setDialog({ via: ownProposal ? 'calendar_reply' : 'email_link' });
          }}
        />
      ) : (
        <div className="flex w-full flex-col gap-3" style={{ maxWidth: compact ? 360 : 720 }}>
          <h1
            ref={heading}
            tabIndex={-1}
            className="text-sm font-semibold outline-none"
            style={{ color: C.text }}
          >
            {CASE_TITLE}
          </h1>

          {pending && !ownProposal ? (
            <ProposalNudge optionCount={options.length} />
          ) : (
            <Placeholder>
              Upcoming nudge — unchanged, not drawn. Next consultation · {startLabel(booked)}.
              {pending && ownProposal
                ? ' No proposal exists on this path: the client proposed the time themself.'
                : ' With no proposal live, Reschedule is back on the nudge and on the row.'}
            </Placeholder>
          )}

          {pending && !ownProposal && lens === 'client' && (
            <ProposalCard
              booked={booked}
              options={options}
              deadIds={deadIds}
              selectedId={selectedId}
              compact={compact}
              onSelect={setSelectedId}
              onAccept={acceptOnCard}
              onPickAnother={() => setDialog({ via: 'picker' })}
              onKeep={() => finish('declined', null)}
            />
          )}
          {pending && !ownProposal && lens === 'expert' && (
            <>
              <ExpertCard booked={booked} options={options} />
              <StandIn>
                <strong>Expert lens — unchanged.</strong> If the client picks another time this card
                unmounts on the next refresh and the expert receives the existing{' '}
                <code>booking.rescheduled</code> message, nothing else.
              </StandIn>
            </>
          )}

          {outcome && (
            <StandIn>
              <strong>{OUTCOME_NOTES[outcome].title}.</strong> {OUTCOME_NOTES[outcome].body}
            </StandIn>
          )}

          <Placeholder>
            Consultations card — unchanged, not drawn.
            {pending && !ownProposal && (
              <>
                {' '}
                While the proposal is live this row has no Reschedule in its menu (
                <code>canMove</code>); the card above is the only door, which is why it now carries
                all three answers.
              </>
            )}
          </Placeholder>
        </div>
      )}

      {dialog && lens === 'client' && stage === 'page' && pending && (
        <Modal title="Reschedule consultation" compact={compact} onClose={() => setDialog(null)}>
          <AnswerPicker
            booked={booked}
            answering={answering}
            slots={slots}
            initialView={initial.view}
            initialPicked={initial.picked}
            onKeep={() => finish('declined', null)}
            onTake={(slot, takesSuggestion) => {
              if (ownProposal) finish('own_moved', slot);
              else finish(takesSuggestion ? 'accepted' : 'picked_other', slot);
            }}
          />
        </Modal>
      )}

      {toast && (
        <div
          role="status"
          aria-live="polite"
          className="balo-toast flex items-start gap-2.5 rounded-xl px-4 py-3"
          style={{
            position: 'fixed',
            right: 20,
            bottom: 20,
            zIndex: 60,
            maxWidth: 320,
            background: '#fff',
            border: `1px solid ${C.line}`,
            boxShadow: '0 12px 32px rgba(16,20,28,0.14)',
          }}
        >
          <span
            className="mt-0.5 flex shrink-0 items-center justify-center rounded-full"
            style={{ width: 16, height: 16, background: toast.tone === 'warn' ? C.warn : C.good }}
          >
            {toast.tone === 'warn' ? (
              <Clock size={10} color="#fff" strokeWidth={3} aria-hidden="true" />
            ) : (
              <Check size={10} color="#fff" strokeWidth={3} aria-hidden="true" />
            )}
          </span>
          <div>
            <p className="text-sm font-medium" style={{ color: C.text }}>
              {toast.title}
            </p>
            {toast.body && (
              <p className="mt-0.5 text-xs leading-relaxed" style={{ color: C.sub }}>
                {toast.body}
              </p>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
