import 'server-only';

import { projectBriefParsesRepository } from '@balo/db';
import {
  MAX_PARSES_PER_HOUR,
  type ProjectBriefParseSourceDocument,
} from '@balo/shared/project-requests';
import { buildProjectBriefParseCompletedProperties } from '@balo/analytics/events';
import { PROJECT_SERVER_EVENTS, trackServerAndFlush } from '@/lib/analytics/server';
import { postBaloApiJson } from '@/lib/api/balo-api-client';
import { log } from '@/lib/logging';
import { BRIEF_RATE_LIMITED_ERROR } from '../brief-start-errors';

const ONE_HOUR_MS = 60 * 60 * 1000;

export interface StartProjectBriefParseResult {
  success: boolean;
  parseId?: string;
  error?: string;
}

/**
 * Everything `CreateProjectBriefParseInput` needs beyond `companyId`/`requestedByUserId` —
 * i.e. exactly its discriminated `source` arm, restated rather than `Omit<>`'d off
 * `CreateProjectBriefParseInput`: `Omit` over an intersection-with-a-union collapses to the
 * two arms' COMMON keys (there are none), erasing the discriminant entirely. Both start
 * actions resolve this themselves (the requester arm after key validation, the byte cap and the
 * follow-up's parent check, the case arm after case authorization) and hand it to
 * {@link enqueueProjectBriefParse} unchanged.
 */
export type EnqueueProjectBriefParseSource =
  | {
      source: 'requester';
      sourceDocuments: readonly ProjectBriefParseSourceDocument[];
      sourceText: string | null;
      followUp: { parentParseId: string | null; answer: string } | null;
    }
  | { source: 'case'; sourceEngagementId: string };

export interface EnqueueProjectBriefParseInput {
  companyId: string;
  userId: string;
  source: EnqueueProjectBriefParseSource;
  /** Extra fields folded into both the success and failure log payloads — never an r2Key. */
  logContext: Record<string, unknown>;
}

const GENERIC_ERROR = 'Something went wrong generating your brief. Please try again.';

/** The api answers `{ enqueued: true }` on success — nothing else is read from the body. */
function parseEnqueueResponse(parsed: Record<string, unknown>): { enqueued: true } | null {
  return parsed['enqueued'] === true ? { enqueued: true } : null;
}

/**
 * BAL-254 / BAL-589 — the shared tail of every brief-parse start: the hourly rate limit, the
 * `project_brief_parses` row, the api enqueue hop, and the failure/success logs. Neither start
 * action's SOURCE-SPECIFIC gate lives here — the requester arm's key validation
 * (`isSessionOwnedProjectDocumentKey`), byte cap and follow-up parent check stay in
 * `start-project-brief-parse.ts`, and
 * the case arm's `authorizeClientCaseMutation` + company check stay in
 * `cases/[engagementId]/_actions/start-case-brief-parse.ts` — because each gate's authority is
 * specific to its own source and this module has no session or case to check either against.
 *
 * A case source shares the same {@link MAX_PARSES_PER_HOUR} budget as a requester source —
 * one counter, keyed by `requestedByUserId` alone, regardless of which arm created the row.
 */
export async function enqueueProjectBriefParse(
  input: EnqueueProjectBriefParseInput
): Promise<StartProjectBriefParseResult> {
  const { companyId, userId, source, logContext } = input;

  const since = new Date(Date.now() - ONE_HOUR_MS);
  const recentCount = await projectBriefParsesRepository.countCreatedSince({
    requestedByUserId: userId,
    since,
  });
  if (recentCount >= MAX_PARSES_PER_HOUR) {
    return {
      success: false,
      error: BRIEF_RATE_LIMITED_ERROR,
    };
  }

  const row = await projectBriefParsesRepository.create({
    companyId,
    requestedByUserId: userId,
    ...source,
  });

  const result = await postBaloApiJson(
    '/project-briefs/parse',
    { parseId: row.id },
    parseEnqueueResponse,
    'project brief parse'
  );

  if (!result.ok) {
    const failed = await projectBriefParsesRepository.markFailed({
      parseId: row.id,
      failureReason: 'enqueue_failed',
    });
    // A lost compare-and-set (the api finished the parse first) returns `undefined`: that write
    // did not terminate the row, so it counts nothing.
    if (failed !== undefined) {
      trackServerAndFlush(
        PROJECT_SERVER_EVENTS.BRIEF_PARSE_COMPLETED,
        buildProjectBriefParseCompletedProperties(failed)
      );
    }
    log.error('Project brief parse enqueue failed', {
      userId,
      companyId,
      parseId: row.id,
      status: result.status,
      code: result.code,
      ...logContext,
    });
    return { success: false, error: GENERIC_ERROR };
  }

  log.info('Project brief parse started', {
    userId,
    companyId,
    parseId: row.id,
    ...logContext,
  });

  return { success: true, parseId: row.id };
}
