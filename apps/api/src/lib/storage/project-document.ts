import { DeleteObjectCommand, ListObjectsV2Command } from '@aws-sdk/client-s3';
import {
  PROJECT_DOCUMENT_KEY_PATTERN,
  PROJECT_DOCUMENT_PREFIX,
} from '@balo/shared/project-requests';
import { r2Client, R2_BUCKET } from './r2.js';

/** One object under the project-documents space, as the retention sweep sees it. */
export interface StoredProjectDocument {
  readonly key: string;
  readonly lastModified: Date;
}

export interface ProjectDocumentPage {
  readonly objects: readonly StoredProjectDocument[];
  /** Set only when R2 reports the listing as truncated. */
  readonly nextContinuationToken: string | undefined;
}

/**
 * List one page (R2's default 1000 keys) of the project-documents space.
 *
 * ⚠ THE PREFIX IS FIXED HERE, NEVER CHOSEN BY THE CALLER. Entries without a key or a
 * `LastModified`, and any key that is not a full `project-documents/{uuid}/{uuid}/{uuid}` shape,
 * are dropped.
 */
export async function listProjectDocumentPage(
  continuationToken?: string
): Promise<ProjectDocumentPage> {
  const response = await r2Client.send(
    new ListObjectsV2Command({
      Bucket: R2_BUCKET,
      Prefix: PROJECT_DOCUMENT_PREFIX,
      ContinuationToken: continuationToken,
    })
  );
  const objects: StoredProjectDocument[] = [];
  for (const entry of response.Contents ?? []) {
    if (
      entry.Key !== undefined &&
      entry.LastModified !== undefined &&
      PROJECT_DOCUMENT_KEY_PATTERN.test(entry.Key)
    ) {
      objects.push({ key: entry.Key, lastModified: entry.LastModified });
    }
  }
  return {
    objects,
    nextContinuationToken:
      response.IsTruncated === true ? response.NextContinuationToken : undefined,
  };
}

/**
 * Delete one project document by key.
 *
 * ⚠ SHAPE-GUARDED, AND THE MESSAGE NEVER NAMES THE KEY (callers log it). A delete is a
 * credential's worth of power, so a key that is not a full project-document key is refused.
 * Per-key `DeleteObject` (not `DeleteObjects`) isolates failures to the one key.
 */
export async function deleteProjectDocument(key: string): Promise<void> {
  if (!PROJECT_DOCUMENT_KEY_PATTERN.test(key)) {
    throw new Error('Refusing to delete a key outside the project-documents space');
  }
  await r2Client.send(new DeleteObjectCommand({ Bucket: R2_BUCKET, Key: key }));
}
