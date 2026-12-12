import 'server-only';

import { proposalPdfKey } from '@/lib/storage/proposal-pdf';
import {
  ensureClientProposalPdf,
  freezeAcceptedProposalPdf,
  type ClientPdfTarget,
} from './ensure-client-pdf';

/**
 * Guarantee the R2 object an emailed proposal attachment points at, and return its key. An
 * `accepted` proposal attaches its frozen copy (BAL-668); every other status force-regenerates
 * the versioned client PDF (BAL-386). Shared by the colleague share and the contact send
 * (BAL-694), so the two can never drift. Callers run it BEFORE any write so the delivery worker
 * finds the object by key across BullMQ retries.
 */
export async function prepareProposalAttachmentKey(target: ClientPdfTarget): Promise<string> {
  if (target.proposal.status === 'accepted') {
    const { key } = await freezeAcceptedProposalPdf(target);
    return key;
  }
  await ensureClientProposalPdf(target);
  return proposalPdfKey(target.proposal.id);
}
