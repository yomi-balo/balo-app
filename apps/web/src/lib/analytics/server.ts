import 'server-only';
import { after } from 'next/server';
import { trackServer, flushServerAnalytics } from '@balo/analytics/server';
import type { ServerEventName, ServerEvents } from '@balo/analytics/server';

export {
  PROJECT_SERVER_EVENTS,
  EXPERT_SERVER_EVENTS,
  BILLING_SERVER_EVENTS,
  PARTY_DOMAIN_SERVER_EVENTS,
  PARTY_MEMBERS_SERVER_EVENTS,
  PARTY_INVITE_SERVER_EVENTS,
  ADMIN_COMPANY_SERVER_EVENTS,
  ADMIN_PARTY_OWNERSHIP_SERVER_EVENTS,
  ADMIN_EXPERT_IDENTITY_SERVER_EVENTS,
  ADMIN_HOME_FEATURING_SERVER_EVENTS,
  PROPOSAL_SHARING_SERVER_EVENTS,
  CLIENT_SETUP_SERVER_EVENTS,
  // BAL-712 — server-only: every country write is a Server Action. NOT in the client
  // `@/lib/analytics` barrel and NOT in `src/test/setup.mocks.ts`'s client mock list.
  COMPANY_SERVER_EVENTS,
  PARTY_JOIN_SERVER_EVENTS,
  SIGNUP_DOMAIN_SERVER_EVENTS,
  ORG_INTENT_SERVER_EVENTS,
  ENGAGEMENT_SERVER_EVENTS,
  AUTH_SERVER_EVENTS,
  PROMO_SERVER_EVENTS,
  ACTION_ITEM_SERVER_EVENTS,
  // BAL-390 — server-only by construction: every review write happens in a Server
  // Action, and there is deliberately NO landing-view event (Gmail's link proxy and
  // Safe Links detonation fetch `/review/{token}` unsolicited).
  REVIEW_SERVER_EVENTS,
  // BAL-408 — server-only. `apps/web` emits FOUR: `GUEST_INVITE_OPENED` (the
  // `/join/{token}` RSC), `GUEST_RECAP_VIEWED` (the guest recap RSC, BAL-439),
  // `GUEST_RECAP_INDEX_VIEWED` (the guest recap INDEX RSC, BAL-492), and
  // `GUEST_CONVERTED_TO_MEMBER` (the verified new-user signup seams via
  // `lib/guest-conversion`, BAL-489); the invite / remove / admit / deny / joined /
  // link-resent events all fire in `apps/api`. ⚠ NOT in the client `@/lib/analytics`
  // barrel and NOT in `src/test/setup.ts`'s client `vi.mock` list — that mock is
  // client-only.
  GUEST_SERVER_EVENTS,
  // BAL-388 — the recap page RSC fires RECAP_VIEWED; its two Server Actions fire
  // CASE_RESOLVED and CASE_RESOLUTION_REQUEST_DISMISSED. All three are emitted from
  // apps/web, so this allowlist is required (the client half lives in @/lib/analytics).
  RECAP_SERVER_EVENTS,
  // BAL-389 — the end-of-call page RSC fires END_OF_CALL_SERVER_EVENTS.VIEWED. Its client
  // half (END_OF_CALL_EVENTS) lives in the @/lib/analytics barrel; both are required.
  END_OF_CALL_SERVER_EVENTS,
  // BAL-414 — server-only by construction: `getChecklistStatus()` is an `import 'server-only'`
  // RSC function, so its reconcile emits via `trackServerAndFlush` below, never the client
  // `track()`. NOT in the client `@/lib/analytics` barrel and NOT in `src/test/setup.ts`'s
  // client `vi.mock` list — that mock is client-only (mirrors GUEST_SERVER_EVENTS/REVIEW_SERVER_EVENTS).
  EXPERT_SETUP_SERVER_EVENTS,
  // BAL-494 — `switchWorkspace()` (this app's own workspace switch service) is the ONE
  // dispatch point for `workspace_switched`. NOT in the client `@/lib/analytics` barrel and
  // NOT in `src/test/setup.ts`'s client `vi.mock` list — that mock is client-only.
  WORKSPACE_SERVER_EVENTS,
  // BAL-431 / ADR-1048 — `uploader_side` / `viewer_side` / `via_all_audience` are gate-resolved
  // facts. NOT in the client `@/lib/analytics` barrel and NOT in `src/test/setup.ts`'s client
  // `vi.mock` list — those are client-only (mirrors WORKSPACE_SERVER_EVENTS above).
  REQUEST_FILE_SERVER_EVENTS,
  // The brief's attached documents — same server-only discipline as REQUEST_FILE_SERVER_EVENTS.
  REQUEST_DOCUMENT_SERVER_EVENTS,
  // BAL-441 — the session receipt/payout pages' RSC fires `SESSION_STATEMENT_VIEWED`; their PDF
  // Route Handlers fire `SESSION_STATEMENT_DOWNLOADED`. Both are `apps/web`-only producers, so
  // this is the first time `CASE_BILLING_SERVER_EVENTS` joins this app's RSC allowlist. NOT in
  // the client `@/lib/analytics` barrel and NOT in `src/test/setup.ts`'s client `vi.mock` list —
  // this family is server-only (`events/case-billing.ts:25-26`).
  CASE_BILLING_SERVER_EVENTS,
  // BAL-478 — the booking flow's first server event. `enforceBookingFunding`
  // (`@/lib/booking/booking-funding-gate.ts`) is the ONE dispatch point.
  BOOKING_SERVER_EVENTS,
  // BAL-705 — `openCaseByMessageAction` fires CASE_OPENED_BY_MESSAGE and `postCaseMessageAction`
  // fires CASE_FIRST_EXPERT_REPLY. NOT in the client `@/lib/analytics` barrel and NOT in
  // `src/test/setup.mocks.ts`'s client mock list — this family is server-only.
  CASE_MESSAGING_SERVER_EVENTS,
} from '@balo/analytics/server';
export type { BookingFundingBlockReason, CompanyCountrySource } from '@balo/analytics/server';
export type {
  RecapState,
  RecapLens,
  RecapContextType,
  RecapEntrySource,
  RecapResolvePromptVariant,
  RecapCta,
  // BAL-421 — the case surface RSC's `case_surface_viewed` payload.
  CaseSurfaceState,
  CaseResolveSource,
} from '@balo/analytics/server';
export type {
  EndOfCallRecapState,
  EndOfCallRatingState,
  EndOfCallAction,
} from '@balo/analytics/server';
export type { EngagementWorkspaceLens, EngagementWorkspaceEntry } from '@balo/analytics/server';
// BAL-441 — the statement pages' lens/source/state dimensions.
export type {
  SessionStatementLens,
  SessionStatementSource,
  SessionStatementState,
} from '@balo/analytics/server';

/**
 * Server-side analytics seam for the web app (RSC / Server Actions). Kept SEPARATE
 * from the client `@/lib/analytics` barrel: `@balo/analytics/server` pulls in
 * `posthog-node`, which must never reach a client bundle — the `server-only` guard
 * turns an accidental client import into a build-time error.
 *
 * Tracks an event AND guarantees delivery on serverless (Vercel). posthog-node
 * batches events in memory; a serverless function can freeze right after the
 * response — including when the render throws `notFound()` / `redirect()` — before
 * the floating POST lands, silently dropping low-frequency events. We enqueue with
 * `trackServer`, then schedule the flush via next/server `after()`: it runs after
 * the response (Vercel keeps the function alive via `waitUntil`) and still runs
 * when the render throws, provided `after()` was registered before the throw.
 * No-op without POSTHOG_API_KEY (the flush is skipped — no instance).
 */
export function trackServerAndFlush<E extends ServerEventName>(
  event: E,
  properties: ServerEvents[E]
): void {
  trackServer(event, properties);
  after(flushServerAnalytics);
}
