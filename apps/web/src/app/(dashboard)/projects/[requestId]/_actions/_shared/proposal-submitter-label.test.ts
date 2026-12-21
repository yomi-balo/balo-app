import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('server-only', () => ({}));

const mockResolveDisplay = vi.fn();
vi.mock('@/lib/booking/load-booking-context', () => ({
  FALLBACK_EXPERT_PARTY_LABEL: 'An expert',
  resolveBookingExpertDisplay: (...args: unknown[]) => mockResolveDisplay(...args),
}));

const mockAwaitsClaim = vi.fn();
vi.mock('@/lib/client-setup/company-awaiting-claim', () => ({
  companyAwaitsClaim: (...args: unknown[]) => mockAwaitsClaim(...args),
}));

const { log } = vi.hoisted(() => ({ log: { warn: vi.fn() } }));
vi.mock('@/lib/logging', () => ({ log }));

import { proposalSubmitterLabel } from './proposal-submitter-label';

const EXPERT_PROFILE_ID = 'c0000000-0000-4000-8000-000000000001';
const COMPANY_ID = 'c1000000-0000-4000-8000-000000000001';

describe('proposalSubmitterLabel', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockAwaitsClaim.mockResolvedValue(true);
  });

  it('names the person and their agency for an agency expert', async () => {
    mockResolveDisplay.mockResolvedValue({ partyLabel: 'CloudPeak' });
    await expect(
      proposalSubmitterLabel(
        { firstName: 'Priya', lastName: 'Shah' },
        EXPERT_PROFILE_ID,
        COMPANY_ID
      )
    ).resolves.toBe('Priya @ CloudPeak');
    expect(mockResolveDisplay).toHaveBeenCalledWith(EXPERT_PROFILE_ID, { from: 'expert_profile' });
  });

  it('uses the first name alone for an independent expert, whose party is their own name', async () => {
    mockResolveDisplay.mockResolvedValue({ partyLabel: 'priya shah' });
    await expect(
      proposalSubmitterLabel(
        { firstName: 'Priya', lastName: 'Shah' },
        EXPERT_PROFILE_ID,
        COMPANY_ID
      )
    ).resolves.toBe('Priya');
  });

  it('uses the first name alone when the expert cannot be read', async () => {
    mockResolveDisplay.mockResolvedValue({ partyLabel: 'An expert' });
    await expect(
      proposalSubmitterLabel({ firstName: 'Priya', lastName: null }, EXPERT_PROFILE_ID, COMPANY_ID)
    ).resolves.toBe('Priya');
  });

  it('falls back to the full name, then a neutral label, when there is no first name', async () => {
    mockResolveDisplay.mockResolvedValue({ partyLabel: 'CloudPeak' });
    await expect(
      proposalSubmitterLabel({ firstName: '  ', lastName: 'Shah' }, EXPERT_PROFILE_ID, COMPANY_ID)
    ).resolves.toBe('Shah @ CloudPeak');
    await expect(
      proposalSubmitterLabel({ firstName: null, lastName: null }, EXPERT_PROFILE_ID, COMPANY_ID)
    ).resolves.toBe('An expert @ CloudPeak');
  });

  it('skips the party lookup and uses the first name when the company is not awaiting a claim', async () => {
    mockAwaitsClaim.mockResolvedValue(false);
    await expect(
      proposalSubmitterLabel(
        { firstName: 'Priya', lastName: 'Shah' },
        EXPERT_PROFILE_ID,
        COMPANY_ID
      )
    ).resolves.toBe('Priya');
    expect(mockAwaitsClaim).toHaveBeenCalledWith(COMPANY_ID);
    expect(mockResolveDisplay).not.toHaveBeenCalled();
  });

  it('falls back to the first name and warns when a read fails, never throwing', async () => {
    mockResolveDisplay.mockRejectedValue(new Error('db down'));
    await expect(
      proposalSubmitterLabel(
        { firstName: 'Priya', lastName: 'Shah' },
        EXPERT_PROFILE_ID,
        COMPANY_ID
      )
    ).resolves.toBe('Priya');
    expect(log.warn).toHaveBeenCalledWith(
      'Proposal submitter label fell back to the first name',
      expect.objectContaining({ error: 'db down' })
    );

    mockAwaitsClaim.mockRejectedValue('boom');
    await expect(
      proposalSubmitterLabel({ firstName: null, lastName: 'Shah' }, EXPERT_PROFILE_ID, COMPANY_ID)
    ).resolves.toBe('Shah');
  });
});
