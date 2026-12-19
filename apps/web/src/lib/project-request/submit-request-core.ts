import 'server-only';

import { expertsRepository, referenceDataRepository } from '@balo/db';
import { isSessionOwnedProjectDocumentKey } from '@balo/shared/project-requests';
import { isDescriptionEmpty } from '@/components/balo/rich-text/plain-text';
import { log } from '@/lib/logging';
import { publishNotificationEvent } from '@/lib/notifications/publish';
import { sanitizeProjectHtml } from '@/lib/sanitize/project-html';
import { headProjectDocument } from '@/lib/storage/project-document';
import { describeR2ErrorForLog } from '@/lib/storage/r2-error-log';
import type { ProjectRequestInput } from './actions/schemas';

/**
 * The submit steps the client panel's action and BAL-693's staff-raised action share, so a brief is
 * sanitised, scope-checked and taxonomy-checked by ONE definition. Not `'use server'`: these are
 * helpers, not endpoints, and take the owner scope from the CALLER (always the session, never
 * client input).
 */

export const SUBMIT_GENERIC_ERROR = 'Something went wrong sending your request. Please try again.';
const EXPERT_UNAVAILABLE_ERROR =
  "This expert isn't taking on new work right now. Choose Get matched instead and we'll find someone with similar experience.";

/**
 * BAL-709 — the copy when a draft's upload was removed by the 60-day retention sweep. Names the
 * file(s) so the client knows which to attach again.
 */
export function documentsNoLongerAvailableError(fileNames: readonly string[]): string {
  const [only] = fileNames;
  if (fileNames.length === 1 && only !== undefined) {
    return `One of your files (${only}) is no longer available — remove it and attach it again.`;
  }
  return `Some of your files (${fileNames.join(', ')}) are no longer available — remove them and attach them again.`;
}

export type PrepareSubmissionResult = { ok: true; safeHtml: string } | { ok: false; error: string };

/**
 * Sanitise the brief (the security boundary), reject an empty one, reject any document whose R2 key
 * falls outside the session's scope, reject any document the retention sweep has since removed, and
 * reject unknown taxonomy ids.
 *
 * ⚠ `owner` is the SESSION's company and user. For a staff-raised request that is the staff
 * member's own workspace — the uploads were presigned under that prefix and nothing downstream
 * derives a company from a key prefix (BAL-693 D6). The `entry:home` draft is not user-scoped and
 * survives sign-in, so a key from a different session could otherwise be carried into a submit.
 */
export async function prepareProjectRequestSubmission(
  owner: { userId: string; companyId: string },
  input: ProjectRequestInput
): Promise<PrepareSubmissionResult> {
  const safeHtml = sanitizeProjectHtml(input.description);
  if (isDescriptionEmpty(safeHtml)) {
    log.warn('Project request description empty after sanitise', { userId: owner.userId });
    return { ok: false, error: 'Add a few words about what you need.' };
  }

  const foreignDocumentCount = input.documents.filter(
    (d) => !isSessionOwnedProjectDocumentKey(d.r2Key, owner)
  ).length;
  if (foreignDocumentCount > 0) {
    log.warn('Project request rejected — document key outside session scope', {
      userId: owner.userId,
      companyId: owner.companyId,
      documentCount: input.documents.length,
      foreignDocumentCount,
    });
    return {
      ok: false,
      error: "One or more attached files can't be used. Remove and re-attach them.",
    };
  }

  const documentCheck = await checkDocumentsStillStored(owner.userId, input);
  if (documentCheck !== null) return documentCheck;

  // Unknown IDs are rejected (not silently dropped) — surfaces tampering and keeps the junction
  // `restrict` FKs from ever firing.
  const vertical = await referenceDataRepository.getSalesforceVertical();
  const [tagGroups, productCats] = await Promise.all([
    referenceDataRepository.getProjectTagsByVertical(vertical.id),
    referenceDataRepository.getProductsByVertical(vertical.id),
  ]);
  const allowedTagIds = new Set(tagGroups.flatMap((g) => g.tags.map((t) => t.id)));
  const allowedProductIds = new Set(productCats.flatMap((c) => c.products.map((p) => p.id)));
  const unknownTagIds = input.tagIds.filter((id) => !allowedTagIds.has(id));
  const unknownProductIds = input.productIds.filter((id) => !allowedProductIds.has(id));
  if (unknownTagIds.length > 0 || unknownProductIds.length > 0) {
    log.warn('Project request rejected — unknown taxonomy ids', {
      userId: owner.userId,
      unknownTagIds,
      unknownProductIds,
    });
    return { ok: false, error: 'Some of your selections are no longer available.' };
  }

  return { ok: true, safeHtml };
}

/**
 * HEADs every attached document (at most `MAX_DOCUMENTS`). Returns the refusal, or `null` when all
 * are present. A check that could not run is the generic failure, not "file missing": only a
 * genuine not-found means the sweep took the file. Never logs a key or a file name. Callers pass at
 * least one file name (`documentsNoLongerAvailableError` assumes a non-empty list).
 */
async function checkDocumentsStillStored(
  userId: string,
  input: ProjectRequestInput
): Promise<{ ok: false; error: string } | null> {
  if (input.documents.length === 0) return null;
  const documentCount = input.documents.length;

  let statuses: Array<'present' | 'missing'>;
  try {
    statuses = await Promise.all(input.documents.map((d) => headProjectDocument(d.r2Key)));
  } catch (error) {
    log.error('Project request document check failed', {
      userId,
      documentCount,
      ...describeR2ErrorForLog(error),
    });
    return { ok: false, error: SUBMIT_GENERIC_ERROR };
  }

  const missingNames = input.documents
    .filter((_, index) => statuses[index] === 'missing')
    .map((d) => d.fileName);
  if (missingNames.length === 0) return null;

  log.warn('Project request rejected — document no longer in storage', {
    userId,
    documentCount,
    missingDocumentCount: missingNames.length,
  });
  return { ok: false, error: documentsNoLongerAvailableError(missingNames) };
}

/**
 * A `direct` request to an expert who can't take new work is rejected here, not only in the UI: the
 * client's eligibility view can be stale or bypassed. A no-op for `match` (or when no expert was
 * resolved), so the caller can call this unconditionally.
 */
export async function authorizeDirectEligibility(
  sendTo: 'direct' | 'match',
  expertProfileId: string | null,
  userId: string
): Promise<{ ok: true } | { ok: false; error: string; code: 'expert_unavailable' }> {
  if (sendTo !== 'direct' || expertProfileId === null) {
    return { ok: true };
  }
  const eligibility = await expertsRepository.findNewWorkEligibility(expertProfileId);
  if (!eligibility.eligible) {
    log.warn('Project request rejected — expert not taking on new work', {
      userId,
      expertProfileId,
      reason: eligibility.reason,
    });
    return { ok: false, error: EXPERT_UNAVAILABLE_ERROR, code: 'expert_unavailable' };
  }
  return { ok: true };
}

/**
 * Publish the routing-appropriate event (fire-and-forget — a notification failure must never fail
 * the submit).
 */
export function publishProjectRequestSubmitted(params: {
  created: { id: string; title: string };
  companyId: string;
  sendTo: 'direct' | 'match';
  expertProfileId: string | null;
  tagIds: string[];
  productIds: string[];
  documentCount: number;
  sourceCase: { id: string; title: string } | null;
}): void {
  const {
    created,
    companyId,
    sendTo,
    expertProfileId,
    tagIds,
    productIds,
    documentCount,
    sourceCase,
  } = params;

  if (sendTo === 'direct' && expertProfileId !== null) {
    publishNotificationEvent('project.request_submitted', {
      correlationId: created.id,
      projectRequestId: created.id,
      expertProfileId,
      companyId,
      title: created.title,
      sendTo: 'direct',
      tagIds,
      productIds,
      documentCount,
      // BAL-589 — only the DIRECT publish carries this; the match publish is unchanged
      // even when a case conversion is routed to match (the "Get matched instead" fallback).
      ...(sourceCase ? { sourceCase } : {}),
    }).catch(() => {
      // publishNotificationEvent logs internally
    });
    return;
  }

  publishNotificationEvent('project.match_requested', {
    correlationId: created.id,
    projectRequestId: created.id,
    companyId,
    title: created.title,
    tagIds,
    productIds,
    documentCount,
  }).catch(() => {
    // publishNotificationEvent logs internally
  });
}
