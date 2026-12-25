'use client';

import { useCallback, useRef } from 'react';
import { AlertCircle, Loader2, Paperclip, RotateCw, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  DOCUMENT_ACCEPT,
  rejectionKey,
  type UploadRow,
  type UseDocumentUploadsResult,
} from '@/components/balo/document-uploader/use-document-uploads';
import { DESCRIBE_COPY } from './constants';

interface AttachmentChipProps {
  row: UploadRow;
  onRetry: (id: string) => void;
  onRemove: (id: string) => void;
}

function AttachmentChip({
  row,
  onRetry,
  onRemove,
}: Readonly<AttachmentChipProps>): React.JSX.Element {
  const handleRetry = useCallback(() => onRetry(row.id), [onRetry, row.id]);
  const handleRemove = useCallback(() => onRemove(row.id), [onRemove, row.id]);
  return (
    <li className="bg-muted text-foreground inline-flex max-w-full items-center gap-1 rounded-full pl-4 text-sm font-medium">
      {row.status === 'uploading' && (
        <Loader2
          className="text-muted-foreground h-3.5 w-3.5 shrink-0 animate-spin"
          role="img"
          aria-label={`Uploading ${row.fileName}`}
        />
      )}
      {row.status === 'failed' && (
        <AlertCircle className="text-destructive h-3.5 w-3.5 shrink-0" aria-hidden="true" />
      )}
      <span className="truncate">{row.fileName}</span>
      {row.status === 'failed' && (
        <button
          type="button"
          onClick={handleRetry}
          className="text-destructive focus-visible:ring-ring inline-flex min-h-11 shrink-0 items-center gap-1 rounded-full px-2 text-xs font-semibold focus-visible:ring-2 focus-visible:outline-none"
        >
          <RotateCw className="h-3.5 w-3.5" aria-hidden="true" /> Retry
        </button>
      )}
      <button
        type="button"
        onClick={handleRemove}
        aria-label={`Remove ${row.fileName}`}
        className="text-muted-foreground hover:text-foreground focus-visible:ring-ring inline-flex size-11 shrink-0 items-center justify-center rounded-full focus-visible:ring-2 focus-visible:outline-none"
      >
        <X className="h-4 w-4" aria-hidden="true" />
      </button>
    </li>
  );
}

export interface DescribeAttachmentsProps {
  uploads: UseDocumentUploadsResult;
  /** Present means signed out: "Add files" asks for sign-in instead of opening the picker. */
  onRequireAuth?: () => void;
  /** The action beside "Add files". */
  children: React.ReactNode;
}

/** The `describe` box's files: a chip per file, refused-file notes, and the "Add files" button. */
export function DescribeAttachments({
  uploads,
  onRequireAuth,
  children,
}: Readonly<DescribeAttachmentsProps>): React.JSX.Element {
  const { rows, rejections, atCap, maxDocuments, addFiles, removeRow, retryRow } = uploads;
  const inputRef = useRef<HTMLInputElement>(null);

  const handleAddClick = useCallback(() => {
    if (onRequireAuth) {
      onRequireAuth();
      return;
    }
    inputRef.current?.click();
  }, [onRequireAuth]);

  const handleInputChange = useCallback(
    (event: React.ChangeEvent<HTMLInputElement>) => {
      const files = event.target.files ? Array.from(event.target.files) : [];
      if (files.length > 0) addFiles(files);
      event.target.value = '';
    },
    [addFiles]
  );

  return (
    <div className="space-y-2 p-3">
      {rows.length > 0 && (
        <ul className="ph-no-capture flex flex-wrap gap-2">
          {rows.map((row) => (
            <AttachmentChip key={row.id} row={row} onRetry={retryRow} onRemove={removeRow} />
          ))}
        </ul>
      )}
      {rejections.map((rejection) => (
        <p
          key={rejectionKey(rejection)}
          role="alert"
          className="ph-no-capture text-destructive flex items-center gap-2 px-2 text-sm"
        >
          <AlertCircle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          {rejection.message}
        </p>
      ))}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Button
          type="button"
          variant="ghost"
          onClick={handleAddClick}
          disabled={atCap}
          className="min-h-11"
        >
          <Paperclip aria-hidden="true" />
          {atCap ? `${maxDocuments} of ${maxDocuments} attached` : DESCRIBE_COPY.addFiles}
        </Button>
        {children}
      </div>
      <input
        ref={inputRef}
        type="file"
        multiple
        accept={DOCUMENT_ACCEPT}
        onChange={handleInputChange}
        hidden
      />
    </div>
  );
}
