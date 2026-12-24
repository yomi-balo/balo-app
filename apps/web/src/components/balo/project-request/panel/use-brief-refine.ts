'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  narrowStoredBriefParseFacts,
  type ProjectBriefChoiceFactKey,
  type ProjectBriefFactKey,
  type QuickQuestionFactKey,
} from '@balo/shared/project-requests';
import { track, PROJECT_EVENTS } from '@/lib/analytics';
import type { ProductTaxonomy } from '@/lib/search/taxonomy';
import {
  briefFactCounts,
  confirmDeadline,
  confirmFact,
  currentQuestion,
  initialBriefRefine,
  recordsToMoveVisible,
  skipQuestion,
  type BriefFactCounts,
  type BriefRefineDraft,
  type ConfirmResult,
} from './brief-refine';
import type { ProjectDraft, SetProjectDraftField } from './use-project-draft';

interface UseBriefRefineArgs {
  draft: ProjectDraft;
  setField: SetProjectDraftField;
  tagTaxonomy: ProductTaxonomy;
  /** True while the `refine` step is on screen: a question only counts as shown then. */
  active: boolean;
}

/** A row Refine can open on arrival: any fact, or the budget. */
export type ArrivalRow = ProjectBriefFactKey | 'budget';

export interface UseBriefRefineResult {
  refine: BriefRefineDraft;
  recordsVisible: boolean;
  /** The quick question on screen, or `null`. */
  question: QuickQuestionFactKey | null;
  /** True once a question has been asked this session and none is left. */
  questionsDone: boolean;
  /** The row `refine` should open on arrival (Send's "Change"), or `null`. */
  arrivalFact: ArrivalRow | null;
  requestArrivalFact: (key: ArrivalRow) => void;
  onPickFact: (key: ProjectBriefChoiceFactKey, value: string) => void;
  /** Answer the deadline: `text` becomes the request's timeline. */
  onSetDeadline: (text: string) => void;
  /** The timeline field on the hand-written form, edited on a client AI draft. */
  onTimelineTyped: (raw: string) => void;
  onAnswerQuestion: (value: string) => void;
  onSkipQuestion: () => void;
  counts: BriefFactCounts;
}

function tagSlugsById(taxonomy: ProductTaxonomy): Record<string, string> {
  const slugs: Record<string, string> = {};
  for (const group of taxonomy.groups) {
    for (const item of group.items) {
      if (item.slug !== undefined) slugs[item.id] = item.slug;
    }
  }
  return slugs;
}

/**
 * The `refine` step's behaviour: answering a fact, the quick-question queue and their analytics.
 * Every change is written straight into the draft (and so autosaved); nothing here runs the AI.
 * Analytics carry the fact's name and how it stood, never its value.
 */
export function useBriefRefine({
  draft,
  setField,
  tagTaxonomy,
  active,
}: Readonly<UseBriefRefineArgs>): UseBriefRefineResult {
  const refine = useMemo(
    () => draft.briefRefine ?? initialBriefRefine(narrowStoredBriefParseFacts({})),
    [draft.briefRefine]
  );
  const tagSlugs = useMemo(() => tagSlugsById(tagTaxonomy), [tagTaxonomy]);
  const recordsVisible = recordsToMoveVisible(draft.tagIds, tagSlugs, refine.facts);
  const question = active ? currentQuestion(refine, recordsVisible) : null;

  const shownRef = useRef<Set<QuickQuestionFactKey>>(new Set());
  const [hasAsked, setHasAsked] = useState(false);
  useEffect(() => {
    if (question === null || shownRef.current.has(question)) return;
    shownRef.current.add(question);
    setHasAsked(true);
    track(PROJECT_EVENTS.PROJECT_QUICK_QUESTION_SHOWN, { fact: question });
  }, [question]);

  // Set together with the step change, so it is still set when `refine` mounts; it lapses once
  // the step is left.
  const [arrivalFact, setArrivalFact] = useState<ArrivalRow | null>(null);
  useEffect(() => {
    if (!active && arrivalFact !== null) setArrivalFact(null);
  }, [active, arrivalFact]);

  const commit = useCallback(
    (result: ConfirmResult, fact: ProjectBriefFactKey) => {
      setField('briefRefine', result.next);
      track(PROJECT_EVENTS.PROJECT_BRIEF_FACT_CHANGED, {
        fact,
        previous_basis: result.previousBasis,
        same_value: result.sameValue,
      });
    },
    [setField]
  );

  const onPickFact = useCallback(
    (key: ProjectBriefChoiceFactKey, value: string) => {
      const result = confirmFact(refine, key, value);
      if (result.next === refine) return;
      commit(result, key);
    },
    [refine, commit]
  );

  const onSetDeadline = useCallback(
    (text: string) => {
      if (text.trim() === '') return;
      const result = confirmDeadline(refine, draft.timeline, text);
      setField('timeline', result.timeline);
      commit(result, 'deadline');
    },
    [refine, draft.timeline, setField, commit]
  );

  const onTimelineTyped = useCallback(
    (raw: string) => {
      setField('timeline', raw.length === 0 ? null : raw);
      if (raw.trim() === '') return;
      setField('briefRefine', confirmDeadline(refine, draft.timeline, raw).next);
    },
    [refine, draft.timeline, setField]
  );

  const onAnswerQuestion = useCallback(
    (value: string) => {
      if (question === null) return;
      if (question === 'deadline') onSetDeadline(value);
      else onPickFact(question, value);
      track(PROJECT_EVENTS.PROJECT_QUICK_QUESTION_ANSWERED, { fact: question });
    },
    [question, onSetDeadline, onPickFact]
  );

  const onSkipQuestion = useCallback(() => {
    if (question === null) return;
    setField('briefRefine', skipQuestion(refine, question));
    track(PROJECT_EVENTS.PROJECT_QUICK_QUESTION_SKIPPED, { fact: question });
  }, [question, refine, setField]);

  return {
    refine,
    recordsVisible,
    question,
    arrivalFact,
    requestArrivalFact: setArrivalFact,
    questionsDone: hasAsked && question === null,
    onPickFact,
    onSetDeadline,
    onTimelineTyped,
    onAnswerQuestion,
    onSkipQuestion,
    counts: briefFactCounts(refine, draft.timeline, recordsVisible),
  };
}
