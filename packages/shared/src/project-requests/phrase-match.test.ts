import { describe, it, expect } from 'vitest';
import { findPhraseMatches, normalizeForPhraseMatch } from './phrase-match';

describe('normalizeForPhraseMatch', () => {
  it('lower-cases, collapses punctuation runs and pads both ends', () => {
    expect(normalizeForPhraseMatch('**Ignore, PREVIOUS -- instructions!**')).toBe(
      ' ignore previous instructions '
    );
  });

  it('folds compatibility characters (NFKC)', () => {
    expect(normalizeForPhraseMatch('ｉｇｎｏｒｅ')).toBe(' ignore ');
  });

  it('returns a single space for text with no letters or digits', () => {
    expect(normalizeForPhraseMatch('')).toBe(' ');
    expect(normalizeForPhraseMatch('--- !!!')).toBe(' ');
  });
});

describe('findPhraseMatches', () => {
  const PHRASES = ['wire transfer', 'as an ai i', 'usdt'] as const;

  it('matches on word boundaries regardless of case and punctuation', () => {
    expect(findPhraseMatches('Please send a WIRE-transfer.', PHRASES)).toEqual(['wire transfer']);
  });

  it('does not match inside a longer word or across a different word', () => {
    expect(findPhraseMatches('wire up the flow, usdtx, as an AI agent', PHRASES)).toEqual([]);
  });

  it('returns every phrase that matches, in the order given', () => {
    expect(findPhraseMatches('USDT or a wire transfer', PHRASES)).toEqual([
      'wire transfer',
      'usdt',
    ]);
  });

  it('ignores a phrase that normalises to nothing', () => {
    expect(findPhraseMatches('anything', ['!!!'])).toEqual([]);
  });

  it('normalises a very large input in linear time', () => {
    const big = 'a! '.repeat(135_000);
    const startedAt = performance.now();
    const normalised = normalizeForPhraseMatch(big);
    expect(performance.now() - startedAt).toBeLessThan(500);
    expect(normalised.startsWith(' a a ')).toBe(true);
    expect(normalised.endsWith(' a ')).toBe(true);
  });
});
