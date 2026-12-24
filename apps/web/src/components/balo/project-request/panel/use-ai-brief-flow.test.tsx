import { initialBriefRefine } from './brief-refine';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { useCallback, useState } from 'react';
import { renderHook, act } from '@testing-library/react';
import { track, PROJECT_EVENTS } from '@/lib/analytics';
import type { ProjectBriefDraftPatch } from '@/lib/project-request/actions/get-project-brief-parse';
import type { ProjectBriefParseFacts } from '@balo/shared/project-requests';
import {
  MAX_PROJECT_DESCRIPTION_TEXT_LENGTH,
  type ProjectBriefFailureReason,
} from '@balo/shared/project-requests';
import type { ProjectBriefQuestion } from './use-project-brief-generation';
import { descriptionTextToHtml, type PanelMode } from './project-seed';

vi.mock('server-only', () => ({}));

/**
 * The polling hook is stubbed so this suite can invoke `onSucceeded` DIRECTLY — that callback is
 * what `useAiBriefFlow` guards, and reaching it through a real 2s interval would make a fast,
 * deterministic test slow and flaky for no extra coverage.
 */
const captured: {
  onSucceeded?: (patch: ProjectBriefDraftPatch) => void;
  onNeedsDetail?: (question: ProjectBriefQuestion) => void;
} = {};
const generation: {
  phase: 'generating' | 'failed';
  failureReason: ProjectBriefFailureReason | null;
  startError: string | null;
} = { phase: 'generating', failureReason: null, startError: null };
// `start` is `Promise<void>`; the real hook's `start()` resolves rather than
// rejects on every EXPECTED failure, so the mock does too by default (`.catch` on its result
// must have something to call `.catch` on).
const mockStart = vi.fn().mockResolvedValue(undefined);
const mockDismissFailure = vi.fn();
const mockCancel = vi.fn();
vi.mock('./use-project-brief-generation', () => ({
  useProjectBriefGeneration: (options: {
    onSucceeded: (patch: ProjectBriefDraftPatch) => void;
    onNeedsDetail?: (question: ProjectBriefQuestion) => void;
  }) => {
    captured.onSucceeded = options.onSucceeded;
    captured.onNeedsDetail = options.onNeedsDetail;
    return {
      phase: generation.phase,
      headingIndex: 0 as const,
      failureReason: generation.failureReason,
      startError: generation.startError,
      start: mockStart,
      dismissFailure: mockDismissFailure,
      cancel: mockCancel,
    };
  },
  // No call-site in this suite asserts on this directly; an inline stub is enough to keep
  // `use-ai-brief-flow.ts`'s `.catch(reportUnexpectedBriefError)` from calling `undefined`.
  reportUnexpectedBriefError: vi.fn(),
}));

import { BRIEF_FOLLOW_UP_REJECTED_ERROR } from '@/lib/project-request/brief-start-errors';
import { useAiBriefFlow } from './use-ai-brief-flow';
import type { ProjectDraft, SetProjectDraftField } from './use-project-draft';

const DRAFT: ProjectDraft = {
  routing: 'direct',
  describeText: '',
  title: '',
  descriptionHtml: '',
  tagIds: [],
  productIds: [],
  documents: [],
  sharedDocumentKeys: [],
  manualDocumentKeys: [],
  budgetMinCents: null,
  budgetMaxCents: null,
  timeline: null,
  caseFileSelections: {},
  caseBriefSnapshot: null,
  source: 'ai',
  seededFrom: null,
  briefRefine: null,
};

/** ⚠ DRAFT.documents is EMPTY, which is itself a reset trigger. Use this where the test is
 *  about something other than the empty-documents reset. */
const DRAFT_WITH_DOC: ProjectDraft = {
  ...DRAFT,
  documents: [
    {
      r2Key: 'project-documents/c/u/k',
      fileName: 'spec.pdf',
      contentType: 'application/pdf',
      sizeBytes: 1000,
    },
  ],
};

const NO_BRIEF_FACTS: ProjectBriefParseFacts = { facts: {}, deadline: null, quickQuestions: [] };

const PATCH: ProjectBriefDraftPatch = {
  title: '  AI-drafted title  ',
  descriptionHtml: '<p>drafted</p>',
  tagIds: ['t1'],
  productIds: ['p1'],
  unmatchedTagLabels: [],
  unmatchedProductLabels: [],
  promptVersion: 'v2',
  briefFacts: NO_BRIEF_FACTS,
};

function renderFlow(
  isFlowActive: boolean,
  draft: ProjectDraft = DRAFT,
  mode: PanelMode = 'client'
) {
  const setField = vi.fn();
  const setStep = vi.fn();
  const view = renderHook(
    ({ active, currentDraft }: { active: boolean; currentDraft: ProjectDraft }) =>
      useAiBriefFlow({
        expertProfileId: undefined,
        entryPoint: 'direct',
        draft: currentDraft,
        setField,
        setStep,
        isFlowActive: active,
        mode,
      }),
    { initialProps: { active: isFlowActive, currentDraft: draft } }
  );
  return { setField, setStep, view };
}

describe('useAiBriefFlow — the abandoned-flow guard (fix round F5)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    captured.onSucceeded = undefined;
  });

  it('applies a successful parse while the flow is active', () => {
    const { setField, setStep } = renderFlow(true);
    act(() => captured.onSucceeded?.(PATCH));

    expect(setField).toHaveBeenCalledWith('title', PATCH.title);
    expect(setField).toHaveBeenCalledWith('descriptionHtml', PATCH.descriptionHtml);
    expect(setStep).toHaveBeenCalledWith('refine');
  });

  it('lands a client draft on refine with its facts, and the deadline reading as the timeline', () => {
    const { setField } = renderFlow(true);
    const briefFacts: ProjectBriefParseFacts = {
      facts: {
        salesforce_status: { value: 'in_use', basis: 'assumed' },
        deadline: { basis: 'assumed' },
      },
      deadline: {
        date: '2027-07-01',
        noFixedDate: false,
        quote: 'new financial year',
        basis: 'assumed',
      },
      quickQuestions: ['user_count'],
    };
    act(() => captured.onSucceeded?.({ ...PATCH, briefFacts }));

    expect(setField).toHaveBeenCalledWith(
      'briefRefine',
      expect.objectContaining({ questions: ['user_count'], skipped: [] })
    );
    expect(setField).toHaveBeenCalledWith('timeline', 'Before 1 July 2027');
  });

  it('keeps an answer the client confirmed, and the timeline of a confirmed deadline, on a new draft', () => {
    const confirmed: ProjectDraft = {
      ...DRAFT,
      timeline: 'End of Q3',
      briefRefine: {
        facts: {
          user_count: { value: 'under_10', basis: 'confirmed' },
          deadline: { basis: 'confirmed' },
        },
        deadline: null,
        questions: [],
        skipped: ['records_to_move'],
        staleStated: [],
        questionsShown: 2,
      },
    };
    const { setField } = renderFlow(true, confirmed);
    const briefFacts: ProjectBriefParseFacts = {
      facts: { salesforce_status: { value: 'in_use', basis: 'assumed' } },
      deadline: null,
      quickQuestions: ['user_count', 'records_to_move'],
    };
    act(() => captured.onSucceeded?.({ ...PATCH, briefFacts }));

    expect(setField).toHaveBeenCalledWith(
      'briefRefine',
      expect.objectContaining({
        facts: expect.objectContaining({ user_count: { value: 'under_10', basis: 'confirmed' } }),
        questions: [],
        skipped: ['records_to_move'],
      })
    );
    expect(setField).toHaveBeenCalledWith('timeline', 'End of Q3');
  });

  it('keeps the review step and writes no facts for a staff raise', () => {
    const { setField, setStep } = renderFlow(true, DRAFT, 'raise');
    act(() => captured.onSucceeded?.(PATCH));

    expect(setStep).toHaveBeenCalledWith('review');
    expect(setField).not.toHaveBeenCalledWith('briefRefine', expect.anything());
  });

  it('⚠ writes NOTHING when the flow has been abandoned (drawer closed, or already submitted)', () => {
    // Closing the drawer does not unmount the panel, so the poll keeps running. A late success
    // would otherwise repopulate a draft the user cleared by submitting, and yank them off the
    // confirmation screen back to `review`.
    const { setField, setStep } = renderFlow(false);
    act(() => captured.onSucceeded?.(PATCH));

    expect(setField).not.toHaveBeenCalled();
    expect(setStep).not.toHaveBeenCalled();
  });
});

/**
 * ⚠⚠ THE STALE-FAILURE BUG. `isFlowActive` already declared the flow abandoned on close, and a
 * late SUCCESS was discarded — but nothing retired a FAILURE. Reported from the running app:
 * generate failed, the user removed the file, closed the drawer, reopened it, re-picked the AI
 * path, and met the previous attempt's banner over an empty dropzone — still claiming "Your
 * files are still attached".
 */
describe('useAiBriefFlow — a failed generate does not outlive its flow', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    captured.onSucceeded = undefined;
  });

  it('⚠ retires the generation when the flow is abandoned (drawer closed / submitted)', () => {
    const { view } = renderFlow(true, DRAFT_WITH_DOC);
    expect(mockCancel).not.toHaveBeenCalled();

    // Closing the drawer flips `isFlowActive` — the panel is NOT unmounted.
    act(() => view.rerender({ active: false, currentDraft: DRAFT_WITH_DOC }));

    expect(mockCancel).toHaveBeenCalled();
  });

  it('⚠ retires the generation when the LAST document is removed', () => {
    const { view } = renderFlow(true, DRAFT_WITH_DOC);
    expect(mockCancel).not.toHaveBeenCalled();

    // The X on the only attached file — the banner's "Your files are still attached" is now false.
    act(() => view.rerender({ active: true, currentDraft: DRAFT }));

    expect(mockCancel).toHaveBeenCalled();
  });

  it('keeps the generation while the flow is active and a document remains', () => {
    const twoDocs: ProjectDraft = {
      ...DRAFT_WITH_DOC,
      documents: [
        ...DRAFT_WITH_DOC.documents,
        {
          r2Key: 'project-documents/c/u/k2',
          fileName: 'notes.pdf',
          contentType: 'application/pdf',
          sizeBytes: 2000,
        },
      ],
    };
    const { view } = renderFlow(true, twoDocs);

    // Removing ONE of several leaves the banner's copy true and Try again with input.
    act(() => view.rerender({ active: true, currentDraft: DRAFT_WITH_DOC }));

    expect(mockCancel).not.toHaveBeenCalled();
  });
});

describe('useAiBriefFlow — the regenerate clobber-guard snapshot (fix round F15)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    captured.onSucceeded = undefined;
  });

  it('⚠ a title with surrounding whitespace does not count as an edit', () => {
    // `hasEditsSinceGenerate` compares the snapshot against `draft.title.trim()`. Storing the
    // RAW model title meant a single trailing space tripped the "you have edits, they'll be
    // replaced" dialog on a draft nobody had touched.
    const setField = vi.fn();
    const { result, rerender } = renderHook(
      ({ draft }: { draft: ProjectDraft }) =>
        useAiBriefFlow({
          expertProfileId: undefined,
          entryPoint: 'direct',
          draft,
          setField,
          setStep: vi.fn(),
          isFlowActive: true,
          mode: 'client',
        }),
      { initialProps: { draft: DRAFT } }
    );

    act(() => captured.onSucceeded?.(PATCH));

    // What the panel's draft holds after the patch is applied: the RAW (untrimmed) title.
    rerender({
      draft: {
        ...DRAFT,
        title: PATCH.title,
        descriptionHtml: PATCH.descriptionHtml,
        tagIds: [...PATCH.tagIds],
        productIds: [...PATCH.productIds],
      },
    });

    expect(result.current.hasEditsSinceGenerate).toBe(false);
  });
});

/**
 * ⚠ A REAL, STATE-BACKED `setField` — NOT `vi.fn()`. `handleGenerationSucceeded` calls `setField`
 * for all four AI fields in the SAME event, and the "fields edited" tracking effect (this file's
 * next describe block exists to test) compares the CURRENT draft against the snapshot on every
 * commit. A no-op mock `setField` leaves `draft` on its stale (often empty) initial value for one
 * commit after `onSucceeded` fires, which the tracking effect reads as every field having
 * "diverged" — an artifact of the mock, not of the hook, and not what the real panel (whose
 * `setField` genuinely updates `draft`) ever does. This harness closes that gap so these tests
 * observe the same sequencing the real app does.
 */
function renderConnectedFlow(initialDraft: ProjectDraft) {
  const setStep = vi.fn();
  const view = renderHook(() => {
    const [draft, setDraftState] = useState(initialDraft);
    const setField = useCallback<SetProjectDraftField>((key, value) => {
      setDraftState((prev) => ({
        ...prev,
        [key]: typeof value === 'function' ? value(prev[key]) : value,
      }));
    }, []);
    return {
      draft,
      setDraftState,
      flow: useAiBriefFlow({
        expertProfileId: undefined,
        entryPoint: 'direct',
        draft,
        setField,
        setStep,
        isFlowActive: true,
        mode: 'client',
      }),
    };
  });
  return { view, setStep };
}

// ⚠⚠ THE STALE-STATE BUG. `lastGeneratedSnapshot` / `unmatchedLabels` / `editedFieldsFiredRef`
// used to last for the WHOLE MOUNT, gated only by `draft.source === 'ai'` at each read site — which
// covers a draft that stays manual, but not one that goes fresh and is
// then walked back to `source: 'ai'` on the SAME draft (e.g. "Change entry method" → "Upload
// docs"). `clearAiState` / `capturedAiState` / `restoreAiState` are the fix; `useProjectSeed` calls
// them at the two moments that matter (a fresh start, and its Undo) — these are the hook-level
// unit tests for what those three do in isolation.
describe('useAiBriefFlow — capturedAiState / clearAiState / restoreAiState (the stale-state fix)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    captured.onSucceeded = undefined;
  });

  it('capturedAiState is null before any generate', () => {
    const { view } = renderFlow(true);
    expect(view.result.current.capturedAiState).toBeNull();
  });

  it('captures the generated snapshot and unmatched labels, with no fields marked edited yet', () => {
    const { view } = renderConnectedFlow(DRAFT);

    expect(view.result.current.flow.capturedAiState).toBeNull();

    act(() => captured.onSucceeded?.(PATCH));

    expect(view.result.current.flow.capturedAiState).toEqual({
      snapshot: {
        title: PATCH.title.trim(),
        descriptionHtml: PATCH.descriptionHtml,
        tagIds: PATCH.tagIds,
        productIds: PATCH.productIds,
      },
      unmatchedLabels: { tags: [], products: [] },
      editedFields: [],
      promptVersion: 'v2',
      sourceKey: null,
    });
  });

  it('exposes the suggested products with the prompt version, and clearAiState drops them', () => {
    const { view } = renderConnectedFlow(DRAFT);
    expect(view.result.current.flow.aiProductSuggestion).toBeNull();

    act(() => captured.onSucceeded?.(PATCH));
    expect(view.result.current.flow.aiProductSuggestion).toEqual({
      productIds: PATCH.productIds,
      promptVersion: 'v2',
    });

    act(() => view.result.current.flow.clearAiState());
    expect(view.result.current.flow.aiProductSuggestion).toBeNull();
  });

  it('has no suggestion when the parse row recorded no prompt version', () => {
    const { view } = renderConnectedFlow(DRAFT);
    act(() => captured.onSucceeded?.({ ...PATCH, promptVersion: null }));
    expect(view.result.current.flow.aiProductSuggestion).toBeNull();
  });

  it('restoreAiState brings the suggestion back with the snapshot', () => {
    const { view } = renderConnectedFlow(DRAFT);
    act(() => captured.onSucceeded?.(PATCH));
    const captured1 = view.result.current.flow.capturedAiState;
    act(() => view.result.current.flow.clearAiState());
    act(() => view.result.current.flow.restoreAiState(captured1));
    expect(view.result.current.flow.aiProductSuggestion).toEqual({
      productIds: PATCH.productIds,
      promptVersion: 'v2',
    });
  });

  it('clearAiState wipes the snapshot AND the unmatched labels together, so re-selecting AI on a fresh draft cannot re-arm either', () => {
    const { view } = renderConnectedFlow(DRAFT);

    act(() => captured.onSucceeded?.(PATCH));
    expect(view.result.current.flow.capturedAiState).not.toBeNull();

    act(() => view.result.current.flow.clearAiState());
    expect(view.result.current.flow.capturedAiState).toBeNull();
    expect(view.result.current.flow.unmatchedLabels).toEqual({ tags: [], products: [] });

    // Re-selecting AI on the now-fresh draft (title/description reset) must not read as "edits
    // since generate" — there is nothing to compare against any more.
    act(() =>
      view.result.current.setDraftState((prev) => ({
        ...prev,
        title: 'A brand new fresh title',
        source: 'ai',
      }))
    );
    expect(view.result.current.flow.hasEditsSinceGenerate).toBe(false);
  });

  it('restoreAiState brings back an EXACT prior capture, including which fields had already fired PROJECT_AI_FIELDS_EDITED', () => {
    const { view } = renderConnectedFlow(DRAFT);

    act(() => captured.onSucceeded?.(PATCH));
    // Edit the title post-generate — fires PROJECT_AI_FIELDS_EDITED once for 'title' and records it
    // into a REF (never state — it need not be reactive on its own; nothing renders from it except
    // `capturedAiState`, which the real app only ever reads on a LATER, separately-triggered render
    // — a fresh hero search). Force that same "one render later" here before reading it.
    act(() =>
      view.result.current.setDraftState((prev) => ({ ...prev, title: 'A hand-edited title' }))
    );
    act(() => view.rerender());

    const captured1 = view.result.current.flow.capturedAiState;
    if (captured1 === null) throw new Error('expected a captured state');
    expect(captured1.editedFields).toEqual(['title']);

    act(() => view.result.current.flow.clearAiState());
    expect(view.result.current.flow.capturedAiState).toBeNull();

    act(() => view.result.current.flow.restoreAiState(captured1));
    expect(view.result.current.flow.capturedAiState).toEqual(captured1);

    // The restored state's own memory of "title already fired" must survive too — editing title
    // AGAIN after a restore must not double-fire PROJECT_AI_FIELDS_EDITED for it.
    vi.mocked(track).mockClear();
    act(() =>
      view.result.current.setDraftState((prev) => ({
        ...prev,
        title: 'A hand-edited title, edited again',
      }))
    );
    expect(track).not.toHaveBeenCalledWith(PROJECT_EVENTS.PROJECT_AI_FIELDS_EDITED, {
      field: 'title',
    });
  });

  it('restoreAiState(null) behaves exactly like clearAiState', () => {
    const { view } = renderConnectedFlow(DRAFT);

    act(() => captured.onSucceeded?.(PATCH));
    expect(view.result.current.flow.capturedAiState).not.toBeNull();

    act(() => view.result.current.flow.restoreAiState(null));
    expect(view.result.current.flow.capturedAiState).toBeNull();
    expect(view.result.current.flow.unmatchedLabels).toEqual({ tags: [], products: [] });
  });
});

// "Change entry method" → AI again must not throw away a brief already generated from the SAME
// documents — it returns to `review`; changed documents (or no brief yet) still go to `upload`.
describe('useAiBriefFlow — re-picking the AI path keeps an existing brief', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    captured.onSucceeded = undefined;
  });

  const SECOND_DOC = {
    r2Key: 'project-documents/c/u/k2',
    fileName: 'notes.pdf',
    contentType: 'application/pdf' as const,
    sizeBytes: 2000,
  };

  it('goes to upload when nothing has been generated yet', () => {
    const { view, setStep } = renderConnectedFlow(DRAFT_WITH_DOC);
    act(() => view.result.current.flow.handleSelectAi());
    expect(setStep).toHaveBeenLastCalledWith('upload');
  });

  it('goes straight to review when a brief exists for the current documents', () => {
    const { view, setStep } = renderConnectedFlow(DRAFT_WITH_DOC);
    act(() => view.result.current.flow.handleGenerateClick());
    act(() => captured.onSucceeded?.(PATCH));
    act(() => view.result.current.setDraftState((prev) => ({ ...prev, source: 'manual' })));
    setStep.mockClear();

    act(() => view.result.current.flow.handleSelectAi());

    expect(setStep).toHaveBeenLastCalledWith('review');
    expect(view.result.current.draft.source).toBe('ai');
  });

  it('ignores document order', () => {
    const { view, setStep } = renderConnectedFlow({
      ...DRAFT_WITH_DOC,
      documents: [...DRAFT_WITH_DOC.documents, SECOND_DOC],
    });
    act(() => view.result.current.flow.handleGenerateClick());
    act(() => captured.onSucceeded?.(PATCH));
    act(() =>
      view.result.current.setDraftState((prev) => ({
        ...prev,
        documents: [...prev.documents].reverse(),
      }))
    );
    setStep.mockClear();

    act(() => view.result.current.flow.handleSelectAi());

    expect(setStep).toHaveBeenLastCalledWith('review');
  });

  it('goes to upload when the documents changed since the brief was generated', () => {
    const { view, setStep } = renderConnectedFlow(DRAFT_WITH_DOC);
    act(() => view.result.current.flow.handleGenerateClick());
    act(() => captured.onSucceeded?.(PATCH));
    act(() =>
      view.result.current.setDraftState((prev) => ({
        ...prev,
        documents: [...prev.documents, SECOND_DOC],
      }))
    );
    setStep.mockClear();

    act(() => view.result.current.flow.handleSelectAi());

    expect(setStep).toHaveBeenLastCalledWith('upload');
  });

  it('records the documents the generate STARTED from, not ones added while it ran', () => {
    const { view, setStep } = renderConnectedFlow(DRAFT_WITH_DOC);
    act(() => view.result.current.flow.handleGenerateClick());
    act(() =>
      view.result.current.setDraftState((prev) => ({
        ...prev,
        documents: [...prev.documents, SECOND_DOC],
      }))
    );
    act(() => captured.onSucceeded?.(PATCH));
    setStep.mockClear();

    act(() => view.result.current.flow.handleSelectAi());

    expect(setStep).toHaveBeenLastCalledWith('upload');
  });

  it('goes to upload when the documents a brief came from were never recorded', () => {
    const { view, setStep } = renderConnectedFlow(DRAFT_WITH_DOC);
    act(() => captured.onSucceeded?.(PATCH));
    setStep.mockClear();

    act(() => view.result.current.flow.handleSelectAi());

    expect(setStep).toHaveBeenLastCalledWith('upload');
  });

  it('goes to upload after clearAiState (a fresh request)', () => {
    const { view, setStep } = renderConnectedFlow(DRAFT_WITH_DOC);
    act(() => view.result.current.flow.handleGenerateClick());
    act(() => captured.onSucceeded?.(PATCH));
    act(() => view.result.current.flow.clearAiState());
    setStep.mockClear();

    act(() => view.result.current.flow.handleSelectAi());

    expect(setStep).toHaveBeenLastCalledWith('upload');
  });
});

// The upload step's Generate, reached from review via "Change source documents", is a regenerate:
// it must not replace edited fields without the "Keep my edits" confirm.
describe('useAiBriefFlow — Generate once a brief exists', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    captured.onSucceeded = undefined;
  });

  function generated(): ReturnType<typeof renderConnectedFlow> {
    const harness = renderConnectedFlow(DRAFT_WITH_DOC);
    act(() => harness.view.result.current.flow.handleGenerateClick());
    act(() => captured.onSucceeded?.(PATCH));
    mockStart.mockClear();
    vi.mocked(track).mockClear();
    return harness;
  }

  it('a first Generate starts straight away as a non-regenerate', () => {
    const { view } = renderConnectedFlow(DRAFT_WITH_DOC);
    act(() => view.result.current.flow.handleGenerateClick());
    expect(mockStart).toHaveBeenCalledTimes(1);
    expect(track).toHaveBeenCalledWith(PROJECT_EVENTS.PROJECT_AI_GENERATE_STARTED, {
      document_count: 1,
      is_regenerate: false,
    });
  });

  it('with no edits, runs as a regenerate without a confirm', () => {
    const { view } = generated();
    act(() => view.result.current.flow.handleGenerateClick());
    expect(view.result.current.flow.regenerateConfirmOpen).toBe(false);
    expect(mockStart).toHaveBeenCalledTimes(1);
    expect(track).toHaveBeenCalledWith(PROJECT_EVENTS.PROJECT_AI_REGENERATE_CLICKED, {
      had_edits: false,
    });
    expect(track).toHaveBeenCalledWith(PROJECT_EVENTS.PROJECT_AI_GENERATE_STARTED, {
      document_count: 1,
      is_regenerate: true,
    });
  });

  it('⚠ with edits, opens the confirm instead of replacing them', () => {
    const { view } = generated();
    act(() =>
      view.result.current.setDraftState((prev) => ({ ...prev, title: 'A hand-edited title' }))
    );
    act(() => view.result.current.flow.handleGenerateClick());
    expect(view.result.current.flow.regenerateConfirmOpen).toBe(true);
    expect(mockStart).not.toHaveBeenCalled();
  });

  it('Try again re-runs a confirmed regenerate without asking again', () => {
    const { view } = generated();
    act(() =>
      view.result.current.setDraftState((prev) => ({ ...prev, title: 'A hand-edited title' }))
    );
    act(() => view.result.current.flow.handleGenerateClick());
    act(() => view.result.current.flow.handleConfirmRegenerate());
    mockStart.mockClear();
    vi.mocked(track).mockClear();

    act(() => view.result.current.flow.handleRetryGenerate());

    expect(view.result.current.flow.regenerateConfirmOpen).toBe(false);
    expect(mockStart).toHaveBeenCalledTimes(1);
    expect(track).toHaveBeenCalledWith(PROJECT_EVENTS.PROJECT_AI_GENERATE_STARTED, {
      document_count: 1,
      is_regenerate: true,
    });
  });
});

// BAL-582 (D2) — the context-free mount fires PROJECT_ENTRY_SELECTED too, carrying entry_point
// and no expert_id key (there is none to carry).
describe('useAiBriefFlow — BAL-582 context-free entry analytics', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    captured.onSucceeded = undefined;
  });

  it('a context-free AI selection fires ENTRY_SELECTED with entry_point and no expert_id', () => {
    const { result } = renderHook(() =>
      useAiBriefFlow({
        expertProfileId: undefined,
        entryPoint: 'home',
        draft: DRAFT,
        setField: vi.fn(),
        setStep: vi.fn(),
        isFlowActive: true,
        mode: 'client',
      })
    );

    act(() => result.current.handleSelectAi());

    expect(track).toHaveBeenCalledWith(PROJECT_EVENTS.PROJECT_ENTRY_SELECTED, {
      entry_point: 'home',
      method: 'ai',
    });
  });
});

describe('useAiBriefFlow — the describe step and its one question (BAL-724)', () => {
  const TYPED: ProjectDraft = {
    ...DRAFT,
    source: 'manual',
    describeText: '  Migrate from HubSpot  ',
  };
  const QUESTION: ProjectBriefQuestion = {
    parseId: 'parse-1',
    followUp: {
      topic: 'current_tools',
      question: 'What do you use HubSpot for today?',
      options: ['Sales', 'Marketing'],
      allowMultiple: true,
    },
  };

  beforeEach(() => {
    vi.clearAllMocks();
    captured.onSucceeded = undefined;
    captured.onNeedsDetail = undefined;
    generation.phase = 'generating';
    generation.failureReason = null;
    generation.startError = null;
  });

  function renderDescribe(
    options: { draft?: ProjectDraft; mode?: PanelMode; onAuthRequired?: () => void } = {}
  ) {
    const setStep = vi.fn();
    const view = renderHook(
      ({ active }: { active: boolean }) => {
        const [draft, setDraftState] = useState(options.draft ?? TYPED);
        const setField = useCallback<SetProjectDraftField>((key, value) => {
          setDraftState((prev) => ({
            ...prev,
            [key]: typeof value === 'function' ? value(prev[key]) : value,
          }));
        }, []);
        const flow = useAiBriefFlow({
          expertProfileId: undefined,
          entryPoint: 'home',
          draft,
          setField,
          setStep,
          isFlowActive: active,
          mode: options.mode ?? 'client',
          onAuthRequired: options.onAuthRequired,
        });
        return { draft, setDraftState, flow };
      },
      { initialProps: { active: true } }
    );
    return { view, setStep };
  }

  function asked(): ReturnType<typeof renderDescribe> {
    const harness = renderDescribe();
    act(() => harness.view.result.current.flow.handleDraftFromDescribe());
    act(() => captured.onNeedsDetail?.(QUESTION));
    return harness;
  }

  it('asks a signed-out visitor to sign in and starts nothing', () => {
    const onAuthRequired = vi.fn();
    const { view } = renderDescribe({ onAuthRequired });

    act(() => view.result.current.flow.handleDraftFromDescribe());

    expect(onAuthRequired).toHaveBeenCalledTimes(1);
    expect(mockStart).not.toHaveBeenCalled();
    expect(view.result.current.draft.source).toBe('manual');
  });

  it('drafts from the trimmed text, choosing the AI path', () => {
    const { view } = renderDescribe();

    act(() => view.result.current.flow.handleDraftFromDescribe());

    expect(mockStart).toHaveBeenCalledWith({
      kind: 'requester',
      documents: [],
      text: 'Migrate from HubSpot',
      followUp: null,
    });
    expect(view.result.current.draft.source).toBe('ai');
    expect(track).toHaveBeenCalledWith(PROJECT_EVENTS.PROJECT_ENTRY_SELECTED, {
      entry_point: 'home',
      method: 'ai',
    });
  });

  it('holds the question and reports it shown', () => {
    const { view } = asked();

    expect(view.result.current.flow.pendingFollowUp).toEqual(QUESTION);
    expect(track).toHaveBeenCalledWith(PROJECT_EVENTS.PROJECT_AI_FOLLOW_UP_SHOWN, {
      option_count: 2,
      used_fallback: false,
    });
  });

  it('reports the fallback question as shown with no options', () => {
    renderDescribe();
    act(() => captured.onNeedsDetail?.({ parseId: 'parse-1', followUp: null }));

    expect(track).toHaveBeenCalledWith(PROJECT_EVENTS.PROJECT_AI_FOLLOW_UP_SHOWN, {
      option_count: 0,
      used_fallback: true,
    });
  });

  it('ignores a question that lands after the flow was abandoned', () => {
    const { view } = renderDescribe();
    view.rerender({ active: false });

    act(() => captured.onNeedsDetail?.(QUESTION));

    expect(view.result.current.flow.pendingFollowUp).toBeNull();
    expect(track).not.toHaveBeenCalledWith(
      PROJECT_EVENTS.PROJECT_AI_FOLLOW_UP_SHOWN,
      expect.anything()
    );
  });

  it('answering drafts again with the parent and answer, and a retry re-sends them', () => {
    const { view } = asked();
    mockStart.mockClear();

    act(() =>
      view.result.current.flow.handleAnswerFollowUp({
        selected: ['Sales', 'Marketing'],
        text: ' 20 people ',
      })
    );

    const followUp = { parentParseId: 'parse-1', answer: 'Sales; Marketing\n20 people' };
    expect(mockStart).toHaveBeenLastCalledWith(expect.objectContaining({ followUp }));
    // The question stays until a brief lands, so a failed draft comes back to it.
    expect(view.result.current.flow.pendingFollowUp).toEqual(QUESTION);
    expect(view.result.current.flow.submittedAnswer).toEqual({
      selected: ['Sales', 'Marketing'],
      text: ' 20 people ',
    });
    expect(track).toHaveBeenCalledWith(PROJECT_EVENTS.PROJECT_AI_FOLLOW_UP_ANSWERED, {
      selected_count: 2,
      has_text: true,
    });

    act(() => view.result.current.flow.handleRetryGenerate());
    expect(mockStart).toHaveBeenLastCalledWith(expect.objectContaining({ followUp }));
  });

  it('after Edit, the next draft carries the parent with an empty answer', () => {
    const { view } = asked();
    mockStart.mockClear();

    act(() => view.result.current.flow.handleEditFollowUp());
    expect(view.result.current.flow.pendingFollowUp).toBeNull();
    expect(mockStart).not.toHaveBeenCalled();

    act(() => view.result.current.flow.handleDraftFromDescribe());
    expect(mockStart).toHaveBeenLastCalledWith(
      expect.objectContaining({ followUp: { parentParseId: 'parse-1', answer: '' } })
    );
  });

  function answeredAndDrafted(): ReturnType<typeof renderDescribe> {
    const harness = asked();
    act(() =>
      harness.view.result.current.flow.handleAnswerFollowUp({ selected: ['Sales'], text: '' })
    );
    act(() => captured.onSucceeded?.(PATCH));
    mockStart.mockClear();
    return harness;
  }

  it('redrafting after an answered draft re-sends the parent and answer', () => {
    const { view } = answeredAndDrafted();

    act(() =>
      view.result.current.setDraftState((prev) => ({ ...prev, describeText: 'Migrate to Sales' }))
    );
    act(() => view.result.current.flow.handleDraftFromDescribe());

    expect(mockStart).toHaveBeenCalledWith(
      expect.objectContaining({
        text: 'Migrate to Sales',
        followUp: { parentParseId: 'parse-1', answer: 'Sales' },
      })
    );
  });

  it('Edit after a failed answered draft drops the answer', () => {
    const { view } = asked();
    act(() => view.result.current.flow.handleAnswerFollowUp({ selected: ['Sales'], text: '' }));
    mockStart.mockClear();

    act(() => view.result.current.flow.handleEditFollowUp());
    act(() => view.result.current.flow.handleDraftFromDescribe());

    expect(mockStart).toHaveBeenCalledWith(
      expect.objectContaining({ followUp: { parentParseId: 'parse-1', answer: '' } })
    );
  });

  it('clearAiState drops the answer, so a later question starts unanswered', () => {
    const { view } = answeredAndDrafted();

    act(() => view.result.current.flow.clearAiState());
    act(() => captured.onNeedsDetail?.({ ...QUESTION, parseId: 'parse-2' }));
    act(() => view.result.current.flow.handleDraftFromDescribe());
    // Clearing the brief leaves the form filled, so the first draft over it is confirmed.
    act(() => view.result.current.flow.handleConfirmRegenerate());

    expect(mockStart).toHaveBeenCalledTimes(1);
    expect(mockStart).toHaveBeenCalledWith(
      expect.objectContaining({ followUp: { parentParseId: 'parse-2', answer: '' } })
    );
  });

  it.each(['clearAiState', 'restoreAiState'] as const)('%s forgets the question', (reset) => {
    const { view } = asked();
    mockStart.mockClear();
    mockCancel.mockClear();

    act(() => {
      if (reset === 'clearAiState') view.result.current.flow.clearAiState();
      else view.result.current.flow.restoreAiState(null);
    });
    expect(view.result.current.flow.pendingFollowUp).toBeNull();

    act(() => view.result.current.flow.handleDraftFromDescribe());
    expect(mockStart).toHaveBeenLastCalledWith(expect.objectContaining({ followUp: null }));
  });

  it('an Undo abandons whatever the replaced draft was generating', () => {
    const { view } = renderDescribe();
    mockCancel.mockClear();

    act(() => view.result.current.flow.restoreAiState(null));

    expect(mockCancel).toHaveBeenCalledTimes(1);
  });

  it('a brief landing retires the question and its answer', () => {
    const { view } = asked();
    act(() => view.result.current.flow.handleAnswerFollowUp({ selected: ['Sales'], text: '' }));

    act(() => captured.onSucceeded?.(PATCH));

    expect(view.result.current.flow.pendingFollowUp).toBeNull();
    expect(view.result.current.flow.submittedAnswer).toBeNull();
  });

  it('moves to the describe step when a question arrives, wherever the draft started', () => {
    const { setStep } = renderDescribe();

    act(() => captured.onNeedsDetail?.(QUESTION));

    expect(setStep).toHaveBeenLastCalledWith('describe');
  });

  it('a refused question is not re-sent: the answer travels in the text and nothing is asked', () => {
    const { view } = asked();
    act(() => view.result.current.flow.handleAnswerFollowUp({ selected: ['Sales'], text: '' }));
    generation.phase = 'failed';
    generation.startError = BRIEF_FOLLOW_UP_REJECTED_ERROR;
    view.rerender({ active: true });

    act(() => view.result.current.flow.handleRetryGenerate());

    expect(mockStart).toHaveBeenLastCalledWith({
      kind: 'requester',
      documents: [],
      text: 'Migrate from HubSpot\n\nSales',
      followUp: null,
      askFollowUp: false,
    });
  });

  it.each<[string, Partial<ProjectDraft>]>([
    ['a title', { title: 'Mine' }],
    ['a description', { descriptionHtml: '<p>Mine</p>' }],
    ['a tag', { tagIds: ['t1'] }],
    ['a product', { productIds: ['p1'] }],
    ['a timeline', { timeline: 'By June' }],
  ])('confirms before a first draft replaces %s written by hand', (_what, fields) => {
    const { view } = renderDescribe({ draft: { ...TYPED, ...fields } });

    act(() => view.result.current.flow.handleDraftFromDescribe());

    expect(mockStart).not.toHaveBeenCalled();
    expect(view.result.current.flow.regenerateConfirmOpen).toBe(true);
    expect(view.result.current.flow.confirmReplacesHandWritten).toBe(true);
    expect(view.result.current.draft.source).toBe('manual');

    act(() => view.result.current.flow.handleConfirmRegenerate());

    expect(mockStart).toHaveBeenCalledTimes(1);
    expect(view.result.current.draft.source).toBe('ai');
    expect(track).toHaveBeenCalledWith(PROJECT_EVENTS.PROJECT_AI_GENERATE_STARTED, {
      document_count: 0,
      is_regenerate: false,
    });
    expect(track).not.toHaveBeenCalledWith(
      PROJECT_EVENTS.PROJECT_AI_REGENERATE_CLICKED,
      expect.anything()
    );
  });

  it('asks before a regenerate on a reopened draft that has lost its snapshot', () => {
    const { view } = renderDescribe({
      draft: {
        ...TYPED,
        source: 'manual',
        title: 'Edited before the reload',
        briefRefine: initialBriefRefine({ facts: {}, deadline: null, quickQuestions: [] }),
      },
    });

    act(() => view.result.current.flow.handleRegenerateClick());

    expect(mockStart).not.toHaveBeenCalled();
    expect(view.result.current.flow.regenerateConfirmOpen).toBe(true);
    expect(view.result.current.flow.confirmReplacesHandWritten).toBe(false);

    act(() => view.result.current.flow.handleConfirmRegenerate());

    expect(view.result.current.draft.source).toBe('ai');

    expect(view.result.current.draft.source).toBe('ai');

    expect(mockStart).toHaveBeenCalledTimes(1);
    expect(track).toHaveBeenCalledWith(PROJECT_EVENTS.PROJECT_AI_GENERATE_STARTED, {
      document_count: 0,
      is_regenerate: true,
    });
  });

  it.each<[string, Partial<ProjectDraft>]>([
    [
      'the seeded product chips',
      { productIds: ['p1'], seededFrom: { text: null, productIds: ['p1'] } },
    ],
    ['a description that is the typed text', { descriptionHtml: '<p>Migrate from HubSpot</p>' }],
  ])('needs no confirm for %s', (_what, fields) => {
    const { view } = renderDescribe({ draft: { ...TYPED, ...fields } });

    act(() => view.result.current.flow.handleDraftFromDescribe());

    expect(mockStart).toHaveBeenCalledTimes(1);
  });

  it('raise mode takes no question and sends no typed text', () => {
    const { view } = renderDescribe({ mode: 'raise' });

    expect(captured.onNeedsDetail).toBeUndefined();
    act(() => view.result.current.flow.handleGenerateClick());
    expect(mockStart).toHaveBeenCalledWith(
      expect.objectContaining({ text: '', askFollowUp: false })
    );
  });

  it('the brief belongs to its text as well as its files', () => {
    const { view } = renderDescribe();
    act(() => view.result.current.flow.handleDraftFromDescribe());
    act(() => captured.onSucceeded?.(PATCH));
    expect(view.result.current.flow.hasBriefForCurrentSource).toBe(true);

    act(() =>
      view.result.current.setDraftState((prev) => ({ ...prev, describeText: 'Something new' }))
    );
    expect(view.result.current.flow.hasBriefForCurrentSource).toBe(false);
  });

  it('keeps the generation while typed text remains, and cancels once nothing does', () => {
    const { view } = renderDescribe({
      draft: { ...DRAFT_WITH_DOC, describeText: 'Migrate from HubSpot' },
    });
    mockCancel.mockClear();

    act(() => view.result.current.setDraftState((prev) => ({ ...prev, documents: [] })));
    expect(mockCancel).not.toHaveBeenCalled();

    act(() => view.result.current.setDraftState((prev) => ({ ...prev, describeText: '  ' })));
    expect(mockCancel).toHaveBeenCalled();
  });

  it('writing it yourself carries the typed text into an empty description', () => {
    const { view, setStep } = renderDescribe();

    act(() => view.result.current.flow.handleWriteItMyself());

    expect(view.result.current.draft.descriptionHtml).toBe('<p>Migrate from HubSpot</p>');
    expect(view.result.current.draft.source).toBe('manual');
    expect(setStep).toHaveBeenLastCalledWith('manual');
    expect(track).toHaveBeenCalledWith(PROJECT_EVENTS.PROJECT_ENTRY_SELECTED, {
      entry_point: 'home',
      method: 'manual',
    });
  });

  it('writing it yourself never overwrites a description', () => {
    const { view } = renderDescribe({ draft: { ...TYPED, descriptionHtml: '<p>Mine</p>' } });

    act(() => view.result.current.flow.handleWriteItMyself());

    expect(view.result.current.draft.descriptionHtml).toBe('<p>Mine</p>');
  });

  it('writing it yourself from the question carries the answer after the text, untracked', () => {
    const { view } = asked();
    vi.mocked(track).mockClear();

    act(() => view.result.current.flow.handleWriteItMyself('Sales only'));

    expect(view.result.current.draft.descriptionHtml).toBe(
      descriptionTextToHtml('Migrate from HubSpot\n\nSales only')
    );
    expect(view.result.current.draft.describeText).toBe(TYPED.describeText);
    expect(JSON.stringify(vi.mocked(track).mock.calls)).not.toContain('Sales only');
  });

  it('keeps the whole answer at the description cap, shortening the text', () => {
    const { view } = renderDescribe({
      draft: { ...TYPED, describeText: 'a'.repeat(MAX_PROJECT_DESCRIPTION_TEXT_LENGTH) },
    });

    act(() => view.result.current.flow.handleWriteItMyself('Sales only'));

    expect(view.result.current.draft.descriptionHtml).toBe(
      descriptionTextToHtml(`${'a'.repeat(MAX_PROJECT_DESCRIPTION_TEXT_LENGTH - 12)}\n\nSales only`)
    );
  });

  it.each<[ProjectBriefFailureReason, number]>([
    ['needs_detail', 0],
    ['unknown', 1],
  ])('a %s failure fires GENERATE_FAILED %i times', (reason, times) => {
    generation.phase = 'failed';
    generation.failureReason = reason;
    renderDescribe();

    const failures = vi
      .mocked(track)
      .mock.calls.filter(([event]) => event === PROJECT_EVENTS.PROJECT_AI_GENERATE_FAILED);
    expect(failures).toHaveLength(times);
  });
});
