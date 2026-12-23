'use server';
import 'server-only';

import { z } from 'zod';
import { withAuth } from '@/lib/auth/with-auth';
import { projectBriefParsesRepository } from '@balo/db';
import {
  isSessionOwnedProjectDocumentKey,
  MAX_FOLLOW_UP_ANSWER_LENGTH,
  MAX_PARSE_INPUT_BYTES,
  MAX_PROJECT_DESCRIPTION_TEXT_LENGTH,
} from '@balo/shared/project-requests';
import { log } from '@/lib/logging';
import { BRIEF_FOLLOW_UP_REJECTED_ERROR } from '../brief-start-errors';
import { documentRefSchema, MAX_DOCUMENTS } from './schemas';
import {
  enqueueProjectBriefParse,
  type StartProjectBriefParseResult,
} from './enqueue-project-brief-parse';

// ⚠ Re-export WITH a `from` clause. A bare `export type { X };` in a `'use server'` file is
// compiled by Next into `registerServerReference(X, …)` against a binding that type erasure
// removed — a ReferenceError at module load that takes down EVERY action on the page.
export type { StartProjectBriefParseResult } from './enqueue-project-brief-parse';

const startProjectBriefParseInputSchema = z.object({
  documents: z.array(documentRefSchema).max(MAX_DOCUMENTS).default([]),
  text: z.string().max(MAX_PROJECT_DESCRIPTION_TEXT_LENGTH).optional(),
  followUp: z
    .object({
      parentParseId: z.string().uuid(),
      answer: z.string().max(MAX_FOLLOW_UP_ANSWER_LENGTH),
    })
    .optional(),
  /** `false` for a draft that must never come back with a question. */
  askFollowUp: z.boolean().default(true),
});

const NO_SOURCE_ERROR = 'Tell us what you need, or add a file, to draft a brief.';
const INVALID_INPUT_ERROR = "That didn't go through — check what you added and try again.";

/**
 * The row's follow-up columns. An answer links to its parent; `askFollowUp: false` without one
 * stores `''` and no parent, which the worker reads as a draft that may not ask.
 */
function toFollowUpColumns(
  followUp: { parentParseId: string; answer: string } | undefined,
  askFollowUp: boolean
): { parentParseId: string | null; answer: string } | null {
  if (followUp !== undefined) {
    return { parentParseId: followUp.parentParseId, answer: followUp.answer.trim() };
  }
  return askFollowUp ? null : { parentParseId: null, answer: '' };
}

/**
 * A second draft may only answer the requester's OWN question: the parent must be their
 * `needs_detail` row, and itself a first draft, so one question is never chained into another.
 */
async function isAnswerableParent(input: {
  parseId: string;
  companyId: string;
  requestedByUserId: string;
}): Promise<boolean> {
  const parent = await projectBriefParsesRepository.findForOwner(input);
  return parent?.failureReason === 'needs_detail' && parent.followUpAnswer === null;
}

/**
 * BAL-254 — validate the typed text and uploaded documents, write the `project_brief_parses` row, and ask
 * `apps/api` to enqueue the parse job. ⚠⚠ RULING A — every `r2Key` is re-derived against the
 * SESSION here, via {@link isSessionOwnedProjectDocumentKey} — the ONE definition, shared with
 * `confirmProjectDocumentUploadAction`. The job payload the api enqueues is `{ parseId }` alone;
 * no key ever crosses the wire (D1).
 *
 * The rate limit, the row write, the api hop and the logs are {@link enqueueProjectBriefParse}'s
 * (BAL-589) — shared with the case-sourced start action — this action keeps only what is
 * specific to a REQUESTER source: the zod shape, the key check, the byte cap and the follow-up's
 * parent check.
 *
 * ⚠ The typed text and the follow-up answer are never logged; only the text's length is.
 */
export const startProjectBriefParseAction = withAuth(
  async (session, rawInput: unknown): Promise<StartProjectBriefParseResult> => {
    const parsed = startProjectBriefParseInputSchema.safeParse(rawInput);
    if (!parsed.success) {
      return { success: false, error: INVALID_INPUT_ERROR };
    }
    const { documents, followUp, askFollowUp } = parsed.data;
    const sourceText = parsed.data.text?.trim() || null;
    if (documents.length === 0 && sourceText === null) {
      return { success: false, error: NO_SOURCE_ERROR };
    }

    // ⚠⚠ RULING A — treat the list as untrusted client input even though the uploader
    // produced it. Never log the key itself.
    const ownerScope = { companyId: session.user.companyId, userId: session.user.id };
    const hasForeignKey = documents.some(
      (doc) => !isSessionOwnedProjectDocumentKey(doc.r2Key, ownerScope)
    );
    if (hasForeignKey) {
      log.warn('Project brief parse rejected — document key outside session scope', {
        userId: session.user.id,
        companyId: session.user.companyId,
        documentCount: documents.length,
      });
      return { success: false, error: 'Invalid upload key.' };
    }

    const totalBytes = documents.reduce((sum, doc) => sum + doc.sizeBytes, 0);
    if (totalBytes > MAX_PARSE_INPUT_BYTES) {
      return {
        success: false,
        error: 'These files are a bit much to read in one go. Try fewer or smaller documents.',
      };
    }

    if (
      followUp !== undefined &&
      !(await isAnswerableParent({
        parseId: followUp.parentParseId,
        companyId: session.user.companyId,
        requestedByUserId: session.user.id,
      }))
    ) {
      log.warn('Project brief follow-up rejected', {
        userId: session.user.id,
        companyId: session.user.companyId,
      });
      return { success: false, error: BRIEF_FOLLOW_UP_REJECTED_ERROR };
    }

    return enqueueProjectBriefParse({
      companyId: session.user.companyId,
      userId: session.user.id,
      source: {
        source: 'requester',
        sourceDocuments: documents.map((doc) => ({
          r2Key: doc.r2Key,
          fileName: doc.fileName,
          contentType: doc.contentType,
          sizeBytes: doc.sizeBytes,
        })),
        sourceText,
        followUp: toFollowUpColumns(followUp, askFollowUp),
      },
      logContext: {
        documentCount: documents.length,
        textLength: sourceText?.length ?? 0,
        isFollowUp: followUp !== undefined,
      },
    });
  }
);
