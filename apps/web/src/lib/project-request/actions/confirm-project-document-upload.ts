'use server';
import 'server-only';

import { HeadObjectCommand } from '@aws-sdk/client-s3';
import { withAuth } from '@/lib/auth/with-auth';
import { r2Client, R2_BUCKET } from '@/lib/storage/r2';
import {
  deleteProjectDocumentFromR2,
  ALLOWED_CONTENT_TYPES,
  MAX_DOCUMENT_BYTES,
} from '@/lib/storage/project-document';
import { describeR2ErrorForLog } from '@/lib/storage/r2-error-log';
import {
  isSessionOwnedProjectDocumentKey,
  isTextProjectDocumentContentType,
  MAX_TEXT_DOCUMENT_BYTES,
  MAX_TEXT_DOCUMENT_LABEL,
} from '@balo/shared/project-requests';
import { log } from '@/lib/logging';

export interface ConfirmProjectDocumentUploadInput {
  key: string;
  fileName: string;
  contentType: string;
  sizeBytes: number;
}

export interface ConfirmedProjectDocument {
  r2Key: string;
  fileName: string;
  contentType: string;
  sizeBytes: number;
}

export interface ConfirmProjectDocumentUploadResult {
  success: boolean;
  document?: ConfirmedProjectDocument;
  error?: string;
}

/**
 * Server source of truth for an uploaded project document. Validates the key is
 * scoped to the session's company + user, HEAD-checks the R2 object's real size
 * and type (a text file against the tighter 300 KB cap), and returns a TRUSTED ref the client holds in its draft. Does NOT
 * write to the DB — the document row is created transactionally at submit.
 */
export const confirmProjectDocumentUploadAction = withAuth(
  async (
    session,
    input: ConfirmProjectDocumentUploadInput
  ): Promise<ConfirmProjectDocumentUploadResult> => {
    try {
      // 1. Validate key shape + scope (company/user from session, never client) — the Ruling A
      //    gate, ONE definition shared with `startProjectBriefParseAction`.
      if (
        !isSessionOwnedProjectDocumentKey(input.key, {
          companyId: session.user.companyId,
          userId: session.user.id,
        })
      ) {
        return { success: false, error: 'Invalid upload key.' };
      }

      // 2. Verify the object in R2 — size + type are re-checked from the source.
      const head = await r2Client.send(
        new HeadObjectCommand({ Bucket: R2_BUCKET, Key: input.key })
      );

      const contentLength = head.ContentLength;
      if (!contentLength || contentLength > MAX_DOCUMENT_BYTES) {
        deleteProjectDocumentFromR2(input.key).catch(() => {});
        return {
          success: false,
          error: 'Uploaded file is too large. Please try a smaller file.',
        };
      }

      // R2's stored content type is authoritative; fall back to the client claim.
      const resolvedContentType = head.ContentType ?? input.contentType;
      if (!ALLOWED_CONTENT_TYPES.has(resolvedContentType)) {
        deleteProjectDocumentFromR2(input.key).catch(() => {});
        return { success: false, error: 'This file type is not supported.' };
      }

      // Text is held to a tighter cap than a PDF: it reaches the model as raw tokens.
      if (
        isTextProjectDocumentContentType(resolvedContentType) &&
        contentLength > MAX_TEXT_DOCUMENT_BYTES
      ) {
        deleteProjectDocumentFromR2(input.key).catch(() => {});
        return {
          success: false,
          error: `Text files can be up to ${MAX_TEXT_DOCUMENT_LABEL}. Please try a smaller file.`,
        };
      }

      log.info('Project document upload confirmed', {
        userId: session.user.id,
        companyId: session.user.companyId,
        sizeBytes: contentLength,
      });

      return {
        success: true,
        document: {
          r2Key: input.key,
          fileName: input.fileName,
          contentType: resolvedContentType,
          sizeBytes: contentLength,
        },
      };
    } catch (error) {
      log.error('Failed to confirm project document upload', {
        userId: session.user.id,
        companyId: session.user.companyId,
        ...describeR2ErrorForLog(error),
      });
      return { success: false, error: 'Failed to save document. Please try again.' };
    }
  }
);
