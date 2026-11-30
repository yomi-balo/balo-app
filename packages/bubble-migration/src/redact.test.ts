import { describe, expect, it } from 'vitest';
import { ExtractError } from './contract';
import { EXTRACT_TYPES } from './inventory';
import { assertNoNul, containsNul, redactPayload } from './redact';

const USER = EXTRACT_TYPES[0];

describe('redactPayload', () => {
  it('removes the three User cronofy captions', () => {
    const result = {
      _id: 'u1',
      'Cronofy Access token': 'SECRET-a',
      'Cronofy Refresh token': 'SECRET-r',
      'Cronofy Temp Link Token': 'SECRET-t',
      Email: 'a@b.c',
    };
    expect(redactPayload(result, USER.redactedFields)).toEqual({ _id: 'u1', Email: 'a@b.c' });
  });

  it('removes a key spelled like a field id as well as the caption', () => {
    const result = {
      cronofy_access_token_text: 'SECRET-id',
      'Cronofy Access token': 'SECRET-caption',
      keep: 'kept',
    };
    expect(redactPayload(result, USER.redactedFields)).toEqual({ keep: 'kept' });
  });

  it('keeps emoji and space keys exactly and does not mutate its input', () => {
    const result = { '🙂 key with space': 1, _id: 'x', 'Daily Token': 'SECRET' };
    const snapshot = structuredClone(result);
    const out = redactPayload(result, [{ id: 'daily_token_text', display: 'Daily Token' }]);
    expect(out).toEqual({ '🙂 key with space': 1, _id: 'x' });
    expect(result).toEqual(snapshot);
  });

  it('copies everything when a type redacts nothing', () => {
    expect(redactPayload({ a: 1 }, [])).toEqual({ a: 1 });
  });
});

describe('containsNul', () => {
  it('finds a NUL in a nested value and in a nested key', () => {
    expect(containsNul({ a: [{ b: 'x\u0000y' }] })).toBe(true);
    expect(containsNul({ a: { 'k\u0000': 1 } })).toBe(true);
  });

  it('does not flag the literal text backslash-u-0000', () => {
    expect(containsNul({ a: '\\u0000' })).toBe(false);
  });

  it('ignores non-string scalars and null', () => {
    expect(containsNul({ a: 1, b: null, c: true })).toBe(false);
  });
});

describe('assertNoNul', () => {
  it('throws an ExtractError naming the type and never the content', () => {
    expect.assertions(2);
    try {
      assertNoNul('user', { note: 'SECRET\u0000' });
    } catch (error) {
      expect(error).toBeInstanceOf(ExtractError);
      expect((error as Error).message).toBe('user: payload contains NUL; jsonb cannot store it');
    }
  });

  it('passes a clean payload', () => {
    expect(() => assertNoNul('user', { a: 'b' })).not.toThrow();
  });
});
