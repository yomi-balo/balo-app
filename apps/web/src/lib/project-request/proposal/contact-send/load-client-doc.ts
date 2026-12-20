import 'server-only';

import {
  proposalClausesRepository,
  proposalDocumentsRepository,
  proposalMilestonesRepository,
  proposalPaymentInstallmentsRepository,
  type Proposal,
  type ProjectRequestWithRelations,
} from '@balo/db';
import type { ProposalReviewDoc } from '@/components/balo/project-request/proposal/proposal-review-types';
import { hydrateReviewDoc } from '@/lib/project-request/proposal-audience-view';
import { resolveCompanyTaxBasis } from '@/lib/tax/company-tax-basis';

type Relationship = ProjectRequestWithRelations['relationships'][number];

/**
 * The proposal as the CLIENT sees it: a `'client'`-audience {@link ProposalReviewDoc}, so every
 * figure is the grossed-up client price. The email to the client's contact and the staff
 * preview of it build their summary from this doc and never from the admin doc. It carries the
 * tax preview (BAL-712), resolved live for `companyId`.
 */
export async function loadClientReviewDoc(
  proposal: Proposal,
  relationship: Relationship,
  clientCompanyName: string,
  companyId: string
): Promise<ProposalReviewDoc> {
  const [milestones, installments, documents, clauses, taxBasis] = await Promise.all([
    proposalMilestonesRepository.listByProposal(proposal.id),
    proposalPaymentInstallmentsRepository.listByProposal(proposal.id),
    proposalDocumentsRepository.listByProposal(proposal.id),
    proposalClausesRepository.listByProposal(proposal.id),
    resolveCompanyTaxBasis(companyId),
  ]);
  return hydrateReviewDoc(proposal, relationship, {
    audience: 'client',
    taxBasis,
    milestones,
    installments,
    documents,
    clauses,
    clientCompanyName,
  });
}
