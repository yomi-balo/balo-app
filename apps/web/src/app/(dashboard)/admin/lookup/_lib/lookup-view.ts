import {
  User,
  UserCog,
  Building2,
  Users,
  Briefcase,
  Handshake,
  CircleDollarSign,
  type LucideIcon,
} from 'lucide-react';
import {
  isLookupUuid,
  LOOKUP_TYPE_FILTERS,
  type LookupEntityType,
  type LookupResult,
  type LookupTypeFilter,
} from '@balo/shared/lookup';
import type { AdminLookupMatchedBy } from '@/lib/analytics';

/**
 * BAL-551 — client-safe view helpers for the Lookup surface: labels, icons, the chip
 * vocabulary, the Open-link policy, and the result-set helpers the shell/chips/list read.
 *
 * ⚠ NO `server-only`, NO value import from `@balo/db` (memory
 * `reference_balo_db_client_bundle_footgun`) — every client component in this route imports
 * from here, so a `@balo/db` value import would drag the postgres driver into the browser
 * bundle.
 */

/** Line-1 label per entity type, matching the copy the drill-in eyebrow renders. */
export const LOOKUP_TYPE_LABEL: Record<LookupEntityType, string> = {
  user: 'User',
  expert: 'Expert',
  company: 'Company',
  agency: 'Agency',
  project_request: 'Project request',
  engagement: 'Engagement',
  credit_session: 'Credit session',
};

/** The row-tile icon per entity type. `Handshake` is distinct from `Briefcase` (project_request). */
export const LOOKUP_TYPE_ICON: Record<LookupEntityType, LucideIcon> = {
  user: User,
  expert: UserCog,
  company: Building2,
  agency: Users,
  project_request: Briefcase,
  engagement: Handshake,
  credit_session: CircleDollarSign,
};

/** The six chip labels, in `LOOKUP_TYPE_FILTERS` order. */
export const LOOKUP_FILTER_LABEL: Record<LookupTypeFilter, string> = {
  all: 'All',
  people: 'People',
  orgs: 'Companies & agencies',
  sessions: 'Sessions',
  requests: 'Requests',
  engagements: 'Engagements',
};

/**
 * Which entity types a chip folds. `null` for `'all'` means "no filter" — `filterByType`
 * treats `null` as "keep everything" rather than an explicit type list.
 */
export const LOOKUP_FILTER_TYPES: Record<LookupTypeFilter, readonly LookupEntityType[] | null> = {
  all: null,
  people: ['user', 'expert'],
  orgs: ['company', 'agency'],
  sessions: ['credit_session'],
  requests: ['project_request'],
  engagements: ['engagement'],
};

/** The results a chip filter keeps. `'all'` (or any `null`-mapped filter) is the identity. */
export function filterByType(
  results: readonly LookupResult[],
  filter: LookupTypeFilter
): readonly LookupResult[] {
  const types = LOOKUP_FILTER_TYPES[filter];
  if (types === null) return results;
  return results.filter((result) => types.includes(result.type));
}

/** Live per-chip counts over the CURRENT (unfiltered) result set. */
export function countsByFilter(results: readonly LookupResult[]): Record<LookupTypeFilter, number> {
  const counts = {} as Record<LookupTypeFilter, number>;
  for (const filter of LOOKUP_TYPE_FILTERS) {
    counts[filter] = filterByType(results, filter).length;
  }
  return counts;
}

/** One resolved Open destination. */
export interface LookupOpenTarget {
  readonly href: string;
  readonly label: string;
}

/**
 * The shell's selected-row state — a `LookupResult` when opened from a live search hit, or a
 * `RecentLookupEntry`-derived shape when opened from Recent.
 *
 * BAL-551 fix round F12 — JUDGMENT CALL: `publicExpertUsername` stays `null` for every
 * Recent-sourced selection, DELIBERATELY, even though Recent's own stored entry could
 * technically carry one. `expert/settings/_actions/save-profile.ts` lets an expert rename
 * their public username (`check-username.ts` even checks availability against OTHER
 * profiles), so a username cached in this browser's Recent list can go stale — worse than a
 * dead link, a stale username can be RE-CLAIMED by a DIFFERENT expert, so a staff member
 * clicking "Open" days later could land on the wrong person's public profile with no
 * indication anything was wrong. `resolveOpenTarget` reads this field, not a live lookup, so
 * `null` here is what keeps a Recent-sourced expert selection from ever rendering a link that
 * might silently be pointing at someone else. `via` is what lets the drill-in explain WHY, in
 * copy the viewer sees, rather than only in this comment.
 */
export interface LookupSelection {
  readonly key: string;
  readonly type: LookupEntityType;
  readonly id: string;
  readonly title: string;
  readonly sub: string;
  readonly publicExpertUsername: string | null;
  /**
   * BAL-555 — the engagement's supertype discriminator, or `null` for every other type. The
   * Open-link policy needs it: `/engagements/[id]` is the PROJECT delivery workspace and
   * 404s a CASE id, and `/cases/[engagementId]` has NO ADMIN LENS at all (C1).
   *
   * ⚠ This is NOT the F12 staleness case: `publicExpertUsername` is never cached because a
   * renamed username can be RE-CLAIMED by a different expert, but `engagements.engagement_type`
   * is IMMUTABLE by schema design (no column default, `schema/engagements.ts`) — a cached
   * value can only ever be right or absent, never wrong.
   */
  readonly engagementType: LookupResult['engagementType'];
  /**
   * BAL-593 — whether `/admin/applications/{id}` is reachable for this hit, mirroring
   * `LookupResult.expertApplicationReviewable`. UNLIKE `publicExpertUsername` (deliberately
   * never cached, F12), a cached value here is safe to carry from Recent: a profile id is
   * NEVER re-claimed, so the only way this flag can go stale is draft → submitted, which can
   * only ADD a link a stale entry lacks, never point at the wrong person. Every non-draft
   * status renders the same staff review page, so there is no further staleness to worry
   * about once an entry stops being `false`.
   */
  readonly expertApplicationReviewable: boolean | null;
  /**
   * BAL-692 — mirrors `LookupResult.expertIdentityState`: non-null when the expert profile is
   * `dormant` or carried-but-`unfinished`, which is what shows the Dormant profile link and
   * words the no-page line. A Recent entry never carries it (it is not persisted, so a stale
   * copy cannot offer a tool for a profile that has since settled), hence `null` there.
   */
  readonly expertIdentityState: LookupResult['expertIdentityState'];
  readonly via: 'search' | 'recent';
}

export function selectionFromResult(result: LookupResult): LookupSelection {
  return {
    key: `${result.type}:${result.id}`,
    type: result.type,
    id: result.id,
    title: result.title,
    sub: result.sub,
    publicExpertUsername: result.publicExpertUsername,
    engagementType: result.engagementType,
    expertApplicationReviewable: result.expertApplicationReviewable,
    expertIdentityState: result.expertIdentityState,
    via: 'search',
  };
}

export function selectionFromRecent(entry: {
  readonly type: LookupEntityType;
  readonly id: string;
  readonly title: string;
  readonly sub: string;
  readonly engagementType?: LookupResult['engagementType'];
  readonly expertApplicationReviewable?: boolean | null;
}): LookupSelection {
  return {
    key: `${entry.type}:${entry.id}`,
    type: entry.type,
    id: entry.id,
    title: entry.title,
    sub: entry.sub,
    // See this interface's own docblock (BAL-551 fix round F12) — deliberately never a cached
    // username, on both paths that reach here (a fresh `remember()` call and a stored entry
    // read back from a prior session).
    publicExpertUsername: null,
    // A legacy stored entry with no `engagementType` reads `undefined` here — normalised to
    // `null` (no Open link) rather than left `undefined`, which `resolveOpenTarget`'s
    // `LookupResult['engagementType']` typing (`'project' | 'case' | 'package' | 'retainer' |
    // null`) does not admit.
    engagementType: entry.engagementType ?? null,
    // Same normalisation, same reason — a legacy stored entry with no flag at all reads
    // `undefined` here, normalised to `null` (no Application link) rather than left
    // `undefined`, which this DTO's `boolean | null` typing does not admit.
    expertApplicationReviewable: entry.expertApplicationReviewable ?? null,
    expertIdentityState: null,
    via: 'recent',
  };
}

/**
 * The Open-link policy (BAL-551 scope ruling, O3). Render the Open affordance ONLY where it
 * resolves for staff:
 *  - `project_request` → `/projects/{id}` ALWAYS (the admin lens is never denied).
 *  - `expert` → `/experts/{publicExpertUsername}` only when a public profile currently
 *    resolves (approved ∧ searchable ∧ live user, encoded upstream in `publicExpertUsername`).
 *  - `engagement` → `/engagements/{id}` ONLY for `engagementType === 'project'` (BAL-555 C1).
 *    `/engagements/[id]` is the PROJECT delivery workspace (`projectEngagementsRepository
 *    .findWithMilestones` filters `engagement_type = 'project'`), so a CASE id resolves to
 *    `undefined` there and 404s; `/cases/[engagementId]` has NO ADMIN LENS at all
 *    (`authorizeEngagementConversation` has no admin arm). A link that 404s is worse than no
 *    link (O3), so a case (or package/retainer) engagement gets no Open link.
 *  - `user` / `company` / `agency` / `credit_session` → no page exists for staff. A link that
 *    404s (the client-lens session receipt, `/meetings/{id}`) is worse than no link, so this
 *    returns `null` and the drill-in renders explanatory copy instead.
 */
export function resolveOpenTarget(
  result: Pick<LookupResult, 'type' | 'id' | 'publicExpertUsername' | 'engagementType'>
): LookupOpenTarget | null {
  if (result.type === 'project_request') {
    return { href: `/projects/${result.id}`, label: 'Open' };
  }
  if (result.type === 'expert' && result.publicExpertUsername !== null) {
    return { href: `/experts/${result.publicExpertUsername}`, label: 'Open' };
  }
  if (result.type === 'engagement' && result.engagementType === 'project') {
    return { href: `/engagements/${result.id}`, label: 'Open' };
  }
  return null;
}

/**
 * BAL-593 — the Lookup→Application drill-in link. Renders ONLY when the hit's
 * `/admin/applications/{id}` destination is reachable: `type === 'expert'` AND
 * `expertApplicationReviewable === true` (a `draft` application, or any non-expert type,
 * carries `false` or `null` and gets no link). This is a navigation convenience, not an
 * authorization boundary — the page itself re-gates on `VIEW_PLATFORM_ADMIN` (the same token
 * Lookup already requires), and editing re-checks `REVIEW_EXPERT_APPLICATIONS` server-side.
 */
export function resolveApplicationTarget(
  selection: Pick<LookupSelection, 'type' | 'id' | 'expertApplicationReviewable'>
): LookupOpenTarget | null {
  if (selection.type === 'expert' && selection.expertApplicationReviewable === true) {
    return { href: `/admin/applications/${selection.id}`, label: 'Application' };
  }
  return null;
}

/**
 * BAL-594 — the Lookup→Domains drill-in link. Companies and agencies resolve to the staff
 * domains page (`/admin/domains/{type}/{id}`); every other type gets none. Like
 * `resolveApplicationTarget` this is a navigation convenience, not an authorization boundary:
 * the page re-gates on `VIEW_PLATFORM_ADMIN` and every write re-checks `MANAGE_PARTY_DOMAINS`.
 */
export function resolveDomainsTarget(
  selection: Pick<LookupSelection, 'type' | 'id'>
): LookupOpenTarget | null {
  if (selection.type === 'company' || selection.type === 'agency') {
    return { href: `/admin/domains/${selection.type}/${selection.id}`, label: 'Domains' };
  }
  return null;
}

/**
 * BAL-630 — the Lookup→Company details drill-in link. Only a company resolves to the staff
 * company page (`/admin/companies/{id}`); an agency and every other type get none. Like
 * `resolveDomainsTarget` this is a navigation convenience, not an authorization boundary: the page
 * re-gates on `VIEW_PLATFORM_ADMIN` and every write re-checks `MANAGE_COMPANY_DETAILS`.
 */
export function resolveCompanyDetailsTarget(
  selection: Pick<LookupSelection, 'type' | 'id'>
): LookupOpenTarget | null {
  if (selection.type === 'company') {
    return { href: `/admin/companies/${selection.id}`, label: 'Company details' };
  }
  return null;
}

/**
 * BAL-691 — the Lookup→Ownership drill-in link. Companies and agencies resolve to the staff
 * ownership page (`/admin/ownership/{type}/{id}`); every other type gets none. Like
 * `resolveDomainsTarget` this is a navigation convenience, not an authorization boundary: the page
 * re-gates on `VIEW_PLATFORM_ADMIN` and the action re-checks `TRANSFER_PARTY_OWNERSHIP`.
 */
export function resolveOwnershipTarget(
  selection: Pick<LookupSelection, 'type' | 'id'>
): LookupOpenTarget | null {
  if (selection.type === 'company' || selection.type === 'agency') {
    return { href: `/admin/ownership/${selection.type}/${selection.id}`, label: 'Ownership' };
  }
  return null;
}

/**
 * BAL-692 — the Lookup→Dormant profile drill-in link. An expert whose `expertIdentityState` is
 * non-null (dormant, or carried but not finished) resolves to the staff page
 * (`/admin/expert-identity/{id}`); everything else gets none. A navigation convenience, not an
 * authorization boundary: the page re-gates on `VIEW_PLATFORM_ADMIN` and each action re-checks
 * `MANAGE_EXPERT_IDENTITY`.
 */
export function resolveExpertIdentityTarget(
  selection: Pick<LookupSelection, 'type' | 'id' | 'expertIdentityState'>
): LookupOpenTarget | null {
  if (selection.type === 'expert' && selection.expertIdentityState !== null) {
    return { href: `/admin/expert-identity/${selection.id}`, label: 'Dormant profile' };
  }
  return null;
}

/**
 * How the QUERY looked, not which column matched — a shape heuristic over the raw input, used
 * ONLY for the `admin_lookup_searched` analytics property. The repository does not report which
 * column matched, so this must never be read as match provenance: a uuid could legitimately
 * also appear inside a title, and this classifier would still say `'id'`.
 *
 * BAL-551 fix round F9 — `isLookupUuid` (`@balo/shared/lookup`) is now the ONE uuid predicate,
 * shared with `platform-lookup.ts`'s SQL-side `eq()` gate. REV-4 verified this file's prior
 * local copy (`looksLikeUuid`) agreed with the repository's on every reachable input before the
 * hoist, so consuming the shared one here is a consolidation, not a behaviour change — a false
 * positive/negative would still cost nothing worse than a mis-bucketed metric on this path.
 */
export function classifyLookupQuery(query: string): AdminLookupMatchedBy {
  const trimmed = query.trim();
  if (isLookupUuid(trimmed) || trimmed.toLowerCase().startsWith('pi_')) return 'id';
  if (trimmed.includes('@')) return 'email';
  return 'name';
}
