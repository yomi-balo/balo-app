/**
 * team-members.jsx — Members section on the existing Team surfaces
 *
 * Design reference. Destination: .claude/design-references/team-members.jsx
 *
 * WHAT THIS PROPOSES
 *   1. Members is a SECTION, not a screen. It is the first card on two surfaces that already
 *      exist, so there is no new route and no new nav item:
 *        - Company: Settings -> Team (`/settings/team`, "Members & access", BAL-347).
 *        - Agency:  Expert Settings -> a "Team" tab that replaces today's "Domains" tab
 *                   (Members first, the read-only Domains card under it).
 *   2. The company Join requests card folds INTO Members. People waiting to join sit in a band
 *      at the top of the list with the same Approve / Decline row as today; the resolved history
 *      moves to a disclosure at the foot of the card. One list of people, policy cards below it.
 *   3. A short list stays short. No table, no pagination, no search by default. Past 8 members a
 *      filter appears and the list shows the first 8 with "Show all".
 *   4. One control per row. The role opens a menu holding the role choices and, one click deep,
 *      "Remove from {party}". Nothing destructive stands on the row.
 *   5. Floor rules are disabled states with copy, never a failed save (the staff-access.jsx
 *      rule): the owner row, your own row, an admin seen by another admin, and an agency expert
 *      who is still delivering work each open a menu that says why.
 *   6. Agency rows carry two facts an owner actually reads: the expert's rating and how many
 *      engagements they are delivering. The Bubble page's cases / consultations / rating columns
 *      are not ported to the company side.
 *   7. Invites go to the team's OWN DOMAINS only. An invite is an email with a link; the person
 *      still signs up and verifies that inbox, so membership stays "a verified address on a
 *      domain this team holds" (ADR-1031 / 1034 / 1038) and no new trust model is needed.
 *        - One field, one button. No role picker: everyone joins on the base role and is
 *          promoted from their row afterwards.
 *        - Alone on the team, the field is open inside the invitation. With two or more members
 *          it sits behind the header's Invite button. Same flow at every size.
 *        - An invite is the admin's approval. In "Request to join" mode an invited person skips
 *          the queue; in "Off" mode invites are the only way in, which makes that option's
 *          shipped copy ("You add members yourself by invitation") true.
 *        - It also reaches people who already have a Balo account, whom the join engine never
 *          revisits (ADR-1038 runs it at signup only).
 *        - Copy sign-up link stays as the quiet second option.
 *        - Errors are inline under the field: checked on Send, cleared on the next edit, and
 *          naming the address at fault. A send that fails is inline too and keeps what was
 *          typed. Only the result ("Invite sent to ...") is a toast.
 *
 * DECIDED (Yomi, 2026-12-09)
 *   - Every member of the team sees this list. Members and experts see it read-only; the
 *     controls need `manage_members`.
 *   - An admin can make a member an admin. Only the owner can change an admin back.
 *   - The owner's row never changes here. Ownership moves through Balo support.
 *   - Invites, when they ship, go to the team's own domains only. In "Request to join" mode an
 *     invite skips the approval queue. An invited agency expert still goes through the expert
 *     application.
 *   - Agency rows show "Application in progress" for a member Balo has not approved yet.
 *
 * WHAT EACH TICKET BUILDS
 *   - List and roles (first): everything here with the harness set to Invites: Off, minus the
 *     "Remove from {party}" menu item and its confirmation, and minus the "N active" counts on
 *     agency rows (they arrive with removal).
 *   - Own-domain invites (later): the Invite button, the invite field and the invite rows.
 *   - Company member removal (later): "Remove from {party}" for a company, as shown.
 *   - Agency removal and leaving (later, after ADR-1062): NOT as shown. See below.
 *
 * SUPERSEDED BY ADR-1062 (do not build from this file)
 *   The agency removal shown here blocks removal while an expert is delivering, and says the
 *   expert "comes off Balo search". ADR-1062 replaces both: removal is immediate, live work
 *   passes to the agency's owner and admins for reassignment, the login on the agency's email
 *   stops working, and the profile goes dormant with its approval and ratings intact. This
 *   reference is updated before that ticket is written.
 *
 * NOT DECIDED
 *   - Invites to addresses OUTSIDE the team's domains (contractors, personal email). That is
 *     ADR-1039; nothing here depends on it. A team with no domain on file gets the shipped
 *     "contact Balo support" line and no invite field.
 *
 * AUTHORIZATION NOTE FOR IMPLEMENTATION
 *   `rowPolicy` below compares role names so the prototype is readable. Real code resolves
 *   capabilities through `hasCapability()` only (ADR-1029): `manage_members` for the section's
 *   controls and the owner-only `manage_org` for changing an admin. Never `role ===` at a call
 *   site.
 *
 * REUSE (do not rebuild)
 *   SectionCard, SectionSkeleton, SectionError, SectionEmpty, InfoNote
 *     -> `@/components/balo/section/section-states`
 *   RequestRow, ResolvedDisclosure -> `settings/team/_components/` (moved, not copied)
 *   DomainsSection -> `@/components/balo/domain-join/domains-section`
 *   Avatar, Button, DropdownMenu -> `@/components/ui/*`; toasts are sonner.
 *
 * COPY: gender-neutral; retrospective lines name the person, "@ {party}" on first mention;
 * no absence-framed empty states.
 *
 * COLOURS are the real `apps/web/src/app/globals.css` tokens (light and dark). Font is Geist.
 * Cards are flat (BaloCard): border, no shadow.
 */

import { useCallback, useEffect, useId, useRef, useState } from 'react';

const CSS = `
@import url('https://fonts.googleapis.com/css2?family=Geist:wght@400;500;600;700&display=swap');

.tm-root {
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
  --success-strong: oklch(0.48 0.169 149.2);
  --warning: oklch(0.77 0.165 70.6);
  --warning-strong: oklch(0.48 0.165 70.6);
  --destructive: oklch(0.636 0.208 25.4);
  --destructive-strong: oklch(0.5 0.208 25.4);
  --purple-600: oklch(0.558 0.288 302.321);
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
  .tm-root {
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
    --success-strong: oklch(0.72 0.192 149.5);
    --warning-strong: oklch(0.77 0.165 70.6);
    --destructive-strong: oklch(0.72 0.17 22);
    --menu-shadow: 0 10px 30px rgb(0 0 0 / 0.5);
  }
}
.tm-root *, .tm-root *::before, .tm-root *::after { box-sizing: border-box; }
.tm-root :where(button, input, select) { font: inherit; color: inherit; }
.tm-root :where(button) { cursor: pointer; }
.tm-root :where(button:disabled) { cursor: not-allowed; }
.tm-root :focus-visible { outline: 2px solid var(--primary); outline-offset: 2px; }
.tm-root :where(p) { margin: 0; }
@media (prefers-reduced-motion: reduce) {
  .tm-root *, .tm-root *::before, .tm-root *::after {
    animation: none !important; transition: none !important;
  }
}

/* ---------- prototype controls and notes (NOT part of the design) ---------- */
.proto-bar {
  background: #1D2939; color: #EAECF0; padding: 10px 16px;
  display: flex; gap: 10px 18px; align-items: center; flex-wrap: wrap; font-size: 12px;
}
.proto-bar b { font-weight: 600; color: #F9FAFB; margin-right: 8px; }
/* On a wide screen the controls stay in reach while the page scrolls. */
@media (min-width: 900px) { .proto-bar { position: sticky; top: 0; z-index: 30; } }
.proto-seg { display: inline-flex; background: #344054; border-radius: 6px; padding: 2px; }
.proto-seg button {
  border: 0; background: transparent; color: #D0D5DD; padding: 4px 10px;
  border-radius: 4px; font-size: 12px;
}
.proto-seg button[data-on='true'] { background: #F9FAFB; color: #1D2939; font-weight: 600; }
.proto-seg button:disabled { opacity: 0.4; }
.proto-note {
  display: flex; gap: 8px; align-items: baseline; margin: 0 2px 6px;
  font-size: 12px; color: var(--muted-foreground);
}
.proto-note span {
  background: #1D2939; color: #F9FAFB; font-weight: 600; font-size: 11px;
  padding: 1px 7px; border-radius: 4px; white-space: nowrap;
}

/* ---------- page chrome (existing surfaces, abbreviated) ---------- */
.tm-page { max-width: 768px; margin: 0 auto; padding: 24px 16px 120px; }
.tm-crumb { font-size: 13px; color: var(--muted-foreground); margin-bottom: 12px; }
.tm-tabs-wrap { margin-bottom: 24px; max-width: 100%; overflow-x: auto; }
.tm-tabs { display: inline-flex; gap: 4px; background: var(--muted); border-radius: 14px; padding: 4px; }
.tm-tab {
  display: inline-flex; align-items: center; gap: 6px; padding: 8px 16px; border-radius: 10px;
  font-size: 14px; font-weight: 500; white-space: nowrap; color: var(--muted-foreground);
}
.tm-tab[data-on='true'] {
  background: var(--card); color: var(--foreground); box-shadow: 0 1px 2px rgb(15 23 41 / 0.08);
}
.tm-tab[data-on='true'] svg { color: var(--primary); }

.tm-party { margin-bottom: 24px; }
.tm-party-row { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 16px; }
.tm-party-id { display: flex; align-items: center; gap: 12px; }
.tm-party-tile {
  width: 44px; height: 44px; border-radius: 14px; display: grid; place-items: center; color: #fff;
  background: linear-gradient(135deg, var(--primary), var(--purple-600));
}
.tm-h1 { font-size: 24px; font-weight: 600; letter-spacing: -0.02em; margin: 0; line-height: 1.25; }
.tm-party-sub { font-size: 14px; color: var(--muted-foreground); margin-top: 2px; }
.tm-chip {
  display: inline-flex; align-items: center; gap: 6px; padding: 6px 12px; border-radius: 999px;
  font-size: 12px; font-weight: 600; color: var(--primary);
  background: color-mix(in oklch, var(--primary) 10%, transparent);
  border: 1px solid color-mix(in oklch, var(--primary) 20%, transparent);
}
.tm-party-note { font-size: 12px; color: var(--muted-foreground); margin-top: 10px; }

.tm-stack { display: flex; flex-direction: column; gap: 16px; }

/* ---------- card (BaloCard + SectionCard) ---------- */
.tm-card { background: var(--card); border: 1px solid var(--border); border-radius: 16px; padding: 24px; }
@media (min-width: 640px) { .tm-card { padding: 28px; } }
.tm-card-head { display: flex; align-items: flex-start; justify-content: space-between; gap: 16px; margin-bottom: 20px; }
.tm-h2 {
  font-size: 16px; font-weight: 600; letter-spacing: -0.015em; margin: 0;
  display: flex; align-items: baseline; flex-wrap: wrap; gap: 8px;
}
.tm-count { font-size: 13px; font-weight: 500; color: var(--muted-foreground); }
.tm-pill {
  font-size: 12px; font-weight: 700; color: var(--primary); border-radius: 999px; padding: 3px 10px;
  background: color-mix(in oklch, var(--primary) 10%, transparent);
}
.tm-desc { font-size: 14px; color: var(--muted-foreground); margin-top: 4px; line-height: 1.6; max-width: 58ch; }
.tm-head-meta { font-size: 12px; color: var(--muted-foreground); white-space: nowrap; }

/* ---------- buttons ---------- */
.tm-btn {
  display: inline-flex; align-items: center; justify-content: center; gap: 6px; height: 36px;
  padding: 0 14px; border-radius: 8px; border: 1px solid transparent; background: transparent;
  font-size: 14px; font-weight: 500; white-space: nowrap; transition: background-color 0.15s;
}
.tm-btn-sm { height: 32px; padding: 0 12px; font-size: 13px; }
.tm-btn-primary { background: var(--primary); color: var(--primary-foreground); }
.tm-btn-primary:hover { background: color-mix(in oklch, var(--primary) 90%, black); }
.tm-btn-primary:disabled { opacity: 0.6; }
.tm-btn-outline { border-color: var(--border); background: var(--background); }
.tm-btn-outline:hover { background: var(--muted); }
.tm-btn-ghost { color: var(--muted-foreground); }
.tm-btn-ghost:hover { background: var(--muted); color: var(--foreground); }
.tm-btn-success { background: var(--success); color: var(--success-foreground); }
.tm-btn-danger { color: var(--destructive-strong); }
.tm-btn-danger:hover { background: color-mix(in oklch, var(--destructive) 10%, transparent); }
.tm-link {
  border: 0; background: none; padding: 0; color: var(--primary); font-weight: 600; font-size: inherit;
}
.tm-link:hover { text-decoration: underline; }

/* ---------- people rows ---------- */
.tm-list { list-style: none; margin: 0; padding: 0; }
.tm-list > li + li { border-top: 1px solid var(--border); }
.tm-row { display: flex; align-items: center; gap: 12px; padding: 12px 0; min-height: 60px; }
.tm-avatar {
  width: 36px; height: 36px; border-radius: 999px; flex: none; display: grid; place-items: center;
  font-size: 12px; font-weight: 600; background: var(--muted); color: var(--foreground);
}
.tm-avatar[data-tone='request'] {
  background: linear-gradient(135deg, var(--primary), var(--purple-600)); color: #fff; font-weight: 700;
}
.tm-avatar[data-tone='invite'] {
  background: transparent; color: var(--muted-foreground);
  border: 1.5px dashed color-mix(in oklch, var(--muted-foreground) 55%, transparent);
}
.tm-who { min-width: 0; flex: 1; }
.tm-name { font-size: 14px; font-weight: 600; display: flex; align-items: center; flex-wrap: wrap; gap: 4px 8px; }
.tm-you {
  font-size: 11px; font-weight: 600; color: var(--muted-foreground); background: var(--muted);
  border-radius: 999px; padding: 1px 8px;
}
/* The dot before each item sits in a gutter that the outer box clips, so a wrapped line never
   starts with a separator. */
.tm-meta { overflow: hidden; font-size: 12px; color: var(--muted-foreground); }
.tm-meta-in { display: flex; flex-wrap: wrap; margin-left: -17px; }
.tm-meta-in > span {
  position: relative; padding-left: 17px; min-width: 0; display: inline-flex; align-items: center;
  gap: 4px; overflow-wrap: break-word;
}
/* An address longer than its column is cut with an ellipsis, never broken mid-word. */
.tm-meta-in > .tm-email { display: block; max-width: 100%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.tm-meta-in > span::before { content: '·'; position: absolute; left: 6px; }
.tm-sub { font-size: 12px; color: var(--muted-foreground); }
.tm-row-end { display: flex; align-items: center; gap: 4px; flex: none; }
.tm-stats { display: flex; align-items: center; gap: 14px; font-size: 12px; color: var(--muted-foreground); white-space: nowrap; margin-right: 8px; }
.tm-stat { display: inline-flex; align-items: center; gap: 4px; }
.tm-stat svg { color: var(--warning); }
.tm-stats-inline { display: none; }
@media (max-width: 600px) {
  .tm-stats { display: none; }
  .tm-stats-inline { display: flex; gap: 0 10px; flex-wrap: wrap; font-size: 12px; color: var(--muted-foreground); margin-top: 2px; }
}

/* ---------- role control + menu ---------- */
.tm-role { position: relative; }
.tm-role-btn {
  display: inline-flex; align-items: center; justify-content: flex-end; gap: 6px; height: 36px;
  min-width: 96px; padding: 0 8px 0 12px; border-radius: 8px; border: 1px solid transparent;
  background: transparent; font-size: 13.5px; font-weight: 500;
}
.tm-role-btn svg { color: var(--muted-foreground); }
.tm-role-btn:hover, .tm-role-btn[aria-expanded='true'] { background: var(--muted); }
.tm-role-static {
  display: inline-flex; align-items: center; justify-content: flex-end; height: 36px; min-width: 96px;
  padding: 0 12px; font-size: 13.5px; font-weight: 500; color: var(--muted-foreground);
}
.tm-menu {
  position: absolute; right: 0; top: calc(100% + 6px); z-index: 20; width: min(288px, calc(100vw - 48px));
  background: var(--popover); border: 1px solid var(--border); border-radius: 14px; padding: 6px;
  box-shadow: var(--menu-shadow);
}
.tm-menu-item {
  display: flex; gap: 10px; align-items: flex-start; width: 100%; text-align: left; border: 0;
  background: transparent; padding: 9px 10px; border-radius: 10px;
}
.tm-menu-item:hover { background: var(--muted); }
.tm-menu-title { display: block; font-size: 13.5px; font-weight: 600; }
.tm-menu-help { display: block; font-size: 12px; color: var(--muted-foreground); line-height: 1.5; margin-top: 1px; }
.tm-menu-sep { height: 1px; background: var(--border); margin: 6px 4px; }
.tm-menu-danger { color: var(--destructive-strong); font-size: 13.5px; font-weight: 500; }
.tm-menu-note { font-size: 12.5px; color: var(--muted-foreground); line-height: 1.55; padding: 8px 10px; }
.tm-menu-blocked { padding: 9px 10px; }
.tm-menu-blocked .tm-menu-title { color: var(--muted-foreground); font-weight: 500; }
.tm-menu-blocked .tm-link { font-size: 12.5px; margin-top: 6px; }
.tm-radio {
  width: 16px; height: 16px; border-radius: 999px; flex: none; margin-top: 2px; display: grid;
  place-items: center; border: 2px solid var(--border);
}
.tm-radio[data-on='true'] { border-color: var(--primary); }
.tm-radio span { width: 7px; height: 7px; border-radius: 999px; background: var(--primary); }

/* ---------- waiting band, confirm, composer ---------- */
.tm-band {
  border-radius: 14px; padding: 12px 14px 4px; margin-bottom: 8px;
  background: color-mix(in oklch, var(--primary) 5%, transparent);
  border: 1px solid color-mix(in oklch, var(--primary) 16%, transparent);
}
.tm-band-title { font-size: 12.5px; font-weight: 600; color: var(--primary); }
.tm-band .tm-list > li + li { border-top-color: color-mix(in oklch, var(--primary) 14%, transparent); }
.tm-req-actions { display: flex; align-items: center; gap: 6px; flex: none; }

.tm-confirm {
  display: flex; flex-wrap: wrap; align-items: flex-start; justify-content: space-between; gap: 12px 16px;
  margin: 10px 0; padding: 14px 16px; border-radius: 14px; border: 1px solid var(--border);
  background: color-mix(in oklch, var(--muted) 60%, transparent);
}
.tm-confirm-text { flex: 1; min-width: 220px; }
.tm-confirm-title { font-size: 14px; font-weight: 600; }
.tm-confirm-body { font-size: 13px; color: var(--muted-foreground); margin-top: 3px; line-height: 1.55; }
.tm-confirm-caution {
  display: flex; gap: 6px; align-items: flex-start; font-size: 13px; line-height: 1.55;
  color: var(--warning-strong); margin-top: 6px;
}
.tm-confirm-caution svg { flex: none; margin-top: 3px; }
.tm-confirm-actions { display: flex; gap: 6px; }

.tm-compose {
  margin-bottom: 8px; padding: 14px 16px; border-radius: 14px; border: 1px solid var(--border);
  background: color-mix(in oklch, var(--muted) 60%, transparent);
}
.tm-compose-grid { display: flex; flex-wrap: wrap; gap: 10px; align-items: flex-end; }
.tm-field { display: flex; flex-direction: column; gap: 5px; }
.tm-field-grow { flex: 1; min-width: 200px; }
.tm-label { font-size: 12px; font-weight: 600; color: var(--muted-foreground); }
.tm-input, .tm-select {
  height: 36px; border-radius: 8px; border: 1px solid var(--border); background: var(--background);
  padding: 0 12px; font-size: 14px; width: 100%;
}
.tm-input[aria-invalid='true'] { border-color: var(--destructive); }
.tm-compose-actions { display: flex; gap: 6px; }
.tm-compose-list { margin-top: 10px; }
/* Inside the "just you" invitation the field stands open, with no panel around it. */
.tm-compose-bare { border: 0; background: none; padding: 0; margin: 18px auto 0; max-width: 460px; text-align: left; }
.tm-hint { font-size: 12.5px; color: var(--muted-foreground); line-height: 1.55; margin-top: 8px; }
.tm-error {
  display: flex; gap: 6px; align-items: flex-start; font-size: 12.5px; line-height: 1.55; margin-top: 8px;
  color: var(--destructive-strong);
}
.tm-error svg { flex: none; margin-top: 3px; }

.tm-filter { position: relative; margin-bottom: 4px; }
.tm-filter svg { position: absolute; left: 11px; top: 10px; color: var(--muted-foreground); }
.tm-filter .tm-input { padding-left: 34px; }
.tm-more { margin-top: 8px; }
.tm-miss { font-size: 13px; color: var(--muted-foreground); padding: 16px 0; }

/* ---------- foot, disclosure, states ---------- */
.tm-foot {
  display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 10px 16px;
  margin-top: 8px; padding-top: 16px; border-top: 1px solid var(--border);
  font-size: 13px; color: var(--muted-foreground); line-height: 1.6;
}
.tm-foot p { flex: 1; min-width: 220px; }
.tm-foot strong { color: var(--foreground); font-weight: 600; }
.tm-disclose { margin-top: 8px; padding-top: 12px; border-top: 1px solid var(--border); }
.tm-disclose-btn {
  display: inline-flex; align-items: center; gap: 6px; border: 0; background: none; padding: 4px 0;
  font-size: 13px; font-weight: 600; color: var(--muted-foreground);
}
.tm-resolved { display: flex; align-items: center; gap: 12px; padding: 8px 0; }
.tm-resolved-mark {
  width: 28px; height: 28px; border-radius: 999px; flex: none; display: grid; place-items: center;
  color: var(--muted-foreground); background: var(--muted);
}
.tm-resolved-mark[data-ok='true'] {
  color: var(--success-strong); background: color-mix(in oklch, var(--success) 12%, transparent);
}
.tm-resolved-name { font-size: 13.5px; font-weight: 500; }
.tm-resolved-name span { color: var(--muted-foreground); font-weight: 400; }

.tm-note {
  display: flex; gap: 10px; align-items: flex-start; border-radius: 14px; padding: 12px 14px;
  margin-bottom: 10px; font-size: 13px; line-height: 1.6;
  background: color-mix(in oklch, var(--primary) 5%, transparent); border: 1px solid var(--border);
}
.tm-note svg { color: var(--primary); flex: none; margin-top: 3px; }

.tm-state { padding: 24px 16px 8px; text-align: center; }
.tm-state-tile {
  width: 52px; height: 52px; border-radius: 14px; display: inline-grid; place-items: center;
  margin-bottom: 14px; color: var(--primary); background: color-mix(in oklch, var(--primary) 10%, transparent);
}
.tm-state-tile[data-tone='error'] {
  color: var(--destructive-strong); background: color-mix(in oklch, var(--destructive) 10%, transparent);
}
.tm-state h3 { font-size: 15px; font-weight: 600; margin: 0; }
.tm-state > p { font-size: 14px; color: var(--muted-foreground); line-height: 1.6; max-width: 26rem; margin: 6px auto 0; }
.tm-state-action { margin-top: 16px; display: flex; justify-content: center; }
.tm-skel-row { display: flex; align-items: center; gap: 12px; padding: 12px 0; }
.tm-skel { background: var(--muted); border-radius: 6px; animation: tm-pulse 1.8s ease-in-out infinite; }
@keyframes tm-pulse { 0%, 100% { opacity: 1; } 50% { opacity: 0.5; } }

/* ---------- existing cards, drawn as shipped ---------- */
.tm-mode {
  display: flex; gap: 12px; align-items: flex-start; width: 100%; text-align: left; padding: 14px;
  border-radius: 14px; border: 1px solid var(--border); background: transparent;
}
.tm-mode:hover { background: color-mix(in oklch, var(--muted) 40%, transparent); }
.tm-mode[aria-checked='true'] {
  border-color: color-mix(in oklch, var(--primary) 55%, transparent);
  background: color-mix(in oklch, var(--primary) 5%, transparent);
  box-shadow: 0 0 0 2px color-mix(in oklch, var(--primary) 10%, transparent);
}
.tm-mode-list { display: flex; flex-direction: column; gap: 10px; }
.tm-mode-title { display: flex; align-items: center; gap: 8px; font-size: 14px; font-weight: 600; }
.tm-default {
  font-size: 10px; font-weight: 600; letter-spacing: 0.03em; text-transform: uppercase;
  color: var(--muted-foreground); background: var(--muted); border-radius: 999px; padding: 2px 6px;
}
.tm-mode-desc { display: block; font-size: 12px; color: var(--muted-foreground); line-height: 1.6; margin-top: 2px; }
.tm-domain { display: flex; align-items: center; gap: 12px; padding: 12px 0; }
.tm-domain-tile {
  width: 36px; height: 36px; border-radius: 10px; flex: none; display: grid; place-items: center;
  color: var(--primary); background: color-mix(in oklch, var(--primary) 10%, transparent);
}
.tm-domain-name { font-size: 14px; font-weight: 600; display: flex; align-items: center; flex-wrap: wrap; gap: 4px 10px; }
.tm-badge {
  font-size: 11px; font-weight: 600; border-radius: 999px; padding: 2px 8px; color: var(--muted-foreground);
  background: var(--muted);
}
.tm-domain-foot {
  margin-top: 16px; padding-top: 16px; border-top: 1px solid var(--border);
  font-size: 13px; color: var(--muted-foreground); line-height: 1.6;
}

/* ---------- toast (sonner in the app) ---------- */
.tm-toast {
  position: fixed; left: 50%; bottom: 24px; transform: translateX(-50%); z-index: 50;
  display: flex; align-items: center; gap: 14px; max-width: calc(100vw - 32px);
  background: var(--foreground); color: var(--background); border-radius: 10px; padding: 10px 14px;
  font-size: 13.5px; box-shadow: 0 8px 24px rgb(15 23 41 / 0.25);
}
.tm-toast button { border: 0; background: none; padding: 0; color: inherit; font-weight: 600; text-decoration: underline; }

@media (max-width: 520px) {
  .tm-card { padding: 20px 16px; }
  .tm-card-head { flex-wrap: wrap; }
  .tm-row-act { flex-wrap: wrap; }
  .tm-row-act .tm-req-actions { width: 100%; padding-left: 48px; }
  .tm-row-act .tm-req-actions .tm-btn { flex: 1; }
  .tm-role-btn, .tm-role-static { min-width: 0; }
  .tm-req-actions .tm-btn { padding: 0 10px; }
  .tm-compose-actions { width: 100%; }
  .tm-compose-actions .tm-btn { flex: 1; }
  .tm-compose-bare { margin-top: 16px; }
  .tm-btn, .tm-role-btn, .tm-input, .tm-select { min-height: 44px; }
}
`;

/* ------------------------------------------------------------------ icons (lucide paths) */
function Svg({ size = 16, sw = 2, fill = 'none', children }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill={fill}
      stroke="currentColor"
      strokeWidth={sw}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {children}
    </svg>
  );
}
const IconCheck = (p) => (
  <Svg {...p}>
    <path d="M20 6 9 17l-5-5" />
  </Svg>
);
const IconX = (p) => (
  <Svg {...p}>
    <path d="M18 6 6 18" />
    <path d="m6 6 12 12" />
  </Svg>
);
const IconChevronDown = (p) => (
  <Svg {...p}>
    <path d="m6 9 6 6 6-6" />
  </Svg>
);
const IconChevronRight = (p) => (
  <Svg {...p}>
    <path d="m9 18 6-6-6-6" />
  </Svg>
);
const IconClock = (p) => (
  <Svg {...p}>
    <circle cx="12" cy="12" r="10" />
    <polyline points="12 6 12 12 16 14" />
  </Svg>
);
const IconLock = (p) => (
  <Svg {...p}>
    <rect width="18" height="11" x="3" y="11" rx="2" ry="2" />
    <path d="M7 11V7a5 5 0 0 1 10 0v4" />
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
const IconUserPlus = (p) => (
  <Svg {...p}>
    <path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" />
    <circle cx="9" cy="7" r="4" />
    <line x1="19" x2="19" y1="8" y2="14" />
    <line x1="22" x2="16" y1="11" y2="11" />
  </Svg>
);
const IconUser = (p) => (
  <Svg {...p}>
    <path d="M19 21v-2a4 4 0 0 0-4-4H9a4 4 0 0 0-4 4v2" />
    <circle cx="12" cy="7" r="4" />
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
const IconWallet = (p) => (
  <Svg {...p}>
    <path d="M19 7V4a1 1 0 0 0-1-1H5a2 2 0 0 0 0 4h15a1 1 0 0 1 1 1v4h-3a2 2 0 0 0 0 4h3a1 1 0 0 0 1-1v-2a1 1 0 0 0-1-1" />
    <path d="M3 5v14a2 2 0 0 0 2 2h15a1 1 0 0 0 1-1v-4" />
  </Svg>
);
const IconBell = (p) => (
  <Svg {...p}>
    <path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9" />
    <path d="M10.3 21a1.94 1.94 0 0 0 3.4 0" />
  </Svg>
);
const IconShieldCheck = (p) => (
  <Svg {...p}>
    <path d="M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z" />
    <path d="m9 12 2 2 4-4" />
  </Svg>
);
const IconStar = (p) => (
  <Svg {...p} fill="currentColor">
    <polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2" />
  </Svg>
);
const IconSearch = (p) => (
  <Svg {...p}>
    <circle cx="11" cy="11" r="8" />
    <path d="m21 21-4.3-4.3" />
  </Svg>
);
const IconMail = (p) => (
  <Svg {...p}>
    <rect width="20" height="16" x="2" y="4" rx="2" />
    <path d="m22 7-8.97 5.7a1.94 1.94 0 0 1-2.06 0L2 7" />
  </Svg>
);
const IconLink = (p) => (
  <Svg {...p}>
    <path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71" />
    <path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71" />
  </Svg>
);
const IconAlert = (p) => (
  <Svg {...p}>
    <path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3Z" />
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
const IconGlobe = (p) => (
  <Svg {...p}>
    <circle cx="12" cy="12" r="10" />
    <path d="M12 2a14.5 14.5 0 0 0 0 20 14.5 14.5 0 0 0 0-20" />
    <path d="M2 12h20" />
  </Svg>
);
const IconDollar = (p) => (
  <Svg {...p}>
    <line x1="12" x2="12" y1="2" y2="22" />
    <path d="M17 5H9.5a3.5 3.5 0 0 0 0 7h5a3.5 3.5 0 0 1 0 7H6" />
  </Svg>
);
const IconCalendar = (p) => (
  <Svg {...p}>
    <path d="M8 2v4" />
    <path d="M16 2v4" />
    <rect width="18" height="18" x="3" y="4" rx="2" />
    <path d="M3 10h18" />
  </Svg>
);
const IconCard = (p) => (
  <Svg {...p}>
    <rect width="20" height="14" x="2" y="5" rx="2" />
    <line x1="2" x2="22" y1="10" y2="10" />
  </Svg>
);
const IconInfo = (p) => (
  <Svg {...p}>
    <circle cx="12" cy="12" r="10" />
    <path d="M12 16v-4" />
    <path d="M12 8h.01" />
  </Svg>
);

/* ------------------------------------------------------------------ data */
const PARTIES = {
  // `domain` is the primary; `domains` is every active party_domains row (see the Domains card).
  company: {
    name: 'Northwind',
    domain: 'northwind.com',
    domains: ['northwind.com', 'northwind.io'],
    kind: 'Company workspace',
  },
  agency: {
    name: 'Lattice Consulting',
    domain: 'latticeconsulting.com',
    domains: ['latticeconsulting.com', 'lattice.co'],
    kind: 'Agency',
  },
};

const ROLE_LABEL = { owner: 'Owner', admin: 'Admin', member: 'Member', expert: 'Expert' };
const BASE_ROLE = { company: 'member', agency: 'expert' };
const ROLE_ORDER = { owner: 0, admin: 1, member: 2, expert: 2 };
const ROLE_HELP = {
  company: {
    admin: 'Manages the team, billing and how people join.',
    member: 'Books consultations and works on projects.',
  },
  agency: {
    admin: 'Manages the team and can open all of its engagements.',
    expert: 'Delivers their own work and sees their own engagements.',
  },
};

// `how` is the membership's origin: join_method plus, where a person acted, who and when.
const COMPANY_PEOPLE = [
  { id: 'c1', name: 'Jordan Ellis', role: 'owner', how: { kind: 'founded', when: 'Jul 3' } },
  { id: 'c2', name: 'Riley Chen', role: 'admin', how: { kind: 'domain', when: 'Jul 9' } },
  {
    id: 'c3',
    name: 'Priya Anand',
    role: 'admin',
    how: { kind: 'approved', by: 'Jordan Ellis', when: 'Sep 2' },
  },
  // The removal case with a consequence: two consultations still ahead.
  {
    id: 'c4',
    name: 'Dana Lund',
    role: 'member',
    how: { kind: 'domain', when: 'Aug 12' },
    upcoming: 2,
  },
  { id: 'c5', name: 'Chris Vale', role: 'member', how: { kind: 'domain', when: 'Oct 21' } },
];
const COMPANY_MORE = [
  ['Marco Reyes', 'member', 'Aug 14'],
  ['Robin Achterberg', 'admin', 'Aug 19'],
  ['Sam Whitlock', 'member', 'Aug 27'],
  ['Alex Moreno', 'member', 'Sep 5'],
  ['Noor Haddad', 'member', 'Sep 18'],
  ['Jesse Park', 'member', 'Oct 2'],
  ['Kai Tanaka', 'member', 'Oct 9'],
  ['Morgan Blake', 'member', 'Nov 6'],
  ['Taylor Quinn', 'member', 'Nov 24'],
].map(([name, role, when], i) => ({ id: `cm${i}`, name, role, how: { kind: 'domain', when } }));

const AGENCY_PEOPLE = [
  {
    id: 'a1',
    name: 'Sam Okafor',
    role: 'owner',
    how: { kind: 'founded', when: 'Jun 18' },
    rating: 4.9,
    reviews: 31,
    active: 3,
  },
  {
    id: 'a2',
    name: 'Alex Moreno',
    role: 'admin',
    how: { kind: 'domain', when: 'Jul 2' },
    rating: 4.8,
    reviews: 17,
    active: 2,
  },
  // The blocked removal: still delivering.
  {
    id: 'a3',
    name: 'Kai Tanaka',
    role: 'expert',
    how: { kind: 'domain', when: 'Aug 20' },
    rating: 5,
    reviews: 6,
    active: 2,
  },
  {
    id: 'a4',
    name: 'Noor Haddad',
    role: 'expert',
    how: { kind: 'domain', when: 'Sep 15' },
    rating: 4.7,
    reviews: 9,
    active: 0,
  },
  {
    id: 'a5',
    name: 'Jesse Park',
    role: 'expert',
    how: { kind: 'domain', when: 'Nov 3' },
    rating: null,
    reviews: 0,
    active: 0,
    // Joined the agency by domain; Balo has not approved the expert application yet.
    applying: true,
  },
];
const AGENCY_MORE = [
  ['Morgan Blake', 4.6, 12, 1, 'Jul 22'],
  ['Taylor Quinn', 4.9, 8, 0, 'Aug 4'],
  ['Robin Achterberg', 4.8, 21, 2, 'Aug 11'],
  ['Sam Whitlock', 4.5, 4, 0, 'Sep 1'],
  ['Marco Reyes', 5, 3, 1, 'Sep 23'],
  ['Priya Anand', 4.7, 14, 0, 'Oct 6'],
  ['Chris Vale', null, 0, 0, 'Oct 30'],
  ['Dana Lund', 4.9, 5, 1, 'Nov 12'],
  ['Avery Stone', null, 0, 0, 'Nov 28', true],
].map(([name, rating, reviews, active, when, applying = false], i) => ({
  id: `am${i}`,
  name,
  role: 'expert',
  how: { kind: 'domain', when },
  rating,
  reviews,
  active,
  applying,
}));

const VIEWER_ID = {
  company: { owner: 'c1', admin: 'c2', member: 'c4' },
  agency: { owner: 'a1', admin: 'a2', member: 'a4' },
};

const SEED_REQUESTS = [
  { id: 'r1', name: 'Avery Stone', when: 'Dec 4' },
  { id: 'r2', name: 'Quinn Abara', when: 'Dec 7' },
];
const SEED_RESOLVED = [
  { id: 'h1', name: 'Priya Anand', outcome: 'approved', by: 'Jordan Ellis', when: 'Sep 2' },
  { id: 'h2', name: 'Robin Shaw', outcome: 'declined', by: 'Riley Chen', when: 'Sep 30' },
];

const FILTER_FROM = 8; // a filter and "Show all" appear past this many members

/* ------------------------------------------------------------------ helpers */
const firstName = (name) => name.split(' ')[0];
const initials = (name) =>
  name
    .split(' ')
    .map((w) => w[0])
    .join('')
    .slice(0, 2)
    .toUpperCase();
const emailOf = (name, domain) => `${name.toLowerCase().replace(/\s+/g, '.')}@${domain}`;
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
const withArticle = (role) => `${role === 'member' ? 'a' : 'an'} ${ROLE_LABEL[role].toLowerCase()}`;

function buildPeople(party, size) {
  const base = party === 'company' ? COMPANY_PEOPLE : AGENCY_PEOPLE;
  const more = party === 'company' ? COMPANY_MORE : AGENCY_MORE;
  const list = size === 'solo' ? base.slice(0, 1) : size === 'long' ? [...base, ...more] : base;
  return list.map((p) => ({ ...p, email: emailOf(p.name, PARTIES[party].domain) }));
}

/**
 * PROTOTYPE ONLY. Role names stand in for capability checks so the rules read plainly.
 * Implementation resolves these through hasCapability() (ADR-1029), never `role ===`.
 */
function rowPolicy(viewer, person) {
  const manages = viewer.role === 'owner' || viewer.role === 'admin';
  if (!manages) return { mode: 'read' };
  if (person.role === 'owner') {
    return {
      mode: 'locked',
      reason:
        'Every team keeps one owner. To hand ownership to someone else, contact Balo support.',
    };
  }
  if (person.id === viewer.id) {
    return { mode: 'locked', reason: 'Your own access is changed by the owner.' };
  }
  if (person.role === 'admin' && viewer.role !== 'owner') {
    return { mode: 'locked', reason: 'Only the owner can change or remove an admin.' };
  }
  return { mode: 'edit' };
}

/** "Approved by Jordan Ellis @ Northwind" on a person's first mention, bare afterwards. */
function attribute(name, partyName, seen) {
  if (seen.has(name)) return name;
  seen.add(name);
  return `${name} @ ${partyName}`;
}

function joinedLine(person, partyName, seen) {
  const { how } = person;
  if (how.kind === 'founded') return `Set up the team, ${how.when}`;
  if (how.kind === 'approved')
    return `Approved by ${attribute(how.by, partyName, seen)}, ${how.when}`;
  if (how.kind === 'invited')
    return `Invited by ${attribute(how.by, partyName, seen)}, ${how.when}`;
  return `Joined ${how.when}`;
}

/* ------------------------------------------------------------------ small pieces */
function ProtoNote({ show, tag, children }) {
  if (!show) return null;
  return (
    <p className="proto-note">
      <span>{tag}</span>
      {children}
    </p>
  );
}

function Meta({ children }) {
  return (
    <div className="tm-meta">
      <div className="tm-meta-in">{children}</div>
    </div>
  );
}

function Avatar({ name, tone }) {
  return (
    <span className="tm-avatar" data-tone={tone} aria-hidden="true">
      {tone === 'invite' ? <IconMail size={15} /> : initials(name)}
    </span>
  );
}

function Skeleton() {
  return (
    <div role="status" aria-label="Loading">
      {[0, 1, 2].map((i) => (
        <div key={i} className="tm-skel-row">
          <div className="tm-skel" style={{ width: 36, height: 36, borderRadius: 999 }} />
          <div style={{ flex: 1 }}>
            <div className="tm-skel" style={{ height: 12, width: '38%' }} />
            <div
              className="tm-skel"
              style={{ height: 10, width: '58%', marginTop: 8, opacity: 0.6 }}
            />
          </div>
          <div className="tm-skel" style={{ width: 64, height: 24, borderRadius: 999 }} />
        </div>
      ))}
    </div>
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
    <div className="tm-toast" role="status">
      <span>{toast.message}</span>
      {toast.undo ? (
        <button
          type="button"
          onClick={() => {
            toast.undo();
            onDismiss();
          }}
        >
          Undo
        </button>
      ) : null}
    </div>
  );
}

/* ------------------------------------------------------------------ role control */
function RoleControl({
  party,
  partyName,
  person,
  policy,
  open,
  onToggle,
  onClose,
  onRole,
  onAskRemove,
}) {
  const ref = useRef(null);
  useEffect(() => {
    if (!open) return undefined;
    const onDown = (e) => {
      if (ref.current && !ref.current.contains(e.target)) onClose();
    };
    const onKey = (e) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open, onClose]);

  if (policy.mode === 'read') {
    return <span className="tm-role-static">{ROLE_LABEL[person.role]}</span>;
  }

  const first = firstName(person.name);
  const delivering = party === 'agency' ? person.active : 0;

  return (
    <div className="tm-role" ref={ref}>
      <button
        type="button"
        className="tm-role-btn"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={`${ROLE_LABEL[person.role]}. Access for ${person.name}`}
        onClick={onToggle}
      >
        {policy.mode === 'locked' ? <IconLock size={13} /> : null}
        {ROLE_LABEL[person.role]}
        <IconChevronDown size={14} />
      </button>

      {open ? (
        <div className="tm-menu" role="menu" aria-label={`Access for ${person.name}`}>
          {policy.mode === 'locked' ? (
            <p className="tm-menu-note">{policy.reason}</p>
          ) : (
            <>
              {['admin', BASE_ROLE[party]].map((role) => (
                <button
                  key={role}
                  type="button"
                  role="menuitemradio"
                  aria-checked={person.role === role}
                  className="tm-menu-item"
                  onClick={() => onRole(role)}
                >
                  <span className="tm-radio" data-on={person.role === role}>
                    {person.role === role ? <span /> : null}
                  </span>
                  <span>
                    <span className="tm-menu-title">{ROLE_LABEL[role]}</span>
                    <span className="tm-menu-help">{ROLE_HELP[party][role]}</span>
                  </span>
                </button>
              ))}
              <div className="tm-menu-sep" />
              {delivering > 0 ? (
                // Floor rule as a disabled state with copy, never a failed save.
                <div className="tm-menu-blocked">
                  <span className="tm-menu-title">Remove from {partyName}</span>
                  <span className="tm-menu-help">
                    {first} is delivering{' '}
                    {plural(delivering, 'active engagement', 'active engagements')}. Hand{' '}
                    {delivering === 1 ? 'it' : 'them'} over before removing {first}.
                  </span>
                  <button type="button" className="tm-link" onClick={onClose}>
                    View {first}&rsquo;s engagements
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  role="menuitem"
                  className="tm-menu-item tm-menu-danger"
                  onClick={onAskRemove}
                >
                  Remove from {partyName}
                </button>
              )}
            </>
          )}
        </div>
      ) : null}
    </div>
  );
}

/* ------------------------------------------------------------------ rows */
function AgencyStats({ person, className }) {
  return (
    <span className={className}>
      {person.applying ? (
        // Not yet approved by Balo: no rating to show, and nothing absence-framed.
        <span className="tm-stat">Application in progress</span>
      ) : person.reviews > 0 ? (
        <span
          className="tm-stat"
          title={`${person.rating.toFixed(1)} from ${plural(person.reviews, 'review', 'reviews')}`}
        >
          <IconStar size={12} />
          {person.rating.toFixed(1)} ({person.reviews})
        </span>
      ) : (
        <span className="tm-stat">New to Balo</span>
      )}
      {person.active > 0 ? <span className="tm-stat">{person.active} active</span> : null}
    </span>
  );
}

function RemoveConfirm({ party, partyName, person, onKeep, onRemove }) {
  const first = firstName(person.name);
  const body =
    party === 'company'
      ? `${first} loses access to ${partyName}'s cases, projects and credits. Their Balo account stays open.`
      : `${first} comes off Balo search and loses access to ${partyName}'s engagements.`;
  const upcoming = party === 'company' ? person.upcoming || 0 : 0;
  return (
    <div className="tm-confirm" role="group" aria-label={`Remove ${person.name}`}>
      <div className="tm-confirm-text">
        <p className="tm-confirm-title">
          Remove {person.name} from {partyName}?
        </p>
        <p className="tm-confirm-body">{body}</p>
        {upcoming > 0 ? (
          <p className="tm-confirm-caution">
            <IconAlert size={14} />
            <span>
              {first} has {plural(upcoming, 'upcoming consultation', 'upcoming consultations')}.{' '}
              {upcoming === 1 ? 'It stays' : 'They stay'} booked, so someone else at {partyName}{' '}
              will need to join.
            </span>
          </p>
        ) : null}
      </div>
      <div className="tm-confirm-actions">
        {/* "Keep" holds the emphasis; the destructive confirm is a ghost with red text. */}
        <button type="button" className="tm-btn tm-btn-outline" onClick={onKeep}>
          Keep {first}
        </button>
        <button type="button" className="tm-btn tm-btn-danger" onClick={onRemove}>
          Remove
        </button>
      </div>
    </div>
  );
}

function MemberRow({
  party,
  partyName,
  person,
  viewer,
  joined,
  menuOpen,
  onToggleMenu,
  onCloseMenu,
  onRole,
  onAskRemove,
}) {
  const policy = rowPolicy(viewer, person);
  return (
    <div className="tm-row">
      <Avatar name={person.name} />
      <div className="tm-who">
        <div className="tm-name">
          {person.name}
          {person.id === viewer.id ? <span className="tm-you">You</span> : null}
        </div>
        <Meta>
          <span className="tm-email">{person.email}</span>
          <span>{joined}</span>
        </Meta>
        {party === 'agency' ? <AgencyStats person={person} className="tm-stats-inline" /> : null}
      </div>
      <div className="tm-row-end">
        {party === 'agency' ? <AgencyStats person={person} className="tm-stats" /> : null}
        <RoleControl
          party={party}
          partyName={partyName}
          person={person}
          policy={policy}
          open={menuOpen}
          onToggle={onToggleMenu}
          onClose={onCloseMenu}
          onRole={onRole}
          onAskRemove={onAskRemove}
        />
      </div>
    </div>
  );
}

/** Same row the shipped join-request queue uses (`request-row.tsx`). */
function RequestRow({ request, domain, onApprove, onDecline }) {
  return (
    <div className="tm-row tm-row-act">
      <Avatar name={request.name} tone="request" />
      <div className="tm-who">
        <div className="tm-name">{request.name}</div>
        <Meta>
          <span className="tm-email">{emailOf(request.name, domain)}</span>
          <span>
            <IconClock size={12} /> Requested {request.when}
          </span>
        </Meta>
      </div>
      <div className="tm-req-actions">
        <button type="button" className="tm-btn tm-btn-sm tm-btn-ghost" onClick={onDecline}>
          <IconX size={14} /> Decline
        </button>
        <button type="button" className="tm-btn tm-btn-sm tm-btn-success" onClick={onApprove}>
          <IconCheck size={14} /> Approve
        </button>
      </div>
    </div>
  );
}

function InviteRow({ invite, partyName, seen, onResend, onCancel }) {
  return (
    <div className="tm-row tm-row-act">
      <Avatar name={invite.email} tone="invite" />
      <div className="tm-who">
        <div className="tm-name">{invite.email}</div>
        <Meta>
          <span>
            Invited by {attribute(invite.by, partyName, seen)}, {invite.when}
          </span>
          <span>Waiting for them to sign up</span>
        </Meta>
      </div>
      <div className="tm-req-actions">
        <button type="button" className="tm-btn tm-btn-sm tm-btn-ghost" onClick={onResend}>
          Resend
        </button>
        <button type="button" className="tm-btn tm-btn-sm tm-btn-ghost" onClick={onCancel}>
          Cancel invite
        </button>
      </div>
    </div>
  );
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/**
 * One field, one button. Accepts one address or several (commas or spaces), and only on the
 * team's own domains. Nothing sends unless every address passes, so the result is never partial.
 * `bare` is the open form inside the "just you" invitation; otherwise it is the panel the header's
 * Invite button opens.
 *
 * PROTOTYPE ONLY: this is a `div`, with Send and Enter wired by hand, because the preview runs in
 * a sandboxed frame that drops native form submits. In the app it is an ordinary `<form>` posting
 * to a Server Action; keep the label, `aria-invalid` and `aria-describedby` wiring as shown.
 */
function InviteComposer({ party, mode, people, invites, bare, sendFails, onSend, onCancel }) {
  const { name: partyName, domains } = PARTIES[party];
  const [value, setValue] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const noteId = useId();
  const alive = useRef(true);
  useEffect(
    () => () => {
      alive.current = false;
    },
    []
  );
  const allowed = domains.map((d) => `@${d}`).join(' or ');

  const submit = () => {
    if (busy) return;
    const emails = [
      ...new Set(
        value
          .toLowerCase()
          .split(/[\s,;]+/)
          .filter(Boolean)
      ),
    ];
    if (emails.length === 0) {
      setError('Enter an email address.');
      return;
    }
    const malformed = emails.find((x) => !EMAIL_RE.test(x));
    if (malformed) {
      setError(`${malformed} is not a full email address.`);
      return;
    }
    const outside = emails.filter((x) => !domains.includes(x.split('@')[1]));
    if (outside.length > 0) {
      setError(
        `Invites go to ${allowed} addresses. ${outside.join(', ')} ${outside.length === 1 ? 'is' : 'are'} on another domain. If your team uses another domain, contact Balo support to add it.`
      );
      return;
    }
    const member = people.find((p) => emails.includes(p.email));
    if (member) {
      setError(`${member.name} is already on the team.`);
      return;
    }
    const waiting = invites.find((i) => emails.includes(i.email));
    if (waiting) {
      setError(`${waiting.email} already has an invite waiting. Use Resend on its row.`);
      return;
    }
    setError('');
    setBusy(true);
    setTimeout(() => {
      if (!alive.current) return;
      setBusy(false);
      if (sendFails) {
        // A failed send keeps the addresses in the field, so trying again is one click.
        setError(
          `We couldn\u2019t send ${emails.length === 1 ? 'that invite' : 'those invites'}. Nothing went out, so try again.`
        );
        return;
      }
      setValue('');
      onSend(emails);
    }, 500);
  };

  let hint;
  if (party === 'agency') {
    hint = `They get an email with a link to sign up and apply as an expert with ${partyName}.`;
  } else if (mode === 'request') {
    hint = `They get an email with a link to join ${partyName}, and skip the approval wait.`;
  } else {
    hint = `They get an email with a link to join ${partyName}.`;
  }

  return (
    <div
      className={bare ? 'tm-compose tm-compose-bare' : 'tm-compose'}
      role="group"
      aria-label="Invite by email"
    >
      <div className="tm-compose-grid">
        <label className="tm-field tm-field-grow">
          <span className="tm-label">Work email</span>
          <input
            className="tm-input"
            type="text"
            inputMode="email"
            autoCapitalize="none"
            spellCheck={false}
            value={value}
            autoFocus={!bare}
            placeholder={`name@${domains[0]}`}
            aria-invalid={Boolean(error)}
            aria-describedby={noteId}
            onChange={(e) => {
              setValue(e.target.value);
              if (error) setError('');
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                submit();
              }
            }}
          />
        </label>
        <div className="tm-compose-actions">
          {onCancel ? (
            <button type="button" className="tm-btn tm-btn-ghost" onClick={onCancel}>
              Cancel
            </button>
          ) : null}
          <button type="button" className="tm-btn tm-btn-primary" disabled={busy} onClick={submit}>
            {busy ? 'Sending\u2026' : 'Send invite'}
          </button>
        </div>
      </div>
      {error ? (
        <p className="tm-error" id={noteId} role="alert">
          <IconAlert size={14} />
          <span>{error}</span>
        </p>
      ) : (
        <p className="tm-hint" id={noteId}>
          {hint} Separate several addresses with commas.
        </p>
      )}
    </div>
  );
}

function ResolvedDisclosure({ resolved, domain }) {
  const [open, setOpen] = useState(false);
  if (resolved.length === 0) return null;
  return (
    <div className="tm-disclose">
      <button
        type="button"
        className="tm-disclose-btn"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
      >
        {open ? <IconChevronDown size={15} /> : <IconChevronRight size={15} />}
        Resolved requests ({resolved.length})
      </button>
      {open
        ? resolved.map((item) => (
            <div key={item.id} className="tm-resolved">
              <span className="tm-resolved-mark" data-ok={item.outcome === 'approved'}>
                {item.outcome === 'approved' ? <IconCheck size={14} /> : <IconX size={14} />}
              </span>
              <div>
                <div className="tm-resolved-name">
                  {item.name} <span>· {emailOf(item.name, domain)}</span>
                </div>
                <div className="tm-sub">
                  {item.outcome === 'approved' ? 'Approved' : 'Declined'} by {item.by} · {item.when}
                </div>
              </div>
            </div>
          ))
        : null}
    </div>
  );
}

function CopySignupLink({ variant = 'ghost' }) {
  const [state, setState] = useState('idle'); // idle | copied | refused
  const settle = (next) => {
    setState(next);
    setTimeout(() => setState('idle'), 2200);
  };
  const label = {
    idle: 'Copy sign-up link',
    copied: 'Link copied',
    refused: 'Copy didn\u2019t work',
  }[state];
  return (
    <button
      type="button"
      className={`tm-btn tm-btn-sm tm-btn-${variant}`}
      onClick={() => {
        // The browser may refuse a clipboard write; say so instead of claiming it worked.
        try {
          navigator.clipboard.writeText('https://balo.expert/signup').then(
            () => settle('copied'),
            () => settle('refused')
          );
        } catch {
          settle('refused');
        }
      }}
    >
      {state === 'copied' ? <IconCheck size={14} /> : <IconLink size={14} />}
      {label}
    </button>
  );
}

/* ------------------------------------------------------------------ the Members section */
function MembersSection({
  party,
  viewerKey,
  size,
  view,
  invitesOn,
  requestsOn,
  mode,
  sendFails,
  onRetry,
  notify,
}) {
  const { name: partyName, domain } = PARTIES[party];
  const [people, setPeople] = useState(() => buildPeople(party, size));
  const [pending, setPending] = useState(() =>
    party === 'company' && requestsOn && size !== 'solo' ? SEED_REQUESTS : []
  );
  const [resolved, setResolved] = useState(() =>
    party === 'company' && size !== 'solo' ? SEED_RESOLVED : []
  );
  const [invites, setInvites] = useState(() =>
    invitesOn && size !== 'solo'
      ? [
          {
            id: 'i1',
            email: party === 'company' ? `casey.nguyen@${domain}` : `devon.clarke@${domain}`,
            by: party === 'company' ? 'Riley Chen' : 'Sam Okafor',
            when: 'Dec 2',
          },
        ]
      : []
  );
  const [menuId, setMenuId] = useState(null);
  const [confirmId, setConfirmId] = useState(null);
  const [composing, setComposing] = useState(false);
  const [query, setQuery] = useState('');
  const [showAll, setShowAll] = useState(false);

  const viewer = people.find((p) => p.id === VIEWER_ID[party][viewerKey]) ?? people[0];
  const manages = viewer.role === 'owner' || viewer.role === 'admin';
  const closeMenu = () => setMenuId(null);
  // Alone on the team, the invite field stands open; the header button is for everyone else.
  const solo = people.length === 1;

  const sorted = [...people].sort((a, b) => ROLE_ORDER[a.role] - ROLE_ORDER[b.role]);
  const needle = query.trim().toLowerCase();
  const matches = needle
    ? sorted.filter((p) => `${p.name} ${p.email}`.toLowerCase().includes(needle))
    : sorted;
  const long = people.length > FILTER_FROM;
  const visible = long && !showAll && !needle ? matches.slice(0, FILTER_FROM) : matches;

  const changeRole = (person, role) => {
    closeMenu();
    if (person.role === role) return;
    const previous = person.role;
    const apply = (next) =>
      setPeople((list) => list.map((p) => (p.id === person.id ? { ...p, role: next } : p)));
    apply(role);
    notify({ message: `${person.name} is now ${withArticle(role)}`, undo: () => apply(previous) });
  };

  const remove = (person) => {
    setPeople((list) => list.filter((p) => p.id !== person.id));
    setConfirmId(null);
    notify({ message: `${person.name} was removed from ${partyName}` });
  };

  const resolve = (request, outcome) => {
    setPending((list) => list.filter((r) => r.id !== request.id));
    setResolved((list) => [
      { id: request.id, name: request.name, outcome, by: viewer.name, when: 'just now' },
      ...list,
    ]);
    if (outcome === 'approved') {
      setPeople((list) => [
        ...list,
        {
          id: request.id,
          name: request.name,
          email: emailOf(request.name, domain),
          role: 'member',
          how: { kind: 'approved', by: viewer.name, when: 'just now' },
        },
      ]);
      notify({ message: `${request.name} joined ${partyName}` });
    } else {
      notify({ message: 'Request declined' });
    }
  };

  const sendInvite = (emails) => {
    setInvites((list) => [
      ...list,
      ...emails.map((email) => ({ id: `i-${email}`, email, by: viewer.name, when: 'just now' })),
    ]);
    setComposing(false);
    notify({
      message:
        emails.length === 1 ? `Invite sent to ${emails[0]}` : `${emails.length} invites sent`,
    });
  };

  const description =
    party === 'company'
      ? `Everyone who can book consultations and work on projects for ${partyName}.`
      : `Experts who deliver work as ${partyName}.`;

  let joinLine;
  if (party === 'agency') {
    joinLine = (
      <>
        Experts who sign up with a verified <strong>@{domain}</strong> email join your team right
        away.
      </>
    );
  } else if (mode === 'auto') {
    joinLine = (
      <>
        People who sign up with a verified <strong>@{domain}</strong> email join right away.
      </>
    );
  } else if (mode === 'request') {
    joinLine = (
      <>
        People who sign up with a verified <strong>@{domain}</strong> email ask to join, and wait
        here for approval.
      </>
    );
  } else {
    joinLine = invitesOn
      ? 'Joining by domain is off. People join by invitation only.'
      : 'Joining by domain is off, so the team stays as it is until you switch it back on.';
  }

  const admins = sorted.filter((p) => p.role !== BASE_ROLE[party]).map((p) => p.name);
  const askLine = `Need a change? Ask ${admins.slice(0, 2).join(' or ')}.`;

  const head = (
    <header className="tm-card-head">
      <div>
        <h2 className="tm-h2" id="tm-members-title">
          Members
          {view === 'ready' ? <span className="tm-count">{people.length}</span> : null}
          {view === 'ready' && manages && pending.length > 0 ? (
            <span className="tm-pill">{pending.length} waiting</span>
          ) : null}
        </h2>
        <p className="tm-desc">{description}</p>
      </div>
      {view === 'ready' && manages && invitesOn && !composing && !solo ? (
        // The one emphasized action on the surface. Solid primary: settings, not marketing.
        <button type="button" className="tm-btn tm-btn-primary" onClick={() => setComposing(true)}>
          <IconUserPlus size={15} /> Invite
        </button>
      ) : null}
    </header>
  );

  if (view === 'loading') {
    return (
      <section className="tm-card" aria-labelledby="tm-members-title">
        {head}
        <Skeleton />
      </section>
    );
  }
  if (view === 'error') {
    return (
      <section className="tm-card" aria-labelledby="tm-members-title">
        {head}
        <div className="tm-state" role="alert">
          <span className="tm-state-tile" data-tone="error">
            <IconAlert size={24} />
          </span>
          <h3>We couldn&rsquo;t load your team</h3>
          <p>This is usually temporary. Your settings are safe.</p>
          <div className="tm-state-action">
            <button type="button" className="tm-btn tm-btn-outline" onClick={onRetry}>
              <IconRotate size={15} /> Try again
            </button>
          </div>
        </div>
      </section>
    );
  }

  const seen = new Set();

  return (
    <section className="tm-card" aria-labelledby="tm-members-title">
      {head}

      {manages && pending.length > 0 ? (
        <div className="tm-band">
          <p className="tm-band-title">Waiting to join</p>
          {mode !== 'request' ? (
            <div className="tm-note" style={{ marginTop: 10, marginBottom: 0 }}>
              <IconInfo size={15} />
              <span>
                Join mode is set to <strong>{mode === 'auto' ? 'Automatic' : 'Off'}</strong>, so new
                requests won&rsquo;t arrive. The requests still waiting here need a decision.
              </span>
            </div>
          ) : null}
          <ul className="tm-list">
            {pending.map((request) => (
              <li key={request.id}>
                <RequestRow
                  request={request}
                  domain={domain}
                  onApprove={() => resolve(request, 'approved')}
                  onDecline={() => resolve(request, 'declined')}
                />
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      {composing && !solo ? (
        <InviteComposer
          party={party}
          mode={mode}
          people={people}
          invites={invites}
          sendFails={sendFails}
          onSend={sendInvite}
          onCancel={() => setComposing(false)}
        />
      ) : null}

      {long ? (
        <div className="tm-filter">
          <IconSearch size={15} />
          <input
            className="tm-input"
            type="search"
            value={query}
            placeholder="Find someone by name or email"
            aria-label="Find a member"
            onChange={(e) => setQuery(e.target.value)}
          />
        </div>
      ) : null}

      <ul className="tm-list">
        {visible.map((person) => (
          <li key={person.id}>
            {confirmId === person.id ? (
              <RemoveConfirm
                party={party}
                partyName={partyName}
                person={person}
                onKeep={() => setConfirmId(null)}
                onRemove={() => remove(person)}
              />
            ) : (
              <MemberRow
                party={party}
                partyName={partyName}
                person={person}
                viewer={viewer}
                joined={joinedLine(person, partyName, seen)}
                menuOpen={menuId === person.id}
                onToggleMenu={() => setMenuId((id) => (id === person.id ? null : person.id))}
                onCloseMenu={closeMenu}
                onRole={(role) => changeRole(person, role)}
                onAskRemove={() => {
                  closeMenu();
                  setConfirmId(person.id);
                }}
              />
            )}
          </li>
        ))}
        {manages && !needle
          ? invites.map((invite) => (
              <li key={invite.id}>
                <InviteRow
                  invite={invite}
                  partyName={partyName}
                  seen={seen}
                  onResend={() => notify({ message: `Invite sent again to ${invite.email}` })}
                  onCancel={() => {
                    setInvites((list) => list.filter((i) => i.id !== invite.id));
                    notify({ message: 'Invite cancelled' });
                  }}
                />
              </li>
            ))
          : null}
      </ul>

      {needle && matches.length === 0 ? (
        <p className="tm-miss">
          We couldn&rsquo;t find anyone matching &ldquo;{query.trim()}&rdquo;. Try a name or an
          email.
        </p>
      ) : null}

      {long && !needle ? (
        <div className="tm-more">
          <button
            type="button"
            className="tm-btn tm-btn-sm tm-btn-ghost"
            onClick={() => setShowAll((v) => !v)}
          >
            {showAll ? 'Show fewer' : `Show all ${people.length} members`}
          </button>
        </div>
      ) : null}

      {solo && invites.length === 0 ? (
        // One member is never an empty state: it is an invitation, with the field already open.
        <div className="tm-state">
          <span className="tm-state-tile">
            <IconUsers size={24} />
          </span>
          <h3>Bring your team in</h3>
          <p>
            {invitesOn
              ? `Invite ${party === 'company' ? 'colleagues' : 'experts'} by their @${domain} email, or share the sign-up link. Either way they land here with you.`
              : `${party === 'company' ? 'Colleagues' : 'Experts'} who sign up with a verified @${domain} email land here with you.`}
          </p>
          {invitesOn ? (
            <InviteComposer
              party={party}
              mode={mode}
              people={people}
              invites={invites}
              sendFails={sendFails}
              bare
              onSend={sendInvite}
            />
          ) : null}
          <div className="tm-state-action">
            <CopySignupLink variant={invitesOn ? 'ghost' : 'outline'} />
          </div>
        </div>
      ) : null}

      {solo && invites.length > 0 ? (
        // Still alone, invites out: the field stays open under the list until someone joins.
        <div className="tm-compose-list">
          <InviteComposer
            party={party}
            mode={mode}
            people={people}
            invites={invites}
            sendFails={sendFails}
            onSend={sendInvite}
          />
        </div>
      ) : null}

      {manages ? <ResolvedDisclosure resolved={resolved} domain={domain} /> : null}

      {people.length > 1 || invites.length > 0 ? (
        <div className="tm-foot">
          {manages ? (
            <>
              <p>{joinLine}</p>
              {party === 'agency' || mode !== 'off' ? <CopySignupLink /> : null}
            </>
          ) : (
            <p>Owners and admins manage the team. {askLine}</p>
          )}
        </div>
      ) : null}
    </section>
  );
}

/* ------------------------------------------------------------------ existing cards, as shipped */
function JoinModeCard({ mode, setMode, invitesOn }) {
  const options = [
    {
      value: 'auto',
      title: 'Automatic',
      isDefault: true,
      desc: 'Anyone who signs up with a verified company domain joins right away.',
    },
    {
      value: 'request',
      title: 'Request to join',
      // Shipped copy ends "approves each one below"; the queue now lives in Members.
      desc: 'People with your domain ask to join, and an admin approves each one in Members.',
    },
    {
      value: 'off',
      title: 'Off',
      // Shipped copy: "You add members yourself by invitation." True once invites exist.
      desc: invitesOn
        ? 'No one joins by domain. You add members yourself by invitation.'
        : 'No one joins by domain. The team stays as it is until you switch this back on.',
    },
  ];
  return (
    <section className="tm-card">
      <header className="tm-card-head">
        <div>
          <h2 className="tm-h2">Join mode</h2>
          <p className="tm-desc">
            How people with your domain become members. This choice is recorded in your audit log.
          </p>
        </div>
        <span className="tm-head-meta">Last changed by Jordan Ellis · Jul 3</span>
      </header>
      <div role="radiogroup" aria-label="Join mode" className="tm-mode-list">
        {options.map((o) => (
          <button
            key={o.value}
            type="button"
            role="radio"
            aria-checked={mode === o.value}
            className="tm-mode"
            onClick={() => setMode(o.value)}
          >
            <span className="tm-radio" data-on={mode === o.value}>
              {mode === o.value ? <span /> : null}
            </span>
            <span>
              <span className="tm-mode-title">
                {o.title}
                {o.isDefault ? <span className="tm-default">Default</span> : null}
              </span>
              <span className="tm-mode-desc">{o.desc}</span>
            </span>
          </button>
        ))}
      </div>
    </section>
  );
}

function DomainsCard({ party }) {
  const { name } = PARTIES[party];
  const rows =
    party === 'company'
      ? [
          {
            domain: 'northwind.com',
            badge: 'Auto-captured',
            line: `Captured from Jordan Ellis @ ${name}`,
          },
          { domain: 'northwind.io', badge: 'Added by Balo', line: 'Added by Balo support' },
        ]
      : [
          {
            domain: 'latticeconsulting.com',
            badge: 'Auto-captured',
            line: `Captured from Sam Okafor @ ${name}`,
          },
          { domain: 'lattice.co', badge: 'Added by Balo', line: 'Added by Balo support' },
        ];
  return (
    <section className="tm-card">
      <header className="tm-card-head">
        <div>
          <h2 className="tm-h2">Domains</h2>
          <p className="tm-desc">
            {party === 'company'
              ? 'Email domains that identify your company. Teammates who sign up with a verified email on one of these can join, based on your join setting below.'
              : 'Email domains that identify your agency. Anyone who signs up with a verified email on one of these joins your team automatically.'}
          </p>
        </div>
      </header>
      <ul className="tm-list">
        {rows.map((r) => (
          <li key={r.domain}>
            <div className="tm-domain">
              <span className="tm-domain-tile">
                <IconGlobe size={16} />
              </span>
              <div>
                <div className="tm-domain-name">
                  {r.domain}
                  <span className="tm-badge">{r.badge}</span>
                </div>
                <div className="tm-sub">{r.line}</div>
              </div>
            </div>
          </li>
        ))}
      </ul>
      <p className="tm-domain-foot">
        Using more than one domain?{' '}
        <button type="button" className="tm-link">
          Contact Balo support
        </button>{' '}
        and we&rsquo;ll add it for you.
      </p>
    </section>
  );
}

/* ------------------------------------------------------------------ page chrome */
const COMPANY_TABS = [
  { key: 'company', label: 'Company', Icon: IconBuilding },
  { key: 'team', label: 'Team', Icon: IconUsers },
  { key: 'billing', label: 'Credits & billing', Icon: IconWallet },
  { key: 'notifications', label: 'Notifications', Icon: IconBell },
];
const EXPERT_TABS = [
  { key: 'profile', label: 'Profile', Icon: IconUser },
  { key: 'rate', label: 'Rate', Icon: IconDollar },
  { key: 'schedule', label: 'Schedule', Icon: IconCalendar },
  { key: 'payouts', label: 'Payouts', Icon: IconCard },
  { key: 'team', label: 'Team', Icon: IconUsers },
];

function SectionTabs({ tabs }) {
  return (
    <div className="tm-tabs-wrap">
      <div className="tm-tabs" aria-label="Settings sections">
        {tabs.map(({ key, label, Icon }) => (
          <span key={key} className="tm-tab" data-on={key === 'team'}>
            <Icon size={16} />
            {label}
          </span>
        ))}
      </div>
    </div>
  );
}

function PartyHeader({ manages }) {
  const { name, kind } = PARTIES.company;
  return (
    <div className="tm-party">
      <div className="tm-party-row">
        <div className="tm-party-id">
          <span className="tm-party-tile" aria-hidden="true">
            <IconBuilding size={20} />
          </span>
          <div>
            <h1 className="tm-h1">Members &amp; access</h1>
            <p className="tm-party-sub">
              {name} · {kind}
            </p>
          </div>
        </div>
        {manages ? (
          <span className="tm-chip">
            <IconShieldCheck size={16} /> Admin · Manage members
          </span>
        ) : null}
      </div>
      {manages ? (
        <p className="tm-party-note">
          Owners and admins with the Manage members permission can change this page. Everyone at{' '}
          {name} can see who is on the team.
        </p>
      ) : null}
    </div>
  );
}

/* ------------------------------------------------------------------ prototype */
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

export default function TeamMembers() {
  const [party, setParty] = useState('company');
  const [viewerKey, setViewerKey] = useState('admin');
  const [size, setSize] = useState('short');
  const [view, setView] = useState('ready');
  const [invitesOn, setInvitesOn] = useState(true);
  const [sendFails, setSendFails] = useState(false);
  const [requestsOn, setRequestsOn] = useState(true);
  const [notes, setNotes] = useState(true);
  const [mode, setMode] = useState('request');
  const [toast, setToast] = useState(null);
  const dismissToast = useCallback(() => setToast(null), []);

  // A one-person team is its owner, so the lens is fixed there.
  const lens = size === 'solo' ? 'owner' : viewerKey;
  const manages = lens !== 'member';
  const sectionKey = [party, lens, size, view, invitesOn, requestsOn].join('|');
  useEffect(() => setToast(null), [sectionKey]);

  return (
    <div className="tm-root">
      <style>{CSS}</style>

      <div className="proto-bar">
        <span>
          <b>Prototype</b>not part of the design
        </span>
        <Seg
          label="Team"
          value={party}
          onChange={setParty}
          options={[
            ['company', 'Company'],
            ['agency', 'Agency'],
          ]}
        />
        <Seg
          label="Viewing as"
          value={lens}
          onChange={setViewerKey}
          disabled={size === 'solo'}
          options={[
            ['owner', 'Owner'],
            ['admin', 'Admin'],
            ['member', party === 'company' ? 'Member' : 'Expert'],
          ]}
        />
        <Seg
          label="Size"
          value={size}
          onChange={setSize}
          options={[
            ['solo', 'Just you'],
            ['short', '5'],
            ['long', '14'],
          ]}
        />
        <Seg
          label="State"
          value={view}
          onChange={setView}
          options={[
            ['ready', 'Ready'],
            ['loading', 'Loading'],
            ['error', 'Error'],
          ]}
        />
        <Seg
          label="Invites"
          value={invitesOn}
          onChange={setInvitesOn}
          options={[
            [false, 'Off'],
            [true, 'Own domain'],
          ]}
        />
        {invitesOn ? (
          <Seg
            label="Sending"
            value={sendFails}
            onChange={setSendFails}
            options={[
              [false, 'Works'],
              [true, 'Fails'],
            ]}
          />
        ) : null}
        {party === 'company' ? (
          <Seg
            label="Join requests"
            value={requestsOn}
            onChange={(v) => {
              setRequestsOn(v);
              setMode(v ? 'request' : 'auto');
            }}
            options={[
              [false, 'None'],
              [true, '2 waiting'],
            ]}
          />
        ) : null}
        <Seg
          label="Notes"
          value={notes}
          onChange={setNotes}
          options={[
            [true, 'Show'],
            [false, 'Hide'],
          ]}
        />
      </div>

      <div className="tm-page">
        {party === 'company' ? (
          <>
            <p className="tm-crumb">Settings</p>
            <SectionTabs tabs={COMPANY_TABS} />
            <PartyHeader manages={manages} />
          </>
        ) : (
          <>
            <p className="tm-crumb">Expert settings</p>
            <ProtoNote show={notes} tag="Changed">
              Team replaces today&rsquo;s Domains tab.
            </ProtoNote>
            <SectionTabs tabs={EXPERT_TABS} />
          </>
        )}

        <div className="tm-stack">
          <div>
            {!manages ? (
              <ProtoNote show={notes} tag="Decision">
                Today this tab is hidden from anyone who can&rsquo;t manage members. Shown here:
                they see the list, read-only.
              </ProtoNote>
            ) : null}
            <ProtoNote show={notes} tag="New">
              {party === 'company' && manages
                ? 'Members. Today’s Join requests card is folded into it.'
                : 'Members.'}
            </ProtoNote>
            <MembersSection
              key={sectionKey}
              party={party}
              viewerKey={lens}
              size={size}
              view={view}
              invitesOn={invitesOn}
              requestsOn={requestsOn}
              mode={mode}
              sendFails={sendFails}
              onRetry={() => setView('ready')}
              notify={setToast}
            />
          </div>

          {manages && view === 'ready' ? (
            <>
              <div>
                <ProtoNote show={notes} tag="As shipped">
                  Unchanged.
                </ProtoNote>
                <DomainsCard party={party} />
              </div>
              {party === 'company' ? (
                <div>
                  <ProtoNote show={notes} tag="As shipped">
                    {invitesOn
                      ? 'One line of copy changes: where requests are approved.'
                      : 'Two lines of copy change: where requests are approved, and what Off means without invites.'}
                  </ProtoNote>
                  <JoinModeCard mode={mode} setMode={setMode} invitesOn={invitesOn} />
                </div>
              ) : null}
            </>
          ) : null}
        </div>
      </div>

      <Toast toast={toast} onDismiss={dismissToast} />
    </div>
  );
}
