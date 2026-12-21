import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('server-only', () => ({}));

const { mockFindById } = vi.hoisted(() => ({ mockFindById: vi.fn() }));

vi.mock('@balo/db', () => ({
  proposalsRepository: { findById: (...a: unknown[]) => mockFindById(...a) },
}));

import { loadCurrentSubmittedProposal } from './load-current-submitted-proposal';

const LIVE = { id: 'p-1', status: 'submitted', relationshipId: 'rel-1', isCurrent: true };

describe('loadCurrentSubmittedProposal', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('returns the proposal when it is submitted, current and on the claimed relationship', async () => {
    mockFindById.mockResolvedValue(LIVE);
    await expect(loadCurrentSubmittedProposal('p-1', 'rel-1')).resolves.toEqual(LIVE);
    expect(mockFindById).toHaveBeenCalledWith('p-1');
  });

  it.each([
    ['missing', undefined],
    ['not submitted', { ...LIVE, status: 'changes_requested' }],
    ['not current', { ...LIVE, isCurrent: false }],
    ['on another relationship', { ...LIVE, relationshipId: 'rel-2' }],
  ])('returns undefined when the proposal is %s', async (_label, proposal) => {
    mockFindById.mockResolvedValue(proposal);
    await expect(loadCurrentSubmittedProposal('p-1', 'rel-1')).resolves.toBeUndefined();
  });
});
