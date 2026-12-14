import {
  narrowToProjectBriefFailureReason,
  type ProjectBriefParseResult,
} from '@balo/shared/project-requests';
import type { PROJECT_SERVER_EVENTS, ProjectServerEventMap } from './project';

/**
 * The slice of a `project_brief_parses` row the completion event reads. Structural, so the db
 * `ProjectBriefParse` row satisfies it without this package importing `@balo/db`.
 */
export interface ProjectBriefParseCompletionRow {
  companyId: string;
  requestedByUserId: string;
  sourceEngagementId: string | null;
  sourceDocuments: readonly unknown[];
  result: Pick<ProjectBriefParseResult, 'tagIds' | 'productIds'> | null;
  failureReason: string | null;
  modelId: string | null;
  promptVersion: string | null;
  inputTokens: number | null;
  outputTokens: number | null;
  createdAt: Date;
  completedAt: Date | null;
}

/**
 * The ONE place `project_brief_parse_completed`'s properties are built, so the api success, the
 * api failure handler and the web enqueue-failed write never fork the mapping. Counts, ids and
 * model metadata only: never a title, description, file name or label.
 */
export function buildProjectBriefParseCompletedProperties(
  row: ProjectBriefParseCompletionRow
): ProjectServerEventMap[typeof PROJECT_SERVER_EVENTS.BRIEF_PARSE_COMPLETED] {
  return {
    status: row.result === null ? 'failed' : 'succeeded',
    failure_reason: narrowToProjectBriefFailureReason(row.failureReason),
    source: row.sourceEngagementId === null ? 'documents' : 'case',
    document_count: row.sourceDocuments.length,
    tag_count: row.result?.tagIds.length ?? 0,
    product_count: row.result?.productIds.length ?? 0,
    model_id: row.modelId,
    prompt_version: row.promptVersion,
    input_tokens: row.inputTokens,
    output_tokens: row.outputTokens,
    latency_ms: (row.completedAt ?? row.createdAt).getTime() - row.createdAt.getTime(),
    company_id: row.companyId,
    distinct_id: row.requestedByUserId,
  };
}
