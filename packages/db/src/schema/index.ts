// Enums
export * from './enums';

// Tables
export * from './users';
export * from './companies';
export * from './agencies';
export * from './verticals';
export * from './experts';
export * from './guests';
export * from './languages';
export * from './industries';
export * from './payouts';
export * from './company-billing';
export * from './notifications';
export * from './scheduled-notifications';
export * from './user-notifications';
export * from './calendar';
export * from './meeting-calendar-events';
// BAL-475 — the per-recipient calendar-invite send ledger beside the (meeting, party) row.
export * from './meeting-calendar-deliveries';
export * from './availability';
export * from './consultations';
export * from './project-tags';
export * from './project-requests';
export * from './request-origination';
// BAL-431 — THE FIFTH FILE SCOPE. Its own file (the `meeting-files.ts` precedent), NOT buried
// inside `request-origination.ts`: BAL-424's lesson was that burying a file/messaging domain
// there made it undiscoverable.
export * from './request-files';
export * from './expert-referral-invites';
export * from './engagements';
export * from './project-engagements';
export * from './case-engagements';
export * from './case-engagement-products';
export * from './engagement-milestones';
// BAL-661 — the proposal's assumptions, exclusions and additional terms, copied at kickoff.
export * from './engagement-clauses';
// BAL-621 — client change-request rounds on a project, and their optional milestone tags.
export * from './project-change-requests';
// BAL-622 — change orders on a live project, and the milestone lines each one proposes.
export * from './engagement-change-orders';
// BAL-624 — time logged against a time-and-materials project's milestones.
export * from './engagement-time-entries';
export * from './action-items';
export * from './transcripts';
export * from './meetings';
export * from './conversations';
export * from './meeting-contexts';
export * from './meeting-presence';
// BAL-649 — Call now rings. One row per ring; a `new_meeting` ring is its meeting's Call now marker.
export * from './meeting-rings';
export * from './meeting-files';
export * from './meeting-recordings';
export * from './party-domains';
export * from './audit-events';
export * from './party-join-requests';
// BAL-689 — own-domain invites to a company or agency.
export * from './party-invites';
export * from './party-join-optouts';
export * from './credit-wallets';
export * from './credit-ledger';
export * from './credit-holds';
export * from './credit-sessions';
export * from './credit-receivables';
export * from './fx-display-rates';
export * from './proposal-share-links';
export * from './promo-codes';
export * from './stripe-webhook-events';
export * from './daily-webhook-events';
export * from './mux-webhook-events';
export * from './apiroc-webhook-events';
export * from './reviews';
export * from './review-invite-tokens';
export * from './reschedule-proposals';
export * from './representations';
// BAL-541 — staff-internal notes. Its own file, and POLYMORPHIC (`entity_type` + an
// FK-less `entity_id`), so it belongs to no single domain file — the `meeting-contexts.ts`
// precedent for a seam table that points at several parents.
export * from './internal-notes';
// BAL-697 / ADR-1064 — client email replies filed on a request: the per-send reply route, the
// filed reply and its attachments. Its own file: an inbound-mail domain that hangs off a request
// and a contact link but belongs to neither file.
export * from './inbound-email';
// BAL-548 / ADR-1055 — the pending-actions queue and the sweep heartbeat that paces it. Its own
// file, and POLYMORPHIC (`entity_type` + an FK-less `entity_id`), so it belongs to no single
// domain file — the `internal-notes.ts` / `meeting-contexts.ts` precedent.
export * from './admin-alerts';
// BAL-254 / ADR-1022 amendment — the AI-assisted brief parse's async handoff row. Its own file:
// it belongs to the project-request DOMAIN but not to `project-requests.ts`, because a parse is
// a pre-request work item that may never become a request at all.
export * from './project-brief-parses';
// BAL-611 — the AI proposal draft's async handoff row, one live row per relationship. Its own
// file: a work item about a composer, not part of the proposal's own shape.
export * from './proposal-draft-generations';
// BAL-557 — the archive of past expert-application decisions, written when a declined applicant
// starts a new application. Its own file: a history table beside `expert_profiles`' current
// decision columns, not part of the profile's own shape.
export * from './expert-application-decisions';
// BAL-557 — runtime configuration (`key` → jsonb `value`). Generic; each key's type lives in
// `@balo/shared/platform-settings`.
export * from './platform-settings';
// BAL-717 — messages sent through the public contact form at `/contact`.
export * from './contact-messages';
// BAL-711 / ADR-1066 — billing companies, region routing and tax rules.
export * from './billing-config';
// BAL-714 — the tax pinned to each cash-in charge, and the tax invoices / adjustment notes
// issued for taxed top-ups. Own files: they hang off the ledger and billing config but belong
// to neither.
export * from './topup-tax-pins';
export * from './tax-documents';
// BAL-726 — the starter options clients can begin a project request from, and which starter
// each submitted request matched.
export * from './request-starters';
