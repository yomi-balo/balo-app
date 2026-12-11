/**
 * Authorization capability map (BAL-345 / ADR-1029) — the SINGLE place in the
 * codebase where a membership `role` string is interpreted into capabilities.
 *
 * PURE and dependency-free: NO `@balo/db`, NO `postgres`, NO logging, NO I/O. It
 * lives behind the `@balo/shared/authz` subpath (mirroring `@balo/shared/domains`)
 * precisely so EVERY layer can reach it without a circular or bundle dependency:
 *   - `apps/web` client components (e.g. `billing-capture.ts`) — bundle-safe
 *   - `apps/web` server seam (`lib/authz`) — wraps this with a live role lookup
 *   - `@balo/db` repositories (e.g. `listAdminUserIds`) — derives the admin-role
 *     set from `rolesWithCapability` instead of hardcoding `role IN ('owner',...)`
 *   - `apps/api` notification resolver
 *
 * Keeping this the ONLY role→capability interpretation point means a role string
 * is never re-read anywhere else (HARD CONSTRAINT B — no drift).
 */

export const CAPABILITIES = {
  /** Take part in the party's work (baseline member capability). */
  PARTICIPATE: 'participate',
  /**
   * ⚠ Base-member capability — NOT the join-request approve gate. Every
   * domain-auto-joined member holds this. Do NOT wire the approve/decline
   * endpoints to this; use `MANAGE_MEMBERS`.
   *
   * BAL-540 is this token's first gate call site — closing (or declining a track on) a project
   * request, client-side.
   */
  MANAGE_REQUESTS: 'manage_requests',
  /** Approve one's own proposals (member baseline). */
  APPROVE_OWN_PROPOSALS: 'approve_own_proposals',
  /**
   * The join-request approve/decline + membership-management gate — owner/admin
   * ONLY. This is the capability the BAL-345 approve/decline actions check.
   */
  MANAGE_MEMBERS: 'manage_members',
  /**
   * The billing-management gate — owner/admin ONLY today, but DISTINCT from
   * `MANAGE_MEMBERS` on purpose: ADR-1029's future `finance` role manages billing
   * WITHOUT managing members. Kept separate so the map stays the single point that
   * decides who can manage billing (no coupling to member management).
   */
  MANAGE_BILLING: 'manage_billing',
  /**
   * Draw a company wallet's balance down during Cases (ADR-1040 Amendment 1).
   * BASE member capability — every company member holds it; DISTINCT from
   * `MANAGE_BILLING` (top-up / card / mandate / low-balance mode = owner/admin only).
   * ALWAYS resolved with a COMPANY scope — the wallet is company-scoped, so an
   * agency `expert` (who shares `MEMBER_BUNDLE`) can never exercise it (no company
   * membership ⇒ `hasCapability` fails closed).
   */
  CONSUME_CREDITS: 'consume_credits',
  /**
   * Owner-ONLY governance capability (ADR-1029 (BAL-684 edit)). Gates changing or removing an
   * ADMIN — an admin holds `MANAGE_MEMBERS` but not this, so an admin can promote a base member
   * yet can never demote a peer. `changeMemberRole` (BAL-684) is its first check site.
   * Deliberately absent from `REPRESENTABLE_CAPABILITIES`: governance stays with the customer.
   */
  MANAGE_ORG: 'manage_org',
} as const;

export type Capability = (typeof CAPABILITIES)[keyof typeof CAPABILITIES];

// The base-member bundle: held by company `member` and agency `expert` roles, and
// (by inclusion) by owner/admin.
const MEMBER_BUNDLE: readonly Capability[] = [
  CAPABILITIES.PARTICIPATE,
  CAPABILITIES.MANAGE_REQUESTS,
  CAPABILITIES.APPROVE_OWN_PROPOSALS,
  // Consume is a BASE member capability (company-scoped): every company member draws the
  // wallet down. Manage (top-up/card/mandate) stays owner/admin-only via `ADMIN_BUNDLE`.
  CAPABILITIES.CONSUME_CREDITS,
];

// The admin bundle = everything a member has PLUS member management + billing
// management. (`MANAGE_BILLING` is a distinct token so a future `finance` role can
// hold it without `MANAGE_MEMBERS`.)
const ADMIN_BUNDLE: readonly Capability[] = [
  ...MEMBER_BUNDLE,
  CAPABILITIES.MANAGE_MEMBERS,
  CAPABILITIES.MANAGE_BILLING,
];

// The owner bundle = the admin bundle PLUS the owner-only governance token (`MANAGE_ORG`).
const OWNER_BUNDLE: readonly Capability[] = [...ADMIN_BUNDLE, CAPABILITIES.MANAGE_ORG];

/**
 * Static, membership-axis-only role→capability map. Company roles are
 * `owner|admin|member`; agency roles are `owner|admin|expert`. `member` (company
 * base) and `expert` (agency base) both map to the base member bundle. Any role
 * not present here (e.g. a platform role, or an unknown value) grants nothing.
 *
 * ⚠ FOOTGUN: `member`/`expert` hold `MANAGE_REQUESTS` but NOT `MANAGE_MEMBERS` —
 * the two capability names are one token apart. The approve/decline gate is
 * `MANAGE_MEMBERS`; wiring it to `MANAGE_REQUESTS` would be privilege escalation.
 */
export const ROLE_CAPABILITIES: Record<string, readonly Capability[]> = {
  owner: OWNER_BUNDLE,
  admin: ADMIN_BUNDLE,
  member: MEMBER_BUNDLE, // company base
  expert: MEMBER_BUNDLE, // agency base
};

/** True when `role`'s bundle grants `capability`. Unknown role ⇒ false. */
export function roleHasCapability(role: string, capability: Capability): boolean {
  if (!Object.hasOwn(ROLE_CAPABILITIES, role)) return false;
  return (ROLE_CAPABILITIES[role] ?? []).includes(capability);
}

// The DISTINCT platform-capability axis (BAL-358) — gates Balo-staff mutations by
// `platformRole`, not membership role. Re-exported here so both axes are reachable
// via the single `@balo/shared/authz` subpath. See `./platform.ts`.
export {
  PLATFORM_CAPABILITIES,
  PLATFORM_ROLE_CAPABILITIES,
  platformRoleHasCapability,
  // BAL-560 / ADR-1035 §A1.2 — the per-user override resolution path. `platformRoleHasCapability`
  // above stays the ROLE-ONLY predicate and is the NULL-override fallback these delegate to.
  resolvePlatformCapabilities,
  platformActorHasCapability,
  isPlatformCapability,
  // BAL-541 — the staff-ROLE-SET seam, distinct from the capability seam above: "may this user
  // be NAMED as a request's Balo owner?" asks about a SUBJECT's eligibility, which no capability
  // token expresses. `@balo/db`'s `assignOwner` is the first consumer.
  PLATFORM_STAFF_ROLES,
  platformRoleIsStaff,
  // BAL-558 — the sealed-cookie codec. `PLATFORM_CAPABILITY_SEAL_ORDER` itself is deliberately
  // NOT re-exported here (PIN H): only the codec functions below read it.
  encodeSealedPlatformCapabilities,
  decodeSealedPlatformCapabilities,
  // BAL-561 / D7 — the axis's DISPLAY metadata: the Staff access page's capability list is
  // authored from this map and this group order, never from a page-local copy.
  PLATFORM_CAPABILITY_GROUPS,
  PLATFORM_CAPABILITY_LABELS,
  platformCapabilityGroupMembers,
  platformCapabilityDisplayOrder,
} from './platform';
export type {
  PlatformCapability,
  PlatformStaffRole,
  SealedPlatformCapabilityIndexes,
  PlatformCapabilityGroup,
  PlatformCapabilityLabel,
} from './platform';

// BAL-561 — the STAFF-ACCESS RULE MODULE: the actor re-check, the D2 staff-management floor, the
// draft validation that pre-empts the CHECK, F1's grant-eligibility gain check, C4's grant
// ceiling, and the audit action names. NOT a fourth axis: no token, no role→capability map —
// every MEMBERSHIP question inside it goes through `platformActorHasCapability` above, and every
// GAIN question (F1's eligibility check, C4's ceiling — C7's single `staffAccessDraftGains`) goes
// through that predicate's whole-set sibling `resolvePlatformCapabilities`, also above — never a
// role bundle or override read directly. ONE definition, consumed by `@balo/db`'s save transaction
// and by the Staff access page's floor and eligibility preview. See `./staff-access.ts`.
export {
  PLATFORM_ROLE_LABELS,
  STAFF_ACCESS_AUDIT_ACTIONS,
  userRowIsLive,
  canonicalCustomList,
  storedCustomListOf,
  sameCustomList,
  staffCustomListAllowed,
  customListCanHold,
  validateStaffAccessDraft,
  accountMayManageStaff,
  accountMayGainAccess,
  accountKeepsStaffManagementFloor,
  staffManagementFloorHolds,
  applyStaffAccessDraft,
  precheckStaffAccessSave,
  evaluateLockedStaffAccessSave,
  staffAccessDraftGains,
  staffAccessDraftGainsAnything,
} from './staff-access';
export type {
  StaffAccessAccount,
  StaffAccessPerson,
  StaffAccessState,
  StaffAccessSaveRequest,
  StaffAccessDraft,
  StaffAccessSnapshot,
  StaffAccessDraftRefusal,
  StaffAccessPrecheckRefusal,
  StaffAccessLockedRefusal,
  StaffAccessSaveRefusal,
  StaffAccessDraftValidation,
  StaffAccessPrecheckPassed,
  StaffAccessSavePrecheck,
  StaffAccessLockedRows,
  StaffAccessSaveVerdict,
  StaffAccessDraftGains,
} from './staff-access';

// BAL-568 — the ACCOUNT-LIVENESS classifier: the ONE place the two refusal codes
// (`account_suspended` / `account_deleted`) are chosen, on all three enforcement paths (page
// render, `apps/api` Bearer call, `apps/web` Server Action). Built ON `userRowIsLive` above —
// never a second definition of "live". See `./account-liveness.ts`.
export {
  ACCOUNT_REFUSAL_HEADER,
  classifyAccountRefusal,
  reasonOfRefusal,
  isAccountRefusalCode,
} from './account-liveness';
export type {
  AccountRefusalCode,
  AccountRefusalReason,
  AccountLivenessRow,
} from './account-liveness';

// The DISTINCT engagement-capability axis (BAL-413 / ADR-1046) — gates by DELIVERY
// IDENTITY on ONE already-resolved meeting context, not by membership role and not by
// platform role. Re-exported here so all THREE axes are reachable via the single
// `@balo/shared/authz` subpath. See `./engagement.ts`.
//
// ⚠ `./engagement` imports `CAPABILITIES` / `roleHasCapability` back from this module
// (it delegates the agency-admin decision rather than re-deriving it, per HARD
// CONSTRAINT B). The resulting cycle is deliberate and value-safe — neither side calls
// the other at module-init time. Do not "fix" it by duplicating the admin-role rule.
export {
  ENGAGEMENT_CAPABILITIES,
  ENGAGEMENT_ROLE_CAPABILITIES,
  HOST_ROLES,
  hostRoleHasCapability,
  resolveHostRole,
  hostContextGrants,
  actorAdministersDeliveringAgency,
  relationshipDeniesHosting,
  // BAL-421 — the ONE host-context assembly, shared by BOTH per-app async resolvers. The
  // `apps/web` seam opening (the case surface's expert resolution request) is what made a
  // single definition mandatory rather than merely tidy.
  buildHostContextForExpertProfile,
  // BAL-687 — the host-context mapping onto the delivering-expert standing, for the wrappers
  // that log a refusal.
  hostContextDeliveringExpertStanding,
} from './engagement';
export type {
  EngagementCapability,
  HostRole,
  HostContext,
  ResolvedHostContext,
  RelationshipHostingStatus,
  HostExpertProfile,
  HostContextReads,
  HostContextResolution,
} from './engagement';

// BAL-687 — the SINGLE definition of "the delivering expert still holds": identity AND, when
// the engagement pins a delivering agency, a live membership of it. Pure and bundle-safe. The
// SQL twin for lists lives in `@balo/db` (`_shared/delivering-expert-standing.ts`).
export {
  deliveringExpertStanding,
  DELIVERING_EXPERT_REFUSED_LOG,
} from './delivering-expert-standing';
export type { DeliveringExpertStanding, DeliveringExpertFacts } from './delivering-expert-standing';

// The FILE-PLANE audience core (BAL-431 / ADR-1048) — NOT a fourth axis: no token, no
// role→capability map. It answers "is this track live FOR FILES" and "can this track see this
// file", and its `declined` arm IS `relationshipDeniesHosting` (Ruling 2's location correction
// puts it here, beside that single definition). See `./request-files.ts`.
//
// An `invited` track is `unopened` here — files reach an expert only once their track opens
// (`relationshipIsOpened`, `@balo/shared/project-requests`), the same moment messages do.
export {
  resolveRequestTrackFileAccess,
  requestTrackIsLiveForFiles,
  trackCanReadAllAudienceShare,
  requestFileVisibleToClient,
  requestFileVisibleToTrack,
  resolveRequestFileAudience,
} from './request-files';
export type {
  RequestTrackFileStanding,
  RequestTrackFileAccess,
  RequestFileAudienceFacts,
  RequestTrackRef,
  RequestFileAudienceVia,
  ResolvedRequestFileAudienceEntry,
} from './request-files';

// The expert-side VISIBILITY rule (BAL-419 / ADR-1046 §7) — the counterpart to `./engagement`'s
// ACT rule, deliberately WIDER (it includes agency role `expert`). NOT a fourth axis: no token,
// no role→capability map. See `./expert-side-visibility.ts`.
export {
  actorHasExpertSideVisibility,
  expertSideVisibilityVerdict,
} from './expert-side-visibility';
// ⚠ KEPT DESPITE HAVING NO IMPORTER TODAY — and NOT the same call as dropping
// `apps/api/src/services/credit-session/index.ts`'s re-export. That is an app-INTERNAL barrel
// whose modules stay directly importable, so dropping it removed a second reachable name for
// one rule. THIS file is the package's only entry point: `@balo/shared/authz` is a subpath
// export and `./expert-side-visibility` is unreachable from outside the package, so without
// these two lines the exported function's own parameter types could not be NAMED by any
// consumer (`const lookup: AgencyRoleLookup = …` would not compile).
export type {
  ExpertSideVisibilityProfile,
  AgencyRoleLookup,
  ExpertSideVisibilityVerdict,
} from './expert-side-visibility';

// BAL-684 — the pure role-change rule module (single-owner invariant, who may change whom,
// display rank). Every role literal it needs lives in `MEMBERSHIP_ROLES`; it asks the
// capability map above for everything else.
export * from './role-change';

// The company-level `PARTICIPATE` rule (BAL-566 D14) — the membership axis at COMPANY scope,
// extracted from `authorizeEngagementConversation`'s client arm so the dashboard's Up next card
// (and BAL-567) consume ONE definition. NOT a new axis, no new token. See
// `./company-participation.ts`.
export { resolveCompanyParticipation } from './company-participation';
export type { CompanyParticipation, CompanyRoleLookup } from './company-participation';

/**
 * The set of roles whose bundle grants `capability` — the single source of truth
 * for admin-role fan-out queries (e.g. `listAdminUserIds`). Keeps "a role is only
 * interpreted in the map" true across `@balo/db`. Returns role keys in the map's
 * insertion order (e.g. `MANAGE_MEMBERS` ⇒ `['owner', 'admin']`).
 */
export function rolesWithCapability(capability: Capability): string[] {
  return Object.keys(ROLE_CAPABILITIES).filter((role) => roleHasCapability(role, capability));
}

/**
 * The ONLY capabilities a REPRESENTATION (act-on-behalf, ADR-1028 Phase 1 / BAL-313) may
 * carry. A deliberate, minimal widening of THIS module — NOT a second capability vocabulary:
 * `CAPABILITIES` remains the only token set (HARD CONSTRAINT B).
 *
 * ⚠ A REPRESENTATION IS NOT A ROLE BUNDLE, AND THAT IS THE WHOLE POINT. Reusing
 * `MEMBER_BUNDLE` would hand a Balo AE `CONSUME_CREDITS` — a BASE member capability — and let
 * them draw down the customer's wallet.
 *
 * The five excluded tokens, each for a stated reason:
 *   · `APPROVE_OWN_PROPOSALS` — acceptance stays with the customer.
 *   · `MANAGE_BILLING`, `CONSUME_CREDITS` — money stays with the customer.
 *   · `MANAGE_MEMBERS` — governance stays with the customer.
 *   · `MANAGE_ORG` — owner-only governance (ADR-1029 (BAL-684 edit)); stays with the customer.
 * Adding a token here widens what a non-member may do on a customer's behalf. Not without an
 * ADR.
 */
export const REPRESENTABLE_CAPABILITIES: readonly Capability[] = [
  CAPABILITIES.PARTICIPATE,
  CAPABILITIES.MANAGE_REQUESTS,
];

/**
 * Runtime type guard — the write-path gate for `representations.capabilities` (jsonb, so
 * Postgres validates nothing) and the read-path filter in `activeCapabilitiesFor`.
 *
 * Takes `unknown` on purpose: a `$type<Capability[]>()` on a jsonb column is a compile-time
 * claim the database does not enforce, so the value reaching this guard may be anything.
 */
export function isRepresentableCapability(value: unknown): value is Capability {
  return (
    typeof value === 'string' && (REPRESENTABLE_CAPABILITIES as readonly string[]).includes(value)
  );
}
