import { sql, type SQL, type SQLWrapper } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { engagements, type MeetingContextType } from '../../schema';

/**
 * "The delivering expert still stands in the agency the engagement pins", as a correlated SQL
 * predicate, for the list reads that filter in the query rather than test a fetched row.
 *
 * ⚠ THE CANONICAL DEFINITION IS `deliveringExpertStanding` in `@balo/shared/authz` (BAL-687 /
 * ADR-1046 §2, amended 2026-12-10). This is its ONE SQL twin, and six list reads share it:
 * the cases index, the projects inbox portfolio, the "Your move" action items, the expert
 * calendar and the expert settings work-in-flight counts on the expert side, plus the open
 * cases a client is offered when booking an expert (a case its expert can no longer deliver is
 * not offered). Never a second definition.
 * `delivering-expert-standing.integration.test.ts` pins the two together over every
 * pin x membership combination, so a change to either side fails there.
 *
 * ⚠ THE FRAGMENTS CORRELATE ON THE DELIVERING EXPERT'S OWN USER, not on a viewer id passed in.
 * Each read is already scoped to the viewer's own expert profile, so the two are the same user;
 * correlating on the row is what makes this the exact twin of the core's `holds` and keeps a
 * viewer id out of six signatures.
 *
 * ⚠ RAW `sql` `EXISTS`, NOT `exists(db.select()...)`, for the reason `expertOwnerIsLive` gives:
 * a nested builder compiles as an independent query and emits bare table names that are not in
 * a relational query's FROM (42P01). The inner tables are aliased `dep_*` so they cannot shadow
 * the outer query's own `expert_profiles` / `agency_members` joins. The membership probe rides
 * the partial unique `agency_user_idx (agency_id, user_id) WHERE deleted_at IS NULL`.
 */

/**
 * The engagement-grain `meeting_contexts.context_type` labels: the ones whose `context_id` is an
 * `engagements.id`. The request-grain labels (`project_discovery`, `request_interaction`) and
 * `admin` are untouched by the standing rule. `classifyCalendarContextIds` in `meetings.ts` is
 * the exhaustive switch over the same split; the integration test fails if the two disagree.
 */
export const ENGAGEMENT_GRAIN_MEETING_CONTEXT_TYPES = [
  'case',
  'project_kickoff',
  'package_session',
  'retainer_checkin',
  'project_call',
] as const satisfies readonly MeetingContextType[];

const ENGAGEMENT_GRAIN_LABELS_SQL: SQL = sql.join(
  ENGAGEMENT_GRAIN_MEETING_CONTEXT_TYPES.map((label) => sql.raw(`'${label}'`)),
  sql`, `
);

/**
 * True when the engagement has no delivering-agency pin, or when the delivering expert (the
 * user of `e.expertProfileId`) holds a LIVE `agency_members` row in that pin. It is the SQL
 * rendering of `deliveringExpertStanding(...) !== 'membership_ended'` for the delivering
 * expert, whatever their live role.
 */
export function deliveringExpertStandsInPinnedAgency(e: {
  readonly expertProfileId: SQLWrapper;
  readonly deliveringAgencyId: SQLWrapper;
}): SQL {
  return sql`(${e.deliveringAgencyId} IS NULL OR EXISTS (
    SELECT 1 FROM agency_members dep_member
    JOIN expert_profiles dep_expert ON dep_expert.user_id = dep_member.user_id
    WHERE dep_expert.id = ${e.expertProfileId}
      AND dep_member.agency_id = ${e.deliveringAgencyId}
      AND dep_member.deleted_at IS NULL
  ))`;
}

/**
 * True when none of the meeting's live engagement-grain contexts names a live engagement whose
 * delivering expert has departed its pinned agency. A meeting with no engagement-grain context
 * (request-grain, admin) is always true: the standing rule says nothing about it.
 */
export function meetingHasNoDepartedEngagement(meetingId: SQLWrapper): SQL {
  // Column references go through the alias, so no raw column name is spelled here.
  const depEngagement = alias(engagements, 'dep_engagement');
  const departed = sql`NOT ${deliveringExpertStandsInPinnedAgency(depEngagement)}`;
  return sql`NOT EXISTS (
    SELECT 1 FROM meeting_contexts dep_context
    JOIN engagements dep_engagement ON ${depEngagement.id} = dep_context.context_id
    WHERE dep_context.meeting_id = ${meetingId}
      AND dep_context.deleted_at IS NULL
      AND dep_context.context_type IN (${ENGAGEMENT_GRAIN_LABELS_SQL})
      AND ${depEngagement.deletedAt} IS NULL
      AND ${departed}
  )`;
}
