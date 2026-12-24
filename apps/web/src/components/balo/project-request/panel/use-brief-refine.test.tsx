import { describe, it, expect, vi, beforeEach } from 'vitest';
import { useCallback, useState } from 'react';
import { renderHook, act } from '@testing-library/react';
import { track, PROJECT_EVENTS } from '@/lib/analytics';
import type { ProjectBriefParseFacts } from '@balo/shared/project-requests';
import type { ProductTaxonomy } from '@/lib/search/taxonomy';

const { mockStartBrief } = vi.hoisted(() => ({ mockStartBrief: vi.fn() }));
vi.mock('@/lib/project-request/actions/start-project-brief-parse', () => ({
  startProjectBriefParseAction: mockStartBrief,
}));

import { initialBriefRefine } from './brief-refine';
import { useBriefRefine } from './use-brief-refine';
import type { ProjectDraft, SetProjectDraftField } from './use-project-draft';

const mockTrack = vi.mocked(track);

const DRAFT: ProjectDraft = {
  routing: 'match',
  describeText: '',
  title: 'Lead routing rebuild',
  descriptionHtml: '<p>Rebuild lead routing in Flow.</p>',
  tagIds: [],
  productIds: [],
  documents: [],
  sharedDocumentKeys: [],
  manualDocumentKeys: [],
  budgetMinCents: null,
  budgetMaxCents: null,
  timeline: 'Before 1 July 2027',
  caseFileSelections: {},
  caseBriefSnapshot: null,
  source: 'ai',
  seededFrom: null,
  briefRefine: initialBriefRefine({
    facts: {
      salesforce_status: { value: 'in_use', basis: 'assumed' },
      deadline: { basis: 'assumed' },
    },
    deadline: null,
    quickQuestions: ['user_count', 'records_to_move'],
  } satisfies ProjectBriefParseFacts),
};

const NO_TAGS: ProductTaxonomy = { groups: [] };
const MIGRATION_TAGS: ProductTaxonomy = {
  groups: [
    {
      id: 'g',
      name: 'Foundational',
      items: [{ id: 't1', name: 'Data Migration', slug: 'data-migration-data-cleanup' }],
    },
  ],
};

function setup(options: { active?: boolean; draft?: ProjectDraft; tags?: ProductTaxonomy } = {}) {
  const view = renderHook(
    ({ active }: { active: boolean }) => {
      const [draft, setDraft] = useState(options.draft ?? DRAFT);
      const setField = useCallback<SetProjectDraftField>((key, value) => {
        setDraft((prev) => ({
          ...prev,
          [key]: typeof value === 'function' ? value(prev[key]) : value,
        }));
      }, []);
      return {
        draft,
        refine: useBriefRefine({
          draft,
          setField,
          tagTaxonomy: options.tags ?? NO_TAGS,
          active,
        }),
      };
    },
    { initialProps: { active: options.active ?? true } }
  );
  return view;
}

function eventsOf(name: string): unknown[] {
  return mockTrack.mock.calls.filter(([event]) => event === name).map(([, props]) => props);
}

describe('useBriefRefine', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('picking the assumed value confirms it and fires the change event with exact props', () => {
    const { result } = setup();
    act(() => result.current.refine.onPickFact('salesforce_status', 'in_use'));

    expect(result.current.draft.briefRefine?.facts.salesforce_status).toEqual({
      value: 'in_use',
      basis: 'confirmed',
    });
    expect(eventsOf(PROJECT_EVENTS.PROJECT_BRIEF_FACT_CHANGED)).toEqual([
      { fact: 'salesforce_status', previous_basis: 'assumed', same_value: true },
    ]);
  });

  it('reports a fact with no value as missing, and a different value as changed', () => {
    const { result } = setup();
    act(() => result.current.refine.onPickFact('user_count', '10_to_50'));
    expect(eventsOf(PROJECT_EVENTS.PROJECT_BRIEF_FACT_CHANGED)).toEqual([
      { fact: 'user_count', previous_basis: 'missing', same_value: false },
    ]);
  });

  it('never sends a value, a quote or any text, and never starts a new draft', () => {
    const { result } = setup();
    act(() => result.current.refine.onPickFact('user_count', '10_to_50'));
    act(() => result.current.refine.onSetDeadline('End of Q3'));
    const serialised = JSON.stringify(mockTrack.mock.calls);
    expect(serialised).not.toContain('10_to_50');
    expect(serialised).not.toContain('End of Q3');
    expect(mockStartBrief).not.toHaveBeenCalled();
  });

  it('answering the deadline saves its text as the timeline', () => {
    const { result } = setup();
    act(() => result.current.refine.onSetDeadline('  End of Q3 '));
    expect(result.current.draft.timeline).toBe('End of Q3');
    expect(result.current.draft.briefRefine?.facts.deadline).toEqual({ basis: 'confirmed' });
    expect(eventsOf(PROJECT_EVENTS.PROJECT_BRIEF_FACT_CHANGED)).toEqual([
      { fact: 'deadline', previous_basis: 'assumed', same_value: false },
    ]);
  });

  it('typing the timeline on the form confirms the deadline without an event per keystroke', () => {
    const { result } = setup();
    act(() => result.current.refine.onTimelineTyped('Mid-year'));
    expect(result.current.draft.timeline).toBe('Mid-year');
    expect(result.current.draft.briefRefine?.facts.deadline).toEqual({ basis: 'confirmed' });
    act(() => result.current.refine.onTimelineTyped(''));
    expect(result.current.draft.timeline).toBeNull();
    expect(eventsOf(PROJECT_EVENTS.PROJECT_BRIEF_FACT_CHANGED)).toEqual([]);
  });

  it('shows each question once, fires shown once per key and answers it from the card', () => {
    const { result } = setup();
    expect(result.current.refine.question).toBe('user_count');
    expect(eventsOf(PROJECT_EVENTS.PROJECT_QUICK_QUESTION_SHOWN)).toEqual([{ fact: 'user_count' }]);

    act(() => result.current.refine.onAnswerQuestion('under_10'));
    expect(eventsOf(PROJECT_EVENTS.PROJECT_QUICK_QUESTION_ANSWERED)).toEqual([
      { fact: 'user_count' },
    ]);
    // Records to move does not apply to a brief with no migration tag, so nothing is left.
    expect(result.current.refine.question).toBeNull();
    expect(result.current.refine.questionsDone).toBe(true);
    expect(eventsOf(PROJECT_EVENTS.PROJECT_QUICK_QUESTION_SHOWN)).toEqual([{ fact: 'user_count' }]);
  });

  it('asks the records question for a migration, after the first, and skip drops it for good', () => {
    const { result } = setup({ tags: MIGRATION_TAGS, draft: { ...DRAFT, tagIds: ['t1'] } });
    act(() => result.current.refine.onSkipQuestion());
    expect(eventsOf(PROJECT_EVENTS.PROJECT_QUICK_QUESTION_SKIPPED)).toEqual([
      { fact: 'user_count' },
    ]);
    expect(result.current.draft.briefRefine?.skipped).toEqual(['user_count']);
    expect(result.current.refine.question).toBe('records_to_move');
    act(() => result.current.refine.onSkipQuestion());
    expect(result.current.refine.question).toBeNull();
    expect(result.current.refine.questionsDone).toBe(true);
  });

  it('asks nothing while the refine step is not on screen', () => {
    const { result, rerender } = setup({ active: false });
    expect(result.current.refine.question).toBeNull();
    expect(eventsOf(PROJECT_EVENTS.PROJECT_QUICK_QUESTION_SHOWN)).toEqual([]);
    rerender({ active: true });
    expect(result.current.refine.question).toBe('user_count');
  });

  it('keeps the row Send asked to open until the step is left', () => {
    const { result, rerender } = setup({ active: false });
    // Send's Change sets the row and the step in one event, so refine mounts with it set.
    act(() => {
      result.current.refine.requestArrivalFact('deadline');
      rerender({ active: true });
    });
    expect(result.current.refine.arrivalFact).toBe('deadline');
    rerender({ active: false });
    expect(result.current.refine.arrivalFact).toBeNull();
  });

  it('counts the facts for the submit analytics', () => {
    const { result } = setup();
    expect(result.current.refine.counts).toEqual({ assumed: 2, confirmed: 0, missing: 1 });
    act(() => result.current.refine.onPickFact('user_count', 'under_10'));
    expect(result.current.refine.counts).toEqual({ assumed: 2, confirmed: 1, missing: 0 });
  });

  it('falls back to the defaults for an AI draft with no refine state yet', () => {
    const { result } = setup({ draft: { ...DRAFT, briefRefine: null } });
    expect(result.current.refine.refine.facts.salesforce_status).toEqual({
      value: 'in_use',
      basis: 'assumed',
    });
  });
});
