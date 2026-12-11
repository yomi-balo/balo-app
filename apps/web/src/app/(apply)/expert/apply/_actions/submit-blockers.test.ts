import { describe, it, expect } from 'vitest';
import type { ApplicationWithRelations } from '@balo/db';
import { findSubmitBlocker } from './submit-blockers';

interface Overrides {
  agencyId?: string | null;
  languages?: unknown[];
  industries?: unknown[];
  competencies?: Array<{ productId: string; proficiency: number }>;
}

function application(overrides: Overrides = {}): ApplicationWithRelations {
  return {
    profile: {
      agencyId: 'agency-1',
      ...(overrides.agencyId !== undefined && { agencyId: overrides.agencyId }),
    },
    languages: overrides.languages ?? [{ languageId: 'l1' }],
    industries: overrides.industries ?? [{ industryId: 'i1' }],
    competencies: overrides.competencies ?? [{ productId: 'p1', proficiency: 5 }],
  } as unknown as ApplicationWithRelations;
}

describe('findSubmitBlocker', () => {
  it('returns null for a complete application', () => {
    expect(findSubmitBlocker(application())).toBeNull();
  });

  it.each([
    {
      name: 'no languages',
      overrides: { languages: [] },
      expected: { failingStep: 'profile', error: 'At least one language is required' },
    },
    {
      name: 'no industries',
      overrides: { industries: [] },
      expected: { failingStep: 'profile', error: 'At least one industry is required' },
    },
    {
      name: 'no agency',
      overrides: { agencyId: null },
      expected: {
        failingStep: 'agency',
        error: 'Finish the Get Started step before you submit.',
      },
    },
    {
      name: 'no products',
      overrides: { competencies: [] },
      expected: { failingStep: 'products', error: 'At least one product is required' },
    },
    {
      name: 'a product with every rating at zero',
      overrides: {
        competencies: [
          { productId: 'p1', proficiency: 4 },
          { productId: 'p2', proficiency: 0 },
          { productId: 'p2', proficiency: 0 },
        ],
      },
      expected: {
        failingStep: 'assessment',
        error: 'All products must have at least one rated dimension',
      },
    },
  ])('blocks on $name', ({ overrides, expected }) => {
    expect(findSubmitBlocker(application(overrides))).toMatchObject(expected);
  });

  it('treats an empty-string agency id as no agency', () => {
    expect(findSubmitBlocker(application({ agencyId: '' }))?.failingStep).toBe('agency');
  });

  it('passes a product with one rated dimension among zeros', () => {
    const blocker = findSubmitBlocker(
      application({
        competencies: [
          { productId: 'p1', proficiency: 0 },
          { productId: 'p1', proficiency: 3 },
        ],
      })
    );
    expect(blocker).toBeNull();
  });

  it('returns the earliest wizard step when several checks fail', () => {
    const blocker = findSubmitBlocker(
      application({ agencyId: null, competencies: [], industries: [] })
    );
    expect(blocker?.failingStep).toBe('profile');
    expect(blocker?.reason).toBe('No industries');
  });

  it('puts the agency step ahead of products', () => {
    expect(findSubmitBlocker(application({ agencyId: null, competencies: [] }))?.failingStep).toBe(
      'agency'
    );
  });
});
