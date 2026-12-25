'use client';

import { useEffect } from 'react';

/** True when a drag carries files, as opposed to selected text or a link. */
export function hasDraggedFiles(dataTransfer: DataTransfer | null): boolean {
  return dataTransfer !== null && Array.from(dataTransfer.types).includes('Files');
}

function swallowFileDrag(event: DragEvent): void {
  if (hasDraggedFiles(event.dataTransfer)) event.preventDefault();
}

/**
 * While `active`, a file dropped anywhere on the window does nothing instead of opening in the tab,
 * so a near miss of the drop target never loses what was typed. Text drags are left alone.
 */
export function useWindowFileDropGuard(active: boolean): void {
  useEffect(() => {
    if (!active) return;
    globalThis.addEventListener('dragover', swallowFileDrag);
    globalThis.addEventListener('drop', swallowFileDrag);
    return () => {
      globalThis.removeEventListener('dragover', swallowFileDrag);
      globalThis.removeEventListener('drop', swallowFileDrag);
    };
  }, [active]);
}
