import { describe, it, expect } from 'vitest';
import { interpretStarterMatch } from './interpret.js';
import type { RequestStarterMatchOutput } from './prompts.js';

const REFS = new Map([
  ['s1', 'id-1'],
  ['s2', 'id-2'],
]);

const newOutput = (
  overrides: Partial<RequestStarterMatchOutput> = {}
): RequestStarterMatchOutput => ({
  suspectedInjection: false,
  decision: 'new',
  starterRef: null,
  newLabel: 'Set up reporting',
  newText: 'We want better reports that show',
  closestStarterRef: 's2',
  ...overrides,
});

const existingOutput = (
  overrides: Partial<RequestStarterMatchOutput> = {}
): RequestStarterMatchOutput => ({
  suspectedInjection: false,
  decision: 'existing',
  starterRef: 's1',
  newLabel: null,
  newText: null,
  closestStarterRef: null,
  ...overrides,
});

describe('interpretStarterMatch — existing', () => {
  it('resolves a known ref to its starter id', () => {
    expect(interpretStarterMatch(existingOutput(), REFS, null)).toEqual({
      kind: 'existing',
      starterId: 'id-1',
    });
  });

  it('is invalid for an unknown ref', () => {
    expect(interpretStarterMatch(existingOutput({ starterRef: 's9' }), REFS, null)).toEqual({
      kind: 'invalid',
    });
  });

  it('is invalid for a missing ref', () => {
    expect(interpretStarterMatch(existingOutput({ starterRef: null }), REFS, null)).toEqual({
      kind: 'invalid',
    });
  });

  it('does not look a label up as a ref', () => {
    expect(
      interpretStarterMatch(existingOutput({ starterRef: 'Move from HubSpot' }), REFS, null)
    ).toEqual({ kind: 'invalid' });
  });

  it('still matches when the model flagged injection (a match changes nothing)', () => {
    expect(interpretStarterMatch(existingOutput({ suspectedInjection: true }), REFS, null)).toEqual(
      { kind: 'existing', starterId: 'id-1' }
    );
  });
});

describe('interpretStarterMatch — new', () => {
  it('returns the trimmed label and text with the closest starter id', () => {
    expect(
      interpretStarterMatch(
        newOutput({ newLabel: '  Set up reporting  ', newText: ' We want reports ' }),
        REFS,
        'Northwind'
      )
    ).toEqual({
      kind: 'new',
      label: 'Set up reporting',
      text: 'We want reports',
      closestStarterId: 'id-2',
    });
  });

  it('nulls an unknown or absent closest ref', () => {
    expect(interpretStarterMatch(newOutput({ closestStarterRef: 's7' }), REFS, null)).toMatchObject(
      { kind: 'new', closestStarterId: null }
    );
    expect(interpretStarterMatch(newOutput({ closestStarterRef: null }), REFS, null)).toMatchObject(
      { kind: 'new', closestStarterId: null }
    );
  });

  it('withholds a new starter from an answer that flagged injection', () => {
    expect(interpretStarterMatch(newOutput({ suspectedInjection: true }), REFS, null)).toEqual({
      kind: 'withheld',
    });
  });

  it.each([
    ['label missing', { newLabel: null }],
    ['label blank', { newLabel: '   ' }],
    ['text missing', { newText: null }],
    ['text blank', { newText: '  ' }],
    ['label over 40', { newLabel: 'x'.repeat(41) }],
    ['text over 300', { newText: 'x'.repeat(301) }],
  ])('is invalid when %s', (_name, overrides) => {
    expect(interpretStarterMatch(newOutput(overrides), REFS, 'Northwind')).toEqual({
      kind: 'invalid',
    });
  });

  it.each([
    ['label naming the company', { newLabel: 'Fix NORTHWIND setup' }],
    ['text naming the company', { newText: 'Northwind needs' }],
    ['company followed by punctuation', { newText: 'Northwind, our team, needs' }],
    ['label with an amount', { newLabel: 'Spend $50k wisely' }],
    ['text with an amount', { newText: 'We have a budget of €2 million and' }],
    ['label with a percentage', { newLabel: 'Cut costs by 50%' }],
    ['text with a percentage', { newText: 'Costs are up 20 % and' }],
    ['text with an email', { newText: 'Write to john@x.com and' }],
    ['label with a URL', { newLabel: 'Visit https://x.com' }],
    ['text with a bare domain', { newText: 'See example.com for the' }],
    ['text with a phone number', { newText: 'Call +61 400 000 000 and' }],
    ['label with a year', { newLabel: 'Migrate by 2027' }],
    ['text with a long number', { newText: 'Our account 12345 is' }],
  ])('is withheld, not invalid, when %s', (_name, overrides) => {
    expect(interpretStarterMatch(newOutput(overrides), REFS, 'Northwind')).toEqual({
      kind: 'withheld',
    });
  });

  it.each([
    ['Force', 'Move our Salesforce data and'],
    ['Sales', 'Tidy our Salesforce org so'],
    ['Org', 'Merge two Salesforce orgs because'],
  ])('does not mistake company "%s" for part of "Salesforce"', (company, text) => {
    expect(
      interpretStarterMatch(
        newOutput({ newLabel: 'Tidy Salesforce', newText: text }),
        REFS,
        company
      ).kind
    ).toBe('new');
  });

  it('still finds the company as a whole word after a partial hit', () => {
    expect(
      interpretStarterMatch(newOutput({ newText: 'Salesforce and Force need' }), REFS, 'Force').kind
    ).toBe('withheld');
  });

  it('allows short numbers such as a product version', () => {
    expect(
      interpretStarterMatch(
        newOutput({
          newLabel: 'Move from Dynamics 365',
          newText: 'We run 3 orgs on Dynamics 365 and',
        }),
        REFS,
        'Northwind'
      ).kind
    ).toBe('new');
  });

  it('accepts a label at exactly 40 characters and text at exactly 300', () => {
    expect(
      interpretStarterMatch(
        newOutput({ newLabel: 'x'.repeat(40), newText: 'y'.repeat(300) }),
        REFS,
        null
      ).kind
    ).toBe('new');
  });

  it('skips the company check for a very short or absent company name', () => {
    expect(interpretStarterMatch(newOutput({ newLabel: 'Go live plan' }), REFS, 'Go').kind).toBe(
      'new'
    );
    expect(interpretStarterMatch(newOutput(), REFS, null).kind).toBe('new');
    expect(interpretStarterMatch(newOutput(), REFS, '   ').kind).toBe('new');
  });
});
