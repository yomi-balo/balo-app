/**
 * staff-team-tools.jsx — the two staff tools behind team member management
 *
 * Design reference. Destination: .claude/design-references/staff-team-tools.jsx
 * Tickets: BAL-691 (transfer ownership of a company or agency) and BAL-692 (carry a departed
 * expert's profile to a new account, or put them back). The customer's side is team-members.jsx.
 *
 * WHAT THIS COVERS
 *   1. The Lookup drill-in, with the one new link each tool is reached from.
 *   2. The ownership page, for a company and for an agency.
 *   3. The dormant profile page: carry over, put back, and finishing a carry-over that stopped
 *      half way.
 *
 * HOW THE PIECES CONNECT
 *   Lookup -> company or agency  -> "Ownership"       -> /admin/ownership/[partyType]/[partyId]
 *   Lookup -> expert, no agency  -> "Dormant profile" -> /admin/expert-identity/[expertProfileId]
 *   Both pages are the staff domains page again (BAL-594): reachable on view_platform_admin,
 *   read-only without the tool's own permission, and every write takes a reason, re-checks the
 *   permission in its Server Action and leaves one audit row. Nothing in the drill-in mutates.
 *
 * DECIDED (Yomi, 2026-12-09; BAL-691, BAL-692, ADR-1062)
 *   - Ownership moves only to someone already on the team. The previous owner becomes an admin.
 *   - Carry over moves approval, expertise, certifications, work history, rate, the public page
 *     and reviews to an account the person created with their own email. The old agency keeps
 *     its engagements, clients, earnings and payout details.
 *   - The new account's agency is worked out from its verified email, as for any applicant.
 *   - A draft application on the target account is discarded. Anything past draft stops the tool.
 *   - Put back returns the same person to the same agency on the same login, as an expert. Work
 *     already handed to someone else stays there.
 *   - Both tools default to super_admin, need a reason, and are audited.
 *
 * DECIDED IN THE DESIGN REVIEW (Yomi, 2026-12-11)
 *   - The ownership confirmation says what the new owner gains AND what the previous owner
 *     keeps. An admin still manages billing (or payout details), so a transfer alone does not
 *     lock a founder out.
 *   - The dormant-profile link shows for any expert profile with no agency whose account cannot
 *     sign in, AND for an approved profile with no agency. The second half matters: when the
 *     agency step of a carry-over fails, the profile already belongs to a live account, so
 *     "dormant" no longer describes it and the retry would be unreachable.
 *   - Carry over is offered for an approved profile only. Someone who was still applying has no
 *     approval or reviews to carry; they apply again. Put back still works for them.
 *   - Carry over waits while a live proposal or expression of interest still names the profile.
 *     Those rows carry no agency of their own, so a carried profile would otherwise let the new
 *     account act on the old agency's proposal. Engagements do not block it (BAL-687).
 *   - A different name on the target account is a warning, not a stop. The reason field asks how
 *     staff confirmed it is the same person.
 *   - Lookup copy for a dormant profile: the sub line says "Dormant expert" where it would say
 *     "Independent expert", and the no-page line says the profile is dormant.
 *
 * HOW IT IS DRAWN (build as drawn; BAL-691 and BAL-692 carry these in their scope)
 *   - Two routes and two Lookup labels: "Ownership" and "Dormant profile".
 *   - The confirmation is the staff domains pattern: an inline panel under the chosen row, with
 *     the reason inside it. No modal. The panel is primary-tinted, not red: nothing is deleted.
 *   - Each teammate row has a quiet "Make owner" button. It only opens the confirmation; the
 *     write is the panel's "Transfer ownership".
 *
 * BUILD NOTES (checked against main at 5e1a2cf)
 *   - Copy the page shell from admin/domains/[partyType]/[partyId]/page.tsx and
 *     _components/staff-domains-workspace.tsx: max-w-3xl column, "Back to Lookup", 44px icon
 *     tile, 22px h1, outline Badge, SectionCard, the aria-live status line that takes focus
 *     after a write, InfoNote with the Lock icon for a viewer without the permission.
 *   - Reuse _components/reason-field.tsx. Only the placeholder differs per action, so it needs
 *     a placeholder prop. REASON_REQUIRED_ERROR and SAVE_FAILED_ERROR are the shipped strings.
 *   - Member rows are the Members read (partyMembershipsRepository.listForSettings), admins
 *     first. A row is name, role and email. The Members card's origin line ("Set up the team",
 *     "Joined") is left out here on purpose. The "N members" count is the one the domains page
 *     shows.
 *   - Lookup: two more resolvers beside resolveDomainsTarget in admin/lookup/_lib/lookup-view.ts.
 *     The expert one needs a new boolean on LookupResult, null for Recent entries, the way
 *     expertApplicationReviewable works. buildExpertSub in platform-lookup.ts needs the account's
 *     status to tell "Dormant expert" from "Independent expert".
 *   - Lookup header: a company now has three links plus the title. The link group is
 *     `flex shrink-0` today and overflows at phone width; let it wrap (flex-wrap justify-end).
 *   - A view-only viewer is told the permission by its PLATFORM_CAPABILITY_LABELS name. Both
 *     tokens are new; this file assumes "Transfer party ownership" and "Manage expert identity".
 *   - Agency transfer: the "payout details" wording is true once BAL-688 has shipped. If this
 *     ships first, drop those words from ADMIN_SCOPE.agency.
 *   - Carry over is two steps (BAL-692 scope 1). Step 1 moves the profile and writes the audit
 *     row. Step 2 is runLinkExpertAgency, which can fail on its own. The page must render the
 *     "carried, not finished" state from data alone (approved, no agency, live account), not
 *     from the action's return value, so a reload or a second staff member sees it too.
 *   - "Find account" is a read Server Action. It returns what the confirmation shows and writes
 *     nothing. The write re-checks every precondition; the stale message covers a change between
 *     the two.
 *   - Each write leaves an audit_events row. Check it shows on the Lookup timeline for the
 *     party or the expert, the way a staff domain change does.
 *
 * COPY RULES APPLIED
 *   - Gender-neutral. Sentence case. Errors say what happened and what to do next.
 *   - Who did something is named "Name @ Team" on first mention, bare name after.
 *   - Customers never see the reason. The page says who will be told before the button.
 *   - The action keeps one name: "Transfer ownership" on the button and "Ownership transferred"
 *     in the toast and status line. Same for "Carry profile over" and "Put Kai back".
 *
 * COLOURS are the real apps/web/src/app/globals.css tokens (light and dark). Font is Geist.
 * Icons are lucide-react in the app; they are drawn inline here so the file stands alone.
 *
 * Everything in the dark bar and every grey "Note" line is scaffolding, not design. So is any
 * toast that starts "Prototype:".
 */

import { Children, useCallback, useEffect, useRef, useState } from 'react';

const CSS = `
@import url('https://fonts.googleapis.com/css2?family=Geist:wght@400;500;600;700&display=swap');

.st-root {
  --background: oklch(1 0 0);
  --foreground: oklch(0.206 0.039 265.5);
  --card: oklch(1 0 0);
  --primary: oklch(0.552 0.228 260.9);
  --primary-foreground: oklch(1 0 0);
  --muted: oklch(0.968 0.007 247.9);
  --muted-foreground: oklch(0.556 0.04 256.8);
  --border: oklch(0.926 0.013 255);
  --input: oklch(0.926 0.013 255);
  --input-bg: transparent;
  --success-strong: oklch(0.48 0.169 149.2);
  --warning: oklch(0.77 0.165 70.6);
  --warning-strong: oklch(0.48 0.165 70.6);
  --destructive: oklch(0.636 0.208 25.4);
  --destructive-strong: oklch(0.5 0.208 25.4);

  font-family: 'Geist', ui-sans-serif, system-ui, -apple-system, 'Segoe UI', sans-serif;
  color: var(--foreground);
  background: var(--background);
  min-height: 100vh;
  font-size: 14px;
  line-height: 1.5;
  -webkit-font-smoothing: antialiased;
}
@media (prefers-color-scheme: dark) {
  .st-root {
    --background: oklch(0.147 0.019 264.6);
    --foreground: oklch(0.984 0.003 247.9);
    --card: oklch(0.177 0.029 265.8);
    --primary: oklch(0.626 0.186 259.6);
    --muted: oklch(0.275 0.036 259.7);
    --muted-foreground: oklch(0.71 0.035 256.8);
    --border: oklch(0.275 0.036 259.7);
    --input: oklch(0.275 0.036 259.7);
    --input-bg: oklch(0.275 0.036 259.7 / 0.3);
    --success-strong: oklch(0.72 0.192 149.5);
    --warning-strong: oklch(0.77 0.165 70.6);
    --destructive: oklch(0.4 0.135 25.8);
    --destructive-strong: oklch(0.72 0.17 22);
  }
}
.st-root *, .st-root *::before, .st-root *::after { box-sizing: border-box; }
.st-root :where(button, input, textarea) { font: inherit; color: inherit; }
.st-root :where(button) { cursor: pointer; }
.st-root :where(button:disabled) { cursor: not-allowed; }
.st-root :focus-visible { outline: 2px solid var(--primary); outline-offset: 2px; }
.st-root :where(p, h1, h2, h3, ul, ol, dl, dd) { margin: 0; }
.st-root :where(ul, ol) { padding: 0; list-style: none; }
@media (prefers-reduced-motion: reduce) {
  .st-root *, .st-root *::before, .st-root *::after {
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
.proto-notes { max-width: 768px; margin: 0 auto; padding: 16px 16px 0; }
.proto-note {
  display: flex; gap: 8px; align-items: baseline; margin: 0 0 6px;
  font-size: 12px; line-height: 1.5; color: var(--muted-foreground);
}
.proto-note span {
  background: #1D2939; color: #F9FAFB; font-weight: 600; font-size: 11px;
  padding: 1px 7px; border-radius: 4px; white-space: nowrap;
}

/* ---------- page shell (the shipped staff domains workspace) ---------- */
.st-page { max-width: 768px; margin: 0 auto; padding: 16px 16px 96px; display: flex; flex-direction: column; gap: 16px; }
.st-back {
  display: inline-flex; align-items: center; gap: 4px; min-height: 44px; width: fit-content;
  margin-left: -4px; padding: 0 4px 0 0; border: 0; border-radius: 8px; background: none;
  font-size: 14px; color: var(--muted-foreground); transition: color 0.15s;
}
.st-back:hover { color: var(--foreground); }
.st-head { display: flex; align-items: center; gap: 14px; }
.st-tile {
  flex: none; width: 44px; height: 44px; border-radius: 12px; display: grid; place-items: center;
  background: color-mix(in oklch, var(--primary) 10%, transparent); color: var(--primary);
}
.st-tile[data-tone='muted'] { background: var(--muted); color: var(--muted-foreground); }
.st-head h1 { font-size: 22px; line-height: 1.25; font-weight: 600; letter-spacing: -0.025em; overflow-wrap: anywhere; }
.st-meta { margin-top: 4px; display: flex; flex-wrap: wrap; align-items: center; gap: 8px; font-size: 13px; color: var(--muted-foreground); }

.st-badge {
  display: inline-flex; align-items: center; width: fit-content; flex: none; white-space: nowrap;
  border: 1px solid var(--border); border-radius: 999px; padding: 2px 8px;
  font-size: 12px; line-height: 16px; font-weight: 500;
}
.st-badge[data-tone='primary'] {
  background: color-mix(in oklch, var(--primary) 10%, transparent); color: var(--primary);
  border-color: color-mix(in oklch, var(--primary) 20%, transparent);
}
.st-badge[data-tone='muted'] { background: var(--muted); color: var(--muted-foreground); }
.st-badge[data-tone='warning'] {
  background: color-mix(in oklch, var(--warning) 15%, transparent); color: var(--warning-strong);
  border-color: transparent;
}

.st-card { background: var(--card); border: 1px solid var(--border); border-radius: 16px; padding: 24px; }
@media (min-width: 640px) { .st-card { padding: 28px; } }
.st-card-head { margin-bottom: 20px; display: flex; align-items: flex-start; justify-content: space-between; gap: 16px; }
.st-card-head h2 { font-size: 16px; line-height: 1.4; font-weight: 600; letter-spacing: -0.025em; }
.st-card-head p { margin-top: 4px; font-size: 14px; line-height: 1.625; color: var(--muted-foreground); }
.st-card-head[data-bare='true'] { margin-bottom: 0; }
.st-card-head > div { min-width: 0; }
@media (max-width: 479px) { .st-card-head { flex-direction: column; } }

.st-list > li { padding: 12px 0; }
.st-list > li + li { border-top: 1px solid var(--border); }
.st-list > li:first-child { padding-top: 0; }
.st-list > li:last-child { padding-bottom: 0; }
.st-row { display: flex; align-items: flex-start; gap: 12px; }
.st-avatar {
  flex: none; width: 36px; height: 36px; border-radius: 999px; display: grid; place-items: center;
  background: var(--muted); color: var(--muted-foreground); font-size: 12px; font-weight: 600;
}
.st-row-text { min-width: 0; flex: 1; }
.st-row-name { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; font-size: 14px; font-weight: 600; }
.st-row-name > span:first-child { overflow-wrap: anywhere; }
.st-row-action { flex: none; }
@media (max-width: 479px) {
  .st-row { flex-wrap: wrap; }
  .st-row-action { flex-basis: 100%; padding-left: 36px; }
}
.st-row-meta { margin-top: 2px; font-size: 12px; color: var(--muted-foreground); overflow-wrap: anywhere; }

.st-btn {
  display: inline-flex; align-items: center; justify-content: center; gap: 6px; flex: none;
  height: 32px; padding: 0 12px; border-radius: 8px; border: 1px solid transparent;
  font-size: 14px; font-weight: 500; white-space: nowrap; background: transparent;
  transition: background-color 0.15s, opacity 0.15s, transform 0.14s;
}
.st-btn:active:not(:disabled) { transform: scale(0.97); }
.st-btn:disabled { opacity: 0.5; }
.st-btn[data-kind='primary'] { background: var(--primary); color: var(--primary-foreground); }
.st-btn[data-kind='primary']:hover:not(:disabled) { opacity: 0.9; }
.st-btn[data-kind='outline'] { background: var(--background); border-color: var(--border); }
.st-btn[data-kind='outline']:hover:not(:disabled) { background: var(--muted); }
.st-btn[data-kind='ghost']:hover:not(:disabled) { background: var(--muted); }
.st-btn[data-kind='ghost-primary'] { color: var(--primary); }
.st-btn[data-kind='ghost-primary']:hover:not(:disabled) { background: color-mix(in oklch, var(--primary) 8%, transparent); }
.st-btn[data-size='md'] { height: 36px; padding: 0 16px; }

/* The inline confirmation. Same box as the domains "Remove" confirm, tinted primary, not red. */
.st-confirm {
  margin-top: 12px; display: flex; flex-direction: column; gap: 14px; border-radius: 12px;
  padding: 14px 16px; border: 1px solid color-mix(in oklch, var(--primary) 25%, transparent);
  background: color-mix(in oklch, var(--primary) 5%, transparent);
}
@media (min-width: 640px) { .st-list .st-confirm { margin-left: 48px; } }
.st-confirm-title { font-size: 14px; font-weight: 600; }
.st-confirm-foot { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 12px; }
.st-confirm-foot > span { font-size: 12px; color: var(--muted-foreground); flex: 1 1 220px; }
.st-confirm-foot > div { display: flex; gap: 6px; margin-left: auto; }
@media (max-width: 479px) {
  .st-confirm-foot > div { width: 100%; flex-direction: column-reverse; }
  .st-confirm-foot .st-btn { width: 100%; height: 40px; }
}

.st-dl { display: grid; gap: 10px; }
.st-dl > div { display: grid; gap: 2px; }
.st-dl dt { font-size: 13px; color: var(--muted-foreground); }
.st-dl dd { font-size: 13px; line-height: 1.625; overflow-wrap: anywhere; }
@media (min-width: 560px) {
  .st-dl > div { grid-template-columns: 148px 1fr; gap: 16px; }
}
.st-fine { font-size: 12px; line-height: 1.5; color: var(--muted-foreground); }

.st-field { display: grid; gap: 6px; }
.st-field label { font-size: 12px; font-weight: 600; color: var(--muted-foreground); }
.st-input, .st-textarea {
  width: 100%; border: 1px solid var(--input); border-radius: 8px; background: var(--input-bg);
  padding: 8px 12px; font-size: 14px; line-height: 1.45; outline: none;
  transition: border-color 0.15s, box-shadow 0.15s;
}
.st-input { height: 36px; padding-top: 0; padding-bottom: 0; }
.st-textarea { min-height: 60px; resize: vertical; display: block; }
.st-input::placeholder, .st-textarea::placeholder { color: var(--muted-foreground); opacity: 1; }
.st-input:focus-visible, .st-textarea:focus-visible {
  outline: none; border-color: var(--primary);
  box-shadow: 0 0 0 3px color-mix(in oklch, var(--primary) 30%, transparent);
}
.st-input[aria-invalid='true'], .st-textarea[aria-invalid='true'] { border-color: var(--destructive); }
.st-input:disabled, .st-textarea:disabled { opacity: 0.6; }
.st-hint { font-size: 12px; color: var(--muted-foreground); }
.st-err { font-size: 12px; font-weight: 500; color: var(--destructive-strong); }
.st-find { display: flex; gap: 8px; align-items: flex-start; }
.st-find .st-btn { height: 36px; }
@media (max-width: 479px) { .st-find { flex-direction: column; } .st-find .st-btn { width: 100%; } }

.st-note {
  display: flex; align-items: flex-start; gap: 10px; border-radius: 12px; padding: 12px 14px;
  border: 1px solid var(--border); background: color-mix(in oklch, var(--primary) 5%, transparent);
  font-size: 13px; line-height: 1.625;
}
.st-note > svg { flex: none; margin-top: 2px; color: var(--primary); }
.st-warn {
  display: flex; align-items: flex-start; gap: 10px; border-radius: 12px; padding: 12px 14px;
  border: 1px solid color-mix(in oklch, var(--warning) 30%, transparent);
  background: color-mix(in oklch, var(--warning) 10%, transparent);
  font-size: 13px; line-height: 1.625;
}
.st-warn > svg { flex: none; margin-top: 3px; color: var(--warning-strong); }
.st-warn h3 { font-size: 13px; line-height: 1.625; font-weight: 600; }
.st-warn h3:focus, .st-warn h3:focus-visible { outline: none; }
.st-warn p + p, .st-warn h3 + p { margin-top: 4px; }
.st-warn .st-btn { margin-top: 10px; }
/* Always in the tree so a later message is announced; takes no room while empty. */
.st-live:empty { margin-top: -16px; }
.st-status {
  display: flex; align-items: flex-start; gap: 6px; font-size: 14px; font-weight: 500;
  color: var(--success-strong); outline: none;
}
.st-status:focus, .st-status:focus-visible { outline: none; }
.st-status > svg { flex: none; margin-top: 3px; }

.st-found { display: flex; flex-direction: column; gap: 14px; padding-top: 16px; margin-top: 16px; border-top: 1px solid var(--border); }
.st-flow { display: flex; flex-direction: column; gap: 14px; }

.st-skel { display: flex; align-items: center; gap: 12px; padding: 10px 0; }
.st-skel i { display: block; border-radius: 6px; background: var(--muted); animation: st-pulse 1.6s ease-in-out infinite; }
.st-skel .c { width: 36px; height: 36px; border-radius: 999px; flex: none; }
.st-skel .l { flex: 1; display: grid; gap: 8px; }
.st-skel .l i:first-child { height: 12px; width: 40%; }
.st-skel .l i:last-child { height: 10px; width: 60%; opacity: 0.6; }
@keyframes st-pulse { 50% { opacity: 0.5; } }
.st-fail { padding: 24px 16px 8px; text-align: center; }
.st-fail-tile {
  display: inline-grid; place-items: center; width: 52px; height: 52px; border-radius: 12px;
  margin-bottom: 14px; color: var(--destructive-strong);
  background: color-mix(in oklch, var(--destructive) 10%, transparent);
}
.st-fail h3 { font-size: 15px; font-weight: 600; }
.st-fail p { margin: 6px auto 0; max-width: 384px; font-size: 14px; line-height: 1.625; color: var(--muted-foreground); }
.st-fail .st-btn { margin-top: 16px; }

/* ---------- the Lookup drill-in (existing component, abbreviated) ---------- */
.lk-wrap { max-width: 640px; margin: 0 auto; padding: 24px 16px 96px; }
.lk-card { border: 1px solid var(--border); border-radius: 16px; background: var(--card); overflow: hidden; }
.lk-head { padding: 16px; border-bottom: 1px solid color-mix(in oklch, var(--border) 60%, transparent); }
.lk-top { display: flex; align-items: flex-start; justify-content: space-between; gap: 12px; }
.lk-top > div:first-child { min-width: 0; }
.lk-type { font-size: 11px; font-weight: 700; letter-spacing: 0.025em; text-transform: uppercase; color: var(--muted-foreground); }
.lk-title { margin-top: 2px; font-size: 14.5px; font-weight: 600; }
.lk-links { display: flex; flex-wrap: wrap; justify-content: flex-end; align-items: center; gap: 0 8px; }
.lk-link {
  display: inline-flex; align-items: center; gap: 6px; min-height: 44px; padding: 0 4px;
  border: 0; border-radius: 4px; background: none; font-size: 12px; font-weight: 600;
  color: var(--primary); white-space: nowrap;
}
.lk-link:hover { text-decoration: underline; }
.lk-nodest { margin-top: 8px; font-size: 12px; color: var(--muted-foreground); }
.lk-body { padding: 16px; }
.lk-sub { font-size: 12px; line-height: 1.625; color: var(--muted-foreground); }
.lk-body h3 { margin: 14px 0 8px; font-size: 13px; font-weight: 600; }
.lk-event { display: flex; gap: 10px; padding: 9px 0; }
.lk-event + .lk-event { border-top: 1px solid color-mix(in oklch, var(--border) 60%, transparent); }
.lk-event > svg { flex: none; margin-top: 2px; color: var(--muted-foreground); }
.lk-event > div { min-width: 0; flex: 1; }
.lk-event b { display: block; font-size: 13px; font-weight: 500; }
.lk-event span { font-size: 12px; color: var(--muted-foreground); }
.lk-event time { font-size: 12px; color: var(--muted-foreground); white-space: nowrap; }

/* ---------- toast (sonner in the app) ---------- */
.st-toast {
  position: fixed; left: 50%; bottom: 24px; transform: translateX(-50%); z-index: 50;
  display: flex; align-items: center; gap: 8px; max-width: calc(100vw - 32px);
  background: var(--foreground); color: var(--background); border-radius: 10px;
  padding: 10px 14px; font-size: 13.5px; box-shadow: 0 8px 24px rgb(15 23 41 / 0.25);
}
.spin { animation: st-spin 0.9s linear infinite; }
@keyframes st-spin { to { transform: rotate(360deg); } }
.sr-only {
  position: absolute; width: 1px; height: 1px; padding: 0; margin: -1px; overflow: hidden;
  clip: rect(0, 0, 0, 0); white-space: nowrap; border: 0;
}
`;

/* ------------------------------------------------------------------ icons (lucide in the app) */
function Svg({ size = 16, spin = false, children }) {
  return (
    <svg
      className={spin ? 'spin' : undefined}
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      {children}
    </svg>
  );
}
const IconChevronLeft = (p) => (
  <Svg {...p}>
    <path d="m15 18-6-6 6-6" />
  </Svg>
);
const IconBuilding = (p) => (
  <Svg {...p}>
    <path d="M6 22V4a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v18Z" />
    <path d="M6 12H4a2 2 0 0 0-2 2v6a2 2 0 0 0 2 2h2" />
    <path d="M18 9h2a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2h-2" />
    <path d="M10 6h4" />
    <path d="M10 10h4" />
    <path d="M10 14h4" />
    <path d="M10 18h4" />
  </Svg>
);
const IconUsers = (p) => (
  <Svg {...p}>
    <path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" />
    <circle cx="9" cy="7" r="4" />
    <path d="M22 21v-2a4 4 0 0 0-3-3.87" />
    <path d="M16 3.13a4 4 0 0 1 0 7.75" />
  </Svg>
);
const IconUserCog = (p) => (
  <Svg {...p}>
    <circle cx="18" cy="15" r="3" />
    <circle cx="9" cy="7" r="4" />
    <path d="M10 15H6a4 4 0 0 0-4 4v2" />
    <path d="m21.7 16.4-.9-.3" />
    <path d="m15.2 13.9-.9-.3" />
    <path d="m16.6 18.7.3-.9" />
    <path d="m19.1 12.2.3-.9" />
    <path d="m19.6 18.7-.4-1" />
    <path d="m16.8 12.3-.4-1" />
    <path d="m14.3 16.6 1-.4" />
    <path d="m20.7 13.8 1-.4" />
  </Svg>
);
const IconMoon = (p) => (
  <Svg {...p}>
    <path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z" />
  </Svg>
);
const IconKey = (p) => (
  <Svg {...p}>
    <path d="M2.586 17.414A2 2 0 0 0 2 18.828V21a1 1 0 0 0 1 1h3a1 1 0 0 0 1-1v-1a1 1 0 0 1 1-1h1a1 1 0 0 0 1-1v-1a1 1 0 0 1 1-1h.172a2 2 0 0 0 1.414-.586l.814-.814a6.5 6.5 0 1 0-4-4z" />
    <circle cx="16.5" cy="7.5" r=".5" fill="currentColor" />
  </Svg>
);
const IconGlobe = (p) => (
  <Svg {...p}>
    <circle cx="12" cy="12" r="10" />
    <path d="M12 2a14.5 14.5 0 0 0 0 20 14.5 14.5 0 0 0 0-20" />
    <path d="M2 12h20" />
  </Svg>
);
const IconFileText = (p) => (
  <Svg {...p}>
    <path d="M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z" />
    <path d="M14 2v4a2 2 0 0 0 2 2h4" />
    <path d="M10 9H8" />
    <path d="M16 13H8" />
    <path d="M16 17H8" />
  </Svg>
);
const IconClock = (p) => (
  <Svg {...p}>
    <circle cx="12" cy="12" r="10" />
    <polyline points="12 6 12 12 16 14" />
  </Svg>
);
const IconCheck = (p) => (
  <Svg {...p}>
    <path d="M20 6 9 17l-5-5" />
  </Svg>
);
const IconLock = (p) => (
  <Svg {...p}>
    <rect width="18" height="11" x="3" y="11" rx="2" ry="2" />
    <path d="M7 11V7a5 5 0 0 1 10 0v4" />
  </Svg>
);
const IconInfo = (p) => (
  <Svg {...p}>
    <circle cx="12" cy="12" r="10" />
    <path d="M12 16v-4" />
    <path d="M12 8h.01" />
  </Svg>
);
const IconAlert = (p) => (
  <Svg {...p}>
    <path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3" />
    <path d="M12 9v4" />
    <path d="M12 17h.01" />
  </Svg>
);
const IconRotate = (p) => (
  <Svg {...p}>
    <path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8" />
    <path d="M3 3v5h5" />
  </Svg>
);
const IconLoader = (p) => (
  <Svg {...p}>
    <path d="M21 12a9 9 0 1 1-6.219-8.56" />
  </Svg>
);
const IconSearch = (p) => (
  <Svg {...p}>
    <circle cx="11" cy="11" r="8" />
    <path d="m21 21-4.3-4.3" />
  </Svg>
);
const IconSwap = (p) => (
  <Svg {...p}>
    <path d="m16 3 4 4-4 4" />
    <path d="M20 7H4" />
    <path d="m8 21-4-4 4-4" />
    <path d="M4 17h16" />
  </Svg>
);
const IconUndo = (p) => (
  <Svg {...p}>
    <path d="M9 14 4 9l5-5" />
    <path d="M4 9h10.5a5.5 5.5 0 0 1 5.5 5.5a5.5 5.5 0 0 1-5.5 5.5H11" />
  </Svg>
);

/* ------------------------------------------------------------------ sample data */
const ROLE_LABEL = { owner: 'Owner', admin: 'Admin', member: 'Member', expert: 'Expert' };

/** What an admin manages, per party type. An owner has all of it plus the say over admins. */
const ADMIN_SCOPE = {
  company: 'the team, billing and how people join',
  agency: 'the team, the agency’s engagements and its payout details',
};

const PARTIES = {
  company: {
    type: 'company',
    name: 'Northwind',
    personalName: 'Jordan’s Workspace',
    members: [
      {
        id: 'c1',
        name: 'Jordan Ellis',
        email: 'jordan.ellis@northwind.com',
        role: 'owner',
      },
      {
        id: 'c2',
        name: 'Riley Chen',
        email: 'riley.chen@northwind.com',
        role: 'admin',
      },
      {
        id: 'c3',
        name: 'Priya Anand',
        email: 'priya.anand@northwind.com',
        role: 'admin',
      },
      {
        id: 'c4',
        name: 'Dana Lund',
        email: 'dana.lund@northwind.com',
        role: 'member',
      },
      {
        id: 'c5',
        name: 'Chris Vale',
        email: 'chris.vale@northwind.com',
        role: 'member',
      },
      {
        id: 'c6',
        name: 'Marco Reyes',
        email: 'marco.reyes@northwind.com',
        role: 'member',
      },
    ],
  },
  agency: {
    type: 'agency',
    name: 'Lattice Consulting',
    // An agency of one is named after its expert (soloAgencyName).
    soloName: 'Sam Okafor',
    members: [
      {
        id: 'a1',
        name: 'Sam Okafor',
        email: 'sam.okafor@latticeconsulting.com',
        role: 'owner',
      },
      {
        id: 'a2',
        name: 'Alex Moreno',
        email: 'alex.moreno@latticeconsulting.com',
        role: 'admin',
      },
      {
        id: 'a4',
        name: 'Noor Haddad',
        email: 'noor.haddad@latticeconsulting.com',
        role: 'expert',
      },
      // Joined the agency by domain; Balo has not approved the expert application yet.
      {
        id: 'a5',
        name: 'Jesse Park',
        email: 'jesse.park@latticeconsulting.com',
        role: 'expert',
        applying: true,
      },
    ],
  },
};

/** The departed expert. Same person the "Needs an expert" band shows in team-members.jsx. */
const EXPERT = {
  name: 'Kai Tanaka',
  first: 'Kai',
  username: 'kai-tanaka',
  oldEmail: 'kai.tanaka@latticeconsulting.com',
  agency: 'Lattice Consulting',
  removedBy: 'Sam Okafor',
  leftOn: '2 Dec 2026',
  approvedOn: '28 Aug 2026',
  rating: '5.0',
  reviews: 6,
  work: '1 case and 1 project',
  workWithProposal: '1 case, 1 project and 1 open proposal',
};

/**
 * What "Find account" can come back with. `lands` is resolveExpertAgency's three outcomes for
 * the new email: solo, join, provision.
 */
const FOUND = {
  personal: {
    label: 'Personal email',
    email: 'kai.tanaka@gmail.com',
    kind: 'ok',
    accountName: 'Kai Tanaka',
    lands: { kind: 'solo' },
  },
  agency: {
    label: 'Another agency',
    email: 'kai@cloudpeak.io',
    kind: 'ok',
    accountName: 'Kai Tanaka',
    lands: { kind: 'join', agency: 'CloudPeak' },
  },
  newdomain: {
    label: 'New work domain',
    email: 'kai@tanaka-works.com',
    kind: 'ok',
    accountName: 'Kai Tanaka',
    lands: { kind: 'provision', agency: 'Tanaka Works', domain: 'tanaka-works.com' },
  },
  draft: {
    label: 'Has a draft',
    email: 'kai.tanaka@gmail.com',
    kind: 'ok',
    accountName: 'Kai Tanaka',
    draft: true,
    lands: { kind: 'solo' },
  },
  othername: {
    label: 'Different name',
    email: 'kt.consulting@gmail.com',
    kind: 'ok',
    accountName: 'Jordan Tan',
    lands: { kind: 'solo' },
  },
  applied: { label: 'Already applied', email: 'kai.tanaka@gmail.com', kind: 'applied' },
  none: { label: 'No account', email: 'kai.tanaka@gmail.com', kind: 'none' },
  unverified: { label: 'Unconfirmed', email: 'kai.tanaka@gmail.com', kind: 'unverified' },
  retired: { label: 'Old login', email: 'kai.tanaka@latticeconsulting.com', kind: 'retired' },
};

const TODAY = '10 Dec 2026';

// Shipped strings, admin/domains/_actions/_shared/staff-domain-action.ts. Reuse the constants.
const REASON_REQUIRED_ERROR = 'Add a reason so the audit log shows why this changed.';
const SAVE_FAILED_ERROR = "Couldn't save that change. Nothing was changed — try again.";

const firstName = (name) => name.split(' ')[0];
const initials = (name) =>
  name
    .split(' ')
    .map((part) => part.charAt(0))
    .slice(0, 2)
    .join('');
const memberCountLabel = (count) => `${count} ${count === 1 ? 'member' : 'members'}`;
const ROLE_ORDER = { owner: 0, admin: 1, member: 2, expert: 2 };
const byRoleThenName = (a, b) =>
  ROLE_ORDER[a.role] - ROLE_ORDER[b.role] || a.name.localeCompare(b.name);

/* ------------------------------------------------------------------ prototype helpers */
function Seg({ label, value, options, onChange }) {
  return (
    <span>
      <b>{label}</b>
      <span className="proto-seg">
        {options.map(([v, text]) => (
          <button key={String(v)} type="button" data-on={value === v} onClick={() => onChange(v)}>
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

function Toast({ toast, onDismiss }) {
  useEffect(() => {
    if (!toast) return undefined;
    const t = setTimeout(onDismiss, 5000);
    return () => clearTimeout(t);
  }, [toast, onDismiss]);
  if (!toast) return null;
  return (
    <div className="st-toast" role={toast.tone === 'error' ? 'alert' : 'status'}>
      {toast.tone === 'error' ? <IconAlert size={15} /> : <IconCheck size={15} />}
      {toast.message}
    </div>
  );
}

/** Stands in for a Server Action: calls back after a beat. */
function useFakeAction() {
  const [busy, setBusy] = useState(false);
  const timer = useRef(null);
  useEffect(() => () => clearTimeout(timer.current), []);
  const run = useCallback((onDone) => {
    setBusy(true);
    timer.current = setTimeout(() => {
      setBusy(false);
      onDone();
    }, 900);
  }, []);
  return [busy, run];
}

/* ------------------------------------------------------------------ shared pieces */
function Button({ kind = 'primary', size, icon: Icon, busy = false, disabled, children, ...rest }) {
  return (
    <button
      type="button"
      className="st-btn"
      data-kind={kind}
      data-size={size}
      disabled={disabled || busy}
      {...rest}
    >
      {busy && <IconLoader size={14} spin />}
      {!busy && Icon && <Icon size={14} />}
      {children}
    </button>
  );
}

function Badge({ tone, children }) {
  return (
    <span className="st-badge" data-tone={tone}>
      {children}
    </span>
  );
}

function SectionCard({ title, description, right, children }) {
  const hasBody = Children.toArray(children).length > 0;
  return (
    <section className="st-card">
      <header className="st-card-head" data-bare={!hasBody}>
        <div>
          <h2>{title}</h2>
          {description && <p>{description}</p>}
        </div>
        {right}
      </header>
      {children}
    </section>
  );
}

function InfoNote({ icon: Icon = IconInfo, children }) {
  return (
    <div className="st-note">
      <Icon size={16} />
      <p>{children}</p>
    </div>
  );
}

function Attention({ title, children, headingRef }) {
  return (
    <div className="st-warn" role="group" aria-label={title}>
      <IconAlert size={16} />
      <div>
        <h3 ref={headingRef} tabIndex={headingRef ? -1 : undefined}>
          {title}
        </h3>
        {children}
      </div>
    </div>
  );
}

function StatusLine({ message, lineRef }) {
  return (
    <div className="st-live" aria-live="polite">
      {message && (
        <p ref={lineRef} tabIndex={-1} className="st-status">
          <IconCheck size={16} />
          {message}
        </p>
      )}
    </div>
  );
}

function SkeletonRows({ rows = 3 }) {
  return (
    <div role="status" aria-label="Loading">
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="st-skel">
          <i className="c" />
          <div className="l">
            <i />
            <i />
          </div>
        </div>
      ))}
      <span className="sr-only">Loading…</span>
    </div>
  );
}

/** The shipped SectionError: `label` completes "We couldn't load {label}". */
function SectionError({ label, onRetry }) {
  return (
    <div className="st-fail" role="alert">
      <span className="st-fail-tile" aria-hidden="true">
        <IconAlert size={24} />
      </span>
      <h3>{`We couldn’t load ${label}`}</h3>
      <p>This is usually temporary. Nothing has changed.</p>
      <Button kind="outline" size="md" icon={IconRotate} onClick={onRetry}>
        Try again
      </Button>
    </div>
  );
}

/** The shipped ReasonField, with the placeholder made a prop. */
function ReasonField({ id, value, onChange, error, placeholder, disabled, autoFocus }) {
  const hintId = `${id}-hint`;
  const errorId = `${id}-error`;
  return (
    <div className="st-field">
      <label htmlFor={id}>Reason</label>
      <textarea
        id={id}
        className="st-textarea"
        rows={2}
        value={value}
        autoFocus={autoFocus}
        disabled={disabled}
        aria-required="true"
        aria-invalid={error !== null}
        aria-describedby={error === null ? hintId : `${hintId} ${errorId}`}
        placeholder={placeholder}
        onChange={(event) => onChange(event.target.value)}
      />
      <p id={hintId} className="st-hint">
        Saved to the audit log with your name. Customers never see it.
      </p>
      {error !== null && (
        <p id={errorId} role="alert" className="st-err">
          {error}
        </p>
      )}
    </div>
  );
}

function PageHeader({ icon: Icon, tone, title, children, onBack }) {
  return (
    <>
      <button type="button" className="st-back" onClick={onBack}>
        <IconChevronLeft size={16} />
        Back to Lookup
      </button>
      <header className="st-head">
        <span className="st-tile" data-tone={tone} aria-hidden="true">
          <Icon size={20} />
        </span>
        <div style={{ minWidth: 0 }}>
          <h1>{title}</h1>
          <div className="st-meta">{children}</div>
        </div>
      </header>
    </>
  );
}

function PersonRow({ person, badge, extra, action }) {
  return (
    <div className="st-row">
      <span className="st-avatar" aria-hidden="true">
        {initials(person.name)}
      </span>
      <div className="st-row-text">
        <div className="st-row-name">
          <span>{person.name}</span>
          {badge}
          {extra}
        </div>
        <p className="st-row-meta">{person.meta}</p>
      </div>
      {action && <div className="st-row-action">{action}</div>}
    </div>
  );
}

function Changes({ rows }) {
  return (
    <dl className="st-dl">
      {rows.map(([term, text]) => (
        <div key={term}>
          <dt>{term}</dt>
          <dd>{text}</dd>
        </div>
      ))}
    </dl>
  );
}

/* ------------------------------------------------------------------ 1. the Lookup drill-in */
const LOOKUP = {
  company: {
    type: 'Company',
    title: 'Northwind',
    sub: 'Client company · 6 members · northwind.com · wallet $1,240.00',
    existing: [
      [IconGlobe, 'Domains'],
      [IconBuilding, 'Company details'],
    ],
    added: [IconKey, 'Ownership'],
    noDestination: 'There’s no company page yet — what Balo has is above.',
    events: [
      ['Member joined by domain', 'Chris Vale', '21 Oct 2026'],
      ['Company created', 'by Jordan Ellis', '3 Jul 2026'],
    ],
  },
  agency: {
    type: 'Agency',
    title: 'Lattice Consulting',
    sub: 'Agency · 4 experts · latticeconsulting.com',
    existing: [[IconGlobe, 'Domains']],
    added: [IconKey, 'Ownership'],
    noDestination: 'There’s no agency page yet — what Balo has is above.',
    events: [
      ['Member removed', 'Kai Tanaka, by Sam Okafor', '2 Dec 2026'],
      ['Agency created', 'by Sam Okafor', '18 Jun 2026'],
    ],
  },
  expert: {
    type: 'Expert',
    title: 'Kai Tanaka',
    sub: 'Dormant expert · @kai-tanaka · approved · not searchable',
    existing: [[IconFileText, 'Application']],
    added: [IconMoon, 'Dormant profile'],
    noDestination: 'This profile is dormant, so there’s no public page to open.',
    events: [
      ['Removed from Lattice Consulting', 'by Sam Okafor', '2 Dec 2026'],
      ['Application approved', 'Lattice Consulting', '28 Aug 2026'],
    ],
  },
};

function LookupScreen({ lookupKey, notes, onOpenTool, onExisting }) {
  const result = LOOKUP[lookupKey];
  const [AddedIcon, addedLabel] = result.added;
  return (
    <>
      <Notes show={notes}>
        <Note>
          The drill-in is the shipped one and still changes nothing. The only new thing is the{' '}
          {addedLabel} link in the header’s right slot, beside the links that are there today.
        </Note>
        {lookupKey === 'expert' ? (
          <Note>
            The link shows for a profile with no agency whose account can’t sign in, and for an
            approved profile with no agency. The sub line and the line under the title are new copy:
            today they would read “Independent expert” and “isn’t public yet”.
          </Note>
        ) : (
          <Note>
            Every company and agency gets the link, including a personal workspace and an agency of
            one. The page explains why there is nothing to transfer there.
          </Note>
        )}
      </Notes>
      <div className="lk-wrap">
        <div className="lk-card">
          <div className="lk-head">
            <div className="lk-top">
              <div>
                <p className="lk-type">{result.type}</p>
                <p className="lk-title">{result.title}</p>
              </div>
              <div className="lk-links">
                {result.existing.map(([Icon, label]) => (
                  <button key={label} type="button" className="lk-link" onClick={onExisting}>
                    <Icon size={14} />
                    {label}
                  </button>
                ))}
                <button type="button" className="lk-link" onClick={onOpenTool}>
                  <AddedIcon size={14} />
                  {addedLabel}
                </button>
              </div>
            </div>
            <p className="lk-nodest">{result.noDestination}</p>
          </div>
          <div className="lk-body">
            <p className="lk-sub">{result.sub}</p>
            <h3>Timeline</h3>
            <ol>
              {result.events.map(([what, detail, when]) => (
                <li key={what} className="lk-event">
                  <IconClock size={14} />
                  <div>
                    <b>{what}</b>
                    <span>{detail}</span>
                  </div>
                  <time>{when}</time>
                </li>
              ))}
            </ol>
          </div>
        </div>
      </div>
    </>
  );
}

/* ------------------------------------------------------------------ 2. ownership */
/** The three lines of the confirmation: what the new owner gains, what the old one keeps and loses. */
function transferChanges(partyType, owner, target) {
  const scope = ADMIN_SCOPE[partyType];
  const to = firstName(target.name);
  const from = firstName(owner.name);
  const gains =
    target.role === 'admin'
      ? `Changing and removing admins. ${to} already manages ${scope}.`
      : `Everything an owner can do: managing ${scope}, and changing or removing admins.`;
  return [
    [`${to} gains`, gains],
    [`${from} keeps`, `Admin access: managing ${scope}.`],
    [
      `${from} loses`,
      `Changing or removing admins. ${to} can now change ${from}’s role or remove ${from} from the team.`,
    ],
  ];
}

function whoIsTold(partyName, owner, target, members) {
  const otherAdmins = members.filter((m) => m.role === 'admin' && m.id !== target.id);
  return otherAdmins.length > 0
    ? `${owner.name}, ${target.name} and ${partyName}’s other admins will be notified.`
    : `${owner.name} and ${target.name} will be notified.`;
}

function TransferConfirm({
  partyType,
  partyName,
  owner,
  target,
  members,
  save,
  onKeep,
  onDone,
  onToast,
}) {
  const [reason, setReason] = useState('');
  const [reasonError, setReasonError] = useState(null);
  const [formError, setFormError] = useState(null);
  const [busy, run] = useFakeAction();
  const ownerFirst = firstName(owner.name);

  const submit = () => {
    if (reason.trim() === '') {
      setReasonError(REASON_REQUIRED_ERROR);
      return;
    }
    setFormError(null);
    run(() => {
      if (save === 'ok') {
        onDone(target);
        return;
      }
      const message =
        save === 'stale'
          ? `The ${partyName} team changed while you were here. Check who the owner is now, then try again.`
          : SAVE_FAILED_ERROR;
      setFormError(message);
      onToast({ tone: 'error', message });
    });
  };

  return (
    <div className="st-confirm" role="group" aria-label={`Transfer ownership to ${target.name}`}>
      <p className="st-confirm-title">{`Transfer ownership of ${partyName} to ${target.name}?`}</p>
      <Changes rows={transferChanges(partyType, owner, target)} />
      <p className="st-fine">
        An owner can’t leave or be removed. Moving ownership again takes another transfer here.
      </p>
      <ReasonField
        id={`transfer-reason-${target.id}`}
        value={reason}
        onChange={(value) => {
          setReason(value);
          setReasonError(null);
        }}
        error={reasonError}
        placeholder="Who asked, and how you confirmed they speak for the team"
        disabled={busy}
        autoFocus
      />
      {formError !== null && (
        <p role="alert" className="st-err">
          {formError}
        </p>
      )}
      <div className="st-confirm-foot">
        <span>{whoIsTold(partyName, owner, target, members)}</span>
        <div>
          <Button kind="ghost" onClick={onKeep} disabled={busy}>
            {`Keep ${ownerFirst} as owner`}
          </Button>
          <Button icon={IconSwap} busy={busy} onClick={submit}>
            Transfer ownership
          </Button>
        </div>
      </div>
    </div>
  );
}

function OwnershipPage({
  partyKey,
  teamState,
  canAct,
  data,
  save,
  notes,
  onBack,
  onRetry,
  onToast,
}) {
  const base = PARTIES[partyKey];
  const personal = partyKey === 'company' && teamState === 'personal';
  const solo = partyKey === 'agency' && teamState === 'one';
  let partyName = base.name;
  if (personal) partyName = base.personalName;
  if (solo) partyName = base.soloName;
  const [members, setMembers] = useState(() =>
    teamState === 'team' ? base.members : base.members.slice(0, 1)
  );
  const [openId, setOpenId] = useState(null);
  const [status, setStatus] = useState(null);
  const [transfers, setTransfers] = useState(0);
  const statusRef = useRef(null);

  // The chosen row's button unmounts with focus on it; land on the status line instead.
  useEffect(() => {
    if (transfers > 0) statusRef.current?.focus();
  }, [transfers]);

  const owner = members.find((m) => m.role === 'owner');
  const teammates = members.filter((m) => m.role !== 'owner').sort(byRoleThenName);
  const ownerFirst = firstName(owner.name);
  const PartyIcon = partyKey === 'company' ? IconBuilding : IconUsers;
  const baseRole = partyKey === 'company' ? 'member' : 'expert';

  const complete = (target) => {
    setMembers((current) =>
      current.map((m) => {
        if (m.id === target.id) return { ...m, role: 'owner' };
        if (m.role === 'owner') return { ...m, role: 'admin' };
        return m;
      })
    );
    setOpenId(null);
    setStatus(
      `Ownership transferred. ${target.name} owns ${partyName}, and ${owner.name} is now an admin.`
    );
    setTransfers((count) => count + 1);
    onToast({ tone: 'success', message: `Ownership transferred to ${target.name}` });
  };

  let typeLabel = partyKey === 'company' ? 'Company' : 'Agency';
  if (personal) typeLabel = 'Personal workspace';

  let body;
  if (data === 'loading') {
    body = (
      <>
        <SectionCard title="Owner">
          <SkeletonRows rows={1} />
        </SectionCard>
        <SectionCard title="Teammates">
          <SkeletonRows rows={3} />
        </SectionCard>
      </>
    );
  } else if (data === 'error') {
    body = (
      <SectionCard title="Owner">
        <SectionError label={`${partyName}’s team`} onRetry={onRetry} />
      </SectionCard>
    );
  } else {
    let footer = null;
    if (personal) {
      footer = (
        <InfoNote>
          {`${partyName} is a personal workspace, so it has one person and no team to hand it to.`}
        </InfoNote>
      );
    } else if (teammates.length === 0 && partyKey === 'agency') {
      footer = (
        <InfoNote>
          {`${partyName} is an agency of one, so there is no teammate to hand ownership to.`}
        </InfoNote>
      );
    } else if (teammates.length === 0) {
      footer = (
        <InfoNote>
          {`${ownerFirst} is the only person on the ${partyName} team. Ownership can only move to someone already on it, so the new owner needs to join first.`}
        </InfoNote>
      );
    } else if (!canAct) {
      footer = (
        <InfoNote icon={IconLock}>
          {`You can see who owns ${partyName} but not change it. Transferring ownership needs the Transfer party ownership permission.`}
        </InfoNote>
      );
    }

    body = (
      <>
        <SectionCard
          title="Owner"
          description="Every team keeps one owner. Only the owner can change or remove an admin."
        >
          <PersonRow
            person={{ ...owner, meta: owner.email }}
            badge={<Badge tone="primary">Owner</Badge>}
          />
        </SectionCard>

        <StatusLine message={status} lineRef={statusRef} />

        {teammates.length > 0 && (
          <SectionCard
            title={canAct ? 'Transfer ownership to a teammate' : 'Teammates'}
            description={
              canAct
                ? `Ownership can only move to someone already on the ${partyName} team. ${ownerFirst} becomes an admin.`
                : `The people on the ${partyName} team that ownership could move to.`
            }
          >
            <ul className="st-list">
              {teammates.map((person) => (
                <li key={person.id}>
                  <PersonRow
                    person={{ ...person, meta: person.email }}
                    badge={
                      <Badge tone={person.role === baseRole ? 'muted' : undefined}>
                        {ROLE_LABEL[person.role]}
                      </Badge>
                    }
                    extra={person.applying && <Badge tone="warning">Application in review</Badge>}
                    action={
                      canAct &&
                      openId !== person.id && (
                        <Button
                          kind="ghost-primary"
                          icon={IconKey}
                          aria-label={`Make ${person.name} owner`}
                          onClick={() => {
                            setStatus(null);
                            setOpenId(person.id);
                          }}
                        >
                          Make owner
                        </Button>
                      )
                    }
                  />
                  {openId === person.id && (
                    <TransferConfirm
                      partyType={partyKey}
                      partyName={partyName}
                      owner={owner}
                      target={person}
                      members={members}
                      save={save}
                      onKeep={() => setOpenId(null)}
                      onDone={complete}
                      onToast={onToast}
                    />
                  )}
                </li>
              ))}
            </ul>
          </SectionCard>
        )}

        {footer}
      </>
    );
  }

  return (
    <>
      <Notes show={notes}>
        <Note>
          Same shell as the staff domains page. Press “Make owner” on a row: the confirmation opens
          under it with the reason inside, as “Remove” does on a domain.
        </Note>
        <Note>
          The three lines change with the person chosen. Try an admin, then{' '}
          {partyKey === 'company' ? 'a member' : 'an expert'}: an admin only gains the say over
          admins.
        </Note>
        <Note>
          Save “Changed meanwhile” is a transfer that lost a race: the owner moved, or the person
          left. The action refuses, and the page reloads the team under the message.
        </Note>
        {partyKey === 'agency' && (
          <Note>
            Jesse Park is on the team but not approved as an expert yet. Nothing stops Jesse
            becoming owner; the tag is there so staff see it before they choose.
          </Note>
        )}
      </Notes>
      <div className="st-page">
        <PageHeader icon={PartyIcon} title={`${partyName} ownership`} onBack={onBack}>
          <Badge>{typeLabel}</Badge>
          <span>{memberCountLabel(members.length)}</span>
        </PageHeader>
        {body}
      </div>
    </>
  );
}

/* ------------------------------------------------------------------ 3. the dormant profile */
function landingSentence(found) {
  const { lands, email } = found;
  if (lands.kind === 'join') {
    return `At ${lands.agency}, as an expert. ${email} is on ${lands.agency}’s domain, so ${EXPERT.first} joins that team and ${lands.agency} is paid for ${EXPERT.first}’s work.`;
  }
  if (lands.kind === 'provision') {
    return `At a new agency, ${lands.agency}, with ${EXPERT.first} as its owner. ${lands.domain} isn’t on Balo yet, so it becomes that agency’s domain and anyone who applies from it joins.`;
  }
  return `Independently. ${email} is a personal address, so no agency’s domain matches it.`;
}

function landedShort(found) {
  if (found.lands.kind === 'join') return `${EXPERT.first} is on the ${found.lands.agency} team.`;
  if (found.lands.kind === 'provision')
    return `${EXPERT.first} owns a new agency, ${found.lands.agency}.`;
  return `${EXPERT.first} works independently.`;
}

function carryRows(found) {
  return [
    [
      'Moves to this account',
      `Approval, expertise, certifications, work history, rate, the public page balo.expert/experts/${EXPERT.username} and all ${EXPERT.reviews} reviews.`,
    ],
    [
      `Stays with ${EXPERT.agency}`,
      `Its engagements, clients, earnings and payout details. ${EXPERT.first} sees none of them from the new account.`,
    ],
    [`Where ${EXPERT.first} works`, landingSentence(found)],
    [
      'Before search',
      `${EXPERT.first} connects a calendar and sets availability again. Nothing is listed until then.`,
    ],
    ['Old login', `${EXPERT.oldEmail} stays retired.`],
  ];
}

function carryToldLine(found) {
  const joined =
    found.lands.kind === 'join'
      ? `, and ${found.lands.agency}’s owner and admins see ${EXPERT.first} join`
      : '';
  return `${EXPERT.first} is told on the new account${joined}. ${EXPERT.agency} is not notified.`;
}

/** A "Find account" result that stops the tool. Each says what to do next. */
function FoundBlocked({ found }) {
  const { email, kind } = found;
  if (kind === 'none') {
    return (
      <Attention title={`No Balo account uses ${email}`}>
        <p>{`Ask ${EXPERT.first} to sign up with that address and confirm it, then find the account again.`}</p>
      </Attention>
    );
  }
  if (kind === 'unverified') {
    return (
      <Attention title="This account hasn’t confirmed its email">
        <p>{`Until ${email} is confirmed, nothing shows it belongs to ${EXPERT.first}. Ask ${EXPERT.first} to confirm it, then find the account again.`}</p>
      </Attention>
    );
  }
  if (kind === 'retired') {
    return (
      <Attention title={`That is ${EXPERT.first}’s retired login`}>
        <p>{`A profile can’t be carried to the account it came from. To bring ${EXPERT.first} back to ${EXPERT.agency}, use Put back below.`}</p>
      </Attention>
    );
  }
  return (
    <Attention title="This account already has its own expert application">
      <p>
        It is past draft, so it can’t be replaced, and two profiles can’t be merged here. Nothing
        has changed. Raise this one with engineering.
      </p>
    </Attention>
  );
}

function CarryOver({ found, save, onClose, onCarried, onToast }) {
  const [email, setEmail] = useState(found.email);
  const [emailError, setEmailError] = useState(null);
  const [shown, setShown] = useState(false);
  const [reason, setReason] = useState('');
  const [reasonError, setReasonError] = useState(null);
  const [formError, setFormError] = useState(null);
  const [finding, runFind] = useFakeAction();
  const [busy, run] = useFakeAction();
  const inputRef = useRef(null);

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  const find = () => {
    if (!/^\S+@\S+\.\S+$/.test(email.trim())) {
      setEmailError('Enter the full email address, like name@example.com.');
      return;
    }
    setEmailError(null);
    setShown(false);
    runFind(() => setShown(true));
  };

  const submit = () => {
    if (reason.trim() === '') {
      setReasonError(REASON_REQUIRED_ERROR);
      return;
    }
    setFormError(null);
    run(() => {
      if (save === 'ok' || save === 'link_fail') {
        onCarried(found, save === 'ok');
        return;
      }
      const message =
        save === 'stale'
          ? 'This profile changed while you were here. Check it again before trying.'
          : SAVE_FAILED_ERROR;
      setFormError(message);
      onToast({ tone: 'error', message });
    });
  };

  const sameName = found.accountName === EXPERT.name;

  return (
    <div className="st-flow">
      <div className="st-field">
        <label htmlFor="carry-email">{`Email on ${EXPERT.first}’s own account`}</label>
        <div className="st-find">
          <input
            ref={inputRef}
            id="carry-email"
            className="st-input"
            type="email"
            autoComplete="off"
            spellCheck={false}
            value={email}
            disabled={finding || busy}
            aria-invalid={emailError !== null}
            aria-describedby={
              emailError === null ? 'carry-email-hint' : 'carry-email-hint carry-email-error'
            }
            onChange={(event) => {
              setEmail(event.target.value);
              setEmailError(null);
              setShown(false);
            }}
            onKeyDown={(event) => {
              if (event.key === 'Enter') find();
            }}
          />
          <Button kind="outline" icon={IconSearch} busy={finding} disabled={busy} onClick={find}>
            Find account
          </Button>
        </div>
        <p id="carry-email-hint" className="st-hint">
          {`${EXPERT.first} needs to have signed up with it and confirmed the address. Finding the account changes nothing.`}
        </p>
        {emailError !== null && (
          <p id="carry-email-error" role="alert" className="st-err">
            {emailError}
          </p>
        )}
      </div>

      <p className="sr-only" role="status">
        {shown &&
          (found.kind === 'ok' ? `Account found: ${found.accountName}` : 'No usable account')}
      </p>
      <div>
        {shown && found.kind !== 'ok' && (
          <div className="st-found">
            <FoundBlocked found={found} />
          </div>
        )}
        {shown && found.kind === 'ok' && (
          <div className="st-found">
            <PersonRow
              person={{
                name: found.accountName,
                meta: `${found.email} · Signed up 5 Dec 2026 · Email confirmed`,
              }}
              badge={<Badge tone="muted">Account found</Badge>}
            />
            {!sameName && (
              <Attention title={`The name on this account is ${found.accountName}`}>
                <p>{`The profile belongs to ${EXPERT.name}. Check you have the right person before you carry it over.`}</p>
              </Attention>
            )}
            {found.draft && (
              <InfoNote>
                This account started an expert application and left it as a draft. The draft is
                discarded when the profile moves.
              </InfoNote>
            )}
            <Changes rows={carryRows(found)} />
            <ReasonField
              id="carry-reason"
              value={reason}
              onChange={(value) => {
                setReason(value);
                setReasonError(null);
              }}
              error={reasonError}
              placeholder="Who asked, and how you confirmed it is the same person"
              disabled={busy}
            />
            {formError !== null && (
              <p role="alert" className="st-err">
                {formError}
              </p>
            )}
            <div className="st-confirm-foot">
              <span>{carryToldLine(found)}</span>
              <div>
                <Button kind="ghost" onClick={onClose} disabled={busy}>
                  Cancel
                </Button>
                <Button icon={IconSwap} busy={busy} onClick={submit}>
                  Carry profile over
                </Button>
              </div>
            </div>
          </div>
        )}
      </div>

      {!(shown && found.kind === 'ok') && (
        <div>
          <Button kind="ghost" onClick={onClose} disabled={finding}>
            Cancel
          </Button>
        </div>
      )}
    </div>
  );
}

function PutBack({ approved, work, save, onClose, onRestored, onToast }) {
  const [reason, setReason] = useState('');
  const [reasonError, setReasonError] = useState(null);
  const [formError, setFormError] = useState(null);
  const [busy, run] = useFakeAction();

  const submit = () => {
    if (reason.trim() === '') {
      setReasonError(REASON_REQUIRED_ERROR);
      return;
    }
    setFormError(null);
    run(() => {
      if (save === 'ok' || save === 'link_fail') {
        onRestored();
        return;
      }
      const message =
        save === 'stale'
          ? 'This profile changed while you were here. Check it again before trying.'
          : SAVE_FAILED_ERROR;
      setFormError(message);
      onToast({ tone: 'error', message });
    });
  };

  const rows = [
    ['Login', `${EXPERT.oldEmail} can sign in again.`],
    [
      'Team',
      `${EXPERT.first} is back on the ${EXPERT.agency} team as an expert, and the profile belongs to ${EXPERT.agency} again.`,
    ],
  ];
  if (approved) {
    rows.push(
      [
        'Work',
        `The ${work} still in ${EXPERT.first}’s name are ${EXPERT.first}’s again. Anything already handed to another expert stays with them.`,
      ],
      [
        'Before search',
        `${EXPERT.first} reconnects a calendar and sets availability again. Nothing is listed until then.`,
      ]
    );
  } else {
    rows.push(['Application', `As ${EXPERT.first} left it. Its status hasn’t changed.`]);
  }

  return (
    <div className="st-flow">
      <Changes rows={rows} />
      <ReasonField
        id="back-reason"
        value={reason}
        onChange={(value) => {
          setReason(value);
          setReasonError(null);
        }}
        error={reasonError}
        placeholder={`Who asked, and who at ${EXPERT.agency} agreed`}
        disabled={busy}
        autoFocus
      />
      {formError !== null && (
        <p role="alert" className="st-err">
          {formError}
        </p>
      )}
      <div className="st-confirm-foot">
        <span>{`${EXPERT.first} gets an email, and ${EXPERT.agency}’s owner and admins are notified.`}</span>
        <div>
          <Button kind="ghost" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button icon={IconUndo} busy={busy} onClick={submit}>
            {`Put ${EXPERT.first} back`}
          </Button>
        </div>
      </div>
    </div>
  );
}

function ProfilePage({
  profile,
  departure,
  foundKey,
  canAct,
  data,
  save,
  notes,
  onBack,
  onRetry,
  onToast,
}) {
  const found = FOUND[foundKey];
  // dormant -> (carry) -> unlinked | carried,  dormant -> (put back) -> restored
  const [phase, setPhase] = useState(profile === 'unlinked' ? 'unlinked' : 'dormant');
  const [open, setOpen] = useState(null);
  const [carriedTo, setCarriedTo] = useState(profile === 'unlinked' ? FOUND.personal : null);
  const [status, setStatus] = useState(null);
  const [linkError, setLinkError] = useState(null);
  const [changes, setChanges] = useState(0);
  const [linking, runLink] = useFakeAction();
  const statusRef = useRef(null);
  const attentionRef = useRef(null);
  const approved = profile !== 'applying';
  // A live proposal or expression of interest still names the profile at the old agency.
  const openProposal = profile === 'proposal';
  const work = openProposal ? EXPERT.workWithProposal : EXPERT.work;
  const { first, name, agency } = EXPERT;

  // The pressed button unmounts; land on whatever now explains the page.
  useEffect(() => {
    if (changes === 0) return;
    if (phase === 'unlinked') attentionRef.current?.focus();
    else statusRef.current?.focus();
  }, [changes, phase]);

  const carried = (target, linked) => {
    setCarriedTo(target);
    setOpen(null);
    if (linked) {
      setPhase('carried');
      setStatus(`Profile carried over. It now belongs to ${target.email}. ${landedShort(target)}`);
      onToast({ tone: 'success', message: `Profile carried over to ${target.email}` });
    } else {
      setPhase('unlinked');
      setStatus(null);
      onToast({ tone: 'error', message: 'The profile moved, but the last step didn’t finish' });
    }
    setChanges((count) => count + 1);
  };

  const restored = () => {
    setOpen(null);
    setPhase('restored');
    setStatus(`${name} is back at ${agency}. ${EXPERT.oldEmail} can sign in again.`);
    onToast({ tone: 'success', message: `${name} is back at ${agency}` });
    setChanges((count) => count + 1);
  };

  const finishLinking = () => {
    setLinkError(null);
    runLink(() => {
      if (save === 'ok') {
        setPhase('carried');
        setStatus(`Set up finished. ${landedShort(carriedTo)}`);
        onToast({ tone: 'success', message: `Set up finished for ${name}` });
        setChanges((count) => count + 1);
        return;
      }
      setLinkError(SAVE_FAILED_ERROR);
      onToast({ tone: 'error', message: SAVE_FAILED_ERROR });
    });
  };

  const dormant = phase === 'dormant';
  const title = dormant ? `${name}’s dormant profile` : `${name}’s profile`;
  let metaLine = `Dormant since ${EXPERT.leftOn}`;
  if (phase === 'unlinked') metaLine = `Carried over ${TODAY}, not finished`;
  if (phase === 'carried') metaLine = `Carried over ${TODAY}`;
  if (phase === 'restored') metaLine = `Back at ${agency} since ${TODAY}`;

  const departureLine =
    departure === 'removed'
      ? `${EXPERT.removedBy} @ ${agency} removed ${first} from the team on ${EXPERT.leftOn}. ${first}’s login on ${agency}’s email stopped working then.`
      : `${first} left ${agency} on ${EXPERT.leftOn}. ${first}’s login on ${agency}’s email stopped working then.`;

  const facts = [
    [
      'Standing',
      approved
        ? `Approved ${EXPERT.approvedOn}. Rated ${EXPERT.rating} from ${EXPERT.reviews} reviews.`
        : `Application in review when ${first} left. Not approved.`,
    ],
  ];
  if (approved) {
    facts.push([
      'Public page',
      dormant
        ? `balo.expert/experts/${EXPERT.username}. Not found while the profile is dormant.`
        : `balo.expert/experts/${EXPERT.username}. Back once ${first} is in search.`,
    ]);
  }
  if (phase === 'unlinked' || phase === 'carried') {
    facts.push(['Account', `${carriedTo.email}. ${EXPERT.oldEmail} stays retired.`]);
  } else if (phase === 'restored') {
    facts.push(['Login', `${EXPERT.oldEmail}, working again.`]);
  } else {
    facts.push(['Retired login', EXPERT.oldEmail]);
    if (approved) {
      facts.push([`Still in ${first}’s name`, `${work} at ${agency}, waiting for another expert.`]);
    }
  }

  let body;
  if (data === 'loading') {
    body = (
      <SectionCard title="Profile">
        <SkeletonRows rows={3} />
      </SectionCard>
    );
  } else if (data === 'error') {
    body = (
      <SectionCard title="Profile">
        <SectionError label={`${name}’s profile`} onRetry={onRetry} />
      </SectionCard>
    );
  } else {
    body = (
      <>
        <SectionCard title="Profile" description={departureLine}>
          <Changes rows={facts} />
        </SectionCard>

        <StatusLine message={status} lineRef={statusRef} />

        {phase === 'unlinked' && (
          <Attention
            title={`Setting up where ${first} works didn’t finish`}
            headingRef={attentionRef}
          >
            <p>{`The profile moved to ${carriedTo.email}. The last step, working out ${first}’s agency from that email, failed. Nothing is lost, and the profile can’t appear in search until it finishes.`}</p>
            {linkError !== null && (
              <p role="alert" className="st-err">
                {linkError}
              </p>
            )}
            {canAct && (
              <Button busy={linking} onClick={finishLinking}>
                Finish setting up
              </Button>
            )}
          </Attention>
        )}

        {phase === 'carried' && (
          <InfoNote>
            {`Nothing more to do here. ${first} appears in search once a calendar is connected and availability is set.`}
          </InfoNote>
        )}
        {phase === 'restored' && (
          <InfoNote>
            {approved
              ? `Nothing more to do here. ${first} reconnects a calendar and sets availability to appear in search again.`
              : `Nothing more to do here. ${first}’s application is as ${first} left it.`}
          </InfoNote>
        )}

        {dormant && (
          <SectionCard
            title={`Carry over to ${first}’s own account`}
            description={`For someone who has left ${agency} for good. The profile moves to a Balo account ${first} created with a different email.`}
            right={
              canAct &&
              approved &&
              !openProposal &&
              open !== 'carry' && (
                <Button
                  kind="outline"
                  onClick={() => {
                    setStatus(null);
                    setOpen('carry');
                  }}
                >
                  Carry over
                </Button>
              )
            }
          >
            {!approved && (
              <InfoNote>
                {`${first}’s application wasn’t approved before they left, so there is no approval or reviews to carry. ${first} can apply from their own account.`}
              </InfoNote>
            )}
            {openProposal && (
              <InfoNote>
                {`${first} still has an open proposal at ${agency}. Carry over is available once ${agency} has handed it to another expert or withdrawn it.`}
              </InfoNote>
            )}
            {open === 'carry' && (
              <CarryOver
                key={foundKey}
                found={found}
                save={save}
                onClose={() => setOpen(null)}
                onCarried={carried}
                onToast={onToast}
              />
            )}
          </SectionCard>
        )}

        {dormant && (
          <SectionCard
            title={`Put ${first} back at ${agency}`}
            description={`For a removal made by mistake, or someone who is returning. ${first} comes back on the same login, as an expert.`}
            right={
              canAct &&
              open !== 'back' && (
                <Button
                  kind="outline"
                  onClick={() => {
                    setStatus(null);
                    setOpen('back');
                  }}
                >
                  Put back
                </Button>
              )
            }
          >
            {open === 'back' && (
              <PutBack
                approved={approved}
                work={work}
                save={save}
                onClose={() => setOpen(null)}
                onRestored={restored}
                onToast={onToast}
              />
            )}
          </SectionCard>
        )}

        {!canAct && (dormant || phase === 'unlinked') && (
          <InfoNote icon={IconLock}>
            You can see this profile but not move it. Carrying a profile over or putting someone
            back needs the Manage expert identity permission.
          </InfoNote>
        )}
      </>
    );
  }

  return (
    <>
      <Notes show={notes}>
        {dormant && (
          <>
            <Note>
              Two actions, one open at a time. Each card carries an outline button; the one solid
              button on the page belongs to the action that is open.
            </Note>
            <Note>
              Carry over: “Find account” returns whatever the bar’s “Account found” says, so the
              typed address is ignored here. Try each one.
            </Note>
          </>
        )}
        {dormant && openProposal && (
          <Note>
            An open proposal holds carry over back. The case and the project do not, because
            engagements already follow the agency (BAL-687). Put back is unaffected.
          </Note>
        )}
        {phase === 'unlinked' && (
          <Note>
            Reached when step 2 of a carry-over fails. No reason is asked again: step 1 already
            wrote the audit row. Set Save to “Succeeds” to finish.
          </Note>
        )}
        {(phase === 'carried' || phase === 'restored') && (
          <Note>
            Once the profile has an agency again, the Lookup link stops showing. This is the page as
            it looks straight after the write.
          </Note>
        )}
      </Notes>
      <div className="st-page">
        <PageHeader
          icon={dormant ? IconMoon : IconUserCog}
          tone={dormant ? 'muted' : undefined}
          title={title}
          onBack={onBack}
        >
          <Badge>Expert</Badge>
          <span>{metaLine}</span>
        </PageHeader>
        {body}
      </div>
    </>
  );
}

/* ------------------------------------------------------------------ harness */
const SCREEN_FOR_LOOKUP = { company: 'ownership', agency: 'ownership', expert: 'profile' };

export default function StaffTeamTools() {
  const [screen, setScreen] = useState('lookup');
  const [lookupKey, setLookupKey] = useState('company');
  const [partyKey, setPartyKey] = useState('company');
  const [teamState, setTeamState] = useState('team');
  const [profile, setProfile] = useState('approved');
  const [departure, setDeparture] = useState('removed');
  const [foundKey, setFoundKey] = useState('personal');
  const [canAct, setCanAct] = useState(true);
  const [data, setData] = useState('loaded');
  const [save, setSave] = useState('ok');
  const [notes, setNotes] = useState(true);
  const [toast, setToast] = useState(null);
  const dismissToast = useCallback(() => setToast(null), []);
  /** A bar control that redraws the page also clears the last page's toast. */
  const scene = (setter) => (value) => {
    setToast(null);
    setter(value);
  };

  const openTool = () => {
    if (lookupKey !== 'expert') setPartyKey(lookupKey);
    setToast(null);
    setScreen(SCREEN_FOR_LOOKUP[lookupKey]);
  };
  const back = () => {
    setLookupKey(screen === 'profile' ? 'expert' : partyKey);
    setToast(null);
    setScreen('lookup');
  };
  const pickParty = (key) => {
    setPartyKey(key);
    if (key === 'agency' && teamState === 'personal') setTeamState('one');
  };
  // "Agency step fails" only means something on the profile page.
  const pickScreen = (next) => {
    if (next !== 'profile' && save === 'link_fail') setSave('ok');
    setToast(null);
    setScreen(next);
  };

  const teamOptions = [
    ['team', 'Has teammates'],
    ['one', partyKey === 'company' ? 'Team of one' : 'Agency of one'],
  ];
  if (partyKey === 'company') teamOptions.push(['personal', 'Personal workspace']);

  const saveOptions = [
    ['ok', 'Succeeds'],
    ['stale', 'Changed meanwhile'],
    ['fail', 'Fails'],
  ];
  if (screen === 'profile') saveOptions.splice(1, 0, ['link_fail', 'Agency step fails']);

  return (
    <div className="st-root">
      <style>{CSS}</style>
      <div className="proto-bar" role="group" aria-label="Prototype controls">
        <Seg
          label="Screen"
          value={screen}
          onChange={pickScreen}
          options={[
            ['lookup', 'Lookup'],
            ['ownership', 'Ownership'],
            ['profile', 'Dormant profile'],
          ]}
        />
        {screen === 'lookup' && (
          <Seg
            label="Result"
            value={lookupKey}
            onChange={scene(setLookupKey)}
            options={[
              ['company', 'Company'],
              ['agency', 'Agency'],
              ['expert', 'Dormant expert'],
            ]}
          />
        )}
        {screen === 'ownership' && (
          <>
            <Seg
              label="Team"
              value={partyKey}
              onChange={scene(pickParty)}
              options={[
                ['company', 'Company'],
                ['agency', 'Agency'],
              ]}
            />
            <Seg
              label="Size"
              value={teamState}
              onChange={scene(setTeamState)}
              options={teamOptions}
            />
          </>
        )}
        {screen === 'profile' && (
          <>
            <Seg
              label="Profile"
              value={profile}
              onChange={scene(setProfile)}
              options={[
                ['approved', 'Approved'],
                ['applying', 'Still applying'],
                ['proposal', 'Open proposal'],
                ['unlinked', 'Carried, not finished'],
              ]}
            />
            <Seg
              label="They"
              value={departure}
              onChange={scene(setDeparture)}
              options={[
                ['removed', 'Were removed'],
                ['left', 'Left'],
              ]}
            />
            <Seg
              label="Account found"
              value={foundKey}
              onChange={scene(setFoundKey)}
              options={Object.entries(FOUND).map(([key, value]) => [key, value.label])}
            />
          </>
        )}
        {screen !== 'lookup' && (
          <>
            <Seg
              label="Staff"
              value={canAct}
              onChange={scene(setCanAct)}
              options={[
                [true, 'Has the permission'],
                [false, 'View only'],
              ]}
            />
            <Seg
              label="Data"
              value={data}
              onChange={scene(setData)}
              options={[
                ['loaded', 'Loaded'],
                ['loading', 'Loading'],
                ['error', 'Error'],
              ]}
            />
            <Seg label="Save" value={save} onChange={setSave} options={saveOptions} />
          </>
        )}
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

      {screen === 'lookup' && (
        <LookupScreen
          lookupKey={lookupKey}
          notes={notes}
          onOpenTool={openTool}
          onExisting={() =>
            setToast({ tone: 'success', message: 'Prototype: this link is already in the app.' })
          }
        />
      )}
      {screen === 'ownership' && (
        <OwnershipPage
          key={`${partyKey}-${teamState}-${canAct}-${data}`}
          partyKey={partyKey}
          teamState={teamState}
          canAct={canAct}
          data={data}
          save={save}
          notes={notes}
          onBack={back}
          onRetry={() => setData('loaded')}
          onToast={setToast}
        />
      )}
      {screen === 'profile' && (
        <ProfilePage
          key={`${profile}-${departure}-${canAct}-${data}`}
          profile={profile}
          departure={departure}
          foundKey={foundKey}
          canAct={canAct}
          data={data}
          save={save}
          notes={notes}
          onBack={back}
          onRetry={() => setData('loaded')}
          onToast={setToast}
        />
      )}

      <Toast toast={toast} onDismiss={dismissToast} />
    </div>
  );
}
