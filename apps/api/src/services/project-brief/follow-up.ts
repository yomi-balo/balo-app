/**
 * BAL-724 — the worker's side of the one follow-up question: whether a model answer may ask it,
 * and the question + answer a second draft repeats to the model.
 */
import { projectBriefParsesRepository, type ProjectBriefParse } from '@balo/db';
import {
  narrowProjectBriefFollowUp,
  PROJECT_BRIEF_FALLBACK_FOLLOW_UP_QUESTION,
} from '@balo/shared/project-requests';
import { createLogger } from '@balo/shared/logging';
import type { BriefParseOutput } from './prompts.js';

const log = createLogger('project-brief-parse');

/** The follow-up round as the second draft's prompt renders it. */
export interface BriefFollowUpContext {
  /** `null` when the parent row is gone or is not this requester's. */
  readonly question: string | null;
  /** May be `''`. */
  readonly answer: string;
}

/** A draft that may not ask treats `needs_detail` as nothing to draft. */
export function resolveBriefOutcome(
  outcome: BriefParseOutput['outcome'],
  allowFollowUp: boolean
): BriefParseOutput['outcome'] {
  return outcome === 'needs_detail' && !allowFollowUp ? 'insufficient_content' : outcome;
}

/**
 * The question on the parent row. It is used only when the parent belongs to the same company and
 * requester as the child: this worker has no session, so the rows are its only authority.
 */
async function loadParentQuestion(row: ProjectBriefParse, parseId: string): Promise<string | null> {
  if (row.parentParseId === null) return null;
  const parent = await projectBriefParsesRepository.findById(row.parentParseId);
  if (parent === undefined) return null;
  if (parent.companyId !== row.companyId || parent.requestedByUserId !== row.requestedByUserId) {
    log.warn({ parseId }, 'Project brief parse — follow-up parent belongs to another owner');
    return null;
  }
  return (
    narrowProjectBriefFollowUp(parent.followUp)?.question ??
    PROJECT_BRIEF_FALLBACK_FOLLOW_UP_QUESTION
  );
}

/**
 * `null` for a first draft. Otherwise the parent's question and the client's answer; a draft that
 * was never to ask has no parent and an empty answer, so both are blank.
 */
export async function loadFollowUpContext(
  row: ProjectBriefParse,
  parseId: string
): Promise<BriefFollowUpContext | null> {
  if (row.followUpAnswer === null) return null;
  return { question: await loadParentQuestion(row, parseId), answer: row.followUpAnswer };
}
