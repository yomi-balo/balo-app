import type { LucideIcon } from 'lucide-react';
import {
  LayoutDashboard,
  Video,
  FolderKanban,
  MessageSquare,
  Settings,
  Users,
  User,
  Search,
  CalendarDays,
  LifeBuoy,
  Briefcase,
  Zap,
  Layers,
  ScanSearch,
  Inbox,
  UserPlus,
  Activity,
  ShieldCheck,
  SlidersHorizontal,
} from 'lucide-react';
import type { Workspace } from '@balo/shared/workspaces';
import { CAPABILITIES, PLATFORM_CAPABILITIES } from '@balo/shared/authz';
import type { NavItemKey } from '@/lib/analytics'; // TYPE-ONLY — erased; no posthog-js at runtime
import { helpIndexHref } from '@/lib/help/audience';

/**
 * BAL-495 — the single declarative source for the desktop sidebar, mobile bottom tabs (BAL-501)
 * and ⌘K palette (BAL-500). ADR-1053 gives all three surfaces the same destinations; this is the
 * Lane-0 shared data those surfaces consume.
 *
 * ⚠ NO `'use client'` — this module is data + pure functions, importable from both server and
 * client code. The `'use client'` boundary stays on `sidebar.tsx` / `sidebar-nav-link.tsx`.
 * ⚠ NO `server-only`, NO `@balo/db`, NO `@/lib/authz` — see `NavRequirement` below for why.
 */

/** ADR-1053 workspace the actor is acting AS. The nav SCOPING axis — never an authz input. */
export type NavWorkspaceType = Workspace['type']; // 'company' | 'expert'

/**
 * Which of the sidebar's `<Separator/>`-delimited groups an entry renders in.
 *
 * ⚠ THREE, NOT TWO (BAL-534). `'admin'` is the staff-only "Balo admin" group: it renders ONLY
 * when `resolveNavItems(context, 'admin')` is non-empty, which requires the
 * `VIEW_PLATFORM_ADMIN` token in `NavContext.capabilities`. `resolveMobileNav` below MUST
 * concatenate it too — miss that and every admin entry is silently invisible to the bottom
 * tabs and the More sheet with nothing failing.
 */
export type NavSection = 'primary' | 'secondary' | 'admin';

/** BAL-501 consumes this blind: 'tab' → bottom tab bar, 'more' → the More sheet. Inert here. */
export type NavMobilePriority = 'tab' | 'more';

/** The ONLY badge source that exists (orchestrator decision 1). No unread-messages badge. */
export type NavBadgeSource = 'expertChecklist' | 'agencyPayoutDetails';

/**
 * The ONLY tokens the nav grant set ever carries. Widen deliberately, one ticket at a time.
 *
 * ⚠ Deliberately NARROWER than the full membership `Capability` union. A `NavContext.capabilities`
 * typed as `readonly Capability[]` lets `ctx.capabilities.includes(CAPABILITIES.MANAGE_BILLING)`
 * compile clean and silently return `false` for a token `buildNavContext` never resolves — a
 * hidden-action bug for a future Billing entry, reachable from every client component under the
 * shell via `useSidebarOptional()`. Add a token here ONLY when `nav-context.ts` actually resolves
 * it.
 *
 * ⚠ TWO AXES IN ONE ARRAY, DELIBERATELY (BAL-534). `MANAGE_MEMBERS` is a MEMBERSHIP token and
 * `VIEW_PLATFORM_ADMIN` is a PLATFORM token (ADR-1035). Mixing them here is acceptable ONLY
 * because this array is the nav-scoped UX grant set described below — never an authorization
 * source — and because each token is still resolved by its OWN axis's predicate in
 * `nav-context.ts` (`roleHasCapability` / `hasPlatformCapability`), and every gated surface
 * hard-gates server-side. ADR-1035 bans overloading `hasCapability` with a platform scope; that
 * is a different thing and we are not doing it.
 *
 * ⚠ Scan A (`invariants/nav-registry-capability-gated.test.ts:53-63`) bans the token
 * `platformRole` in this file. `PLATFORM_CAPABILITIES` / `VIEW_PLATFORM_ADMIN` do not
 * contain it. Its `namedImportsFrom(source, '@balo/shared/authz')` assertion is
 * `arrayContaining(['CAPABILITIES'])`, so adding a second specifier is safe.
 */
export type NavCapability =
  | typeof CAPABILITIES.MANAGE_MEMBERS
  | typeof PLATFORM_CAPABILITIES.VIEW_PLATFORM_ADMIN;

export interface NavContext {
  readonly workspaceType: NavWorkspaceType;
  /**
   * ⚠ THE NAV-SCOPED GRANT SET, NOT THE ACTOR'S REAL CAPABILITY SET. Resolved server-side by
   * `buildNavContext`, which WITHHOLDS `MANAGE_MEMBERS` on a personal company — a nav UX rule,
   * not a capability rule. Never an authorization source of truth: every gated surface still
   * hard-gates via `hasCapability` + `notFound()`. This is UX defence-in-depth.
   *
   * ⚠ ALSO STALE BY CONSTRUCTION: derived from the SESSION's `companyRole` (7-day cookie TTL),
   * not a live membership read, so it can be stale in the PERMISSIVE direction for a demoted
   * admin — the entry may render for up to 7 days after the actor lost `MANAGE_MEMBERS`. Harmless
   * today because the Team page hard-gates via `hasCapability` + `notFound()` server-side; a
   * future ticket (e.g. BAL-503) must NOT gate an ACTION on this set without its own live check.
   */
  readonly capabilities: readonly NavCapability[];
  /**
   * BAL-699 — the expert workspace as an agency member who has no expert profile: they run the
   * agency (team, payouts) but do not consult, so the consulting entries (Cases, Calendar,
   * Messages, Expert Settings) have nothing for them. Absent means `false`.
   *
   * ⚠ UX SCOPING, NEVER AUTHORIZATION. It decides which entries are worth showing; every
   * destination still hard-gates server-side. Resolved by `buildNavContext`.
   */
  readonly agencySide?: boolean;
  /**
   * BAL-699 — the agency-side viewer also passes BAL-631's agency-oversight gate, so Projects
   * (the agency view) has something to show them. Same UX-scoping caveat as `agencySide`.
   * Absent means `false`.
   */
  readonly agencyOversight?: boolean;
}

/** A synchronous, PURE predicate over the already-resolved context. Never async, never DB-backed. */
export type NavRequirement = (context: NavContext) => boolean;

/** Explicit "this entry has no capability gate" — every entry states its gate; none omits it. */
export const NO_CAPABILITY_REQUIRED: NavRequirement = () => true;

/** The ONE way an entry declares a capability gate. All tokens must be held. */
export function requiresCapability(...required: readonly NavCapability[]): NavRequirement {
  return (context) => required.every((capability) => context.capabilities.includes(capability));
}

/** The consulting side of the expert workspace (and every company workspace): not agency-only. */
const CONSULTING_SIDE: NavRequirement = (context) => context.agencySide !== true;

/** An agency member with no expert profile, in the expert workspace. */
const AGENCY_SIDE: NavRequirement = (context) => context.agencySide === true;

/**
 * Projects: every consulting-side and company viewer, plus an agency-side viewer only when the
 * agency-oversight gate holds. An agency-side member without oversight has no projects to see.
 */
const PROJECTS_VISIBLE: NavRequirement = (context) =>
  context.agencySide !== true || context.agencyOversight === true;

interface NavEntryBase {
  readonly key: NavItemKey;
  readonly label: string;
  /** BAL-501 — the bottom-tab cell's label, when `label` itself is too long at ~10.5px in a
   *  4-or-5-column bar on a 360px viewport. Falls back to `label` when absent. Sidebar, the
   *  More sheet, and the breadcrumb `<h1>` always render `label` — never this. */
  readonly shortLabel?: string;
  readonly icon: LucideIcon;
  readonly section: NavSection;
  readonly workspaceTypes: readonly NavWorkspaceType[];
  readonly requires: NavRequirement;
  readonly mobilePriority: NavMobilePriority;
  readonly badgeSource?: NavBadgeSource;
  /** Leaves the dashboard shell (a different Next route group). Presentation only. */
  readonly jumpOut?: boolean;
  /** Names the destination in the jump-out link's accessible name ("Help, opens the help centre").
   *  Falls back to the public-directory wording when absent. */
  readonly jumpOutHint?: string;
}

/** An entry that renders. `href` is non-nullable HERE so a consumer never handles a null link. */
export interface EnabledNavEntry extends NavEntryBase {
  readonly enabled: true;
  readonly href: string;
  /** Overrides `href` per active workspace type; `resolveNavItems` substitutes it, so every
   *  surface renders the workspace's own URL. `href` stays the canonical, workspace-free form. */
  readonly hrefByWorkspace?: Readonly<Record<NavWorkspaceType, string>>;
}

/**
 * A placeholder that renders NOWHERE (decision 11). `href` may be null — Help has no help-centre
 * URL yet. Flipping `enabled` to `true` is therefore a TYPE ERROR until an href is supplied,
 * which is exactly the forcing function BAL-500 needs.
 */
export interface DisabledNavEntry extends NavEntryBase {
  readonly enabled: false;
  readonly href: string | null;
}

export type NavEntry = EnabledNavEntry | DisabledNavEntry;

/**
 * ⚠ Disabled entries are INTERLEAVED at their intended final positions (from
 * `.claude/design-references/balo-nav-explorer.jsx`'s `buildNav`), not appended.
 * `resolveNavItems` filters them out, so today's render order is unchanged — and BAL-497/500
 * flip one flag rather than also moving a line. The resolved order is pinned by test.
 */
export const NAV_ENTRIES: readonly NavEntry[] = [
  // ── Primary (top) section ────────────────────────────────────────────────────────────────
  {
    key: 'dashboard',
    label: 'Dashboard',
    shortLabel: 'Home',
    icon: LayoutDashboard,
    href: '/dashboard',
    section: 'primary',
    workspaceTypes: ['company', 'expert'],
    requires: NO_CAPABILITY_REQUIRED,
    mobilePriority: 'tab',
    enabled: true,
  },

  // BAL-497 flips this on. `jumpOut` — /experts lives in the (marketing) route group.
  {
    key: 'find_experts',
    label: 'Find experts',
    shortLabel: 'Experts',
    icon: Search,
    href: '/experts',
    section: 'primary',
    workspaceTypes: ['company'],
    requires: NO_CAPABILITY_REQUIRED,
    mobilePriority: 'tab',
    jumpOut: true,
    enabled: true,
  },

  /**
   * BAL-567 — "Cases" at `/cases`. Renamed in place from the `consultations` key, the
   * "Consultations" label and the `/consultations` href: same position, same icon, same
   * capability posture, same `mobilePriority`.
   *
   * ⚠ NO `shortLabel` ANY MORE. It carried `'Consults'` because "Consultations" does not fit a
   * tab cell; "Cases" does, and an abbreviation of a word that is no longer the label reads as a
   * leftover rather than a choice.
   *
   * ⚠ `/consultations` PERMANENTLY REDIRECTS HERE (`next.config.js`), so a bookmark, an old email
   * deep link, or a crumb still in someone's history lands on the real page rather than a 404.
   */
  {
    key: 'cases',
    label: 'Cases',
    icon: Video,
    href: '/cases',
    section: 'primary',
    workspaceTypes: ['company', 'expert'],
    requires: CONSULTING_SIDE,
    mobilePriority: 'tab',
    enabled: true,
  },

  // ⚠ THE ONE PRIMARY ENTRY DEMOTED OFF THE TAB BAR (ticket §5; prototype MOBILE_HIDDEN).
  {
    key: 'projects',
    label: 'Projects',
    icon: FolderKanban,
    href: '/projects',
    section: 'primary',
    workspaceTypes: ['company', 'expert'],
    requires: PROJECTS_VISIBLE,
    mobilePriority: 'more',
    enabled: true,
  },

  // BAL-498 flipped this on and added the route at app/(dashboard)/expert/calendar. The path is
  // under `expert/` so it inherits the ONLY expert-workspace hard gate (expert/layout.tsx).
  {
    key: 'calendar',
    label: 'Calendar',
    icon: CalendarDays,
    href: '/expert/calendar',
    section: 'primary',
    workspaceTypes: ['expert'],
    requires: CONSULTING_SIDE,
    mobilePriority: 'tab',
    enabled: true,
  },

  {
    key: 'messages',
    label: 'Messages',
    icon: MessageSquare,
    href: '/messages',
    section: 'primary',
    workspaceTypes: ['company', 'expert'],
    requires: CONSULTING_SIDE,
    mobilePriority: 'tab',
    enabled: true,
  },

  // ── Secondary (bottom) section ───────────────────────────────────────────────────────────
  {
    key: 'expert_settings',
    label: 'Expert Settings',
    icon: Settings,
    href: '/expert/settings',
    section: 'secondary',
    workspaceTypes: ['expert'],
    requires: CONSULTING_SIDE,
    mobilePriority: 'more',
    badgeSource: 'expertChecklist',
    enabled: true,
  },

  // BAL-699 — the agency-side counterpart to `expert_settings`: same destination, but a member
  // who does not consult sees only Team and Payouts there, so it is named for what it holds. The
  // badge is the payout-details nudge for the people who can add them.
  {
    key: 'agency_settings',
    label: 'Agency settings',
    icon: SlidersHorizontal,
    href: '/expert/settings',
    section: 'secondary',
    workspaceTypes: ['expert'],
    requires: AGENCY_SIDE,
    mobilePriority: 'more',
    badgeSource: 'agencyPayoutDetails',
    enabled: true,
  },

  // BAL-503 — the CLIENT counterpart to `expert_settings`: one Settings destination fronting
  // Company / Team / Credits & billing / Notifications (`/settings/<section>`). Ungated at the
  // nav layer on purpose — every section either has no gate (billing, company, notifications) or
  // keeps its own live server-side gate (team, `settings/team/page.tsx`). See ADR-1029 + `:64`
  // above.
  {
    key: 'settings',
    label: 'Settings',
    icon: Settings,
    href: '/settings',
    section: 'secondary',
    workspaceTypes: ['company'],
    requires: NO_CAPABILITY_REQUIRED,
    mobilePriority: 'more',
    enabled: true,
  },

  // BAL-347: owner/admin on a NON-personal company. The personal-company half is enforced
  // SERVER-SIDE by withholding the token (`buildNavContext`) — never re-derived here.
  // BAL-503: narrowed to the EXPERT workspace only — the company client now reaches Team via
  // the `settings` entry above (`/settings/team`, a nested Settings section). `href` and
  // `requires` are unchanged — only `workspaceTypes` narrows.
  {
    key: 'team',
    label: 'Team',
    icon: Users,
    href: '/settings/team',
    section: 'secondary',
    workspaceTypes: ['expert'],
    requires: requiresCapability(CAPABILITIES.MANAGE_MEMBERS),
    mobilePriority: 'more',
    enabled: true,
  },

  {
    key: 'account',
    label: 'Account',
    icon: User,
    href: '/settings/account',
    section: 'secondary',
    workspaceTypes: ['company', 'expert'],
    requires: NO_CAPABILITY_REQUIRED,
    mobilePriority: 'more',
    enabled: true,
  },

  // The help centre lives in the `(marketing)` route group, outside the app shell, so it jumps
  // out. `href` is the canonical index; `hrefByWorkspace` opens each workspace on its own side.
  {
    key: 'help',
    label: 'Help',
    icon: LifeBuoy,
    href: helpIndexHref(),
    hrefByWorkspace: { company: helpIndexHref('client'), expert: helpIndexHref('expert') },
    section: 'secondary',
    workspaceTypes: ['company', 'expert'],
    requires: NO_CAPABILITY_REQUIRED,
    mobilePriority: 'more',
    jumpOut: true,
    jumpOutHint: 'opens the help centre',
    enabled: true,
  },

  // ── Balo admin (staff-only) section ───────────────────────────────────────────────────────
  // BAL-534 / ADR-1053 Amendment 1. Authored as a THIRD BLOCK AT THE END, after `secondary`:
  // `resolveMobileNav` concatenates primary → secondary → admin and calls that "registry
  // order", and `nav-registry.test.ts` pins the three-block authoring order that makes it true.
  //
  // All four are `mobilePriority: 'more'` — the tab bar already fills to MOBILE_TAB_LIMIT for
  // BOTH workspace types, so no admin item could reach it anyway.
  //
  // ⚠ NO `Projects → /projects?lens=admin` ROW (orchestrator D5). `defaultLensFor` already
  // lands a platform admin on the admin lens from the bare `/projects` the existing primary
  // entry links to, and `usePathname()` never carries a query string, so a query-string href
  // can never render active. Its entry point is row 1 of `/admin/catalogue`.
  //
  // ⚠ `workspaceTypes: ['company', 'expert']` — staff may be in EITHER workspace (AC).
  // ⚠ No `jumpOut` — all targets live inside the `(dashboard)` route group.
  //
  // BAL-548 — 'admin_home' is authored FIRST in this block: the design prototype's `ADMIN_NAV`
  // leads with Home, and the pending-actions queue is the lane's entry point. Label collision
  // with the member `dashboard` entry (`label: 'Dashboard'`, `shortLabel: 'Home'`) is not an
  // issue — in the More sheet the admin rows now sit under a "Balo admin" heading (BAL-548
  // item 2), so the two "Home"s are never ambiguous in context.
  // ⚠ NO `badgeSource`. An open-count badge is deferred: it needs a new `NavBadgeSource`, a new
  // renderer, and a platform-wide `admin_alerts` count threaded through `NavContext` on EVERY
  // nav render for EVERY staff member on EVERY page — a cross-tenant aggregate on the hot path,
  // to duplicate a number the Home page already shows one click away.
  {
    key: 'admin_home',
    label: 'Home',
    icon: Inbox,
    href: '/admin',
    section: 'admin',
    workspaceTypes: ['company', 'expert'],
    requires: requiresCapability(PLATFORM_CAPABILITIES.VIEW_PLATFORM_ADMIN),
    mobilePriority: 'more',
    enabled: true,
  },
  // BAL-549 — 'admin_applications' is authored right after 'admin_home' (the block's authored
  // order is pinned; `admin_home` stays first). Without a row here, `/admin/applications` is
  // the only `/admin/*` surface with no entry in the "Balo admin" sidebar/More-sheet group
  // (catalogue and lookup both have one) — approved as a deliberate scope addition alongside
  // the plan's own ruling. It also makes `resolveBreadcrumbTrail('/admin/applications')`
  // resolve to `Applications` for free via `exactCrumbLabelFor` — THE ONE `<h1>` the list page
  // otherwise would not have.
  //
  // ⚠ Gated on `VIEW_PLATFORM_ADMIN`, NOT `REVIEW_EXPERT_APPLICATIONS` — see the trailing note
  // below: nav entries here gate REACHABILITY, not the per-surface token. Both staff roles hold
  // both tokens today, so there is no visible difference; the consistency is the point.
  {
    key: 'admin_applications',
    label: 'Applications',
    icon: UserPlus,
    href: '/admin/applications',
    section: 'admin',
    workspaceTypes: ['company', 'expert'],
    requires: requiresCapability(PLATFORM_CAPABILITIES.VIEW_PLATFORM_ADMIN),
    mobilePriority: 'more',
    enabled: true,
  },
  {
    key: 'admin_engagements',
    label: 'Engagements',
    icon: Briefcase,
    href: '/engagements',
    section: 'admin',
    workspaceTypes: ['company', 'expert'],
    requires: requiresCapability(PLATFORM_CAPABILITIES.VIEW_PLATFORM_ADMIN),
    mobilePriority: 'more',
    enabled: true,
  },
  {
    key: 'admin_promo_codes',
    label: 'Promo codes',
    icon: Zap,
    href: '/promo-codes',
    section: 'admin',
    workspaceTypes: ['company', 'expert'],
    requires: requiresCapability(PLATFORM_CAPABILITIES.VIEW_PLATFORM_ADMIN),
    mobilePriority: 'more',
    enabled: true,
  },
  {
    key: 'admin_catalogue',
    label: 'Config & catalogue',
    icon: Layers,
    href: '/admin/catalogue',
    section: 'admin',
    workspaceTypes: ['company', 'expert'],
    requires: requiresCapability(PLATFORM_CAPABILITIES.VIEW_PLATFORM_ADMIN),
    mobilePriority: 'more',
    enabled: true,
  },
  {
    // BAL-550 — the capture-health detail lens, after `admin_catalogue` per the design's
    // `ADMIN_NAV` order. ⚠ Gated on `VIEW_PLATFORM_ADMIN`, NOT `REDRIVE_JOB` — the page is
    // readable by any staff member; only the re-drive button is not.
    key: 'admin_health',
    label: 'Capture health',
    icon: Activity,
    href: '/admin/health/capture',
    section: 'admin',
    workspaceTypes: ['company', 'expert'],
    requires: requiresCapability(PLATFORM_CAPABILITIES.VIEW_PLATFORM_ADMIN),
    mobilePriority: 'more',
    enabled: true,
  },
  {
    key: 'admin_lookup',
    label: 'Lookup',
    icon: ScanSearch,
    href: '/admin/lookup',
    section: 'admin',
    workspaceTypes: ['company', 'expert'],
    requires: requiresCapability(PLATFORM_CAPABILITIES.VIEW_PLATFORM_ADMIN),
    mobilePriority: 'more',
    enabled: true,
  },
  // BAL-561 — 'admin_staff_access' is authored last in this block, after 'admin_lookup'. Gated
  // on `VIEW_PLATFORM_ADMIN`, NOT `MANAGE_STAFF_CAPABILITIES` — the same reachability-vs-per-
  // surface-token distinction the `admin_applications` comment above states: every staff member
  // who can open `/admin` sees this entry; the page itself resolves `MANAGE_STAFF_CAPABILITIES`
  // and renders the no-access state for a staff member who does not hold it (D5).
  {
    key: 'admin_staff_access',
    label: 'Staff access',
    icon: ShieldCheck,
    href: '/admin/staff-access',
    section: 'admin',
    workspaceTypes: ['company', 'expert'],
    requires: requiresCapability(PLATFORM_CAPABILITIES.VIEW_PLATFORM_ADMIN),
    mobilePriority: 'more',
    enabled: true,
  },
];

// ⚠ The nav entries above are gated on `VIEW_PLATFORM_ADMIN`, **not** on each destination's own
// token. `/promo-codes` keeps its `isPlatformAdmin → notFound()` page gate untouched (out of
// scope). Per-item nav tokens are the D5 bundle split — do not pre-empt.

/**
 * A REAL type guard — `entry.enabled === true` is verified by the compiler against
 * `EnabledNavEntry` / `DisabledNavEntry`'s discriminant, unlike a user-supplied predicate body
 * (which TypeScript never checks). Applied FIRST and standalone: deleting the conjunct from an
 * inline `(entry): entry is EnabledNavEntry => entry.enabled && ...` predicate would still
 * compile, silently leaking a disabled entry — `find_experts` (a live href) into the resolved
 * list, or `href: null` (help — calendar gained a real href in BAL-498) into `<Link>`, crashing
 * the shell.
 */
const isEnabled = (entry: NavEntry): entry is EnabledNavEntry => entry.enabled === true;

/**
 * The ONE resolver all three surfaces share. Preserves `NAV_ENTRIES` order exactly (decision 12).
 * Four gates, in order: enabled → section → workspace scope → capability predicate.
 *
 * `entry.section === section` is a comparison on a PRESENTATION field, not an authorization
 * input. The invariant's deny-list names `role ===` / `lens` / `activeMode` / `platformRole` /
 * `companyRole` / `isPersonal` — never a bare `===`.
 */
export function selectNavItems(
  entries: readonly NavEntry[],
  context: NavContext,
  section: NavSection
): readonly EnabledNavEntry[] {
  return entries
    .filter(isEnabled)
    .filter(
      (entry) =>
        entry.section === section &&
        entry.workspaceTypes.includes(context.workspaceType) &&
        entry.requires(context)
    )
    .map((entry) =>
      entry.hrefByWorkspace
        ? { ...entry, href: entry.hrefByWorkspace[context.workspaceType] }
        : entry
    );
}

export function resolveNavItems(
  context: NavContext,
  section: NavSection
): readonly EnabledNavEntry[] {
  return selectNavItems(NAV_ENTRIES, context, section);
}

/** BAL-501 — the bar's cap. At most 4 tabs + the always-present More cell = 5 columns. */
export const MOBILE_TAB_LIMIT = 4;

export interface MobileNavSplit {
  readonly tabs: readonly EnabledNavEntry[];
  readonly moreItems: readonly EnabledNavEntry[];
}

/**
 * The cap + overflow rule, over an ALREADY-RESOLVED list, in registry order.
 * Exported for test: with only 3 `'tab'` candidates enabled today the cap branch is unreachable
 * through a NavContext, and an untested `.slice()` is exactly the vacuous-AC failure the resolver
 * flagged for badges. BAL-497 makes it 4; a 5th would make it live.
 */
export function splitMobileNav(
  items: readonly EnabledNavEntry[],
  limit: number = MOBILE_TAB_LIMIT
): MobileNavSplit {
  const tabs = items.filter((entry) => entry.mobilePriority === 'tab').slice(0, limit);
  const promoted = new Set(tabs);
  return { tabs, moreItems: items.filter((entry) => !promoted.has(entry)) };
}

function resolveMobileNav(context: NavContext): MobileNavSplit {
  // `NAV_ENTRIES` is authored primary-block, then secondary-block, then admin-block, so this
  // concatenation IS registry order. Pinned by test.
  return splitMobileNav([
    ...resolveNavItems(context, 'primary'),
    ...resolveNavItems(context, 'secondary'),
    ...resolveNavItems(context, 'admin'),
  ]);
}

/** BAL-501 — the bottom tab bar's resolved entries, capped at `MOBILE_TAB_LIMIT`, registry order. */
export function resolveMobileTabs(context: NavContext): readonly EnabledNavEntry[] {
  return resolveMobileNav(context).tabs;
}

/** BAL-501 — the More sheet's resolved entries: every `'more'` entry plus any tab overflow,
 *  in their original registry position (subtraction from the same ordered list — see
 *  `splitMobileNav`). */
export function resolveMoreItems(context: NavContext): readonly EnabledNavEntry[] {
  return resolveMobileNav(context).moreItems;
}

/**
 * BAL-499 — one rendered breadcrumb. `href === null` means this crumb is the current page,
 * never a link target.
 */
export interface NavCrumb {
  readonly label: string;
  readonly href: string | null;
}

/**
 * BAL-499 (D5/D11) — labels for `(dashboard)` routes that are real destinations but deliberately
 * NOT nav entries (adding them would ship unwanted sidebar/bottom-tab/⌘K items — `NAV_ENTRIES`
 * drives all three surfaces). Kept HERE rather than in the breadcrumb component so `NAV_ENTRIES`
 * still has exactly one consumer (Scan C), and so route labels have ONE home.
 *
 * ⚠ BAL-534 REMOVED `/engagements` and `/promo-codes` from this table. They are now enabled
 * registry hrefs (the staff-only `admin` section), so `exactCrumbLabelFor` matches `NAV_ENTRIES`
 * first and these rows were dead. Both labels are unchanged, and breadcrumb resolution reads no
 * capability and no actor, so no viewer's crumbs changed.
 */
const SUPPLEMENTAL_ROUTE_LABELS: Readonly<Record<string, string>> = {
  '/billing/top-up': 'Top up',
  '/redeem': 'Redeem a code',
  // BAL-503 — the three NEW Settings sections. `/settings` itself and `/settings/team` are both
  // enabled registry hrefs, so `exactCrumbLabelFor` matches them first and they need no row here.
  '/settings/company': 'Company',
  '/settings/billing': 'Credits & billing',
  '/settings/notifications': 'Notifications',
};

/**
 * BAL-641 — route to the href of its parent, for a supplemental (non-nav) route that still needs
 * a way back. `Breadcrumbs` turns the parent crumb into the mobile back arrow and the earlier
 * desktop crumb, so a route listed here needs no bespoke back button. The parent's LABEL is never
 * typed here: {@link supplementalParentFor} resolves it from the registry so labels keep one home.
 * `/billing/top-up` has no parent row yet, so it shows no back arrow. Exported for the
 * drift-guard test only.
 */
export const SUPPLEMENTAL_ROUTE_PARENTS: Readonly<Record<string, string>> = {
  '/redeem': '/dashboard',
};

/**
 * BAL-499 (D5/D11) — first path segment to the list an entity route sits under. The parent crumb
 * ALWAYS carries an href, so the way back is never lost even when the entity itself has
 * published no label yet.
 */
const ENTITY_PARENTS: Readonly<Record<string, NavCrumb>> = {
  // BAL-567 — the real list, at last. All three rows below used to point at `/consultations`, a
  // "Coming soon" stub; `/cases` is a built page, so this is now a parent rather than a placeholder.
  cases: { label: 'Cases', href: '/cases' },
  /**
   * ⚠⚠ BAL-567 DROPPED `meetings` AND `sessions` (D5, BAL-533's precedent), AND THE COST IS
   * NAMED RATHER THAN HIDDEN.
   *
   * WHY: a meeting or a session can belong to a CASE or to a PROJECT, so no single static parent
   * is honest for either segment. Deriving the right one needs a database read, and
   * `Breadcrumbs` resolves client-side from the pathname alone. Pointing both at Cases would
   * mis-parent every project meeting; pointing them at Projects would mis-parent every case
   * meeting. Saying nothing is the only answer that is never wrong.
   *
   * WHAT IS NOT LOST: no route loses its heading. `/meetings/[meetingId]` and both
   * `/sessions/[sessionId]/*` routes publish their own `EntityCrumb`, and
   * `/meetings/[meetingId]/end` renders its own `<h1>` — which means dropping its parent actually
   * REMOVES a pre-existing duplicate-`h1` defect there.
   *
   * WHAT IS LOST: the mobile back arrow on those routes. The in-call "Back to {context}" link
   * (`back-to-context.ts`) is the real affordance and is untouched. Deriving the parent from the
   * meeting's own context is the better answer and needs `breadcrumb-context` to carry a parent —
   * a follow-up, not this ticket.
   */
  // BAL-533 — Projects, NOT Engagements: `/engagements` is the admin-only list (`notFound()` for
  // non-staff) and `/engagements/[id]` is project-only, so `/projects` is the honest, never-404
  // parent for every lens.
  engagements: { label: 'Projects', href: '/projects' },
  projects: { label: 'Projects', href: '/projects' },
};

/**
 * An enabled registry entry's label for `pathname`, else the supplemental table's, else
 * `undefined`.
 *
 * ⚠ `Object.hasOwn`, NOT a bare index — `SUPPLEMENTAL_ROUTE_LABELS[pathname]` indexes a plain
 * object literal, which resolves INHERITED keys too: a `pathname` of `constructor` / `toString`
 * / `valueOf` / `__proto__` would return a non-`undefined` value, pass the `=== undefined` guard
 * in `resolveBreadcrumbTrail`, and hand a non-string to `<Link>`. Safe only incidentally today
 * because every key here starts with `/`. This repo already treats the bare-index class as a
 * defect — see the `Object.hasOwn` docblock at `meetings/[meetingId]/page.tsx:56-62`.
 */
function exactCrumbLabelFor(pathname: string, context?: NavContext): string | undefined {
  const enabled = NAV_ENTRIES.filter(isEnabled);
  // Two entries can share an href (BAL-699: Expert Settings / Agency settings). With a context, the
  // one this viewer's nav actually shows wins; without one, the first declared does.
  const scoped =
    context === undefined
      ? undefined
      : enabled.find(
          (candidate) =>
            candidate.href === pathname &&
            candidate.workspaceTypes.includes(context.workspaceType) &&
            candidate.requires(context)
        );
  const entry = scoped ?? enabled.find((candidate) => candidate.href === pathname);
  if (entry !== undefined) return entry.label;
  if (!Object.hasOwn(SUPPLEMENTAL_ROUTE_LABELS, pathname)) return undefined;
  return SUPPLEMENTAL_ROUTE_LABELS[pathname];
}

/**
 * BAL-641 — the parent crumb for a supplemental route, else `undefined`. `Object.hasOwn` for the
 * reason given on {@link exactCrumbLabelFor}. A parent href with no label yields `undefined`
 * rather than a hand-typed or empty crumb (D11: no crumb beats a wrong crumb).
 */
function supplementalParentFor(pathname: string, context?: NavContext): NavCrumb | undefined {
  if (!Object.hasOwn(SUPPLEMENTAL_ROUTE_PARENTS, pathname)) return undefined;
  const parentHref = SUPPLEMENTAL_ROUTE_PARENTS[pathname];
  if (parentHref === undefined) return undefined;
  const label = exactCrumbLabelFor(parentHref, context);
  return label === undefined ? undefined : { label, href: parentHref };
}

/** The path's first segment (between the leading `/` and the next `/`, or the end of string). */
function firstSegmentOf(pathname: string): string {
  const [, segment] = pathname.split('/');
  return segment ?? '';
}

/**
 * BAL-499 (D5) — the route-derived crumb trail for `pathname`, deepest-last. An entity route
 * yields ONLY its parent — the entity's own crumb is published by the page (`EntityCrumb`,
 * `breadcrumb-context.tsx`) and appended by `Breadcrumbs`. An unrecognised route yields `[]`: no
 * crumb beats a wrong crumb (D11) — the old silent `'Dashboard'` fallback is gone. An exact
 * (nav or supplemental) route yields its own crumb with `href: null`, preceded by ONE parent
 * crumb when `SUPPLEMENTAL_ROUTE_PARENTS` names one (BAL-641).
 *
 * ⚠ `Object.hasOwn` guards `ENTITY_PARENTS` for the same reason as `exactCrumbLabelFor` above:
 * `firstSegmentOf` returns a bare path segment, and `constructor` / `toString` / `valueOf` /
 * `__proto__` are all reachable inputs once ANY `(dashboard)/[slug]` catch-all route exists. Not
 * reachable today (no such route), but this repo treats the class as a defect regardless of
 * reachability (see the docblock above).
 */
export function resolveBreadcrumbTrail(
  pathname: string,
  context?: NavContext
): readonly NavCrumb[] {
  const exact = exactCrumbLabelFor(pathname, context);
  if (exact !== undefined) {
    const parent = supplementalParentFor(pathname, context);
    const current: NavCrumb = { label: exact, href: null };
    return parent === undefined ? [current] : [parent, current];
  }
  const segment = firstSegmentOf(pathname);
  if (!Object.hasOwn(ENTITY_PARENTS, segment)) return [];
  const parent = ENTITY_PARENTS[segment];
  return parent === undefined ? [] : [parent];
}

/**
 * BAL-566 — the ENABLED, workspace-scoped primary nav entry that LISTS an entity route's
 * records, resolved THROUGH {@link ENTITY_PARENTS}`[entitySegment].href`. The dashboard Up next
 * card's footer links use this so its "Cases"/"Consultations" label always matches the live nav
 * entry rather than a hand-typed literal. BAL-567 re-points `ENTITY_PARENTS.cases` at the renamed
 * Cases item, so the dashboard footer follows the key/label/href rename without naming
 * `consultations` anywhere.
 */
export function resolveEntityListNavEntry(
  context: NavContext,
  entitySegment: string
): EnabledNavEntry | undefined {
  if (!Object.hasOwn(ENTITY_PARENTS, entitySegment)) return undefined;
  const parent = ENTITY_PARENTS[entitySegment];
  if (parent === undefined) return undefined;
  return resolveNavItems(context, 'primary').find((entry) => entry.href === parent.href);
}
