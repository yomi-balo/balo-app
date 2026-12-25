'use client';

import { useCallback, useRef, useState } from 'react';
import { toast } from 'sonner';
import { requestProjectDocumentUploadAction } from '@/lib/project-request/actions/request-project-document-upload';
import { confirmProjectDocumentUploadAction } from '@/lib/project-request/actions/confirm-project-document-upload';
import { removeProjectDocumentAction } from '@/lib/project-request/actions/remove-project-document';
import type { ProjectDocumentRef } from '@/lib/project-request/actions/schemas';
import { PROJECT_DOCUMENT_CONTENT_TYPES } from '@/lib/project-request/actions/schemas';
import {
  partitionFiles,
  putWithProgress,
  resolveDocumentContentType,
  DOCUMENT_ACCEPT,
  MAX_DOCUMENTS,
  type FileRejection,
} from './upload-file';

export { DOCUMENT_ACCEPT };

const ALLOWED_CONTENT_TYPE_SET = new Set<string>(PROJECT_DOCUMENT_CONTENT_TYPES);

/** Narrow the confirm action's `string` contentType to the document-ref enum. */
function toDocumentRef(doc: {
  r2Key: string;
  fileName: string;
  contentType: string;
  sizeBytes: number;
}): ProjectDocumentRef | null {
  if (!ALLOWED_CONTENT_TYPE_SET.has(doc.contentType)) return null;
  return {
    r2Key: doc.r2Key,
    fileName: doc.fileName,
    contentType: doc.contentType as ProjectDocumentRef['contentType'],
    sizeBytes: doc.sizeBytes,
  };
}

export type FileStatus = 'uploading' | 'success' | 'failed';

export interface UploadRow {
  /** Stable client id for the row (also the React key). */
  id: string;
  /**
   * The source `File`, or `null` for a row SEEDED from an already-confirmed ref (BAL-254 W1).
   * A seeded row has nothing local to re-upload, so it can never enter `uploading`/`failed` and
   * therefore never offers Retry — which is why every read of the display metadata below goes
   * through the row's own fields rather than through `file`.
   */
  file: File | null;
  /** Display metadata, carried on the row so a seeded row renders identically to an uploaded one. */
  fileName: string;
  sizeBytes: number;
  contentType: string;
  status: FileStatus;
  progress: number;
  /** Confirmed R2 ref — present only when `status === 'success'`. */
  ref: ProjectDocumentRef | null;
  error?: string;
}

export interface UseDocumentUploadsOptions {
  /**
   * ⚠⚠ BAL-254 W1 — THE ROWS THE HOOK STARTS WITH. Read ONCE, on mount, into the hook's own row
   * state; it is not a controlled value and later changes are ignored.
   *
   * Why it exists: the hook owns its rows, and `onDocumentsChange` REPLACES the caller's
   * document list wholesale. Every caller that unmounts and remounts a surface while a draft
   * already holds documents would otherwise land on an EMPTY row list, and the first file added
   * there would emit a one-element list that silently dropped the originals from both the parse
   * input and the request's attachments. Seeding closes that: the remount shows what the draft
   * holds, and adding a file appends to it.
   */
  initialDocuments?: readonly ProjectDocumentRef[];
  /** Bubbles the current set of CONFIRMED document refs (for submit + draft). */
  onDocumentsChange: (docs: ProjectDocumentRef[]) => void;
  /** Bubbles whether any upload is still in flight (gates submit). */
  onUploadingChange?: (uploading: boolean) => void;
  /**
   * BAL-589 — the cap this INSTANCE enforces, defaulting to {@link MAX_DOCUMENTS}.
   * A case mount reserves one slot per case-file copy already selected in `CaseFilePicker` (those
   * never become rows here — see `ProjectDraft.caseFileSelections`'s docblock) by passing
   * `MAX_DOCUMENTS - caseCopyCount`, so the shared cap is never exceeded across the two surfaces.
   */
  maxDocuments?: number;
}

export interface UseDocumentUploadsResult {
  rows: UploadRow[];
  rejections: FileRejection[];
  atCap: boolean;
  maxDocuments: number;
  addFiles: (files: File[]) => void;
  removeRow: (id: string) => void;
  retryRow: (id: string) => void;
  /** Takes the {@link rejectionKey} of the row to drop. */
  dismissRejection: (key: string) => void;
}

/**
 * Identity for a rejection row — MUST match the render key so the auto-dismiss timer removes
 * exactly one row (two rejections sharing a filename, e.g. a type+size pair or the same file
 * dropped twice, dismiss independently).
 */
export function rejectionKey(rej: FileRejection): string {
  return `${rej.fileName}-${rej.reason}`;
}

/**
 * Already-confirmed refs → already-`success` rows. ⚠ NOT published back to the parent: the caller
 * is where these came from, and re-emitting them on mount would write the same list back through
 * `onDocumentsChange` for no reason.
 */
function seedRows(documents: readonly ProjectDocumentRef[]): UploadRow[] {
  return documents.map((doc) => ({
    id: crypto.randomUUID(),
    file: null,
    fileName: doc.fileName,
    sizeBytes: doc.sizeBytes,
    contentType: doc.contentType,
    status: 'success' as const,
    progress: 100,
    ref: doc,
  }));
}

/**
 * Multi-file project-document upload state. Generalises the avatar `photo-upload`
 * presign→PUT→confirm flow to many files with per-file state + real per-file
 * progress (XHR `upload.onprogress`). Client guards (type/size/count) run BEFORE
 * any network call; the server confirm action re-checks as the source of truth.
 * Publishes only CONFIRMED refs for submit/draft; in-flight/failed rows are never
 * persisted.
 */
export function useDocumentUploads({
  initialDocuments,
  onDocumentsChange,
  onUploadingChange,
  maxDocuments = MAX_DOCUMENTS,
}: Readonly<UseDocumentUploadsOptions>): UseDocumentUploadsResult {
  // ⚠ LAZY INITIALISER — `initialDocuments` is read exactly once, on mount (see the option's
  // docblock). A `useEffect` sync would fight the parent, because every publish from here
  // changes the very array that would feed back in.
  const [rows, setRows] = useState<UploadRow[]>(() => seedRows(initialDocuments ?? []));
  // Mirror of `rows` for event handlers + async upload callbacks. Seeded from the SAME lazy
  // initialiser so a seeded row is visible to the very first `commitRows`. Every write goes
  // through `commitRows`, which updates state and mirror together.
  const rowsRef = useRef<UploadRow[]>(rows);
  const [rejections, setRejections] = useState<FileRejection[]>([]);
  const xhrRefs = useRef<Record<string, XMLHttpRequest>>({});
  const rejectionTimers = useRef<Record<string, ReturnType<typeof setTimeout>>>({});

  /**
   * What was last bubbled, so an unchanged publish can be skipped. Identity of the `docs` array
   * is NOT the signal — a fresh array is built on every call — so this records the confirmed
   * keys plus the uploading flag, which together are everything the parent consumes.
   */
  const lastPublishedRef = useRef<{ keys: string; uploading: boolean } | null>(null);

  /**
   * Recompute + bubble confirmed refs + uploading flag from the latest rows.
   *
   * ⚠ SKIPS A PUBLISH THAT WOULD SAY NOTHING NEW. `runUpload` calls `patchRow(id, {progress})`
   * on every XHR `upload.onprogress` tick, and each one reaches here — so a 5 MB file drove a
   * `setField('documents', …)` and a full `ProjectRequestPanel` re-render per tick, every one
   * of them carrying an identical confirmed-ref list. Progress belongs to this hook's own
   * row state; the parent only ever needed the confirmed set and the in-flight flag.
   */
  const publish = useCallback(
    (next: UploadRow[]) => {
      const docs = next
        .filter((r): r is UploadRow & { ref: ProjectDocumentRef } => r.ref !== null)
        .map((r) => r.ref);
      const uploading = next.some((r) => r.status === 'uploading');
      // \u0000 cannot occur in an R2 key, so no key set can collide with another.
      const keys = docs.map((d) => d.r2Key).join('\u0000');

      const last = lastPublishedRef.current;
      if (last !== null && last.keys === keys && last.uploading === uploading) return;
      lastPublishedRef.current = { keys, uploading };

      onDocumentsChange(docs);
      onUploadingChange?.(uploading);
    },
    [onDocumentsChange, onUploadingChange]
  );

  /**
   * ⚠⚠ THE ONLY WRITE PATH FOR `rows`. The next value is derived from `rowsRef` and published
   * HERE, in the event/async callback — never from inside a `setRows` updater.
   *
   * Why: React runs a state updater during the RENDER phase. Calling `publish` in there reached
   * `onDocumentsChange` → the parent's `setField` mid-render, which React reports as "Cannot
   * update a component (`ProjectRequestPanel`) while rendering a different component", and
   * StrictMode's double-invoke fired every parent write twice. Reading the ref also sequences
   * back-to-back patches in one tick correctly (each sees the previous one's result), which a
   * functional update could not do once `publish` moved out.
   */
  const commitRows = useCallback(
    (updater: (prev: UploadRow[]) => UploadRow[]) => {
      const next = updater(rowsRef.current);
      rowsRef.current = next;
      setRows(next);
      publish(next);
    },
    [publish]
  );

  const patchRow = useCallback(
    (id: string, patch: Partial<UploadRow>) => {
      commitRows((prev) => prev.map((r) => (r.id === id ? { ...r, ...patch } : r)));
    },
    [commitRows]
  );

  // Run the presign → PUT(progress) → confirm pipeline for a single row.
  const runUpload = useCallback(
    async (id: string, file: File, contentType: string) => {
      patchRow(id, { status: 'uploading', progress: 0, error: undefined });
      try {
        const presign = await requestProjectDocumentUploadAction({
          contentType,
          fileName: file.name,
        });
        if (!presign.success || !presign.presignedUrl || !presign.key) {
          throw new Error(presign.error ?? 'Failed to prepare upload');
        }

        await putWithProgress({
          url: presign.presignedUrl,
          file,
          contentType,
          onProgress: (pct) => patchRow(id, { progress: pct }),
          onStart: (xhr) => {
            xhrRefs.current[id] = xhr;
          },
        });

        const confirm = await confirmProjectDocumentUploadAction({
          key: presign.key,
          fileName: file.name,
          contentType,
          sizeBytes: file.size,
        });
        if (!confirm.success || !confirm.document) {
          throw new Error(confirm.error ?? 'Failed to save document');
        }
        const ref = toDocumentRef(confirm.document);
        if (ref === null) {
          throw new Error('This file type is not supported');
        }

        delete xhrRefs.current[id];
        patchRow(id, { status: 'success', progress: 100, ref });
      } catch (error) {
        delete xhrRefs.current[id];
        const message = error instanceof Error ? error.message : 'Upload failed';
        patchRow(id, { status: 'failed', error: message, ref: null });
        toast.error(`Couldn't upload ${file.name}. Tap retry.`);
      }
    },
    [patchRow]
  );

  const dismissRejection = useCallback((key: string) => {
    setRejections((prev) => prev.filter((r) => rejectionKey(r) !== key));
  }, []);

  // Validate + queue an incoming selection.
  const addFiles = useCallback(
    (incoming: File[]) => {
      // ⚠ `partitionFiles` caps against the MODULE-LEVEL `MAX_DOCUMENTS`, not this instance's
      // own `maxDocuments` — reserving `MAX_DOCUMENTS - maxDocuments` slots up front (the case
      // copies that never become rows here) makes its cap agree with this instance's lower one,
      // with no change needed to that shared helper.
      const reservedSlots = MAX_DOCUMENTS - maxDocuments;
      const { accepted, rejected } = partitionFiles(
        incoming,
        rowsRef.current.length + reservedSlots
      );

      for (const rej of rejected) {
        toast.error(rej.message);
        // Auto-dismiss the inline row after ~4s, keyed by the SAME composite
        // identity as the render key so it removes exactly this row.
        const key = rejectionKey(rej);
        rejectionTimers.current[key] = setTimeout(() => dismissRejection(key), 4000);
      }
      if (rejected.length > 0) setRejections((r) => [...r, ...rejected]);
      if (accepted.length === 0) return;

      // ⚠ `& { file: File }` — every row created HERE has a local `File` (only a SEEDED row
      // does not), which is what lets the `runUpload` loop below stay assertion-free.
      // The content type is resolved ONCE here (an empty browser MIME falls back to the
      // extension) and carried on the row, so presign, the PUT header, confirm and Retry agree.
      // `partitionFiles` already dropped anything that resolves to null; the guard narrows it.
      const newRows: (UploadRow & { file: File })[] = [];
      for (const file of accepted) {
        const contentType = resolveDocumentContentType(file);
        if (contentType === null) continue;
        newRows.push({
          id: crypto.randomUUID(),
          file,
          fileName: file.name,
          sizeBytes: file.size,
          contentType,
          status: 'uploading',
          progress: 0,
          ref: null,
        });
      }
      if (newRows.length === 0) return;
      commitRows((prev) => [...prev, ...newRows]);
      // runUpload never rejects (it catches internally + patches the row);
      // .catch keeps it floating-safe.
      for (const row of newRows) runUpload(row.id, row.file, row.contentType).catch(() => {});
    },
    [commitRows, runUpload, dismissRejection, maxDocuments]
  );

  const removeRow = useCallback(
    (id: string) => {
      const row = rowsRef.current.find((r) => r.id === id);
      // Abort an in-flight upload.
      const xhr = xhrRefs.current[id];
      if (xhr) {
        xhr.abort();
        delete xhrRefs.current[id];
      }
      // Best-effort R2 delete for a confirmed object (not yet persisted in DB).
      if (row?.ref) {
        removeProjectDocumentAction({ key: row.ref.r2Key }).catch(() => {});
      }
      commitRows((prev) => prev.filter((r) => r.id !== id));
    },
    [commitRows]
  );

  const retryRow = useCallback(
    (id: string) => {
      const row = rowsRef.current.find((r) => r.id === id);
      // A seeded row carries no `File` — it is already confirmed and can never be `failed`, so
      // Retry is not rendered for it. The guard keeps that structural fact type-safe.
      if (row?.file) runUpload(id, row.file, row.contentType).catch(() => {});
    },
    [runUpload]
  );

  return {
    rows,
    rejections,
    atCap: rows.length >= maxDocuments,
    maxDocuments,
    addFiles,
    removeRow,
    retryRow,
    dismissRejection,
  };
}
