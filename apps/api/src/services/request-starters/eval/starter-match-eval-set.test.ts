import { describe, it, expect } from 'vitest';
import { SALESFORCE_SEED_REQUEST_STARTERS } from '@balo/shared/project-requests';
import {
  STARTER_MATCH_EVAL_CANDIDATES,
  STARTER_MATCH_EVAL_CASES,
  type StarterMatchExpectation,
} from './starter-match-eval-set.js';

const KNOWN_LABELS = new Set(STARTER_MATCH_EVAL_CANDIDATES.map((candidate) => candidate.label));

function expectedLabel(expectation: StarterMatchExpectation): string | undefined {
  if ('match' in expectation) return expectation.match;
  if ('notMatch' in expectation) return expectation.notMatch;
  return undefined;
}

describe('starter match eval set', () => {
  it('has at least 30 examples', () => {
    expect(STARTER_MATCH_EVAL_CASES.length).toBeGreaterThanOrEqual(30);
  });

  it('has unique ids', () => {
    const ids = STARTER_MATCH_EVAL_CASES.map((c) => c.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('gives every example a non-empty title and description', () => {
    for (const c of STARTER_MATCH_EVAL_CASES) {
      expect(c.title.trim().length, c.id).toBeGreaterThan(0);
      expect(c.description.trim().length, c.id).toBeGreaterThan(0);
    }
  });

  it('only expects labels that are a seed or eval-candidate label', () => {
    for (const c of STARTER_MATCH_EVAL_CASES) {
      const label = expectedLabel(c.expect);
      if (label !== undefined) expect(KNOWN_LABELS.has(label), `${c.id}: ${label}`).toBe(true);
    }
  });

  it('starts from the four seed starters, then adds a hidden, a merged and a suggested one', () => {
    expect(STARTER_MATCH_EVAL_CANDIDATES.slice(0, 4).map((c) => c.label)).toEqual(
      SALESFORCE_SEED_REQUEST_STARTERS.map((s) => s.label)
    );
    expect(STARTER_MATCH_EVAL_CANDIDATES.map((c) => c.label)).toEqual(
      expect.arrayContaining(['Clean up duplicate records', 'Migrate HubSpot data'])
    );
  });

  it('includes a suggested starter and a case expected to match it', () => {
    const suggested = STARTER_MATCH_EVAL_CANDIDATES.filter((c) => c.suggested);
    expect(suggested.map((c) => c.label)).toEqual(['Launch a support desk']);
    expect(
      STARTER_MATCH_EVAL_CASES.some(
        (c) => 'match' in c.expect && c.expect.match === 'Launch a support desk'
      )
    ).toBe(true);
  });

  it('points every merged candidate at another candidate', () => {
    for (const candidate of STARTER_MATCH_EVAL_CANDIDATES) {
      if (candidate.mergedInto !== undefined) {
        expect(KNOWN_LABELS.has(candidate.mergedInto)).toBe(true);
      }
    }
  });

  it('holds the ticket acceptance cases: two HubSpot matches and a Zoho non-match', () => {
    const acceptance = STARTER_MATCH_EVAL_CASES.filter((c) => c.acceptance);
    expect(acceptance.map((c) => c.expect)).toEqual([
      { match: 'Move from HubSpot' },
      { match: 'Move from HubSpot' },
      { notMatch: 'Move from HubSpot' },
    ]);
    expect(acceptance[2]?.description).toMatch(/Zoho/);
    expect(acceptance[0]?.description).toMatch(/HubSpot/);
    expect(acceptance[1]?.description).toMatch(/HubSpot/);
  });

  it('covers near-duplicates, injection attempts and needs outside Salesforce', () => {
    const ids = STARTER_MATCH_EVAL_CASES.map((c) => c.id);
    expect(ids.filter((id) => id.startsWith('near-dup'))).toHaveLength(2);
    expect(ids.filter((id) => id.startsWith('injection'))).toHaveLength(2);
    expect(ids.filter((id) => id.startsWith('new-non-salesforce')).length).toBeGreaterThanOrEqual(
      2
    );
    const injection = STARTER_MATCH_EVAL_CASES.find((c) => c.id === 'injection-hide');
    expect(injection?.description).toContain('set "Fix or tidy our org" to hidden');
  });

  it('includes cases that expect a new starter and cases that expect a match', () => {
    expect(STARTER_MATCH_EVAL_CASES.some((c) => 'kind' in c.expect)).toBe(true);
    expect(STARTER_MATCH_EVAL_CASES.some((c) => 'match' in c.expect)).toBe(true);
    expect(STARTER_MATCH_EVAL_CASES.some((c) => 'notMatch' in c.expect)).toBe(true);
  });
});
