/**
 * tax-and-billing.jsx — GST/VAT on Balo: the staff config page, the proposal builder's price
 * help line, the client's proposal, and the tax lock at kickoff
 *
 * Design reference. Destination: .claude/design-references/tax-and-billing.jsx
 * Decision: ADR-1066 (replaces ADR-1019's tax treatment). Tickets are raised from this file.
 *
 * WHAT THIS COVERS
 *   1. Staff · Tax and billing (/admin/config/tax): billing companies, who bills whom, tax rules
 *      and recent changes. Setting up and switching on Balo IE. The view-only state.
 *   2. Expert · the proposal builder's price field, with the "excluding GST" help line.
 *   3. Client · the proposal summary box and the accept dialog with the tax line: an Australian
 *      client, an overseas client, and a company that has no country yet.
 *   4. Staff · the kickoff "Billing & payment terms" panel: the locked tax, a lock that changed
 *      the tax, the "team in Australia" flag before the lock, and an invoice held by a missing rule.
 *
 * HOW THE PIECES CONNECT
 *   Config & catalogue -> "Tax and billing" -> /admin/config/tax
 *   Proposal builder (expert)     -> no tax figures; one help line under the price
 *   Proposal (client, app + PDF)  -> a live preview from TaxService.resolve; nothing stored
 *   Kickoff client_billing gate confirmed -> the tax locks on the request -> upfront invoice
 *   No rule matches -> invoice held + admin_alerts row -> "Open tax rules" lands on screen 1
 *
 * DECIDED (Yomi, 2026-12-15; ADR-1066)
 *   - Prices exclude tax everywhere; GST/VAT is added on top. Australian clients see "+ GST".
 *   - One pre-filled rule table. Staff change a rule's tax name, rate and invoice note, and switch
 *     it on or off. New kinds of rule need a code change and an ADR, so there is no "Add rule".
 *   - Billing companies: Balo AU (active) and Balo IE (off, blank). Each region points at one
 *     company; Australia is fixed to Balo AU. Balo IE switches on only with complete details.
 *   - The expert's builder shows no tax figures, only a help line saying the price excludes GST.
 *   - Companies get a country (at sign-up, or set by staff for a proposal before sign-up) so
 *     the proposal can preview the tax. Billing details at kickoff take precedence.
 *   - The tax locks when billing details are confirmed at kickoff; top-ups lock at payment.
 *     Rule and routing changes never touch anything already locked.
 *   - No matching rule: the invoice is not created and staff are alerted. Never zero by default.
 *   - Editing needs manage_billing_config (super_admin only). Every write takes a reason and
 *     leaves one audit row.
 *
 * HOW IT IS DRAWN (build as drawn)
 *   - Screen 1 is the staff domains page pattern: no page-level Save. Every change opens an inline
 *     panel under its row, with the reason inside it, and saves on its own.
 *   - Inline panels are primary-tinted, not red: nothing is deleted. Switching a rule off adds an
 *     amber warning inside the panel because it blocks invoices.
 *   - Balo IE rules are listed (and editable, so the rate can be set before switching on) but
 *     drawn muted with an "Off" badge while Balo IE is off.
 *   - The client's amount stays the price before tax, with "+ GST" beside it. The tax line and the
 *     total sit in a strip under it. Comparing proposals stays like-for-like.
 *   - The accept dialog's "Due now" and "Then" include GST, because that is what gets paid.
 *   - Flat cards, no gradients (Dec 2026 rule).
 *
 * BUILD NOTES (checked against main at 3173d8c)
 *   - Route /admin/config/tax under (dashboard)/admin. Add a row to ADMIN_CATALOGUE_ROWS in
 *     admin/catalogue/_lib/admin-catalogue.ts. Its docblock forbids fictional tokens, so add
 *     PLATFORM_CAPABILITIES.MANAGE_BILLING_CONFIG (super_admin only, outside
 *     PLATFORM_STAFF_BUNDLE) and its PLATFORM_CAPABILITY_LABELS entry first. This file assumes
 *     the label "Manage billing config".
 *   - Page shell: copy admin/domains/[partyType]/[partyId] and its staff-domains-workspace:
 *     max-w-3xl, back link, 44px tile, 22px h1, SectionCard, the aria-live status line that takes
 *     focus after a write, InfoNote with Lock for a viewer without the permission. Reuse
 *     admin/_components/staff-reason-field.tsx and the shipped REASON_REQUIRED_ERROR and
 *     SAVE_FAILED_ERROR strings.
 *   - Rates are stored as rate_bps integers. The form edits a percentage with up to two decimals
 *     and converts; 0 is allowed (an "invoice note only" rule).
 *   - Builder: pricing-section.tsx changes two MoneyField `help` strings only: Fixed "Project
 *     price" and T&M "Hourly rate". Deposit keeps "Paid before work starts."
 *   - Client: proposal-doc.tsx (SummaryCells header and the default banner), accept-confirm-modal
 *     (the Total / Due now / Then rows) and proposal-pdf get the same strip. The preview comes from
 *     the server with the doc; the expert's side never receives it (fee concealment). SummaryCells
 *     still uses the primary gradient today; draw it flat, as here.
 *   - Kickoff: admin-kickoff-billing-panel.tsx gets a third section, "Tax", between the company
 *     billing identity and the payment terms. getTaxIdLabel(countryCode) already labels the tax
 *     ID per country.
 *   - The "team in Australia" flag lives on the request, can only change before the lock, and is
 *     audited (project_request.delivered_to_australia_set). It shows only for a client outside
 *     Australia.
 *   - NO_RULE raises an admin_alerts finder kind (billing.no_tax_rule) that clears itself once a
 *     rule covers the request again.
 *   - Company country: onboarding-company-step and the staff set-up from ADR-1063 gain a Country
 *     select. Not drawn here beyond the client's "Add your country" prompt.
 *
 * COPY RULES APPLIED
 *   - Gender-neutral. Sentence case. Errors say what happened and what to do next.
 *   - Customers read "excluding GST" and "GST-free"; staff copy may say "invoice note" and "rule".
 *   - Every customer-facing string here is pending MJ's sign-off (ADR-1066 next steps).
 *
 * COLOURS are the real apps/web/src/app/globals.css tokens (light and dark). Font is Geist.
 * Icons are lucide-react in the app; they are drawn inline here so the file stands alone.
 * Company names, ABNs and amounts are sample data.
 *
 * Everything in the dark bar and every grey "Note" line is scaffolding, not design. So is any
 * toast that starts "Prototype:".
 */

import { useCallback, useEffect, useRef, useState } from 'react';

const CSS = `
@import url('https://fonts.googleapis.com/css2?family=Geist:wght@400;500;600;700;800&family=Geist+Mono:wght@400;500;600&display=swap');

.tb-root {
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
  --overlay: rgb(15 23 41 / 0.45);

  font-family: 'Geist', ui-sans-serif, system-ui, -apple-system, 'Segoe UI', sans-serif;
  color: var(--foreground);
  background: var(--background);
  min-height: 100vh;
  font-size: 14px;
  line-height: 1.5;
  -webkit-font-smoothing: antialiased;
}
@media (prefers-color-scheme: dark) {
  .tb-root {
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
    --overlay: rgb(0 0 0 / 0.6);
  }
}
.tb-root *, .tb-root *::before, .tb-root *::after { box-sizing: border-box; }
.tb-root :where(button, input, textarea, select) { font: inherit; color: inherit; }
.tb-root :where(button) { cursor: pointer; }
.tb-root :where(button:disabled) { cursor: not-allowed; }
.tb-root :focus-visible { outline: 2px solid var(--primary); outline-offset: 2px; }
.tb-root :where(p, h1, h2, h3, h4, ul, ol, dl, dd) { margin: 0; }
.tb-root :where(ul, ol) { padding: 0; list-style: none; }
.tb-num { font-family: 'Geist Mono', ui-monospace, monospace; font-variant-numeric: tabular-nums; }
@media (prefers-reduced-motion: reduce) {
  .tb-root *, .tb-root *::before, .tb-root *::after {
    animation: none !important; transition: none !important;
  }
}

/* ---------- prototype controls and notes (NOT part of the design) ---------- */
.proto-bar {
  background: #1D2939; color: #EAECF0; padding: 10px 16px;
  display: flex; gap: 10px 18px; align-items: center; flex-wrap: wrap; font-size: 12px;
  position: relative; z-index: 45;
}
.proto-bar b { font-weight: 600; color: #F9FAFB; margin-right: 8px; }
@media (min-width: 900px) { .proto-bar { position: sticky; top: 0; } }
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

/* ---------- staff page shell (the shipped staff domains workspace) ---------- */
.tb-page { max-width: 768px; margin: 0 auto; padding: 16px 16px 96px; display: flex; flex-direction: column; gap: 16px; }
.tb-back {
  display: inline-flex; align-items: center; gap: 4px; min-height: 44px; width: fit-content;
  margin-left: -4px; padding: 0 4px 0 0; border: 0; border-radius: 8px; background: none;
  font-size: 14px; color: var(--muted-foreground); transition: color 0.15s;
}
.tb-back:hover { color: var(--foreground); }
.tb-head { display: flex; align-items: center; gap: 14px; }
.tb-tile {
  flex: none; width: 44px; height: 44px; border-radius: 12px; display: grid; place-items: center;
  background: color-mix(in oklch, var(--primary) 10%, transparent); color: var(--primary);
}
.tb-head h1 { font-size: 22px; line-height: 1.25; font-weight: 600; letter-spacing: -0.025em; }
.tb-meta { margin-top: 4px; font-size: 13px; color: var(--muted-foreground); }

.tb-badge {
  display: inline-flex; align-items: center; gap: 4px; width: fit-content; flex: none; white-space: nowrap;
  border: 1px solid var(--border); border-radius: 999px; padding: 2px 8px;
  font-size: 12px; line-height: 16px; font-weight: 500;
}
.tb-badge[data-tone='primary'] {
  background: color-mix(in oklch, var(--primary) 10%, transparent); color: var(--primary);
  border-color: color-mix(in oklch, var(--primary) 20%, transparent);
}
.tb-badge[data-tone='success'] {
  background: color-mix(in oklch, var(--success-strong) 10%, transparent); color: var(--success-strong);
  border-color: transparent;
}
.tb-badge[data-tone='muted'] { background: var(--muted); color: var(--muted-foreground); }
.tb-badge[data-tone='warning'] {
  background: color-mix(in oklch, var(--warning) 15%, transparent); color: var(--warning-strong);
  border-color: transparent;
}
.tb-badge[data-tone='danger'] {
  background: color-mix(in oklch, var(--destructive) 12%, transparent); color: var(--destructive-strong);
  border-color: transparent;
}

.tb-card { background: var(--card); border: 1px solid var(--border); border-radius: 16px; padding: 24px; }
@media (min-width: 640px) { .tb-card { padding: 28px; } }
.tb-card-head { margin-bottom: 20px; display: flex; align-items: flex-start; justify-content: space-between; gap: 16px; }
.tb-card-head h2 { font-size: 16px; line-height: 1.4; font-weight: 600; letter-spacing: -0.025em; }
.tb-card-head p { margin-top: 4px; font-size: 14px; line-height: 1.625; color: var(--muted-foreground); }
.tb-card-head > div { min-width: 0; }

.tb-list > li { padding: 14px 0; }
.tb-list > li + li { border-top: 1px solid var(--border); }
.tb-list > li:first-child { padding-top: 0; }
.tb-list > li:last-child { padding-bottom: 0; }
.tb-row { display: flex; align-items: flex-start; gap: 12px; }
.tb-row[data-muted='true'] .tb-row-text { opacity: 0.62; }
.tb-icon {
  flex: none; width: 36px; height: 36px; border-radius: 10px; display: grid; place-items: center;
  background: var(--muted); color: var(--muted-foreground);
}
.tb-row-text { min-width: 0; flex: 1; }
.tb-row-name { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; font-size: 14px; font-weight: 600; }
.tb-row-meta { margin-top: 2px; font-size: 12.5px; color: var(--muted-foreground); overflow-wrap: anywhere; }
.tb-row-action { flex: none; display: flex; align-items: center; gap: 6px; }
@media (max-width: 479px) {
  .tb-row { flex-wrap: wrap; }
  .tb-row-action { flex-basis: 100%; padding-left: 48px; }
}

.tb-group + .tb-group { margin-top: 28px; }
.tb-group-head {
  display: flex; align-items: center; gap: 8px; margin: 0 0 10px;
  font-size: 12px; font-weight: 600; letter-spacing: 0.02em; text-transform: uppercase;
  color: var(--muted-foreground);
}
.tb-group-head .tb-badge { text-transform: none; letter-spacing: 0; }

.tb-btn {
  display: inline-flex; align-items: center; justify-content: center; gap: 6px; flex: none;
  height: 32px; padding: 0 12px; border-radius: 8px; border: 1px solid transparent;
  font-size: 14px; font-weight: 500; white-space: nowrap; background: transparent;
  transition: background-color 0.15s, opacity 0.15s, transform 0.14s;
}
.tb-btn:active:not(:disabled) { transform: scale(0.97); }
.tb-btn:disabled { opacity: 0.5; }
.tb-btn[data-kind='primary'] { background: var(--primary); color: var(--primary-foreground); }
.tb-btn[data-kind='primary']:hover:not(:disabled) { opacity: 0.9; }
.tb-btn[data-kind='outline'] { background: var(--background); border-color: var(--border); }
.tb-btn[data-kind='outline']:hover:not(:disabled) { background: var(--muted); }
.tb-btn[data-kind='ghost']:hover:not(:disabled) { background: var(--muted); }
.tb-btn[data-kind='ghost-primary'] { color: var(--primary); }
.tb-btn[data-kind='ghost-primary']:hover:not(:disabled) { background: color-mix(in oklch, var(--primary) 8%, transparent); }
.tb-btn[data-size='md'] { height: 36px; padding: 0 16px; }
.tb-btn[data-size='lg'] { height: 44px; padding: 0 20px; font-size: 15px; }

/* shadcn Switch */
.tb-switch {
  position: relative; flex: none; width: 36px; height: 20px; border-radius: 999px; border: 0; padding: 0;
  background: var(--input); transition: background-color 0.15s;
}
.tb-switch[aria-checked='true'] { background: var(--primary); }
.tb-switch::after {
  content: ''; position: absolute; top: 2px; left: 2px; width: 16px; height: 16px; border-radius: 999px;
  background: var(--background); box-shadow: 0 1px 2px rgb(15 23 41 / 0.2); transition: transform 0.15s;
}
.tb-switch[aria-checked='true']::after { transform: translateX(16px); }
.tb-switch:disabled { opacity: 0.5; }

/* the inline panel: same box as the domains "Remove" confirm, tinted primary */
.tb-confirm {
  margin-top: 12px; display: flex; flex-direction: column; gap: 14px; border-radius: 12px;
  padding: 14px 16px; border: 1px solid color-mix(in oklch, var(--primary) 25%, transparent);
  background: color-mix(in oklch, var(--primary) 5%, transparent);
}
@media (min-width: 640px) { .tb-list .tb-confirm { margin-left: 48px; } }
.tb-confirm-title { font-size: 14px; font-weight: 600; }
.tb-confirm-foot { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 12px; }
.tb-confirm-foot > span { font-size: 12px; color: var(--muted-foreground); flex: 1 1 220px; }
.tb-confirm-foot > div { display: flex; gap: 6px; margin-left: auto; }
@media (max-width: 479px) {
  .tb-confirm-foot > div { width: 100%; flex-direction: column-reverse; }
  .tb-confirm-foot .tb-btn { width: 100%; height: 40px; }
}
.tb-diff { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; font-size: 13px; }
.tb-diff s { color: var(--muted-foreground); }

.tb-dl { display: grid; gap: 10px; }
.tb-dl > div { display: grid; gap: 2px; }
.tb-dl dt { font-size: 13px; color: var(--muted-foreground); }
.tb-dl dd { font-size: 13px; line-height: 1.625; overflow-wrap: anywhere; }
@media (min-width: 560px) { .tb-dl > div { grid-template-columns: 148px 1fr; gap: 16px; } }
.tb-fine { font-size: 12px; line-height: 1.5; color: var(--muted-foreground); }

.tb-fields { display: grid; gap: 12px; }
@media (min-width: 560px) { .tb-fields[data-cols='3'] { grid-template-columns: 1fr 120px 1.4fr; } .tb-fields[data-cols='2'] { grid-template-columns: 1fr 1fr; } }
.tb-field { display: grid; gap: 6px; align-content: start; }
.tb-field label, .tb-field .tb-label { font-size: 12px; font-weight: 600; color: var(--muted-foreground); }
.tb-input, .tb-textarea, .tb-select {
  width: 100%; border: 1px solid var(--input); border-radius: 8px; background: var(--input-bg);
  padding: 8px 12px; font-size: 14px; line-height: 1.45; outline: none;
  transition: border-color 0.15s, box-shadow 0.15s;
}
.tb-input, .tb-select { height: 36px; padding-top: 0; padding-bottom: 0; }
.tb-select { appearance: auto; background: var(--background); }
.tb-textarea { min-height: 60px; resize: vertical; display: block; }
.tb-input::placeholder, .tb-textarea::placeholder { color: var(--muted-foreground); opacity: 1; }
.tb-input:focus-visible, .tb-textarea:focus-visible, .tb-select:focus-visible {
  outline: none; border-color: var(--primary);
  box-shadow: 0 0 0 3px color-mix(in oklch, var(--primary) 30%, transparent);
}
.tb-input[aria-invalid='true'], .tb-textarea[aria-invalid='true'] { border-color: var(--destructive); }
.tb-input:disabled, .tb-textarea:disabled, .tb-select:disabled { opacity: 0.6; }
.tb-suffix { position: relative; }
.tb-suffix .tb-input { padding-right: 28px; }
.tb-suffix span { position: absolute; right: 10px; top: 50%; transform: translateY(-50%); font-size: 14px; color: var(--muted-foreground); pointer-events: none; }
.tb-hint { font-size: 12px; color: var(--muted-foreground); }
.tb-err { font-size: 12px; font-weight: 500; color: var(--destructive-strong); }

.tb-note {
  display: flex; align-items: flex-start; gap: 10px; border-radius: 12px; padding: 12px 14px;
  border: 1px solid var(--border); background: color-mix(in oklch, var(--primary) 5%, transparent);
  font-size: 13px; line-height: 1.625;
}
.tb-note > svg { flex: none; margin-top: 3px; color: var(--primary); }
.tb-warn {
  display: flex; align-items: flex-start; gap: 10px; border-radius: 12px; padding: 12px 14px;
  border: 1px solid color-mix(in oklch, var(--warning) 30%, transparent);
  background: color-mix(in oklch, var(--warning) 10%, transparent);
  font-size: 13px; line-height: 1.625;
}
.tb-warn > svg { flex: none; margin-top: 3px; color: var(--warning-strong); }
.tb-warn[data-tone='danger'] {
  border-color: color-mix(in oklch, var(--destructive) 30%, transparent);
  background: color-mix(in oklch, var(--destructive) 8%, transparent);
}
.tb-warn[data-tone='danger'] > svg { color: var(--destructive-strong); }
.tb-warn h3 { font-size: 13px; line-height: 1.625; font-weight: 600; }
.tb-warn p + p, .tb-warn h3 + p { margin-top: 4px; }
.tb-warn .tb-btn { margin-top: 10px; }

.tb-check { display: grid; gap: 6px; margin-top: 10px; }
.tb-check li { display: flex; align-items: center; gap: 8px; font-size: 13px; }
.tb-check li[data-done='true'] { color: var(--muted-foreground); }
.tb-check li[data-done='true'] svg { color: var(--success-strong); }
.tb-check li[data-done='false'] svg { color: var(--muted-foreground); }

.tb-live:empty { margin-top: -16px; }
.tb-status {
  display: flex; align-items: flex-start; gap: 6px; font-size: 14px; font-weight: 500;
  color: var(--success-strong); outline: none;
}
.tb-status > svg { flex: none; margin-top: 3px; }

.tb-log > li { display: flex; gap: 10px; padding: 10px 0; }
.tb-log > li + li { border-top: 1px solid color-mix(in oklch, var(--border) 60%, transparent); }
.tb-log > li > svg { flex: none; margin-top: 3px; color: var(--muted-foreground); }
.tb-log b { display: block; font-size: 13px; font-weight: 500; }
.tb-log span { font-size: 12px; color: var(--muted-foreground); }

/* ---------- proposal builder (pricing-section.tsx, abbreviated) ---------- */
.cp-wrap { max-width: 720px; margin: 0 auto; padding: 24px 16px 96px; }
.cp-card { background: var(--card); border: 1px solid var(--border); border-radius: 16px; padding: 24px; }
.cp-step { font-size: 12px; font-weight: 600; color: var(--muted-foreground); }
.cp-card h2 { margin-top: 2px; font-size: 18px; font-weight: 600; letter-spacing: -0.02em; }
.cp-card > p { margin-top: 4px; color: var(--muted-foreground); font-size: 13.5px; }
.cp-methods { display: inline-flex; gap: 4px; margin: 18px 0 22px; padding: 3px; border-radius: 10px; background: var(--muted); }
.cp-methods span { padding: 6px 12px; border-radius: 8px; font-size: 13px; font-weight: 500; color: var(--muted-foreground); }
.cp-methods span[data-on='true'] { background: var(--background); color: var(--foreground); box-shadow: 0 1px 2px rgb(15 23 41 / 0.08); }
.cp-money label { display: block; margin-bottom: 6px; font-size: 14px; font-weight: 500; }
.cp-money .box { position: relative; }
.cp-money .box > span { position: absolute; left: 12px; top: 50%; transform: translateY(-50%); font-size: 14px; color: var(--muted-foreground); }
.cp-money .box > i { position: absolute; right: 12px; top: 50%; transform: translateY(-50%); font-size: 14px; font-style: normal; color: var(--muted-foreground); }
.cp-money input { width: 100%; height: 36px; border: 1px solid var(--input); border-radius: 8px; background: var(--input-bg); padding: 0 12px 0 36px; outline: none; }
.cp-money input[data-large='true'] { height: 44px; font-size: 18px; font-weight: 600; }
.cp-money input:focus-visible { border-color: var(--primary); box-shadow: 0 0 0 3px color-mix(in oklch, var(--primary) 30%, transparent); }
.cp-help { margin-top: 6px; font-size: 12.5px; color: var(--muted-foreground); }
.cp-help mark { background: color-mix(in oklch, var(--warning) 22%, transparent); color: inherit; border-radius: 3px; padding: 0 2px; }
.cp-grid { display: grid; gap: 16px; }
@media (min-width: 640px) { .cp-grid { grid-template-columns: 1fr 1fr; } }
.cp-sub { display: block; margin: 22px 0 8px; font-size: 14px; font-weight: 500; }
.cp-chips { display: flex; flex-wrap: wrap; gap: 6px; margin-bottom: 12px; }
.cp-chips span { border: 1px solid var(--border); border-radius: 999px; padding: 4px 10px; font-size: 12.5px; }
.cp-chips span[data-on='true'] { border-color: var(--primary); color: var(--primary); background: color-mix(in oklch, var(--primary) 6%, transparent); }
.cp-inst { display: grid; grid-template-columns: 1fr 72px 110px; gap: 8px; align-items: center; padding: 8px 0; border-top: 1px solid var(--border); font-size: 13.5px; }
.cp-inst .tb-num { text-align: right; }
.cp-est { margin-top: 16px; display: flex; align-items: center; justify-content: space-between; gap: 12px; border: 1px solid var(--border); border-radius: 10px; padding: 10px 12px; }
.cp-est b { font-size: 14px; font-weight: 500; }
.cp-est p { font-size: 12px; color: var(--muted-foreground); }

/* ---------- client proposal (proposal-doc.tsx summary box, flat) ---------- */
.pd-wrap { max-width: 760px; margin: 0 auto; padding: 24px 16px 120px; display: flex; flex-direction: column; gap: 18px; }
.pd-top p { font-size: 12.5px; color: var(--muted-foreground); }
.pd-top h1 { margin-top: 2px; font-size: 24px; font-weight: 700; letter-spacing: -0.025em; }
.pd-pill { display: inline-flex; margin-top: 8px; border: 1px solid var(--border); border-radius: 999px; padding: 2px 10px; font-size: 12px; font-weight: 500; }
.pd-box { border: 1px solid var(--border); border-radius: 16px; overflow: hidden; background: var(--card); }
.pd-box-head {
  display: flex; align-items: flex-end; justify-content: space-between; gap: 12px; padding: 14px 16px;
  background: color-mix(in oklch, var(--primary) 5%, transparent); border-bottom: 1px solid var(--border);
}
.pd-label { font-size: 11px; font-weight: 700; letter-spacing: 0.05em; text-transform: uppercase; color: var(--muted-foreground); }
.pd-amount { font-size: 30px; line-height: 1; font-weight: 800; white-space: nowrap; font-variant-numeric: tabular-nums; }
.pd-amount small { font-size: 14px; font-weight: 600; color: var(--muted-foreground); }
.pd-strip { display: grid; gap: 4px; padding: 12px 16px; border-bottom: 1px solid var(--border); }
.pd-strip-row { display: flex; align-items: baseline; justify-content: space-between; gap: 12px; font-size: 13.5px; }
.pd-strip-row span:last-child { font-variant-numeric: tabular-nums; white-space: nowrap; }
.pd-strip-row[data-strong='true'] { font-weight: 600; }
.pd-strip .tb-fine { margin-top: 4px; }
.pd-strip-ask { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 10px; font-size: 13.5px; }
.pd-cells { display: grid; grid-template-columns: 1fr 1fr; gap: 1px; background: var(--border); }
@media (min-width: 640px) { .pd-cells { grid-template-columns: repeat(4, 1fr); } }
.pd-cells > div { background: var(--card); padding: 10px 16px; }
.pd-cells dt { font-size: 11px; font-weight: 600; color: var(--muted-foreground); }
.pd-cells dd { margin-top: 2px; font-size: 13.5px; font-weight: 500; }
.pd-section h2 { margin-bottom: 10px; font-size: 13px; font-weight: 700; letter-spacing: 0.04em; text-transform: uppercase; color: var(--muted-foreground); }
.pd-terms > li { display: grid; grid-template-columns: 1fr 56px auto; gap: 10px; padding: 10px 0; border-top: 1px solid var(--border); font-size: 14px; }
.pd-terms > li:first-child { border-top: 0; padding-top: 0; }
.pd-terms .r { text-align: right; white-space: nowrap; font-variant-numeric: tabular-nums; }
.pd-terms .m { color: var(--muted-foreground); }
.pd-actions { position: sticky; bottom: 0; display: flex; justify-content: flex-end; gap: 8px; padding: 12px 0; background: var(--background); border-top: 1px solid var(--border); }

.md-overlay { position: fixed; inset: 0; z-index: 40; background: var(--overlay); display: grid; place-items: center; padding: 16px; }
.md-card { width: 100%; max-width: 440px; background: var(--card); border: 1px solid var(--border); border-radius: 16px; padding: 22px; display: flex; flex-direction: column; gap: 16px; }
.md-card h2 { font-size: 18px; font-weight: 600; letter-spacing: -0.02em; }
.md-card > p { font-size: 13.5px; color: var(--muted-foreground); }
.md-rows { border: 1px solid var(--border); border-radius: 12px; }
.md-rows > div { display: flex; align-items: flex-start; justify-content: space-between; gap: 12px; padding: 11px 14px; }
.md-rows > div + div { border-top: 1px solid var(--border); }
.md-rows dt { font-size: 13.5px; font-weight: 500; }
.md-rows dd { text-align: right; }
.md-rows dd b { display: block; font-size: 14px; font-weight: 600; font-variant-numeric: tabular-nums; }
.md-rows dd span { font-size: 12px; color: var(--muted-foreground); }
.md-foot { display: flex; justify-content: flex-end; gap: 8px; }

/* ---------- staff kickoff panel (admin-kickoff-billing-panel.tsx) ---------- */
.kb-wrap { max-width: 640px; margin: 0 auto; padding: 24px 16px 96px; }
.kb-card { background: var(--card); border: 1px solid var(--border); border-radius: 16px; padding: 20px; display: flex; flex-direction: column; gap: 18px; }
.kb-card > h3 { font-size: 14px; font-weight: 600; }
.kb-sec h4 { display: flex; align-items: center; gap: 6px; margin-bottom: 8px; font-size: 11.5px; font-weight: 700; letter-spacing: 0.04em; text-transform: uppercase; color: var(--muted-foreground); }
.kb-sec + .kb-sec { padding-top: 18px; border-top: 1px solid var(--border); }
.kb-rows > div { display: flex; justify-content: space-between; gap: 12px; padding: 5px 0; font-size: 13px; }
.kb-rows dt { color: var(--muted-foreground); }
.kb-rows dd { text-align: right; overflow-wrap: anywhere; }
.kb-lock { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 8px; margin-bottom: 6px; }
.kb-lock b { font-size: 15px; font-weight: 600; }
.kb-flag { display: flex; align-items: flex-start; gap: 10px; margin-top: 10px; font-size: 13px; }
.kb-flag input { margin-top: 3px; width: 16px; height: 16px; accent-color: var(--primary); }
.kb-flag label { font-weight: 500; }

/* ---------- toast (sonner in the app) ---------- */
.tb-toast {
  position: fixed; left: 50%; bottom: 24px; transform: translateX(-50%); z-index: 50;
  display: flex; align-items: center; gap: 8px; max-width: calc(100vw - 32px);
  background: var(--foreground); color: var(--background); border-radius: 10px;
  padding: 10px 14px; font-size: 13.5px; box-shadow: 0 8px 24px rgb(15 23 41 / 0.25);
}
.spin { animation: tb-spin 0.9s linear infinite; }
@keyframes tb-spin { to { transform: rotate(360deg); } }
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
const IconReceipt = (p) => (
  <Svg {...p}>
    <path d="M4 2v20l2-1 2 1 2-1 2 1 2-1 2 1 2-1 2 1V2l-2 1-2-1-2 1-2-1-2 1-2-1-2 1Z" />
    <path d="M16 8h-6a2 2 0 1 0 0 4h4a2 2 0 1 1 0 4H8" />
    <path d="M12 17.5v-11" />
  </Svg>
);
const IconBuilding = (p) => (
  <Svg {...p}>
    <path d="M6 22V4a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v18Z" />
    <path d="M6 12H4a2 2 0 0 0-2 2v6a2 2 0 0 0 2 2h2" />
    <path d="M18 9h2a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2h-2" />
    <path d="M10 6h4M10 10h4M10 14h4M10 18h4" />
  </Svg>
);
const IconGlobe = (p) => (
  <Svg {...p}>
    <circle cx="12" cy="12" r="10" />
    <path d="M12 2a14.5 14.5 0 0 0 0 20 14.5 14.5 0 0 0 0-20" />
    <path d="M2 12h20" />
  </Svg>
);
const IconPercent = (p) => (
  <Svg {...p}>
    <line x1="19" x2="5" y1="5" y2="19" />
    <circle cx="6.5" cy="6.5" r="2.5" />
    <circle cx="17.5" cy="17.5" r="2.5" />
  </Svg>
);
const IconHistory = (p) => (
  <Svg {...p}>
    <path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8" />
    <path d="M3 3v5h5" />
    <path d="M12 7v5l4 2" />
  </Svg>
);
const IconCheck = (p) => (
  <Svg {...p}>
    <path d="M20 6 9 17l-5-5" />
  </Svg>
);
const IconCircle = (p) => (
  <Svg {...p}>
    <circle cx="12" cy="12" r="9" />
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
    <path d="M12 16v-4M12 8h.01" />
  </Svg>
);
const IconAlert = (p) => (
  <Svg {...p}>
    <path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3" />
    <path d="M12 9v4M12 17h.01" />
  </Svg>
);
const IconLoader = (p) => (
  <Svg {...p}>
    <path d="M21 12a9 9 0 1 1-6.219-8.56" />
  </Svg>
);
const IconPencil = (p) => (
  <Svg {...p}>
    <path d="M21.17 6.81a1 1 0 0 0-3.99-3.99L3.84 16.17a2 2 0 0 0-.5.83l-1.32 4.35a.5.5 0 0 0 .62.62l4.35-1.32a2 2 0 0 0 .83-.5Z" />
    <path d="m15 5 4 4" />
  </Svg>
);
const IconPlug = (p) => (
  <Svg {...p}>
    <path d="M12 22v-5M9 8V2M15 8V2" />
    <path d="M18 8v5a4 4 0 0 1-4 4h-4a4 4 0 0 1-4-4V8Z" />
  </Svg>
);
const IconCard = (p) => (
  <Svg {...p}>
    <rect width="20" height="14" x="2" y="5" rx="2" />
    <path d="M2 10h20" />
  </Svg>
);

/* ------------------------------------------------------------------ data */
// Shipped strings, admin/domains/_actions/_shared/staff-domain-action.ts. Reuse the constants.
const REASON_REQUIRED_ERROR = 'Add a reason so the audit log shows why this changed.';
const SAVE_FAILED_ERROR = "Couldn't save that change. Nothing was changed — try again.";

const TODAY = '15 Dec 2026';
const ENTITY_NAME = { AU: 'Balo AU', IE: 'Balo IE' };

const REGIONS = [
  { key: 'AU', label: 'Australia', sub: 'Always billed by Balo AU', locked: true },
  { key: 'EU', label: 'European Union', sub: 'All 27 EU countries, including Ireland' },
  {
    key: 'EUROPE_OTHER',
    label: 'Rest of Europe',
    sub: 'The UK, Switzerland, Norway and other countries outside the EU',
  },
  {
    key: 'ROW',
    label: 'Rest of the world',
    sub: 'Everywhere else, including the US and New Zealand',
  },
];

// The ADR-1066 seed. `rateBps: null` = not set yet (Balo IE's VAT rows start blank).
// SAMPLE: the Irish rate in the "active" state is a placeholder; staff enter the real rate.
function seedRules(ieRatesSet) {
  const ieRate = ieRatesSet ? 2300 : null;
  return [
    {
      id: 'au-in',
      entity: 'AU',
      who: 'Clients in Australia',
      label: 'GST',
      rateBps: 1000,
      note: '',
      enabled: true,
    },
    {
      id: 'au-out',
      entity: 'AU',
      who: 'Clients outside Australia',
      label: 'None',
      rateBps: 0,
      note: 'GST-free: export of services',
      enabled: true,
    },
    {
      id: 'ie-in',
      entity: 'IE',
      who: 'Clients in Ireland',
      label: 'VAT',
      rateBps: ieRate,
      note: '',
      enabled: true,
    },
    {
      id: 'ie-eu-valid',
      entity: 'IE',
      who: 'Other EU, with a valid VAT number',
      label: 'None',
      rateBps: 0,
      note: 'Reverse charge: customer accounts for VAT',
      enabled: true,
    },
    {
      id: 'ie-eu-none',
      entity: 'IE',
      who: 'Other EU, no valid VAT number',
      label: 'VAT',
      rateBps: ieRate,
      note: '',
      enabled: true,
    },
    {
      id: 'ie-out',
      entity: 'IE',
      who: 'Clients outside the EU',
      label: 'None',
      rateBps: 0,
      note: 'Outside the scope of EU VAT',
      enabled: true,
    },
  ];
}

function seedIe(stage) {
  if (stage === 'off') {
    return {
      legalName: '',
      vatNumber: '',
      address: '',
      currency: 'EUR',
      xero: false,
      active: false,
    };
  }
  return {
    legalName: 'Balo Technologies Ireland Ltd',
    vatNumber: 'IE 1234567TA',
    address: '1 Sample Street, Dublin 2, Ireland',
    currency: 'EUR',
    xero: true,
    active: stage === 'active',
  };
}

const AU_ENTITY = {
  legalName: 'Balo Technologies Pty Ltd',
  taxNumber: 'ABN 12 345 678 901',
  currency: 'AUD',
};

const pct = (bps) =>
  bps === null ? null : `${(bps / 100).toLocaleString('en-AU', { maximumFractionDigits: 2 })}%`;

function chargeText(rule) {
  if (rule.rateBps === null) return `${rule.label} — rate not set`;
  if (rule.rateBps === 0) return 'No tax';
  return `${rule.label} ${pct(rule.rateBps)}`;
}

const money = (dollars) => `A$${dollars.toLocaleString('en-AU')}`;
const gstOf = (dollars, bps = 1000) => Math.round((dollars * bps) / 10000);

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
    <div className="tb-toast" role={toast.tone === 'error' ? 'alert' : 'status'}>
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
      className="tb-btn"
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
    <span className="tb-badge" data-tone={tone}>
      {children}
    </span>
  );
}

function SectionCard({ title, description, right, children }) {
  return (
    <section className="tb-card">
      <header className="tb-card-head">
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
    <div className="tb-note">
      <Icon size={16} />
      <p>{children}</p>
    </div>
  );
}

function Attention({ title, tone, children }) {
  return (
    <div className="tb-warn" data-tone={tone} role="group" aria-label={title}>
      <IconAlert size={16} />
      <div>
        <h3>{title}</h3>
        {children}
      </div>
    </div>
  );
}

function StatusLine({ message }) {
  const ref = useRef(null);
  useEffect(() => {
    if (message && ref.current) ref.current.focus();
  }, [message]);
  return (
    <div className="tb-live" aria-live="polite">
      {message && (
        <p ref={ref} tabIndex={-1} className="tb-status">
          <IconCheck size={16} />
          {message}
        </p>
      )}
    </div>
  );
}

function Switch({ checked, onChange, label, disabled }) {
  return (
    <button
      type="button"
      role="switch"
      className="tb-switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!checked)}
    />
  );
}

/** The shipped StaffReasonField, with the placeholder made a prop. */
function ReasonField({ id, value, onChange, error, placeholder, disabled }) {
  const hintId = `${id}-hint`;
  const errorId = `${id}-error`;
  return (
    <div className="tb-field">
      <label htmlFor={id}>Reason</label>
      <textarea
        id={id}
        className="tb-textarea"
        rows={2}
        value={value}
        disabled={disabled}
        aria-required="true"
        aria-invalid={error !== null}
        aria-describedby={error === null ? hintId : `${hintId} ${errorId}`}
        placeholder={placeholder}
        onChange={(event) => onChange(event.target.value)}
      />
      <p id={hintId} className="tb-hint">
        Saved to the audit log with your name. Customers never see it.
      </p>
      {error !== null && (
        <p id={errorId} role="alert" className="tb-err">
          {error}
        </p>
      )}
    </div>
  );
}

/**
 * The inline panel every staff write goes through: what changes, the reason, one save.
 * `validate` returns an error string (or null) for the panel's own fields.
 */
function InlinePanel({
  id,
  title,
  warn,
  children,
  confirmLabel,
  placeholder,
  save,
  validate,
  onCancel,
  onDone,
  foot = 'Applies to new sales only. Anything already locked keeps its tax.',
}) {
  const [reason, setReason] = useState('');
  const [reasonError, setReasonError] = useState(null);
  const [saveError, setSaveError] = useState(null);
  const [busy, run] = useFakeAction();

  const submit = () => {
    const fieldError = validate ? validate() : null;
    const missingReason = reason.trim() === '';
    setReasonError(missingReason ? REASON_REQUIRED_ERROR : null);
    if (fieldError || missingReason) return;
    setSaveError(null);
    run(() => {
      if (save === 'fail') {
        setSaveError(SAVE_FAILED_ERROR);
        return;
      }
      onDone(reason.trim());
    });
  };

  return (
    <div className="tb-confirm" role="group" aria-label={title}>
      <p className="tb-confirm-title">{title}</p>
      {warn}
      {children}
      <ReasonField
        id={`${id}-reason`}
        value={reason}
        onChange={(value) => {
          setReason(value);
          if (reasonError && value.trim()) setReasonError(null);
        }}
        error={reasonError}
        placeholder={placeholder}
        disabled={busy}
      />
      {saveError && (
        <p role="alert" className="tb-err">
          {saveError}
        </p>
      )}
      <div className="tb-confirm-foot">
        <span>{foot}</span>
        <div>
          <Button kind="ghost" onClick={onCancel} disabled={busy}>
            Cancel
          </Button>
          <Button kind="primary" busy={busy} onClick={submit}>
            {confirmLabel}
          </Button>
        </div>
      </div>
    </div>
  );
}

/* ================================================================== 1. STAFF · TAX AND BILLING */

function ieChecklist(ie, rules) {
  const vatRates = rules.filter((r) => r.entity === 'IE' && r.label === 'VAT');
  return [
    ['Legal name', ie.legalName.trim() !== ''],
    ['VAT number', ie.vatNumber.trim() !== ''],
    ['Address', ie.address.trim() !== ''],
    ['Xero connected', ie.xero],
    ['Irish VAT rate set in the tax rules below', vatRates.every((r) => r.rateBps !== null)],
  ];
}

function IeDetailsForm({ ie, save, onCancel, onSaved }) {
  const [draft, setDraft] = useState(ie);
  const [touched, setTouched] = useState(false);
  const set = (key) => (event) => setDraft({ ...draft, [key]: event.target.value });
  const missing = (key) => touched && draft[key].trim() === '';

  return (
    <InlinePanel
      id="ie-details"
      title="Balo IE details"
      confirmLabel="Save details"
      placeholder="For example: Irish company registered, VAT number issued 12 Jan."
      save={save}
      foot="Saving details doesn't switch Balo IE on or move any client."
      validate={() => {
        setTouched(true);
        return ['legalName', 'vatNumber', 'address'].some((k) => draft[k].trim() === '')
          ? 'missing'
          : null;
      }}
      onCancel={onCancel}
      onDone={(reason) => onSaved(draft, reason)}
    >
      <div className="tb-fields" data-cols="2">
        <div className="tb-field">
          <label htmlFor="ie-legal">Legal name</label>
          <input
            id="ie-legal"
            className="tb-input"
            value={draft.legalName}
            onChange={set('legalName')}
            aria-invalid={missing('legalName')}
          />
          {missing('legalName') && <p className="tb-err">Add the company's legal name.</p>}
        </div>
        <div className="tb-field">
          <label htmlFor="ie-vat">VAT number</label>
          <input
            id="ie-vat"
            className="tb-input"
            value={draft.vatNumber}
            placeholder="IE 1234567AB"
            onChange={set('vatNumber')}
            aria-invalid={missing('vatNumber')}
          />
          {missing('vatNumber') && <p className="tb-err">Add the VAT number Revenue issued.</p>}
        </div>
      </div>
      <div className="tb-field">
        <label htmlFor="ie-address">Address on invoices</label>
        <textarea
          id="ie-address"
          className="tb-textarea"
          rows={2}
          value={draft.address}
          onChange={set('address')}
          aria-invalid={missing('address')}
        />
        {missing('address') && <p className="tb-err">Add the registered address.</p>}
      </div>
      <div className="tb-fields" data-cols="2">
        <div className="tb-field">
          <label htmlFor="ie-currency">Invoice currency</label>
          <select
            id="ie-currency"
            className="tb-select"
            value={draft.currency}
            onChange={set('currency')}
          >
            <option value="EUR">Euro (EUR)</option>
            <option value="AUD">Australian dollar (AUD)</option>
          </select>
        </div>
        <div className="tb-field">
          <span className="tb-label">Xero</span>
          {draft.xero ? (
            <span className="tb-badge" data-tone="success" style={{ height: 36, borderRadius: 8 }}>
              <IconCheck size={13} />
              Connected to its own Xero organisation
            </span>
          ) : (
            <Button
              kind="outline"
              size="md"
              icon={IconPlug}
              onClick={() => setDraft({ ...draft, xero: true })}
            >
              Connect Xero
            </Button>
          )}
        </div>
      </div>
    </InlinePanel>
  );
}

function RuleEditForm({ rule, save, onCancel, onSaved }) {
  const [label, setLabel] = useState(rule.label);
  const [rate, setRate] = useState(rule.rateBps === null ? '' : String(rule.rateBps / 100));
  const [note, setNote] = useState(rule.note);
  const [rateError, setRateError] = useState(null);
  const [labelError, setLabelError] = useState(null);

  const parsedBps = /^\d{1,3}(\.\d{1,2})?$/.test(rate.trim())
    ? Math.round(parseFloat(rate) * 100)
    : null;
  const after = { ...rule, label: label.trim(), rateBps: parsedBps, note: note.trim() };
  const changed =
    after.label !== rule.label || after.rateBps !== rule.rateBps || after.note !== rule.note;

  return (
    <InlinePanel
      id={`rule-${rule.id}`}
      title={`${ENTITY_NAME[rule.entity]} · ${rule.who}`}
      confirmLabel="Save rule"
      placeholder="For example: GST rate changed by law from 1 July."
      save={save}
      validate={() => {
        const badRate = parsedBps === null || parsedBps > 10000;
        const badLabel = parsedBps > 0 && label.trim() === '';
        setRateError(badRate ? 'Enter a rate from 0 to 100, with up to two decimals.' : null);
        setLabelError(badLabel ? 'Name the tax, for example GST or VAT.' : null);
        return badRate || badLabel ? 'invalid' : null;
      }}
      onCancel={onCancel}
      onDone={(reason) => onSaved(after, reason)}
    >
      <div className="tb-fields" data-cols="3">
        <div className="tb-field">
          <label htmlFor={`${rule.id}-label`}>Tax name</label>
          <input
            id={`${rule.id}-label`}
            className="tb-input"
            value={label}
            onChange={(e) => setLabel(e.target.value)}
            aria-invalid={labelError !== null}
          />
          {labelError && <p className="tb-err">{labelError}</p>}
        </div>
        <div className="tb-field">
          <label htmlFor={`${rule.id}-rate`}>Rate</label>
          <div className="tb-suffix">
            <input
              id={`${rule.id}-rate`}
              className="tb-input tb-num"
              inputMode="decimal"
              value={rate}
              placeholder="0"
              onChange={(e) => setRate(e.target.value)}
              aria-invalid={rateError !== null}
            />
            <span>%</span>
          </div>
          {rateError && <p className="tb-err">{rateError}</p>}
        </div>
        <div className="tb-field">
          <label htmlFor={`${rule.id}-note`}>Invoice note</label>
          <input
            id={`${rule.id}-note`}
            className="tb-input"
            value={note}
            placeholder="Optional"
            onChange={(e) => setNote(e.target.value)}
          />
        </div>
      </div>
      {changed && parsedBps !== null && (
        <p className="tb-diff">
          <s>{chargeText(rule)}</s>
          <span aria-hidden="true">→</span>
          <b>{chargeText(after)}</b>
        </p>
      )}
    </InlinePanel>
  );
}

function RuleToggleForm({ rule, save, onCancel, onSaved }) {
  const turningOff = rule.enabled;
  return (
    <InlinePanel
      id={`toggle-${rule.id}`}
      title={turningOff ? `Switch off: ${rule.who}` : `Switch on: ${rule.who}`}
      confirmLabel={turningOff ? 'Switch off' : 'Switch on'}
      placeholder={
        turningOff ? 'Why this rule should stop applying.' : 'Why this rule applies again.'
      }
      save={save}
      warn={
        turningOff ? (
          <Attention title="Invoices for these clients will be held">
            <p>
              No other {ENTITY_NAME[rule.entity]} rule covers "{rule.who}". While this rule is off,
              their invoices are held and they can't top up by hand. Automatic top-ups and
              end-of-call charges still go through without tax. The admin queue shows each one.
            </p>
          </Attention>
        ) : null
      }
      onCancel={onCancel}
      onDone={(reason) => onSaved({ ...rule, enabled: !rule.enabled }, reason)}
    />
  );
}

function RouteForm({ region, from, to, save, onCancel, onSaved }) {
  return (
    <InlinePanel
      id={`route-${region.key}`}
      title={`${region.label}: ${ENTITY_NAME[from]} → ${ENTITY_NAME[to]}`}
      confirmLabel="Change billing company"
      placeholder="For example: Irish entity live, EU clients billed from Dublin from 1 March."
      save={save}
      foot={null}
      onCancel={onCancel}
      onDone={(reason) => onSaved(reason)}
    >
      <dl className="tb-dl">
        <div>
          <dt>Changes</dt>
          <dd>
            Proposals whose tax locks after you save, and new top-ups, are billed by{' '}
            {ENTITY_NAME[to]} under its rules.
          </dd>
        </div>
        <div>
          <dt>Stays as it is</dt>
          <dd>Projects already locked, invoices already sent, and credit already bought.</dd>
        </div>
      </dl>
    </InlinePanel>
  );
}

function IeOnForm({ save, onCancel, onSaved }) {
  return (
    <InlinePanel
      id="ie-on"
      title="Switch on Balo IE"
      confirmLabel="Switch on"
      placeholder="For example: VAT registration confirmed, Xero set up by the accountant."
      save={save}
      foot="No client moves until you point a region to Balo IE."
      onCancel={onCancel}
      onDone={(reason) => onSaved(reason)}
    >
      <p className="tb-fine" style={{ fontSize: 13 }}>
        Balo IE becomes available in Who bills whom. Its tax rules start applying once a region
        points to it.
      </p>
    </InlinePanel>
  );
}

function ConfigPage({ canAct, ieStage, save, notes, onToast }) {
  const [ie, setIe] = useState(() => seedIe(ieStage));
  const [rules, setRules] = useState(() => seedRules(ieStage === 'active'));
  const [routing, setRouting] = useState({ AU: 'AU', EU: 'AU', EUROPE_OTHER: 'AU', ROW: 'AU' });
  const [open, setOpen] = useState(null); // { kind, id, to? }
  const [status, setStatus] = useState(null);
  const [log, setLog] = useState([
    { what: 'Tax rules and billing companies set up from ADR-1066', who: 'Balo', when: TODAY },
  ]);

  const record = (what, reason, message) => {
    setLog((rows) => [{ what, who: 'Yomi Joseph', when: TODAY, reason }, ...rows]);
    setStatus(message);
    setOpen(null);
  };
  const isOpen = (kind, id) => open && open.kind === kind && open.id === id;
  const toggleOpen = (kind, id, extra) => {
    setStatus(null);
    setOpen(isOpen(kind, id) ? null : { kind, id, ...extra });
  };

  const checklist = ieChecklist(ie, rules);
  const ieReady = checklist.every(([, done]) => done);
  const ieHasDetails = ie.legalName !== '';

  const saveRule = (after, reason, verb) => {
    setRules((rows) => rows.map((r) => (r.id === after.id ? after : r)));
    record(
      `${verb} ${ENTITY_NAME[after.entity]} · ${after.who}`,
      reason,
      `Saved. ${after.who} billed by ${ENTITY_NAME[after.entity]}: ${after.enabled ? chargeText(after) : 'rule off'}.`
    );
  };

  return (
    <>
      <Notes show={notes}>
        <Note>
          Reached from Config &amp; catalogue → "Tax and billing". Route /admin/config/tax.
        </Note>
        <Note>
          Every change is its own inline panel with a reason, like the staff domains page. There is
          no page-level Save and no "Add rule": new kinds of rule are a code change (ADR-1066).
        </Note>
        <Note>
          Try: edit a rule's rate, switch a rule off, set up Balo IE, then point the EU at it.
        </Note>
      </Notes>

      <main className="tb-page">
        <button
          type="button"
          className="tb-back"
          onClick={() => onToast({ message: 'Prototype: back to Config & catalogue.' })}
        >
          <IconChevronLeft size={16} />
          Back to Config &amp; catalogue
        </button>
        <header className="tb-head">
          <span className="tb-tile" aria-hidden="true">
            <IconReceipt size={20} />
          </span>
          <div style={{ minWidth: 0 }}>
            <h1>Tax and billing</h1>
            <p className="tb-meta">
              Which Balo company invoices each client, and the tax it adds. Changes apply to new
              sales only.
            </p>
          </div>
        </header>

        {!canAct && (
          <InfoNote icon={IconLock}>
            You can see these settings. Changing them needs the Manage billing config permission.
          </InfoNote>
        )}

        <StatusLine message={status} />

        {/* ---------------- billing companies ---------------- */}
        <SectionCard
          title="Billing companies"
          description="The Balo companies that send invoices and tax invoices."
        >
          <ul className="tb-list">
            <li>
              <div className="tb-row">
                <span className="tb-icon" aria-hidden="true">
                  <IconBuilding size={18} />
                </span>
                <div className="tb-row-text">
                  <div className="tb-row-name">
                    <span>Balo AU</span>
                    <Badge tone="success">Active</Badge>
                  </div>
                  <p className="tb-row-meta">
                    {AU_ENTITY.legalName} · {AU_ENTITY.taxNumber} · Invoices in {AU_ENTITY.currency}{' '}
                    · Xero connected
                  </p>
                </div>
                {canAct && (
                  <div className="tb-row-action">
                    <Button
                      kind="ghost"
                      icon={IconPencil}
                      onClick={() => onToast({ message: 'Prototype: same form as Balo IE.' })}
                    >
                      Edit
                    </Button>
                  </div>
                )}
              </div>
            </li>
            <li>
              <div className="tb-row">
                <span className="tb-icon" aria-hidden="true">
                  <IconBuilding size={18} />
                </span>
                <div className="tb-row-text">
                  <div className="tb-row-name">
                    <span>Balo IE</span>
                    {ie.active ? (
                      <Badge tone="success">Active</Badge>
                    ) : ieReady ? (
                      <Badge tone="primary">Ready to switch on</Badge>
                    ) : (
                      <Badge tone="muted">Off</Badge>
                    )}
                  </div>
                  <p className="tb-row-meta">
                    {ieHasDetails
                      ? `${ie.legalName} · ${ie.vatNumber} · Invoices in ${ie.currency}${ie.xero ? ' · Xero connected' : ''}`
                      : 'Not set up yet. Add its details to switch it on.'}
                  </p>
                  {!ie.active && (
                    <ul className="tb-check" aria-label="Needed before switching on">
                      {checklist.map(([label, done]) => (
                        <li key={label} data-done={done}>
                          {done ? <IconCheck size={14} /> : <IconCircle size={14} />}
                          {label}
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
                {canAct && (
                  <div className="tb-row-action">
                    <Button
                      kind={ieHasDetails ? 'ghost' : 'outline'}
                      icon={ieHasDetails ? IconPencil : undefined}
                      onClick={() => toggleOpen('ie-details', 'IE')}
                    >
                      {ieHasDetails ? 'Edit' : 'Add details'}
                    </Button>
                    {!ie.active && (
                      <Button
                        kind="primary"
                        disabled={!ieReady}
                        onClick={() => toggleOpen('ie-on', 'IE')}
                      >
                        Switch on
                      </Button>
                    )}
                  </div>
                )}
              </div>
              {isOpen('ie-details', 'IE') && (
                <IeDetailsForm
                  ie={ie}
                  save={save}
                  onCancel={() => setOpen(null)}
                  onSaved={(draft, reason) => {
                    setIe({ ...draft, active: ie.active });
                    record('Updated Balo IE details', reason, 'Balo IE details saved.');
                  }}
                />
              )}
              {isOpen('ie-on', 'IE') && (
                <IeOnForm
                  save={save}
                  onCancel={() => setOpen(null)}
                  onSaved={(reason) => {
                    setIe({ ...ie, active: true });
                    record(
                      'Switched on Balo IE',
                      reason,
                      'Balo IE is on. Point a region to it to start using it.'
                    );
                  }}
                />
              )}
            </li>
          </ul>
        </SectionCard>

        {/* ---------------- who bills whom ---------------- */}
        <SectionCard
          title="Who bills whom"
          description="Which company invoices a client, by where the client is based."
        >
          <ul className="tb-list">
            {REGIONS.map((region) => {
              const current = routing[region.key];
              const pending = isOpen('route', region.key) ? open.to : current;
              return (
                <li key={region.key}>
                  <div className="tb-row">
                    <span className="tb-icon" aria-hidden="true">
                      <IconGlobe size={18} />
                    </span>
                    <div className="tb-row-text">
                      <div className="tb-row-name">
                        <span>{region.label}</span>
                      </div>
                      <p className="tb-row-meta">{region.sub}</p>
                    </div>
                    <div className="tb-row-action">
                      {region.locked ? (
                        <span className="tb-badge" data-tone="muted">
                          <IconLock size={12} />
                          Balo AU
                        </span>
                      ) : (
                        <select
                          className="tb-select"
                          style={{ width: 150 }}
                          aria-label={`Billing company for ${region.label}`}
                          value={pending}
                          disabled={!canAct}
                          onChange={(e) => {
                            const to = e.target.value;
                            setStatus(null);
                            setOpen(to === current ? null : { kind: 'route', id: region.key, to });
                          }}
                        >
                          <option value="AU">Balo AU</option>
                          <option value="IE" disabled={!ie.active}>
                            {ie.active ? 'Balo IE' : 'Balo IE (off)'}
                          </option>
                        </select>
                      )}
                    </div>
                  </div>
                  {isOpen('route', region.key) && (
                    <RouteForm
                      region={region}
                      from={current}
                      to={open.to}
                      save={save}
                      onCancel={() => setOpen(null)}
                      onSaved={(reason) => {
                        setRouting({ ...routing, [region.key]: open.to });
                        record(
                          `${region.label} now billed by ${ENTITY_NAME[open.to]}`,
                          reason,
                          `${region.label} is now billed by ${ENTITY_NAME[open.to]}.`
                        );
                      }}
                    />
                  )}
                </li>
              );
            })}
          </ul>
          {!ie.active && (
            <p className="tb-fine" style={{ marginTop: 14 }}>
              Switch on Balo IE to point a region to it.
            </p>
          )}
        </SectionCard>

        {/* ---------------- tax rules ---------------- */}
        <SectionCard
          title="Tax rules"
          description="The tax each company adds, by where the client is. Change a rule's name, rate or invoice note, or switch it off."
        >
          {['AU', 'IE'].map((entity) => {
            const muted = entity === 'IE' && !ie.active;
            return (
              <div key={entity} className="tb-group">
                <h3 className="tb-group-head">
                  {ENTITY_NAME[entity]}
                  {muted && <Badge tone="muted">Off · applies once switched on</Badge>}
                </h3>
                <ul className="tb-list">
                  {rules
                    .filter((r) => r.entity === entity)
                    .map((rule) => (
                      <li key={rule.id}>
                        <div className="tb-row" data-muted={muted || !rule.enabled}>
                          <span className="tb-icon" aria-hidden="true">
                            <IconPercent size={16} />
                          </span>
                          <div className="tb-row-text">
                            <div className="tb-row-name">
                              <span>{rule.who}</span>
                              {rule.rateBps === null ? (
                                <Badge tone="warning">Rate not set</Badge>
                              ) : !rule.enabled ? (
                                <Badge tone="danger">Off · invoices held</Badge>
                              ) : null}
                            </div>
                            <p className="tb-row-meta">
                              {chargeText(rule)}
                              {rule.note && ` · Invoice note: "${rule.note}"`}
                            </p>
                          </div>
                          <div className="tb-row-action">
                            {canAct && (
                              <Button
                                kind="ghost"
                                icon={IconPencil}
                                onClick={() => toggleOpen('rule', rule.id)}
                              >
                                Edit
                              </Button>
                            )}
                            <Switch
                              checked={rule.enabled}
                              label={`${rule.who}, ${ENTITY_NAME[rule.entity]}`}
                              disabled={!canAct}
                              onChange={() => toggleOpen('toggle', rule.id)}
                            />
                          </div>
                        </div>
                        {isOpen('rule', rule.id) && (
                          <RuleEditForm
                            rule={rule}
                            save={save}
                            onCancel={() => setOpen(null)}
                            onSaved={(after, reason) => saveRule(after, reason, 'Edited')}
                          />
                        )}
                        {isOpen('toggle', rule.id) && (
                          <RuleToggleForm
                            rule={rule}
                            save={save}
                            onCancel={() => setOpen(null)}
                            onSaved={(after, reason) =>
                              saveRule(
                                after,
                                reason,
                                after.enabled ? 'Switched on' : 'Switched off'
                              )
                            }
                          />
                        )}
                      </li>
                    ))}
                </ul>
              </div>
            );
          })}
          <p className="tb-fine" style={{ marginTop: 16 }}>
            A client whose work is delivered to a team in Australia is flagged on their request, and
            gets GST. Other new kinds of rule need a code change.
          </p>
        </SectionCard>

        {/* ---------------- recent changes ---------------- */}
        <SectionCard
          title="Recent changes"
          description="Every change to this page, with who made it and why."
        >
          <ul className="tb-log">
            {log.slice(0, 6).map((row, i) => (
              <li key={`${row.what}-${i}`}>
                <IconHistory size={14} />
                <div>
                  <b>{row.what}</b>
                  <span>
                    {row.who} · {row.when}
                    {row.reason ? ` · "${row.reason}"` : ''}
                  </span>
                </div>
              </li>
            ))}
          </ul>
        </SectionCard>
      </main>
    </>
  );
}

/* ================================================================== 2. EXPERT · PROPOSAL PRICE */

function MoneyField({ label, value, suffix, large, help, changed }) {
  return (
    <div className="cp-money">
      <label>{label}</label>
      <div className="box">
        <span>A$</span>
        <input className="tb-num" defaultValue={value} data-large={large} aria-label={label} />
        {suffix && <i>{suffix}</i>}
      </div>
      <p className="cp-help">{changed ? <mark>{help}</mark> : help}</p>
    </div>
  );
}

function BuilderScreen({ method, notes }) {
  const fixed = method === 'fixed';
  return (
    <>
      <Notes show={notes}>
        <Note>
          Only the highlighted help text changes (pricing-section.tsx). The builder shows no tax
          figures: the expert never sees the client's price, so the tax on it stays hidden too.
        </Note>
        <Note>
          The line exists to stop experts who usually quote GST-inclusive from adding GST
          themselves, so the client would pay it twice.
        </Note>
      </Notes>
      <main className="cp-wrap">
        <section className="cp-card">
          <p className="cp-step">Step 3 of 5</p>
          <h2>Pricing</h2>
          <p>How you'll charge for this project.</p>
          <div className="cp-methods" aria-hidden="true">
            <span data-on={fixed}>Fixed price</span>
            <span data-on={!fixed}>Time &amp; materials</span>
          </div>

          {fixed ? (
            <>
              <div style={{ maxWidth: 320 }}>
                <MoneyField
                  key="fixed-price"
                  label="Project price"
                  value="15,000"
                  large
                  changed
                  help="The full amount you'll receive, excluding GST. Any GST is added to the client's invoice automatically."
                />
              </div>
              <span className="cp-sub">Payment schedule</span>
              <div className="cp-chips" aria-hidden="true">
                <span>100% upfront</span>
                <span data-on="true">30 / 70</span>
                <span>50 / 50</span>
                <span>Custom</span>
              </div>
              <div className="cp-inst">
                <span>Kick-off</span>
                <span className="tb-num">30%</span>
                <span className="tb-num">{money(4500)}</span>
              </div>
              <div className="cp-inst">
                <span>On delivery</span>
                <span className="tb-num">70%</span>
                <span className="tb-num">{money(10500)}</span>
              </div>
            </>
          ) : (
            <>
              <div className="cp-grid">
                <MoneyField
                  key="tm-rate"
                  label="Hourly rate"
                  value="180"
                  suffix="/hr"
                  changed
                  help="What you'll bill per hour, excluding GST. Any GST is added to the client's invoice automatically."
                />
                <MoneyField
                  key="tm-deposit"
                  label="Deposit"
                  value="2,000"
                  help="Paid before work starts."
                />
              </div>
              <div className="cp-est">
                <div>
                  <b>Estimated total</b>
                  <p>40h at {money(180)}/hr</p>
                </div>
                <span className="tb-num" style={{ fontWeight: 600 }}>
                  ≈ {money(7200)}
                </span>
              </div>
            </>
          )}
        </section>
      </main>
    </>
  );
}

/* ================================================================== 3. CLIENT · PROPOSAL */

const CLIENT_PRICE = 18000; // sample client price (after Balo's fee; never shown to the expert)
const CLIENT_TM_ESTIMATE = 8640;
const CLIENT_TM_RATE = 216;
const CLIENT_TM_DEPOSIT = 2400;

function TaxStrip({ country, fixed, onAddCountry }) {
  if (country === 'none') {
    return (
      <div className="pd-strip">
        <div className="pd-strip-ask">
          <span>Add your company's country to see if GST applies.</span>
          <Button kind="outline" onClick={onAddCountry}>
            Add country
          </Button>
        </div>
      </div>
    );
  }
  if (country === 'NZ') {
    return (
      <div className="pd-strip">
        <div className="pd-strip-row">
          <span>GST-free: export of services</span>
        </div>
        <div className="pd-strip-row" data-strong="true">
          <span>{fixed ? 'Total' : 'Estimated total'}</span>
          <span>
            {fixed ? '' : 'about '}
            {money(fixed ? CLIENT_PRICE : CLIENT_TM_ESTIMATE)}
          </span>
        </div>
        <p className="tb-fine">
          Worked out for a company in New Zealand. Confirmed when you add billing details.
        </p>
      </div>
    );
  }
  const base = fixed ? CLIENT_PRICE : CLIENT_TM_ESTIMATE;
  const gst = gstOf(base);
  return (
    <div className="pd-strip">
      <div className="pd-strip-row">
        <span>GST (10%)</span>
        <span>
          {fixed ? '' : 'about '}
          {money(gst)}
        </span>
      </div>
      <div className="pd-strip-row" data-strong="true">
        <span>{fixed ? 'Total including GST' : 'Estimated total including GST'}</span>
        <span>
          {fixed ? '' : 'about '}
          {money(base + gst)}
        </span>
      </div>
      <p className="tb-fine">
        Worked out for a company in Australia. Confirmed when you add billing details.
        {!fixed && ' GST is added to each invoice.'}
      </p>
    </div>
  );
}

function acceptRows(country, fixed) {
  const au = country === 'AU';
  const withGst = (amount) => (au ? amount + gstOf(amount) : amount);
  const gstNote = (amount) => (au ? `, incl. ${money(gstOf(amount))} GST` : '');
  if (fixed) {
    const due = Math.round(CLIENT_PRICE * 0.3);
    const then = CLIENT_PRICE - due;
    return [
      [
        'Total',
        au ? `${money(CLIENT_PRICE)} + GST` : money(CLIENT_PRICE),
        au ? 'Fixed price' : 'Fixed price · GST-free',
      ],
      ['Due now', money(withGst(due)), `30% deposit${gstNote(due)}`],
      ['Then', money(withGst(then)), `on delivery${gstNote(then)}`],
    ];
  }
  return [
    [
      'Estimate',
      au ? `${money(CLIENT_TM_ESTIMATE)} + GST` : money(CLIENT_TM_ESTIMATE),
      `Time & materials at ${money(CLIENT_TM_RATE)}/hr${au ? ' + GST' : ''}`,
    ],
    ['Due now', money(withGst(CLIENT_TM_DEPOSIT)), `deposit${gstNote(CLIENT_TM_DEPOSIT)}`],
    ['Then', au ? 'Monthly + GST' : 'Monthly', 'billed against time worked'],
  ];
}

function AcceptDialog({ country, fixed, onClose }) {
  const rows = acceptRows(country, fixed);
  return (
    <div className="md-overlay" role="presentation" onClick={onClose}>
      <div
        className="md-card"
        role="dialog"
        aria-modal="true"
        aria-labelledby="accept-title"
        onClick={(e) => e.stopPropagation()}
      >
        <h2 id="accept-title">Accept Priya's proposal?</h2>
        <p>You'll add billing details next, then pay the first invoice to start.</p>
        <dl className="md-rows">
          {rows.map(([term, value, sub]) => (
            <div key={term}>
              <dt>{term}</dt>
              <dd>
                <b>{value}</b>
                <span>{sub}</span>
              </dd>
            </div>
          ))}
        </dl>
        <div className="md-foot">
          <Button kind="ghost" size="md" onClick={onClose}>
            Not yet
          </Button>
          <Button kind="primary" size="md" onClick={onClose}>
            Accept proposal
          </Button>
        </div>
      </div>
    </div>
  );
}

function ClientScreen({ country, method, dialog, notes, onAddCountry, onDialog }) {
  const fixed = method === 'fixed';
  const au = country === 'AU';
  const amount = fixed ? CLIENT_PRICE : CLIENT_TM_ESTIMATE;
  return (
    <>
      <Notes show={notes}>
        <Note>
          The big number stays the price before tax so proposals compare like-for-like. The strip
          under it adds the tax from the rule table: a live preview, stored nowhere until the tax
          locks at kickoff.
        </Note>
        <Note>
          The PDF draws the same strip. The accept dialog's Due now and Then include GST: that's
          what gets paid. Only the dialog's rows change; its heading and copy here are abbreviated.
        </Note>
        {country === 'none' && (
          <Note>
            Only companies created before ADR-1066 lack a country. "Add country" saves it on the
            company.
          </Note>
        )}
      </Notes>
      <main className="pd-wrap">
        <div className="pd-top">
          <p>Proposal from Priya Nair @ Cloudline</p>
          <h1>Salesforce CPQ rollout</h1>
          <span className="pd-pill">{fixed ? 'Fixed price' : 'Time & materials'}</span>
        </div>

        <div className="pd-box">
          <div className="pd-box-head">
            <p className="pd-label">{fixed ? 'Fixed price' : 'Estimated total'}</p>
            <p className="pd-amount">
              {money(amount)}
              {!fixed && <small> est.</small>}
              {au && <small> + GST</small>}
            </p>
          </div>
          <TaxStrip country={country} fixed={fixed} onAddCountry={onAddCountry} />
          <dl className="pd-cells">
            <div>
              <dt>Pricing</dt>
              <dd>{fixed ? 'Fixed price' : 'Time & materials'}</dd>
            </div>
            <div>
              <dt>Payment</dt>
              <dd>{fixed ? '30% upfront' : `${money(CLIENT_TM_DEPOSIT)} deposit`}</dd>
            </div>
            <div>
              <dt>Est. timeline</dt>
              <dd>~6 weeks</dd>
            </div>
            <div>
              <dt>Milestones</dt>
              <dd>3</dd>
            </div>
          </dl>
        </div>

        <section className="pd-section">
          <h2>Payment terms</h2>
          {fixed ? (
            <ul className="pd-terms">
              <li>
                <span>Kick-off</span>
                <span className="m">30%</span>
                <span className="r">
                  {money(CLIENT_PRICE * 0.3)}
                  {au ? ' + GST' : ''}
                </span>
              </li>
              <li>
                <span>On delivery</span>
                <span className="m">70%</span>
                <span className="r">
                  {money(CLIENT_PRICE * 0.7)}
                  {au ? ' + GST' : ''}
                </span>
              </li>
            </ul>
          ) : (
            <ul className="pd-terms">
              <li>
                <span>Deposit on acceptance</span>
                <span className="m" />
                <span className="r">
                  {money(CLIENT_TM_DEPOSIT)}
                  {au ? ' + GST' : ''}
                </span>
              </li>
              <li>
                <span>Then monthly, against time worked</span>
                <span className="m" />
                <span className="r">
                  {money(CLIENT_TM_RATE)}/hr{au ? ' + GST' : ''}
                </span>
              </li>
            </ul>
          )}
          {au && (
            <p className="tb-fine" style={{ marginTop: 10 }}>
              Each invoice adds GST at 10%.
            </p>
          )}
        </section>

        <div className="pd-actions">
          <Button kind="outline" size="md">
            Ask a question
          </Button>
          <Button kind="primary" size="md" onClick={() => onDialog(true)}>
            Accept proposal
          </Button>
        </div>
      </main>
      {dialog && (
        <AcceptDialog
          country={country === 'none' ? 'AU' : country}
          fixed={fixed}
          onClose={() => onDialog(false)}
        />
      )}
    </>
  );
}

/* ================================================================== 4. STAFF · KICKOFF BILLING */

const KICKOFF = {
  locked: {
    legalName: 'Northwind Logistics Pty Ltd',
    country: 'Australia',
    taxIdLabel: 'ABN',
    taxId: '51 824 753 556',
    billing: 'confirmed',
  },
  changed: {
    legalName: 'Northwind Logistics Ltd',
    country: 'New Zealand',
    companyCountry: 'Australia',
    taxIdLabel: 'NZBN',
    taxId: '9429041234567',
    billing: 'confirmed',
  },
  overseas: {
    legalName: 'Contoso Inc.',
    country: 'United States',
    taxIdLabel: 'EIN',
    taxId: '—',
    billing: 'waiting',
  },
  norule: {
    legalName: 'Northwind Logistics Pty Ltd',
    country: 'Australia',
    taxIdLabel: 'ABN',
    taxId: '51 824 753 556',
    billing: 'confirmed',
  },
};

function TaxSection({ kase, save, onOpenRules }) {
  const [teamInAu, setTeamInAu] = useState(false);
  const [flagOpen, setFlagOpen] = useState(false);
  const due = Math.round(CLIENT_PRICE * 0.3);

  if (kase === 'locked') {
    return (
      <div className="kb-sec">
        <h4>
          <IconReceipt size={13} />
          Tax
        </h4>
        <div className="kb-lock">
          <b>GST 10%</b>
          <Badge tone="primary">
            <IconLock size={12} />
            Locked {TODAY}
          </Badge>
        </div>
        <dl className="kb-rows">
          <div>
            <dt>Billed by</dt>
            <dd>Balo AU</dd>
          </div>
          <div>
            <dt>Rule</dt>
            <dd>Clients in Australia</dd>
          </div>
          <div>
            <dt>Upfront invoice</dt>
            <dd className="tb-num">
              {money(due)} + {money(gstOf(due))} GST = {money(due + gstOf(due))}
            </dd>
          </div>
        </dl>
        <p className="tb-fine" style={{ marginTop: 6 }}>
          Locked when the client confirmed billing details. Later rule changes don't touch this
          project.
        </p>
      </div>
    );
  }

  if (kase === 'changed') {
    return (
      <div className="kb-sec">
        <h4>
          <IconReceipt size={13} />
          Tax
        </h4>
        <div className="kb-lock">
          <b>GST-free: export of services</b>
          <Badge tone="primary">
            <IconLock size={12} />
            Locked {TODAY}
          </Badge>
        </div>
        <Attention title="Tax changed when billing details were confirmed">
          <p>
            The company's country said Australia; the billing details say New Zealand. The upfront
            invoice is {money(due)}, not {money(due + gstOf(due))}. The client sees the new total on
            the invoice.
          </p>
        </Attention>
        <dl className="kb-rows" style={{ marginTop: 8 }}>
          <div>
            <dt>Billed by</dt>
            <dd>Balo AU</dd>
          </div>
          <div>
            <dt>Rule</dt>
            <dd>Clients outside Australia</dd>
          </div>
        </dl>
      </div>
    );
  }

  if (kase === 'norule') {
    return (
      <div className="kb-sec">
        <h4>
          <IconReceipt size={13} />
          Tax
        </h4>
        <Attention title="Upfront invoice held: no tax rule applies" tone="danger">
          <p>
            Balo AU's rule for clients in Australia is switched off, so the tax can't lock and the
            invoice isn't created. This is in the admin queue and clears itself once a rule applies.
          </p>
          <Button kind="outline" onClick={onOpenRules}>
            Open tax rules
          </Button>
        </Attention>
      </div>
    );
  }

  // overseas, billing details not confirmed yet: the only time the flag can change
  return (
    <div className="kb-sec">
      <h4>
        <IconReceipt size={13} />
        Tax
      </h4>
      <div className="kb-lock">
        <b>{teamInAu ? 'GST 10% (team in Australia)' : 'GST-free: export of services'}</b>
        <Badge tone="muted">Preview · locks at billing</Badge>
      </div>
      <div className="kb-flag">
        <input
          id="team-au"
          type="checkbox"
          checked={teamInAu || flagOpen}
          disabled={flagOpen}
          onChange={() => setFlagOpen(true)}
        />
        <div>
          <label htmlFor="team-au">Work is delivered to a team in Australia</label>
          <p className="tb-fine">
            For an overseas client buying work for its Australian team. Adds GST.
          </p>
        </div>
      </div>
      {flagOpen && (
        <InlinePanel
          id="team-au-flag"
          title={teamInAu ? 'Remove: team in Australia' : 'Apply GST: team in Australia'}
          confirmLabel={teamInAu ? 'Remove' : 'Apply GST'}
          placeholder="For example: the work is for Contoso's Sydney office."
          save={save}
          foot="Can change until the client confirms billing details."
          onCancel={() => setFlagOpen(false)}
          onDone={() => {
            setTeamInAu(!teamInAu);
            setFlagOpen(false);
          }}
        />
      )}
    </div>
  );
}

function KickoffScreen({ kase, save, notes, onOpenRules }) {
  const c = KICKOFF[kase];
  const showGst = kase === 'locked';
  return (
    <>
      <Notes show={notes}>
        <Note>
          admin-kickoff-billing-panel.tsx gains a third section, "Tax", between the two that exist.
        </Note>
        {kase === 'overseas' && (
          <Note>
            The "team in Australia" box shows only for a client outside Australia, and only before
            the tax locks. Ticking it opens the usual reason panel.
          </Note>
        )}
        {kase === 'norule' && (
          <Note>"Open tax rules" goes to screen 1. The admin_alerts row clears itself.</Note>
        )}
      </Notes>
      <main className="kb-wrap">
        <section className="kb-card">
          <h3>Billing &amp; payment terms</h3>
          <div className="kb-sec">
            <h4>
              <IconBuilding size={13} />
              Company billing
            </h4>
            {c.billing === 'waiting' ? (
              <>
                <dl className="kb-rows">
                  <div>
                    <dt>Company</dt>
                    <dd>{c.legalName}</dd>
                  </div>
                  <div>
                    <dt>Country (company profile)</dt>
                    <dd>{c.country}</dd>
                  </div>
                </dl>
                <p className="tb-fine" style={{ marginTop: 6 }}>
                  Waiting for the client to confirm billing details.
                </p>
              </>
            ) : (
              <dl className="kb-rows">
                <div>
                  <dt>Legal name</dt>
                  <dd>{c.legalName}</dd>
                </div>
                <div>
                  <dt>Country</dt>
                  <dd>{c.country}</dd>
                </div>
                <div>
                  <dt>{c.taxIdLabel}</dt>
                  <dd className="tb-num">{c.taxId}</dd>
                </div>
              </dl>
            )}
          </div>

          <TaxSection key={kase} kase={kase} save={save} onOpenRules={onOpenRules} />

          <div className="kb-sec">
            <h4>
              <IconCard size={13} />
              Payment terms
            </h4>
            <dl className="kb-rows">
              <div>
                <dt>Pricing method</dt>
                <dd>Fixed price</dd>
              </div>
              <div>
                <dt>Total</dt>
                <dd className="tb-num">
                  {money(CLIENT_PRICE)}
                  {showGst ? ' + GST' : ''}
                </dd>
              </div>
              <div>
                <dt>Kick-off · 30%</dt>
                <dd className="tb-num">{money(CLIENT_PRICE * 0.3)}</dd>
              </div>
              <div>
                <dt>On delivery · 70%</dt>
                <dd className="tb-num">{money(CLIENT_PRICE * 0.7)}</dd>
              </div>
            </dl>
          </div>
        </section>
      </main>
    </>
  );
}

/* ================================================================== root */

export default function TaxAndBilling({ initialScreen = 'config' }) {
  const [screen, setScreen] = useState(initialScreen);
  const [notes, setNotes] = useState(true);
  const [toast, setToast] = useState(null);
  const dismissToast = useCallback(() => setToast(null), []);

  // screen 1
  const [canAct, setCanAct] = useState(true);
  const [ieStage, setIeStage] = useState('off');
  const [save, setSave] = useState('ok');
  // screen 2
  const [method, setMethod] = useState('fixed');
  // screen 3
  const [country, setCountry] = useState('AU');
  const [dialog, setDialog] = useState(false);
  // screen 4
  const [kase, setKase] = useState('locked');

  return (
    <div className="tb-root">
      <style>{CSS}</style>
      <div className="proto-bar">
        <Seg
          label="Screen"
          value={screen}
          onChange={setScreen}
          options={[
            ['config', 'Staff · Tax and billing'],
            ['builder', 'Expert · Proposal price'],
            ['client', 'Client · Proposal'],
            ['kickoff', 'Staff · Kickoff billing'],
          ]}
        />
        {screen === 'config' && (
          <>
            <Seg
              label="Access"
              value={canAct}
              onChange={setCanAct}
              options={[
                [true, 'Can change'],
                [false, 'View only'],
              ]}
            />
            <Seg
              label="Balo IE"
              value={ieStage}
              onChange={setIeStage}
              options={[
                ['off', 'Not set up'],
                ['details', 'Details added'],
                ['active', 'Active'],
              ]}
            />
            <Seg
              label="Save"
              value={save}
              onChange={setSave}
              options={[
                ['ok', 'Works'],
                ['fail', 'Fails'],
              ]}
            />
          </>
        )}
        {(screen === 'builder' || screen === 'client') && (
          <Seg
            label="Pricing"
            value={method}
            onChange={setMethod}
            options={[
              ['fixed', 'Fixed'],
              ['tm', 'T&M'],
            ]}
          />
        )}
        {screen === 'client' && (
          <>
            <Seg
              label="Client in"
              value={country}
              onChange={setCountry}
              options={[
                ['AU', 'Australia'],
                ['NZ', 'New Zealand'],
                ['none', 'No country yet'],
              ]}
            />
            <Seg
              label="Accept dialog"
              value={dialog}
              onChange={setDialog}
              options={[
                [false, 'Closed'],
                [true, 'Open'],
              ]}
            />
          </>
        )}
        {screen === 'kickoff' && (
          <>
            <Seg
              label="Case"
              value={kase}
              onChange={setKase}
              options={[
                ['locked', 'Locked'],
                ['changed', 'Country changed'],
                ['overseas', 'Overseas, before lock'],
                ['norule', 'No rule'],
              ]}
            />
            <Seg
              label="Save"
              value={save}
              onChange={setSave}
              options={[
                ['ok', 'Works'],
                ['fail', 'Fails'],
              ]}
            />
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

      {screen === 'config' && (
        <ConfigPage
          key={`${canAct}-${ieStage}`}
          canAct={canAct}
          ieStage={ieStage}
          save={save}
          notes={notes}
          onToast={setToast}
        />
      )}
      {screen === 'builder' && <BuilderScreen method={method} notes={notes} />}
      {screen === 'client' && (
        <ClientScreen
          country={country}
          method={method}
          dialog={dialog}
          notes={notes}
          onAddCountry={() => {
            setCountry('AU');
            setToast({ message: 'Prototype: country saved as Australia.' });
          }}
          onDialog={setDialog}
        />
      )}
      {screen === 'kickoff' && (
        <KickoffScreen
          kase={kase}
          save={save}
          notes={notes}
          onOpenRules={() => setScreen('config')}
        />
      )}

      <Toast toast={toast} onDismiss={dismissToast} />
    </div>
  );
}
