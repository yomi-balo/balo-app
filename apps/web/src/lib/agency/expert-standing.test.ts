import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('react', () => ({
  cache: (fn: (arg: string) => unknown): ((arg: string) => unknown) => {
    const memo = new Map<string, unknown>();
    return (arg) => {
      if (!memo.has(arg)) memo.set(arg, fn(arg));
      return memo.get(arg);
    };
  },
}));

const mockGetExpertStanding = vi.fn();
vi.mock('@balo/db', () => ({
  agenciesRepository: {
    getExpertStanding: (...args: unknown[]) => mockGetExpertStanding(...args),
  },
}));

import { getAgencyExpertStanding } from './expert-standing';

describe('getAgencyExpertStanding', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockGetExpertStanding.mockImplementation(async (agencyId: string) => ({ agencyId }));
  });

  it('reads an agency once however many callers ask', async () => {
    await Promise.all([getAgencyExpertStanding('agency-a'), getAgencyExpertStanding('agency-a')]);

    expect(mockGetExpertStanding).toHaveBeenCalledTimes(1);
    expect(mockGetExpertStanding).toHaveBeenCalledWith('agency-a');
  });

  it('keeps a separate read per agency', async () => {
    await getAgencyExpertStanding('agency-b');
    await getAgencyExpertStanding('agency-c');

    expect(mockGetExpertStanding).toHaveBeenCalledTimes(2);
  });
});
