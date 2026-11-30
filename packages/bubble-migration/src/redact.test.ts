import { describe, expect, it } from 'vitest';
import { ExtractError } from './contract';
import { EXTRACT_TYPES } from './inventory';
import type { BubbleMeta } from './meta';
import { assertNoNul, containsNul, redactPayload, redactionKeys } from './redact';

const USER = EXTRACT_TYPES[0];
const USER_KEYS: ReadonlySet<string> = new Set(
  USER.redactedFields.flatMap((field) => [field.id, field.display])
);

function snapshotWith(captionFor: (id: string) => string): BubbleMeta {
  return {
    get: [],
    app_data: {},
    types: {
      user: {
        display: 'User',
        fields: USER.redactedFields.map((field) => ({
          id: field.id,
          display: captionFor(field.id),
          type: 'text',
        })),
      },
    },
  };
}

describe('redactPayload', () => {
  it('removes the three User cronofy captions', () => {
    const result = {
      _id: 'u1',
      'Cronofy Access token': 'SECRET-a',
      'Cronofy Refresh token': 'SECRET-r',
      'Cronofy Temp Link Token': 'SECRET-t',
      Email: 'a@b.c',
    };
    expect(redactPayload(result, USER_KEYS)).toEqual({ _id: 'u1', Email: 'a@b.c' });
  });

  it('removes a key spelled like a field id as well as the caption', () => {
    const result = {
      cronofy_access_token_text: 'SECRET-id',
      'Cronofy Access token': 'SECRET-caption',
      keep: 'kept',
    };
    expect(redactPayload(result, USER_KEYS)).toEqual({ keep: 'kept' });
  });

  it('keeps emoji and space keys exactly and does not mutate its input', () => {
    const result = { '🙂 key with space': 1, _id: 'x', 'Daily Token': 'SECRET' };
    const snapshot = structuredClone(result);
    const out = redactPayload(result, new Set(['daily_token_text', 'Daily Token']));
    expect(out).toEqual({ '🙂 key with space': 1, _id: 'x' });
    expect(result).toEqual(snapshot);
  });

  it('copies everything when a type redacts nothing', () => {
    expect(redactPayload({ a: 1 }, new Set())).toEqual({ a: 1 });
  });
});

describe('redactionKeys', () => {
  it('unions the field id, the inventory caption and the raw snapshot caption', () => {
    const keys = redactionKeys(
      USER,
      snapshotWith((id) => `🔒 ${id} caption`)
    );
    expect(keys.has('cronofy_access_token_text')).toBe(true);
    expect(keys.has('Cronofy Access token')).toBe(true);
    expect(keys.has('🔒 cronofy_access_token_text caption')).toBe(true);
    expect(keys.size).toBe(USER.redactedFields.length * 3);
  });

  it('removes a row key spelled like the raw snapshot caption but not the inventory caption', () => {
    const keys = redactionKeys(
      USER,
      snapshotWith((id) => `🔒 ${id} `)
    );
    const result = { '🔒 cronofy_access_token_text ': 'SECRET', keep: 'kept' };
    expect(redactPayload(result, keys)).toEqual({ keep: 'kept' });
  });

  it('throws before any request when the snapshot lacks the field', () => {
    const snapshot = snapshotWith((id) => id);
    snapshot.types.user?.fields.pop();
    expect(() => redactionKeys(USER, snapshot)).toThrow(ExtractError);
    expect(() => redactionKeys(USER, snapshot)).toThrow(/cronofy_temp_link_token_text/);
  });

  it('throws when the snapshot lacks the type of a redacting inventory entry', () => {
    expect(() => redactionKeys(USER, { get: [], app_data: {}, types: {} })).toThrow(ExtractError);
  });

  it('is empty for a type that redacts nothing, even when the snapshot lacks it', () => {
    const plain = { display: 'P', key: 'p', redactedFields: [] };
    expect(redactionKeys(plain, { get: [], app_data: {}, types: {} }).size).toBe(0);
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
