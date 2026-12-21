import { describe, it, expect } from 'vitest';
import { firstWordOf } from './first-word-of';

describe('firstWordOf', () => {
  it('returns the first word of a display name', () => {
    expect(firstWordOf('Priya Nair')).toBe('Priya');
  });

  it('trims surrounding whitespace', () => {
    expect(firstWordOf('  Priya ')).toBe('Priya');
  });

  it('returns a single-word name unchanged', () => {
    expect(firstWordOf('Priya')).toBe('Priya');
  });

  it('falls back to the input when it is blank', () => {
    expect(firstWordOf('')).toBe('');
  });
});
