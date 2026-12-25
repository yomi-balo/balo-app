'use server';
import 'server-only';

import { z } from 'zod';
import { withAuth } from '@/lib/auth/with-auth';
import { projectBriefParsesRepository, toProjectBriefParseState } from '@balo/db';
import {
  MAX_BRIEF_DESCRIPTION_HTML_LENGTH,
  MAX_PROJECT_DESCRIPTION_TEXT_LENGTH,
  PARSE_DEADLINE_MS,
  narrowProjectBriefFollowUp,
  narrowStoredBriefParseFacts,
  narrowToProjectBriefFailureReason,
  type ProjectBriefFailureReason,
  type ProjectBriefFollowUp,
  type ProjectBriefParseFacts,
} from '@balo/shared/project-requests';
import { loadProjectRequestTaxonomies } from '@/lib/project-request/load-project-taxonomy';
import { fitBriefDescription } from '@/lib/project-request/fit-brief-description';
import { log } from '@/lib/logging';

const getProjectBriefParseInputSchema = z.object({ parseId: z.string().uuid() });

export interface ProjectBriefDraftPatch {
  title: string;
  /** Converted + sanitised server-side (see D4), and within the form's visible-text cap. */
  descriptionHtml: string;
  /** Re-intersected against the LIVE taxonomy (D5's second gate). */
  tagIds: string[];
  productIds: string[];
  /** Display-only, component state ONLY — never persisted into `ProjectDraft`. */
  unmatchedTagLabels: string[];
  unmatchedProductLabels: string[];
  /** BAL-592 — the prompt version that produced this parse; `null` on a row that never recorded one. */
  promptVersion: string | null;
  /** BAL-725 — the facts, deadline reading and quick questions; a pre-v8 row reads as the defaults. */
  briefFacts: ProjectBriefParseFacts;
}

export type ProjectBriefParsePollResult =
  | { status: 'pending' }
  | { status: 'failed'; failureReason: ProjectBriefFailureReason }
  /** One follow-up question before drafting; `followUp: null` ⇒ ask the fallback question. */
  | { status: 'needs_detail'; parseId: string; followUp: ProjectBriefFollowUp | null }
  | { status: 'succeeded'; draft: ProjectBriefDraftPatch };

/** A row with no outcome yet: pending until the deadline, then timed out. */
function unfinishedPollResult(createdAt: Date): ProjectBriefParsePollResult {
  if (Date.now() - createdAt.getTime() > PARSE_DEADLINE_MS) {
    // ⚠ DERIVED — never written (D3).
    return { status: 'failed', failureReason: 'timed_out' };
  }
  return { status: 'pending' };
}

/** A stored failure. `needs_detail` is its own arm, because it carries the question to ask. */
function storedFailurePollResult(
  storedReason: string,
  row: { id: string; followUp: unknown }
): ProjectBriefParsePollResult {
  const failureReason = narrowToProjectBriefFailureReason(storedReason) ?? 'unknown';
  if (failureReason === 'needs_detail') {
    return {
      status: 'needs_detail',
      parseId: row.id,
      followUp: narrowProjectBriefFollowUp(row.followUp),
    };
  }
  return { status: 'failed', failureReason };
}

/**
 * BAL-254 — poll a `project_brief_parses` row. ⚠⚠ §12 Gate 4: `findForOwner` puts BOTH
 * `companyId` and `requestedByUserId` in the WHERE, so a cross-tenant `parseId` is a not-found —
 * this action MUST NEVER distinguish "not yours" from "does not exist".
 */
export const getProjectBriefParseAction = withAuth(
  async (session, rawInput: unknown): Promise<ProjectBriefParsePollResult> => {
    const parsed = getProjectBriefParseInputSchema.safeParse(rawInput);
    if (!parsed.success) {
      return { status: 'failed', failureReason: 'not_found' };
    }

    const row = await projectBriefParsesRepository.findForOwner({
      parseId: parsed.data.parseId,
      companyId: session.user.companyId,
      requestedByUserId: session.user.id,
    });
    if (row === undefined) {
      return { status: 'failed', failureReason: 'not_found' };
    }

    const state = toProjectBriefParseState(row);

    if (state.state === 'pending') {
      return unfinishedPollResult(row.createdAt);
    }

    if (state.state === 'failed') {
      return storedFailurePollResult(state.failureReason, row);
    }

    // ── succeeded ──────────────────────────────────────────────────────────────────────────
    try {
      // ⚠⚠ D4 — convert THEN sanitise is the contract (inside `fitBriefDescription`); a test pins
      // it. The fit then holds the draft to the form's 4,000-character visible-text cap: the
      // prompt asks for well under it, but a model overshoot would otherwise prefill the review
      // step with a brief the client cannot submit until they cut it themselves.
      const description = fitBriefDescription(state.result.descriptionMarkdown);
      const descriptionHtml = description.html;
      // The TRIM left nothing (a heading longer than the cap). An empty description would
      // "succeed" into the form's "Add a few words" error; the failure banner, with Try again and
      // Write it myself, is the honest outcome. Keyed on `trimmed`: a description that was
      // simply empty to begin with is not a length failure, and still delivers the title and
      // tags for the client to write the description themselves.
      if (description.trimmed && descriptionHtml === '') {
        log.error('Project brief parse — no part of the description fits the field limit', {
          userId: session.user.id,
          parseId: row.id,
          originalTextLength: description.originalTextLength,
          limit: MAX_PROJECT_DESCRIPTION_TEXT_LENGTH,
        });
        return { status: 'failed', failureReason: 'invalid_output' };
      }
      if (description.trimmed) {
        log.warn('Project brief parse — description trimmed to the field limit', {
          userId: session.user.id,
          parseId: row.id,
          originalTextLength: description.originalTextLength,
          limit: MAX_PROJECT_DESCRIPTION_TEXT_LENGTH,
          promptVersion: row.promptVersion,
        });
      }

      // ⚠⚠ BAL-254 W7 — THE HTML BOUND, MEASURED RATHER THAN ASSUMED. `MAX_BRIEF_MARKDOWN_LENGTH`
      // (8000) was commented as "→ ≤20000 HTML", which is not a property the conversion has:
      // escaping alone expands up to 5× (`&` → `&amp;`) before a single tag is added. The
      // consequence of being wrong is silent and terminal — the brief generates cleanly, prefills
      // the review step, and then `submitProjectRequestAction` rejects it on the `description`
      // max with no way for the user to tell what is too long. Refusing HERE means the failure
      // banner and Try again / Write it myself, which is a recoverable screen. Pathological in
      // practice; the row is untouched and still holds the real result.
      if (descriptionHtml.length > MAX_BRIEF_DESCRIPTION_HTML_LENGTH) {
        log.error('Project brief parse — converted HTML exceeds the submit cap', {
          userId: session.user.id,
          parseId: row.id,
          htmlLength: descriptionHtml.length,
          limit: MAX_BRIEF_DESCRIPTION_HTML_LENGTH,
        });
        return { status: 'failed', failureReason: 'invalid_output' };
      }

      const taxonomies = await loadProjectRequestTaxonomies();
      // ⚠⚠ FIX ROUND F17 — A TAXONOMY BLIP MUST NOT SILENTLY STRIP THE BRIEF. That loader never
      // throws: on any DB failure it returns EMPTY for both, and the intersection below would
      // then drop EVERY tag and product the model selected — handing the client a plausible
      // brief with no tags, no products, and nothing anywhere saying so. "Loaded and genuinely
      // empty" is a real state (a fresh vertical) and stays fine; "failed to load" is not, and
      // is what this branch refuses. The client gets the generic banner and can retry; the parse
      // row is untouched and still holds the real result.
      if (taxonomies.loadFailed) {
        log.error('Project brief parse — taxonomy load failed, refusing to deliver the draft', {
          userId: session.user.id,
          parseId: row.id,
        });
        return { status: 'failed', failureReason: 'unknown' };
      }

      const liveTagIds = new Set(
        taxonomies.tags.groups.flatMap((group) => group.items.map((item) => item.id))
      );
      const liveProductIds = new Set(
        taxonomies.products.groups.flatMap((group) => group.items.map((item) => item.id))
      );

      const tagIds = state.result.tagIds.filter((id) => liveTagIds.has(id));
      const productIds = state.result.productIds.filter((id) => liveProductIds.has(id));

      log.info('Project brief parse delivered', {
        userId: session.user.id,
        parseId: row.id,
        tagCount: tagIds.length,
        productCount: productIds.length,
        droppedTagCount: state.result.tagIds.length - tagIds.length,
        droppedProductCount: state.result.productIds.length - productIds.length,
      });

      return {
        status: 'succeeded',
        draft: {
          title: state.result.title,
          descriptionHtml,
          tagIds,
          productIds,
          unmatchedTagLabels: [...state.result.unmatchedTagLabels],
          unmatchedProductLabels: [...state.result.unmatchedProductLabels],
          promptVersion: row.promptVersion,
          briefFacts: narrowStoredBriefParseFacts(state.result.briefFacts),
        },
      };
    } catch (error) {
      log.error('Project brief parse — failed to prepare the succeeded draft', {
        userId: session.user.id,
        parseId: row.id,
        error: error instanceof Error ? error.message : String(error),
        stack: error instanceof Error ? error.stack : undefined,
      });
      return { status: 'failed', failureReason: 'unknown' };
    }
  }
);
