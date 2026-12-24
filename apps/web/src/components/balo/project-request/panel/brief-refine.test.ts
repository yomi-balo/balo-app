import { describe, it, expect } from 'vitest';
import type {
  ProjectBriefDeadlineReading,
  ProjectBriefParseFacts,
} from '@balo/shared/project-requests';
import {
  briefFactCounts,
  confirmDeadline,
  confirmFact,
  currentQuestion,
  deadlineTimelineText,
  factOptions,
  factValueLabel,
  initialBriefRefine,
  mergeOnGenerate,
  readBriefRefine,
  recordsToMoveVisible,
  skipQuestion,
  submittedBriefFacts,
  type BriefRefineDraft,
} from './brief-refine';

const READING: ProjectBriefDeadlineReading = {
  date: '2027-07-01',
  noFixedDate: false,
  quote: 'new financial year',
  basis: 'assumed',
};

const PARSE: ProjectBriefParseFacts = {
  facts: {
    salesforce_status: { value: 'in_use', basis: 'assumed' },
    deadline: { basis: 'assumed' },
  },
  deadline: READING,
  quickQuestions: ['user_count', 'records_to_move'],
};

function draftWith(overrides: Partial<BriefRefineDraft> = {}): BriefRefineDraft {
  return { ...initialBriefRefine(PARSE), ...overrides };
}

describe('deadlineTimelineText', () => {
  it.each<[string, ProjectBriefDeadlineReading | null, string | null]>([
    ['a date', READING, 'Before 1 July 2027'],
    [
      'no fixed date',
      { date: null, noFixedDate: true, quote: null, basis: 'stated' },
      'No fixed date',
    ],
    [
      'only the client words',
      { date: null, noFixedDate: false, quote: 'by Christmas', basis: 'stated' },
      'by Christmas',
    ],
    ['no reading', null, null],
  ])('reads %s', (_label, reading, expected) => {
    expect(deadlineTimelineText(reading)).toBe(expected);
  });
});

describe('mergeOnGenerate', () => {
  it('keeps a confirmed fact and replaces an assumed one with the new draft', () => {
    const prev = draftWith({
      facts: {
        salesforce_status: { value: 'not_yet', basis: 'confirmed' },
        user_count: { value: 'under_10', basis: 'confirmed' },
      },
    });
    const { briefRefine } = mergeOnGenerate(prev, PARSE, null);
    expect(briefRefine.facts.salesforce_status).toEqual({ value: 'not_yet', basis: 'confirmed' });
    expect(briefRefine.facts.user_count).toEqual({ value: 'under_10', basis: 'confirmed' });
    expect(briefRefine.facts.deadline).toEqual({ basis: 'assumed' });
  });

  it('replaces an assumed fact with what the new draft says', () => {
    const prev = draftWith();
    const parse: ProjectBriefParseFacts = {
      facts: { salesforce_status: { value: 'not_yet', basis: 'stated' } },
      deadline: null,
      quickQuestions: [],
    };
    const { briefRefine } = mergeOnGenerate(prev, parse, null);
    expect(briefRefine.facts.salesforce_status).toEqual({ value: 'not_yet', basis: 'stated' });
  });

  it('never queues a skipped or confirmed question again', () => {
    const prev = draftWith({
      skipped: ['user_count'],
      facts: { records_to_move: { value: 'over_50k', basis: 'confirmed' } },
    });
    const { briefRefine } = mergeOnGenerate(prev, PARSE, null);
    expect(briefRefine.questions).toEqual([]);
    expect(briefRefine.skipped).toEqual(['user_count']);
  });

  it('keeps the timeline of a confirmed deadline and takes the new reading otherwise', () => {
    const confirmed = draftWith({ facts: { deadline: { basis: 'confirmed' } } });
    expect(mergeOnGenerate(confirmed, PARSE, 'End of Q3').timeline).toBe('End of Q3');
    expect(mergeOnGenerate(draftWith(), PARSE, 'End of Q3').timeline).toBe('Before 1 July 2027');
    expect(mergeOnGenerate(null, { ...PARSE, deadline: null }, 'End of Q3').timeline).toBeNull();
  });

  it('flags a confirmed answer that the new draft states differently', () => {
    const prev = draftWith({
      facts: {
        user_count: { value: 'over_200', basis: 'confirmed' },
        salesforce_status: { value: 'in_use', basis: 'confirmed' },
      },
    });
    const parse: ProjectBriefParseFacts = {
      facts: {
        user_count: { value: 'under_10', basis: 'stated' },
        salesforce_status: { value: 'in_use', basis: 'stated' },
      },
      deadline: null,
      quickQuestions: [],
    };
    expect(mergeOnGenerate(prev, parse, null).briefRefine.staleStated).toEqual(['user_count']);
  });

  it('starts from nothing when there was no earlier refine state', () => {
    const { briefRefine } = mergeOnGenerate(null, PARSE, null);
    expect(briefRefine.questions).toEqual(['user_count', 'records_to_move']);
    expect(briefRefine.staleStated).toEqual([]);
  });

  it('clears the stale-description flags', () => {
    const prev = draftWith({ staleStated: ['user_count'] });
    expect(mergeOnGenerate(prev, PARSE, null).briefRefine.staleStated).toEqual([]);
  });
});

describe('mergeOnGenerate: two questions per request', () => {
  const TWO = { ...PARSE, quickQuestions: ['user_count', 'deadline'] as const };

  it('counts what a first draft queued', () => {
    expect(
      initialBriefRefine({ ...PARSE, quickQuestions: [...TWO.quickQuestions] }).questionsShown
    ).toBe(2);
  });

  it('asks nothing new when a regenerate follows two questions', () => {
    const first = initialBriefRefine({ ...PARSE, quickQuestions: [...TWO.quickQuestions] });
    const { briefRefine } = mergeOnGenerate(
      first,
      { ...PARSE, quickQuestions: ['records_to_move'] },
      null
    );
    expect(briefRefine.questions).toEqual([]);
    expect(briefRefine.questionsShown).toBe(2);
  });

  it('asks one more after a single question, and no more than that', () => {
    const first = initialBriefRefine({ ...PARSE, quickQuestions: ['user_count'] });
    const { briefRefine } = mergeOnGenerate(
      first,
      { ...PARSE, quickQuestions: ['deadline', 'records_to_move'] },
      null
    );
    expect(briefRefine.questions).toEqual(['deadline']);
    expect(briefRefine.questionsShown).toBe(2);
  });

  it('reads an old stored draft without a count as the questions it skipped', () => {
    const read = readBriefRefine({
      facts: {},
      deadline: null,
      questions: [],
      skipped: ['user_count'],
      staleStated: [],
    });
    expect(read?.questionsShown).toBe(1);
  });
});

describe('confirmFact', () => {
  it('confirms the assumed value and reports the same value', () => {
    const result = confirmFact(draftWith(), 'salesforce_status', 'in_use');
    expect(result.next.facts.salesforce_status).toEqual({ value: 'in_use', basis: 'confirmed' });
    expect(result.previousBasis).toBe('assumed');
    expect(result.sameValue).toBe(true);
  });

  it('reports a fact with no value as missing, and takes it off the queue', () => {
    const result = confirmFact(draftWith(), 'user_count', '10_to_50');
    expect(result.previousBasis).toBe('missing');
    expect(result.sameValue).toBe(false);
    expect(result.next.questions).toEqual(['records_to_move']);
  });

  it('flags the description only when a stated fact changes to a different value', () => {
    const stated = draftWith({ facts: { user_count: { value: 'under_10', basis: 'stated' } } });
    expect(confirmFact(stated, 'user_count', '10_to_50').next.staleStated).toEqual(['user_count']);
    expect(confirmFact(stated, 'user_count', 'under_10').next.staleStated).toEqual([]);
    expect(confirmFact(draftWith(), 'salesforce_status', 'not_yet').next.staleStated).toEqual([]);
  });

  it('changes nothing for a code outside the choices', () => {
    const draft = draftWith();
    expect(confirmFact(draft, 'user_count', 'a-lot').next).toBe(draft);
  });
});

describe('confirmDeadline', () => {
  it('confirms the deadline and hands back the timeline text', () => {
    const result = confirmDeadline(draftWith(), 'Before 1 July 2027', '  End of Q3 ');
    expect(result.timeline).toBe('End of Q3');
    expect(result.next.facts.deadline).toEqual({ basis: 'confirmed' });
    expect(result.previousBasis).toBe('assumed');
    expect(result.sameValue).toBe(false);
  });

  it('reports the suggested date picked again as the same value', () => {
    expect(confirmDeadline(draftWith(), 'Before 1 July 2027', 'Before 1 July 2027').sameValue).toBe(
      true
    );
  });
});

describe('quick questions', () => {
  it('skips the head for good', () => {
    const next = skipQuestion(draftWith({ questions: ['user_count', 'deadline'] }), 'user_count');
    expect(next.questions).toEqual(['deadline']);
    expect(next.skipped).toEqual(['user_count']);
  });

  it('shows the first queued question whose fact is missing', () => {
    expect(currentQuestion(draftWith(), true)).toBe('user_count');
    const answered = draftWith({
      facts: { user_count: { value: 'under_10', basis: 'confirmed' } },
    });
    expect(currentQuestion(answered, true)).toBe('records_to_move');
  });

  it('drops a records question that does not apply, without showing it', () => {
    expect(currentQuestion(draftWith({ questions: ['records_to_move'] }), false)).toBeNull();
  });
});

describe('recordsToMoveVisible', () => {
  const slugs = { t1: 'data-migration-data-cleanup', t2: 'new-salesforce-implementation' };

  it('shows for a migration tag, or once the fact has a value', () => {
    expect(recordsToMoveVisible(['t1'], slugs, {})).toBe(true);
    expect(recordsToMoveVisible(['t2'], slugs, {})).toBe(false);
    expect(
      recordsToMoveVisible(['t2'], slugs, {
        records_to_move: { value: 'over_50k', basis: 'stated' },
      })
    ).toBe(true);
  });
});

describe('briefFactCounts', () => {
  it('counts the visible facts, with records hidden and no deadline given', () => {
    expect(briefFactCounts(draftWith(), null, false)).toEqual({
      assumed: 1,
      confirmed: 0,
      missing: 2,
    });
  });

  it('counts a given deadline by its basis and the hidden records fact not at all', () => {
    expect(briefFactCounts(draftWith(), 'Before 1 July 2027', true)).toEqual({
      assumed: 2,
      confirmed: 0,
      missing: 2,
    });
  });
});

describe('submittedBriefFacts', () => {
  it('omits the deadline when the timeline is empty', () => {
    expect(submittedBriefFacts(draftWith(), null)).toEqual({
      salesforce_status: { value: 'in_use', basis: 'assumed' },
    });
  });

  it('keeps the deadline basis when there is a timeline', () => {
    expect(submittedBriefFacts(draftWith(), 'Before 1 July 2027')).toMatchObject({
      deadline: { basis: 'assumed' },
    });
  });

  it('is null when nothing has a value', () => {
    expect(
      submittedBriefFacts(draftWith({ facts: { deadline: { basis: 'assumed' } } }), null)
    ).toBe(null);
  });
});

describe('factOptions and factValueLabel', () => {
  it('offers the suggested date and No fixed date for the deadline', () => {
    expect(factOptions('deadline', READING).map((o) => o.label)).toEqual([
      'Before 1 July 2027',
      'No fixed date',
    ]);
    expect(factOptions('deadline', null).map((o) => o.label)).toEqual(['No fixed date']);
  });

  it('offers the shared choices for a choice fact and reads a stored code back as its label', () => {
    expect(factOptions('user_count', null).map((o) => o.label)).toContain('51 to 200');
    expect(factValueLabel(draftWith(), 'salesforce_status', null)).toBe('Already in use');
    expect(factValueLabel(draftWith(), 'user_count', null)).toBeNull();
    expect(factValueLabel(draftWith(), 'deadline', 'End of Q3')).toBe('End of Q3');
  });
});

describe('readBriefRefine', () => {
  it('reads a stored value back and drops what is malformed', () => {
    const stored = JSON.parse(
      JSON.stringify({
        ...draftWith({ skipped: ['deadline'], staleStated: ['user_count'] }),
        questions: ['user_count', 'bogus'],
      })
    );
    const read = readBriefRefine(stored);
    expect(read?.facts.salesforce_status?.basis).toBe('assumed');
    expect(read?.questions).toEqual(['user_count']);
    expect(read?.skipped).toEqual(['deadline']);
    expect(read?.staleStated).toEqual(['user_count']);
  });

  it('reads anything that is not an object as no refine state', () => {
    expect(readBriefRefine('x')).toBeNull();
    expect(readBriefRefine(null)).toBeNull();
    expect(readBriefRefine([])).toBeNull();
  });
});
