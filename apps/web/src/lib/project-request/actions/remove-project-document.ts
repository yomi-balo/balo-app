'use server';
import 'server-only';

import { withAuth } from '@/lib/auth/with-auth';
import { deleteProjectDocumentFromR2 } from '@/lib/storage/project-document';
import { describeR2ErrorForLog } from '@/lib/storage/r2-error-log';
import { isSessionOwnedProjectDocumentKey } from '@balo/shared/project-requests';
import { log } from '@/lib/logging';

export interface RemoveProjectDocumentInput {
  key: string;
}

export interface RemoveProjectDocumentResult {
  success: boolean;
  error?: string;
}

/**
 * Best-effort removal of a not-yet-persisted project document from R2 (the draft
 * holds the ref until submit). Validates the key's shape and that it is scoped
 * to the session's company + user before deleting (the shared Ruling A gate).
 * No DB delete — the row does not exist yet.
 */
export const removeProjectDocumentAction = withAuth(
  async (session, input: RemoveProjectDocumentInput): Promise<RemoveProjectDocumentResult> => {
    try {
      if (
        !isSessionOwnedProjectDocumentKey(input.key, {
          companyId: session.user.companyId,
          userId: session.user.id,
        })
      ) {
        return { success: false, error: 'Invalid upload key.' };
      }

      await deleteProjectDocumentFromR2(input.key);

      log.info('Project document removed', {
        userId: session.user.id,
        companyId: session.user.companyId,
      });

      return { success: true };
    } catch (error) {
      log.error('Failed to remove project document', {
        userId: session.user.id,
        companyId: session.user.companyId,
        ...describeR2ErrorForLog(error),
      });
      return { success: false, error: 'Failed to remove document. Please try again.' };
    }
  }
);
