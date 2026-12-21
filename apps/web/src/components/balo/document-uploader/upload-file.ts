/**
 * Pure helpers + the XHR PUT used by the document uploader. Isolated from the
 * component so the validation logic and the progress-bearing upload are
 * unit-testable (the component mocks the Server Actions + this PUT).
 */

import {
  MAX_TEXT_DOCUMENT_BYTES,
  isTextProjectDocumentContentType,
  type ProjectDocumentContentType,
} from '@balo/shared/project-requests';
import {
  PROJECT_DOCUMENT_CONTENT_TYPES,
  MAX_DOCUMENT_BYTES,
  MAX_DOCUMENTS,
} from '@/lib/project-request/actions/schemas';

export { MAX_DOCUMENT_BYTES, MAX_DOCUMENTS };

/** Accept attribute for the hidden file input. */
export const DOCUMENT_ACCEPT = '.pdf,image/png,image/jpeg,image/webp,.txt,text/plain,.vtt,text/vtt';

const ALLOWED_TYPES = new Set<string>(PROJECT_DOCUMENT_CONTENT_TYPES);

/** Text extensions browsers often report with an empty MIME type (notably `.vtt`). */
const EXTENSION_CONTENT_TYPES: ReadonlyMap<string, ProjectDocumentContentType> = new Map([
  ['txt', 'text/plain'],
  ['vtt', 'text/vtt'],
]);

export type RejectionReason = 'type' | 'size' | 'overflow';

export interface FileRejection {
  fileName: string;
  reason: RejectionReason;
  /** Human-readable, ready to toast / render. */
  message: string;
}

/** Format a byte count to a short "X.Y MB" / "X KB" string. */
export function formatBytes(bytes: number): string {
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  if (bytes >= 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${bytes} B`;
}

/**
 * The content type to upload a file as, or `null` when it is not allowed. A listed MIME type is
 * used as reported; an EMPTY one is resolved from the lower-cased extension (`.txt`, `.vtt`). A
 * non-empty type that is not listed is never rescued by its extension. ⚠ The presign signs
 * `ContentType`, so this single resolved value must reach presign, the PUT header and confirm.
 */
export function resolveDocumentContentType(file: File): ProjectDocumentContentType | null {
  if (ALLOWED_TYPES.has(file.type)) return file.type as ProjectDocumentContentType;
  if (file.type !== '') return null;
  const dot = file.name.lastIndexOf('.');
  if (dot < 0) return null;
  return EXTENSION_CONTENT_TYPES.get(file.name.slice(dot + 1).toLowerCase()) ?? null;
}

/** True when the file resolves to an allow-listed content type. */
export function isAllowedType(file: File): boolean {
  return resolveDocumentContentType(file) !== null;
}

export interface PartitionResult {
  /** Files that passed type/size AND fit within the remaining slots. */
  accepted: File[];
  /** Files rejected for type, size, or overflow (with ready messages). */
  rejected: FileRejection[];
}

/** The text cap as users read it: decimal kilobytes, so 300,000 bytes reads "300 KB". */
const TEXT_LIMIT_LABEL = `${Math.round(MAX_TEXT_DOCUMENT_BYTES / 1000)} KB`;

/** The rejection for a file over its type's size cap, or `null` when it fits. */
function rejectOversize(file: File, contentType: ProjectDocumentContentType): FileRejection | null {
  if (isTextProjectDocumentContentType(contentType)) {
    if (file.size <= MAX_TEXT_DOCUMENT_BYTES) return null;
    return {
      fileName: file.name,
      reason: 'size',
      message: `${file.name} is ${formatBytes(file.size)} — text files can be up to ${TEXT_LIMIT_LABEL}.`,
    };
  }
  if (file.size <= MAX_DOCUMENT_BYTES) return null;
  return {
    fileName: file.name,
    reason: 'size',
    message: `${file.name} is ${formatBytes(file.size)} — files must be 5 MB or smaller.`,
  };
}

/**
 * Validate + partition an incoming selection BEFORE any network call (the server
 * confirm action re-checks as the source of truth). Enforces: type ∈ allow-list,
 * size ≤ 5 MB (≤ 300 KB for a text file), total count ≤ 4 (overflow beyond the remaining slots is rejected,
 * accepting up to what fits — design §2.6).
 */
export function partitionFiles(files: File[], currentCount: number): PartitionResult {
  const accepted: File[] = [];
  const rejected: FileRejection[] = [];
  let remaining = Math.max(0, MAX_DOCUMENTS - currentCount);

  for (const file of files) {
    const contentType = resolveDocumentContentType(file);
    if (contentType === null) {
      rejected.push({
        fileName: file.name,
        reason: 'type',
        message: `${file.name} isn't a supported type. Use PDF, PNG, JPEG, WEBP, TXT or VTT.`,
      });
      continue;
    }
    const sizeRejection = rejectOversize(file, contentType);
    if (sizeRejection !== null) {
      rejected.push(sizeRejection);
      continue;
    }
    if (remaining <= 0) {
      rejected.push({
        fileName: file.name,
        reason: 'overflow',
        message: `You can attach up to ${MAX_DOCUMENTS} files. ${file.name} not added.`,
      });
      continue;
    }
    accepted.push(file);
    remaining -= 1;
  }

  return { accepted, rejected };
}

export interface XhrUploadOptions {
  url: string;
  file: File;
  /**
   * The resolved content type; must equal the one the presign signed. Defaults to `file.type`,
   * which is only right for a caller whose files always carry a browser-reported MIME type.
   */
  contentType?: string;
  onProgress: (pct: number) => void;
  /** Receives the live XHR so the caller can abort (remove/cancel). */
  onStart?: (xhr: XMLHttpRequest) => void;
}

/**
 * PUT a file to a presigned URL with real upload progress via
 * `XMLHttpRequest.upload.onprogress` (bare `fetch` can't report progress).
 * Resolves on 2xx, rejects on error / abort / non-2xx.
 */
export function putWithProgress({
  url,
  file,
  contentType,
  onProgress,
  onStart,
}: XhrUploadOptions): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('PUT', url);
    xhr.setRequestHeader('Content-Type', contentType ?? file.type);

    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable) {
        onProgress(Math.round((event.loaded / event.total) * 100));
      }
    };
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        onProgress(100);
        resolve();
      } else {
        reject(new Error(`Upload failed with status ${xhr.status}`));
      }
    };
    xhr.onerror = () => reject(new Error('Upload failed'));
    xhr.onabort = () => reject(new Error('Upload aborted'));

    onStart?.(xhr);
    xhr.send(file);
  });
}
