/**
 * ⚠ THE SINGLE DEFINITION OF "the delivering expert still holds their engagement rights"
 * (BAL-687 / ADR-1046 §2, amended 2026-12-10). There must never be a second definition.
 *
 * WHAT IT DECIDES. When an engagement pins a delivering agency
 * (`engagements.delivering_agency_id`), its delivering expert keeps act rights, expert-side
 * visibility, list presence and notices ONLY while they hold a LIVE `agency_members` row in
 * that agency. With no pin, the identity rule applies unchanged: the delivering expert holds.
 * Whatever the live role is (`expert`, `admin`, `owner`), it holds — the role never narrows
 * the delivering expert's own rights; only the ABSENCE of a live row does.
 *
 * ONE SQL TWIN. Lists cannot call this function (they filter in the database), so they use
 * `deliveringExpertStandsInPinnedAgency` in
 * `packages/db/src/repositories/_shared/delivering-expert-standing.ts`, which is the SQL
 * rendering of `standing !== 'membership_ended'`. Its integration test pins the twin against
 * this rule over every pin/membership combination. Every other consumer (the web and api
 * resolvers, the visibility gates, the lens, the notification engine) FETCHES the facts and
 * calls this function; none re-derives the rule. Never a second definition.
 *
 * PURE and dependency-free — NO `@balo/db`, NO logging, NO `server-only`, NO I/O — so it is
 * importable from `apps/api`, `apps/web` and a client bundle. The logging that makes a
 * refusal observable lives in the wrappers, which share `DELIVERING_EXPERT_REFUSED_LOG`.
 */

/**
 * - `not_delivering_expert` — the actor is not the delivering expert; this rule says nothing
 *   about them (other arms, such as the agency-admin arm, decide).
 * - `holds` — the actor is the delivering expert and still stands: independent (no pin) or
 *   a live member of the pinned agency.
 * - `membership_ended` — the actor is the delivering expert of an engagement pinned to an
 *   agency they are no longer a live member of. Every grant keyed on delivery identity is
 *   refused, and notices reroute to the agency's owner/admins.
 */
export type DeliveringExpertStanding = 'not_delivering_expert' | 'holds' | 'membership_ended';

export interface DeliveringExpertFacts {
  /** `expert_profiles.userId` of the profile that delivers the engagement. */
  readonly deliveringUserId: string;
  /** The user whose standing is asked. */
  readonly actorUserId: string;
  /**
   * The delivering agency the engagement pins, or `null` for no pin (an independent expert).
   * `null` short-circuits: no agency lookup is needed to produce `actorAgencyRole`.
   */
  readonly agencyId: string | null;
  /** The actor's LIVE membership role in `agencyId`, or `null` when they hold none. */
  readonly actorAgencyRole: string | null;
}

/**
 * The warning every refusal-by-ended-membership logs, at `warn`, with exactly
 * `{ userId, engagementId, surface }` — no names, no emails. Shared so the web and api
 * wrappers, the visibility gates and the notification engine emit one literal.
 */
export const DELIVERING_EXPERT_REFUSED_LOG =
  'Delivering expert refused — no live membership of the delivering agency';

/**
 * PURE. The rule, checked in this order:
 *   1. not the delivering user              → `not_delivering_expert`
 *   2. no pin                               → `holds` (identity rule, no membership read)
 *   3. pinned, no live membership           → `membership_ended`
 *   4. pinned, any live membership role     → `holds`
 */
export function deliveringExpertStanding(facts: DeliveringExpertFacts): DeliveringExpertStanding {
  if (facts.deliveringUserId !== facts.actorUserId) return 'not_delivering_expert';
  if (facts.agencyId === null) return 'holds';
  if (facts.actorAgencyRole === null) return 'membership_ended';
  return 'holds';
}
