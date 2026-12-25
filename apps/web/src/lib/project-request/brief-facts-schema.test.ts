import { describe, expect, it } from 'vitest';
import { PROJECT_BRIEF_FACT_CHOICES } from '@balo/shared/project-requests';

import { projectBriefFactsSchema } from './brief-facts-schema';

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
