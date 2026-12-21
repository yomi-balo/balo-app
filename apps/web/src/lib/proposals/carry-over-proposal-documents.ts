import 'server-only';

import {
  proposalDocumentsRepository,
  type ProposalDocument,
  type ProposalDocumentKind,
} from '@balo/db';
import { mapWithConcurrency } from '@balo/shared/async';
import { log } from '@/lib/logging';
import {
  copyProposalDocumentObject,
  generateProposalDocumentKey,
} from '@/lib/storage/proposal-document';

/**
 * Best-effort carry-over of one proposal's documents onto another. Each source R2 object is
 * copied to a FRESH key (the `proposal_documents.r2Key` index is globally unique, so the source
 * key can't be reused) and re-registered on the destination with the kind `kindOf` picks. A
 * per-document failure is error-logged (so it reaches Sentry: the destination is now missing an
 * attachment the client saw) and skipped: it must never fail the caller, whose header and
 * children are already committed.
 *
 * Sequential on purpose (concurrency 1): the destination's attachments are listed by `createdAt`,
 * so inserting one at a time in the source's order keeps them in the order the client saw.
 */
export async function carryOverProposalDocuments(
  fromProposalId: string,
  toProposalId: string,
  kindOf: (doc: ProposalDocument) => ProposalDocumentKind
): Promise<void> {
  const documents = await proposalDocumentsRepository.listByProposal(fromProposalId);
  await mapWithConcurrency(documents, 1, (doc) =>
    carryOverOne(doc, fromProposalId, toProposalId, kindOf(doc))
  );
}

/** Copies one document; a failure is warn-logged and skipped, never thrown. */
async function carryOverOne(
  doc: ProposalDocument,
  fromProposalId: string,
  toProposalId: string,
  kind: ProposalDocumentKind
): Promise<void> {
  try {
    const destKey = generateProposalDocumentKey(toProposalId, doc.uploadedByUserId);
    await copyProposalDocumentObject(doc.r2Key, destKey);
    await proposalDocumentsRepository.addDocument({
      proposalId: toProposalId,
      r2Key: destKey,
      fileName: doc.fileName,
      contentType: doc.contentType,
      sizeBytes: doc.sizeBytes,
      kind,
      uploadedByUserId: doc.uploadedByUserId,
    });
  } catch (error) {
    log.error('Proposal document carryover failed (skipped)', {
      fromProposalId,
      toProposalId,
      sourceDocumentId: doc.id,
      error: error instanceof Error ? error.message : String(error),
      stack: error instanceof Error ? error.stack : undefined,
    });
  }
}
