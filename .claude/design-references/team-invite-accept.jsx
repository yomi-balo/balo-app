/**
 * team-invite-accept.jsx — the invited person's side of a team invite
 *
 * Design reference. Destination: .claude/design-references/team-invite-accept.jsx
 * Ticket: BAL-689 (own-domain invites). The admin's side is team-members.jsx, Invites: On.
 *
 * WHAT THIS COVERS
 *   1. The invite email, for a company and for an agency.
 *   2. The accept screen, for someone who already has a Balo account.
 *   3. The onboarding company step, for a new sign-up who has an invite waiting.
 *   4. The in-app notice, for someone who already has a Balo account.
 *
 * HOW THE PIECES CONNECT
 *   Company, already on Balo:  email or notice -> accept screen -> Join -> the team's workspace.
 *   Company, new to Balo:      email -> sign up and verify -> onboarding company step shows the
 *                              invite ahead of any domain match -> Join -> the team's workspace.
 *   Agency, either:            email or notice -> the expert application. There is NO accept
 *                              step: the application's agency step creates the membership, as it
 *                              does today (ADR-1034), and the admin's invite row clears then.
 *
 * DECIDED (Yomi, 2026-12-09; BAL-689, ADR-1039)
 *   - The link carries no secret. Whoever is signed in with the invited address, verified, can
 *     accept. Forwarding the email gives nobody else a way in.
 *   - A company invite is accepted whatever the join mode, and never enters the approval queue.
 *   - An invited agency expert still applies, and Balo still reviews the application.
 *   - An invite lasts 30 days. Resend restarts the clock.
 *
 * PROPOSED HERE (confirm before building)
 *   - "Not now" instead of the domain-match screen's "This isn't my company". Someone invited
 *     them by name, so the second button defers; it does not deny. The invite stays open.
 *   - Joining goes straight to the dashboard, as the shipped domain-match join does, with one
 *     toast: "You've joined {team}". No "you're in" screen in between.
 *   - The person lands in the TEAM's workspace (switchWorkspaceAction). Today's domain-match join
 *     leaves the active workspace alone; for an invite that would land them somewhere the
 *     invite never mentioned.
 *   - Someone signed in with a different address is told only that, with the invited address
 *     masked. No team name, no inviter: they have not shown the invite is theirs.
 *   - Check order on the accept route: signed in -> invite exists and is not cancelled ->
 *     address matches -> address verified -> already a member -> expired -> ready.
 *     Authorization first; "expired" and the team's name are shown only to the invited address.
 *
 * BUILD NOTES (checked against main at 5e1a2cf)
 *   - Email: compose the shipped kit in apps/api/.../channels/templates/email-kit.tsx
 *     (EmailShell, Title, Lead, Greeting, Paragraph, FactRows, Notice, PrimaryButton, SmallNote),
 *     the way expert-referral-invited.tsx does. Block order below is the kit's own order.
 *     Recipient kind is `email_address` (payload.recipientEmail). With no user row the greeting
 *     is <Greeting firstName="there" />, as in expert-referral-invited.tsx.
 *   - Accept screen: a new route beside /onboarding/join-result, inside OnboardingFrame with no
 *     progress slot. Proposed path /onboarding/invite/[inviteId]. Check the not-onboarded
 *     exemption list in lib/auth/route-config.ts, and that middleware's returnTo brings a
 *     signed-out visitor back here.
 *   - Layout and classes are the shipped join branch in
 *     (onboarding)/onboarding/_components/company-step.tsx and the approved phase of
 *     domain-join-pending.tsx: 56px tile, h1, muted paragraph, role="alert" banner, an h-11
 *     primary and an h-11 outline button. Reuse them; do not restyle.
 *   - Onboarding: a third branch in company-step.tsx, chosen before the domain-match branch
 *     when a live invite exists for the session's verified email.
 *   - Notice: a normal row in NotificationBell (components/balo/notification-bell.tsx). The
 *     `party` namespace already maps to the Users badge, muted tone.
 *   - The one state with no self-serve fix is "email not confirmed": no screen re-verifies an
 *     address today, and it is reachable only where WorkOS verification is off (sign-up.ts).
 *
 * COPY RULES APPLIED
 *   - Gender-neutral. No "No X yet" phrasing. Errors say what happened and what to do.
 *   - Who did something is named "Name @ Team" on first mention, bare name after.
 *   - The action keeps one name through the flow: "Join {team}" on the email button, the screen
 *     button and the toast ("You've joined {team}").
 *
 * COLOURS are the real apps/web/src/app/globals.css tokens (light and dark). The email uses the
 * kit's fixed hex values and stays light in both themes, as every Balo email does. Font is Geist
 * in the app, the system stack in the email.
 *
 * Everything in the dark bar, every grey "Note" line, the dashed "Prototype" box and any toast
 * that starts "Prototype:" is scaffolding. The only real toast is "You've joined {team}".
 */

import { useCallback, useEffect, useRef, useState } from 'react';

/* The build injects the two wordmark files as data URIs so the preview can show them.
   In the app they are apps/web/public/brand/balo-wordmark.png and balo-wordmark-dark.png. */
const WORDMARK =
  typeof __BALO_WORDMARK__ === 'string' ? __BALO_WORDMARK__ : '/brand/balo-wordmark.png';
const WORDMARK_DARK =
  typeof __BALO_WORDMARK_DARK__ === 'string'
    ? __BALO_WORDMARK_DARK__
    : '/brand/balo-wordmark-dark.png';

const CSS = `
@import url('https://fonts.googleapis.com/css2?family=Geist:wght@400;500;600;700&display=swap');

.ia-root {
  --background: oklch(1 0 0);
  --foreground: oklch(0.206 0.039 265.5);
  --card: oklch(1 0 0);
  --popover: oklch(1 0 0);
  --primary: oklch(0.552 0.228 260.9);
  --primary-foreground: oklch(1 0 0);
  --muted: oklch(0.968 0.007 247.9);
  --muted-foreground: oklch(0.556 0.04 256.8);
  --border: oklch(0.926 0.013 255);
  --success: oklch(0.623 0.169 149.2);
  --success-foreground: oklch(1 0 0);
  --destructive: oklch(0.636 0.208 25.4);
  --destructive-strong: oklch(0.5 0.208 25.4);
  --menu-shadow: 0 10px 30px rgb(15 23 41 / 0.12), 0 2px 6px rgb(15 23 41 / 0.06);

  font-family: 'Geist', ui-sans-serif, system-ui, -apple-system, 'Segoe UI', sans-serif;
  color: var(--foreground);
  background: var(--background);
  min-height: 100vh;
  font-size: 14px;
  line-height: 1.5;
  -webkit-font-smoothing: antialiased;
}
@media (prefers-color-scheme: dark) {
  .ia-root {
    --background: oklch(0.147 0.019 264.6);
    --foreground: oklch(0.984 0.003 247.9);
    --card: oklch(0.177 0.029 265.8);
    --popover: oklch(0.177 0.029 265.8);
    --primary: oklch(0.626 0.186 259.6);
    --muted: oklch(0.275 0.036 259.7);
    --muted-foreground: oklch(0.71 0.035 256.8);
    --border: oklch(0.275 0.036 259.7);
    --success: oklch(0.72 0.192 149.5);
    --success-foreground: oklch(0.147 0.019 264.6);
    --destructive-strong: oklch(0.72 0.17 22);
    --menu-shadow: 0 10px 30px rgb(0 0 0 / 0.5);
  }
}
.ia-root *, .ia-root *::before, .ia-root *::after { box-sizing: border-box; }
.ia-root :where(button) { font: inherit; color: inherit; cursor: pointer; }
.ia-root :where(button:disabled) { cursor: not-allowed; }
.ia-root :focus-visible { outline: 2px solid var(--primary); outline-offset: 2px; }
.ia-root :where(p, h1, h2) { margin: 0; }
@media (prefers-reduced-motion: reduce) {
  .ia-root *, .ia-root *::before, .ia-root *::after {
    animation: none !important; transition: none !important;
  }
}

/* ---------- prototype controls and notes (NOT part of the design) ---------- */
.proto-bar {
  background: #1D2939; color: #EAECF0; padding: 10px 16px;
  display: flex; gap: 10px 18px; align-items: center; flex-wrap: wrap; font-size: 12px;
}
.proto-bar b { font-weight: 600; color: #F9FAFB; margin-right: 8px; }
@media (min-width: 900px) { .proto-bar { position: sticky; top: 0; z-index: 30; } }
.proto-seg { display: inline-flex; flex-wrap: wrap; background: #344054; border-radius: 6px; padding: 2px; }
.proto-seg button {
  border: 0; background: transparent; color: #D0D5DD; padding: 4px 10px;
  border-radius: 4px; font-size: 12px;
}
.proto-seg button[data-on='true'] { background: #F9FAFB; color: #1D2939; font-weight: 600; }
.proto-seg button:disabled { opacity: 0.4; }
.proto-notes { max-width: 720px; margin: 0 auto; padding: 16px 16px 0; }
.proto-note {
  display: flex; gap: 8px; align-items: baseline; margin: 0 0 6px;
  font-size: 12px; line-height: 1.5; color: var(--muted-foreground);
}
.proto-note span {
  background: #1D2939; color: #F9FAFB; font-weight: 600; font-size: 11px;
  padding: 1px 7px; border-radius: 4px; white-space: nowrap;
}

.proto-landed {
  max-width: 520px; margin: 72px auto; padding: 24px; text-align: center;
  border: 1.5px dashed var(--border); border-radius: 12px; color: var(--muted-foreground);
}
.proto-landed span {
  background: #1D2939; color: #F9FAFB; font-weight: 600; font-size: 11px;
  padding: 1px 7px; border-radius: 4px; margin-right: 8px;
}
.proto-landed button {
  margin-top: 14px; border: 0; background: none; padding: 0; font-size: 13px; font-weight: 500;
  color: var(--primary); text-decoration: underline; text-underline-offset: 2px;
}

/* ---------- the invite email (the shipped email kit's values; light in both themes) ---------- */
.em-meta {
  max-width: 600px; margin: 20px auto 12px; padding: 0 20px;
  display: grid; grid-template-columns: auto 1fr; gap: 4px 12px; font-size: 13px;
}
.em-meta dt { color: var(--muted-foreground); }
.em-meta dd { margin: 0; font-weight: 500; overflow-wrap: anywhere; }
.em-page {
  background: #F1F5F9; color: #0F1729; color-scheme: light;
  font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif;
}
.em-container { max-width: 600px; margin: 0 auto; padding: 40px 20px 36px; }
.em-panel { background: #FFFFFF; border: 1px solid #E1E7EF; border-radius: 14px; padding: 36px 40px 40px; }
.em-logo { display: block; width: 80px; height: 38px; }
.em-title { margin: 28px 0 0; font-size: 22px; line-height: 30px; font-weight: 600; letter-spacing: -0.01em; }
.em-lead { margin: 6px 0 0; font-size: 15px; line-height: 24px; color: #64758B; }
.em-greeting { margin: 20px 0 0; font-size: 15px; line-height: 24px; font-weight: 500; }
.em-p { margin: 10px 0 0; font-size: 15px; line-height: 24px; }
.em-facts { margin: 24px 0 0; border: 1px solid #E1E7EF; border-radius: 10px; padding: 12px 16px; }
.em-fact-label { margin: 0; font-size: 13px; line-height: 20px; color: #64758B; }
.em-fact-value { margin: 2px 0 0; font-size: 14px; line-height: 22px; font-weight: 500; overflow-wrap: anywhere; }
.em-notice { margin: 16px 0 0; border-radius: 10px; padding: 14px 16px; background: #F1F5F9; border: 1px solid #E1E7EF; }
.em-notice-h { margin: 0 0 2px; font-size: 14px; line-height: 22px; font-weight: 600; }
.em-notice-t { margin: 0; font-size: 14px; line-height: 22px; }
.em-btn {
  display: block; width: 100%; margin: 24px 0 0; border: 0; border-radius: 8px; padding: 14px 22px;
  background: #0C64F4; color: #FFFFFF; font-size: 15px; line-height: 20px; font-weight: 600;
  text-align: center; font-family: inherit;
}
.em-small { margin: 20px 0 0; font-size: 13px; line-height: 20px; color: #64758B; }
.em-footer { padding: 24px 40px 0; }
.em-footer p { margin: 0 0 6px; font-size: 13px; line-height: 20px; color: #55647A; }
.em-footer u { text-underline-offset: 2px; }
.em-footer .em-link { color: #0C64F4; text-decoration: underline; }
@media (max-width: 480px) {
  .em-container { padding: 20px 12px 28px; }
  .em-panel { padding: 28px 22px 30px; }
  .em-footer { padding: 20px 22px 0; }
}

/* ---------- OnboardingFrame (existing chrome, abbreviated) ---------- */
.ob { display: flex; flex-direction: column; min-height: calc(100vh - 44px); overflow-x: clip; }
.ob-head {
  display: grid; grid-template-columns: 1fr auto; align-items: center; row-gap: 20px;
  padding: 16px 20px 0;
}
.ob-logo img { display: block; height: 24px; width: auto; }
.ob-logo .is-dark { display: none; }
@media (prefers-color-scheme: dark) {
  .ob-logo .is-light { display: none; }
  .ob-logo .is-dark { display: block; }
}
.ob-out {
  justify-self: end; display: inline-flex; align-items: center; gap: 8px; height: 44px;
  padding: 0 10px; border: 0; border-radius: 10px; background: transparent;
  font-size: 14px; font-weight: 500; color: var(--muted-foreground);
}
.ob-out:hover { color: var(--foreground); background: var(--muted); }
.ob-out .wide { display: none; }
.ob-prog { grid-column: span 2; display: flex; flex-direction: column; align-items: center; gap: 10px; }
.ob-segs { display: grid; grid-auto-flow: column; grid-auto-columns: 1fr; gap: 6px; width: 100%; }
.ob-segs i { height: 4px; border-radius: 999px; background: var(--border); }
.ob-segs i[data-s='done'] { background: color-mix(in oklch, var(--primary) 40%, transparent); }
.ob-segs i[data-s='now'] { background: var(--primary); }
.ob-prog p { display: none; font-size: 13px; line-height: 1.3; font-weight: 500; color: var(--muted-foreground); }
.ob-main { flex: 1; display: flex; flex-direction: column; align-items: center; padding: 28px 20px; }
@media (min-width: 768px) {
  .ob-head { grid-template-columns: repeat(3, 1fr); height: 88px; padding: 0 48px; }
  .ob-logo img { height: 30px; }
  .ob-out { padding: 0 14px; }
  .ob-out .wide { display: inline; }
  .ob-out { grid-column: 3; grid-row: 1; }
  .ob-prog { grid-column: 2; grid-row: 1; justify-self: center; width: auto; }
  .ob-segs { display: flex; width: auto; }
  .ob-segs i { width: 36px; }
  .ob-prog p { display: block; }
  .ob-main { justify-content: center; padding: 0 48px 56px; }
}

/* ---------- the join card (the shipped join branch's layout) ---------- */
.jn { display: flex; flex-direction: column; align-items: center; text-align: center; width: 100%; }
.jn-tile {
  width: 56px; height: 56px; border-radius: 16px; display: grid; place-items: center;
  margin-bottom: 20px; font-size: 24px; font-weight: 600;
  background: var(--primary); color: var(--primary-foreground);
}
.jn-tile[data-tone='success'] { background: var(--success); color: var(--success-foreground); }
.jn-tile[data-tone='muted'] { background: var(--muted); color: var(--muted-foreground); }
.jn h1 { font-size: 20px; line-height: 1.3; font-weight: 600; letter-spacing: -0.01em; }
/* Focus is moved here by script on a screen change; the app's heading is outline-none too. */
.jn h1:focus, .jn h1:focus-visible { outline: none; }
@media (min-width: 640px) { .jn h1 { font-size: 24px; } }
.jn-sub { margin-top: 8px; max-width: 448px; font-size: 14px; line-height: 1.625; color: var(--muted-foreground); }
.jn-sub b { font-weight: 500; color: var(--foreground); }
.jn-sub + .jn-sub { margin-top: 10px; }
.jn-alert {
  margin-top: 16px; width: 100%; max-width: 384px; text-align: left; font-size: 14px;
  border-radius: 8px; padding: 10px 12px; color: var(--destructive-strong);
  border: 1px solid color-mix(in oklch, var(--destructive) 25%, transparent);
  background: color-mix(in oklch, var(--destructive) 10%, transparent);
}
.jn-actions { margin-top: 28px; width: 100%; max-width: 384px; display: flex; flex-direction: column; gap: 12px; }
.jn-btn {
  display: inline-flex; align-items: center; justify-content: center; gap: 8px;
  height: 44px; width: 100%; border-radius: 8px; font-size: 14px; font-weight: 500;
  border: 1px solid transparent; transition: background-color 0.15s, opacity 0.15s;
}
.jn-btn[data-kind='primary'] { background: var(--primary); color: var(--primary-foreground); }
.jn-btn[data-kind='primary']:hover:not(:disabled) { opacity: 0.92; }
.jn-btn[data-kind='outline'] { background: var(--background); border-color: var(--border); }
.jn-btn[data-kind='outline']:hover:not(:disabled) { background: var(--muted); }
.jn-btn:disabled { opacity: 0.6; }
.jn-foot { margin-top: 16px; max-width: 384px; font-size: 13px; line-height: 1.5; color: var(--muted-foreground); }
.jn-foot b { font-weight: 500; color: var(--foreground); overflow-wrap: anywhere; }
.spin { animation: ia-spin 0.9s linear infinite; }
@keyframes ia-spin { to { transform: rotate(360deg); } }

/* ---------- the notification panel (existing component, abbreviated) ---------- */
.nt-stage { display: flex; justify-content: center; padding: 28px 16px 120px; }
.nt-panel {
  width: 380px; max-width: 100%; background: var(--popover); border: 1px solid var(--border);
  border-radius: 12px; box-shadow: var(--menu-shadow); overflow: hidden;
}
.nt-head { padding: 12px 16px; border-bottom: 1px solid var(--border); }
.nt-head h2 { font-size: 14px; font-weight: 600; }
.nt-row {
  display: flex; align-items: flex-start; gap: 12px; width: 100%; padding: 12px 16px;
  border: 0; background: transparent; text-align: left; transition: background-color 0.15s;
}
.nt-row:hover { background: color-mix(in oklch, var(--muted) 50%, transparent); }
.nt-badge {
  flex: none; width: 32px; height: 32px; border-radius: 999px; display: grid; place-items: center;
  background: var(--muted); color: var(--muted-foreground);
}
.nt-text { min-width: 0; flex: 1; }
.nt-title { font-size: 13px; line-height: 1.375; font-weight: 600; }
.nt-body { margin-top: 2px; font-size: 12px; line-height: 1.375; color: var(--muted-foreground); }
.nt-time { margin-top: 4px; font-size: 12px; color: var(--muted-foreground); }
.nt-dot { flex: none; width: 8px; height: 8px; margin-top: 6px; border-radius: 999px; background: var(--primary); }
.nt-skel { display: flex; gap: 12px; padding: 12px 16px; }
.nt-skel i { display: block; background: var(--muted); border-radius: 6px; }
.nt-skel .c { width: 32px; height: 32px; border-radius: 999px; flex: none; }
.nt-skel .l { flex: 1; display: grid; gap: 8px; align-content: center; }
.nt-skel .l i { height: 10px; }

/* ---------- toast (sonner in the app) ---------- */
.ia-toast {
  position: fixed; left: 50%; bottom: 24px; transform: translateX(-50%); z-index: 50;
  max-width: calc(100vw - 32px); background: var(--foreground); color: var(--background);
  border-radius: 10px; padding: 10px 14px; font-size: 13.5px;
  box-shadow: 0 8px 24px rgb(15 23 41 / 0.25);
}
.sr-only {
  position: absolute; width: 1px; height: 1px; padding: 0; margin: -1px; overflow: hidden;
  clip: rect(0, 0, 0, 0); white-space: nowrap; border: 0;
}
`;

/* ------------------------------------------------------------------ icons (lucide in the app) */
function Svg({ size = 16, sw = 2, children }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={sw}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      {children}
    </svg>
  );
}
const IconUsers = (p) => (
  <Svg {...p}>
    <path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" />
    <circle cx="9" cy="7" r="4" />
    <path d="M22 21v-2a4 4 0 0 0-3-3.87" />
    <path d="M16 3.13a4 4 0 0 1 0 7.75" />
  </Svg>
);
const IconUserRound = (p) => (
  <Svg {...p}>
    <circle cx="12" cy="8" r="5" />
    <path d="M20 21a8 8 0 0 0-16 0" />
  </Svg>
);
const IconMail = (p) => (
  <Svg {...p}>
    <rect width="20" height="16" x="2" y="4" rx="2" />
    <path d="m22 7-8.97 5.7a1.94 1.94 0 0 1-2.06 0L2 7" />
  </Svg>
);
const IconMailX = (p) => (
  <Svg {...p}>
    <path d="M22 13V6a2 2 0 0 0-2-2H4a2 2 0 0 0-2 2v12c0 1.1.9 2 2 2h9" />
    <path d="m22 7-8.97 5.7a1.94 1.94 0 0 1-2.06 0L2 7" />
    <path d="m17 17 4 4" />
    <path d="m21 17-4 4" />
  </Svg>
);
const IconClock = (p) => (
  <Svg {...p}>
    <circle cx="12" cy="12" r="10" />
    <polyline points="12 6 12 12 16 14" />
  </Svg>
);
const IconLogOut = (p) => (
  <Svg {...p}>
    <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" />
    <polyline points="16 17 21 12 16 7" />
    <line x1="21" x2="9" y1="12" y2="12" />
  </Svg>
);
const IconLoader = (p) => (
  <Svg {...p}>
    <path d="M21 12a9 9 0 1 1-6.219-8.56" />
  </Svg>
);

/* ------------------------------------------------------------------ sample data */
const TEAMS = {
  company: {
    name: 'Northwind',
    domain: 'northwind.com',
    teammates: 5,
    inviter: 'Riley Chen',
    inviterFirst: 'Riley',
  },
  agency: {
    name: 'Lattice Consulting',
    domain: 'latticeconsulting.com',
    teammates: 4,
    inviter: 'Sam Okafor',
    inviterFirst: 'Sam',
  },
};
const INVITEE = { first: 'Avery', local: 'avery.stone' };
const SENT_ON = '10 December';
const OPEN_UNTIL = '9 January 2027'; // sent date + 30 days
const OTHER_ACCOUNT = 'avery.stone@gmail.com';

const emailFor = (team) => `${INVITEE.local}@${team.domain}`;
/** The invited address with its local part masked, for a viewer who has not proved it is theirs. */
const maskedFor = (team) => `${INVITEE.local.charAt(0)}${'•'.repeat(6)}@${team.domain}`;

/* ------------------------------------------------------------------ prototype helpers */
function Seg({ label, value, options, onChange, disabled }) {
  return (
    <span>
      <b>{label}</b>
      <span className="proto-seg">
        {options.map(([v, text]) => (
          <button
            key={String(v)}
            type="button"
            data-on={value === v}
            disabled={disabled}
            onClick={() => onChange(v)}
          >
            {text}
          </button>
        ))}
      </span>
    </span>
  );
}

function Notes({ show, children }) {
  if (!show) return null;
  return <div className="proto-notes">{children}</div>;
}
function Note({ children }) {
  return (
    <p className="proto-note">
      <span>Note</span>
      {children}
    </p>
  );
}

function Toast({ message, onDismiss }) {
  useEffect(() => {
    if (!message) return undefined;
    const t = setTimeout(onDismiss, 5000);
    return () => clearTimeout(t);
  }, [message, onDismiss]);
  if (!message) return null;
  return (
    <div className="ia-toast" role="status">
      {message}
    </div>
  );
}

/** Stands in for a Server Action: resolves after a beat, or fails when the bar says so. */
function useFakeAction(server) {
  const [busy, setBusy] = useState(false);
  const timer = useRef(null);
  useEffect(() => () => clearTimeout(timer.current), []);
  const run = useCallback(
    (onDone) => {
      setBusy(true);
      timer.current = setTimeout(() => {
        setBusy(false);
        onDone(server === 'ok');
      }, 900);
    },
    [server]
  );
  return [busy, run];
}

/* ------------------------------------------------------------------ 1. the invite email */
/**
 * Block order is the kit's: Title, Lead, Greeting, Paragraph, FactRows, Notice, PrimaryButton,
 * SmallNote. FactRows uses layout="stacked" because there is one fact and it is a long value.
 */
function inviteEmailCopy(teamKey, hasAccount) {
  const team = TEAMS[teamKey];
  const email = emailFor(team);
  const ignore = "If you weren't expecting it, you can ignore this email.";
  if (teamKey === 'agency') {
    return {
      subject: `${team.inviter} invited you to join ${team.name} on Balo`,
      preview: `Apply as an expert with your ${team.name} email address.`,
      title: `Join ${team.name} on Balo`,
      lead: `${team.inviter} @ ${team.name} invited you.`,
      paragraph: `${team.name} delivers Salesforce work to clients through Balo. To join the team, you apply as an expert with your ${team.name} email address.`,
      factLabel: 'Apply with this email address',
      factValue: email,
      notice: {
        heading: 'What happens next',
        text: `Balo reviews every expert's application, yours included. You join ${team.name}'s team as part of applying, and work you deliver on Balo is paid to ${team.name}.`,
      },
      button: 'Start your application',
      small: "If you weren't expecting this, you can ignore this email.",
    };
  }
  return {
    subject: `${team.inviter} invited you to join ${team.name} on Balo`,
    preview: `Join the ${team.name} team to see its cases and projects.`,
    title: `Join ${team.name} on Balo`,
    lead: `${team.inviter} @ ${team.name} invited you.`,
    paragraph: `${team.name} uses Balo to get help from vetted Salesforce experts. Join the team and you can see its cases and projects, book consultations and use the team's credits.`,
    factLabel: 'Join with this email address',
    factValue: email,
    notice: null,
    button: `Join ${team.name}`,
    small: hasAccount
      ? `This invite stays open until ${OPEN_UNTIL}. ${ignore}`
      : `New to Balo? The button takes you through a quick sign-up first. This invite stays open until ${OPEN_UNTIL}. ${ignore}`,
  };
}

function EmailScreen({ teamKey, hasAccount, notes, onOpen }) {
  const copy = inviteEmailCopy(teamKey, hasAccount);
  return (
    <>
      <Notes show={notes}>
        <Note>
          Built from the shipped email kit. An email is light in both themes. The greeting is “Hi
          there,” when the address has no Balo account, as in the referral invite.
        </Note>
        {teamKey === 'agency' ? (
          <Note>
            No expiry line for an agency: the address joins by applying, with or without the invite.
          </Note>
        ) : null}
      </Notes>
      <dl className="em-meta">
        <dt>Subject</dt>
        <dd>{copy.subject}</dd>
        <dt>Preview</dt>
        <dd>{copy.preview}</dd>
      </dl>
      <div className="em-page">
        <div className="em-container">
          <div className="em-panel">
            <img className="em-logo" src={WORDMARK} alt="Balo" width="80" height="38" />
            <h1 className="em-title">{copy.title}</h1>
            <p className="em-lead">{copy.lead}</p>
            <p className="em-greeting">Hi {hasAccount ? INVITEE.first : 'there'},</p>
            <p className="em-p">{copy.paragraph}</p>
            <div className="em-facts">
              <p className="em-fact-label">{copy.factLabel}</p>
              <p className="em-fact-value">{copy.factValue}</p>
            </div>
            {copy.notice ? (
              <div className="em-notice">
                <p className="em-notice-h">{copy.notice.heading}</p>
                <p className="em-notice-t">{copy.notice.text}</p>
              </div>
            ) : null}
            <button type="button" className="em-btn" onClick={onOpen}>
              {copy.button}
            </button>
            <p className="em-small">{copy.small}</p>
          </div>
          <div className="em-footer">
            <p>
              Questions about this invite? Reply to this email or write to{' '}
              <span className="em-link">support@getbalo.com</span>.
            </p>
            <p>© 2026 Balo Technologies Pty Ltd, Melbourne, Australia</p>
            <p>
              <u>Privacy Policy</u>
              {'   '}
              <u>Terms of Service</u>
            </p>
          </div>
        </div>
      </div>
    </>
  );
}

/* ------------------------------------------------------------------ OnboardingFrame, abbreviated */
function Frame({ step, onSignOut, children }) {
  return (
    <div className="ob">
      <header className="ob-head">
        <span className="ob-logo" role="img" aria-label="Balo">
          <img className="is-light" src={WORDMARK} alt="" />
          <img className="is-dark" src={WORDMARK_DARK} alt="" />
        </span>
        <button type="button" className="ob-out" onClick={onSignOut}>
          <IconLogOut />
          <span>
            <span className="wide">Not you? </span>Sign out
          </span>
        </button>
        {step ? (
          <div className="ob-prog">
            <div
              className="ob-segs"
              role="progressbar"
              aria-label="Onboarding progress"
              aria-valuemin={1}
              aria-valuemax={step.total}
              aria-valuenow={step.current}
              aria-valuetext={`Step ${step.current} of ${step.total}`}
            >
              {Array.from({ length: step.total }, (_, i) => {
                const n = i + 1;
                const s = n < step.current ? 'done' : n === step.current ? 'now' : 'next';
                return <i key={n} data-s={s} />;
              })}
            </div>
            <p aria-hidden="true">
              Step {step.current} of {step.total}
            </p>
          </div>
        ) : null}
      </header>
      <main className="ob-main">{children}</main>
    </div>
  );
}

/** One screen of the join card. Focus moves to the heading when the screen changes. */
function JoinCard({ id, tile, tone, heading, children }) {
  const ref = useRef(null);
  useEffect(() => {
    ref.current?.focus({ preventScroll: true });
  }, [id]);
  return (
    <div className="jn">
      <div className="jn-tile" data-tone={tone} aria-hidden="true">
        {tile}
      </div>
      <h1 ref={ref} tabIndex={-1}>
        {heading}
      </h1>
      {children}
    </div>
  );
}

function BusyLabel({ busy, busyText, children }) {
  if (!busy) return children;
  return (
    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }} aria-live="polite">
      <span className="spin" style={{ display: 'inline-flex' }}>
        <IconLoader />
      </span>
      {busyText}
    </span>
  );
}

/* ------------------------------------------------------------------ 2. the accept screen */
/**
 * States, in the order the route checks them (see PROPOSED HERE at the top):
 *   closed      the invite id is unknown or the invite was cancelled. Names nothing.
 *   other       signed in with a different address. Names nothing but the masked address.
 *   unverified  the address matches but is not confirmed.
 *   already     the address is already a live member.
 *   expired     the invite is older than 30 days.
 *   ready       the invite can be accepted. A successful join leaves this screen.
 */
function AcceptScreen({ state, server, notes, onJoined, explain }) {
  const team = TEAMS.company;
  const email = emailFor(team);
  const [busy, run] = useFakeAction(server);
  const [error, setError] = useState(null);

  useEffect(() => setError(null), [state, server]);

  const join = () => {
    setError(null);
    run((ok) => {
      if (ok) onJoined();
      else setError(`We couldn't add you to ${team.name}. Check your connection and try again.`);
    });
  };
  const toTeam = () => explain(`Goes to the dashboard, in ${team.name}'s workspace.`);
  const toOwn = () => explain('Goes to the dashboard, in the workspace they were already using.');

  let card;
  if (state === 'ready') {
    card = (
      <JoinCard id="ready" tile={team.name.charAt(0)} heading={`Join ${team.name}?`}>
        <p className="jn-sub">
          <b>{team.inviter}</b> invited you. You&apos;ll join their workspace with {team.teammates}{' '}
          teammates already on Balo. Your own workspace stays as it is, and you can switch between
          the two from the workspace menu.
        </p>
        {error ? (
          <div className="jn-alert" role="alert">
            {error}
          </div>
        ) : null}
        <div className="jn-actions">
          <button
            type="button"
            className="jn-btn"
            data-kind="primary"
            disabled={busy}
            onClick={join}
          >
            <BusyLabel busy={busy} busyText="Joining…">
              Join {team.name}
            </BusyLabel>
          </button>
          <button
            type="button"
            className="jn-btn"
            data-kind="outline"
            disabled={busy}
            onClick={toOwn}
          >
            Not now
          </button>
        </div>
        <p className="jn-foot">
          Signed in as <b>{email}</b>. The invite stays open until {OPEN_UNTIL}.
        </p>
      </JoinCard>
    );
  } else if (state === 'already') {
    card = (
      <JoinCard
        id="already"
        tile={team.name.charAt(0)}
        tone="success"
        heading={`You're already on the ${team.name} team`}
      >
        <p className="jn-sub">
          This invite has done its job. <b>{team.name}</b> is in your workspace menu.
        </p>
        <div className="jn-actions">
          <button type="button" className="jn-btn" data-kind="primary" onClick={toTeam}>
            Continue to {team.name}
          </button>
        </div>
      </JoinCard>
    );
  } else if (state === 'other') {
    card = (
      <JoinCard
        id="other"
        tile={<IconUserRound size={26} />}
        tone="muted"
        heading="This invite is for a different account"
      >
        <p className="jn-sub">
          It was sent to <b>{maskedFor(team)}</b>, and you&apos;re signed in as{' '}
          <b>{OTHER_ACCOUNT}</b>. Sign in with the address the invite was sent to and open the link
          again.
        </p>
        <div className="jn-actions">
          <button
            type="button"
            className="jn-btn"
            data-kind="primary"
            onClick={() => explain('Signs out, then returns here after they sign in.')}
          >
            Sign out and switch account
          </button>
          <button type="button" className="jn-btn" data-kind="outline" onClick={toOwn}>
            Back to dashboard
          </button>
        </div>
      </JoinCard>
    );
  } else if (state === 'unverified') {
    card = (
      <JoinCard
        id="unverified"
        tile={<IconMail size={26} />}
        tone="muted"
        heading="Confirm your email address first"
      >
        <p className="jn-sub">
          Balo adds people to a team only once their email address is confirmed, and <b>{email}</b>{' '}
          isn&apos;t yet. Write to <b>support@getbalo.com</b> from that address and we&apos;ll
          confirm it. The invite stays open until {OPEN_UNTIL}.
        </p>
        <div className="jn-actions">
          <button type="button" className="jn-btn" data-kind="outline" onClick={toOwn}>
            Back to dashboard
          </button>
        </div>
      </JoinCard>
    );
  } else if (state === 'expired') {
    card = (
      <JoinCard
        id="expired"
        tile={<IconClock size={26} />}
        tone="muted"
        heading="This invite has expired"
      >
        <p className="jn-sub">
          <b>
            {team.inviter} @ {team.name}
          </b>{' '}
          invited you on {SENT_ON}, and an invite stays open for 30 days. Ask {team.inviterFirst} or
          another {team.name} admin to send a new one.
        </p>
        <div className="jn-actions">
          <button type="button" className="jn-btn" data-kind="outline" onClick={toOwn}>
            Back to dashboard
          </button>
        </div>
      </JoinCard>
    );
  } else {
    card = (
      <JoinCard
        id="closed"
        tile={<IconMailX size={26} />}
        tone="muted"
        heading="This invite is no longer open"
      >
        <p className="jn-sub">
          It may have been withdrawn, or the link may be incomplete. Ask an admin on your team to
          send a new one.
        </p>
        <div className="jn-actions">
          <button type="button" className="jn-btn" data-kind="outline" onClick={toOwn}>
            Back to dashboard
          </button>
        </div>
      </JoinCard>
    );
  }

  return (
    <>
      <Notes show={notes}>
        <Note>
          For someone who already has a Balo account. Proposed route /onboarding/invite/[inviteId],
          inside OnboardingFrame with no step progress.
        </Note>
        {state === 'other' || state === 'closed' ? (
          <Note>Names no team and no inviter: this viewer has not shown the invite is theirs.</Note>
        ) : null}
        {state === 'unverified' ? (
          <Note>Rare. No screen re-confirms an address today, so support is the only route.</Note>
        ) : null}
      </Notes>
      <Frame onSignOut={() => explain('Signs out. Shown on every state.')}>{card}</Frame>
    </>
  );
}

/* ------------------------------------------------------------------ 3. the onboarding company step */
function OnboardingScreen({ server, notes, onJoined, explain }) {
  const team = TEAMS.company;
  const [busy, run] = useFakeAction(server);
  const [error, setError] = useState(null);

  useEffect(() => setError(null), [server]);

  const join = () => {
    setError(null);
    run((ok) => {
      if (ok) onJoined();
      else setError(`We couldn't add you to ${team.name}. Check your connection and try again.`);
    });
  };

  return (
    <>
      <Notes show={notes}>
        <Note>
          For a new sign-up whose verified address has an invite waiting. It takes the place of the
          domain-match “Join {team.name}?” screen for this person, whatever the join mode.
        </Note>
        <Note>
          “Not now” carries on to the existing name-your-workspace step. The invite stays open.
        </Note>
      </Notes>
      <Frame step={{ current: 3, total: 4 }} onSignOut={() => explain('Signs out.')}>
        <JoinCard id="invited" tile={team.name.charAt(0)} heading={`Join ${team.name}?`}>
          <p className="jn-sub">
            <b>{team.inviter}</b> invited you. You&apos;ll join their workspace with{' '}
            {team.teammates} teammates already on Balo.
          </p>
          {error ? (
            <div className="jn-alert" role="alert">
              {error}
            </div>
          ) : null}
          <div className="jn-actions">
            <button
              type="button"
              className="jn-btn"
              data-kind="primary"
              disabled={busy}
              onClick={join}
            >
              <BusyLabel busy={busy} busyText="Joining…">
                Join {team.name}
              </BusyLabel>
            </button>
            <button
              type="button"
              className="jn-btn"
              data-kind="outline"
              disabled={busy}
              onClick={() => explain('Carries on to the existing name-your-workspace step.')}
            >
              Not now
            </button>
          </div>
          <p className="jn-foot">
            You can still join later from the invite email, until {OPEN_UNTIL}.
          </p>
        </JoinCard>
      </Frame>
    </>
  );
}

/** Prototype only: where a successful join lands. */
function Landed({ fromOnboarding, onBack }) {
  const team = TEAMS.company;
  return (
    <div className="proto-landed">
      <p>
        <span>Prototype</span>
        {fromOnboarding ? 'Onboarding is finished. ' : ''}This is the dashboard, in {team.name}
        &apos;s workspace. The toast is the only confirmation.
      </p>
      <button type="button" onClick={onBack}>
        Show the invite again
      </button>
    </div>
  );
}

/* ------------------------------------------------------------------ 4. the in-app notice */
function NoticeScreen({ teamKey, notes, onOpen }) {
  const team = TEAMS[teamKey];
  const body =
    teamKey === 'agency'
      ? `${team.inviter} @ ${team.name} invited you. Apply as an expert to join the team.`
      : `${team.inviter} @ ${team.name} invited you. Open the invite to join the team.`;
  return (
    <>
      <Notes show={notes}>
        <Note>
          One ordinary row in the notification panel, for an address that already has a Balo
          account. It opens {teamKey === 'agency' ? 'the expert application' : 'the accept screen'}.
        </Note>
        <Note>The grey rows stand in for earlier notifications.</Note>
      </Notes>
      <div className="nt-stage">
        <section className="nt-panel" aria-label="Notifications">
          <div className="nt-head">
            <h2>Notifications</h2>
          </div>
          <button type="button" className="nt-row" onClick={onOpen}>
            <span className="nt-badge">
              <IconUsers />
            </span>
            <span className="nt-text">
              <p className="nt-title">You&apos;re invited to join {team.name}</p>
              <p className="nt-body">{body}</p>
              <p className="nt-time">2 minutes ago</p>
            </span>
            <span className="nt-dot" aria-hidden="true" />
            <span className="sr-only">Unread</span>
          </button>
          {[0, 1].map((n) => (
            <div key={n} className="nt-skel" aria-hidden="true">
              <i className="c" />
              <span className="l">
                <i style={{ width: n === 0 ? '72%' : '58%' }} />
                <i style={{ width: n === 0 ? '44%' : '36%' }} />
              </span>
            </div>
          ))}
        </section>
      </div>
    </>
  );
}

/* ------------------------------------------------------------------ prototype harness */
const ACCEPT_STATES = [
  ['ready', 'Ready'],
  ['already', 'Already in'],
  ['other', 'Other account'],
  ['unverified', 'Not confirmed'],
  ['expired', 'Expired'],
  ['closed', 'Closed'],
];

export default function TeamInviteAccept() {
  const [screen, setScreen] = useState('email');
  const [teamKey, setTeamKey] = useState('company');
  const [recipient, setRecipient] = useState('new');
  const [acceptState, setAcceptState] = useState('ready');
  const [server, setServer] = useState('ok');
  const [notes, setNotes] = useState(true);
  const [toast, setToast] = useState(null);
  const [landed, setLanded] = useState(false);

  const dismiss = useCallback(() => setToast(null), []);
  const notify = useCallback((message) => setToast(message), []);
  // A stand-in for navigation the prototype does not follow.
  const explain = useCallback((message) => setToast(`Prototype: ${message}`), []);

  const show = (next) => {
    setToast(null);
    setLanded(false);
    if (next === 'accept') setAcceptState('ready');
    setScreen(next);
  };
  const joined = () => {
    setLanded(true);
    notify(`You've joined ${TEAMS.company.name}`);
  };
  const pickState = (next) => {
    setLanded(false);
    setAcceptState(next);
  };

  // The accept screen and the onboarding step exist for a company only.
  const companyOnly = screen === 'accept' || screen === 'onboarding';
  const shownTeam = companyOnly ? 'company' : teamKey;

  const openFromEmail = () => {
    if (shownTeam === 'agency') {
      explain('Opens sign-up, then the expert application. No accept step for an agency.');
    } else if (recipient === 'new') {
      show('onboarding');
    } else {
      show('accept');
    }
  };
  const openFromNotice = () => {
    if (shownTeam === 'agency') explain('Opens the expert application.');
    else show('accept');
  };

  return (
    <div className="ia-root">
      <style>{CSS}</style>
      <div className="proto-bar" role="group" aria-label="Prototype controls">
        <Seg
          label="Screen"
          value={screen}
          onChange={show}
          options={[
            ['email', 'Email'],
            ['accept', 'Accept'],
            ['onboarding', 'Onboarding'],
            ['notice', 'Notice'],
          ]}
        />
        <Seg
          label="Team"
          value={shownTeam}
          onChange={setTeamKey}
          disabled={companyOnly}
          options={[
            ['company', 'Company'],
            ['agency', 'Agency'],
          ]}
        />
        {screen === 'email' ? (
          <Seg
            label="Sent to"
            value={recipient}
            onChange={setRecipient}
            options={[
              ['new', 'New to Balo'],
              ['account', 'Has an account'],
            ]}
          />
        ) : null}
        {screen === 'accept' ? (
          <Seg label="State" value={acceptState} onChange={pickState} options={ACCEPT_STATES} />
        ) : null}
        {companyOnly ? (
          <Seg
            label="Join"
            value={server}
            onChange={setServer}
            options={[
              ['ok', 'Succeeds'],
              ['fail', 'Fails'],
            ]}
          />
        ) : null}
        <Seg
          label="Notes"
          value={notes}
          onChange={setNotes}
          options={[
            [true, 'On'],
            [false, 'Off'],
          ]}
        />
      </div>

      {screen === 'email' ? (
        <EmailScreen
          teamKey={shownTeam}
          hasAccount={recipient === 'account'}
          notes={notes}
          onOpen={openFromEmail}
        />
      ) : null}
      {companyOnly && landed ? (
        <Landed fromOnboarding={screen === 'onboarding'} onBack={() => setLanded(false)} />
      ) : null}
      {screen === 'accept' && !landed ? (
        <AcceptScreen
          state={acceptState}
          server={server}
          notes={notes}
          onJoined={joined}
          explain={explain}
        />
      ) : null}
      {screen === 'onboarding' && !landed ? (
        <OnboardingScreen server={server} notes={notes} onJoined={joined} explain={explain} />
      ) : null}
      {screen === 'notice' ? (
        <NoticeScreen teamKey={shownTeam} notes={notes} onOpen={openFromNotice} />
      ) : null}

      <Toast message={toast} onDismiss={dismiss} />
    </div>
  );
}
