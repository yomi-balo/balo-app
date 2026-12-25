import { describe, it, expect } from 'vitest';
import {
  canSubmitFollowUp,
  composeFollowUpAnswer,
  requesterSourceKey,
  textWithAnswer,
} from './describe-follow-up';

const doc = (r2Key: string) => ({
  r2Key,
  fileName: `${r2Key}.pdf`,
  contentType: 'application/pdf' as const,
  sizeBytes: 1,
});

describe('composeFollowUpAnswer', () => {
  it.each<[string[], string, string]>([
    [['Sales', 'Marketing'], '  by June  ', 'Sales; Marketing\nby June'],
    [['Sales'], '', 'Sales'],
    [[], ' by June ', 'by June'],
    [[], '   ', ''],
  ])('%j + %j', (selected, text, expected) => {
    expect(composeFollowUpAnswer({ selected, text })).toBe(expected);
  });

  it('caps the answer at 1,000 characters', () => {
    expect(composeFollowUpAnswer({ selected: ['Sales'], text: 'a'.repeat(1000) })).toHaveLength(
      1000
    );
  });
});

describe('canSubmitFollowUp', () => {
  it.each<[string[], string, boolean]>([
    [['Sales'], '', true],
    [[], 'by June', true],
    [[], '   ', false],
    [[], '', false],
    [['Something else'], '  ', false],
    [['Something else'], 'by June', true],
    [['Something else', 'Sales'], '', true],
  ])('%j + %j -> %s', (selected, text, expected) => {
    expect(canSubmitFollowUp({ selected, text })).toBe(expected);
  });
});

describe('textWithAnswer', () => {
  it.each<[string, string, string]>([
    ['Move us', 'Sales', 'Move us\n\nSales'],
    ['', 'Sales', 'Sales'],
    ['Move us', '', 'Move us'],
  ])('%j + %j', (text, answer, expected) => {
    expect(textWithAnswer(text, answer)).toBe(expected);
  });

  it('cuts the text, not the answer, at the cap', () => {
    const result = textWithAnswer('a'.repeat(4000), 'Sales');
    expect(result).toHaveLength(4000);
    expect(result.endsWith('\n\nSales')).toBe(true);
  });
});

describe('requesterSourceKey', () => {
  it('ignores document order and surrounding whitespace', () => {
    expect(requesterSourceKey([doc('b'), doc('a')], ' text ')).toBe(
      requesterSourceKey([doc('a'), doc('b')], 'text')
    );
  });

  it('differs when the files or the text differ, without one bleeding into the other', () => {
    expect(requesterSourceKey([doc('a')], 'x')).not.toBe(requesterSourceKey([doc('a')], 'y'));
    expect(requesterSourceKey([doc('a')], '')).not.toBe(requesterSourceKey([], 'a'));
  });
});
