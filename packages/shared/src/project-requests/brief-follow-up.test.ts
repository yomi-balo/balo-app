import { describe, it, expect } from 'vitest';
import {
  MAX_FOLLOW_UP_OPTION_LENGTH,
  MAX_FOLLOW_UP_OPTIONS,
  MAX_FOLLOW_UP_QUESTION_LENGTH,
  MIN_FOLLOW_UP_OPTIONS,
  PROJECT_BRIEF_FALLBACK_FOLLOW_UP_QUESTION,
  PROJECT_BRIEF_FOLLOW_UP_TOPICS,
  narrowProjectBriefFollowUp,
} from './brief-follow-up';
import { PROJECT_BRIEF_FAILURE_REASONS, isNothingToDraftFailure } from './brief-parse';

function valid(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    topic: 'current_tools',
    question: 'What do you use to track customers today?',
    options: ['Spreadsheets', 'Another CRM', 'Nothing yet'],
    allowMultiple: true,
    ...overrides,
  };
}

describe('PROJECT_BRIEF_FOLLOW_UP_TOPICS', () => {
  it('has unique keys and never offers budget', () => {
    const keys = PROJECT_BRIEF_FOLLOW_UP_TOPICS.map((topic) => topic.key);
    expect(new Set(keys).size).toBe(keys.length);
    for (const topic of PROJECT_BRIEF_FOLLOW_UP_TOPICS) {
      expect(topic.key).not.toMatch(/budget/i);
      expect(topic.promptLabel).not.toMatch(/budget|cost|price/i);
    }
  });
});

describe('needs_detail failure reason', () => {
  it('is a stored failure reason that is NOT nothing-to-draft (the answer starts a second draft)', () => {
    expect(PROJECT_BRIEF_FAILURE_REASONS).toContain('needs_detail');
    expect(isNothingToDraftFailure('needs_detail')).toBe(false);
  });
});

describe('PROJECT_BRIEF_FALLBACK_FOLLOW_UP_QUESTION', () => {
  it('itself fits the question cap', () => {
    expect(PROJECT_BRIEF_FALLBACK_FOLLOW_UP_QUESTION.length).toBeGreaterThan(0);
    expect(PROJECT_BRIEF_FALLBACK_FOLLOW_UP_QUESTION.length).toBeLessThanOrEqual(
      MAX_FOLLOW_UP_QUESTION_LENGTH
    );
  });
});

describe('narrowProjectBriefFollowUp — accepted', () => {
  it('returns the question unchanged when every bound holds', () => {
    expect(narrowProjectBriefFollowUp(valid())).toEqual({
      topic: 'current_tools',
      question: 'What do you use to track customers today?',
      options: ['Spreadsheets', 'Another CRM', 'Nothing yet'],
      allowMultiple: true,
    });
  });

  it.each(PROJECT_BRIEF_FOLLOW_UP_TOPICS.map((topic) => topic.key))('accepts topic %s', (key) => {
    expect(narrowProjectBriefFollowUp(valid({ topic: key }))?.topic).toBe(key);
  });

  it('returns a trimmed copy of the question and every option', () => {
    expect(
      narrowProjectBriefFollowUp(
        valid({ question: '  When do you need it?  ', options: ['  This month ', ' Later  '] })
      )
    ).toMatchObject({ question: 'When do you need it?', options: ['This month', 'Later'] });
  });

  it('keeps allowMultiple false for a single-choice question', () => {
    expect(narrowProjectBriefFollowUp(valid({ allowMultiple: false }))?.allowMultiple).toBe(false);
  });

  it('returns a new object, not the input', () => {
    const input = valid();
    const narrowed = narrowProjectBriefFollowUp(input);
    expect(narrowed).not.toBe(input);
    expect(narrowed?.options).not.toBe(input.options);
  });

  it('drops extra keys the model added', () => {
    expect(narrowProjectBriefFollowUp(valid({ rationale: 'because' }))).not.toHaveProperty(
      'rationale'
    );
  });

  it(`accepts a question of exactly ${MAX_FOLLOW_UP_QUESTION_LENGTH} characters`, () => {
    const question = 'q'.repeat(MAX_FOLLOW_UP_QUESTION_LENGTH);
    expect(narrowProjectBriefFollowUp(valid({ question }))?.question).toBe(question);
  });

  it(`accepts an option of exactly ${MAX_FOLLOW_UP_OPTION_LENGTH} characters`, () => {
    const option = 'o'.repeat(MAX_FOLLOW_UP_OPTION_LENGTH);
    expect(narrowProjectBriefFollowUp(valid({ options: [option, 'Short'] }))?.options).toEqual([
      option,
      'Short',
    ]);
  });

  it(`accepts exactly ${MIN_FOLLOW_UP_OPTIONS} and exactly ${MAX_FOLLOW_UP_OPTIONS} options`, () => {
    expect(narrowProjectBriefFollowUp(valid({ options: ['A', 'B'] }))?.options).toHaveLength(
      MIN_FOLLOW_UP_OPTIONS
    );
    expect(
      narrowProjectBriefFollowUp(valid({ options: ['A', 'B', 'C', 'D'] }))?.options
    ).toHaveLength(MAX_FOLLOW_UP_OPTIONS);
  });

  it('drops a "Something else" or "Other" option the model wrote, ignoring case and padding', () => {
    expect(
      narrowProjectBriefFollowUp(
        valid({ options: ['Sales', 'Service', '  Something Else ', 'OTHER'] })
      )?.options
    ).toEqual(['Sales', 'Service']);
  });

  it('counts options AFTER dropping the app-owned ones, so five raw entries can still pass', () => {
    expect(
      narrowProjectBriefFollowUp(valid({ options: ['A', 'B', 'C', 'D', 'Other'] }))?.options
    ).toEqual(['A', 'B', 'C', 'D']);
  });
});

describe('narrowProjectBriefFollowUp — rejected (the fallback question is asked instead)', () => {
  it.each([null, undefined, 'question', 42, true, []])('rejects a non-object: %j', (value) => {
    expect(narrowProjectBriefFollowUp(value)).toBeNull();
  });

  it.each(['budget', '', 'CURRENT_TOOLS', 7, undefined])('rejects topic %j', (topic) => {
    expect(narrowProjectBriefFollowUp(valid({ topic }))).toBeNull();
  });

  it.each(['', '   ', 42, undefined])('rejects question %j', (question) => {
    expect(narrowProjectBriefFollowUp(valid({ question }))).toBeNull();
  });

  it(`rejects a question of ${MAX_FOLLOW_UP_QUESTION_LENGTH + 1} characters after trimming`, () => {
    expect(
      narrowProjectBriefFollowUp(
        valid({ question: ` ${'q'.repeat(MAX_FOLLOW_UP_QUESTION_LENGTH + 1)} ` })
      )
    ).toBeNull();
  });

  it('rejects options that are not an array', () => {
    expect(narrowProjectBriefFollowUp(valid({ options: 'Sales, Service' }))).toBeNull();
    expect(narrowProjectBriefFollowUp(valid({ options: undefined }))).toBeNull();
  });

  it('rejects a non-string option', () => {
    expect(narrowProjectBriefFollowUp(valid({ options: ['Sales', 3, 'Service'] }))).toBeNull();
  });

  it('rejects an option that is blank after trimming', () => {
    expect(narrowProjectBriefFollowUp(valid({ options: ['Sales', '  ', 'Service'] }))).toBeNull();
  });

  it(`rejects an option of ${MAX_FOLLOW_UP_OPTION_LENGTH + 1} characters`, () => {
    expect(
      narrowProjectBriefFollowUp(
        valid({ options: ['Sales', 'o'.repeat(MAX_FOLLOW_UP_OPTION_LENGTH + 1)] })
      )
    ).toBeNull();
  });

  it('rejects options that differ only by case or padding', () => {
    expect(
      narrowProjectBriefFollowUp(valid({ options: ['Sales', 'Service', ' sales '] }))
    ).toBeNull();
  });

  it(`rejects fewer than ${MIN_FOLLOW_UP_OPTIONS} options`, () => {
    expect(narrowProjectBriefFollowUp(valid({ options: [] }))).toBeNull();
    expect(narrowProjectBriefFollowUp(valid({ options: ['Only one'] }))).toBeNull();
  });

  it('rejects when dropping "Something else" leaves fewer than the minimum', () => {
    expect(narrowProjectBriefFollowUp(valid({ options: ['Sales', 'Something else'] }))).toBeNull();
  });

  it(`rejects more than ${MAX_FOLLOW_UP_OPTIONS} options`, () => {
    expect(narrowProjectBriefFollowUp(valid({ options: ['A', 'B', 'C', 'D', 'E'] }))).toBeNull();
  });

  it.each(['true', 1, null, undefined])('rejects allowMultiple %j', (allowMultiple) => {
    expect(narrowProjectBriefFollowUp(valid({ allowMultiple }))).toBeNull();
  });
});
