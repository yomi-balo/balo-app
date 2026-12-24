import { NoObjectGeneratedError, TypeValidationError } from 'ai';
import {
  projectRequestsRepository,
  referenceDataRepository,
  requestStartersRepository,
  type RequestStarterRow,
} from '@balo/db';
import { PROJECT_SERVER_EVENTS, trackServer } from '@balo/analytics/server';
import { htmlToPlainText } from '@balo/shared/notifications';
import { createLogger } from '@balo/shared/logging';
import { AiModelNotAllowedError, LlmOutputTruncatedError, type AiClient } from '../ai/index.js';
import { REQUEST_STARTER_CANARY, scanAiOutput } from '../ai/injection-signals.js';
import {
  REQUEST_STARTER_MATCH_MAX_OUTPUT_TOKENS,
  resolveRequestStarterMatchModel,
} from './config.js';
import {
  InvalidStarterMatchOutputError,
  RequestStarterMatchError,
  StaleStarterCandidatesError,
} from './errors.js';
import { interpretStarterMatch } from './interpret.js';
import { requestStarterMatchNoopResult } from './noop-fallback.js';
import {
  requestStarterMatchOutputSchema,
  requestStarterMatchPrompt,
  starterRef,
  type RequestStarterMatchOutput,
  type StarterPromptCandidate,
} from './prompts.js';

const log = createLogger('request-starter-match');

/** The system actor the matched event is attributed to (precedent: `auto-accept-sweep.ts`). */
export const REQUEST_STARTER_MATCH_DISTINCT_ID = 'system:request-starter-match';

/** The most starters one prompt lists: a vertical's list grows with every approved suggestion. */
export const MAX_PROMPT_CANDIDATES = 80;

/** Open AI suggestions at or above this many mean staff are behind: no further one is recorded. */
export const MAX_OPEN_SUGGESTIONS = 40;

export interface RunRequestStarterMatchDeps {
  readonly ai: AiClient;
  /** Epoch milliseconds; injectable so the latency property is testable. */
  readonly now?: () => number;
}

export type RunRequestStarterMatchResult =
  | { outcome: 'skipped' }
  | { outcome: 'matched' | 'suggested'; starterId: string }
  | { outcome: 'withheld' };

interface ModelAnswer {
  readonly value: RequestStarterMatchOutput;
  readonly modelId: string;
  readonly promptVersion: string;
}

/**
 * The starters one prompt lists, at most {@link MAX_PROMPT_CANDIDATES}: every live and suggested
 * one first (they are what a request can match or duplicate), then hidden and merged ones
 * newest-first to fill the rest. The caller still passes the FULL list to `recordMatch`.
 */
function selectPromptStarters(candidates: readonly RequestStarterRow[]): RequestStarterRow[] {
  const isOpen = (row: RequestStarterRow): boolean =>
    row.status === 'live' || row.status === 'suggested';
  const open = candidates.filter(isOpen);
  const retired = candidates
    .filter((row) => !isOpen(row))
    .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
  return [...open, ...retired].slice(0, MAX_PROMPT_CANDIDATES);
}

/**
 * How one starter is shown. An AI-suggested starter nobody approved is shown by label alone, and
 * so is any whose wording trips the output scan: the text of either is model output, and the
 * prompt must not carry it back to the model as if it were trusted.
 */
function toPromptCandidate(row: RequestStarterRow): StarterPromptCandidate {
  const unapproved = row.status === 'suggested' && row.origin === 'ai';
  const flagged =
    scanAiOutput({ canary: REQUEST_STARTER_CANARY, texts: [row.label, row.text] }).filter(
      (signal) => signal === 'canary' || signal === 'output_phrase_alert'
    ).length > 0;
  return { label: row.label, text: row.text, labelOnly: unapproved || flagged };
}

/**
 * Resolve the model and call it, mapping each error class. A disallowed model
 * (misconfiguration) and a truncated answer (deterministic) are classified, so the job layer
 * stops retrying; an invalid structured output stays the RAW SDK error for another attempt.
 */
async function askModel(
  projectRequestId: string,
  ai: AiClient,
  prompt: ReturnType<typeof requestStarterMatchPrompt>
): Promise<ModelAnswer> {
  let modelId: string;
  try {
    modelId = resolveRequestStarterMatchModel();
  } catch (error) {
    if (error instanceof AiModelNotAllowedError) {
      log.error(
        { projectRequestId, error: error.message },
        'Request starter match — model not allowed'
      );
      throw new RequestStarterMatchError('model_unavailable', error.message, error);
    }
    throw error;
  }

  try {
    const result = await ai.generateObject({
      modelId,
      schema: requestStarterMatchOutputSchema,
      system: prompt.system,
      prompt: prompt.user,
      maxOutputTokens: REQUEST_STARTER_MATCH_MAX_OUTPUT_TOKENS,
      promptId: prompt.promptId,
      promptVersion: prompt.promptVersion,
      noopFallback: requestStarterMatchNoopResult,
    });
    return {
      value: result.value,
      modelId: result.audit.modelId,
      promptVersion: result.audit.promptVersion,
    };
  } catch (error) {
    if (error instanceof LlmOutputTruncatedError) {
      throw new RequestStarterMatchError('truncated', error.message, error);
    }
    if (error instanceof NoObjectGeneratedError || error instanceof TypeValidationError) {
      // `error.name`, never `error.message`: a validation message embeds the failing value,
      // which is raw model output.
      log.warn(
        { projectRequestId, errorName: error.name },
        'Request starter match — model returned an invalid structured output'
      );
    }
    throw error;
  }
}

function track(
  outcome: 'matched' | 'suggested' | 'withheld',
  startedAt: number,
  endedAt: number
): void {
  trackServer(PROJECT_SERVER_EVENTS.REQUEST_STARTER_MATCHED, {
    outcome,
    latency_ms: endedAt - startedAt,
    distinct_id: REQUEST_STARTER_MATCH_DISTINCT_ID,
  });
}

/**
 * Ask the model whether one submitted request matches an existing starter or deserves one new
 * suggestion, and record the answer. In order:
 *  1. Load the request (soft-deleted since submit → skipped).
 *  2. A request already matched is skipped before any paid call, so a retry never double-counts.
 *  3. Read every starter of the vertical, in every status: a hidden or merged one stays in the
 *     list so its old wording is never re-suggested. The prompt lists at most
 *     {@link MAX_PROMPT_CANDIDATES} of them; the stale check still covers all of them.
 *  4. Call the model. The `noop` model (no key, dev/CI only) persists nothing.
 *  5. Scan a proposed label and text for the prompt canary and instruction wording; a hit is
 *     withheld, with signal names only in the log. The scan comes first so a leaked canary is
 *     withheld rather than retried as an invalid answer.
 *  6. A new suggestion while {@link MAX_OPEN_SUGGESTIONS} are already awaiting review is
 *     withheld, so an unreviewed backlog cannot grow without bound.
 *  7. Record. A starter written since step 3 makes the repository answer `stale`, which throws
 *     the retryable {@link StaleStarterCandidatesError}.
 *
 * A withheld suggestion records nothing: the request was already risk-flagged at submit.
 * Request text and model output are never logged.
 */
export async function runRequestStarterMatch(
  projectRequestId: string,
  deps: RunRequestStarterMatchDeps
): Promise<RunRequestStarterMatchResult> {
  const now = deps.now ?? Date.now;
  const startedAt = now();

  const request = await projectRequestsRepository.findByIdWithRelations(projectRequestId);
  if (request === undefined) {
    log.info({ projectRequestId }, 'Request starter match skipped — request not found');
    return { outcome: 'skipped' };
  }

  const existing = await requestStartersRepository.findMatchForRequest(projectRequestId);
  if (existing !== undefined) {
    log.info({ projectRequestId }, 'Request starter match skipped — already matched');
    return { outcome: 'skipped' };
  }

  const vertical = await referenceDataRepository.getSalesforceVertical();
  const candidates = await requestStartersRepository.listForVertical(vertical.id);
  const promptStarters = selectPromptStarters(candidates);
  const refs = new Map(promptStarters.map((starter, index) => [starterRef(index), starter.id]));

  const answer = await askModel(
    projectRequestId,
    deps.ai,
    requestStarterMatchPrompt({
      candidates: promptStarters.map(toPromptCandidate),
      requestTitle: request.title,
      descriptionText: htmlToPlainText(request.description),
    })
  );
  if (answer.modelId === 'noop') {
    log.info({ projectRequestId }, 'Request starter match skipped — no model key configured');
    return { outcome: 'skipped' };
  }

  // The scan runs on the raw proposal, before interpretation: a leaked canary contains digits, so
  // the interpreter would otherwise call it `invalid` and spend a retry on a hostile answer.
  const proposed = [answer.value.newLabel, answer.value.newText].filter(
    (text): text is string => text !== null
  );
  const signals = scanAiOutput({ canary: REQUEST_STARTER_CANARY, texts: proposed }).filter(
    (signal) => signal === 'canary' || signal === 'output_phrase_alert'
  );
  if (answer.value.decision === 'new' && signals.length > 0) {
    log.warn({ projectRequestId, signals }, 'Request starter suggestion withheld');
    track('withheld', startedAt, now());
    return { outcome: 'withheld' };
  }

  const interpreted = interpretStarterMatch(answer.value, refs, request.company?.name ?? null);
  if (interpreted.kind === 'invalid') {
    log.warn({ projectRequestId }, 'Request starter match — output failed interpretation');
    throw new InvalidStarterMatchOutputError(projectRequestId);
  }
  if (interpreted.kind === 'withheld') {
    log.warn(
      { projectRequestId, reason: 'suspected_injection' },
      'Request starter suggestion withheld'
    );
    track('withheld', startedAt, now());
    return { outcome: 'withheld' };
  }

  if (interpreted.kind === 'new') {
    const openSuggestions = candidates.filter((starter) => starter.status === 'suggested').length;
    if (openSuggestions >= MAX_OPEN_SUGGESTIONS) {
      log.warn(
        { projectRequestId, openSuggestions, cap: MAX_OPEN_SUGGESTIONS },
        'Request starter suggestion withheld — too many suggestions awaiting review'
      );
      track('withheld', startedAt, now());
      return { outcome: 'withheld' };
    }
  }

  const recorded = await requestStartersRepository.recordMatch({
    projectRequestId,
    verticalId: vertical.id,
    candidateIds: candidates.map((candidate) => candidate.id),
    decision: interpreted,
    modelId: answer.modelId,
    promptVersion: answer.promptVersion,
  });

  if (recorded.outcome === 'stale') throw new StaleStarterCandidatesError(projectRequestId);
  if (recorded.outcome === 'invalid_starter') {
    log.warn(
      { projectRequestId },
      'Request starter match — matched starter is not in the vertical'
    );
    throw new InvalidStarterMatchOutputError(projectRequestId);
  }
  if (recorded.outcome === 'already_matched') {
    log.info({ projectRequestId }, 'Request starter match skipped — matched by a concurrent run');
    return { outcome: 'skipped' };
  }

  track(recorded.outcome, startedAt, now());
  log.info(
    {
      projectRequestId,
      outcome: recorded.outcome,
      starterId: recorded.starterId,
      modelId: answer.modelId,
    },
    'Request starter match recorded'
  );
  return { outcome: recorded.outcome, starterId: recorded.starterId };
}
