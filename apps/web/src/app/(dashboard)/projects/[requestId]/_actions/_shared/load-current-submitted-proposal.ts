import 'server-only';

import { proposalsRepository, type Proposal } from '@balo/db';

/**
 * Re-load + verify the claimed proposal — never trust the client's claim. Returns
 * the proposal ONLY when it is live, `submitted`, current, and belongs to the
 * claimed relationship; otherwise `undefined` (the action maps that to stale copy).
 *
 * Shared by the client's request-changes action and the staff Ask-to-revise action. It
 * authorises nothing: each caller gates the act before it loads.
 */
export async function loadCurrentSubmittedProposal(
  proposalId: string,
  relationshipId: string
): Promise<Proposal | undefined> {
  const proposal = await proposalsRepository.findById(proposalId);
  if (
    proposal?.status !== 'submitted' ||
    proposal.relationshipId !== relationshipId ||
    !proposal.isCurrent
  ) {
    return undefined;
  }
  return proposal;
}
