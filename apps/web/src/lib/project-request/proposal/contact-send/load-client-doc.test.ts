import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('server-only', () => ({}));

const { mockHydrate } = vi.hoisted(() => ({ mockHydrate: vi.fn() }));

vi.mock('@balo/db', () => ({
  proposalMilestonesRepository: { listByProposal: vi.fn().mockResolvedValue(['m']) },
  proposalPaymentInstallmentsRepository: { listByProposal: vi.fn().mockResolvedValue(['i']) },
  proposalDocumentsRepository: { listByProposal: vi.fn().mockResolvedValue(['d']) },
  proposalClausesRepository: { listByProposal: vi.fn().mockResolvedValue(['c']) },
}));
vi.mock('@/lib/project-request/proposal-audience-view', () => ({
  hydrateReviewDoc: (...a: unknown[]) => mockHydrate(...a),
}));

import type { Proposal, ProjectRequestWithRelations } from '@balo/db';
import { loadClientReviewDoc } from './load-client-doc';

beforeEach(() => {
  vi.clearAllMocks();
  mockHydrate.mockReturnValue({ id: 'doc-1' });
});

describe('loadClientReviewDoc', () => {
  it('hydrates the proposal with the client audience and its children', async () => {
    const proposal = { id: 'p-1' } as unknown as Proposal;
    const relationship = {
      id: 'r-1',
    } as unknown as ProjectRequestWithRelations['relationships'][number];

    const doc = await loadClientReviewDoc(proposal, relationship, 'Northwind');

    expect(doc).toEqual({ id: 'doc-1' });
    expect(mockHydrate).toHaveBeenCalledWith(proposal, relationship, {
      audience: 'client',
      milestones: ['m'],
      installments: ['i'],
      documents: ['d'],
      clauses: ['c'],
      clientCompanyName: 'Northwind',
    });
  });
});
