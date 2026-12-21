import { describe, it, expect, vi } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import { useState } from 'react';
import { useDocumentSharing, sharedKeysToSubmit } from './use-document-sharing';
import type { SetProjectDraftField } from './use-project-draft';

/** A stateful stand-in for the draft's `sharedDocumentKeys` field and its updater-aware setter. */
function useHarness(company: string | undefined, initial: string[] = [], readByBrief = true) {
  const [keys, setKeys] = useState<string[]>(initial);
  const setField = ((key: string, value: string[] | ((prev: string[]) => string[])) => {
    if (key !== 'sharedDocumentKeys') throw new Error(`unexpected field ${key}`);
    setKeys((prev) => (typeof value === 'function' ? value(prev) : value));
  }) as unknown as SetProjectDraftField;
  return { keys, sharing: useDocumentSharing(company, keys, setField, readByBrief) };
}

describe('useDocumentSharing', () => {
  it('returns undefined when there is no company name (a client mount)', () => {
    const { result } = renderHook(() => useDocumentSharing(undefined, [], vi.fn(), true));
    expect(result.current).toBeUndefined();
  });

  it('reports shared and private keys and carries the company name', () => {
    const { result } = renderHook(() => useDocumentSharing('Harbourline', ['a'], vi.fn(), true));
    expect(result.current?.clientCompanyName).toBe('Harbourline');
    expect(result.current?.isShared('a')).toBe(true);
    expect(result.current?.isShared('b')).toBe(false);
  });

  it.each([true, false])('carries readByBrief=%s through to the sharing state', (readByBrief) => {
    const { result } = renderHook(() =>
      useDocumentSharing('Harbourline', [], vi.fn(), readByBrief)
    );
    expect(result.current?.readByBrief).toBe(readByBrief);
  });

  it.each([
    [
      'a key added on the manual step is not read by the brief, even on the AI path',
      true,
      'm',
      false,
    ],
    ['a key from the AI upload step is read by the brief', true, 'a', true],
    ['no key is read by the brief on the write-it-yourself path', false, 'a', false],
  ])('isReadByBrief: %s', (_label, readByBrief, key, expected) => {
    const { result } = renderHook(() =>
      useDocumentSharing('Harbourline', [], vi.fn(), readByBrief, ['m'])
    );
    expect(result.current?.isReadByBrief?.(key)).toBe(expected);
  });

  it('setShared adds a key once and removes it again, through the updater form', () => {
    const { result } = renderHook(() => useHarness('Harbourline', ['a']));

    act(() => result.current.sharing?.setShared('b', true));
    act(() => result.current.sharing?.setShared('b', true));
    expect(result.current.keys).toEqual(['a', 'b']);

    act(() => result.current.sharing?.setShared('a', false));
    expect(result.current.keys).toEqual(['b']);
    expect(result.current.sharing?.isShared('a')).toBe(false);
  });

  it('is memoised until its inputs change', () => {
    const setField = vi.fn();
    const keys = ['a'];
    const { result, rerender } = renderHook(
      ({ company }) => useDocumentSharing(company, keys, setField, true),
      { initialProps: { company: 'Harbourline' } }
    );
    const first = result.current;
    rerender({ company: 'Harbourline' });
    expect(result.current).toBe(first);
    rerender({ company: 'Northwind' });
    expect(result.current).not.toBe(first);
  });
});

describe('sharedKeysToSubmit', () => {
  const DOCS = [{ r2Key: 'a' }, { r2Key: 'b' }, { r2Key: 'c' }];

  it('keeps the intersection in document order', () => {
    expect(sharedKeysToSubmit(['c', 'a'], DOCS)).toEqual(['a', 'c']);
  });

  it('drops stale keys from removed files', () => {
    expect(sharedKeysToSubmit(['gone', 'b'], DOCS)).toEqual(['b']);
  });

  it('is empty when nothing is shared or there are no documents', () => {
    expect(sharedKeysToSubmit([], DOCS)).toEqual([]);
    expect(sharedKeysToSubmit(['a'], [])).toEqual([]);
  });
});
