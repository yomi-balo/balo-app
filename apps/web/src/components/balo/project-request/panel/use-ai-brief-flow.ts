'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { track, PROJECT_EVENTS, type ProjectStep } from '@/lib/analytics';
import type { ProjectBriefDraftPatch } from '@/lib/project-request/actions/get-project-brief-parse';
import type {
  ProjectBriefParseFacts,
  ProjectRequestEntryPoint,
} from '@balo/shared/project-requests';
import { isDescriptionEmpty } from '@/components/balo/rich-text/plain-text';
import {
  useProjectBriefGeneration,
  reportUnexpectedBriefError,
  type ProjectBriefQuestion,
} from './use-project-brief-generation';
import { BRIEF_FOLLOW_UP_REJECTED_ERROR } from '@/lib/project-request/brief-start-errors';
import {
  composeFollowUpAnswer,
  requesterSourceKey,
  textWithAnswer,
  type FollowUpAnswer,
} from './describe-follow-up';
import { descriptionTextToHtml, type PanelMode } from './project-seed';
import { projectFunnelDimensions } from './funnel-dimensions';
import type { ProjectDraft, SetProjectDraftField } from './use-project-draft';
import { mergeOnGenerate } from './brief-refine';
import type { AiProductSuggestion } from './ai-product-metrics';

/**
 * The four AI-owned fields, snapshotted immediately after a successful generate. Exported
 * (BAL-589) so `useCaseBriefFlow` — the case-history sibling of this flow — reuses the exact
 * same shape and comparison rather than redefining both.
 */
export interface AiFieldSnapshot {
  title: string;
  descriptionHtml: string;
  tagIds: string[];
  productIds: string[];
}

/** @see AiFieldSnapshot */
export function snapshotsDiffer(a: AiFieldSnapshot, b: AiFieldSnapshot): boolean {
  return (
    a.title !== b.title ||
    a.descriptionHtml !== b.descriptionHtml ||
    JSON.stringify(a.tagIds) !== JSON.stringify(b.tagIds) ||
    JSON.stringify(a.productIds) !== JSON.stringify(b.productIds)
  );
}

const NO_UNMATCHED: { tags: string[]; products: string[] } = { tags: [], products: [] };

/**
 * Everything an AI generation leaves behind that must survive a "set aside, then Undo" cycle
 * together: the snapshot `hasEditsSinceGenerate` compares against, the unmatched-label hints,
 * and which fields have already fired `PROJECT_AI_FIELDS_EDITED` (so re-editing a field after an
 * Undo doesn't double-fire it). A fresh start that ISN'T undone must clear all three together too
 * — see `clearAiState`.
 */
export interface AiGeneratedState {
  snapshot: AiFieldSnapshot;
  unmatchedLabels: { tags: string[]; products: string[] };
  editedFields: readonly string[];
  /** BAL-592 — the prompt version of the generation that produced `snapshot`. */
  promptVersion: string | null;
  /**
   * The {@link requesterSourceKey} of what `snapshot` was generated from — `null` when that is
   * unknown, which never matches.
   */
  sourceKey: string | null;
}

export interface UseAiBriefFlowOptions {
  expertProfileId: string | undefined;
  /** BAL-582 (D2) — threaded into `PROJECT_ENTRY_SELECTED`'s `entry_point` dimension. */
  entryPoint: ProjectRequestEntryPoint;
  draft: ProjectDraft;
  setField: SetProjectDraftField;
  setStep: (step: ProjectStep) => void;
  /**
   * ⚠⚠ THE ABANDONED-FLOW GUARD (fix round F5). False once the drawer is closed or the request
   * has been submitted (`step === 'done'`).
   *
   * Closing the drawer does NOT unmount `ProjectRequestPanel` — it only flips `open` — so the
   * polling interval keeps running, and a parse that lands afterwards would otherwise repopulate
   * the four AI fields over a just-cleared draft and yank the user back to `review` from the
   * confirmation screen. The panel owns the facts; this hook only has to be told.
   */
  isFlowActive: boolean;
  /** Only a `client` mount has a `describe` step, so only it can be asked a follow-up question. */
  mode: PanelMode;
  /** Present means the visitor is signed out: drafting from `describe` calls this instead. */
  onAuthRequired?: () => void;
}

export interface UseAiBriefFlowResult {
  briefGeneration: ReturnType<typeof useProjectBriefGeneration>;
  isGenerating: boolean;
  isUploadFailed: boolean;
  unmatchedLabels: { tags: string[]; products: string[] };
  hasEditsSinceGenerate: boolean;
  /** BAL-592 — the products this panel session's AI parse prefilled; `null` before any parse. */
  aiProductSuggestion: AiProductSuggestion | null;
  regenerateConfirmOpen: boolean;
  setRegenerateConfirmOpen: (open: boolean) => void;
  /**
   * Picks the AI path from `start`. Lands on `review` when this draft already holds a brief
   * generated from its CURRENT documents (the user went Back to "Change entry method" and chose
   * AI again), so they keep that brief instead of having to regenerate it; otherwise `upload`.
   */
  handleSelectAi: () => void;
  /**
   * True when the draft holds a brief generated from exactly its current documents and typed text
   * — the case in which going back to `review` loses nothing.
   */
  hasBriefForCurrentSource: boolean;
  /**
   * The question on the `describe` step, else `null`. It stays while its answer is being drafted
   * from, so a draft that fails comes back to it; a brief landing retires it.
   */
  pendingFollowUp: ProjectBriefQuestion | null;
  /** What was last submitted to {@link UseAiBriefFlowResult.pendingFollowUp}, else `null`. */
  submittedAnswer: FollowUpAnswer | null;
  /** The answer every later draft still sends; empty when there is none. */
  keptAnswer: string;
  /** Drops {@link UseAiBriefFlowResult.keptAnswer}; the question is still not asked again. */
  handleRemoveAnswer: () => void;
  /** True when the confirm would replace a form filled in by hand, not edits to a brief. */
  confirmReplacesHandWritten: boolean;
  /**
   * "Draft my brief" on the `describe` step: asks a signed-out visitor to sign in, otherwise
   * drafts from the typed text and documents (confirming first if that would replace anything
   * the client wrote).
   */
  handleDraftFromDescribe: () => void;
  /** "Draft my brief" on the question view: the second draft, which can never ask again. */
  handleAnswerFollowUp: (answer: FollowUpAnswer) => void;
  /**
   * "Edit" on the question view: back to the text box, with no answer and the question not asked
   * again.
   */
  handleEditFollowUp: () => void;
  /**
   * ⚠ BAL-254 W2 — ABANDON any in-flight generation. The panel calls this from
   * `handleSelectManual` ("I'll write it myself" on the start step); this hook calls it itself
   * from {@link UseAiBriefFlowResult.handleWriteItMyself}. Both are "the user has left the AI
   * path", and a parse that lands afterwards must never write the four AI fields.
   */
  cancelGeneration: () => void;
  handleGenerateClick: () => void;
  handleRetryGenerate: () => void;
  /** `answer`: what stood on the follow-up question, carried over with the typed text. */
  handleWriteItMyself: (answer?: string) => void;
  handleRegenerateClick: () => void;
  handleConfirmRegenerate: () => void;
  /**
   * ⚠ The current generation's state, for a caller (`useProjectSeed`) to stash BEFORE a fresh
   * start clears it — the moment a new hero search sets a draft aside, so its Undo can bring the
   * AI brief back too. `null` before any successful generate.
   */
  capturedAiState: AiGeneratedState | null;
  /**
   * ⚠⚠ THE FIX FOR THE STALE-STATE BUG. `lastGeneratedSnapshot` / `unmatchedLabels` /
   * `editedFieldsFiredRef` used to last for the whole mount, gated only by `draft.source === 'ai'`
   * at each READ site — which covers a draft that STAYS manual, but not one that goes fresh
   * (`source` reset to `'manual'`) and is then walked back to `'ai'` on the SAME draft
   * (`handleSelectAi` from `start`, e.g. via "Change entry method"). That re-armed the OLD
   * generation's snapshot and hints over a draft nothing had been generated for yet. `useProjectSeed`
   * calls this at the exact moment it starts a fresh request (`resetDraft`), never on every render.
   */
  clearAiState: () => void;
  /** Restores a `capturedAiState` snapshot verbatim — `useProjectSeed`'s Undo, alongside
   *  `replaceDraft`. `null` clears, same as `clearAiState`. */
  restoreAiState: (state: AiGeneratedState | null) => void;
}

/**
 * BAL-254 — the AI brief path's state + handlers, extracted out of `ProjectRequestPanel` (whose
 * cognitive complexity exceeded the SonarCloud gate once this logic was inlined). Owns: the
 * polling hook, the Regenerate clobber-guard snapshot, the display-only unmatched-label state
 * (⚠ component state, NEVER `ProjectDraft` — never autosaves to localStorage), the regenerate
 * confirm-dialog flag, and every analytics fire site for this path.
 */
export function useAiBriefFlow({
  expertProfileId,
  entryPoint,
  draft,
  setField,
  setStep,
  isFlowActive,
  mode,
  onAuthRequired,
}: UseAiBriefFlowOptions): UseAiBriefFlowResult {
  const { title, descriptionHtml, tagIds, productIds, describeText, seededFrom } = draft;
  const trimmedTitle = title.trim();

  // Read inside a callback that must NOT re-create itself on every open/step change.
  const isFlowActiveRef = useRef(isFlowActive);
  isFlowActiveRef.current = isFlowActive;

  // The four AI-owned fields as of the LAST successful generate (null before any generate).
  const [lastGeneratedSnapshot, setLastGeneratedSnapshot] = useState<AiFieldSnapshot | null>(null);
  const [unmatchedLabels, setUnmatchedLabels] = useState<{ tags: string[]; products: string[] }>(
    NO_UNMATCHED
  );
  const [lastPromptVersion, setLastPromptVersion] = useState<string | null>(null);
  const [lastGeneratedSourceKey, setLastGeneratedSourceKey] = useState<string | null>(null);
  // The source the IN-FLIGHT generation was started from — read on success, since the user
  // can add or remove a file between starting a generate and it landing.
  const generatingSourceKeyRef = useRef<string | null>(null);
  const [pendingFollowUp, setPendingFollowUp] = useState<ProjectBriefQuestion | null>(null);
  // The parse that asked. While set, every requester draft carries it, so none can ask again.
  const askedFollowUpParseIdRef = useRef<string | null>(null);
  // What the client answered, re-sent by every later draft until Edit, Remove or a fresh request
  // drops it. The ref is what a draft reads; the state is what `describe` shows.
  const followUpAnswerRef = useRef('');
  const [keptAnswer, setKeptAnswer] = useState('');
  // The server would not take the answer against its question; later drafts carry it in the text.
  const isFollowUpRefusedRef = useRef(false);
  const [submittedAnswer, setSubmittedAnswer] = useState<FollowUpAnswer | null>(null);
  const [regenerateConfirmOpen, setRegenerateConfirmOpen] = useState(false);
  const isRegenerateRef = useRef(false);
  const generateStartedAtRef = useRef<number | null>(null);
  const failureTrackedRef = useRef(false);
  const editedFieldsFiredRef = useRef<Set<string>>(new Set());

  const hasBriefForCurrentSource =
    lastGeneratedSnapshot !== null &&
    lastGeneratedSourceKey === requesterSourceKey(draft.documents, describeText);

  const handleSelectAi = useCallback(() => {
    track(PROJECT_EVENTS.PROJECT_ENTRY_SELECTED, {
      ...projectFunnelDimensions(expertProfileId, entryPoint),
      method: 'ai',
    });
    setField('source', 'ai');
    setStep(hasBriefForCurrentSource ? 'review' : 'upload');
  }, [expertProfileId, entryPoint, setField, setStep, hasBriefForCurrentSource]);

  const currentAiSnapshot: AiFieldSnapshot = useMemo(
    () => ({ title: trimmedTitle, descriptionHtml, tagIds, productIds }),
    [trimmedTitle, descriptionHtml, tagIds, productIds]
  );
  const hasEditsSinceGenerate =
    lastGeneratedSnapshot !== null && snapshotsDiffer(lastGeneratedSnapshot, currentAiSnapshot);

  const capturedAiState: AiGeneratedState | null =
    lastGeneratedSnapshot === null
      ? null
      : {
          snapshot: lastGeneratedSnapshot,
          unmatchedLabels,
          editedFields: [...editedFieldsFiredRef.current],
          promptVersion: lastPromptVersion,
          sourceKey: lastGeneratedSourceKey,
        };

  const aiProductSuggestion: AiProductSuggestion | null =
    lastGeneratedSnapshot === null || lastPromptVersion === null
      ? null
      : { productIds: lastGeneratedSnapshot.productIds, promptVersion: lastPromptVersion };

  const retireQuestion = useCallback(() => {
    setPendingFollowUp(null);
    setSubmittedAnswer(null);
  }, []);

  const keepAnswer = useCallback((answer: string) => {
    followUpAnswerRef.current = answer;
    setKeptAnswer(answer);
  }, []);

  const handleRemoveAnswer = useCallback(() => keepAnswer(''), [keepAnswer]);

  const forgetFollowUp = useCallback(() => {
    retireQuestion();
    askedFollowUpParseIdRef.current = null;
    keepAnswer('');
    isFollowUpRefusedRef.current = false;
  }, [retireQuestion, keepAnswer]);

  const clearAiState = useCallback(() => {
    setLastGeneratedSnapshot(null);
    setLastPromptVersion(null);
    setLastGeneratedSourceKey(null);
    setUnmatchedLabels(NO_UNMATCHED);
    editedFieldsFiredRef.current = new Set();
    forgetFollowUp();
  }, [forgetFollowUp]);

  // A client's own draft lands on `refine`, with its facts folded into what the client has already
  // confirmed; every other flow keeps `review` and carries no facts.
  const stepAfterGeneration = useCallback(
    (facts: ProjectBriefParseFacts): ProjectStep => {
      if (mode !== 'client') return 'review';
      const merged = mergeOnGenerate(draft.briefRefine, facts, draft.timeline);
      setField('briefRefine', merged.briefRefine);
      setField('timeline', merged.timeline);
      return 'refine';
    },
    [mode, draft.briefRefine, draft.timeline, setField]
  );

  const handleGenerationSucceeded = useCallback(
    (patch: ProjectBriefDraftPatch) => {
      // ⚠⚠ FIX ROUND F5 — A LATE SUCCESS MUST NOT RESURRECT A FINISHED FLOW. The user may have
      // closed the drawer, or submitted (which clears the draft and lands on `done`), while the
      // parse was still running. Writing the four fields and `setStep('review')` here would
      // repopulate a cleared draft and bounce them off the confirmation screen.
      if (!isFlowActiveRef.current) return;

      retireQuestion();
      setField('title', patch.title);
      setField('descriptionHtml', patch.descriptionHtml);
      setField('tagIds', patch.tagIds);
      setField('productIds', patch.productIds);
      setUnmatchedLabels({
        tags: patch.unmatchedTagLabels,
        products: patch.unmatchedProductLabels,
      });
      setLastGeneratedSnapshot({
        // ⚠ TRIMMED (fix round F15). `currentAiSnapshot` below compares against `title.trim()`,
        // so storing the raw value made a model title with any leading/trailing whitespace
        // differ from itself the instant it landed — and Regenerate then opened the
        // "you have edits, they'll be replaced" dialog for a draft nobody had touched.
        title: patch.title.trim(),
        descriptionHtml: patch.descriptionHtml,
        tagIds: patch.tagIds,
        productIds: patch.productIds,
      });
      setLastPromptVersion(patch.promptVersion);
      setLastGeneratedSourceKey(generatingSourceKeyRef.current);
      editedFieldsFiredRef.current = new Set();

      const durationMs =
        generateStartedAtRef.current === null ? 0 : Date.now() - generateStartedAtRef.current;
      track(PROJECT_EVENTS.PROJECT_AI_GENERATE_SUCCEEDED, {
        document_count: draft.documents.length,
        is_regenerate: isRegenerateRef.current,
        tag_count: patch.tagIds.length,
        product_count: patch.productIds.length,
        unmatched_tag_count: patch.unmatchedTagLabels.length,
        unmatched_product_count: patch.unmatchedProductLabels.length,
        duration_ms: durationMs,
      });
      setStep(stepAfterGeneration(patch.briefFacts));
    },
    [draft.documents.length, retireQuestion, setField, setStep, stepAfterGeneration]
  );

  const handleNeedsDetail = useCallback(
    (question: ProjectBriefQuestion) => {
      // Same abandoned-flow guard as a success: a closed or submitted flow is asked nothing.
      if (!isFlowActiveRef.current) return;
      askedFollowUpParseIdRef.current = question.parseId;
      setSubmittedAnswer(null);
      setPendingFollowUp(question);
      // Only `describe` can ask it, and a regenerate from `review` may be what raised it.
      setStep('describe');
      track(PROJECT_EVENTS.PROJECT_AI_FOLLOW_UP_SHOWN, {
        option_count: question.followUp?.options.length ?? 0,
        used_fallback: question.followUp === null,
      });
    },
    [setStep]
  );

  const briefGeneration = useProjectBriefGeneration({
    onSucceeded: handleGenerationSucceeded,
    onNeedsDetail: mode === 'client' ? handleNeedsDetail : undefined,
  });

  const { cancel: cancelBriefGeneration, startError } = briefGeneration;

  // A refused parent is never sent again, and no other question is asked in its place.
  useEffect(() => {
    if (startError !== BRIEF_FOLLOW_UP_REJECTED_ERROR) return;
    askedFollowUpParseIdRef.current = null;
    isFollowUpRefusedRef.current = true;
  }, [startError]);

  // Undo swaps in an earlier draft, so whatever the replaced one was generating or asking is
  // abandoned with it.
  const restoreAiState = useCallback(
    (state: AiGeneratedState | null) => {
      cancelBriefGeneration();
      if (state === null) {
        clearAiState();
        return;
      }
      forgetFollowUp();
      setLastGeneratedSnapshot(state.snapshot);
      setLastPromptVersion(state.promptVersion);
      setLastGeneratedSourceKey(state.sourceKey);
      setUnmatchedLabels(state.unmatchedLabels);
      editedFieldsFiredRef.current = new Set(state.editedFields);
    },
    [cancelBriefGeneration, clearAiState, forgetFollowUp]
  );

  /**
   * ⚠⚠ ABANDONING THE FLOW CLEARS ITS FAILURE, not just its success.
   *
   * `isFlowActive` already declares the flow abandoned the moment the drawer closes (or the
   * request is submitted), and `handleGenerationSucceeded` discards a parse that lands after
   * that point. The FAILURE phase had no matching reset, so a failed generate survived
   * close→reopen: the user reopened the drawer, re-picked the AI path, and met the banner from
   * the previous attempt — over an empty dropzone, still claiming "Your files are still
   * attached". `cancel` (not `dismissFailure`) because an abandoned flow should also stop
   * polling, not merely hide its banner.
   */
  useEffect(() => {
    if (isFlowActive) return;
    cancelBriefGeneration();
  }, [isFlowActive, cancelBriefGeneration]);

  /**
   * ⚠ The banner's copy asserts that what the client added is still here — false once there are no
   * files and no typed text, which is what a user does to recover from a failure. Removing the
   * last of both retires the failure with it; while either remains the banner stays and Try again
   * still has input.
   */
  const hasSource = draft.documents.length > 0 || describeText.trim() !== '';
  useEffect(() => {
    if (hasSource) return;
    cancelBriefGeneration();
  }, [hasSource, cancelBriefGeneration]);

  // `PROJECT_AI_GENERATE_FAILED` fires once per failure occurrence (never once per re-render).
  useEffect(() => {
    // A question is not a failure, so `needs_detail` is never reported as one.
    if (
      briefGeneration.phase === 'failed' &&
      briefGeneration.failureReason !== null &&
      briefGeneration.failureReason !== 'needs_detail'
    ) {
      if (!failureTrackedRef.current) {
        failureTrackedRef.current = true;
        track(PROJECT_EVENTS.PROJECT_AI_GENERATE_FAILED, {
          document_count: draft.documents.length,
          is_regenerate: isRegenerateRef.current,
          failure_reason: briefGeneration.failureReason,
        });
      }
    } else {
      failureTrackedRef.current = false;
    }
  }, [briefGeneration.phase, briefGeneration.failureReason, draft.documents.length]);

  // `PROJECT_AI_FIELDS_EDITED` fires once per field-key when it first diverges from the last
  // generated snapshot (guarded by a ref so a keystroke stream fires once). ⚠ Only while the draft
  // IS the AI brief: a new hero search swaps in a fresh manual draft (`useProjectSeed`), and every
  // field "diverging" from the snapshot then is no visitor edit.
  useEffect(() => {
    if (lastGeneratedSnapshot === null || draft.source !== 'ai') return;
    const checks: Array<[string, boolean]> = [
      ['title', trimmedTitle !== lastGeneratedSnapshot.title],
      ['description', descriptionHtml !== lastGeneratedSnapshot.descriptionHtml],
      ['tags', JSON.stringify(tagIds) !== JSON.stringify(lastGeneratedSnapshot.tagIds)],
      ['products', JSON.stringify(productIds) !== JSON.stringify(lastGeneratedSnapshot.productIds)],
    ];
    for (const [field, diverged] of checks) {
      if (diverged && !editedFieldsFiredRef.current.has(field)) {
        editedFieldsFiredRef.current.add(field);
        track(PROJECT_EVENTS.PROJECT_AI_FIELDS_EDITED, {
          field: field as 'title' | 'description' | 'tags' | 'products',
        });
      }
    }
  }, [trimmedTitle, descriptionHtml, tagIds, productIds, lastGeneratedSnapshot, draft.source]);

  // Every generate — first, retry, regenerate or answer — starts here, so the analytics and the
  // source the result is recorded against cannot drift between paths.
  const startGeneration = useCallback(
    (isRegenerate: boolean) => {
      isRegenerateRef.current = isRegenerate;
      generateStartedAtRef.current = Date.now();
      generatingSourceKeyRef.current = requesterSourceKey(draft.documents, describeText);
      track(PROJECT_EVENTS.PROJECT_AI_GENERATE_STARTED, {
        document_count: draft.documents.length,
        is_regenerate: isRegenerate,
      });
      // ⚠ `start` handles every EXPECTED failure itself and always resolves on a
      // TERMINAL phase; this `.catch` only reports a bug that let a rejection escape that handling.
      const parentParseId = askedFollowUpParseIdRef.current;
      const answer = followUpAnswerRef.current;
      const isRefused = isFollowUpRefusedRef.current;
      // Staff raise drafts from files alone: its `upload` step has no text box, and no question view.
      const typed = mode === 'raise' ? '' : describeText.trim();
      briefGeneration
        .start({
          kind: 'requester',
          documents: draft.documents,
          text: isRefused ? textWithAnswer(typed, answer) : typed,
          followUp: parentParseId === null ? null : { parentParseId, answer },
          askFollowUp: mode === 'raise' || isRefused ? false : undefined,
        })
        .catch(reportUnexpectedBriefError);
    },
    [draft.documents, describeText, mode, briefGeneration]
  );

  // Retrying re-runs the attempt that failed as it was: no second confirm for a regenerate the
  // user already accepted, and the same `is_regenerate`.
  const handleRetryGenerate = useCallback(() => {
    briefGeneration.dismissFailure();
    startGeneration(isRegenerateRef.current);
  }, [briefGeneration, startGeneration]);

  // ⚠ `cancel`, NOT `dismissFailure` (BAL-254 W2). `dismissFailure` only resets the phase; it
  // leaves the interval running and `parseIdRef` set, so the generation this hook is walking away
  // from could still land and overwrite the draft the user is about to type by hand.
  const cancelGeneration = useCallback(() => {
    briefGeneration.cancel();
  }, [briefGeneration]);

  const handleWriteItMyself = useCallback(
    (answer: string = '') => {
      briefGeneration.cancel();
      retireQuestion();
      // The typed text and any answer become the description, never over one already written.
      const typed = textWithAnswer(describeText.trim(), answer);
      if (typed !== '' && isDescriptionEmpty(descriptionHtml)) {
        setField('descriptionHtml', descriptionTextToHtml(typed));
      }
      if (mode === 'client') {
        track(PROJECT_EVENTS.PROJECT_ENTRY_SELECTED, {
          ...projectFunnelDimensions(expertProfileId, entryPoint),
          method: 'manual',
        });
      }
      setField('source', 'manual');
      setStep('manual');
    },
    [
      briefGeneration,
      describeText,
      descriptionHtml,
      mode,
      expertProfileId,
      entryPoint,
      retireQuestion,
      setField,
      setStep,
    ]
  );

  const runRegenerate = useCallback(() => {
    // ⚠ Fired ONLY here — after any confirm dialog is ACCEPTED — so a cancelled confirm never
    // counts as a regenerate (design: "a trust signal about actual re-runs, not intent").
    track(PROJECT_EVENTS.PROJECT_AI_REGENERATE_CLICKED, { had_edits: hasEditsSinceGenerate });
    startGeneration(true);
  }, [startGeneration, hasEditsSinceGenerate]);

  // Form content no brief of this session produced: the client's own, or a brief resumed from an
  // earlier visit and perhaps edited since. The hero's product chips and a description that is
  // just the typed text lose nothing by being replaced.
  const seededProductIds = seededFrom?.productIds ?? [];
  const holdsOwnDescription =
    !isDescriptionEmpty(descriptionHtml) &&
    descriptionHtml !== descriptionTextToHtml(describeText.trim());
  const holdsHandWrittenForm =
    lastGeneratedSnapshot === null &&
    (trimmedTitle !== '' ||
      holdsOwnDescription ||
      tagIds.length > 0 ||
      productIds.some((id) => !seededProductIds.includes(id)) ||
      (draft.timeline ?? '').trim() !== '');

  // A reopened draft has lost its snapshot, so edits can't be diffed: a form that holds content
  // asks before a regenerate replaces it.
  const handleRegenerateClick = useCallback(() => {
    if (hasEditsSinceGenerate || holdsHandWrittenForm) {
      setRegenerateConfirmOpen(true);
      return;
    }
    runRegenerate();
  }, [hasEditsSinceGenerate, holdsHandWrittenForm, runRegenerate]);

  // ⚠ The upload step's Generate is a REGENERATE once a brief exists — the user reached `upload`
  // from review ("Change source documents") and the draft holds generated, possibly edited,
  // fields. Treating it as a first generate replaced those edits with no "Keep my edits" chance.
  const handleGenerateClick = useCallback(() => {
    if (lastGeneratedSnapshot !== null) {
      handleRegenerateClick();
      return;
    }
    startGeneration(false);
  }, [lastGeneratedSnapshot, handleRegenerateClick, startGeneration]);

  const chooseAiPath = useCallback(() => {
    if (draft.source !== 'ai') {
      track(PROJECT_EVENTS.PROJECT_ENTRY_SELECTED, {
        ...projectFunnelDimensions(expertProfileId, entryPoint),
        method: 'ai',
      });
    }
    setField('source', 'ai');
  }, [draft.source, expertProfileId, entryPoint, setField]);

  const handleConfirmRegenerate = useCallback(() => {
    setRegenerateConfirmOpen(false);
    // Both branches are the AI path: a draft that went to the form and back must not stay manual.
    chooseAiPath();
    // With no brief yet there is nothing to regenerate: this is the first draft. A reopened draft
    // (no snapshot, but a Refine working copy) is a regenerate.
    if (lastGeneratedSnapshot === null && draft.briefRefine === null) {
      startGeneration(false);
      return;
    }
    runRegenerate();
  }, [lastGeneratedSnapshot, draft.briefRefine, chooseAiPath, startGeneration, runRegenerate]);

  const handleDraftFromDescribe = useCallback(() => {
    if (onAuthRequired !== undefined) {
      onAuthRequired();
      return;
    }
    if (holdsHandWrittenForm) {
      setRegenerateConfirmOpen(true);
      return;
    }
    chooseAiPath();
    handleGenerateClick();
  }, [onAuthRequired, holdsHandWrittenForm, chooseAiPath, handleGenerateClick]);

  const handleAnswerFollowUp = useCallback(
    (answer: FollowUpAnswer) => {
      track(PROJECT_EVENTS.PROJECT_AI_FOLLOW_UP_ANSWERED, {
        selected_count: answer.selected.length,
        has_text: answer.text.trim() !== '',
      });
      keepAnswer(composeFollowUpAnswer(answer));
      setSubmittedAnswer(answer);
      // Any confirm for replacing edits was given when the asking draft started.
      startGeneration(isRegenerateRef.current);
    },
    [keepAnswer, startGeneration]
  );

  const handleEditFollowUp = useCallback(() => {
    keepAnswer('');
    setPendingFollowUp(null);
  }, [keepAnswer]);

  return {
    briefGeneration,
    isGenerating: briefGeneration.phase === 'generating',
    isUploadFailed: briefGeneration.phase === 'failed',
    unmatchedLabels,
    hasEditsSinceGenerate,
    aiProductSuggestion,
    regenerateConfirmOpen,
    setRegenerateConfirmOpen,
    handleSelectAi,
    hasBriefForCurrentSource,
    pendingFollowUp,
    submittedAnswer,
    keptAnswer,
    handleRemoveAnswer,
    confirmReplacesHandWritten: lastGeneratedSnapshot === null && draft.briefRefine === null,
    handleDraftFromDescribe,
    handleAnswerFollowUp,
    handleEditFollowUp,
    cancelGeneration,
    handleGenerateClick,
    handleRetryGenerate,
    handleWriteItMyself,
    handleRegenerateClick,
    handleConfirmRegenerate,
    capturedAiState,
    clearAiState,
    restoreAiState,
  };
}
