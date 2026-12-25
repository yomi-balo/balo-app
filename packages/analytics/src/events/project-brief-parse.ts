import {
  isTextProjectDocumentContentType,
  narrowToProjectBriefFailureReason,
  type AiInjectionSignal,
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
  sourceText: string | null;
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
 * What the injection scan found, as the completion events carry it. Signals are not stored on a
 * row, so a caller that ran the scan passes them in.
 */
export interface AiInjectionAnalytics {
  suspected_injection: boolean;
  injection_signals: AiInjectionSignal[];
}

/** The default for a write that never ran a scan (the web enqueue-failed path). */
export const NO_INJECTION_ANALYTICS: Readonly<AiInjectionAnalytics> = Object.freeze({
  suspected_injection: false,
  injection_signals: [],
});

/** True for a stored source document whose `contentType` is a text type; anything malformed is not. */
function isTextSourceDocument(document: unknown): boolean {
  if (typeof document !== 'object' || document === null) return false;
  return isTextProjectDocumentContentType((document as { contentType?: unknown }).contentType);
}

type CompletionProperties =
  ProjectServerEventMap[typeof PROJECT_SERVER_EVENTS.BRIEF_PARSE_COMPLETED];

/** What the draft was made from: a case, or the requester's documents, typed text or both. */
function completionSource(
  row: ProjectBriefParseCompletionRow,
  textLength: number
): CompletionProperties['source'] {
  if (row.sourceEngagementId !== null) return 'case';
  if (textLength === 0) return 'documents';
  return row.sourceDocuments.length === 0 ? 'text' : 'text_and_documents';
}

/**
 * The ONE place `project_brief_parse_completed`'s properties are built, so the api success, the
 * api failure handler and the web enqueue-failed write never fork the mapping. Counts, ids and
 * model metadata only: never a title, description, typed text, file name or label.
 */
export function buildProjectBriefParseCompletedProperties(
  row: ProjectBriefParseCompletionRow,
  injection: AiInjectionAnalytics = NO_INJECTION_ANALYTICS
): CompletionProperties {
  const textLength = row.sourceText?.length ?? 0;
  return {
    status: row.result === null ? 'failed' : 'succeeded',
    failure_reason: narrowToProjectBriefFailureReason(row.failureReason),
    source: completionSource(row, textLength),
    text_length: textLength,
    document_count: row.sourceDocuments.length,
    text_document_count: row.sourceDocuments.filter(isTextSourceDocument).length,
    tag_count: row.result?.tagIds.length ?? 0,
    product_count: row.result?.productIds.length ?? 0,
    model_id: row.modelId,
    prompt_version: row.promptVersion,
    input_tokens: row.inputTokens,
    output_tokens: row.outputTokens,
    latency_ms: (row.completedAt ?? row.createdAt).getTime() - row.createdAt.getTime(),
    suspected_injection: injection.suspected_injection,
    injection_signals: [...injection.injection_signals],
    company_id: row.companyId,
    distinct_id: row.requestedByUserId,
  };
}
