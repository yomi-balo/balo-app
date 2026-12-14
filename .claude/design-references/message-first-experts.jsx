/**
 * message-first-experts.jsx — message-first experts at the Balo 2.0 launch
 *
 * Design reference. Destination: .claude/design-references/message-first-experts.jsx
 *
 * A PATCH across five surfaces. Everything not shown here stands as it is in the code:
 *   - Search results    components/search/results-grid.tsx (+ expert-search-page.jsx)
 *   - Expert card       components/expert/expert-card.tsx — availability pill + primary CTA only
 *   - Profile booking   experts/[username]/_components/booking-card.tsx, plus a message composer
 *   - Case surface      cases/[engagementId]/_components/case-surface.tsx — the zero-call case
 *   - EOI entry         components/balo/project-request/eoi-entry.tsx — calendar step at submit
 *   - Call now          the call room's confirm, calling and end states (call-now-dialog.tsx,
 *                       components/balo/meetings/call-now-ended-card.tsx), the missed-call notice
 *                       (components/balo/call-toast) and the expert's missed-call nudge on the case
 * plus the expert's "new message" and "missed call" emails, Balo's emails and admin alert, and the
 * client's "you can now book" notice.
 *
 * WHY
 *   Bubble's calendar connections can't move to 2.0 (the tokens belong to Bubble's calendar
 *   provider), so on day one no expert would pass the search gate. Rather than hold launch or
 *   drop paid calls, being findable and being bookable come apart: every approved expert shows
 *   in search, a client can always message, and a calendar is asked for where there is a reason
 *   for it — when an expert expresses interest in a project request.
 *
 * DECIDED (Yomi, 2026-12-13)
 *   1. Approved experts appear in search without a connected calendar and without having signed
 *      in to 2.0.
 *   2. Every profile offers Message. Book a call appears only for a bookable expert.
 *   3. A first message opens a CASE with no consultations. The thread lives in the case and can
 *      become a call (booked in the case) or a project (Convert to project, BAL-589).
 *   4. The client is told the expert usually replies within 2 hours — COPY.replyWithin, ONE
 *      constant, used on every surface (profile, case, Call now). Nothing tells the client that
 *      Balo chases behind the scenes.
 *   5. Balo is alerted when a client first messages an expert, and follows up by hand. No second
 *      "no reply after X hours" alert for now.
 *   6. The expert's email links through first sign-in straight to the case.
 *   7. Submitting an EOI needs the expert to be BOOKABLE (decision 12). For migrated experts that
 *      means a verified mobile and a connected calendar, since their availability came across.
 *      The expert reads the request freely; both steps appear inline in the EOI card, at submit.
 *   8. With a timeframe filter on, search shows experts free in that window first, then everyone
 *      else who matches, in a second section (like a shop's near matches).
 *   9. Experts on projects already in progress get a manual email asking them to connect a
 *      calendar. Not built.
 *  10. Payout details block nothing — not search, not booking, not an EOI. Experts earn on the
 *      platform without them and are nudged for them when a payout falls due.
 *  11. Bubble experts' weekly availability rules come across in the migration, so for them a
 *      calendar is the only thing between searchable and bookable.
 *  12. A verified mobile number is part of being BOOKABLE: no "Book a call" and no EOI without
 *      one, because calls are when the waiting-room SMS (ADR-1058) matters. It does not affect
 *      search. Wherever a calendar is connected (EOI, the case strip, Settings) the phone field
 *      sits beside it, shown straight away with no "Add number" click; once a code is sent, the
 *      code entry replaces the field in place.
 *
 * DECIDED — CALL NOW WHEN THE EXPERT DOESN'T ANSWER (Yomi, 2026-12-13)
 *   Call now (ADR-1058) is mostly used mid-conversation on a case: the expert says "just call me"
 *   instead of making the client book. On day one many experts have no verified mobile, so a ring
 *   may reach nobody. These keep the call honest without making it a different feature:
 *  13. Every call rings the same way, for every expert. The client is never told HOW the expert
 *      is reached (app, text) and is never told "nothing is charged" — nobody expects a charge
 *      for a call that didn't happen.
 *  14. A call that goes unanswered, or that the expert declines, ends on "Leave {First} a
 *      message". The message posts to the case conversation as the client's own message.
 *  15. A missed call is never answered with another call. The expert's notice, email and nudge
 *      offer Reply, plus "Set up bookings" (not bookable) or "Ask to book" (bookable). Their own
 *      Call now on the case stays (either side may call); it is just never suggested here.
 *  16. When an expert becomes bookable, the client on each open case with nothing booked (a
 *      missed call, or a case opened by message) is told "You can now book a call with {First}".
 *  17. Balo is emailed for every client call to an expert that goes unanswered, and the follow-up
 *      alert (decision 5) opens for it, tagged "Tried to call".
 *
 * IMPLEMENTATION NOTES (checked against main @ 2d8ab78)
 *   SEARCHABILITY. `experts.searchable` is `deriveExpertChecklist().allComplete` over SIX items
 *     (packages/shared/src/experts/checklist.ts: profile, phone, rate, calendar, availability,
 *     payouts). Dropping only `calendar` leaves migrated experts unsearchable: they have no
 *     Airwallex payout details and most likely no verified 2.0 phone.
 *     Decided shape: keep the six items as the settings-page vocabulary (D11, notification
 *     payload, analytics) and derive TWO flags from them — `searchable` (profile && rate, plus
 *     the existing deleted/departed holds) and `bookable` (searchable && calendar &&
 *     availability && verified phone). `payouts` feeds neither flag (decision 10); `phone` feeds
 *     `bookable` only (decision 12). A new 2.0 expert with no weekly rules gets a third inline
 *     step at EOI, "Set your weekly availability", linking to the schedule editor.
 *     expert-searchability-lost/-restored then follow `searchable` only; a calendar break flips
 *     `bookable`, whose notice is the existing reconnect email. ADR amendment to BAL-414 §B/D1.
 *   PAYOUT NUDGE. Earnings accrue with or without payout details. When a payout falls due (the
 *     monthly run on the 5th business day, or an admin-triggered early payout) and the expert has
 *     no Airwallex details, that expert's payout is held and they get an email asking for them,
 *     with the amount waiting; it repeats as an ADR-1060 reminder sequence until details land,
 *     and the held payout goes out on the next run after that. The run's admin view lists held
 *     payouts. Lives with the payouts work, not in this file's UI.
 *   SEARCH. The API returns `bookable` on each card. A timeframe becomes a PARTITION, not a
 *     filter: one ordered result set — (bookable AND next slot inside the window) first, then
 *     bookable-later by next slot, then not-bookable by best match — and the page draws a
 *     section heading where the partition flips. Pagination carries on across the boundary
 *     (a page that starts mid-section repeats the heading). With no timeframe: one list by best
 *     match; bookability does not change rank. Sort "Soonest" puts not-bookable last.
 *   CARD. The availability pill shows only when there is a real time to show. With
 *     `bookable: false` there is no pill (the Message CTA already says how to reach them) and the
 *     primary CTA is Message. A bookable expert with no slot also shows no pill: the slot covers
 *     only the 14-day advertise window, and Book a call opens a calendar that handles an empty
 *     window. The secondary CTA (View profile / Request a quote) stays.
 *   PROFILE. `BookingCard` gains `bookable`. Bookable: unchanged. Not bookable: Message is the
 *     primary, with the reply line under it, and "Send a message first" drops (it would repeat
 *     the button). The paused state is unchanged. `onMessage` is BAL-255's "Coming soon" stub
 *     today; this gives it a concrete flow: composer -> create case -> land on the case.
 *     Signed out: Message opens sign-in and the intent survives it, the way Book's does in
 *     expert-profile-client.tsx.
 *   WHERE THE THREAD LIVES. NOT a new `direct` conversation context — enums.ts defers `direct`
 *     to BAL-255 because (company, expert_profile) is a pair and `context_id` is one uuid. The
 *     message creates a `case_engagements` row (title = "What do you need help with?",
 *     description = the message) and posts the message to the case thread (post-case-message
 *     already exists). That sidesteps the pair-anchor problem. Re-scope BAL-255 to this.
 *     Cases are only created by booking today (BAL-400), so this needs a create-case path with
 *     NO consultation and NO credit hold, and the case view has to handle zero consultations:
 *     two new nudge kinds (`awaiting_reply` for the client, `reply_needed` for the expert) and
 *     the Consultations card hidden until the first call.
 *   BALO ALERT. An admin-alert kind with a finder, e.g. `case.awaiting_expert_reply` (group
 *     marketplace, cadence 1m, closes: "Closes itself once the expert replies", target = the
 *     case). It lands on the admin home with the first message and clears itself on the reply,
 *     so the team has a follow-up list without a second alert to build. Plus an admin email when
 *     it opens. The notification engine has no Slack channel today (email, SMS, in-app only).
 *   EXPERT EMAIL. CTA = the case URL. Verify `returnTo` survives WorkOS first sign-in for a
 *     migrated account with no password (email code): the expert must land in the case, not on
 *     the dashboard.
 *   EOI REQUIREMENTS. Calendar connect navigates the SAME tab to Google/Microsoft
 *     (calendar-connections-section.tsx sets `location.href = connectUrl`), and the callback
 *     sends the browser back to Settings (apps/api/src/routes/calendar/auth.ts ->
 *     `ctx.settingsPath`). EoiEntry keeps the pitch in React state only, so today the expert
 *     would land on Settings and lose what they typed. Two changes:
 *       - `returnTo` carried in the signed OAuth state, allow-listed to /projects/[requestId]
 *         and /cases/[engagementId], so the callback lands back on the request.
 *       - The EOI draft autosaves as it is typed (sessionStorage keyed by request id; cleared
 *         on send) and EoiEntry restores it on mount. sessionStorage belongs to the tab, so it
 *         survives the round trip to Google/Microsoft and an accidental refresh.
 *     Same tab, not a popup or new tab: the connect URL comes from an async server action, so a
 *     window opened after it is popup-blocked, a new tab is clumsy on mobile, and the original
 *     tab would need a message back from the callback to know it worked.
 *     The phone step sits above the calendar step because it completes in place; verifying first
 *     means nothing typed is lost to the redirect. submit-eoi.ts enforces `bookable` too — the API
 *     layer enforces, the UI explains. An agency admin covering a teammate cannot verify the
 *     teammate's phone or connect their calendar: Send stays disabled with the reason.
 *   CALL NOW COPY. In-product strings live in apps/web/src/lib/call-now/call-now-copy.ts, which
 *     mirrors call-now.jsx's COPY (updated in the same PR as this file). The confirm reads the
 *     same online or offline: "You'll wait in the call room while we contact {First}." Offline AND
 *     bookable keeps today's book-first buttons with one line, "{First} may not be free right now."
 *     Offline and not bookable now reads like online (today's `anyway_first` arm goes). The
 *     calling screen drops "We've texted" / "We've let {First} know" and the charge line. Ring
 *     windows are unchanged (45 s; 120 s when a text went). Every "nothing is charged" / "nothing
 *     was counted or charged" goes, on both sides, EXCEPT the after-top-up toast, where credit
 *     has just moved.
 *   THE MESSAGE BOX. CallNowEndedCard gains "Leave {First} a message" for the client caller on
 *     both outcomes. Send posts through the case's post-case-message path as the client — the
 *     client's own words, so no new message type and no migration. The expert's missed-call email
 *     (scheduling/call-missed.ts) then goes AT ONCE with the message in it: cancel the pending
 *     10-minute promise by its key and publish. case-conversation-notify.ts must not also send its
 *     new-message email for that message. With no message, the 10-minute folded email stands.
 *   MISSED-CALL NOTICE. call-toast-copy.ts `callBack`: the expert lens shows Reply (opens the case
 *     at the composer); the client lens keeps Call back, since a client calling an expert is the
 *     direction Call now exists for. The missed-call email's expert arm (call-missed.tsx) loses
 *     "Nothing was counted or charged. Open the case to call back." and gains the Reply line, the
 *     client's message, and the "Balo has moved" block for experts not yet signed in (the BAL-705
 *     check: legacy_bubble_id set, last_active_at null). Its subject names the person, "@ Company".
 *   MISSED-CALL NUDGE. New nudge kind `missed_call`, expert lens. Opens on the latest client ->
 *     expert ring that ended `unanswered` with no expert message, booking or connected call after
 *     it; clears on any of those. Read from meeting_rings; no migration. A declined ring opens
 *     nothing: the expert chose "Not now" and knows. "Set up bookings" opens BAL-706's steps on
 *     the case; "Ask to book" fills the composer with an editable line the expert sends.
 *   BOOKABLE NOW. When `bookable` flips to true (BAL-704's reconcile), publish one event per open
 *     case with this expert that has no upcoming booking and either an unanswered client ring or
 *     an opening by message. Recipient: the client who placed the call or sent the message.
 *     In-app and email. Once per case per flip.
 *   BALO, ON A MISSED CALL. An admin email on every `call.no_answer` whose caller side is client.
 *     The BAL-705 finder `case.awaiting_expert_reply` also opens on such a ring when nothing from
 *     the expert follows it (message, booking or connected call), tagged "Tried to call".
 *   NOTIFICATION INVENTORY. New rows: client -> expert first message (expert email; admin email;
 *     admin alert). The case-thread reply notifications already exist. Call now: the missed-call
 *     email's new immediate path, the admin missed-call email, and the client's "bookable now"
 *     in-app item and email.
 *
 * WHAT EACH TICKET BUILDS (proposed)
 *   1. Searchable vs bookable — the checklist split, ADR amendment, flag backfill, notices.
 *      Payouts leave the gate; phone moves from searchable to bookable.
 *   1b. Payout-details nudge at payout time — held payout, email, reminder sequence (payouts
 *      project).
 *   2. Search — `bookable` on cards, Message CTA and pill, timeframe partition with headings.
 *   3. Message-first case — profile composer, case without a consultation, zero-call case
 *      states, BookingCard's bookable states. Supersedes BAL-255's direct-message scope.
 *   4. First-message notifications — expert email with the sign-in deep link, the admin alert
 *      kind and its email.
 *   5. Becoming bookable inline — phone verification (PhoneVerificationFlow, compact inline
 *      variant) and calendar connect with `returnTo`, at EOI and on the case strip (and the same
 *      pair in Settings); EOI draft autosave/restore; submit-eoi.ts enforcing `bookable`.
 *   6. Missed Call now calls — the copy changes, the message box on the end card, the missed-call
 *      email and notice for experts, the `missed_call` nudge, Balo's email and alert, and the
 *      client's "you can now book" notice. After 3 and 5 (BAL-705, BAL-706).
 *
 * REUSE (do not rebuild)
 *   ExpertCard, ResultsGrid -> components/expert, components/search
 *   BookingCard -> experts/[username]/_components/booking-card.tsx
 *   CaseNudge, CaseConversationPanel, CasePartyCard, CaseFilesCard -> cases/[engagementId]
 *   EoiEntry, RequestCard, RichTextEditor -> components/balo/project-request, rich-text-editor
 *   CalendarAddMenu -> expert/settings/_components/calendar-add-menu.tsx (provider buttons)
 *   GoogleIcon, MicrosoftIcon -> expert/settings/_components/calendar-provider-icons.tsx. EVERY
 *     Google or Microsoft button carries its official logo from there. The marks drawn in this
 *     file are neutral stand-ins, not the logos — do not copy them.
 *   Email: email-shell-v2 (option B). Admin alert row: admin-home.jsx's alert list.
 *   Call room: CallNowDialog, CallNowEndedCard, CallToast -> as listed above. The dark room drawn
 *     here is a stand-in for the call room's own shell (call-now.jsx R tokens).
 *
 * COPY: gender-neutral. Prospective copy names the company or agency; retrospective copy names
 * the person, with "@ Company" on first mention. Fee concealment holds. No gradients; cards are
 * flat. Disabled controls always carry their reason beside them.
 *
 * COLOURS are the real apps/web/src/app/globals.css tokens (light and dark). Font is Geist.
 * Review links: the harness reads ?screen=search|profile|case|call|eoi|email|admin and the
 * toggles (bookable, lens, replied, missed, first, calendar, viewer, phone, signedin, timeframe,
 * window, side, step, online, email).
 */

import { useEffect, useMemo, useRef, useState } from 'react';

// ── Copy ─────────────────────────────────────────────────────────────────────────────────────
// ONE constant for the reply promise (Yomi, 2026-12-13). If it becomes "within a business day",
// this line is the whole change.
const COPY = {
  replyWithin: 'within 2 hours',
};

const replyLine = (expert) => `${expert.first} usually replies ${COPY.replyWithin}`;

// Call now strings this patch changes (Yomi, 2026-12-13). The client is never told HOW the expert
// is reached, and never told "nothing is charged". call-now.jsx's COPY carries the same strings.
const CALL = {
  confirmTitle: (n) => `Call ${n} now?`,
  confirmBody: (n) => `You'll wait in the call room while we contact ${n}.`,
  mayNotBeFree: (n) => `${n} may not be free right now.`,
  terms: (rate) =>
    `From A$${rate.toFixed(2)}/min · 15-minute minimum. The timer starts when you're both in.`,
  callingTitle: (n) => `Calling ${n}`,
  callingBody: (n) => `Stay on this page. The call opens here when ${n} answers.`,
  ringRemaining: (s) => `We'll keep trying for ${s} more seconds.`,
  noAnswerTitle: (n) => `No answer from ${n}`,
  noAnswerBody: (expert) =>
    `${expert.first} has been contacted and usually replies ${COPY.replyWithin}.`,
  declinedTitle: (n) => `${n} can't talk right now`,
  declinedBody: (expert) => `${replyLine(expert)}.`,
  leaveLabel: (n) => `Leave ${n} a message`,
  leavePlaceholder: 'What did you want to talk about?',
  sent: (n) => `Message sent to ${n}.`,
  missedTitle: (who) => `You missed a call from ${who}`,
  missedBody: (time) => `They tried to reach you at ${time}.`,
  askToBook: "Sorry I missed your call. Book a time that suits you and I'll be there.",
  bookableNowTitle: (n) => `You can now book a call with ${n}`,
};

const MISSED_AT = '3:42 pm';
const VOICEMAIL =
  "Tried you just now. I'm at my desk until 4 if you get a minute, otherwise happy to book a time.";

// ── Styles ───────────────────────────────────────────────────────────────────────────────────
const CSS = `
@import url('https://fonts.googleapis.com/css2?family=Geist:wght@400;500;600;700&family=Geist+Mono:wght@500;600&display=swap');

.mf-root {
  --background: oklch(1 0 0);
  --foreground: oklch(0.206 0.039 265.5);
  --card: oklch(1 0 0);
  --primary: oklch(0.552 0.228 260.9);
  --primary-foreground: oklch(1 0 0);
  --muted: oklch(0.968 0.007 247.9);
  --muted-foreground: oklch(0.556 0.04 256.8);
  --border: oklch(0.926 0.013 255);
  --success: oklch(0.623 0.169 149.2);
  --success-strong: oklch(0.48 0.169 149.2);
  --warning: oklch(0.77 0.165 70.6);
  --warning-strong: oklch(0.48 0.165 70.6);
  --destructive-strong: oklch(0.5 0.208 25.4);
  --purple-600: oklch(0.558 0.288 302.321);
  --page: oklch(0.985 0.003 247.9);
  --menu-shadow: 0 10px 30px rgb(15 23 41 / 0.12), 0 2px 6px rgb(15 23 41 / 0.06);

  font-family: 'Geist', ui-sans-serif, system-ui, -apple-system, 'Segoe UI', sans-serif;
  color: var(--foreground);
  background: var(--page);
  min-height: 100vh;
  font-size: 14px;
  line-height: 1.5;
  -webkit-font-smoothing: antialiased;
}
@media (prefers-color-scheme: dark) {
  .mf-root {
    --background: oklch(0.147 0.019 264.6);
    --foreground: oklch(0.984 0.003 247.9);
    --card: oklch(0.177 0.029 265.8);
    --primary: oklch(0.626 0.186 259.6);
    --muted: oklch(0.275 0.036 259.7);
    --muted-foreground: oklch(0.71 0.035 256.8);
    --border: oklch(0.275 0.036 259.7);
    --success: oklch(0.72 0.192 149.5);
    --success-strong: oklch(0.72 0.192 149.5);
    --warning-strong: oklch(0.77 0.165 70.6);
    --destructive-strong: oklch(0.72 0.17 22);
    --page: oklch(0.147 0.019 264.6);
    --menu-shadow: 0 10px 30px rgb(0 0 0 / 0.5);
  }
}
.mf-root *, .mf-root *::before, .mf-root *::after { box-sizing: border-box; }
.mf-root :where(button, input, textarea) { font: inherit; color: inherit; }
.mf-root :where(button) { cursor: pointer; }
.mf-root :where(button:disabled) { cursor: not-allowed; }
.mf-root :focus-visible { outline: 2px solid var(--primary); outline-offset: 2px; }
.mf-root :where(p, h1, h2, h3) { margin: 0; }
@media (prefers-reduced-motion: reduce) {
  .mf-root *, .mf-root *::before, .mf-root *::after { animation: none !important; transition: none !important; }
}

/* ---------- prototype controls and notes (NOT part of the design) ---------- */
.proto-bar {
  background: #1D2939; color: #EAECF0; padding: 10px 16px;
  display: flex; gap: 10px 18px; align-items: center; flex-wrap: wrap; font-size: 12px;
}
@media (min-width: 900px) { .proto-bar { position: sticky; top: 0; z-index: 40; } }
.proto-group { display: inline-flex; align-items: center; gap: 8px; }
.proto-group b { font-weight: 600; color: #F9FAFB; }
.proto-seg { display: inline-flex; background: #344054; border-radius: 6px; padding: 2px; }
.proto-seg button {
  border: 0; background: transparent; color: #D0D5DD; padding: 4px 10px; border-radius: 4px; font-size: 12px;
}
.proto-seg button[data-on='true'] { background: #F9FAFB; color: #1D2939; font-weight: 600; }
.proto-sep { width: 1px; align-self: stretch; background: #475467; }
.proto-note {
  display: flex; gap: 8px; align-items: baseline; margin: 8px 2px 0;
  font-size: 12px; color: var(--muted-foreground); line-height: 1.45;
}
.proto-note span {
  background: #1D2939; color: #F9FAFB; font-weight: 600; font-size: 10.5px; letter-spacing: 0.02em;
  padding: 1px 7px; border-radius: 4px; white-space: nowrap;
}
.proto-note span[data-tag='UNDECIDED'] { background: #B54708; }
.proto-note span[data-tag='NEW'] { background: #175CD3; }
.proto-note span[data-tag='CHANGED'] { background: #6941C6; }

/* ---------- shared ---------- */
.mf-card { background: var(--card); border: 1px solid var(--border); border-radius: 16px; }
.mf-pad { padding: 20px; }
.mf-sub { color: var(--muted-foreground); font-size: 13px; }
.mf-grow { flex: 1; min-width: 0; }
.mf-h1 { font-size: 22px; font-weight: 600; letter-spacing: -0.02em; line-height: 1.25; }
.mf-h2 { font-size: 15px; font-weight: 600; letter-spacing: -0.01em; }
.mf-btn {
  display: inline-flex; align-items: center; justify-content: center; gap: 8px; height: 44px; padding: 0 16px;
  border-radius: 10px; font-size: 13px; font-weight: 600; border: 1px solid transparent; background: none;
  white-space: nowrap; transition: background-color .15s, border-color .15s;
}
.mf-btn-primary { background: var(--primary); color: var(--primary-foreground); }
.mf-btn-primary:hover:not(:disabled) { background: color-mix(in srgb, var(--primary) 88%, black); }
.mf-btn-primary:disabled { opacity: 0.5; }
.mf-btn-outline { border-color: var(--border); background: var(--card); color: var(--foreground); font-weight: 500; }
.mf-btn-outline:hover { background: var(--muted); }
.mf-btn-sm { height: 36px; padding: 0 12px; font-size: 12.5px; border-radius: 9px; }
.mf-btn-lg { height: 50px; font-size: 15px; border-radius: 11px; }
.mf-btn-block { width: 100%; }
.mf-iconbtn {
  width: 36px; height: 36px; border-radius: 9px; display: grid; place-items: center;
  border: 0; background: none; color: var(--muted-foreground); flex-shrink: 0;
}
.mf-iconbtn:hover { background: var(--muted); color: var(--foreground); }
.mf-dot { width: 7px; height: 7px; border-radius: 50%; background: var(--success); flex-shrink: 0; }
.mf-pill {
  font-size: 11px; font-weight: 500; padding: 3px 9px; border-radius: 999px;
  background: var(--muted); color: var(--foreground);
}
.mf-avatar {
  display: grid; place-items: center; font-weight: 600; color: rgb(15 23 41 / 0.6); flex-shrink: 0;
}
.mf-av-a { background: oklch(0.92 0.045 260); }
.mf-av-b { background: oklch(0.93 0.05 160); }
.mf-av-c { background: oklch(0.94 0.06 75); }
.mf-av-d { background: oklch(0.92 0.045 305); }
.mf-av-e { background: oklch(0.93 0.045 20); }
.mf-av-f { background: oklch(0.93 0.035 215); }
.mf-av-g { background: oklch(0.92 0.02 250); }
.mf-tint-primary { background: color-mix(in srgb, var(--primary) 10%, transparent); color: var(--primary); }
.mf-tint-success { background: color-mix(in srgb, var(--success) 14%, transparent); color: var(--success-strong); }
.mf-tint-muted { background: var(--muted); color: var(--muted-foreground); }
.mf-reason { display: inline-flex; align-items: center; gap: 6px; font-size: 12.5px; color: var(--muted-foreground); }

/* ---------- search ---------- */
.mf-search { display: grid; grid-template-columns: 236px minmax(0, 1fr); gap: 24px; max-width: 1240px; margin: 0 auto; padding: 24px; }
@media (max-width: 880px) { .mf-search { grid-template-columns: 1fr; } .mf-rail { display: none; } }
.mf-rail .mf-card { padding: 16px; display: flex; flex-direction: column; gap: 18px; }
.mf-rail-h { font-size: 11.5px; text-transform: uppercase; letter-spacing: 0.06em; color: var(--muted-foreground); font-weight: 600; margin-bottom: 6px; }
.mf-radio {
  display: flex; align-items: center; gap: 9px; width: 100%; padding: 6px 8px; border-radius: 8px;
  border: 0; background: none; text-align: left; font-size: 13px;
}
.mf-radio:hover { background: var(--muted); }
.mf-radio[data-on='true'] { color: var(--primary); font-weight: 600; background: color-mix(in srgb, var(--primary) 7%, transparent); }
.mf-rdot { width: 14px; height: 14px; border-radius: 50%; border: 1.5px solid var(--border); flex-shrink: 0; background: var(--card); }
.mf-radio[data-on='true'] .mf-rdot { border: 4px solid var(--primary); }
.mf-check-static { display: flex; align-items: center; gap: 9px; padding: 6px 8px; font-size: 13px; }
.mf-box { width: 15px; height: 15px; border-radius: 4px; border: 1.5px solid var(--border); display: grid; place-items: center; flex-shrink: 0; }
.mf-box[data-on='true'] { background: var(--primary); border-color: var(--primary); color: #fff; }
.mf-toolbar { display: flex; justify-content: space-between; align-items: flex-end; gap: 12px; flex-wrap: wrap; }
.mf-sort { border: 1px solid var(--border); border-radius: 10px; padding: 7px 12px; font-size: 13px; background: var(--card); display: inline-flex; gap: 6px; align-items: center; }
.mf-chips { display: flex; gap: 6px; flex-wrap: wrap; margin: 12px 0 0; }
.mf-chip { display: inline-flex; gap: 6px; align-items: center; padding: 5px 10px; border-radius: 999px; font-size: 12px; font-weight: 500; border: 1px solid var(--border); background: var(--card); }
.mf-section { margin-top: 22px; }
.mf-section + .mf-section { margin-top: 32px; padding-top: 22px; border-top: 1px solid var(--border); }
.mf-section-head { display: flex; align-items: baseline; gap: 8px; flex-wrap: wrap; }
.mf-section-count { color: var(--muted-foreground); font-size: 13px; }
.mf-section-sub { color: var(--muted-foreground); font-size: 13px; margin-top: 2px; }
.mf-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(256px, 1fr)); gap: 16px; margin-top: 14px; }

.mf-xcard { display: flex; flex-direction: column; background: var(--card); border: 1px solid var(--border); border-radius: 16px; overflow: hidden; transition: border-color .15s; }
.mf-xcard:hover { border-color: color-mix(in srgb, var(--primary) 30%, var(--border)); }
.mf-xphoto { position: relative; aspect-ratio: 16 / 10; display: grid; place-items: center; }
.mf-xinit { font-size: 30px; font-weight: 600; color: rgb(15 23 41 / 0.5); }
.mf-apill {
  position: absolute; top: 12px; left: 12px; display: inline-flex; align-items: center; gap: 6px;
  border-radius: 999px; padding: 4px 10px; font-size: 11px; font-weight: 600;
  background: #fff; border: 1px solid rgb(0 0 0 / 0.05); box-shadow: 0 1px 4px rgb(0 0 0 / 0.18);
}
.mf-tone-soon { color: oklch(0.48 0.169 149.2); }
.mf-tone-later { color: oklch(0.206 0.039 265.5); }
.mf-tone-none { color: oklch(0.45 0.04 256.8); }
.mf-rbadge {
  position: absolute; left: 12px; bottom: 12px; display: inline-flex; align-items: center; gap: 4px;
  background: rgb(15 23 41 / 0.74); color: #fff; border-radius: 8px; padding: 3px 8px; font-size: 11px; font-weight: 600;
}
.mf-rbadge small { font-weight: 500; opacity: 0.75; font-size: 10.5px; }
.mf-abadge {
  position: absolute; right: 12px; bottom: 12px; background: #fff; color: oklch(0.206 0.039 265.5);
  border-radius: 8px; padding: 3px 8px; font-size: 11px; font-weight: 700; letter-spacing: -0.01em;
}
.mf-xbody { padding: 14px 16px 0; display: flex; flex-direction: column; gap: 6px; flex: 1; }
.mf-xname-row { display: flex; justify-content: space-between; align-items: baseline; gap: 8px; }
.mf-xname { border: 0; background: none; padding: 0; font-size: 16px; font-weight: 600; text-align: left; letter-spacing: -0.01em; }
.mf-xname:hover { text-decoration: underline; text-underline-offset: 3px; }
.mf-xrate { font-family: 'Geist Mono', ui-monospace, monospace; font-size: 14px; font-weight: 600; white-space: nowrap; }
.mf-xrate small { color: var(--muted-foreground); font-family: 'Geist', ui-sans-serif, sans-serif; font-size: 11px; font-weight: 500; }
.mf-xhead { font-size: 13px; font-weight: 600; }
.mf-xbio { font-size: 12px; color: var(--muted-foreground); display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
.mf-pills { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 4px; }
.mf-xcta { display: flex; gap: 8px; padding: 14px 16px 16px; }
.mf-xcta .mf-btn { flex: 1; height: 40px; font-size: 12.5px; padding: 0 10px; }

/* ---------- profile ---------- */
.mf-profile { display: grid; grid-template-columns: minmax(0, 1fr) 360px; gap: 32px; max-width: 1100px; margin: 0 auto; padding: 32px 24px 80px; align-items: start; }
@media (max-width: 880px) { .mf-profile { grid-template-columns: 1fr; } }
.mf-hero { display: flex; gap: 20px; align-items: center; }
.mf-hero-meta { display: flex; flex-wrap: wrap; gap: 6px 14px; font-size: 13px; color: var(--muted-foreground); margin-top: 6px; }
.mf-about { margin-top: 28px; display: flex; flex-direction: column; gap: 10px; font-size: 14px; color: color-mix(in srgb, var(--foreground) 82%, transparent); }
.mf-booking { overflow: hidden; }
.mf-rate-head { padding: 22px 24px 18px; border-bottom: 1px solid var(--border); background: color-mix(in srgb, var(--primary) 4%, var(--card)); }
.mf-rate-big { font-family: 'Geist Mono', ui-monospace, monospace; font-size: 30px; font-weight: 600; letter-spacing: -0.02em; }
.mf-rate-unit { color: var(--muted-foreground); font-size: 15px; font-weight: 600; }
.mf-booking-body { padding: 20px 24px 24px; }
.mf-avail { display: flex; align-items: center; gap: 8px; font-size: 13px; font-weight: 600; margin-bottom: 16px; }
.mf-or { display: flex; align-items: center; gap: 12px; margin: 16px 0; color: var(--muted-foreground); font-size: 12px; }
.mf-or::before, .mf-or::after { content: ''; height: 1px; flex: 1; background: var(--border); }
.mf-quote-row {
  display: flex; align-items: center; gap: 12px; width: 100%; text-align: left; padding: 13px 14px;
  border: 1px solid var(--border); border-radius: 11px; background: var(--card);
}
.mf-quote-row:hover { background: color-mix(in srgb, var(--purple-600) 4%, var(--card)); }
.mf-quote-icon { width: 38px; height: 38px; border-radius: 10px; display: grid; place-items: center; background: color-mix(in srgb, var(--purple-600) 10%, transparent); color: var(--purple-600); flex-shrink: 0; }
.mf-reply-line { display: flex; align-items: center; justify-content: center; gap: 6px; margin-top: 10px; font-size: 12.5px; color: var(--muted-foreground); }
.mf-linkbtn {
  display: flex; justify-content: center; align-items: center; gap: 8px; width: 100%; padding: 10px 0;
  margin-top: 6px; border: 0; background: none; font-size: 13px; font-weight: 600; color: var(--muted-foreground);
}
.mf-linkbtn:hover { color: var(--foreground); }

/* ---------- composer modal ---------- */
.mf-overlay { position: fixed; inset: 0; background: rgb(15 23 41 / 0.45); display: grid; place-items: center; padding: 16px; z-index: 50; }
.mf-modal { width: 100%; max-width: 540px; background: var(--card); border-radius: 16px; border: 1px solid var(--border); box-shadow: var(--menu-shadow); }
.mf-modal-head { display: flex; gap: 12px; align-items: center; padding: 20px 20px 4px; }
.mf-modal-body { padding: 14px 20px 16px; display: flex; flex-direction: column; gap: 14px; }
.mf-modal-foot { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 14px 20px 18px; border-top: 1px solid var(--border); flex-wrap: wrap; }
.mf-field label { display: block; font-size: 13px; font-weight: 600; margin-bottom: 6px; }
.mf-input, .mf-textarea { width: 100%; border: 1px solid var(--border); border-radius: 10px; padding: 10px 12px; background: var(--background); font-size: 14px; }
.mf-textarea { min-height: 128px; resize: vertical; line-height: 1.5; }
.mf-input[aria-invalid='true'], .mf-textarea[aria-invalid='true'] { border-color: var(--destructive-strong); }
.mf-err { color: var(--destructive-strong); font-size: 12px; margin-top: 6px; }
.mf-hint { font-size: 12px; color: var(--muted-foreground); margin-top: 6px; }

/* ---------- case ---------- */
.mf-case { max-width: 1060px; margin: 0 auto; padding: 28px 24px 80px; }
.mf-crumb { font-size: 13px; color: var(--muted-foreground); margin-bottom: 10px; }
.mf-case-head { display: flex; justify-content: space-between; gap: 16px; align-items: flex-start; flex-wrap: wrap; }
.mf-case-meta { color: var(--muted-foreground); font-size: 13px; margin-top: 4px; }
.mf-banner { display: flex; align-items: center; gap: 14px; padding: 14px 16px; border-radius: 14px; border: 1px solid var(--border); background: var(--card); margin-top: 14px; flex-wrap: wrap; }
.mf-banner-icon { width: 36px; height: 36px; border-radius: 10px; display: grid; place-items: center; flex-shrink: 0; }
.mf-banner-title { font-size: 14px; font-weight: 600; }
.mf-banner-sub { font-size: 13px; color: var(--muted-foreground); }
.mf-banner-quiet { background: color-mix(in srgb, var(--primary) 4%, var(--card)); border-color: color-mix(in srgb, var(--primary) 18%, var(--border)); }
.mf-case-grid { display: flex; flex-wrap: wrap; gap: 12px; margin-top: 12px; align-items: flex-start; }
.mf-case-main { flex: 1 1 420px; min-width: 0; display: flex; flex-direction: column; gap: 12px; }
.mf-case-rail { flex: 0 1 288px; min-width: 264px; display: flex; flex-direction: column; gap: 12px; }
.mf-thread { display: flex; flex-direction: column; gap: 16px; margin-top: 14px; }
.mf-msg { display: flex; gap: 10px; max-width: 90%; }
.mf-msg[data-own='true'] { align-self: flex-end; flex-direction: row-reverse; }
.mf-msg-meta { font-size: 11.5px; color: var(--muted-foreground); margin-bottom: 3px; }
.mf-msg[data-own='true'] .mf-msg-meta { text-align: right; }
.mf-bubble { border: 1px solid var(--border); border-radius: 14px; padding: 10px 13px; background: var(--card); font-size: 13.5px; }
.mf-msg[data-own='true'] .mf-bubble { background: color-mix(in srgb, var(--primary) 7%, var(--card)); border-color: color-mix(in srgb, var(--primary) 22%, var(--border)); }
.mf-composer { display: flex; gap: 6px; align-items: flex-end; margin-top: 16px; border: 1px solid var(--border); border-radius: 12px; padding: 6px 6px 6px 12px; background: var(--background); }
.mf-composer:focus-within { border-color: var(--primary); }
.mf-composer textarea { flex: 1; border: 0; resize: none; min-height: 40px; padding: 9px 0; background: transparent; font-size: 14px; outline: none; }
.mf-party { display: flex; gap: 12px; align-items: center; }
.mf-party-name { font-size: 14px; font-weight: 600; }
.mf-kv { display: flex; justify-content: space-between; font-size: 13px; padding: 8px 0; border-top: 1px solid var(--border); }
.mf-kv:first-of-type { border-top: 0; }
.mf-kv span:first-child { color: var(--muted-foreground); }
.mf-empty-note { font-size: 12.5px; color: var(--muted-foreground); margin-top: 6px; }

/* ---------- EOI ---------- */
.mf-eoi-wrap { max-width: 780px; margin: 0 auto; padding: 28px 24px 80px; display: flex; flex-direction: column; gap: 16px; }
.mf-badge { display: inline-flex; align-items: center; gap: 6px; padding: 3px 10px; border-radius: 999px; font-size: 11.5px; font-weight: 600; }
.mf-meta-row { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 12px; }
.mf-req-body { margin-top: 14px; font-size: 13.5px; color: color-mix(in srgb, var(--foreground) 80%, transparent); display: flex; flex-direction: column; gap: 8px; }
.mf-editor { border: 1px solid var(--border); border-radius: 12px; overflow: hidden; background: var(--background); }
.mf-editor-bar { display: flex; gap: 2px; padding: 6px 8px; border-bottom: 1px solid var(--border); background: var(--muted); }
.mf-editor-bar span { width: 28px; height: 26px; display: grid; place-items: center; border-radius: 6px; font-size: 12.5px; font-weight: 700; color: var(--muted-foreground); }
.mf-editor textarea { width: 100%; border: 0; min-height: 132px; padding: 12px 14px; resize: vertical; background: transparent; outline: none; font-size: 14px; line-height: 1.55; }
.mf-steps { margin-top: 14px; border: 1px solid var(--border); border-radius: 12px; overflow: hidden; }
.mf-steps-head { padding: 9px 14px; font-size: 11.5px; font-weight: 600; text-transform: uppercase; letter-spacing: 0.05em; color: var(--muted-foreground); background: var(--muted); }
.mf-step { display: flex; gap: 12px; padding: 14px; border-top: 1px solid var(--border); }
.mf-steps > .mf-step:first-child { border-top: 0; }
.mf-step-icon { width: 32px; height: 32px; border-radius: 9px; display: grid; place-items: center; flex-shrink: 0; }
.mf-step-title { font-size: 13.5px; font-weight: 600; }
.mf-step-sub { font-size: 12.5px; color: var(--muted-foreground); margin-top: 1px; }
.mf-step-actions { display: flex; gap: 8px; margin-top: 10px; flex-wrap: wrap; }
.mf-eoi-foot { display: flex; align-items: center; justify-content: flex-end; gap: 14px; margin-top: 16px; flex-wrap: wrap; }
.mf-phone-row { display: flex; gap: 8px; margin-top: 10px; flex-wrap: wrap; }
.mf-cc { height: 40px; padding: 0 10px; border: 1px solid var(--border); border-radius: 10px; display: inline-flex; align-items: center; gap: 6px; background: var(--card); font-size: 13.5px; font-weight: 500; }
.mf-tel { height: 40px; flex: 1 1 180px; min-width: 0; border: 1px solid var(--border); border-radius: 10px; padding: 0 12px; font-size: 16px; background: var(--background); }
.mf-tel[aria-invalid='true'] { border-color: var(--destructive-strong); }
.mf-otp { position: relative; display: inline-flex; gap: 8px; margin-top: 10px; }
.mf-otp-box { width: 42px; height: 48px; border: 1px solid var(--border); border-radius: 10px; display: grid; place-items: center; font-family: 'Geist Mono', ui-monospace, monospace; font-size: 20px; font-weight: 600; background: var(--background); }
.mf-otp:focus-within .mf-otp-box[data-active='true'] { border-color: var(--primary); box-shadow: 0 0 0 3px color-mix(in srgb, var(--primary) 18%, transparent); }
.mf-otp-box[data-error='true'] { border-color: var(--destructive-strong); }
.mf-otp input { position: absolute; inset: 0; width: 100%; height: 100%; opacity: 0; font-size: 16px; }
.mf-textlink { border: 0; background: none; padding: 0; color: var(--primary); font-weight: 600; font-size: inherit; }
.mf-textlink:hover { text-decoration: underline; text-underline-offset: 2px; }
.mf-gmark { width: 16px; height: 16px; border-radius: 4px; border: 1.5px dashed var(--muted-foreground); opacity: 0.6; }

/* ---------- email ---------- */
.mf-mail-bg { background: oklch(0.955 0.006 250); min-height: calc(100vh - 48px); padding: 32px 16px 64px; }
.mf-mail-chrome { max-width: 600px; margin: 0 auto 12px; font-size: 13px; color: oklch(0.45 0.03 256); display: flex; flex-direction: column; gap: 2px; }
.mf-mail-chrome b { color: oklch(0.206 0.039 265.5); }
.mf-mail { max-width: 600px; margin: 0 auto; background: #fff; border-radius: 12px; border: 1px solid oklch(0.926 0.013 255); padding: 36px; color: oklch(0.206 0.039 265.5); }
.mf-mail-logo { font-weight: 700; font-size: 19px; letter-spacing: -0.03em; color: oklch(0.552 0.228 260.9); margin-bottom: 28px; }
.mf-mail h2 { font-size: 21px; letter-spacing: -0.015em; line-height: 1.3; }
.mf-mail p { font-size: 14.5px; line-height: 1.6; color: oklch(0.35 0.03 260); }
.mf-mail-quote { border-left: 3px solid oklch(0.86 0.04 260); padding: 10px 16px; margin: 18px 0 22px; background: oklch(0.985 0.004 250); border-radius: 0 8px 8px 0; }
.mf-mail-quote b { display: block; font-size: 14px; margin-bottom: 4px; color: oklch(0.206 0.039 265.5); }
.mf-mail-cta { display: inline-block; background: oklch(0.552 0.228 260.9); color: #fff; padding: 12px 22px; border-radius: 10px; font-weight: 600; font-size: 14.5px; text-decoration: none; }
.mf-mail-note { margin-top: 24px; padding: 14px 16px; border-radius: 10px; background: oklch(0.97 0.012 260); font-size: 13.5px; line-height: 1.55; color: oklch(0.3 0.04 260); }
.mf-mail-foot { margin-top: 30px; font-size: 12px; color: oklch(0.55 0.02 256); border-top: 1px solid oklch(0.926 0.013 255); padding-top: 16px; line-height: 1.6; }

/* ---------- admin ---------- */
.mf-admin { max-width: 880px; margin: 0 auto; padding: 28px 24px 80px; }
.mf-alerts-head { display: flex; justify-content: space-between; align-items: center; gap: 12px; padding: 16px 20px; }
.mf-alert-row { display: flex; gap: 14px; padding: 14px 20px; border-top: 1px solid var(--border); align-items: flex-start; flex-wrap: wrap; }
.mf-alert-title { font-size: 13.5px; font-weight: 600; }
.mf-alert-sub { font-size: 12.5px; color: var(--muted-foreground); margin-top: 2px; }
.mf-tags { display: flex; gap: 6px; flex-wrap: wrap; margin-top: 8px; }
.mf-tag { font-size: 11px; font-weight: 600; padding: 2px 8px; border-radius: 999px; background: var(--muted); color: var(--muted-foreground); }
/* Call room stand-in: the real room has its own always-dark shell (call-now.jsx R tokens). */
.mf-room { max-width: 720px; margin: 28px auto 0; min-height: 480px; border-radius: 18px; background: #0B0E13; color: #E8ECF3; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 18px; padding: 40px 24px; text-align: center; }
.mf-room h1 { font-size: 19px; font-weight: 600; }
.mf-room-sub { color: #98A2B3; font-size: 14px; max-width: 380px; line-height: 1.55; }
.mf-room-av { position: relative; }
.mf-room-av .mf-avatar { box-shadow: 0 0 0 0 rgb(37 99 235 / 0.5); }
.mf-room-ring .mf-avatar { animation: mfRing 1.6s ease-out infinite; }
@keyframes mfRing { 0% { box-shadow: 0 0 0 0 rgb(37 99 235 / 0.5); } 80%, 100% { box-shadow: 0 0 0 18px rgb(37 99 235 / 0); } }
.mf-room-badge { position: absolute; right: -4px; bottom: -4px; width: 26px; height: 26px; border-radius: 999px; background: #0B0E13; display: grid; place-items: center; color: #E0A33E; }
.mf-room-actions { display: flex; gap: 8px; flex-wrap: wrap; justify-content: center; }
.mf-room .mf-btn-outline { background: transparent; color: #E8ECF3; border-color: rgba(255,255,255,0.22); }
.mf-room-msg { width: 100%; max-width: 420px; text-align: left; background: #151A24; border: 1px solid rgba(255,255,255,0.1); border-radius: 14px; padding: 14px; }
.mf-room-msg label { display: block; font-size: 13px; font-weight: 600; margin-bottom: 8px; }
.mf-room-msg textarea { width: 100%; min-height: 84px; resize: vertical; border-radius: 10px; border: 1px solid rgba(255,255,255,0.16); background: #0F131C; color: #E8ECF3; padding: 10px 12px; font: inherit; line-height: 1.5; }
.mf-room-msg-foot { display: flex; justify-content: flex-end; margin-top: 10px; }
.mf-room-sent { display: flex; gap: 10px; align-items: flex-start; color: #E8ECF3; font-size: 14px; }
.mf-room-sent p + p { color: #98A2B3; margin-top: 4px; font-size: 13px; }
.mf-toast { position: fixed; right: 20px; bottom: 20px; z-index: 45; display: flex; gap: 12px; align-items: flex-start; width: min(360px, calc(100vw - 40px)); padding: 14px 16px; border-radius: 14px; background: var(--card); border: 1px solid var(--border); box-shadow: var(--menu-shadow); }
.mf-toast-static { position: static; margin: 16px auto 0; }
.mf-toast-actions { display: flex; gap: 8px; margin-top: 10px; }
.mf-call-wrap { max-width: 720px; margin: 0 auto; padding: 0 16px 48px; }
.mf-confirm-stage { max-width: 720px; margin: 28px auto 0; padding: 40px 16px; border-radius: 18px; background: rgb(15 23 41 / 0.08); display: grid; place-items: center; }
.mf-age { font-size: 12px; font-weight: 600; color: var(--muted-foreground); white-space: nowrap; }
.mf-age[data-late='true'] { color: var(--warning-strong); }
`;

// ── Icons (lucide geometry, inlined so the reference has no dependency) ──────────────────────
const PATHS = {
  video: (
    <>
      <path d="m16 13 5.223 3.482a.5.5 0 0 0 .777-.416V7.87a.5.5 0 0 0-.752-.432L16 10.5" />
      <rect x="2" y="6" width="14" height="12" rx="2" />
    </>
  ),
  message: <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />,
  user: (
    <>
      <path d="M19 21v-2a4 4 0 0 0-4-4H9a4 4 0 0 0-4 4v2" />
      <circle cx="12" cy="7" r="4" />
    </>
  ),
  briefcase: (
    <>
      <path d="M16 20V4a2 2 0 0 0-2-2h-4a2 2 0 0 0-2 2v16" />
      <rect width="20" height="14" x="2" y="6" rx="2" />
    </>
  ),
  clock: (
    <>
      <circle cx="12" cy="12" r="10" />
      <path d="M12 6v6l4 2" />
    </>
  ),
  star: (
    <polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2" />
  ),
  calendar: (
    <>
      <rect width="18" height="18" x="3" y="4" rx="2" />
      <path d="M16 2v4M8 2v4M3 10h18" />
    </>
  ),
  check: <path d="M20 6 9 17l-5-5" />,
  checkCircle: (
    <>
      <circle cx="12" cy="12" r="10" />
      <path d="m9 12 2 2 4-4" />
    </>
  ),
  send: (
    <>
      <path d="m22 2-7 20-4-9-9-4Z" />
      <path d="M22 2 11 13" />
    </>
  ),
  sparkles: <path d="M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9z" />,
  x: <path d="M18 6 6 18M6 6l12 12" />,
  chevronRight: <path d="m9 18 6-6-6-6" />,
  chevronDown: <path d="m6 9 6 6 6-6" />,
  info: (
    <>
      <circle cx="12" cy="12" r="10" />
      <path d="M12 16v-4M12 8h.01" />
    </>
  ),
  arrowRight: <path d="M5 12h14M12 5l7 7-7 7" />,
  paperclip: (
    <path d="m21.44 11.05-9.19 9.19a6 6 0 0 1-8.49-8.49l8.57-8.57A4 4 0 1 1 18 8.84l-8.59 8.57a2 2 0 0 1-2.83-2.83l8.49-8.48" />
  ),
  card: (
    <>
      <rect width="20" height="14" x="2" y="5" rx="2" />
      <path d="M2 10h20" />
    </>
  ),
  bell: (
    <>
      <path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9" />
      <path d="M10.3 21a1.94 1.94 0 0 0 3.4 0" />
    </>
  ),
  folder: (
    <path d="M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z" />
  ),
  phone: (
    <>
      <rect width="14" height="20" x="5" y="2" rx="2" ry="2" />
      <path d="M12 18h.01" />
    </>
  ),
  lock: (
    <>
      <rect width="18" height="11" x="3" y="11" rx="2" />
      <path d="M7 11V7a5 5 0 0 1 10 0v4" />
    </>
  ),
};

function Icon({ name, size = 16, fill = false }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill={fill ? 'currentColor' : 'none'}
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      style={{ flexShrink: 0 }}
    >
      {PATHS[name]}
    </svg>
  );
}

// ── Data (invented people and companies) ─────────────────────────────────────────────────────
const CLIENT = {
  first: 'Sam',
  name: 'Sam Patel',
  initials: 'SP',
  company: 'Northwind Logistics',
  short: 'Northwind',
};

const EXPERTS = [
  {
    id: 'priya',
    name: 'Priya Sharma',
    first: 'Priya',
    initials: 'PS',
    hue: 'a',
    agency: null,
    rate: 4.2,
    rating: 4.9,
    ratingCount: 38,
    years: 11,
    sessions: 140,
    city: 'Sydney',
    headline: 'CPQ & Revenue Cloud architect',
    bio: 'Untangles pricing rules, discount schedules and approval chains for scaling sales teams.',
    expertise: ['CPQ', 'Revenue Cloud', 'Advanced Approvals'],
    bookable: true,
    next: { text: 'Free in ~2h', tone: 'soon', inWindow: true },
    later: 'Next: Mon 9:00',
  },
  {
    id: 'tom',
    name: 'Tom Reilly',
    first: 'Tom',
    initials: 'TR',
    hue: 'b',
    agency: 'CloudPeak',
    rate: 3.8,
    rating: 4.8,
    ratingCount: 21,
    years: 9,
    sessions: 64,
    city: 'Melbourne',
    headline: 'CPQ & Billing consultant',
    bio: 'Quote-to-cash for subscription businesses, from product catalogue to invoice runs.',
    expertise: ['CPQ', 'Billing', 'Flow'],
    bookable: false,
  },
  {
    id: 'daniel',
    name: 'Daniel Okafor',
    first: 'Daniel',
    initials: 'DO',
    hue: 'c',
    agency: null,
    rate: 3.5,
    rating: 4.9,
    ratingCount: 52,
    years: 8,
    sessions: 210,
    city: 'Brisbane',
    headline: 'Sales Cloud & CPQ admin',
    bio: 'Hands-on fixes for quoting, opportunity products and the reports leadership asks for.',
    expertise: ['CPQ', 'Sales Cloud', 'Reports'],
    bookable: true,
    next: { text: 'Next: Tue 10:30', tone: 'later', inWindow: true },
    later: 'Next: Mon 11:30',
  },
  {
    id: 'aisha',
    name: 'Aisha Bello',
    first: 'Aisha',
    initials: 'AB',
    hue: 'd',
    agency: null,
    rate: 4.5,
    rating: 5.0,
    ratingCount: 17,
    years: 12,
    sessions: 48,
    city: 'London',
    headline: 'Revenue Cloud solution architect',
    bio: 'Designs CPQ for multi-entity, multi-currency orgs; cleans up after rushed rollouts.',
    expertise: ['Revenue Cloud', 'CPQ', 'Multi-currency'],
    bookable: false,
  },
  {
    id: 'mei',
    name: 'Mei Lin',
    first: 'Mei',
    initials: 'ML',
    hue: 'e',
    agency: null,
    rate: 3.2,
    rating: 4.7,
    ratingCount: 29,
    years: 6,
    sessions: 88,
    city: 'Auckland',
    headline: 'CPQ developer',
    bio: 'Price rules, QCP plug-ins and the Apex that holds a quoting process together.',
    expertise: ['CPQ', 'Apex', 'QCP'],
    bookable: true,
    next: { text: 'Next: Mon 8:30', tone: 'later', inWindow: false },
    later: 'Next: Mon 8:30',
  },
  {
    id: 'lucas',
    name: 'Lucas Moreau',
    first: 'Lucas',
    initials: 'LM',
    hue: 'f',
    agency: null,
    rate: 2.9,
    rating: 4.6,
    ratingCount: 11,
    years: 5,
    sessions: 30,
    city: 'Perth',
    headline: 'Salesforce admin, CPQ certified',
    bio: 'Keeps CPQ orgs tidy: product setup, bundles, templates and user training.',
    expertise: ['CPQ', 'Admin', 'Quote templates'],
    bookable: false,
  },
];

const byId = (id) => EXPERTS.find((e) => e.id === id) ?? EXPERTS[0];
const BEST_MATCH = ['priya', 'tom', 'daniel', 'aisha', 'mei', 'lucas'];

const EXAMPLE = {
  title: 'Discount schedules stopped applying to renewal quotes',
  body: (first) =>
    `Hi ${first}, since the Winter release our CPQ discount schedules no longer apply to renewal quotes. New-business quotes still price correctly. We're on Revenue Cloud with Advanced Approvals. Could you take a look this week?`,
};

const REPLY_TEXT =
  'Hi Sam, that is usually the renewal pricing method overriding the schedule. Could you share a screenshot of one renewal quote line? Happy to look at it together on a call.';

// ── Small pieces ─────────────────────────────────────────────────────────────────────────────
function ProtoNote({ tag = 'NOTE', children }) {
  return (
    <p className="proto-note">
      <span data-tag={tag}>{tag}</span>
      <span style={{ all: 'unset' }}>{children}</span>
    </p>
  );
}

function Seg({ label, value, options, onChange }) {
  return (
    <span className="proto-group">
      <b>{label}</b>
      <span className="proto-seg">
        {options.map(([v, l]) => (
          <button key={v} type="button" data-on={value === v} onClick={() => onChange(v)}>
            {l}
          </button>
        ))}
      </span>
    </span>
  );
}

function Avatar({ person, size = 40, radius }) {
  return (
    <span
      className={`mf-avatar mf-av-${person.hue ?? 'g'}`}
      style={{
        width: size,
        height: size,
        borderRadius: radius ?? size / 2,
        fontSize: Math.round(size * 0.34),
      }}
    >
      {person.initials}
    </span>
  );
}

// ═════════════════════════════════════════════════════════════════════════════════════════════
// 1. SEARCH
// ═════════════════════════════════════════════════════════════════════════════════════════════

function ExpertCard({ expert, onMessage, onProfile }) {
  // CHANGED: no pill without a real time — not bookable, or bookable with no slot. Never
  // "No availability".
  const pill = expert.bookable ? expert.next : null;
  return (
    <article className="mf-xcard">
      <div className={`mf-xphoto mf-av-${expert.hue}`}>
        <span className="mf-xinit">{expert.initials}</span>
        {pill && (
          <span className={`mf-apill mf-tone-${pill.tone}`}>
            {pill.tone === 'soon' ? <span className="mf-dot" /> : <Icon name="clock" size={11} />}
            {pill.text}
          </span>
        )}
        <span className="mf-rbadge">
          <Icon name="star" size={11} fill /> {expert.rating.toFixed(1)}{' '}
          <small>({expert.ratingCount})</small>
        </span>
        {expert.agency && <span className="mf-abadge">{expert.agency}</span>}
      </div>
      <div className="mf-xbody">
        <div className="mf-xname-row">
          <button type="button" className="mf-xname" onClick={onProfile}>
            {expert.name}
          </button>
          <span className="mf-xrate">
            A${expert.rate.toFixed(2)}
            <small>/min</small>
          </span>
        </div>
        <p className="mf-xhead">{expert.headline}</p>
        <p className="mf-xbio">{expert.bio}</p>
        <div className="mf-pills">
          {expert.expertise.map((x) => (
            <span key={x} className="mf-pill">
              {x}
            </span>
          ))}
        </div>
      </div>
      <div className="mf-xcta">
        <button type="button" className="mf-btn mf-btn-outline" onClick={onProfile}>
          <Icon name="user" size={15} /> View profile
        </button>
        {expert.bookable ? (
          <button type="button" className="mf-btn mf-btn-primary" onClick={onProfile}>
            <Icon name="video" size={15} /> Book a call
          </button>
        ) : (
          <button type="button" className="mf-btn mf-btn-primary" onClick={onMessage}>
            <Icon name="message" size={15} /> Message
          </button>
        )}
      </div>
    </article>
  );
}

const TIMEFRAMES = [
  ['any', 'Any time'],
  ['today', 'Today'],
  ['3days', 'Within 3 days'],
  ['week', 'This week'],
];

function SearchScreen({ timeframe, setTimeframe, windowState, onMessage, onProfile }) {
  const tfLabel = TIMEFRAMES.find(([v]) => v === timeframe)?.[1] ?? '';
  const experts = useMemo(
    () =>
      BEST_MATCH.map(byId).map((e) =>
        e.bookable && windowState === 'none'
          ? { ...e, next: { text: e.later, tone: 'later', inWindow: false } }
          : e
      ),
    [windowState]
  );

  const inWindow = timeframe === 'any' ? [] : experts.filter((e) => e.bookable && e.next.inWindow);
  const bookableLater = experts.filter((e) => e.bookable && !inWindow.includes(e));
  const notBookable = experts.filter((e) => !e.bookable);
  const rest = [...bookableLater, ...notBookable];

  const grid = (list) => (
    <div className="mf-grid">
      {list.map((e) => (
        <ExpertCard
          key={e.id}
          expert={e}
          onMessage={() => onMessage(e)}
          onProfile={() => onProfile(e)}
        />
      ))}
    </div>
  );

  return (
    <div className="mf-search">
      <aside className="mf-rail">
        <div className="mf-card">
          <div>
            <p className="mf-rail-h">When do you need someone?</p>
            {TIMEFRAMES.map(([v, l]) => (
              <button
                key={v}
                type="button"
                className="mf-radio"
                data-on={timeframe === v}
                onClick={() => setTimeframe(v)}
              >
                <span className="mf-rdot" /> {l}
              </button>
            ))}
          </div>
          <div>
            <p className="mf-rail-h">Products</p>
            {[
              ['CPQ', true],
              ['Revenue Cloud', false],
              ['Sales Cloud', false],
              ['Service Cloud', false],
            ].map(([l, on]) => (
              <div key={l} className="mf-check-static">
                <span className="mf-box" data-on={on}>
                  {on && <Icon name="check" size={11} />}
                </span>
                {l}
              </div>
            ))}
          </div>
        </div>
      </aside>

      <main>
        <div className="mf-toolbar">
          <div>
            <h1 className="mf-h1">CPQ experts</h1>
            <p className="mf-sub">6 experts match · every expert is vetted by Balo</p>
          </div>
          <span className="mf-sort">
            Sort: Best match <Icon name="chevronDown" size={14} />
          </span>
        </div>
        <div className="mf-chips">
          <span className="mf-chip">
            CPQ <Icon name="x" size={12} />
          </span>
          {timeframe !== 'any' && (
            <span className="mf-chip">
              {tfLabel} <Icon name="x" size={12} />
            </span>
          )}
        </div>

        {timeframe === 'any' ? (
          <section className="mf-section">
            <ProtoNote>
              No timeframe: one list by best match. Bookability does not change rank — Tom and Aisha
              sit where their match puts them.
            </ProtoNote>
            {grid(experts)}
          </section>
        ) : (
          <>
            <ProtoNote tag="CHANGED">
              A timeframe now splits the results instead of filtering them out. One ordered list
              from the API; the page draws a heading where it flips. Toggle Window to see the
              no-one-free case.
            </ProtoNote>
            {inWindow.length > 0 && (
              <section className="mf-section">
                <div className="mf-section-head">
                  <h2 className="mf-h2">Free {tfLabel.toLowerCase()}</h2>
                  <span className="mf-section-count">{inWindow.length}</span>
                </div>
                {grid(inWindow)}
              </section>
            )}
            <section className="mf-section">
              <div className="mf-section-head">
                <h2 className="mf-h2">
                  {inWindow.length > 0 ? 'More experts who match' : 'Experts who match'}
                </h2>
                <span className="mf-section-count">{rest.length}</span>
              </div>
              <p className="mf-section-sub">
                {inWindow.length > 0
                  ? 'Book a later time, or message them to arrange one.'
                  : `Their next open times are after ${tfLabel.toLowerCase().replace('within ', '')}. Book one, or message them to arrange a time.`}
              </p>
              {grid(rest)}
              <ProtoNote>
                Order inside this section: bookable-later by next slot, then not-bookable by best
                match. Sort “Soonest” keeps not-bookable last everywhere.
              </ProtoNote>
            </section>
          </>
        )}
      </main>
    </div>
  );
}

// ═════════════════════════════════════════════════════════════════════════════════════════════
// 2. PROFILE — booking card + message composer
// ═════════════════════════════════════════════════════════════════════════════════════════════

function QuoteRow() {
  return (
    <button type="button" className="mf-quote-row">
      <span className="mf-quote-icon">
        <Icon name="briefcase" size={16} />
      </span>
      <span className="mf-grow">
        <span style={{ display: 'block', fontSize: 14, fontWeight: 600 }}>Request a quote</span>
        <span style={{ display: 'block', fontSize: 12, color: 'var(--muted-foreground)' }}>
          Get a scoped proposal for larger work
        </span>
      </span>
      <Icon name="chevronRight" size={16} />
    </button>
  );
}

function BookingCard({ expert, onMessage }) {
  return (
    <div>
      <div className="mf-card mf-booking">
        <div className="mf-rate-head">
          <div>
            <span className="mf-rate-big">A${expert.rate.toFixed(2)}</span>{' '}
            <span className="mf-rate-unit">/ min</span>
          </div>
          <p className="mf-sub" style={{ marginTop: 4 }}>
            Pay only for the minutes you use · incl. service fee
          </p>
        </div>
        <div className="mf-booking-body">
          <div className="mf-avail">
            <span className="mf-dot" /> Available for new work
          </div>
          {expert.bookable ? (
            <>
              <button type="button" className="mf-btn mf-btn-primary mf-btn-lg mf-btn-block">
                <Icon name="video" /> Book a consultation
              </button>
              <div className="mf-or">or</div>
              <QuoteRow />
              <button type="button" className="mf-linkbtn" onClick={onMessage}>
                <Icon name="message" /> Send a message first
              </button>
            </>
          ) : (
            <>
              <button
                type="button"
                className="mf-btn mf-btn-primary mf-btn-lg mf-btn-block"
                onClick={onMessage}
              >
                <Icon name="message" /> Message {expert.first}
              </button>
              <p className="mf-reply-line">
                <Icon name="clock" size={13} /> {replyLine(expert)}
              </p>
              <div className="mf-or">or</div>
              <QuoteRow />
            </>
          )}
        </div>
      </div>
      {expert.bookable ? (
        <ProtoNote>
          Bookable: the card is unchanged. “Send a message first” now opens the composer (BAL-255's
          stub today).
        </ProtoNote>
      ) : (
        <ProtoNote tag="CHANGED">
          Not bookable: Message is the primary, with the reply promise under it. “Send a message
          first” drops — it would repeat the button. The paused state is untouched.
        </ProtoNote>
      )}
    </div>
  );
}

function ProfileScreen({ expert, onMessage }) {
  return (
    <div className="mf-profile">
      <div>
        <div className="mf-hero">
          <Avatar person={expert} size={96} radius={24} />
          <div>
            <h1 className="mf-h1" style={{ fontSize: 26 }}>
              {expert.name}
            </h1>
            <p style={{ fontSize: 15, fontWeight: 500, marginTop: 2 }}>{expert.headline}</p>
            <div className="mf-hero-meta">
              <span
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 4,
                  color: 'var(--foreground)',
                  fontWeight: 600,
                }}
              >
                <Icon name="star" size={13} fill /> {expert.rating.toFixed(1)}
                <span style={{ color: 'var(--muted-foreground)', fontWeight: 400 }}>
                  ({expert.ratingCount} reviews)
                </span>
              </span>
              <span>{expert.city}</span>
              <span>{expert.years} yrs Salesforce</span>
              <span>{expert.sessions} sessions</span>
            </div>
          </div>
        </div>
        <div className="mf-about">
          <h2 className="mf-h2">About</h2>
          <p>
            {expert.bio} Most engagements start with a short call to look at the org together, then
            either a fix on the spot or a scoped piece of work.
          </p>
          <div className="mf-pills">
            {expert.expertise.map((x) => (
              <span key={x} className="mf-pill">
                {x}
              </span>
            ))}
          </div>
        </div>
      </div>
      <BookingCard expert={expert} onMessage={onMessage} />
    </div>
  );
}

function MessageComposer({ expert, onClose, onSent }) {
  const [title, setTitle] = useState(EXAMPLE.title);
  const [body, setBody] = useState(EXAMPLE.body(expert.first));
  const [tried, setTried] = useState(false);
  const titleRef = useRef(null);

  const titleErr =
    title.trim().length < 6 ? 'Add a short line about what you need help with.' : null;
  const bodyErr =
    body.trim().length < 20
      ? `Add a little more for ${expert.first}. A couple of sentences is plenty.`
      : null;

  useEffect(() => {
    titleRef.current?.focus();
    const onKey = (e) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const send = () => {
    setTried(true);
    if (titleErr || bodyErr) return;
    onSent({ title: title.trim(), body: body.trim() });
  };

  return (
    <div className="mf-overlay" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="mf-modal" role="dialog" aria-modal="true" aria-labelledby="mf-compose-title">
        <div className="mf-modal-head">
          <Avatar person={expert} size={40} />
          <div className="mf-grow">
            <h2 id="mf-compose-title" className="mf-h2" style={{ fontSize: 16 }}>
              Message {expert.first}
            </h2>
            <p className="mf-sub">
              {expert.headline}
              {expert.agency ? ` @ ${expert.agency}` : ''}
            </p>
          </div>
          <button type="button" className="mf-iconbtn" aria-label="Close" onClick={onClose}>
            <Icon name="x" />
          </button>
        </div>
        <div className="mf-modal-body">
          <div className="mf-field">
            <label htmlFor="mf-c-title">What do you need help with?</label>
            <input
              id="mf-c-title"
              ref={titleRef}
              className="mf-input"
              value={title}
              maxLength={120}
              aria-invalid={tried && !!titleErr}
              onChange={(e) => setTitle(e.target.value)}
            />
            {tried && titleErr && <p className="mf-err">{titleErr}</p>}
          </div>
          <div className="mf-field">
            <label htmlFor="mf-c-body">Message</label>
            <textarea
              id="mf-c-body"
              className="mf-textarea"
              value={body}
              aria-invalid={tried && !!bodyErr}
              onChange={(e) => setBody(e.target.value)}
            />
            {tried && bodyErr ? (
              <p className="mf-err">{bodyErr}</p>
            ) : (
              <p className="mf-hint">Your org, what you've tried, and when you'd like to talk.</p>
            )}
          </div>
          <ProtoNote tag="NEW">
            Sending creates a case with no calls: the first line is the case title, the message is
            its first message and description. Errors are checked on Send and keep what was typed.
            Signed out, Message opens sign-in first and comes back here.
          </ProtoNote>
        </div>
        <div className="mf-modal-foot">
          <span className="mf-reason">
            <Icon name="clock" size={13} /> {replyLine(expert)}
          </span>
          <button type="button" className="mf-btn mf-btn-primary" onClick={send}>
            <Icon name="send" size={14} /> Send message
          </button>
        </div>
      </div>
    </div>
  );
}

// ═════════════════════════════════════════════════════════════════════════════════════════════
// 3. CASE — opened by a message, no calls yet
// ═════════════════════════════════════════════════════════════════════════════════════════════

// Expert lens, not bookable: the two missing pieces of "bookable", inline on the case.
function BookableSetup() {
  const [phoneOk, setPhoneOk] = useState(false);
  const [calOk, setCalOk] = useState(false);
  const done = phoneOk && calOk;
  return (
    <div className="mf-card mf-pad" style={{ marginTop: 14 }}>
      <div style={{ display: 'flex', gap: 12, alignItems: 'center' }}>
        <span className={`mf-banner-icon ${done ? 'mf-tint-success' : 'mf-tint-primary'}`}>
          <Icon name={done ? 'check' : 'calendar'} />
        </span>
        <div className="mf-grow">
          <p className="mf-banner-title">
            {done
              ? `${CLIENT.short} can now book a call with you`
              : `Let ${CLIENT.short} book a call with you`}
          </p>
          <p className="mf-banner-sub">
            {done
              ? 'Book a call now shows on your profile and in this case.'
              : "Verify your mobile and connect a calendar, and they can pick a time you're free, right here."}
          </p>
        </div>
      </div>
      <div className="mf-steps">
        <PhoneStep verified={phoneOk} onVerified={() => setPhoneOk(true)} />
        {calOk ? (
          <div className="mf-step">
            <span className="mf-step-icon mf-tint-success">
              <Icon name="check" size={16} />
            </span>
            <div className="mf-grow">
              <p className="mf-step-title">Google Calendar connected</p>
            </div>
          </div>
        ) : (
          <div className="mf-step">
            <span className="mf-step-icon mf-tint-primary">
              <Icon name="calendar" size={16} />
            </span>
            <div className="mf-grow">
              <p className="mf-step-title">Connect a calendar</p>
              <p className="mf-step-sub">
                So Balo only offers times you're free. You'll come straight back here.
              </p>
              <div className="mf-step-actions">
                <ProviderButton provider="google" onClick={() => setCalOk(true)} />
                <ProviderButton provider="microsoft" onClick={() => setCalOk(true)} />
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

function CaseScreen({ expert, lens, replied, missed, firstVisit, onDismissWelcome, sentTitle }) {
  const composerRef = useRef(null);
  const setupRef = useRef(null);
  const isClient = lens === 'client';
  const title = sentTitle ?? EXAMPLE.title;
  // The missed-call state is the expert's, mid-conversation: Call now is mostly used after a
  // "just call me" in the thread, so the thread already has a reply in it.
  const showMissed = !isClient && missed;

  const missedThread = [
    {
      id: 'm1',
      side: 'client',
      person: { ...CLIENT, hue: 'g' },
      name: CLIENT.name,
      time: '10:42 am',
      text: EXAMPLE.body(expert.first),
    },
    {
      id: 'm2',
      side: 'expert',
      person: expert,
      name: expert.name,
      time: '11:20 am',
      text: `${REPLY_TEXT} No need to book, just call me when you have it.`,
    },
    {
      id: 'm3',
      side: 'client',
      person: { ...CLIENT, hue: 'g' },
      name: CLIENT.name,
      time: '3:43 pm',
      text: VOICEMAIL,
    },
  ];

  const askToBook = () => {
    if (composerRef.current) {
      composerRef.current.value = CALL.askToBook;
      composerRef.current.focus();
    }
  };

  const messages = showMissed
    ? missedThread
    : [
        {
          id: 'm1',
          side: 'client',
          person: { ...CLIENT, hue: 'g' },
          name: CLIENT.name,
          time: '10:42 am',
          text: EXAMPLE.body(expert.first),
        },
        ...(replied
          ? [
              {
                id: 'm2',
                side: 'expert',
                person: expert,
                name: expert.name,
                time: '11:20 am',
                text: REPLY_TEXT,
              },
            ]
          : []),
      ];

  let banner = null;
  if (showMissed) {
    banner = (
      <div className="mf-banner">
        <span className="mf-banner-icon mf-tint-primary">
          <Icon name="phone" />
        </span>
        <div className="mf-grow">
          <p className="mf-banner-title">
            {CALL.missedTitle(`${CLIENT.name} @ ${CLIENT.company}`)}
          </p>
          <p className="mf-banner-sub">
            {expert.bookable
              ? `Reply here, or ask ${CLIENT.short} to book a time.`
              : `Reply here, or set up bookings so ${CLIENT.short} can pick a time you're free.`}
          </p>
        </div>
        <button
          type="button"
          className="mf-btn mf-btn-primary mf-btn-sm"
          onClick={() => composerRef.current?.focus()}
        >
          Reply
        </button>
        {expert.bookable ? (
          <button type="button" className="mf-btn mf-btn-outline mf-btn-sm" onClick={askToBook}>
            <Icon name="calendar" size={14} /> Ask to book
          </button>
        ) : (
          <button
            type="button"
            className="mf-btn mf-btn-outline mf-btn-sm"
            onClick={() =>
              setupRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' })
            }
          >
            <Icon name="calendar" size={14} /> Set up bookings
          </button>
        )}
      </div>
    );
  } else if (isClient && !replied) {
    banner = (
      <div className="mf-banner">
        <span className="mf-banner-icon mf-tint-primary">
          <Icon name="clock" />
        </span>
        <div className="mf-grow">
          <p className="mf-banner-title">Message sent to {expert.first}</p>
          <p className="mf-banner-sub">
            {replyLine(expert)}. We'll email you when {expert.first} replies.
          </p>
        </div>
      </div>
    );
  } else if (isClient && replied && expert.bookable) {
    banner = (
      <div className="mf-banner">
        <span className="mf-banner-icon mf-tint-primary">
          <Icon name="calendar" />
        </span>
        <div className="mf-grow">
          <p className="mf-banner-title">Ready to talk it through?</p>
          <p className="mf-banner-sub">Book a call with {expert.first}. It joins this case.</p>
        </div>
        <button type="button" className="mf-btn mf-btn-primary mf-btn-sm">
          <Icon name="video" size={14} /> Book a call
        </button>
      </div>
    );
  } else if (!isClient && !replied) {
    banner = (
      <div className="mf-banner">
        <span className="mf-banner-icon mf-tint-primary">
          <Icon name="message" />
        </span>
        <div className="mf-grow">
          <p className="mf-banner-title">
            {CLIENT.name} @ {CLIENT.company} messaged you
          </p>
          <p className="mf-banner-sub">Reply to get things moving.</p>
        </div>
        <button
          type="button"
          className="mf-btn mf-btn-primary mf-btn-sm"
          onClick={() => composerRef.current?.focus()}
        >
          Reply
        </button>
      </div>
    );
  }

  const bannerNote = (() => {
    if (showMissed)
      return (
        <ProtoNote tag="NEW">
          Nudge kind <code>missed_call</code> (expert). Opens on the latest client call that went
          unanswered with no expert message, booking or connected call after it, and clears on any
          of those. Never “Call back”: a missed call leads to a message or a booking, not another
          ring. {CLIENT.first}'s message in the thread is what they left from the call room — an
          ordinary message in their own words. {expert.bookable ? 'Ask to book' : 'Set up bookings'}
          {expert.bookable
            ? ' fills the composer with a line the expert can edit before sending; clients book from the case already.'
            : ' jumps to the bookable steps below (BAL-706).'}{' '}
          Harness: Bookable.
        </ProtoNote>
      );
    if (isClient && !replied)
      return (
        <ProtoNote tag="NEW">
          Nudge kind <code>awaiting_reply</code>: information only, no button — booking lives in the
          Calls card and the party card. Nothing says Balo follows up.
        </ProtoNote>
      );
    if (isClient && replied && expert.bookable)
      return (
        <ProtoNote>
          The existing <code>nothing_booked</code> nudge, once there's a reply.
        </ProtoNote>
      );
    if (isClient && replied)
      return (
        <ProtoNote>
          No nudge: nothing can be booked yet, and a nudge never offers a dead button. They arrange
          a time in the thread; Call now still appears when {expert.first} is online (ADR-1058,
          unchanged).
        </ProtoNote>
      );
    if (!isClient && !replied)
      return (
        <ProtoNote tag="NEW">
          Nudge kind <code>reply_needed</code>. Retrospective copy names the person, “@ Company” on
          first mention. Reply focuses the composer.
        </ProtoNote>
      );
    return null;
  })();

  return (
    <div className="mf-case">
      {!isClient && firstVisit && !showMissed && (
        <>
          <div className="mf-banner mf-banner-quiet" style={{ marginTop: 0, marginBottom: 18 }}>
            <span className="mf-banner-icon mf-tint-primary">
              <Icon name="sparkles" />
            </span>
            <div className="mf-grow">
              <p className="mf-banner-title">Welcome to the new Balo, {expert.first}</p>
              <p className="mf-banner-sub">
                Your profile, availability, reviews and history came across. Take a look when you
                have a minute.
              </p>
            </div>
            <button type="button" className="mf-btn mf-btn-outline mf-btn-sm">
              Finish setup <Icon name="arrowRight" size={14} />
            </button>
            <button
              type="button"
              className="mf-iconbtn"
              aria-label="Dismiss"
              onClick={onDismissWelcome}
            >
              <Icon name="x" size={15} />
            </button>
          </div>
          <ProtoNote tag="NEW">
            First visit from the email link: the expert lands here after first sign-in (email code,
            no password), not on the dashboard. One-time, dismissible. Harness: First visit.
          </ProtoNote>
        </>
      )}

      <p
        className="mf-crumb"
        style={!isClient && firstVisit && !showMissed ? { marginTop: 18 } : undefined}
      >
        Cases
      </p>
      <div className="mf-case-head">
        <div className="mf-grow">
          <h1 className="mf-h1">{title}</h1>
          <p className="mf-case-meta">
            Opened today ·{' '}
            {isClient ? (
              <>
                with {expert.name}
                {expert.agency ? ` @ ${expert.agency}` : ''}
              </>
            ) : (
              <>
                for {CLIENT.name} @ {CLIENT.company}
              </>
            )}
          </p>
        </div>
        {isClient && (
          <button type="button" className="mf-btn mf-btn-outline mf-btn-sm">
            <Icon name="briefcase" size={14} /> Convert to project
          </button>
        )}
      </div>

      {banner}
      {bannerNote}

      {!isClient && !expert.bookable && (
        <>
          <div ref={setupRef}>
            <BookableSetup />
          </div>
          <ProtoNote tag="NEW">
            The incentive at the moment it matters. Bookable = calendar + availability + verified
            mobile (decision 12); availability came across from Bubble, so this asks for the other
            two, phone first because it stays on the page. Same steps, same order, wherever a
            calendar is connected (EOI, here, Settings). Calendar connect returns here via{' '}
            <code>returnTo</code>. Prospective copy names the company.
          </ProtoNote>
        </>
      )}

      <div className="mf-case-grid">
        <div className="mf-case-main">
          <div className="mf-card mf-pad">
            <h2 className="mf-h2">Conversation</h2>
            <div className="mf-thread">
              {messages.map((m) => {
                const own = (isClient && m.side === 'client') || (!isClient && m.side === 'expert');
                return (
                  <div key={m.id} className="mf-msg" data-own={own}>
                    <Avatar person={m.person} size={30} />
                    <div>
                      <p className="mf-msg-meta">
                        {own ? 'You' : m.name} · {m.time}
                      </p>
                      <div className="mf-bubble">{m.text}</div>
                    </div>
                  </div>
                );
              })}
            </div>
            <div className="mf-composer">
              <textarea
                ref={composerRef}
                rows={1}
                placeholder={isClient ? `Message ${expert.first}…` : `Reply to ${CLIENT.first}…`}
              />
              <button type="button" className="mf-iconbtn" aria-label="Attach a file">
                <Icon name="paperclip" size={16} />
              </button>
              <button type="button" className="mf-btn mf-btn-primary mf-btn-sm" aria-label="Send">
                <Icon name="send" size={14} />
              </button>
            </div>
          </div>
          {isClient && expert.bookable ? (
            <>
              <div className="mf-card mf-pad">
                <h2 className="mf-h2">Calls</h2>
                <p className="mf-empty-note">
                  Book a call with {expert.first} when you're ready. It lands here.
                </p>
                <button
                  type="button"
                  className="mf-btn mf-btn-outline mf-btn-sm"
                  style={{ marginTop: 10 }}
                >
                  <Icon name="video" size={14} /> Book a call
                </button>
              </div>
              <ProtoNote tag="NEW">
                consultation-list.tsx says it has no empty state because booking created every case.
                Message-first cases are the first zero-call cases, so it gains one: invitation copy,
                never “No calls yet” (CLAUDE.md).
              </ProtoNote>
            </>
          ) : (
            <ProtoNote tag="CHANGED">
              Calls card hidden while there are no calls and nothing to act on in it:{' '}
              {isClient
                ? `${expert.first} can't be booked yet, so there is no call to make or show.`
                : 'experts never book, and the card would only hold a record of calls.'}{' '}
              It appears with the first booked call. Everything else here is the existing case
              surface.
            </ProtoNote>
          )}
        </div>

        <div className="mf-case-rail">
          <div className="mf-card mf-pad">
            {isClient ? (
              <>
                <div className="mf-party">
                  <Avatar person={expert} size={44} />
                  <div className="mf-grow">
                    <p className="mf-party-name">{expert.name}</p>
                    <p className="mf-sub">
                      {expert.headline}
                      {expert.agency ? ` @ ${expert.agency}` : ''}
                    </p>
                  </div>
                </div>
                <div style={{ marginTop: 14 }}>
                  <div className="mf-kv">
                    <span>Rate</span>
                    <span>A${expert.rate.toFixed(2)} / min</span>
                  </div>
                </div>
                {expert.bookable ? (
                  <>
                    <button
                      type="button"
                      className="mf-btn mf-btn-outline mf-btn-block"
                      style={{ marginTop: 10 }}
                    >
                      <Icon name="video" size={15} /> Book a call
                    </button>
                    <p className="mf-empty-note" style={{ textAlign: 'center' }}>
                      Next free: today, 2:00 pm
                    </p>
                  </>
                ) : (
                  <p className="mf-empty-note">
                    Arrange a time with {expert.first} in the conversation.
                  </p>
                )}
              </>
            ) : (
              <>
                <div className="mf-party">
                  <Avatar person={{ ...CLIENT, hue: 'g' }} size={44} />
                  <div className="mf-grow">
                    <p className="mf-party-name">{CLIENT.name}</p>
                    <p className="mf-sub">{CLIENT.company}</p>
                  </div>
                </div>
                <div style={{ marginTop: 14 }}>
                  <div className="mf-kv">
                    <span>Your rate</span>
                    <span>A${expert.rate.toFixed(2)} / min</span>
                  </div>
                </div>
              </>
            )}
          </div>
          {isClient && (
            <ProtoNote>
              Party card: Book a call only when bookable. Call now is unchanged and appears when{' '}
              {expert.first} is online.
            </ProtoNote>
          )}
          <div className="mf-card mf-pad">
            <h2 className="mf-h2" style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <Icon name="folder" size={15} /> Files
            </h2>
            <p className="mf-empty-note">Files shared in the conversation collect here.</p>
          </div>
        </div>
      </div>
    </div>
  );
}

// ═════════════════════════════════════════════════════════════════════════════════════════════
// 4. EOI — calendar step at submit
// ═════════════════════════════════════════════════════════════════════════════════════════════

const EOI_DRAFT =
  'I migrated 40+ Process Builder processes to Flow for a freight business last year, including approval routing like yours. I would start with an inventory and a risk-ranked cut-over plan, then move the approval processes in two waves so nothing stalls mid-month.';

// Stand-in mark only. Production: <GoogleIcon /> / <MicrosoftIcon /> from
// calendar-provider-icons.tsx — every Google or Microsoft button uses the official logo.
function ProviderButton({ provider, onClick }) {
  const g = provider === 'google';
  return (
    <button type="button" className="mf-btn mf-btn-outline mf-btn-sm" onClick={onClick}>
      <span className="mf-gmark" aria-hidden="true" title="Official logo goes here" />
      {g ? 'Google Calendar' : 'Microsoft Outlook'}
    </button>
  );
}

// Inline phone step: the field is there from the start; the code entry replaces it in place.
// Production: PhoneVerificationFlow (components/balo/phone-verification-flow.tsx) in a compact
// inline variant — same stages (entry → otp → verified), same eight error states, same
// libphonenumber-js mobile-only validation, auto-submit on the sixth digit.
const OTP_LEN = 6;
const formatAuMobile = (digits) =>
  digits
    .replace(/^0/, '')
    .replace(/^(\d{3})(\d{0,3})(\d{0,3}).*/, '$1 $2 $3')
    .trim();

function PhoneStep({ verified, onVerified }) {
  const [stage, setStage] = useState(verified ? 'verified' : 'entry');
  const [phone, setPhone] = useState('');
  const [code, setCode] = useState('');
  const [error, setError] = useState(null);
  const [secs, setSecs] = useState(0);
  const telRef = useRef(null);
  const codeRef = useRef(null);

  useEffect(() => setStage(verified ? 'verified' : 'entry'), [verified]);
  useEffect(() => {
    if (stage === 'otp') codeRef.current?.focus();
  }, [stage]);
  useEffect(() => {
    if (secs <= 0) return undefined;
    const t = setTimeout(() => setSecs((s) => s - 1), 1000);
    return () => clearTimeout(t);
  }, [secs]);

  const digits = phone.replace(/\D/g, '');
  const valid = /^0?4\d{8}$/.test(digits); // demo only: AU mobiles
  const shown = `+61 ${formatAuMobile(digits || '412345678')}`;

  const send = () => {
    if (!valid) {
      setError('Enter a mobile number, like 0412 345 678.');
      telRef.current?.focus();
      return;
    }
    setError(null);
    setCode('');
    setStage('otp');
    setSecs(30);
  };

  const onCode = (value) => {
    const c = value.replace(/\D/g, '').slice(0, OTP_LEN);
    setCode(c);
    setError(null);
    if (c.length === OTP_LEN) {
      if (c === '111111') {
        setError('That code didn’t match. 2 attempts left.');
        return;
      }
      setStage('verified');
      onVerified();
    }
  };

  if (stage === 'verified') {
    return (
      <div className="mf-step">
        <span className="mf-step-icon mf-tint-success">
          <Icon name="check" size={16} />
        </span>
        <div className="mf-grow">
          <p className="mf-step-title">Mobile verified</p>
          <p className="mf-step-sub">
            {shown} ·{' '}
            <button type="button" className="mf-textlink" onClick={() => setStage('entry')}>
              Change
            </button>
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="mf-step">
      <span className="mf-step-icon mf-tint-primary">
        <Icon name="phone" size={16} />
      </span>
      <div className="mf-grow">
        <p className="mf-step-title">Verify your mobile number</p>
        {stage === 'entry' ? (
          <>
            <p className="mf-step-sub">
              We'll text you when a client is waiting in your call room.
            </p>
            <form
              className="mf-phone-row"
              onSubmit={(e) => {
                e.preventDefault();
                send();
              }}
            >
              <button type="button" className="mf-cc" aria-label="Country: Australia, +61">
                AU +61 <Icon name="chevronDown" size={13} />
              </button>
              <input
                ref={telRef}
                className="mf-tel"
                type="tel"
                inputMode="tel"
                autoComplete="tel-national"
                placeholder="0412 345 678"
                aria-label="Mobile number"
                aria-invalid={!!error}
                value={phone}
                onChange={(e) => {
                  setPhone(e.target.value);
                  setError(null);
                }}
              />
              <button
                type="submit"
                className="mf-btn mf-btn-outline mf-btn-sm"
                style={{ height: 40 }}
              >
                Send code
              </button>
            </form>
          </>
        ) : (
          <>
            <p className="mf-step-sub">
              Enter the 6-digit code sent to {shown} ·{' '}
              <button type="button" className="mf-textlink" onClick={() => setStage('entry')}>
                Change number
              </button>
            </p>
            <div className="mf-otp" onClick={() => codeRef.current?.focus()}>
              {Array.from({ length: OTP_LEN }, (_, i) => (
                <span
                  key={i}
                  className="mf-otp-box"
                  data-active={i === Math.min(code.length, OTP_LEN - 1)}
                  data-error={!!error}
                >
                  {code[i] ?? ''}
                </span>
              ))}
              <input
                ref={codeRef}
                inputMode="numeric"
                autoComplete="one-time-code"
                aria-label="Verification code"
                value={code}
                onChange={(e) => onCode(e.target.value)}
              />
            </div>
            <p className="mf-step-sub" style={{ marginTop: 8 }}>
              {secs > 0 ? (
                `Resend in ${secs}s`
              ) : (
                <button type="button" className="mf-textlink" onClick={() => setSecs(30)}>
                  Resend code
                </button>
              )}
            </p>
          </>
        )}
        {error && <p className="mf-err">{error}</p>}
      </div>
    </div>
  );
}

function EoiScreen({ calendar, setCalendar, viewer, phone, setPhone }) {
  const covering = viewer === 'covering';
  const [draft, setDraft] = useState(EOI_DRAFT);
  const [sent, setSent] = useState(false);
  const [phoneJust, setPhoneJust] = useState(false);

  useEffect(() => setSent(false), [calendar, viewer, phone]);
  useEffect(() => {
    if (phone === 'none') setPhoneJust(false);
  }, [phone]);

  const calOk = calendar !== 'none';
  const phoneOk = phone === 'verified';
  const draftOk = draft.trim().length >= 20;

  // Two gates at EOI: a connected calendar and a verified mobile (decision 12).
  // Payout details never block (decision 10).
  let reason = null;
  if (!phoneOk)
    reason = covering
      ? 'Your teammate needs a verified mobile first'
      : 'Verify your mobile number to send';
  else if (!calOk)
    reason = covering
      ? 'Your teammate needs a calendar connected first'
      : 'Connect a calendar to send';
  else if (!draftOk) reason = 'Add a few words about why you’re a strong fit';

  const showPhoneRow = !phoneOk || phoneJust;
  const showSteps = !calOk || calendar === 'just' || showPhoneRow;

  return (
    <div className="mf-eoi-wrap">
      <div className="mf-card mf-pad">
        <span className="mf-badge mf-tint-primary">
          <Icon name="sparkles" size={12} /> Invited by Balo
        </span>
        <h1 className="mf-h1" style={{ marginTop: 10 }}>
          Move approval processes to Flow before Process Builder retires
        </h1>
        <p className="mf-sub" style={{ marginTop: 4 }}>
          {CLIENT.company} · Posted 2 days ago
        </p>
        <div className="mf-meta-row">
          <span className="mf-pill">Fixed price · A$8k–12k</span>
          <span className="mf-pill">Start in January</span>
          <span className="mf-pill">Sales Cloud · Flow</span>
        </div>
        <div className="mf-req-body">
          <p>
            We have about 30 Process Builder processes, 9 of them driving quote and discount
            approvals. We need them rebuilt in Flow, tested, and switched over without disrupting
            month-end.
          </p>
        </div>
      </div>
      <ProtoNote>
        The request reads the same whether or not a calendar is connected. Nothing gates viewing or
        drafting.
      </ProtoNote>

      {sent ? (
        <div className="mf-card mf-pad">
          <div style={{ display: 'flex', gap: 10, alignItems: 'center', marginBottom: 12 }}>
            <span className="mf-banner-icon mf-tint-success" style={{ width: 30, height: 30 }}>
              <Icon name="checkCircle" size={16} />
            </span>
            <div>
              <p className="mf-step-title">
                {covering ? 'Interest sent for your teammate' : 'Interest sent'}
              </p>
              <p className="mf-step-sub">
                {CLIENT.short} can read the pitch, message {covering ? 'your teammate' : 'you'} and
                book a discovery call.
              </p>
            </div>
          </div>
          <div className="mf-bubble" style={{ background: 'var(--muted)' }}>
            {draft}
          </div>
          <ProtoNote tag="CHANGED">
            Sent copy now mentions the discovery call, which the calendar makes possible. Withdraw
            stays as today.
          </ProtoNote>
        </div>
      ) : (
        <div className="mf-card mf-pad">
          <div style={{ display: 'flex', gap: 10, alignItems: 'center', marginBottom: 12 }}>
            <span className="mf-banner-icon mf-tint-primary" style={{ width: 30, height: 30 }}>
              <Icon name="sparkles" size={15} />
            </span>
            <div>
              <p className="mf-step-title">
                {covering ? 'Express interest for your teammate' : 'Express your interest'}
              </p>
              <p className="mf-step-sub">
                A short, specific pitch starts the conversation with the client.
              </p>
            </div>
          </div>

          <div className="mf-editor">
            <div className="mf-editor-bar" aria-hidden="true">
              <span>B</span>
              <span style={{ fontStyle: 'italic' }}>I</span>
              <span>•</span>
              <span>1.</span>
            </div>
            <textarea
              aria-label="Your expression of interest"
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
            />
          </div>
          {draft.trim() && (
            <p
              className="mf-step-sub"
              style={{ textAlign: 'right', marginTop: 6 }}
              aria-live="polite"
            >
              Draft saved
            </p>
          )}

          {showSteps && (
            <div className="mf-steps">
              <p className="mf-steps-head">Before you send</p>

              {/* Phone first: it happens in place, while the calendar leaves the page for OAuth. */}
              {showPhoneRow && !covering && (
                <PhoneStep
                  verified={phoneOk}
                  onVerified={() => {
                    setPhoneJust(true);
                    setPhone('verified');
                  }}
                />
              )}
              {!phoneOk && covering && (
                <div className="mf-step">
                  <span className="mf-step-icon mf-tint-muted">
                    <Icon name="phone" size={16} />
                  </span>
                  <div className="mf-grow">
                    <p className="mf-step-title">Your teammate needs to verify a mobile number</p>
                    <p className="mf-step-sub">They can do it in Expert Settings → Profile.</p>
                  </div>
                </div>
              )}

              {/* Calendar */}
              {calendar === 'none' && !covering && (
                <div className="mf-step">
                  <span className="mf-step-icon mf-tint-primary">
                    <Icon name="calendar" size={16} />
                  </span>
                  <div className="mf-grow">
                    <p className="mf-step-title">Connect a calendar</p>
                    <p className="mf-step-sub">
                      {CLIENT.short} books discovery calls from your interest, so Balo needs to know
                      when you're free.
                    </p>
                    <div className="mf-step-actions">
                      <ProviderButton provider="google" onClick={() => setCalendar('just')} />
                      <ProviderButton provider="microsoft" onClick={() => setCalendar('just')} />
                    </div>
                    <p className="mf-step-sub" style={{ marginTop: 8 }}>
                      Your draft is kept. You'll come straight back here.
                    </p>
                  </div>
                </div>
              )}
              {calendar === 'none' && covering && (
                <div className="mf-step">
                  <span className="mf-step-icon mf-tint-muted">
                    <Icon name="calendar" size={16} />
                  </span>
                  <div className="mf-grow">
                    <p className="mf-step-title">Your teammate needs to connect a calendar</p>
                    <p className="mf-step-sub">
                      They can connect one in Expert Settings → Schedule. This draft stays here
                      until then.
                    </p>
                  </div>
                </div>
              )}
              {calendar === 'just' && (
                <div className="mf-step">
                  <span className="mf-step-icon mf-tint-success">
                    <Icon name="check" size={16} />
                  </span>
                  <div className="mf-grow">
                    <p className="mf-step-title">Google Calendar connected</p>
                    <p className="mf-step-sub">
                      {CLIENT.short} can book a discovery call once you send.
                    </p>
                  </div>
                </div>
              )}
            </div>
          )}

          <div className="mf-eoi-foot">
            {reason && (
              <span className="mf-reason">
                <Icon name="info" size={13} /> {reason}
              </span>
            )}
            <button
              type="button"
              className="mf-btn mf-btn-primary"
              disabled={!!reason}
              onClick={() => setSent(true)}
            >
              <Icon name="send" size={14} />{' '}
              {covering ? 'Send interest for your teammate' : 'Send interest'}
            </button>
          </div>
        </div>
      )}

      {!sent && (
        <>
          {calendar === 'none' && !covering && (
            <ProtoNote tag="NEW">
              Same-tab redirect to Google/Microsoft, as today, now with <code>returnTo</code> = this
              request. The pitch autosaves as it's typed and is restored on return, so nothing is
              lost. Buttons carry the official logos (GoogleIcon / MicrosoftIcon); the dashed
              squares here are stand-ins. Here they jump straight to “Just connected”.
            </ProtoNote>
          )}
          {calendar === 'none' && covering && (
            <ProtoNote tag="NEW">
              An agency admin can't connect a teammate's calendar, so Send stays disabled with the
              reason beside it — the floor-rule pattern, never a failed save.
            </ProtoNote>
          )}
          {showPhoneRow && !covering && (
            <ProtoNote tag="NEW">
              Required at EOI. The field shows straight away (no “Add number” click); Send code
              swaps it for the code entry in place, and the sixth digit verifies. Phone comes first
              because it stays on the page — the calendar step leaves for OAuth. Demo: any 6 digits
              verify, 111111 shows the wrong-code state.
            </ProtoNote>
          )}
          {calendar === 'already' && phoneOk && !phoneJust && (
            <ProtoNote>
              Calendar connected and mobile verified: the card is exactly today's. No “Before you
              send” block.
            </ProtoNote>
          )}
          <ProtoNote>
            Payout details are not asked for here or anywhere before work — they're requested when a
            payout falls due.
          </ProtoNote>
          <ProtoNote>
            submit-eoi.ts checks the same rules server-side. The UI explains; the API enforces.
          </ProtoNote>
        </>
      )}
    </div>
  );
}

// ═════════════════════════════════════════════════════════════════════════════════════════════
// 5. EXPERT EMAIL — "you have a message"
// ═════════════════════════════════════════════════════════════════════════════════════════════

function MailShell({ subject, children, notes }) {
  return (
    <div className="mf-mail-bg">
      <div className="mf-mail-chrome">
        <span>
          <b>From:</b> Balo
        </span>
        <span>
          <b>Subject:</b> {subject}
        </span>
      </div>
      <div className="mf-mail">
        <div className="mf-mail-logo">balo</div>
        {children}
      </div>
      <div style={{ maxWidth: 600, margin: '0 auto' }}>{notes}</div>
    </div>
  );
}

const MOVED_NOTE = (
  <div className="mf-mail-note">
    <b>Balo has moved to a new platform.</b> Your profile, reviews and history came with you. The
    first time you sign in, we'll email a sign-in code to this address. No password needed.
  </div>
);

const EXPERT_FOOT = (
  <div className="mf-mail-foot">
    You're getting this because you're an approved expert on Balo. Replies to clients happen on Balo
    so your conversation and any calls stay in one place.
  </div>
);

function EmailScreen({ expert, signedIn, kind }) {
  const preview = EXAMPLE.body(expert.first);
  const clientWho = `${CLIENT.name} @ ${CLIENT.company}`;

  if (kind === 'missed') {
    const subject = CALL.missedTitle(clientWho);
    return (
      <MailShell
        subject={subject}
        notes={
          <>
            <ProtoNote tag="CHANGED">
              call-missed.tsx, expert arm. “Nothing was counted or charged. Open the case to call
              back.” goes; the next step is a reply or a booking, never a call back. The line under
              the message follows bookable. The subject names the person with “@ Company”
              (retrospective). Harness: Bookable, Expert signed in.
            </ProtoNote>
            <ProtoNote>
              Timing: when {CLIENT.first} leaves a message from the call room, this goes at once
              with the message in it and replaces the ordinary new-message email. Without a message,
              it goes after the existing 10-minute wait (repeat misses fold in; a connected call
              cancels it).
            </ProtoNote>
          </>
        }
      >
        <h2>{subject}</h2>
        <p style={{ marginTop: 8 }}>
          {CLIENT.first} tried to call you at {MISSED_AT} about <b>{EXAMPLE.title}</b>.
        </p>
        <div className="mf-mail-quote">
          <b>{CLIENT.first} left a message</b>
          <p style={{ fontSize: 14 }}>{VOICEMAIL}</p>
        </div>
        <p style={{ marginTop: 4, marginBottom: 18 }}>
          {expert.bookable
            ? `Reply on Balo, or ask ${CLIENT.short} to book a time.`
            : `Reply on Balo, or connect your calendar so ${CLIENT.short} can book a time with you.`}
        </p>
        <a className="mf-mail-cta" href="#case" onClick={(e) => e.preventDefault()}>
          Open the case
        </a>
        {!signedIn && MOVED_NOTE}
        {EXPERT_FOOT}
      </MailShell>
    );
  }

  if (kind === 'admin') {
    const expertWho = `${expert.name}${expert.agency ? ` @ ${expert.agency}` : ''}`;
    const subject = `${clientWho} tried to call ${expertWho}`;
    const tags = [
      signedIn ? 'Signed in' : 'Not signed in to new Balo',
      ...(expert.bookable ? ['Bookable'] : ['No verified mobile', 'No calendar']),
    ];
    return (
      <MailShell
        subject={subject}
        notes={
          <ProtoNote tag="NEW">
            To Balo, on every client call to an expert that goes unanswered (Yomi: all of them),
            with whatever message the client left. The follow-up alert opens at the same time,
            tagged “Tried to call”, and closes when the expert replies, a call is booked or a call
            connects.
          </ProtoNote>
        }
      >
        <h2>{subject}</h2>
        <p style={{ marginTop: 8 }}>
          No answer at {MISSED_AT} on <b>{EXAMPLE.title}</b>.
        </p>
        <div className="mf-mail-quote">
          <b>{CLIENT.first} left a message</b>
          <p style={{ fontSize: 14 }}>{VOICEMAIL}</p>
        </div>
        <div className="mf-tags" style={{ marginTop: 12 }}>
          {tags.map((t) => (
            <span key={t} className="mf-tag">
              {t}
            </span>
          ))}
        </div>
        <a className="mf-mail-cta" href="#case" onClick={(e) => e.preventDefault()}>
          Open the case
        </a>
      </MailShell>
    );
  }

  if (kind === 'bookable') {
    const subject = CALL.bookableNowTitle(expert.first);
    return (
      <MailShell
        subject={subject}
        notes={
          <ProtoNote tag="NEW">
            To the client, when {expert.first} becomes bookable and this open case has nothing
            booked: a call to {expert.first} went unanswered, or the case was opened by message.
            Once per case. In-app twin: Call now → Client → Bookable later.
          </ProtoNote>
        }
      >
        <h2>{subject}</h2>
        <p style={{ marginTop: 8 }}>
          {expert.first} has set up bookings, so you can pick a time that suits you on{' '}
          <b>{EXAMPLE.title}</b>.
        </p>
        <a className="mf-mail-cta" href="#book" onClick={(e) => e.preventDefault()}>
          Book a call
        </a>
      </MailShell>
    );
  }

  return (
    <MailShell
      subject={`${clientWho} sent you a message`}
      notes={
        <>
          <ProtoNote tag="NEW">
            Reply on Balo is the case URL. For an expert not yet signed in to 2.0, it goes through
            first sign-in (email code) and lands in the case, with the one-time welcome strip.
            Harness: Expert → Not yet signed in / Signed in.
          </ProtoNote>
          <ProtoNote>
            Subject and heading are retrospective, so they name the person with “@ Company”. No
            fees, no rates.
          </ProtoNote>
        </>
      }
    >
      <h2>{clientWho} sent you a message</h2>
      <p style={{ marginTop: 8 }}>
        Hi {expert.first}, a client found you on Balo and wants to talk.
      </p>
      <div className="mf-mail-quote">
        <b>{EXAMPLE.title}</b>
        <p style={{ fontSize: 14 }}>
          {preview.length > 160 ? `${preview.slice(0, 157)}…` : preview}
        </p>
      </div>
      <a className="mf-mail-cta" href="#reply" onClick={(e) => e.preventDefault()}>
        Reply on Balo
      </a>
      {!signedIn && MOVED_NOTE}
      {EXPERT_FOOT}
    </MailShell>
  );
}

// ═════════════════════════════════════════════════════════════════════════════════════════════
// 6. ADMIN ALERT — Balo's follow-up list
// ═════════════════════════════════════════════════════════════════════════════════════════════

const ALERTS = [
  {
    id: 'a1',
    client: `${CLIENT.name} @ ${CLIENT.company}`,
    expert: byId('priya'),
    age: '18 min',
    late: false,
    tags: ['Not signed in to new Balo', 'No calendar'],
  },
  {
    id: 'a2',
    client: 'Jordan Lee @ Acme Freight',
    expert: byId('tom'),
    age: '2 h 40 min',
    late: true,
    tags: ['Signed in', 'No calendar'],
  },
  {
    id: 'a3',
    client: 'Ana Costa @ Harbour Health',
    expert: byId('daniel'),
    age: '35 min',
    late: false,
    tags: ['Signed in', 'Bookable'],
  },
  {
    id: 'a4',
    kind: 'call',
    client: 'Kai Nguyen @ Bluegum Energy',
    expert: byId('aisha'),
    age: '6 min',
    late: false,
    tags: ['Tried to call', 'Signed in', 'No verified mobile'],
  },
];

function AdminScreen() {
  return (
    <div className="mf-admin">
      <p className="mf-crumb">Admin</p>
      <h1 className="mf-h1">Needs attention</h1>
      <div className="mf-card" style={{ marginTop: 16 }}>
        <div className="mf-alerts-head">
          <div>
            <h2 className="mf-h2">Waiting on an expert's reply</h2>
            <p className="mf-sub">Closes itself once the expert replies</p>
          </div>
          <span className="mf-pill" style={{ fontWeight: 600 }}>
            {ALERTS.length}
          </span>
        </div>
        {ALERTS.map((a) => (
          <div key={a.id} className="mf-alert-row">
            <Avatar person={a.expert} size={36} />
            <div className="mf-grow">
              <p className="mf-alert-title">
                {a.client} {a.kind === 'call' ? 'tried to call' : 'messaged'} {a.expert.name}
                {a.expert.agency ? ` @ ${a.expert.agency}` : ''}
              </p>
              <p className="mf-alert-sub">
                {a.id === 'a1' && EXAMPLE.title}
                {a.kind === 'call' && `No answer at ${MISSED_AT} · left a message`}
                {a.id !== 'a1' && a.kind !== 'call' && 'Opened a case from the profile'}
              </p>
              <div className="mf-tags">
                {a.tags.map((t) => (
                  <span key={t} className="mf-tag">
                    {t}
                  </span>
                ))}
              </div>
            </div>
            <span className="mf-age" data-late={a.late}>
              {a.age}
            </span>
            <button type="button" className="mf-btn mf-btn-outline mf-btn-sm">
              Open case
            </button>
          </div>
        ))}
      </div>
      <ProtoNote tag="NEW">
        Admin-alert kind <code>case.awaiting_expert_reply</code> with a finder: it opens with the
        first message (plus an admin email) and clears itself on the reply. The age turns amber past
        the reply promise ({COPY.replyWithin}), so the team sees what to chase without a second
        alert. The tags tell them how to reach the expert.
      </ProtoNote>
      <ProtoNote tag="NEW">
        The same alert also opens when a client's call to an expert goes unanswered and nothing from
        the expert follows (a message, a booking or a connected call), tagged “Tried to call”. Balo
        gets an email for every unanswered client call too (Expert email → Balo: missed call).
      </ProtoNote>
    </div>
  );
}

// ═════════════════════════════════════════════════════════════════════════════════════════════
// 7. CALL NOW — when the expert doesn't answer
// ═════════════════════════════════════════════════════════════════════════════════════════════

function CallConfirm({ expert, online, onCall }) {
  const bookFirst = !online && expert.bookable;
  return (
    <div className="mf-confirm-stage">
      <div className="mf-modal" role="dialog" aria-labelledby="mf-call-title">
        <div className="mf-modal-head">
          <Avatar person={expert} size={40} />
          <h2 id="mf-call-title" className="mf-h2" style={{ margin: 0 }}>
            {CALL.confirmTitle(expert.first)}
          </h2>
        </div>
        <div className="mf-modal-body">
          <p>
            {bookFirst ? `${CALL.mayNotBeFree(expert.first)} ` : ''}
            {CALL.confirmBody(expert.first)}
          </p>
          <p className="mf-sub">{CALL.terms(expert.rate)}</p>
        </div>
        <div className="mf-modal-foot">
          <div style={{ display: 'flex', gap: 8, marginLeft: 'auto' }}>
            <button type="button" className="mf-btn mf-btn-outline">
              Not now
            </button>
            {bookFirst ? (
              <>
                <button type="button" className="mf-btn mf-btn-outline" onClick={onCall}>
                  Call anyway
                </button>
                <button type="button" className="mf-btn mf-btn-primary">
                  <Icon name="calendar" size={15} /> Book a time
                </button>
              </>
            ) : (
              <button type="button" className="mf-btn mf-btn-primary" onClick={onCall}>
                <Icon name="phone" size={15} /> Call now
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

function CallRinging({ expert, onStop }) {
  return (
    <div className="mf-room">
      <div className="mf-room-av mf-room-ring">
        <Avatar person={expert} size={72} />
      </div>
      <div>
        <h1>{CALL.callingTitle(expert.first)}</h1>
        <p className="mf-room-sub" style={{ marginTop: 6 }}>
          {CALL.callingBody(expert.first)}
        </p>
        <p className="mf-room-sub" style={{ marginTop: 4, fontSize: 13 }}>
          {CALL.ringRemaining(32)}
        </p>
      </div>
      <div className="mf-room-actions">
        <button type="button" className="mf-btn mf-btn-outline" onClick={onStop}>
          Stop calling
        </button>
      </div>
    </div>
  );
}

function CallEnded({ expert, outcome }) {
  const [draft, setDraft] = useState('');
  const [sent, setSent] = useState(null);
  const [error, setError] = useState(false);
  const declined = outcome === 'declined';

  const send = () => {
    if (draft.trim().length === 0) {
      setError(true);
      return;
    }
    setSent(draft.trim());
    setError(false);
  };

  return (
    <>
      <div className="mf-room">
        <div className="mf-room-av">
          <Avatar person={expert} size={72} />
          <span className="mf-room-badge">
            <Icon name="phone" size={14} />
          </span>
        </div>
        <div>
          <h1>{declined ? CALL.declinedTitle(expert.first) : CALL.noAnswerTitle(expert.first)}</h1>
          <p className="mf-room-sub" style={{ marginTop: 6 }}>
            {declined ? CALL.declinedBody(expert) : CALL.noAnswerBody(expert)}
          </p>
        </div>

        <div className="mf-room-msg">
          {sent ? (
            <div className="mf-room-sent">
              <Icon name="checkCircle" size={18} />
              <div>
                <p>{CALL.sent(expert.first)}</p>
                <p>“{sent}”</p>
              </div>
            </div>
          ) : (
            <>
              <label htmlFor="mf-voicemail">{CALL.leaveLabel(expert.first)}</label>
              <textarea
                id="mf-voicemail"
                value={draft}
                placeholder={CALL.leavePlaceholder}
                aria-invalid={error}
                aria-describedby={error ? 'mf-voicemail-err' : undefined}
                onChange={(e) => {
                  setDraft(e.target.value);
                  if (error) setError(false);
                }}
              />
              {error && (
                <p id="mf-voicemail-err" className="mf-err">
                  Write a message to send it.
                </p>
              )}
              <div className="mf-room-msg-foot">
                <button type="button" className="mf-btn mf-btn-primary mf-btn-sm" onClick={send}>
                  <Icon name="send" size={14} /> Send
                </button>
              </div>
            </>
          )}
        </div>

        <div className="mf-room-actions">
          {expert.bookable && (
            <button type="button" className="mf-btn mf-btn-primary">
              <Icon name="calendar" size={15} /> Book a time
            </button>
          )}
          <button type="button" className="mf-btn mf-btn-outline">
            Back to the case
          </button>
        </div>
      </div>
      {sent && (
        <div className="mf-toast" role="status">
          <Icon name="checkCircle" size={18} />
          <p style={{ fontWeight: 600 }}>Message sent</p>
        </div>
      )}
    </>
  );
}

function MissedNotice({ title, body, primary, icon = 'phone' }) {
  return (
    <div className="mf-toast mf-toast-static" role="status">
      <span className="mf-banner-icon mf-tint-primary">
        <Icon name={icon} size={16} />
      </span>
      <div className="mf-grow">
        <p style={{ fontWeight: 600 }}>{title}</p>
        <p className="mf-sub">{body}</p>
        <div className="mf-toast-actions">
          <button type="button" className="mf-btn mf-btn-primary mf-btn-sm">
            {primary}
          </button>
          <button type="button" className="mf-btn mf-btn-outline mf-btn-sm">
            Dismiss
          </button>
        </div>
      </div>
    </div>
  );
}

function CallScreen({ expert, side, step, setStep, online }) {
  if (side === 'expert') {
    return (
      <div className="mf-call-wrap">
        <MissedNotice
          title={CALL.missedTitle(`${CLIENT.name} @ ${CLIENT.company}`)}
          body={CALL.missedBody(MISSED_AT)}
          primary="Reply"
        />
        <ProtoNote tag="CHANGED">
          The expert's missed-call notice (toast and bell item) offers <b>Reply</b>, which opens the
          case at the composer. It used to say Call back. A client still gets Call back when an
          expert's call to them is missed: a client calling the expert is what Call now is for.
        </ProtoNote>
        <ProtoNote>
          On the case the expert also gets the missed-call nudge (Case → Expert → Missed call) and,
          by email, the missed-call email (Expert email → Missed call).
        </ProtoNote>
      </div>
    );
  }

  if (step === 'later') {
    return (
      <div className="mf-call-wrap">
        <MissedNotice
          title={CALL.bookableNowTitle(expert.first)}
          body={`Pick a time that suits you on “${EXAMPLE.title}”.`}
          primary="Book a call"
          icon="calendar"
        />
        <ProtoNote tag="NEW">
          The client's in-app notice when {expert.first} becomes bookable after a missed call (or on
          a case opened by message), with nothing booked yet. Once per case. Email twin: Expert
          email → Bookable now. It shows here as a bell item, not a sticky toast.
        </ProtoNote>
      </div>
    );
  }

  return (
    <div className="mf-call-wrap">
      {step === 'confirm' && (
        <>
          <CallConfirm expert={expert} online={online} onCall={() => setStep('calling')} />
          <ProtoNote tag="CHANGED">
            The confirm never says how {expert.first} is reached and drops “nothing is charged”. It
            reads the same online or offline. The one exception is an offline expert who is
            bookable: today's book-first buttons stay, with “{CALL.mayNotBeFree(expert.first)}”
            Harness: Online, Bookable.
          </ProtoNote>
        </>
      )}
      {step === 'calling' && (
        <>
          <CallRinging expert={expert} onStop={() => setStep('confirm')} />
          <ProtoNote tag="CHANGED">
            No “We've texted {expert.first}” / “We've let {expert.first} know”, and no charge line.
            The ring itself is unchanged: 45 seconds, or 2 minutes when a text went out. Stop
            calling shows the toast “Call stopped.” Harness: Step → No answer / Declined.
          </ProtoNote>
        </>
      )}
      {(step === 'no_answer' || step === 'declined') && (
        <>
          <CallEnded key={step} expert={expert} outcome={step} />
          <ProtoNote tag="NEW">
            The message box. Send posts to the case conversation as {CLIENT.first}'s own message.
            The expert's missed-call email then goes at once with the message in it, instead of the
            usual new-message email; with no message, the existing email still goes after 10
            minutes. Balo is emailed for every unanswered client call and the follow-up alert opens.
            Book a time shows only when {expert.first} is bookable.
          </ProtoNote>
          {step === 'declined' && (
            <ProtoNote>
              Declined gets the same box. It opens no missed-call nudge or alert: {expert.first}{' '}
              chose “Not now” and knows the call happened.
            </ProtoNote>
          )}
        </>
      )}
    </div>
  );
}

// ═════════════════════════════════════════════════════════════════════════════════════════════
// Harness
// ═════════════════════════════════════════════════════════════════════════════════════════════

const SCREENS = [
  ['search', 'Search'],
  ['profile', 'Profile'],
  ['case', 'Case'],
  ['call', 'Call now'],
  ['eoi', 'EOI'],
  ['email', 'Expert email'],
  ['admin', 'Admin alert'],
];

function readParams() {
  try {
    return Object.fromEntries(new URLSearchParams(window.location.search));
  } catch {
    return {};
  }
}

export default function MessageFirstExperts() {
  const p = useMemo(readParams, []);
  const [screen, setScreen] = useState(p.screen ?? 'search');
  const [timeframe, setTimeframe] = useState(p.timeframe ?? '3days');
  const [windowState, setWindowState] = useState(p.window ?? 'some');
  const [bookable, setBookable] = useState(p.bookable ?? 'no');
  const [lens, setLens] = useState(p.lens ?? 'client');
  const [replied, setReplied] = useState(p.replied ?? 'no');
  const [missed, setMissed] = useState(p.missed ?? 'no');
  const [callSide, setCallSide] = useState(p.side ?? 'client');
  const [callStep, setCallStep] = useState(p.step ?? 'confirm');
  const [online, setOnline] = useState(p.online ?? 'no');
  const [emailKind, setEmailKind] = useState(p.email ?? 'message');
  const [firstVisit, setFirstVisit] = useState(p.first ?? 'yes');
  const [calendar, setCalendar] = useState(p.calendar ?? 'none');
  const [viewer, setViewer] = useState(p.viewer ?? 'invited');
  const [phone, setPhone] = useState(p.phone ?? 'none');
  const [signedIn, setSignedIn] = useState(p.signedin ?? 'no');
  const [expertId, setExpertId] = useState(p.expert ?? 'priya');
  const [composeFor, setComposeFor] = useState(null);
  const [sentTitle, setSentTitle] = useState(null);

  const expert = { ...byId(expertId), bookable: bookable === 'yes' };

  const openProfile = (e) => {
    setExpertId(e.id);
    setBookable(e.bookable ? 'yes' : 'no');
    setScreen('profile');
    window.scrollTo?.(0, 0);
  };
  const openComposer = (e) => {
    setExpertId(e.id);
    setBookable(e.bookable ? 'yes' : 'no');
    setComposeFor(e.id);
  };
  const onSent = ({ title }) => {
    setComposeFor(null);
    setSentTitle(title);
    setLens('client');
    setReplied('no');
    setScreen('case');
    window.scrollTo?.(0, 0);
  };

  const yesNo = [
    ['yes', 'Yes'],
    ['no', 'No'],
  ];

  return (
    <div className="mf-root">
      <style>{CSS}</style>
      <div className="proto-bar">
        <Seg label="Screen" value={screen} options={SCREENS} onChange={setScreen} />
        <span className="proto-sep" />
        {screen === 'search' && (
          <>
            <Seg
              label="Timeframe"
              value={timeframe === 'any' ? 'any' : 'on'}
              options={[
                ['any', 'Any time'],
                ['on', 'Within 3 days'],
              ]}
              onChange={(v) => setTimeframe(v === 'any' ? 'any' : '3days')}
            />
            <Seg
              label="Window"
              value={windowState}
              options={[
                ['some', 'Some free'],
                ['none', 'No one free'],
              ]}
              onChange={setWindowState}
            />
          </>
        )}
        {(screen === 'profile' ||
          screen === 'case' ||
          screen === 'call' ||
          (screen === 'email' && emailKind !== 'message')) && (
          <Seg label="Bookable" value={bookable} options={yesNo} onChange={setBookable} />
        )}
        {screen === 'call' && (
          <>
            <Seg
              label="Side"
              value={callSide}
              options={[
                ['client', 'Client (caller)'],
                ['expert', 'Expert (missed it)'],
              ]}
              onChange={setCallSide}
            />
            {callSide === 'client' && (
              <>
                <Seg
                  label="Step"
                  value={callStep}
                  options={[
                    ['confirm', 'Confirm'],
                    ['calling', 'Calling'],
                    ['no_answer', 'No answer'],
                    ['declined', 'Declined'],
                    ['later', 'Bookable later'],
                  ]}
                  onChange={setCallStep}
                />
                {callStep === 'confirm' && (
                  <Seg label="Expert online" value={online} options={yesNo} onChange={setOnline} />
                )}
              </>
            )}
          </>
        )}
        {screen === 'case' && (
          <>
            <Seg
              label="Lens"
              value={lens}
              options={[
                ['client', 'Client'],
                ['expert', 'Expert'],
              ]}
              onChange={setLens}
            />
            {!(lens === 'expert' && missed === 'yes') && (
              <Seg label="Replied" value={replied} options={yesNo} onChange={setReplied} />
            )}
            {lens === 'expert' && (
              <Seg label="Missed call" value={missed} options={yesNo} onChange={setMissed} />
            )}
            {lens === 'expert' && missed !== 'yes' && (
              <Seg
                label="First visit"
                value={firstVisit}
                options={yesNo}
                onChange={setFirstVisit}
              />
            )}
          </>
        )}
        {screen === 'eoi' && (
          <>
            <Seg
              label="Calendar"
              value={calendar}
              options={[
                ['none', 'Not connected'],
                ['just', 'Just connected'],
                ['already', 'Already connected'],
              ]}
              onChange={setCalendar}
            />
            <Seg
              label="Viewer"
              value={viewer}
              options={[
                ['invited', 'Invited expert'],
                ['covering', 'Agency admin'],
              ]}
              onChange={setViewer}
            />
            <Seg
              label="Mobile"
              value={phone}
              options={[
                ['none', 'Not verified'],
                ['verified', 'Verified'],
              ]}
              onChange={setPhone}
            />
          </>
        )}
        {screen === 'email' && (
          <>
            <Seg
              label="Email"
              value={emailKind}
              options={[
                ['message', 'First message'],
                ['missed', 'Missed call'],
                ['admin', 'Balo: missed call'],
                ['bookable', 'Bookable now'],
              ]}
              onChange={setEmailKind}
            />
            {emailKind !== 'bookable' && (
              <Seg
                label="Expert"
                value={signedIn}
                options={[
                  ['no', 'Not yet signed in'],
                  ['yes', 'Signed in'],
                ]}
                onChange={setSignedIn}
              />
            )}
          </>
        )}
      </div>

      {screen === 'search' && (
        <SearchScreen
          timeframe={timeframe}
          setTimeframe={setTimeframe}
          windowState={windowState}
          onMessage={openComposer}
          onProfile={openProfile}
        />
      )}
      {screen === 'profile' && (
        <ProfileScreen expert={expert} onMessage={() => setComposeFor(expert.id)} />
      )}
      {screen === 'case' && (
        <CaseScreen
          expert={expert}
          lens={lens}
          replied={replied === 'yes'}
          missed={missed === 'yes'}
          firstVisit={firstVisit === 'yes'}
          onDismissWelcome={() => setFirstVisit('no')}
          sentTitle={sentTitle}
        />
      )}
      {screen === 'eoi' && (
        <EoiScreen
          calendar={calendar}
          setCalendar={setCalendar}
          viewer={viewer}
          phone={phone}
          setPhone={setPhone}
        />
      )}
      {screen === 'call' && (
        <CallScreen
          expert={expert}
          side={callSide}
          step={callStep}
          setStep={setCallStep}
          online={online === 'yes'}
        />
      )}
      {screen === 'email' && (
        <EmailScreen
          expert={emailKind === 'message' ? byId('priya') : expert}
          signedIn={signedIn === 'yes'}
          kind={emailKind}
        />
      )}
      {screen === 'admin' && <AdminScreen />}

      {composeFor && (
        <MessageComposer expert={expert} onClose={() => setComposeFor(null)} onSent={onSent} />
      )}
    </div>
  );
}
