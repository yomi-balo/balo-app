import { describe, it, expect } from 'vitest';
import { renderHook } from '@testing-library/react';
import { useWindowFileDropGuard } from './use-window-file-drop-guard';

function dispatchDrag(type: 'dragover' | 'drop', types: string[]): boolean {
  const event = new Event(type, { cancelable: true });
  Object.defineProperty(event, 'dataTransfer', { value: { types } });
  globalThis.dispatchEvent(event);
  return event.defaultPrevented;
}

describe('useWindowFileDropGuard', () => {
  it.each(['dragover', 'drop'] as const)('prevents a window %s carrying files', (type) => {
    renderHook(() => useWindowFileDropGuard(true));
    expect(dispatchDrag(type, ['Files'])).toBe(true);
  });

  it.each(['dragover', 'drop'] as const)('leaves a text %s alone', (type) => {
    renderHook(() => useWindowFileDropGuard(true));
    expect(dispatchDrag(type, ['text/plain'])).toBe(false);
  });

  it('does nothing while inactive', () => {
    renderHook(() => useWindowFileDropGuard(false));
    expect(dispatchDrag('drop', ['Files'])).toBe(false);
  });

  it('removes its listeners when it becomes inactive and on unmount', () => {
    const { rerender, unmount } = renderHook(
      ({ active }: { active: boolean }) => useWindowFileDropGuard(active),
      { initialProps: { active: true } }
    );
    rerender({ active: false });
    expect(dispatchDrag('drop', ['Files'])).toBe(false);

    rerender({ active: true });
    unmount();
    expect(dispatchDrag('drop', ['Files'])).toBe(false);
  });
});
