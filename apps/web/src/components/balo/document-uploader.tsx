'use client';

import { useCallback, useRef, useState } from 'react';
import { motion, AnimatePresence, useReducedMotion } from 'motion/react';
import {
  Upload,
  FileText,
  Image as ImageIcon,
  X,
  Loader2,
  RotateCw,
  AlertCircle,
  CheckCircle2,
} from 'lucide-react';
import { cn } from '@/lib/utils';
import type { ProjectDocumentRef } from '@/lib/project-request/actions/schemas';
import { MAX_TEXT_DOCUMENT_LABEL } from '@balo/shared/project-requests';
import { formatBytes, DOCUMENT_ACCEPT, MAX_DOCUMENTS } from './document-uploader/upload-file';
import { rejectionKey, useDocumentUploads } from './document-uploader/use-document-uploads';
import {
  DocumentShareTag,
  DocumentShareToggle,
  type DocumentSharing,
} from './document-uploader/document-share-controls';

interface DocumentUploaderProps {
  /**
   * ⚠⚠ BAL-254 W1 — THE ROWS THIS UPLOADER STARTS WITH. Read ONCE, on mount, into the
   * component's own row state; it is not a controlled value and later changes are ignored.
   *
   * Why it exists: this component owns its rows, and `onDocumentsChange` REPLACES the caller's
   * document list wholesale. Every caller that unmounts and remounts it while a draft already
   * holds documents — the review step's "Change source documents" link, and review → Edit →
   * the manual step's own uploader — therefore landed on an EMPTY dropzone, and the first file
   * added there emitted a one-element list that silently dropped the originals from both the
   * parse input and the request's attachments. Seeding closes that: the remount shows what the
   * draft holds, and adding a file appends to it.
   */
  initialDocuments?: readonly ProjectDocumentRef[];
  /** Bubbles the current set of CONFIRMED document refs (for submit + draft). */
  onDocumentsChange: (docs: ProjectDocumentRef[]) => void;
  /** Bubbles whether any upload is still in flight (gates submit). */
  onUploadingChange?: (uploading: boolean) => void;
  /**
   * BAL-582 (D1) — present means the caller is signed out. A click or a drop onto the dropzone
   * calls this instead of opening the file picker / starting an upload, so no file ever reaches
   * the presign action while signed out. Absent (every other caller) → unchanged behaviour.
   */
  onRequireAuth?: () => void;
  /**
   * BAL-589 — the cap this INSTANCE enforces, defaulting to {@link MAX_DOCUMENTS}.
   * A case mount reserves one slot per case-file copy already selected in `CaseFilePicker` (those
   * never become rows here — see `ProjectDraft.caseFileSelections`'s docblock) by passing
   * `MAX_DOCUMENTS - caseCopyCount`, so the shared cap is never exceeded across the two surfaces.
   */
  maxDocuments?: number;
  /**
   * BAL-721 — raise mode only. Present: every confirmed row gets a "Share with the expert and
   * client" tick and a Shared / Brief only tag. Absent (every other caller): rows are unchanged.
   */
  documentSharing?: DocumentSharing;
}

function isImageType(type: string): boolean {
  return type.startsWith('image/');
}

/**
 * Multi-file project-document uploader. Generalises the avatar `photo-upload`
 * presign→PUT→confirm flow to many files with per-file state + real per-file
 * progress (XHR `upload.onprogress`). Client guards (type/size/count) run BEFORE
 * any network call; the server confirm action re-checks as the source of truth.
 * Holds only CONFIRMED refs for submit/draft; in-flight/failed rows are never
 * persisted.
 */
export function DocumentUploader({
  initialDocuments,
  onDocumentsChange,
  onUploadingChange,
  onRequireAuth,
  maxDocuments = MAX_DOCUMENTS,
  documentSharing,
}: Readonly<DocumentUploaderProps>): React.JSX.Element {
  const reduce = useReducedMotion();
  const { rows, rejections, atCap, addFiles, removeRow, retryRow } = useDocumentUploads({
    initialDocuments,
    onDocumentsChange,
    onUploadingChange,
    maxDocuments,
  });
  const [isDragging, setIsDragging] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const handleInputChange = useCallback(
    (e: React.ChangeEvent<HTMLInputElement>) => {
      const files = e.target.files ? Array.from(e.target.files) : [];
      if (files.length > 0) addFiles(files);
      e.target.value = '';
    },
    [addFiles]
  );

  const handleDrop = useCallback(
    (e: React.DragEvent) => {
      e.preventDefault();
      setIsDragging(false);
      // BAL-582 (D1) — signed out: a drop never reaches the presign action.
      if (onRequireAuth) {
        onRequireAuth();
        return;
      }
      const files = Array.from(e.dataTransfer.files);
      if (files.length > 0) addFiles(files);
    },
    [addFiles, onRequireAuth]
  );

  const openPicker = useCallback(() => fileInputRef.current?.click(), []);

  let dropLabel: string;
  if (isDragging) dropLabel = 'Drop to attach';
  else if (rows.length === 0) dropLabel = 'Drag files here or browse';
  else dropLabel = `Add more — ${rows.length} of ${maxDocuments}`;

  return (
    <div className="space-y-3">
      {/* Drop zone / cap note */}
      {atCap ? (
        <p className="border-border bg-muted/30 text-muted-foreground rounded-xl border border-dashed px-4 py-3 text-center text-[13px]">
          {maxDocuments} of {maxDocuments} attached
        </p>
      ) : (
        <button
          type="button"
          onClick={() => (onRequireAuth ? onRequireAuth() : openPicker())}
          onDragOver={(e) => {
            e.preventDefault();
            setIsDragging(true);
          }}
          onDragLeave={(e) => {
            e.preventDefault();
            setIsDragging(false);
          }}
          onDrop={handleDrop}
          className={cn(
            'focus-visible:ring-ring flex w-full flex-col items-center justify-center gap-2 rounded-xl border-2 border-dashed px-4 py-8 text-center transition-colors focus-visible:ring-2 focus-visible:outline-none',
            isDragging
              ? 'border-primary bg-primary/[0.04]'
              : 'border-border bg-muted/30 hover:border-primary/40'
          )}
        >
          <Upload className="text-muted-foreground h-6 w-6" aria-hidden="true" />
          <span className="text-foreground text-sm font-semibold">{dropLabel}</span>
          <span className="text-muted-foreground text-xs">
            PDF, PNG, JPEG, WEBP, TXT or VTT · up to {MAX_DOCUMENTS} files · 5 MB each; TXT and VTT
            files up to {MAX_TEXT_DOCUMENT_LABEL}
          </span>
        </button>
      )}

      <input
        ref={fileInputRef}
        type="file"
        multiple
        accept={DOCUMENT_ACCEPT}
        onChange={handleInputChange}
        className="hidden"
      />

      {/* Rejection rows (transient) */}
      <AnimatePresence initial={false}>
        {rejections.map((rej) => (
          <motion.p
            key={rejectionKey(rej)}
            initial={reduce ? false : { opacity: 0, y: 4 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0 }}
            role="alert"
            className="text-destructive flex items-center gap-2 text-[13px]"
          >
            <AlertCircle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            {rej.message}
          </motion.p>
        ))}
      </AnimatePresence>

      {/* File rows */}
      <AnimatePresence initial={false}>
        {rows.map((row) => {
          const Glyph = isImageType(row.contentType) ? ImageIcon : FileText;
          const failed = row.status === 'failed';
          return (
            <motion.div
              key={row.id}
              layout
              initial={reduce ? false : { opacity: 0, y: 8 }}
              animate={
                failed && !reduce ? { opacity: 1, y: 0, x: [0, -4, 4, 0] } : { opacity: 1, y: 0 }
              }
              exit={reduce ? { opacity: 0 } : { opacity: 0, height: 0 }}
              transition={{ duration: 0.2 }}
              className="border-border bg-card flex items-center gap-3 rounded-lg border p-3"
            >
              <Glyph className="text-muted-foreground h-5 w-5 shrink-0" aria-hidden="true" />
              <div className="min-w-0 flex-1">
                <p className="text-foreground truncate text-sm font-medium">{row.fileName}</p>
                <p className="text-muted-foreground font-mono text-xs tabular-nums">
                  {formatBytes(row.sizeBytes)}
                </p>
                {documentSharing && row.ref && (
                  <DocumentShareToggle
                    r2Key={row.ref.r2Key}
                    fileName={row.fileName}
                    sharing={documentSharing}
                  />
                )}
                {row.status === 'uploading' && (
                  <div
                    className="bg-muted mt-1.5 h-1 overflow-hidden rounded-full"
                    role="progressbar"
                    aria-valuenow={row.progress}
                    aria-valuemin={0}
                    aria-valuemax={100}
                    aria-label={`Uploading ${row.fileName}`}
                  >
                    <div
                      className="bg-primary h-full transition-[width] duration-150"
                      style={{ width: `${row.progress}%` }}
                    />
                  </div>
                )}
              </div>

              {/* Status region */}
              <div className="flex shrink-0 items-center gap-2">
                {row.status === 'uploading' && (
                  <span className="text-muted-foreground inline-flex items-center gap-1.5 text-xs">
                    <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                    {row.progress}%
                  </span>
                )}
                {row.status === 'success' && documentSharing && row.ref && (
                  <DocumentShareTag
                    shared={documentSharing.isShared(row.ref.r2Key)}
                    readByBrief={
                      documentSharing.isReadByBrief?.(row.ref.r2Key) ?? documentSharing.readByBrief
                    }
                  />
                )}
                {row.status === 'success' && !documentSharing && (
                  <span className="text-success inline-flex items-center gap-1.5 text-xs font-medium">
                    <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" /> Attached
                  </span>
                )}
                {/*
                  ⚠ 44px MINIMUM HIT AREA on both controls (BAL-254 fix round F13). The AI brief
                  path is the first touch-first surface in the product — people attach photos of
                  a whiteboard from a phone — and Retry/Remove sit millimetres apart on a row.
                  The GLYPH stays at h-3.5; only the tappable box grows, so the density is
                  unchanged while the target clears the WCAG 2.5.5 / platform 44px guidance.
                */}
                {failed && (
                  <button
                    type="button"
                    onClick={() => retryRow(row.id)}
                    className="text-destructive hover:bg-destructive/10 focus-visible:ring-ring inline-flex min-h-11 items-center gap-1 rounded-md px-2.5 py-1 text-xs font-semibold focus-visible:ring-2 focus-visible:outline-none"
                  >
                    <RotateCw className="h-3.5 w-3.5" aria-hidden="true" /> Retry
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => removeRow(row.id)}
                  aria-label={`Remove ${row.fileName}`}
                  className="text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:ring-ring inline-flex h-11 w-11 items-center justify-center rounded-md transition-colors focus-visible:ring-2 focus-visible:outline-none"
                >
                  <X className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              </div>
            </motion.div>
          );
        })}
      </AnimatePresence>
    </div>
  );
}
