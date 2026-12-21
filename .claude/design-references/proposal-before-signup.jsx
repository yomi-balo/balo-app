/**
 * proposal-before-signup.jsx — sending a proposal to a client who isn't on Balo yet
 *
 * Design reference. Destination: .claude/design-references/proposal-before-signup.jsx
 * Decisions: ADR-1063 (proposals before sign-up) and ADR-1064 (replies are filed on the request).
 * Tickets: the four "proposal before sign-up" tickets in Projects and the replies ticket in
 * Platform, then BAL-720 (invite straight to a proposal, staff review) and BAL-721 (private files,
 * transcript uploads). Built from the "Proposal before sign-up" canvas: staff screens from V1,
 * client screens from V3.
 *
 * WHAT THIS COVERS
 *   1. Staff set up the client: company, contact and Balo owner, with the domain check.
 *   1b. The brief's files in raise mode: private by default, shared per file (BAL-721).
 *   2. Staff review and send the proposal: Ask the expert to revise (BAL-720), the send dialog,
 *      then the request's sent and opened status.
 *   3. The client's email: note, proposal summary, the PDF attached, one button.
 *   4. The proposal, read without an account, and the page for a link that has lapsed.
 *   4b. Sign in to ask for changes, message or book a call. No terms.
 *   5. Accept and sign in. The project terms are agreed here and nowhere else.
 *   5b. Signed in with an address outside the company: read only.
 *   5c. A colleague on the company's domain signs in to accept.
 *   6. Accepted, in the company's workspace.
 *
 * HOW THE PIECES CONNECT
 *   Staff:   set up the client -> "Continue to the brief" -> the existing request panel
 *            (ProjectRequestPanel) in "raise for a company" mode -> one submit creates the
 *            company, its domain, the contact's owner invite and the request -> the request page
 *            -> "Invite to send a proposal" (no expression of interest, no separate proposal
 *            request) -> the expert submits -> the Balo owner is told -> "Ask to revise" or
 *            "Send to client" on the proposal -> sent, then opened.
 *   Contact: email -> "Review proposal on Balo" -> the proposal, no account -> Accept (terms +
 *            sign-in) -> accepted, as the company's owner. Or: any other action -> sign-in only
 *            -> back on the proposal in the app with that action open.
 *   Others:  a colleague on the company's domain signs in -> joins -> can accept.
 *            Any other address signs in -> read only.
 *
 * DECIDED (Yomi, 2026-12-10 and 2026-12-11; ADR-1063, ADR-1064)
 *   - Nothing is created at the sign-in provider and no Balo account exists until someone signs
 *     in. The contact is a pending owner invite. Nothing reaches the client before Send.
 *   - First and last name are separate fields. Job title is optional.
 *   - The setup screen saves nothing. "Continue to the brief" opens the request panel the client
 *     uses, with a "Raising this for {company} · {contact}" banner. That screen is not drawn here.
 *   - From "{owner} via Balo". The owner's note opens the email and is the inbox preview line.
 *     The note is rich text: bold, italic, bulleted list and link.
 *   - The email has no link-expiry line, and the send dialog shows no expiry date.
 *   - The PDF is attached; the button reads "Review proposal on Balo".
 *   - "Opened" means the contact opened the proposal on Balo, not the email: Balo gets no email
 *     open events, and the attached PDF can be read without clicking. The Balo owner is told in
 *     the app the first time the link is opened, and reminded if it stays unopened for 3 days.
 *   - Reading needs no account. Every action needs one sign-in: Google, Microsoft or an emailed
 *     code, no password. The project terms come up only at Accept.
 *   - Anyone signed in with a verified address on the company's domain can act, accepting
 *     included. Anyone else reads only. No deal-value limit for now.
 *   - The contact becomes the owner on first sign-in. A colleague who accepts first joins as a
 *     member; the contact and the Balo owner are told.
 *   - Replies go to the Balo owner and, once the replies ticket ships, are filed on the request,
 *     staff only. Use the Replies control to see both footers.
 *
 * DECIDED (Yomi, 2026-12-21; ADR-1063 "Getting the proposal" and "Private files")
 *   - While nobody at the client has joined, inviting an expert asks for their proposal straight
 *     away. The expert gets one email. Each submit and resubmit tells the Balo owner by email and
 *     in the app. Staff send it or ask the expert to revise it; sending is the approval, with no
 *     separate approved status.
 *   - No expert questions before the contact joins, for now: staff usually speak to the expert
 *     first.
 *   - In raise mode each uploaded file starts private: it feeds the AI brief, and what it says can
 *     shape the request, but the expert and the client can't open it. Staff tick "Share with the
 *     expert and client" to attach a file. Clients raising their own request see no toggle.
 *   - .txt and .vtt join PDF and images in every project-request uploader.
 *
 * PROPOSED HERE (confirm before building)
 *   - The sent and opened status on the staff proposal card, with Resend.
 *   - The page for a lapsed contact link, with "Email me a fresh link".
 *   - The domain check when the domain belongs to a company with members: the form stops and
 *     staff ask the client's team to raise the request.
 *   - The domain check when the domain belongs to another unclaimed company: the request joins
 *     it, and that company's first contact keeps the owner invite.
 *   - The Terms of Use line on both sign-in cards.
 *   - The "Proposal sent to {first name}" toast.
 *
 * BUILD NOTES (checked against main at 00ead7b)
 *   - Staff surfaces live under the Balo admin area (VIEW_PLATFORM_ADMIN). Setting up gates on
 *     the new PROVISION_CLIENT_COMPANY token, sending on SEND_PROPOSAL_TO_CLIENT.
 *   - The domain check is one lookup on live party_domains rows; isBlockedDomain
 *     (@balo/shared/domains) decides the personal-address state.
 *   - Email: compose the kit in apps/api/src/notifications/channels/templates/email-kit.tsx, the
 *     way proposal-shared.tsx does: Title, Lead, Greeting, Notice (tone neutral, "A note from
 *     {first}"), Paragraph, the summary, the attachment note, PrimaryButton. The kit has no
 *     block for the PDF tile or a summary box with a shaded title row: add them to the kit
 *     (email-kit-adoption.test.ts), never inline in the template.
 *   - The note is sanitised HTML: the work-history allow-list plus links (RICH_TEXT_LINK_POLICY).
 *     The preview line is htmlToPlainText of the note, first sentence, then "Full PDF attached."
 *     when the PDF goes too. With no note: "Your proposal is ready to review. Full PDF attached."
 *   - Sender display name and Reply-To are new optional fields on the email channel's payload
 *     (Brevo sender.name and replyTo). The address stays Balo's sending address.
 *   - The proposal page is BAL-386's shared view with the contact's actions added. Sign-in is
 *     Balo's own sign-in UI over WorkOS (not hosted AuthKit), with a validated returnTo back to
 *     the proposal and the chosen action.
 *   - Join card layout (5b, 5c and the lapsed link) is the shipped join branch in
 *     (onboarding)/onboarding/_components/company-step.tsx: 56px tile, h1, muted paragraph,
 *     h-11 buttons. Reuse it; do not restyle.
 *   - 1b draws only the parts of ProjectRequestPanel that change in raise mode: the file rows with
 *     their toggle, and the review summary's labels. Everything else is the panel as shipped.
 *   - Ask to revise reuses the client's change-request fields (section from
 *     PROPOSAL_CHANGE_SECTIONS, required note up to 4,000 characters) through a staff action.
 *
 * COPY RULES APPLIED
 *   - Gender-neutral. Errors say what happened and what to do.
 *   - Who did something is "Name @ Company" on first mention, the bare name after.
 *   - Every figure the client sees is the client price. The expert's payout appears nowhere.
 *
 * COLOURS are the real apps/web/src/app/globals.css tokens (light and dark). The email uses the
 * kit's fixed hex values and stays light in both themes. Font is Geist in the app, the system
 * stack in the email.
 *
 * Everything in the dark bar, every grey "Note" line and any toast that starts "Prototype:" is
 * scaffolding. The real toasts are "Proposal sent to {first name}" and "Asked {first name} to
 * revise".
 */

import { useCallback, useEffect, useRef, useState } from 'react';

/* The build injects the wordmark as a data URI so the preview can show it.
   In the app it is apps/web/public/brand/balo-wordmark.png. */
const WORDMARK =
  typeof __BALO_WORDMARK__ === 'string' ? __BALO_WORDMARK__ : '/brand/balo-wordmark.png';
const WORDMARK_DARK =
  typeof __BALO_WORDMARK_DARK__ === 'string'
    ? __BALO_WORDMARK_DARK__
    : '/brand/balo-wordmark-dark.png';

const CSS = `
@import url('https://fonts.googleapis.com/css2?family=Geist:wght@400;500;600;700&display=swap');

.pb-root {
  --background: oklch(1 0 0);
  --foreground: oklch(0.206 0.039 265.5);
  --card: oklch(1 0 0);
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
  --info: oklch(0.61 0.155 241.4);
  --info-strong: oklch(0.48 0.155 241.4);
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
  .pb-root {
    --background: oklch(0.147 0.019 264.6);
    --foreground: oklch(0.984 0.003 247.9);
    --card: oklch(0.177 0.029 265.8);
    --primary: oklch(0.626 0.186 259.6);
    --muted: oklch(0.275 0.036 259.7);
    --muted-foreground: oklch(0.71 0.035 256.8);
    --border: oklch(0.275 0.036 259.7);
    --success: oklch(0.72 0.192 149.5);
    --success-foreground: oklch(0.147 0.019 264.6);
    --success-strong: var(--success);
    --warning-strong: var(--warning);
    --info: oklch(0.68 0.155 241.4);
    --info-strong: var(--info);
    --destructive-strong: oklch(0.72 0.17 22);
    --overlay: rgb(0 0 0 / 0.6);
  }
}
.pb-root *, .pb-root *::before, .pb-root *::after { box-sizing: border-box; }
.pb-root :where(button, input, select, textarea) { font: inherit; color: inherit; }
.pb-root :where(button) { cursor: pointer; }
.pb-root :where(button:disabled) { cursor: not-allowed; }
.pb-root :focus-visible { outline: 2px solid var(--primary); outline-offset: 2px; }
.pb-root :where(p, h1, h2) { margin: 0; }
.pb-root a { color: var(--primary); }
@media (prefers-reduced-motion: reduce) {
  .pb-root *, .pb-root *::before, .pb-root *::after {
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
.proto-notes { max-width: 760px; margin: 0 auto; padding: 16px 16px 0; }
.proto-note {
  display: flex; gap: 8px; align-items: baseline; margin: 0 0 6px;
  font-size: 12px; line-height: 1.5; color: var(--muted-foreground);
}
.proto-note span {
  background: #1D2939; color: #F9FAFB; font-weight: 600; font-size: 11px;
  padding: 1px 7px; border-radius: 4px; white-space: nowrap;
}

/* ---------- shared app pieces ---------- */
.btn {
  display: inline-flex; align-items: center; justify-content: center; gap: 8px;
  height: 40px; padding: 0 16px; border-radius: 8px; font-weight: 500;
  border: 1px solid transparent; text-decoration: none; white-space: nowrap;
  transition: background-color 0.15s, opacity 0.15s;
}
.btn[data-kind='primary'] { background: var(--primary); color: var(--primary-foreground); }
.btn[data-kind='primary']:hover:not(:disabled) { opacity: 0.92; }
.btn[data-kind='outline'] { background: var(--background); border-color: var(--border); }
.btn[data-kind='outline']:hover:not(:disabled) { background: var(--muted); }
.btn:disabled { opacity: 0.5; }
.btn[data-size='lg'] { height: 44px; width: 100%; }
.link-btn {
  border: 0; background: none; padding: 0; font-weight: 500; color: var(--primary);
  text-decoration: underline; text-underline-offset: 2px;
}
.muted { color: var(--muted-foreground); }
.small { font-size: 13px; }

/* ---------- staff screens ---------- */
.st-page { min-height: calc(100vh - 44px); background: color-mix(in srgb, var(--muted) 70%, var(--background)); }
.st-wrap { max-width: 760px; margin: 0 auto; padding: 24px 20px 48px; display: flex; flex-direction: column; gap: 14px; }
.st-crumb { font-size: 13px; color: var(--muted-foreground); }
.st-card {
  background: var(--card); border: 1px solid var(--border); border-radius: 12px;
  padding: 28px 32px; display: flex; flex-direction: column; gap: 20px;
}
@media (max-width: 560px) { .st-card { padding: 22px 18px; } }
.st-h1 { font-size: 20px; line-height: 28px; font-weight: 600; letter-spacing: -0.01em; }
.st-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 16px; }
@media (max-width: 560px) { .st-grid { grid-template-columns: minmax(0, 1fr); } }
.st-field { display: flex; flex-direction: column; gap: 6px; }
.st-field label, .st-label { font-weight: 500; }
.st-field label span, .st-label span { font-weight: 400; color: var(--muted-foreground); }
.st-input {
  height: 40px; width: 100%; padding: 0 12px; border: 1px solid var(--border); border-radius: 8px;
  background: var(--background);
}
.st-callout {
  display: flex; gap: 12px; align-items: flex-start; border-radius: 10px; padding: 14px 16px;
  border: 1px solid var(--border); background: color-mix(in srgb, var(--muted) 60%, var(--card));
}
.st-callout svg { flex: none; margin-top: 2px; }
.st-callout[data-tone='success'] svg { color: var(--success-strong); }
.st-callout[data-tone='info'] {
  border-color: color-mix(in oklch, var(--info) 30%, transparent);
  background: color-mix(in srgb, var(--info) 8%, var(--card));
}
.st-callout[data-tone='info'] svg { color: var(--info-strong); }
.st-callout[data-tone='warning'] {
  border-color: color-mix(in oklch, var(--warning) 40%, transparent);
  background: color-mix(in srgb, var(--warning) 12%, var(--card));
}
.st-callout[data-tone='warning'] svg { color: var(--warning-strong); }
.st-callout-t { font-weight: 600; }
.st-next { display: flex; flex-direction: column; gap: 8px; border-top: 1px solid var(--border); padding-top: 18px; }
.st-eyebrow { font-size: 12px; font-weight: 600; letter-spacing: 0.06em; text-transform: uppercase; color: var(--muted-foreground); }
.st-actions { display: flex; justify-content: flex-end; gap: 10px; flex-wrap: wrap; }
.st-prop { flex-direction: row; justify-content: space-between; align-items: center; gap: 12px 16px; flex-wrap: wrap; padding: 20px 24px; }
.st-prop > div:first-child { flex: 1 1 320px; }
.st-status { display: flex; gap: 8px; align-items: flex-start; font-size: 13px; color: var(--muted-foreground); }
.st-status svg { flex: none; margin-top: 3px; }
.st-status b { color: var(--foreground); font-weight: 500; }
.pill {
  display: inline-flex; align-items: center; gap: 6px; padding: 2px 10px; border-radius: 999px;
  font-size: 12px; font-weight: 600; border: 1px solid var(--border); background: var(--muted);
  color: var(--muted-foreground);
}
.pill[data-tone='info'] {
  color: var(--info-strong); border-color: color-mix(in oklch, var(--info) 30%, transparent);
  background: color-mix(in srgb, var(--info) 10%, var(--card));
}
.pill[data-tone='success'] {
  color: var(--success-strong); border-color: color-mix(in oklch, var(--success) 30%, transparent);
  background: color-mix(in srgb, var(--success) 10%, var(--card));
}

/* ---------- dialogs ---------- */
.ov {
  position: fixed; inset: 0; z-index: 20; background: var(--overlay);
  display: flex; align-items: center; justify-content: center; padding: 24px 16px; overflow-y: auto;
}
.dlg {
  width: 100%; max-width: 540px; background: var(--card); border-radius: 14px;
  padding: 24px 28px; display: flex; flex-direction: column; gap: 16px; margin: auto;
}
.dlg[data-size='sm'] { max-width: 460px; padding: 28px; gap: 18px; }
.dlg { position: relative; }
.dlg-x {
  position: absolute; top: 12px; right: 12px; width: 32px; height: 32px; border: 0; border-radius: 8px;
  background: transparent; color: var(--muted-foreground); display: grid; place-items: center;
}
.dlg-x:hover { background: var(--muted); color: var(--foreground); }
@media (max-width: 560px) { .dlg, .dlg[data-size='sm'] { padding: 22px 18px; } }
.dlg h1 { font-size: 18px; line-height: 26px; font-weight: 600; }
.dlg[data-size='sm'] h1 { font-size: 20px; line-height: 28px; letter-spacing: -0.01em; }
.dlg-box { border: 1px solid var(--border); border-radius: 10px; }
.dlg-row { padding: 12px 16px; display: flex; flex-direction: column; gap: 2px; }
.dlg-row + .dlg-row { border-top: 1px solid var(--border); }
.dlg-warn { font-size: 13px; color: var(--warning-strong); }
.dlg-foot { display: flex; justify-content: space-between; align-items: center; gap: 10px; flex-wrap: wrap; padding-top: 4px; }
.dlg-tick {
  display: flex; gap: 10px; align-items: flex-start; border: 1px solid var(--border);
  border-radius: 10px; padding: 12px 14px; cursor: pointer;
}
.dlg-tick input, .chk { width: 18px; height: 18px; margin: 1px 0 0; flex: none; accent-color: var(--primary); }
.dlg-stack { display: flex; flex-direction: column; gap: 10px; }
.dlg-legal { font-size: 12px; color: var(--muted-foreground); }
.dlg-legal a { color: inherit; text-underline-offset: 2px; }
.dlg-note { font-size: 13px; color: var(--muted-foreground); border-top: 1px solid var(--border); padding-top: 14px; }
.code-input {
  height: 48px; width: 100%; padding: 0 14px; border: 1px solid var(--primary); border-radius: 8px;
  font-size: 22px; letter-spacing: 0.2em; background: var(--background);
}

/* ---------- rich text note (the app's Tiptap editor, minimal set plus links) ---------- */
.rt { border: 1px solid var(--border); border-radius: 8px; overflow: hidden; background: var(--background); }
.rt-bar {
  height: 36px; padding: 0 6px; display: flex; align-items: center; gap: 2px;
  border-bottom: 1px solid var(--border); color: var(--muted-foreground);
}
.rt-bar button {
  width: 28px; height: 28px; display: inline-flex; align-items: center; justify-content: center;
  border: 0; background: transparent; border-radius: 6px; padding: 0;
}
.rt-bar button:hover { background: var(--muted); color: var(--foreground); }
.rt-bar i { width: 1px; height: 18px; background: var(--border); margin: 0 4px; }
.rt-body { min-height: 76px; padding: 10px 12px; outline: none; }
.rt-body:focus-visible { outline: none; box-shadow: inset 0 0 0 2px var(--primary); }

/* ---------- the email (the shipped email kit's values; light in both themes) ---------- */
.em-meta {
  max-width: 640px; margin: 20px auto 12px; padding: 0 20px;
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
.em-p { margin: 16px 0 0; font-size: 15px; line-height: 24px; }
.em-notice { margin: 12px 0 0; border-radius: 10px; padding: 14px 16px; background: #F1F5F9; border: 1px solid #E1E7EF; }
.em-notice-h { margin: 0 0 2px; font-size: 14px; line-height: 22px; font-weight: 600; }
.em-notice-t { margin: 0; font-size: 14px; line-height: 22px; }
.em-facts { margin: 24px 0 0; border: 1px solid #E1E7EF; border-radius: 10px; overflow: hidden; font-size: 14px; line-height: 22px; }
.em-fact { padding: 12px 16px; display: flex; flex-direction: column; gap: 2px; }
.em-fact + .em-fact { border-top: 1px solid #E1E7EF; }
.em-fact[data-head='true'] { background: #F1F5F9; }
.em-fact-label { font-size: 13px; line-height: 20px; color: #64758B; }
.em-fact[data-head='true'] .em-fact-label { color: #55647A; }
.em-fact-value { font-weight: 500; }
.em-fact[data-head='true'] .em-fact-value { font-weight: 600; }
.em-attach {
  margin: 16px 0 0; border-radius: 10px; padding: 14px 16px; background: #F1F5F9;
  border: 1px solid #E1E7EF; display: flex; gap: 14px; align-items: center;
}
.em-pdf {
  flex: none; width: 40px; height: 48px; border-radius: 6px; background: #FFFFFF; border: 1px solid #E1E7EF;
  display: flex; align-items: flex-end; justify-content: center; padding-bottom: 8px;
  font-size: 11px; line-height: 12px; font-weight: 700; letter-spacing: 0.04em; color: #B42318;
}
.em-attach-text span { display: block; }
.em-btn {
  display: block; width: 100%; margin: 24px 0 0; border: 0; border-radius: 8px; padding: 14px 22px;
  background: #0C64F4; color: #FFFFFF; font-size: 15px; line-height: 20px; font-weight: 600;
  text-align: center; font-family: inherit;
}
.em-footer { padding: 24px 40px 0; }
.em-footer p { margin: 0 0 6px; font-size: 13px; line-height: 20px; color: #55647A; }
.em-footer u { text-underline-offset: 2px; }
@media (max-width: 480px) {
  .em-container { padding: 20px 12px 28px; }
  .em-panel { padding: 28px 22px 30px; }
  .em-footer { padding: 20px 22px 0; }
}

/* ---------- the proposal page (BAL-386's shared view, with the contact's actions) ---------- */
.pp { background: color-mix(in srgb, var(--muted) 40%, var(--background)); min-height: calc(100vh - 44px); display: flex; flex-direction: column; }
.pp-head { background: var(--card); border-bottom: 1px solid var(--border); }
.pp-head-in {
  max-width: 1120px; margin: 0 auto; padding: 14px 24px; display: flex; flex-wrap: wrap;
  align-items: center; justify-content: space-between; gap: 12px;
}
.pp-brand { display: flex; align-items: center; gap: 14px; }
.logo img { display: block; width: auto; }
.logo .is-dark { display: none; }
@media (prefers-color-scheme: dark) {
  .logo .is-light { display: none; }
  .logo .is-dark { display: block; }
}
.pp-tools { display: flex; gap: 8px; flex-wrap: wrap; }
.pp-tools .btn { height: 36px; padding: 0 14px; }
.pp-main {
  flex: 1; width: 100%; max-width: 1120px; margin: 0 auto; padding: 32px 24px 48px;
  display: flex; flex-wrap: wrap; gap: 24px; align-items: flex-start;
}
.pp-doc {
  flex: 999 1 560px; min-width: 0; background: var(--card); border: 1px solid var(--border);
  border-radius: 12px; padding: 28px; display: flex; flex-direction: column; gap: 18px;
}
@media (max-width: 560px) { .pp-main { padding: 20px 12px 40px; } .pp-doc { padding: 20px 16px; } }
.pp-h1 { font-size: 26px; line-height: 34px; font-weight: 600; letter-spacing: -0.015em; }
.pp-by b { color: var(--foreground); font-weight: 600; }
.pp-total { border: 1px solid var(--border); border-radius: 10px; overflow: hidden; }
.pp-total-top {
  padding: 16px 18px; display: flex; justify-content: space-between; align-items: flex-end; gap: 12px;
  background: color-mix(in srgb, var(--primary) 8%, var(--card));
  border-bottom: 1px solid color-mix(in oklch, var(--primary) 20%, transparent);
}
.pp-total-top strong { font-size: 30px; line-height: 1; font-weight: 700; letter-spacing: -0.02em; }
.pp-cells { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); }
.pp-cells > div { padding: 12px 16px; }
.pp-cells > div + div { border-left: 1px solid var(--border); }
@media (max-width: 560px) {
  .pp-cells { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .pp-cells > div:nth-child(3) { border-left: 0; }
  .pp-cells > div:nth-child(n + 3) { border-top: 1px solid var(--border); }
}
.pp-k { font-size: 11px; font-weight: 600; letter-spacing: 0.06em; color: var(--muted-foreground); text-transform: uppercase; }
.pp-v { margin-top: 2px; font-weight: 600; }
.pp-sec { display: flex; flex-direction: column; gap: 6px; }
.pp-sec h2 { font-size: 12px; font-weight: 600; letter-spacing: 0.08em; color: var(--muted-foreground); text-transform: uppercase; }
.pp-ms { border: 1px solid var(--border); border-radius: 10px; padding: 12px 14px; }
.pp-ms div { display: flex; justify-content: space-between; gap: 12px; font-weight: 600; }
.pp-two { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 16px; }
@media (max-width: 560px) { .pp-two { grid-template-columns: minmax(0, 1fr); } }
.pp-terms { border: 1px solid var(--border); background: color-mix(in srgb, var(--muted) 50%, var(--card)); border-radius: 10px; padding: 14px 16px; }
.pp-aside { flex: 1 1 300px; max-width: 360px; min-width: 0; display: flex; flex-direction: column; gap: 16px; }
@media (max-width: 860px) { .pp-aside { max-width: none; } }
.pp-act { background: var(--card); border: 1px solid var(--border); border-radius: 12px; padding: 22px; display: flex; flex-direction: column; gap: 14px; }
.pp-act h2 { font-size: 17px; line-height: 24px; font-weight: 600; }
.pp-more { display: flex; flex-direction: column; border-top: 1px solid var(--border); padding-top: 8px; }
.pp-more button { border: 0; background: none; text-align: left; padding: 6px 0; font-weight: 500; color: var(--primary); }
.pp-expert { background: var(--card); border: 1px solid var(--border); border-radius: 12px; padding: 18px 22px; display: flex; gap: 12px; align-items: center; }
.avatar {
  flex: none; width: 40px; height: 40px; border-radius: 999px; display: grid; place-items: center; font-weight: 600;
  background: color-mix(in srgb, var(--primary) 12%, var(--card)); color: var(--primary);
}
.pp-foot { border-top: 1px solid var(--border); background: var(--card); }
.pp-foot div {
  max-width: 1120px; margin: 0 auto; padding: 14px 24px; display: flex; flex-wrap: wrap;
  justify-content: space-between; gap: 8px; font-size: 12px; color: var(--muted-foreground);
}

/* ---------- the join card (the shipped onboarding join branch's layout) ---------- */
.jc-page { min-height: calc(100vh - 44px); display: flex; flex-direction: column; background: var(--background); }
.jc-head { padding: 20px 24px; display: flex; justify-content: space-between; align-items: center; }
.jc-out { border: 0; background: none; font-weight: 500; color: var(--muted-foreground); padding: 8px 10px; border-radius: 8px; }
.jc-out:hover { background: var(--muted); color: var(--foreground); }
.jc { flex: 1; display: flex; flex-direction: column; align-items: center; text-align: center; padding: 32px 20px 56px; }
.jc-tile {
  width: 56px; height: 56px; border-radius: 16px; display: grid; place-items: center;
  margin-bottom: 20px; font-size: 24px; font-weight: 600;
  background: var(--primary); color: var(--primary-foreground);
}
.jc-tile[data-tone='muted'] { background: var(--muted); color: var(--muted-foreground); }
.jc-tile[data-tone='success'] { background: var(--success); color: var(--success-foreground); }
.jc h1 { font-size: 20px; line-height: 1.3; font-weight: 600; letter-spacing: -0.01em; }
.jc h1:focus, .jc h1:focus-visible { outline: none; }
@media (min-width: 640px) { .jc h1 { font-size: 24px; } }
.jc-sub { margin-top: 10px; max-width: 448px; line-height: 1.625; color: var(--muted-foreground); }
.jc-sub b { font-weight: 500; color: var(--foreground); overflow-wrap: anywhere; }
.jc-box {
  margin-top: 20px; width: 100%; max-width: 400px; border: 1px solid var(--border); border-radius: 10px;
  padding: 12px 16px; text-align: left; background: color-mix(in srgb, var(--muted) 50%, var(--card));
}
.jc-tick { margin-top: 16px; width: 100%; max-width: 400px; display: flex; gap: 10px; align-items: flex-start; text-align: left; cursor: pointer; }
.jc-actions { margin-top: 24px; width: 100%; max-width: 400px; display: flex; flex-direction: column; gap: 12px; }
.jc-foot { margin-top: 16px; max-width: 400px; font-size: 13px; color: var(--muted-foreground); }

/* ---------- accepted, in the workspace (existing shell, abbreviated) ---------- */
.ws { display: flex; flex-wrap: wrap; min-height: calc(100vh - 44px); background: var(--background); }
.ws-nav {
  flex: 1 0 220px; max-width: 260px; border-right: 1px solid var(--border); padding: 20px 14px;
  display: flex; flex-direction: column; gap: 20px; background: color-mix(in srgb, var(--muted) 40%, var(--background));
}
@media (max-width: 640px) { .ws-nav { max-width: none; border-right: 0; border-bottom: 1px solid var(--border); } }
.ws-switch { border: 1px solid var(--border); background: var(--card); border-radius: 10px; padding: 10px 12px; display: flex; gap: 10px; align-items: center; }
.ws-mark { flex: none; width: 28px; height: 28px; border-radius: 8px; background: var(--primary); color: var(--primary-foreground); display: grid; place-items: center; font-weight: 600; font-size: 13px; }
.ws-links { display: flex; flex-direction: column; gap: 2px; }
.ws-links span { padding: 8px 10px; border-radius: 8px; color: var(--muted-foreground); font-weight: 500; }
.ws-links span[aria-current='page'] { background: color-mix(in srgb, var(--primary) 10%, var(--card)); color: var(--primary); font-weight: 600; }
.ws-main { flex: 999 1 560px; min-width: 0; padding: 40px 48px 56px; }
@media (max-width: 640px) { .ws-main { padding: 28px 16px 40px; } }
.ws-in { max-width: 680px; display: flex; flex-direction: column; gap: 24px; }
.ws-h1 { font-size: 26px; line-height: 34px; font-weight: 600; letter-spacing: -0.015em; }
.ws-steps { border: 1px solid var(--border); border-radius: 12px; }
.ws-step { padding: 12px 18px; display: flex; gap: 14px; }
.ws-step + .ws-step { border-top: 1px solid var(--border); }
.ws-num {
  flex: none; width: 26px; height: 26px; border-radius: 999px; display: grid; place-items: center; font-weight: 600; font-size: 13px;
  background: color-mix(in srgb, var(--primary) 12%, var(--card)); color: var(--primary);
}

/* ---------- 1b: the brief's files in raise mode (BAL-721) ---------- */
.pill[data-tone='warning'] {
  color: var(--warning-strong); border-color: color-mix(in oklch, var(--warning) 40%, transparent);
  background: color-mix(in srgb, var(--warning) 12%, var(--card));
}
.rf-banner {
  display: flex; gap: 10px; align-items: center; padding: 10px 14px; border-radius: 10px; font-size: 13px;
  border: 1px solid color-mix(in oklch, var(--info) 30%, transparent);
  background: color-mix(in srgb, var(--info) 8%, var(--card)); color: var(--info-strong);
}
.rf-banner b { font-weight: 600; }
.rf-drop {
  border: 1px dashed var(--border); border-radius: 10px; padding: 16px; text-align: center;
  font-size: 13px; color: var(--muted-foreground);
}
.rf-files { border: 1px solid var(--border); border-radius: 10px; }
.rf-file { display: flex; gap: 12px; align-items: flex-start; padding: 12px 14px; }
.rf-file + .rf-file { border-top: 1px solid var(--border); }
.rf-file > svg { flex: none; margin-top: 2px; color: var(--muted-foreground); }
.rf-file-main { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 6px; }
.rf-file-name { font-weight: 500; overflow-wrap: anywhere; }
.rf-share { display: flex; gap: 8px; align-items: flex-start; font-size: 13px; cursor: pointer; }
.rf-share .chk { width: 16px; height: 16px; margin-top: 2px; }
.rf-sum { display: flex; flex-direction: column; gap: 8px; }
.rf-sum-row { display: flex; justify-content: space-between; align-items: center; gap: 12px; font-size: 13px; }
.rf-sum-row span:first-child { overflow-wrap: anywhere; }

/* ---------- toast (sonner in the app) ---------- */
.pb-toast {
  position: fixed; left: 50%; bottom: 24px; transform: translateX(-50%); z-index: 50;
  max-width: calc(100vw - 32px); background: var(--foreground); color: var(--background);
  border-radius: 10px; padding: 10px 14px; font-size: 13.5px;
  box-shadow: 0 8px 24px rgb(15 23 41 / 0.25);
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
const IconCircleCheck = (p) => (
  <Svg {...p}>
    <circle cx="12" cy="12" r="10" />
    <path d="m9 12 2 2 4-4" />
  </Svg>
);
const IconInfo = (p) => (
  <Svg {...p}>
    <circle cx="12" cy="12" r="10" />
    <path d="M12 16v-4" />
    <path d="M12 8h.01" />
  </Svg>
);
const IconTriangleAlert = (p) => (
  <Svg {...p}>
    <path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3" />
    <path d="M12 9v4" />
    <path d="M12 17h.01" />
  </Svg>
);
const IconClock = (p) => (
  <Svg {...p}>
    <circle cx="12" cy="12" r="10" />
    <polyline points="12 6 12 12 16 14" />
  </Svg>
);
const IconMailCheck = (p) => (
  <Svg {...p}>
    <path d="M22 13V6a2 2 0 0 0-2-2H4a2 2 0 0 0-2 2v12c0 1.1.9 2 2 2h8" />
    <path d="m22 7-8.97 5.7a1.94 1.94 0 0 1-2.06 0L2 7" />
    <path d="m16 19 2 2 4-4" />
  </Svg>
);
const IconEye = (p) => (
  <Svg {...p}>
    <path d="M2.06 12.35a1 1 0 0 1 0-.7 10.75 10.75 0 0 1 19.88 0 1 1 0 0 1 0 .7 10.75 10.75 0 0 1-19.88 0" />
    <circle cx="12" cy="12" r="3" />
  </Svg>
);
const IconDownload = (p) => (
  <Svg {...p}>
    <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
    <polyline points="7 10 12 15 17 10" />
    <line x1="12" x2="12" y1="15" y2="3" />
  </Svg>
);
const IconShare = (p) => (
  <Svg {...p}>
    <path d="M4 12v8a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-8" />
    <polyline points="16 6 12 2 8 6" />
    <line x1="12" x2="12" y1="2" y2="15" />
  </Svg>
);
const IconFile = (p) => (
  <Svg {...p}>
    <path d="M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z" />
    <path d="M14 2v4a2 2 0 0 0 2 2h4" />
  </Svg>
);
const IconBold = (p) => (
  <Svg {...p} sw={2.25}>
    <path d="M6 4h8a4 4 0 0 1 0 8H6z" />
    <path d="M6 12h9a4 4 0 0 1 0 8H6z" />
  </Svg>
);
const IconItalic = (p) => (
  <Svg {...p}>
    <line x1="19" x2="10" y1="4" y2="4" />
    <line x1="14" x2="5" y1="20" y2="20" />
    <line x1="15" x2="9" y1="4" y2="20" />
  </Svg>
);
const IconList = (p) => (
  <Svg {...p}>
    <path d="M9 6h11" />
    <path d="M9 12h11" />
    <path d="M9 18h11" />
    <circle cx="4.5" cy="6" r="1" />
    <circle cx="4.5" cy="12" r="1" />
    <circle cx="4.5" cy="18" r="1" />
  </Svg>
);
const IconLink = (p) => (
  <Svg {...p}>
    <path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71" />
    <path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71" />
  </Svg>
);
const IconUserRound = (p) => (
  <Svg {...p}>
    <circle cx="12" cy="8" r="5" />
    <path d="M20 21a8 8 0 0 0-16 0" />
  </Svg>
);
const IconX = (p) => (
  <Svg {...p}>
    <path d="M18 6 6 18" />
    <path d="m6 6 12 12" />
  </Svg>
);
const IconCheck = (p) => (
  <Svg {...p}>
    <path d="M20 6 9 17l-5-5" />
  </Svg>
);

/* ------------------------------------------------------------------ sample data */
const CLIENT = {
  company: 'Harbourline Group',
  initial: 'H',
  domain: 'harbourline.com.au',
  first: 'Jordan',
  last: 'Hale',
  title: 'Head of Revenue Operations',
  email: 'jordan.hale@harbourline.com.au',
  personalEmail: 'jordan.hale@gmail.com',
  masked: 'j••••••••••@harbourline.com.au',
};
const OWNER = { name: 'Luke Sheehan', first: 'Luke' };
const EXPERT = {
  name: 'Priya Raman',
  first: 'Priya',
  agency: 'Meridian Consulting',
  initials: 'PR',
};
const PROPOSAL = {
  title: 'Salesforce to NetSuite order sync, phase 1',
  short: 'Salesforce to NetSuite order sync',
  version: 1,
  total: '$3,000',
  pricing: 'Fixed price',
  timeline: '~2 weeks',
  timelineLong: 'About 2 weeks, 3 deliverables',
  payment: '50% on acceptance, 50% on completion',
  paymentShort: '50% upfront',
  deliverables: 3,
  pages: 3,
  file: 'Harbourline Group proposal v1.pdf',
  sentOn: '10 December 2026',
  sentShort: '10 December',
};
const NOTE =
  "As promised on Tuesday, here's Priya's proposal for the order sync. Happy to walk you through it.";
const COLLEAGUE = 'sam.lee@harbourline.com.au';
const OTHER_CONTACT = { name: 'Alex Nguyen', setUpOn: '2 December' };

/** The inbox preview line: the note's first sentence, then the attachment, as the ticket says. */
function previewLine(note, pdf) {
  const text = note.trim();
  const attached = pdf ? ' Full PDF attached.' : '';
  if (text === '') return `Your proposal is ready to review.${attached}`;
  const match = /^[^.!?]*[.!?]/.exec(text);
  const first = match ? match[0] : text;
  return `${first}${attached}`;
}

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

function Toast({ message, onDismiss }) {
  useEffect(() => {
    if (!message) return undefined;
    const t = setTimeout(onDismiss, 5000);
    return () => clearTimeout(t);
  }, [message, onDismiss]);
  if (!message) return null;
  return (
    <div className="pb-toast" role="status">
      {message}
    </div>
  );
}

function Logo({ height = 30 }) {
  return (
    <span className="logo" role="img" aria-label="Balo">
      <img className="is-light" src={WORDMARK} alt="" style={{ height }} />
      <img className="is-dark" src={WORDMARK_DARK} alt="" style={{ height }} />
    </span>
  );
}

/** Moves focus to the dialog's heading when it opens, as the app's Dialog does. */
function useFocusOnOpen(key) {
  const ref = useRef(null);
  useEffect(() => {
    ref.current?.focus({ preventScroll: true });
  }, [key]);
  return ref;
}

/** The app's Dialog: closes on Escape, on the backdrop and on its close button. */
function Overlay({ onClose, children }) {
  return (
    <div
      className="ov"
      onMouseDown={(e) => e.target === e.currentTarget && onClose()}
      onKeyDown={(e) => e.key === 'Escape' && onClose()}
    >
      {children}
    </div>
  );
}
function CloseButton({ onClose }) {
  return (
    <button type="button" className="dlg-x" aria-label="Close" onClick={onClose}>
      <IconX size={18} />
    </button>
  );
}

/* ------------------------------------------------------------------ 1. staff: set up the client */
/**
 * Domain check states, decided by one lookup on live party_domains rows:
 *   new        no company uses the domain: set up a new one.
 *   unclaimed  another company nobody has signed into uses it: the request joins it.
 *   members    a company with members uses it: this form stops.
 *   personal   a freemail address (isBlockedDomain): allowed, no domain recorded.
 */
function SetupScreen({ domain, notes, explain }) {
  const email = domain === 'personal' ? CLIENT.personalEmail : CLIENT.email;
  const blocked = domain === 'members';

  let callout;
  if (domain === 'new') {
    callout = (
      <div className="st-callout" data-tone="success">
        <IconCircleCheck size={18} />
        <div>
          <p className="st-callout-t">No company on Balo uses {CLIENT.domain}</p>
          <p className="muted">
            We&apos;ll set up {CLIENT.company} with {CLIENT.first} as its contact. It stays
            unclaimed until {CLIENT.first} signs in, and {CLIENT.first} becomes its owner then.
          </p>
        </div>
      </div>
    );
  } else if (domain === 'unclaimed') {
    callout = (
      <div className="st-callout" data-tone="info">
        <IconInfo size={18} />
        <div>
          <p className="st-callout-t">{CLIENT.company} is set up, but nobody has signed in yet</p>
          <p className="muted">
            Balo set it up on {OTHER_CONTACT.setUpOn} for a proposal to {OTHER_CONTACT.name}. This
            request joins it. {OTHER_CONTACT.name} stays the contact who becomes its owner, and{' '}
            {CLIENT.first} can act on this proposal once they sign in.
          </p>
        </div>
      </div>
    );
  } else if (domain === 'members') {
    callout = (
      <div className="st-callout" data-tone="info" role="alert">
        <IconInfo size={18} />
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          <p className="st-callout-t">{CLIENT.company} is already on Balo</p>
          <p className="muted">
            Two people with {CLIENT.domain} addresses use it. A company that&apos;s on Balo raises
            its own requests, so this form stops here. Ask someone on their team to raise it, and
            you can take it from there on the request page.
          </p>
          <button
            type="button"
            className="link-btn"
            style={{ alignSelf: 'flex-start' }}
            onClick={() => explain(`Opens ${CLIENT.company} in Lookup.`)}
          >
            Open {CLIENT.company} in Lookup
          </button>
        </div>
      </div>
    );
  } else {
    callout = (
      <div className="st-callout" data-tone="warning">
        <IconTriangleAlert size={18} />
        <div>
          <p className="st-callout-t">That&apos;s a personal address</p>
          <p className="muted">
            Colleagues can&apos;t join {CLIENT.company} by domain if the contact signs in with
            gmail.com. Use their work address if they have one.
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="st-page">
      <Notes show={notes}>
        <Note>
          Saves nothing. &ldquo;Continue to the brief&rdquo; opens the request panel the client
          uses, with &ldquo;Raising this for {CLIENT.company} · {CLIENT.first} {CLIENT.last}&rdquo;
          at the top. One submit there creates the company, its domain, the owner invite and the
          request.
        </Note>
        <Note>
          The domain check runs when the email field loses focus. Use the Domain control to see each
          result.
        </Note>
      </Notes>
      <div className="st-wrap">
        <p className="st-crumb">Admin › Requests › New request</p>
        <form className="st-card" onSubmit={(e) => e.preventDefault()}>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            <h1 className="st-h1">New request for a client who isn&apos;t on Balo yet</h1>
            <p className="muted">
              We set up their company now. They hear nothing from Balo until you send them a
              proposal.
            </p>
          </div>
          <div className="st-grid">
            <div className="st-field">
              <label htmlFor="pb-co">Company name</label>
              <input id="pb-co" className="st-input" defaultValue={CLIENT.company} />
            </div>
            <div className="st-field">
              <label htmlFor="pb-own">Balo owner</label>
              <select id="pb-own" className="st-input" defaultValue={OWNER.name}>
                <option>{OWNER.name}</option>
                <option>Tom Delany</option>
              </select>
            </div>
            <div className="st-field">
              <label htmlFor="pb-fn">Contact&apos;s first name</label>
              <input id="pb-fn" className="st-input" defaultValue={CLIENT.first} />
            </div>
            <div className="st-field">
              <label htmlFor="pb-ln">Contact&apos;s last name</label>
              <input id="pb-ln" className="st-input" defaultValue={CLIENT.last} />
            </div>
            <div className="st-field">
              <label htmlFor="pb-jt">
                Job title <span>(optional)</span>
              </label>
              <input id="pb-jt" className="st-input" defaultValue={CLIENT.title} />
            </div>
          </div>
          <div className="st-field">
            <label htmlFor="pb-em">Contact&apos;s work email</label>
            <input
              key={email}
              id="pb-em"
              type="email"
              className="st-input"
              defaultValue={email}
              aria-describedby="pb-em-hint"
            />
            <p id="pb-em-hint" className="small muted">
              The proposal goes here, and this address is the one that can accept it.
            </p>
          </div>
          {callout}
          <div className="st-next">
            <p className="st-eyebrow">After this</p>
            <p className="muted">
              You write the brief next, in the same panel clients use, and nothing is saved until
              you submit it. When the proposal is ready, you send it from the proposal page.
            </p>
          </div>
          <div className="st-actions">
            <button
              type="button"
              className="btn"
              data-kind="outline"
              onClick={() => explain('Back to Requests. Nothing was saved.')}
            >
              Cancel
            </button>
            <button
              type="submit"
              className="btn"
              data-kind="primary"
              disabled={blocked}
              onClick={() =>
                explain(
                  `Opens the request panel with "Raising this for ${CLIENT.company} · ${CLIENT.first} ${CLIENT.last}" at the top.`
                )
              }
            >
              Continue to the brief
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ 1b. staff: the brief's files */
/**
 * BAL-721. Draws only what changes in ProjectRequestPanel's raise mode: each file row gains a
 * "Share with the expert and client" tick, unticked by default, and the review summary labels each
 * file "Shared" or "Brief only". Every file feeds the AI brief. Only shared files become request
 * documents; a private file keeps no reference and is deleted after 60 days (BAL-709).
 */
const BRIEF_FILES = [
  { id: 'call', name: 'Harbourline discovery call.vtt', meta: 'VTT · 84 KB', shared: false },
  { id: 'notes', name: 'Call notes, Luke.txt', meta: 'TXT · 6 KB', shared: false },
  { id: 'rfp', name: 'Order sync requirements.pdf', meta: 'PDF · 1.2 MB', shared: true },
];

function FileTag({ shared }) {
  return (
    <span className="pill" data-tone={shared ? 'info' : undefined}>
      {shared ? 'Shared' : 'Brief only'}
    </span>
  );
}

function FilesScreen({ notes }) {
  const [shared, setShared] = useState(() =>
    Object.fromEntries(BRIEF_FILES.map((f) => [f.id, f.shared]))
  );
  const privateCount = BRIEF_FILES.filter((f) => !shared[f.id]).length;
  let privateLine = null;
  if (privateCount > 0) {
    privateLine = (
      <p className="small muted">
        {privateCount === 1 ? '1 file is' : `${privateCount} files are`} used for the brief only.
        The expert and {CLIENT.company} won&apos;t be able to open{' '}
        {privateCount === 1 ? 'it' : 'them'}.
      </p>
    );
  }

  return (
    <div className="st-page">
      <Notes show={notes}>
        <Note>
          Raise mode only. Files start unticked; the PDF is drawn ticked to show both states. A
          client raising their own request sees no tick, and every file is shared.
        </Note>
        <Note>
          What a private file says can appear in the brief. That is intended: private files enrich
          the request, but nobody outside Balo can open them.
        </Note>
      </Notes>
      <div className="st-wrap">
        <p className="st-crumb">Admin › Requests › Set up a client › Brief</p>
        <div className="rf-banner">
          <IconUserRound size={16} />
          <span>
            Raising this for <b>{CLIENT.company}</b> · {CLIENT.first} {CLIENT.last}
          </span>
        </div>
        <div className="st-card">
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            <h1 className="st-h1">Upload your project docs</h1>
            <p className="muted">
              RFPs, requirement docs, call transcripts, screenshots or notes. We&apos;ll read them
              and draft a short brief for you to check over.
            </p>
          </div>
          <div className="rf-drop">
            Drop files here or browse · PDF, PNG, JPEG, WEBP, TXT or VTT · up to 4 files · 5 MB each
          </div>
          <div className="rf-files">
            {BRIEF_FILES.map((f) => (
              <div className="rf-file" key={f.id}>
                <IconFile size={18} />
                <div className="rf-file-main">
                  <span className="rf-file-name">{f.name}</span>
                  <span className="small muted">{f.meta}</span>
                  <label className="rf-share">
                    <input
                      type="checkbox"
                      className="chk"
                      checked={shared[f.id]}
                      onChange={(e) => setShared((s) => ({ ...s, [f.id]: e.target.checked }))}
                    />
                    <span>Share with the expert and client</span>
                  </label>
                </div>
                <FileTag shared={shared[f.id]} />
              </div>
            ))}
          </div>
          <p className="small muted">
            Every file helps draft the brief. Only shared files are attached to the request.
          </p>
        </div>
        <div className="st-card">
          <p className="st-eyebrow">Review · Files</p>
          <div className="rf-sum">
            {BRIEF_FILES.map((f) => (
              <div className="rf-sum-row" key={f.id}>
                <span>{f.name}</span>
                <FileTag shared={shared[f.id]} />
              </div>
            ))}
          </div>
          {privateLine}
        </div>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ 2. staff: send the proposal */
function RichTextNote({ value, onChange }) {
  const ref = useRef(null);
  // Seed once; the editor owns its content after that, as Tiptap does.
  useEffect(() => {
    if (ref.current && ref.current.textContent === '') ref.current.textContent = value;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return (
    <div className="rt">
      <div className="rt-bar" role="toolbar" aria-label="Formatting">
        <button type="button" aria-label="Bold">
          <IconBold />
        </button>
        <button type="button" aria-label="Italic">
          <IconItalic />
        </button>
        <button type="button" aria-label="Bulleted list">
          <IconList />
        </button>
        <i aria-hidden="true" />
        <button type="button" aria-label="Link">
          <IconLink />
        </button>
      </div>
      <div
        ref={ref}
        className="rt-body"
        role="textbox"
        aria-multiline="true"
        aria-labelledby="pb-note-label"
        contentEditable
        suppressContentEditableWarning
        onInput={(e) => onChange(e.currentTarget.textContent ?? '')}
      />
    </div>
  );
}

function SendDialog({ replies, note, onNote, pdf, onPdf, onCancel, onSend, onPreview }) {
  const headingRef = useFocusOnOpen('send');
  return (
    <Overlay onClose={onCancel}>
      <div className="dlg" role="dialog" aria-modal="true" aria-labelledby="pb-send-title">
        <CloseButton onClose={onCancel} />
        <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
          <h1 id="pb-send-title" ref={headingRef} tabIndex={-1} style={{ outline: 'none' }}>
            Send {EXPERT.first}&apos;s proposal to {CLIENT.first}
          </h1>
          <p className="muted">
            {CLIENT.first} can read it without a Balo account. They sign in only when they accept,
            ask for changes or message {EXPERT.first}.
          </p>
        </div>
        <div className="dlg-box">
          <div className="dlg-row">
            <span className="small muted">To</span>
            <span style={{ fontWeight: 600, overflowWrap: 'anywhere' }}>
              {CLIENT.first} {CLIENT.last} · {CLIENT.email}
            </span>
            <span className="dlg-warn">
              Check this address. A typo sends the price to a stranger.
            </span>
          </div>
          <div className="dlg-row">
            <span className="small muted">From</span>
            <span style={{ fontWeight: 500 }}>
              {OWNER.name} via Balo.{' '}
              {replies === 'filed'
                ? `Replies go to ${OWNER.first} and are saved with the request.`
                : `Replies go to ${OWNER.first}.`}
            </span>
          </div>
        </div>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          <span id="pb-note-label" className="st-label">
            Note to {CLIENT.first} <span>(optional, shown at the top of the email)</span>
          </span>
          <RichTextNote value={note} onChange={onNote} />
        </div>
        <label style={{ display: 'flex', gap: 10, alignItems: 'flex-start', cursor: 'pointer' }}>
          <input
            type="checkbox"
            className="chk"
            checked={pdf}
            onChange={(e) => onPdf(e.target.checked)}
          />
          <span>
            Attach the proposal as a PDF{' '}
            <span className="muted">
              (version {PROPOSAL.version}, {PROPOSAL.pages} pages)
            </span>
          </span>
        </label>
        <div className="st-status">
          <IconClock size={14} />
          <span>
            Balo tells you when {CLIENT.first} opens it on Balo, and reminds you if it sits unopened
            for 3 days.
          </span>
        </div>
        <div className="dlg-foot">
          <button type="button" className="link-btn" onClick={onPreview}>
            Preview the email
          </button>
          <div style={{ display: 'flex', gap: 10 }}>
            <button type="button" className="btn" data-kind="outline" onClick={onCancel}>
              Cancel
            </button>
            <button type="button" className="btn" data-kind="primary" onClick={onSend}>
              Send proposal
            </button>
          </div>
        </div>
      </div>
    </Overlay>
  );
}

/** The change sections staff can pick (PROPOSAL_CHANGE_SECTIONS), as the client's modal labels them. */
const CHANGE_SECTIONS = [
  ['general', 'The whole proposal'],
  ['milestones', 'Milestones'],
  ['pricing', 'Pricing'],
  ['payment_terms', 'Payment schedule'],
  ['timeline', 'Timeline'],
  ['assumptions_exclusions', 'Assumptions and exclusions'],
  ['terms', 'Terms'],
];
const REVISE_NOTE_MAX = 4000;

/** BAL-720: staff ask the expert to revise before anything goes to the client. */
function ReviseDialog({ onCancel, onAsk }) {
  const headingRef = useFocusOnOpen('revise');
  const [section, setSection] = useState('pricing');
  const [text, setText] = useState('');
  const [error, setError] = useState(null);
  const submit = () => {
    if (text.trim() === '') {
      setError(`Add a note so ${EXPERT.first} knows what to change.`);
      return;
    }
    onAsk();
  };
  return (
    <Overlay onClose={onCancel}>
      <div
        className="dlg"
        data-size="sm"
        role="dialog"
        aria-modal="true"
        aria-labelledby="pb-revise-title"
      >
        <CloseButton onClose={onCancel} />
        <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
          <h1 id="pb-revise-title" ref={headingRef} tabIndex={-1} style={{ outline: 'none' }}>
            Ask {EXPERT.first} to revise
          </h1>
          <p className="muted">
            Nothing goes to {CLIENT.first}. {EXPERT.first} gets your note by email and in the app,
            and Balo tells you when the new version is in.
          </p>
        </div>
        <div className="st-field">
          <label htmlFor="pb-rev-section">What needs work</label>
          <select
            id="pb-rev-section"
            className="st-input"
            value={section}
            onChange={(e) => setSection(e.target.value)}
          >
            {CHANGE_SECTIONS.map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
        </div>
        <div className="st-field">
          <label htmlFor="pb-rev-note">Note to {EXPERT.first}</label>
          <textarea
            id="pb-rev-note"
            className="st-input"
            style={{ height: 120, padding: '10px 12px', resize: 'vertical' }}
            maxLength={REVISE_NOTE_MAX}
            value={text}
            aria-invalid={error !== null}
            aria-describedby="pb-rev-hint"
            onChange={(e) => {
              setText(e.target.value);
              setError(null);
            }}
            placeholder={`For example: ${CLIENT.first} expects the price to include the data mapping workshop.`}
          />
          {error ? (
            <p id="pb-rev-hint" className="small" style={{ color: 'var(--destructive-strong)' }}>
              {error}
            </p>
          ) : (
            <p id="pb-rev-hint" className="small muted">
              {EXPERT.first} sees it from &ldquo;{OWNER.first} @ Balo&rdquo;. {text.length} /{' '}
              {REVISE_NOTE_MAX.toLocaleString('en-AU')}
            </p>
          )}
        </div>
        <div className="dlg-foot" style={{ justifyContent: 'flex-end' }}>
          <div style={{ display: 'flex', gap: 10 }}>
            <button type="button" className="btn" data-kind="outline" onClick={onCancel}>
              Cancel
            </button>
            <button type="button" className="btn" data-kind="primary" onClick={submit}>
              Ask for changes
            </button>
          </div>
        </div>
      </div>
    </Overlay>
  );
}

/**
 * sent: 'no' is the proposal as it arrives, ready to review: staff send it (the dialog) or ask the
 * expert to revise it (BAL-720). 'changes' is the card while the expert revises. 'unopened' and
 * 'opened' show the card after sending, read from the share link's last_accessed_at.
 */
function SendScreen({
  sent,
  onSent,
  replies,
  note,
  onNote,
  pdf,
  onPdf,
  notes,
  explain,
  go,
  notify,
}) {
  const [dialog, setDialog] = useState(null);
  useEffect(() => setDialog(null), [sent]);

  let status;
  if (sent === 'no') {
    status = (
      <p className="muted">
        {PROPOSAL.total} · {PROPOSAL.pricing} · Ready to send
      </p>
    );
  } else if (sent === 'changes') {
    status = (
      <div className="st-status" style={{ marginTop: 4 }}>
        <IconClock size={14} />
        <span>
          You asked {EXPERT.first} to revise the pricing today at 11:05 am. Balo tells you when
          version {PROPOSAL.version + 1} is in.
        </span>
      </div>
    );
  } else {
    status = (
      <div className="st-status" style={{ marginTop: 4 }}>
        {sent === 'opened' ? <IconEye size={14} /> : <IconMailCheck size={14} />}
        <span>
          Sent to <b>{CLIENT.email}</b> on {PROPOSAL.sentShort}.{' '}
          {sent === 'opened'
            ? `${CLIENT.first} opened it on Balo today at 2:14 pm.`
            : `Not opened on Balo yet.${pdf ? ` ${CLIENT.first} may have read the attached PDF.` : ''} If it stays unopened for 3 days, Balo reminds you.`}
        </span>
      </div>
    );
  }

  let actions;
  if (sent === 'no') {
    actions = (
      <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
        <button
          type="button"
          className="btn"
          data-kind="outline"
          onClick={() => setDialog('revise')}
        >
          Ask {EXPERT.first} to revise
        </button>
        <button type="button" className="btn" data-kind="primary" onClick={() => setDialog('send')}>
          Send to client
        </button>
      </div>
    );
  } else if (sent === 'changes') {
    actions = (
      <span className="pill" data-tone="warning">
        Changes requested
      </span>
    );
  } else {
    actions = (
      <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
        <span className="pill" data-tone={sent === 'opened' ? 'success' : 'info'}>
          {sent === 'opened' ? 'Opened' : 'Sent'}
        </span>
        <button
          type="button"
          className="btn"
          data-kind="outline"
          onClick={() => explain('Opens the same dialog. The fresh link replaces the old one.')}
        >
          Resend
        </button>
      </div>
    );
  }

  let note1;
  if (sent === 'no') {
    note1 = (
      <>
        <Note>
          When {EXPERT.first} submits, {OWNER.first} gets an email and an in-app notice: &ldquo;
          {EXPERT.first} @ {EXPERT.agency} sent a proposal for {PROPOSAL.short}. Review it and send
          it to {CLIENT.company}.&rdquo; Both open this card. The same happens for every resubmit.
        </Note>
        <Note>
          Sending is the approval: there is no separate approved status. The note in the send dialog
          is the app&apos;s rich text editor with the minimal set plus links; its first sentence
          becomes the inbox preview line.
        </Note>
      </>
    );
  } else if (sent === 'changes') {
    note1 = (
      <Note>
        The proposal is changes_requested until {EXPERT.first} resubmits; then the card returns to
        Ready to send with version {PROPOSAL.version + 1}, and {OWNER.first} is told again. Ask to
        revise shows only while nobody at {CLIENT.company} has joined.
      </Note>
    );
  } else {
    note1 = (
      <Note>
        Proposed: the card&apos;s status after sending. Resend opens the same dialog; the new link
        replaces the old one. The first time the link is opened, Balo also tells the owner in the
        app: &ldquo;{CLIENT.first} opened the proposal on Balo&rdquo;.
      </Note>
    );
  }

  return (
    <div className="st-page">
      <Notes show={notes}>{note1}</Notes>
      <div className="st-wrap">
        <p className="st-crumb">
          Admin › {CLIENT.company} › {PROPOSAL.short}
        </p>
        <div className="st-card st-prop">
          <div style={{ minWidth: 0 }}>
            <p style={{ fontWeight: 600 }}>
              Proposal v{PROPOSAL.version} from {EXPERT.name} @ {EXPERT.agency}
            </p>
            {status}
          </div>
          {actions}
        </div>
      </div>
      {dialog === 'send' ? (
        <SendDialog
          replies={replies}
          note={note}
          onNote={onNote}
          pdf={pdf}
          onPdf={onPdf}
          onCancel={() => setDialog(null)}
          onPreview={() => go('email')}
          onSend={() => {
            onSent('unopened');
            notify(`Proposal sent to ${CLIENT.first}`);
          }}
        />
      ) : null}
      {dialog === 'revise' ? (
        <ReviseDialog
          onCancel={() => setDialog(null)}
          onAsk={() => {
            onSent('changes');
            notify(`Asked ${EXPERT.first} to revise`);
          }}
        />
      ) : null}
    </div>
  );
}

/* ------------------------------------------------------------------ 3. the client's email */
function EmailScreen({ replies, note, pdf, notes, go }) {
  const hasNote = note.trim() !== '';
  return (
    <>
      <Notes show={notes}>
        <Note>
          Built from the shipped email kit; light in both themes. The From name is a display name
          only: the address stays Balo&apos;s sending address, and Reply-To points at the reply
          address.
        </Note>
        <Note>
          {replies === 'filed'
            ? 'Footer once the replies ticket ships: replies are filed on the request, staff only.'
            : 'Footer until the replies ticket ships: replies go to the Balo owner only.'}
        </Note>
      </Notes>
      <dl className="em-meta">
        <dt>From</dt>
        <dd>{OWNER.name} via Balo</dd>
        <dt>Subject</dt>
        <dd>Proposal: {PROPOSAL.title}</dd>
        <dt>Preview</dt>
        <dd>{previewLine(note, pdf)}</dd>
        {pdf ? (
          <>
            <dt>Attached</dt>
            <dd style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
              <IconFile size={14} />
              {PROPOSAL.file}
            </dd>
          </>
        ) : null}
      </dl>
      <div className="em-page">
        <div className="em-container">
          <div className="em-panel">
            <img className="em-logo" src={WORDMARK} alt="Balo" width="80" height="38" />
            <h1 className="em-title">Your proposal is ready to review</h1>
            <p className="em-lead">{OWNER.name} @ Balo sent it.</p>
            <p className="em-greeting">Hi {CLIENT.first},</p>
            {hasNote ? (
              <div className="em-notice">
                <p className="em-notice-h">A note from {OWNER.first}</p>
                <p className="em-notice-t">{note}</p>
              </div>
            ) : null}
            <p className="em-p">
              Prepared by {EXPERT.name} @ {EXPERT.agency}, a Salesforce expert vetted by Balo.
            </p>
            <div className="em-facts">
              <div className="em-fact" data-head="true">
                <span className="em-fact-label">Proposal summary</span>
                <span className="em-fact-value">{PROPOSAL.title}</span>
              </div>
              <div className="em-fact">
                <span className="em-fact-label">Total</span>
                <span className="em-fact-value">
                  {PROPOSAL.total}, {PROPOSAL.pricing.toLowerCase()}
                </span>
              </div>
              <div className="em-fact">
                <span className="em-fact-label">Estimated timeline</span>
                <span className="em-fact-value">{PROPOSAL.timelineLong}</span>
              </div>
              <div className="em-fact">
                <span className="em-fact-label">Payment</span>
                <span className="em-fact-value">{PROPOSAL.payment}</span>
              </div>
            </div>
            {pdf ? (
              <div className="em-attach">
                <span className="em-pdf" aria-hidden="true">
                  PDF
                </span>
                <span className="em-attach-text">
                  <span style={{ fontSize: 14, lineHeight: '22px', fontWeight: 600 }}>
                    The full proposal is attached
                  </span>
                  <span
                    style={{ fontSize: 13, lineHeight: '20px', fontWeight: 500, color: '#334155' }}
                  >
                    {PROPOSAL.file}
                  </span>
                  <span style={{ fontSize: 13, lineHeight: '20px', color: '#55647A' }}>
                    For the best experience, and to ask for changes, review it on Balo with the
                    button below.
                  </span>
                </span>
              </div>
            ) : null}
            <button type="button" className="em-btn" onClick={() => go('proposal')}>
              Review proposal on Balo
            </button>
          </div>
          <div className="em-footer">
            <p>
              {replies === 'filed'
                ? `Questions? Reply to this email. It goes to ${OWNER.first} and is saved with your proposal on Balo.`
                : `Questions? Reply to this email. It goes to ${OWNER.first}.`}
            </p>
            <p>© 2026 Balo Technologies Pty Ltd, Melbourne, Australia</p>
            <p>
              <u>Privacy Policy</u>
              {'   '}
              <u>Terms of Service</u>
            </p>
          </div>
        </div>
      </div>
    </>
  );
}

/* ------------------------------------------------------------------ 4. the proposal, no account */
function ProposalPage({ onAccept, onTalk, explain }) {
  return (
    <div className="pp">
      <header className="pp-head">
        <div className="pp-head-in">
          <div className="pp-brand">
            <Logo />
            <span className="muted">Proposal for {CLIENT.company}</span>
          </div>
          <div className="pp-tools">
            <button
              type="button"
              className="btn"
              data-kind="outline"
              onClick={() => explain('Downloads the client PDF.')}
            >
              <IconDownload size={15} />
              Download PDF
            </button>
            <button
              type="button"
              className="btn"
              data-kind="outline"
              onClick={() => explain("Opens BAL-386's share dialog.")}
            >
              <IconShare size={15} />
              Share with a colleague
            </button>
          </div>
        </div>
      </header>
      <main className="pp-main">
        <article className="pp-doc">
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              <span className="pill" data-tone="info">
                Proposal v{PROPOSAL.version}
              </span>
              <span className="pill">Awaiting your review</span>
            </div>
            <h1 className="pp-h1">{PROPOSAL.title}</h1>
            <p className="pp-by muted">
              Prepared by{' '}
              <b>
                {EXPERT.name} @ {EXPERT.agency}
              </b>{' '}
              for <b>{CLIENT.company}</b>. Sent by {OWNER.name} @ Balo on {PROPOSAL.sentOn}.
            </p>
          </div>
          <div className="pp-total">
            <div className="pp-total-top">
              <span className="pp-k">Total amount</span>
              <strong>{PROPOSAL.total}</strong>
            </div>
            <div className="pp-cells">
              <div>
                <p className="pp-k">Pricing</p>
                <p className="pp-v">{PROPOSAL.pricing}</p>
              </div>
              <div>
                <p className="pp-k">Est. timeline</p>
                <p className="pp-v">{PROPOSAL.timeline}</p>
              </div>
              <div>
                <p className="pp-k">Payment</p>
                <p className="pp-v">{PROPOSAL.paymentShort}</p>
              </div>
              <div>
                <p className="pp-k">Deliverables</p>
                <p className="pp-v">{PROPOSAL.deliverables} items</p>
              </div>
            </div>
          </div>
          <section className="pp-sec">
            <h2>Overview</h2>
            <p>
              Sync confirmed orders from Salesforce into NetSuite automatically, with stock and
              invoice status flowing back, so the sales team stops re-keying orders. Phase 1 covers
              standard orders; returns and credit notes are a later phase.
            </p>
          </section>
          <section className="pp-sec">
            <h2>Milestones and deliverables</h2>
            {[
              [
                '1. Discovery and field mapping',
                '$750',
                'Workshop with sales ops and finance, and a signed-off map of every order field between the two systems.',
              ],
              [
                '2. Sync build and testing',
                '$1,500',
                'The integration built in sandbox, tested against 50 real orders from the last quarter.',
              ],
              [
                '3. Go-live and handover',
                '$750',
                'Production release, a week of support after it, and a recorded walkthrough for your admins.',
              ],
            ].map(([name, amount, text]) => (
              <div key={name} className="pp-ms">
                <div>
                  <span>{name}</span>
                  <span>{amount}</span>
                </div>
                <p className="muted" style={{ marginTop: 4 }}>
                  {text}
                </p>
              </div>
            ))}
          </section>
          <div className="pp-two">
            <section className="pp-sec">
              <h2>Assumptions</h2>
              <p className="muted">
                1. Harbourline gives sandbox access to both systems by kickoff.
              </p>
            </section>
            <section className="pp-sec">
              <h2>Not included</h2>
              <p className="muted">1. NetSuite licence or connector costs.</p>
            </section>
          </div>
          <div className="pp-terms">
            <p style={{ fontWeight: 600 }}>Terms</p>
            <p className="muted" style={{ marginTop: 6 }}>
              The <a href="#terms">Balo Project T&amp;Cs</a> apply, the same for every project on
              Balo. {EXPERT.first} adds one term: one round of revisions per deliverable.
            </p>
          </div>
        </article>
        <aside className="pp-aside">
          <div className="pp-act">
            <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
              <h2>Ready to go ahead?</h2>
              <p className="muted">
                Accepting starts the project with {EXPERT.first}. You&apos;ll sign in once, with
                your work Google or Microsoft account or a code we email you.
              </p>
            </div>
            <button
              type="button"
              className="btn"
              data-kind="primary"
              data-size="lg"
              onClick={onAccept}
            >
              Accept proposal
            </button>
            <button
              type="button"
              className="btn"
              data-kind="outline"
              data-size="lg"
              onClick={() => onTalk('changes')}
            >
              Ask for changes
            </button>
            <div className="pp-more">
              <button type="button" onClick={() => onTalk('message')}>
                Message {EXPERT.first}
              </button>
              <button type="button" onClick={() => onTalk('call')}>
                Book a free call with {EXPERT.first}
              </button>
            </div>
          </div>
          <div className="pp-expert">
            <span className="avatar" aria-hidden="true">
              {EXPERT.initials}
            </span>
            <div>
              <p style={{ fontWeight: 600 }}>{EXPERT.name}</p>
              <p className="small muted">{EXPERT.agency}. Salesforce expert, vetted by Balo.</p>
            </div>
          </div>
          <p className="small muted" style={{ padding: '0 4px' }}>
            Your Balo contact is {OWNER.name}. Reply to {OWNER.first}&apos;s email any time.
          </p>
        </aside>
      </main>
      <footer className="pp-foot">
        <div>
          <span>You&apos;re reading version {PROPOSAL.version} without signing in.</span>
          <span>
            Powered by <b>Balo</b>
          </span>
        </div>
      </footer>
    </div>
  );
}

/** Proposed: the contact's link has lapsed or been replaced by a resend. Never a dead end. */
function LapsedLink({ explain }) {
  const [sent, setSent] = useState(false);
  const ref = useFocusOnOpen(sent ? 'sent' : 'lapsed');
  return (
    <div className="jc-page">
      <div className="jc-head">
        <Logo height={24} />
      </div>
      <div className="jc">
        <div className="jc-tile" data-tone="muted" aria-hidden="true">
          {sent ? <IconMailCheck size={26} /> : <IconClock size={26} />}
        </div>
        <h1 ref={ref} tabIndex={-1}>
          {sent ? 'Check your email' : 'This link has stopped working'}
        </h1>
        <p className="jc-sub">
          {sent ? (
            <>
              We sent a fresh link to <b>{CLIENT.masked}</b>. It opens the latest version of the
              proposal.
            </>
          ) : (
            <>
              Links to a proposal stop working after a while, or when a new one is sent. We can
              email a fresh link to <b>{CLIENT.masked}</b>, the address this proposal was sent to.
            </>
          )}
        </p>
        <div className="jc-actions">
          {sent ? (
            <button
              type="button"
              className="btn"
              data-kind="outline"
              data-size="lg"
              onClick={() =>
                explain('Sends another fresh link. Rate-limited like the sign-in code.')
              }
            >
              Send it again
            </button>
          ) : (
            <button
              type="button"
              className="btn"
              data-kind="primary"
              data-size="lg"
              onClick={() => setSent(true)}
            >
              Email me a fresh link
            </button>
          )}
        </div>
        <p className="jc-foot">
          Not the right person? Ask whoever sent you the proposal to share it with you.
        </p>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ 4b and 5. sign-in dialogs */
const TALK_ACTIONS = {
  changes: 'the change request',
  message: `a message to ${EXPERT.first}`,
  call: `${EXPERT.first}'s calendar`,
};

function TermsOfUse() {
  return (
    <p className="dlg-legal">
      By continuing, you agree to Balo&apos;s <a href="#tou">Terms of Use</a> and{' '}
      <a href="#privacy">Privacy Policy</a>.
    </p>
  );
}

function CodeStep({ cta, onBack, onVerify }) {
  const ref = useFocusOnOpen('code');
  return (
    <>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
        <h1 ref={ref} tabIndex={-1} style={{ outline: 'none' }}>
          Check your email
        </h1>
        <p className="muted">
          We sent a 6-digit code to <b style={{ color: 'var(--foreground)' }}>{CLIENT.email}</b>. It
          works for 10 minutes.
        </p>
      </div>
      <div className="st-field">
        <label htmlFor="pb-code">Code</label>
        <input
          id="pb-code"
          className="code-input"
          inputMode="numeric"
          autoComplete="one-time-code"
          defaultValue="482 913"
        />
      </div>
      <button type="button" className="btn" data-kind="primary" data-size="lg" onClick={onVerify}>
        {cta}
      </button>
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12 }} className="small">
        <button type="button" className="link-btn" onClick={onBack}>
          Back
        </button>
        <button type="button" className="link-btn">
          Send a new code
        </button>
      </div>
    </>
  );
}

function SignInButtons({ disabled, onProvider, onCode }) {
  return (
    <div className="dlg-stack">
      <button
        type="button"
        className="btn"
        data-kind="outline"
        data-size="lg"
        disabled={disabled}
        onClick={() => onProvider('Google')}
      >
        Continue with Google
      </button>
      <button
        type="button"
        className="btn"
        data-kind="outline"
        data-size="lg"
        disabled={disabled}
        onClick={() => onProvider('Microsoft')}
      >
        Continue with Microsoft
      </button>
      <button
        type="button"
        className="btn"
        data-kind="primary"
        data-size="lg"
        disabled={disabled}
        onClick={onCode}
      >
        Email me a code
      </button>
    </div>
  );
}

function TalkDialog({ action, onClose, explain }) {
  const [step, setStep] = useState('choose');
  const ref = useFocusOnOpen(step);
  const done = () => {
    onClose();
    explain(`Signs in, then opens the proposal in the app with ${TALK_ACTIONS[action]} open.`);
  };
  return (
    <Overlay onClose={onClose}>
      <div className="dlg" data-size="sm" role="dialog" aria-modal="true" aria-labelledby="pb-talk">
        <CloseButton onClose={onClose} />
        {step === 'code' ? (
          <CodeStep cta="Verify and continue" onBack={() => setStep('choose')} onVerify={done} />
        ) : (
          <>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
              <h1 id="pb-talk" ref={ref} tabIndex={-1} style={{ outline: 'none' }}>
                Sign in to talk to {EXPERT.first}
              </h1>
              <p className="muted">
                Ask for changes, send a message or book a free call. There&apos;s nothing to agree
                to until you accept.
              </p>
            </div>
            <div className="dlg-stack">
              <p className="small muted">
                Sign in as <b style={{ color: 'var(--foreground)' }}>{CLIENT.email}</b>
              </p>
              <SignInButtons onProvider={done} onCode={() => setStep('code')} />
              <TermsOfUse />
            </div>
            <p className="dlg-note">
              Signing in confirms it&apos;s you. There&apos;s no password to set: next time, sign in
              the same way.
            </p>
          </>
        )}
      </div>
    </Overlay>
  );
}

function AcceptDialog({ onClose, onAccepted }) {
  const [agreed, setAgreed] = useState(false);
  const [step, setStep] = useState('choose');
  const ref = useFocusOnOpen(step);
  return (
    <Overlay onClose={onClose}>
      <div className="dlg" data-size="sm" role="dialog" aria-modal="true" aria-labelledby="pb-acc">
        <CloseButton onClose={onClose} />
        {step === 'code' ? (
          <CodeStep
            cta="Verify and accept"
            onBack={() => setStep('choose')}
            onVerify={onAccepted}
          />
        ) : (
          <>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
              <h1 id="pb-acc" ref={ref} tabIndex={-1} style={{ outline: 'none' }}>
                Accept the proposal
              </h1>
              <p className="muted">
                {PROPOSAL.total}, {PROPOSAL.pricing.toLowerCase()}, with {EXPERT.name} @{' '}
                {EXPERT.agency}.
              </p>
            </div>
            <label className="dlg-tick">
              <input
                type="checkbox"
                checked={agreed}
                onChange={(e) => setAgreed(e.target.checked)}
              />
              <span>
                I agree, for {CLIENT.company}, to the <a href="#terms">Balo Project T&amp;Cs</a> and{' '}
                {EXPERT.first}&apos;s additional term.
              </span>
            </label>
            <div className="dlg-stack">
              <p className="small muted">
                Sign in to accept, as <b style={{ color: 'var(--foreground)' }}>{CLIENT.email}</b>
              </p>
              <SignInButtons
                disabled={!agreed}
                onProvider={onAccepted}
                onCode={() => setStep('code')}
              />
              {agreed ? null : <p className="small muted">Tick the box above first.</p>}
              <TermsOfUse />
            </div>
            <p className="dlg-note">
              Signing in confirms it&apos;s you. There&apos;s no password to set: next time, sign in
              the same way.
            </p>
          </>
        )}
      </div>
    </Overlay>
  );
}

function ProposalScreen({ link, dialog, setDialog, notes, explain, go }) {
  if (link === 'lapsed') {
    return (
      <>
        <Notes show={notes}>
          <Note>
            Proposed. Only the contact&apos;s own link offers a fresh one, sent to the address it
            was bound to. A colleague&apos;s shared link keeps BAL-386&apos;s &ldquo;link isn&apos;t
            active&rdquo; page.
          </Note>
        </Notes>
        <LapsedLink explain={explain} />
      </>
    );
  }
  return (
    <>
      <Notes show={notes}>
        {dialog?.kind === 'accept' ? (
          <Note>
            The only place the project terms are agreed. The sign-in buttons stay disabled until the
            box is ticked. Signing in with another address leads to 5b or 5c.
          </Note>
        ) : null}
        {dialog?.kind === 'talk' ? (
          <Note>
            Changes, messages and calls need a sign-in only. After it, the proposal opens in the app
            with that action already open.
          </Note>
        ) : null}
        {dialog ? null : (
          <Note>
            BAL-386&apos;s shared view for the contact&apos;s own link: always the current version,
            no account needed to read.
          </Note>
        )}
      </Notes>
      <ProposalPage
        explain={explain}
        onAccept={() => setDialog({ kind: 'accept' })}
        onTalk={(action) => setDialog({ kind: 'talk', action })}
      />
      {dialog?.kind === 'accept' ? (
        <AcceptDialog onClose={() => setDialog(null)} onAccepted={() => go('accepted')} />
      ) : null}
      {dialog?.kind === 'talk' ? (
        <TalkDialog action={dialog.action} onClose={() => setDialog(null)} explain={explain} />
      ) : null}
    </>
  );
}

/* ------------------------------------------------------------------ 5b. outside the company */
function OutsiderScreen({ notes, explain, go }) {
  const ref = useFocusOnOpen('outsider');
  return (
    <>
      <Notes show={notes}>
        <Note>
          Any address that isn&apos;t on one of the company&apos;s live domains. Reading still
          works; every action is refused, in the UI and on the server.
        </Note>
      </Notes>
      <div className="jc-page">
        <div className="jc-head">
          <Logo height={24} />
          <button type="button" className="jc-out" onClick={() => explain('Signs out.')}>
            Sign out
          </button>
        </div>
        <div className="jc">
          <div className="jc-tile" data-tone="muted" aria-hidden="true">
            <IconUserRound size={26} />
          </div>
          <h1 ref={ref} tabIndex={-1}>
            This proposal is for {CLIENT.company}
          </h1>
          <p className="jc-sub">
            You&apos;re signed in as <b>{CLIENT.personalEmail}</b>. To accept or ask for changes,
            sign in with a Harbourline work address.
          </p>
          <div className="jc-actions">
            <button
              type="button"
              className="btn"
              data-kind="primary"
              data-size="lg"
              onClick={() => explain('Signs out, then back to the sign-in with the same action.')}
            >
              Sign out and switch account
            </button>
            <button
              type="button"
              className="btn"
              data-kind="outline"
              data-size="lg"
              onClick={() => go('proposal')}
            >
              Back to the proposal
            </button>
          </div>
          <p className="jc-foot">
            Not at Harbourline? You can still read the proposal. Ask {OWNER.name} @ Balo if you need
            to be added.
          </p>
        </div>
      </div>
    </>
  );
}

/* ------------------------------------------------------------------ 5c. a colleague accepts */
function ColleagueScreen({ notes, explain }) {
  const [agreed, setAgreed] = useState(false);
  const ref = useFocusOnOpen('colleague');
  return (
    <>
      <Notes show={notes}>
        <Note>
          A verified address on one of the company&apos;s live domains. Joining follows the
          company&apos;s join mode; in Request mode the colleague waits for approval like anyone
          else.
        </Note>
        <Note>
          The contact&apos;s owner invite stays reserved: {CLIENT.first} still becomes the owner on
          first sign-in.
        </Note>
      </Notes>
      <div className="jc-page">
        <div className="jc-head">
          <Logo height={24} />
          <button type="button" className="jc-out" onClick={() => explain('Signs out.')}>
            Sign out
          </button>
        </div>
        <div className="jc">
          <div className="jc-tile" aria-hidden="true">
            {CLIENT.initial}
          </div>
          <h1 ref={ref} tabIndex={-1}>
            Join {CLIENT.company} to accept
          </h1>
          <p className="jc-sub">
            {OWNER.name} @ Balo sent this proposal to {CLIENT.first} {CLIENT.last}. You&apos;re
            signed in as <b>{COLLEAGUE}</b>, so you can accept it for {CLIENT.company} too.
          </p>
          <div className="jc-box">
            <p style={{ fontWeight: 600 }}>{PROPOSAL.title}</p>
            <p className="muted" style={{ marginTop: 2 }}>
              {PROPOSAL.total}, {PROPOSAL.pricing.toLowerCase()} · {EXPERT.name} @ {EXPERT.agency}
            </p>
          </div>
          <label className="jc-tick">
            <input
              type="checkbox"
              className="chk"
              checked={agreed}
              onChange={(e) => setAgreed(e.target.checked)}
            />
            <span>
              For {CLIENT.company}, I agree to the <a href="#terms">Balo Project T&amp;Cs</a> and{' '}
              {EXPERT.first}&apos;s additional term.
            </span>
          </label>
          <div className="jc-actions">
            <button
              type="button"
              className="btn"
              data-kind="primary"
              data-size="lg"
              disabled={!agreed}
              onClick={() =>
                explain(
                  `Joins ${CLIENT.company} as a member and accepts. ${CLIENT.first} and ${OWNER.first} are told.`
                )
              }
            >
              Join and accept
            </button>
            <button
              type="button"
              className="btn"
              data-kind="outline"
              data-size="lg"
              onClick={() => explain('Joins as a member and opens the proposal in the app.')}
            >
              Join without accepting
            </button>
          </div>
          <p className="jc-foot">
            {CLIENT.first} and {OWNER.first} will be told you accepted. {CLIENT.first} stays the
            owner of the {CLIENT.company} workspace.
          </p>
        </div>
      </div>
    </>
  );
}

/* ------------------------------------------------------------------ 6. accepted */
function AcceptedScreen({ notes, explain }) {
  const ref = useFocusOnOpen('accepted');
  return (
    <>
      <Notes show={notes}>
        <Note>
          The contact&apos;s first sign-in accepted the owner invite and switched them into the
          company&apos;s workspace. Acceptance itself is the existing accept path, unchanged.
        </Note>
      </Notes>
      <div className="ws">
        <nav className="ws-nav" aria-label="Main">
          <Logo />
          <div className="ws-switch">
            <span className="ws-mark" aria-hidden="true">
              {CLIENT.initial}
            </span>
            <div style={{ minWidth: 0 }}>
              <p style={{ fontWeight: 600, fontSize: 13 }}>{CLIENT.company}</p>
              <p className="muted" style={{ fontSize: 12 }}>
                Company workspace
              </p>
            </div>
          </div>
          <div className="ws-links">
            <span>Dashboard</span>
            <span>Cases</span>
            <span aria-current="page">Projects</span>
            <span>Messages</span>
          </div>
        </nav>
        <main className="ws-main">
          <div className="ws-in">
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              <div
                className="jc-tile"
                data-tone="success"
                aria-hidden="true"
                style={{ marginBottom: 8 }}
              >
                <IconCheck size={26} />
              </div>
              <h1 ref={ref} tabIndex={-1} className="ws-h1" style={{ outline: 'none' }}>
                You&apos;ve accepted {EXPERT.first}&apos;s proposal
              </h1>
              <p className="muted" style={{ fontSize: 15 }}>
                {PROPOSAL.title}. {EXPERT.name} @ {EXPERT.agency} and {OWNER.first} at Balo both
                know, and the project is set up in {CLIENT.company}&apos;s workspace.
              </p>
            </div>
            <div className="ws-steps">
              <p className="pp-k" style={{ padding: '14px 18px 0' }}>
                What happens next
              </p>
              <div className="ws-step">
                <span className="ws-num" aria-hidden="true">
                  1
                </span>
                <div>
                  <p style={{ fontWeight: 600 }}>Balo sends the first invoice</p>
                  <p className="muted">$1,500, the 50% due on acceptance, to {CLIENT.email}.</p>
                </div>
              </div>
              <div className="ws-step">
                <span className="ws-num" aria-hidden="true">
                  2
                </span>
                <div>
                  <p style={{ fontWeight: 600 }}>Book your kickoff call with {EXPERT.first}</p>
                  <p className="muted">
                    Calls in a project are free. Pick a time that suits you both.
                  </p>
                </div>
              </div>
              <div className="ws-step">
                <span className="ws-num" aria-hidden="true">
                  3
                </span>
                <div>
                  <p style={{ fontWeight: 600 }}>Bring in your team</p>
                  <p className="muted">
                    Colleagues with a {CLIENT.domain} address can join the workspace and follow the
                    project.
                  </p>
                </div>
              </div>
            </div>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12 }}>
              <button
                type="button"
                className="btn"
                data-kind="primary"
                style={{ height: 44, padding: '0 20px' }}
                onClick={() => explain('Opens booking with Priya, free inside the project.')}
              >
                Book kickoff call
              </button>
              <button
                type="button"
                className="btn"
                data-kind="outline"
                style={{ height: 44, padding: '0 20px' }}
                onClick={() => explain('Opens the project.')}
              >
                Go to the project
              </button>
            </div>
            <p className="small muted">
              You&apos;re signed in as {CLIENT.email} with Google. Next time, sign in the same way.
            </p>
          </div>
        </main>
      </div>
    </>
  );
}

/* ------------------------------------------------------------------ prototype harness */
const SCREENS = [
  ['setup', '1 Set up'],
  ['files', '1b Brief files'],
  ['send', '2 Review and send'],
  ['email', '3 Email'],
  ['proposal', '4 Proposal'],
  ['outsider', '5b Outsider'],
  ['colleague', '5c Colleague'],
  ['accepted', '6 Accepted'],
];

export default function ProposalBeforeSignup() {
  const [screen, setScreen] = useState('setup');
  const [domain, setDomain] = useState('new');
  const [sent, setSent] = useState('no');
  const [replies, setReplies] = useState('owner');
  const [link, setLink] = useState('live');
  const [dialog, setDialog] = useState(null);
  const [note, setNote] = useState(NOTE);
  const [pdf, setPdf] = useState(true);
  const [notes, setNotes] = useState(true);
  const [toast, setToast] = useState(null);

  const dismiss = useCallback(() => setToast(null), []);
  const notify = useCallback((message) => setToast(message), []);
  // A stand-in for navigation the prototype does not follow.
  const explain = useCallback((message) => setToast(`Prototype: ${message}`), []);

  const go = useCallback((next) => {
    setToast(null);
    setDialog(null);
    setScreen(next);
    window.scrollTo(0, 0);
  }, []);

  const dialogValue = dialog ? dialog.kind : 'none';
  const pickDialog = (value) => {
    if (value === 'none') setDialog(null);
    else if (value === 'accept') setDialog({ kind: 'accept' });
    else setDialog({ kind: 'talk', action: 'changes' });
  };

  return (
    <div className="pb-root">
      <style>{CSS}</style>
      <div className="proto-bar" role="group" aria-label="Prototype controls">
        <Seg label="Screen" value={screen} onChange={go} options={SCREENS} />
        {screen === 'setup' ? (
          <Seg
            label="Domain"
            value={domain}
            onChange={setDomain}
            options={[
              ['new', 'New'],
              ['unclaimed', 'Unclaimed company'],
              ['members', 'Company with members'],
              ['personal', 'Personal address'],
            ]}
          />
        ) : null}
        {screen === 'send' ? (
          <Seg
            label="Sent"
            value={sent}
            onChange={setSent}
            options={[
              ['no', 'Ready to send'],
              ['changes', 'Changes requested'],
              ['unopened', 'Sent, not opened'],
              ['opened', 'Opened'],
            ]}
          />
        ) : null}
        {screen === 'send' || screen === 'email' ? (
          <Seg
            label="Replies"
            value={replies}
            onChange={setReplies}
            options={[
              ['owner', 'To the owner'],
              ['filed', 'Filed on the request'],
            ]}
          />
        ) : null}
        {screen === 'proposal' ? (
          <Seg
            label="Link"
            value={link}
            onChange={(v) => {
              setDialog(null);
              setLink(v);
            }}
            options={[
              ['live', 'Works'],
              ['lapsed', 'Lapsed'],
            ]}
          />
        ) : null}
        {screen === 'proposal' && link === 'live' ? (
          <Seg
            label="Dialog"
            value={dialogValue}
            onChange={pickDialog}
            options={[
              ['none', 'None'],
              ['talk', '4b Sign in to talk'],
              ['accept', '5 Accept'],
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

      {screen === 'setup' ? <SetupScreen domain={domain} notes={notes} explain={explain} /> : null}
      {screen === 'files' ? <FilesScreen notes={notes} /> : null}
      {screen === 'send' ? (
        <SendScreen
          sent={sent}
          onSent={setSent}
          replies={replies}
          note={note}
          onNote={setNote}
          pdf={pdf}
          onPdf={setPdf}
          notes={notes}
          explain={explain}
          go={go}
          notify={notify}
        />
      ) : null}
      {screen === 'email' ? (
        <EmailScreen replies={replies} note={note} pdf={pdf} notes={notes} go={go} />
      ) : null}
      {screen === 'proposal' ? (
        <ProposalScreen
          link={link}
          dialog={dialog}
          setDialog={setDialog}
          notes={notes}
          explain={explain}
          go={go}
        />
      ) : null}
      {screen === 'outsider' ? <OutsiderScreen notes={notes} explain={explain} go={go} /> : null}
      {screen === 'colleague' ? <ColleagueScreen notes={notes} explain={explain} /> : null}
      {screen === 'accepted' ? <AcceptedScreen notes={notes} explain={explain} /> : null}

      <Toast message={toast} onDismiss={dismiss} />
    </div>
  );
}
