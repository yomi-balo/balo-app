import { describe, expect, it } from 'vitest';

import {
  briefFactChoiceLabel,
  isMigrationBrief,
  MAX_QUICK_QUESTIONS,
  MIGRATION_PROJECT_TAG_SLUGS,
  narrowModelBriefFacts,
  narrowStoredBriefFacts,
  narrowStoredBriefParseFacts,
  PROJECT_BRIEF_FACT_CHOICES,
  projectBriefFactsSchema,
} from './brief-facts';

const TODAY = '2026-12-24';
const SOURCE = 'We need this live by the end of March for the sales team.';

function narrow(
  facts: readonly unknown[],
  quickQuestions: readonly unknown[] = [],
  typedTexts: readonly (string | null)[] = [SOURCE, null]
): ReturnType<typeof narrowModelBriefFacts> {
  return narrowModelBriefFacts({ facts, quickQuestions }, { typedTexts, today: TODAY });
}

function deadlineFact(
  value: string,
  basis = 'assumed',
  quote = ''
): { key: string; value: string; basis: string; quote: string } {
  return { key: 'deadline', value, basis, quote };
}

describe('narrowModelBriefFacts', () => {
  it('keeps a stated choice fact and never adds the Salesforce default', () => {
    const result = narrow([
      { key: 'salesforce_status', value: 'not_yet', basis: 'stated', quote: '' },
    ]);
    expect(result.facts).toEqual({ salesforce_status: { value: 'not_yet', basis: 'stated' } });
  });

  it('stores nothing the model did not say', () => {
    expect(narrow([]).facts).toEqual({});
  });

  it('drops an assumed or confirmed basis on a choice fact', () => {
    const result = narrow([
      { key: 'user_count', value: 'under_10', basis: 'assumed', quote: '' },
      { key: 'records_to_move', value: 'over_50k', basis: 'confirmed', quote: '' },
    ]);
    expect(result.facts).toEqual({});
  });

  it('drops an unknown key, an unknown value without throwing, and keeps the first valid duplicate', () => {
    const result = narrow([
      'junk',
      null,
      { key: 'budget', value: 'high', basis: 'stated', quote: '' },
      { key: 'user_count', value: 'a million', basis: 'stated', quote: '' },
      { key: 'user_count', value: 'under_10', basis: 'stated', quote: '' },
      { key: 'user_count', value: 'over_200', basis: 'stated', quote: '' },
    ]);
    expect(result.facts).toEqual({ user_count: { value: 'under_10', basis: 'stated' } });
  });

  it('keeps a real future date with a verbatim quote', () => {
    const result = narrow([deadlineFact('2027-03-31', 'assumed', 'end of March')]);
    expect(result.deadline).toEqual({
      date: '2027-03-31',
      noFixedDate: false,
      quote: 'end of March',
      basis: 'assumed',
    });
    expect(result.facts.deadline).toEqual({ basis: 'assumed' });
  });

  it('accepts today and a date exactly five years out', () => {
    expect(narrow([deadlineFact(TODAY, 'stated')]).deadline?.date).toBe(TODAY);
    expect(narrow([deadlineFact('2031-12-24', 'stated')]).deadline?.date).toBe('2031-12-24');
  });

  it.each(['2026-12-23', '2031-12-25', '2027-02-30', '31/03/2027', 'soon', '2027-3-1'])(
    'drops the deadline for %s',
    (value) => {
      const result = narrow([deadlineFact(value)]);
      expect(result.deadline).toBeNull();
      expect(result.facts.deadline).toBeUndefined();
    }
  );

  it('keeps the date and drops a quote that is not verbatim', () => {
    const result = narrow([deadlineFact('2027-03-31', 'assumed', 'by the end of march')]);
    expect(result.deadline).toEqual({
      date: '2027-03-31',
      noFixedDate: false,
      quote: null,
      basis: 'assumed',
    });
  });

  it('drops a quote shorter than 3 or longer than 80 characters', () => {
    const long = 'a'.repeat(81);
    expect(narrow([deadlineFact('2027-03-31', 'assumed', 'by')]).deadline?.quote).toBeNull();
    expect(
      narrow([deadlineFact('2027-03-31', 'assumed', long)], [], [long]).deadline?.quote
    ).toBeNull();
  });

  it('accepts a quote found only in the follow-up answer, whitespace collapsed', () => {
    const result = narrow(
      [deadlineFact('2027-03-31', 'assumed', 'end   of March')],
      [],
      ['nothing here', 'We want it by the end of\nMarch']
    );
    expect(result.deadline?.quote).toBe('end of March');
  });

  it('reads a no-country phrase as no date with the client words kept', () => {
    const result = narrow([deadlineFact('', 'stated', 'end of March')]);
    expect(result.deadline).toEqual({
      date: null,
      noFixedDate: false,
      quote: 'end of March',
      basis: 'stated',
    });
  });

  it('drops an empty deadline with no verbatim quote', () => {
    expect(narrow([deadlineFact('', 'stated', 'invented words')]).deadline).toBeNull();
  });

  it('reads no_fixed_date only when stated', () => {
    expect(narrow([deadlineFact('no_fixed_date', 'stated')]).deadline).toEqual({
      date: null,
      noFixedDate: true,
      quote: null,
      basis: 'stated',
    });
    expect(narrow([deadlineFact('no_fixed_date', 'assumed')]).deadline).toBeNull();
  });

  it('caps quick questions at two, in order', () => {
    expect(MAX_QUICK_QUESTIONS).toBe(2);
    expect(narrow([], ['deadline', 'user_count', 'records_to_move']).quickQuestions).toEqual([
      'deadline',
      'user_count',
    ]);
  });

  it('drops a question whose fact is present, stated or assumed', () => {
    const result = narrow(
      [
        { key: 'user_count', value: 'under_10', basis: 'stated', quote: '' },
        deadlineFact('2027-03-31', 'assumed', 'end of March'),
      ],
      ['deadline', 'user_count', 'records_to_move']
    );
    expect(result.quickQuestions).toEqual(['records_to_move']);
  });

  it('drops unknown and duplicate question keys', () => {
    expect(
      narrow([], ['budget', 'user_count', 'user_count', 7, 'salesforce_status']).quickQuestions
    ).toEqual(['user_count']);
  });
});

describe('narrowStoredBriefParseFacts', () => {
  it('defaults Salesforce to already in use, assumed, for a row without facts', () => {
    expect(narrowStoredBriefParseFacts(undefined)).toEqual({
      facts: { salesforce_status: { value: 'in_use', basis: 'assumed' } },
      deadline: null,
      quickQuestions: [],
    });
    expect(narrowStoredBriefParseFacts({ facts: {} }).facts.salesforce_status).toEqual({
      value: 'in_use',
      basis: 'assumed',
    });
  });

  it('keeps a stated Salesforce answer and does not apply the default', () => {
    const stored = narrowStoredBriefParseFacts({
      facts: { salesforce_status: { value: 'not_yet', basis: 'stated' } },
    });
    expect(stored.facts.salesforce_status).toEqual({ value: 'not_yet', basis: 'stated' });
  });

  it('round-trips what the worker wrote', () => {
    const written = narrow(
      [deadlineFact('2027-03-31', 'assumed', 'end of March')],
      ['user_count', 'records_to_move']
    );
    const read = narrowStoredBriefParseFacts(JSON.parse(JSON.stringify(written)));
    expect(read.deadline).toEqual(written.deadline);
    expect(read.quickQuestions).toEqual(['user_count', 'records_to_move']);
    expect(read.facts.deadline).toEqual({ basis: 'assumed' });
  });

  it('drops a stored question whose fact is present and a malformed deadline', () => {
    const read = narrowStoredBriefParseFacts({
      facts: { user_count: { value: 'under_10', basis: 'stated' } },
      deadline: { date: 'nope', noFixedDate: false, quote: null, basis: 'stated' },
      quickQuestions: ['user_count', 'deadline', 'deadline'],
    });
    expect(read.deadline).toBeNull();
    expect(read.quickQuestions).toEqual(['deadline']);
  });

  it('tolerates junk of any type', () => {
    for (const junk of [null, 'x', 4, [], { facts: 'x', quickQuestions: 'x', deadline: 3 }]) {
      expect(narrowStoredBriefParseFacts(junk).quickQuestions).toEqual([]);
    }
  });
});

describe('narrowStoredBriefFacts', () => {
  it('keeps well-formed entries, drops the rest, adds no defaults', () => {
    expect(
      narrowStoredBriefFacts({
        deadline: { basis: 'confirmed' },
        user_count: { value: '10_to_50', basis: 'assumed' },
        records_to_move: { value: 'huge', basis: 'stated' },
        salesforce_status: { value: 'in_use', basis: 'maybe' },
        extra: 1,
      })
    ).toEqual({
      deadline: { basis: 'confirmed' },
      user_count: { value: '10_to_50', basis: 'assumed' },
    });
  });

  it('is empty for null and non-objects', () => {
    expect(narrowStoredBriefFacts(null)).toEqual({});
    expect(narrowStoredBriefFacts('x')).toEqual({});
  });
});

describe('projectBriefFactsSchema', () => {
  it('accepts the empty object and valid facts', () => {
    expect(projectBriefFactsSchema.safeParse({}).success).toBe(true);
    expect(
      projectBriefFactsSchema.safeParse({
        deadline: { basis: 'assumed' },
        salesforce_status: { value: 'in_use', basis: 'assumed' },
        user_count: { value: 'over_200', basis: 'confirmed' },
        records_to_move: { value: 'under_10k', basis: 'stated' },
      }).success
    ).toBe(true);
  });

  it('refuses an unknown key, an unknown value and extra properties', () => {
    expect(projectBriefFactsSchema.safeParse({ budget: { basis: 'stated' } }).success).toBe(false);
    expect(
      projectBriefFactsSchema.safeParse({ user_count: { value: 'lots', basis: 'stated' } }).success
    ).toBe(false);
    expect(
      projectBriefFactsSchema.safeParse({ deadline: { basis: 'stated', date: '2027-01-01' } })
        .success
    ).toBe(false);
  });

  it('refuses assumed on user_count and records_to_move', () => {
    expect(
      projectBriefFactsSchema.safeParse({ user_count: { value: 'under_10', basis: 'assumed' } })
        .success
    ).toBe(false);
    expect(
      projectBriefFactsSchema.safeParse({
        records_to_move: { value: 'over_50k', basis: 'assumed' },
      }).success
    ).toBe(false);
  });

  it('accepts exactly the vocabulary values', () => {
    for (const key of ['salesforce_status', 'user_count', 'records_to_move'] as const) {
      for (const choice of PROJECT_BRIEF_FACT_CHOICES[key]) {
        expect(
          projectBriefFactsSchema.safeParse({ [key]: { value: choice.value, basis: 'stated' } })
            .success
        ).toBe(true);
      }
    }
  });
});

describe('briefFactChoiceLabel', () => {
  it('maps a code to its label and an unknown code to null', () => {
    expect(briefFactChoiceLabel('salesforce_status', 'bought_not_set_up')).toBe(
      'Bought, not set up'
    );
    expect(briefFactChoiceLabel('records_to_move', '10k_to_50k')).toBe('10,000 to 50,000');
    expect(briefFactChoiceLabel('user_count', 'nope')).toBeNull();
  });
});

describe('isMigrationBrief', () => {
  it('is true for either migration slug and false otherwise', () => {
    for (const slug of MIGRATION_PROJECT_TAG_SLUGS) {
      expect(isMigrationBrief(['other', slug])).toBe(true);
    }
    expect(isMigrationBrief(['integrations'])).toBe(false);
    expect(isMigrationBrief([])).toBe(false);
  });
});
