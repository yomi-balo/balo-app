'use client';

import { useMemo } from 'react';
import type { DocumentSharing } from '@/components/balo/document-uploader/document-share-controls';
import type { ProjectDocumentRef } from '@/lib/project-request/actions/schemas';
import type { SetProjectDraftField } from './use-project-draft';

const NO_KEYS: readonly string[] = [];

/**
 * The raise-mode sharing state the uploader and the review summary read. Returns `undefined`
 * when there is no client company name, which is every client mount: no tick renders and every
 * file is shared. The state is the draft's `sharedDocumentKeys`, so a reload or an Undo restores
 * the ticks. `readByBrief` is whether the AI brief reads the files (the upload path), as opposed
 * to the write-it-yourself path where nothing does. `manualKeys` are the files added on that
 * step: no brief read them, whatever the draft's source.
 */
export function useDocumentSharing(
  clientCompanyName: string | undefined,
  sharedKeys: readonly string[],
  setField: SetProjectDraftField,
  readByBrief: boolean,
  manualKeys: readonly string[] = NO_KEYS
): DocumentSharing | undefined {
  return useMemo(() => {
    if (clientCompanyName === undefined) return undefined;
    const shared = new Set(sharedKeys);
    const manual = new Set(manualKeys);
    return {
      isShared: (r2Key: string): boolean => shared.has(r2Key),
      setShared: (r2Key: string, isShared: boolean): void => {
        setField('sharedDocumentKeys', (prev) => {
          const without = prev.filter((key) => key !== r2Key);
          return isShared ? [...without, r2Key] : without;
        });
      },
      clientCompanyName,
      readByBrief,
      isReadByBrief: (r2Key: string): boolean => readByBrief && !manual.has(r2Key),
    };
  }, [clientCompanyName, sharedKeys, setField, readByBrief, manualKeys]);
}

/**
 * The shared keys to submit: the intersection of the ticked keys with the documents that are
 * still attached, in document order. A key left over from a removed file is dropped, so the
 * result never exceeds the document cap.
 */
export function sharedKeysToSubmit(
  sharedKeys: readonly string[],
  documents: readonly Pick<ProjectDocumentRef, 'r2Key'>[]
): string[] {
  const shared = new Set(sharedKeys);
  return documents.map((doc) => doc.r2Key).filter((key) => shared.has(key));
}
