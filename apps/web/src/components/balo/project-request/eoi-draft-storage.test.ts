// @vitest-environment jsdom
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import {
  clearEoiDraft,
  markEoiBookableFlow,
  readEoiDraft,
  writeEoiDraft,
} from './eoi-draft-storage';

const ID = 'a0000000-0000-4000-8000-000000000001';
const USER = 'u0000000-0000-4000-8000-000000000009';
const KEY = `balo.eoi-draft.v2.${USER}.${ID}`;

describe('eoi-draft-storage', () => {
  beforeEach(() => {
    globalThis.sessionStorage.clear();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('round-trips a draft', () => {
    expect(writeEoiDraft(USER, ID, '<p>My pitch</p>')).toBe(true);
    expect(readEoiDraft(USER, ID)).toEqual({ html: '<p>My pitch</p>', bookableFlow: false });
  });

  it('returns null when nothing is stored', () => {
    expect(readEoiDraft(USER, ID)).toBeNull();
  });

  it('keys drafts per request', () => {
    writeEoiDraft(USER, ID, '<p>A</p>');
    expect(readEoiDraft(USER, 'b0000000-0000-4000-8000-000000000002')).toBeNull();
  });

  it('keys drafts per viewer, so a second user on the same tab sees none', () => {
    writeEoiDraft(USER, ID, '<p>A</p>');
    expect(readEoiDraft('u0000000-0000-4000-8000-00000000000a', ID)).toBeNull();
  });

  it('ignores a malformed or wrongly shaped record', () => {
    globalThis.sessionStorage.setItem(KEY, '{not json');
    expect(readEoiDraft(USER, ID)).toBeNull();
    globalThis.sessionStorage.setItem(KEY, JSON.stringify({ html: 3 }));
    expect(readEoiDraft(USER, ID)).toBeNull();
    globalThis.sessionStorage.setItem(KEY, 'null');
    expect(readEoiDraft(USER, ID)).toBeNull();
  });

  it('keeps the bookable-flow flag across later writes', () => {
    writeEoiDraft(USER, ID, '<p>One</p>');
    markEoiBookableFlow(USER, ID);
    writeEoiDraft(USER, ID, '<p>Two</p>');
    expect(readEoiDraft(USER, ID)).toEqual({ html: '<p>Two</p>', bookableFlow: true });
  });

  it('marks the flow even before any text was typed', () => {
    markEoiBookableFlow(USER, ID);
    expect(readEoiDraft(USER, ID)).toEqual({ html: '', bookableFlow: true });
  });

  it('clears the record', () => {
    writeEoiDraft(USER, ID, '<p>My pitch</p>');
    clearEoiDraft(USER, ID);
    expect(readEoiDraft(USER, ID)).toBeNull();
  });

  it('returns false and does not throw when setItem throws', () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('QuotaExceededError');
    });
    expect(writeEoiDraft(USER, ID, '<p>My pitch</p>')).toBe(false);
    expect(() => markEoiBookableFlow(USER, ID)).not.toThrow();
  });

  it('does not throw when getItem or removeItem throw', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('denied');
    });
    vi.spyOn(Storage.prototype, 'removeItem').mockImplementation(() => {
      throw new Error('denied');
    });
    expect(readEoiDraft(USER, ID)).toBeNull();
    expect(() => clearEoiDraft(USER, ID)).not.toThrow();
  });
});
