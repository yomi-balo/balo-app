import { describe, it, expect, vi, beforeEach } from 'vitest';

// The resolution decision tree is pinned by `expert-agency-link.integration.test.ts`; this suite
// pins that the web resolver delegates to it with its arguments untouched and returns its result.

const { mockResolve } = vi.hoisted(() => ({ mockResolve: vi.fn() }));

vi.mock('@balo/db', () => ({
  expertAgencyLinkRepository: { resolve: mockResolve },
}));

import { resolveExpertAgency } from './resolve-expert-agency';

beforeEach(() => {
  vi.clearAllMocks();
});

describe('resolveExpertAgency', () => {
  it('delegates to the repository with the email and the verified flag', async () => {
    mockResolve.mockResolvedValue({ kind: 'solo' });

    await resolveExpertAgency('founder@acme.io', true);

    expect(mockResolve).toHaveBeenCalledWith('founder@acme.io', true);
  });

  it('passes an unverified flag through unchanged (the repository owns the gate)', async () => {
    mockResolve.mockResolvedValue({ kind: 'solo' });

    await resolveExpertAgency('founder@acme.io', false);

    expect(mockResolve).toHaveBeenCalledWith('founder@acme.io', false);
  });

  it.each([
    { kind: 'solo' },
    { kind: 'provision', name: 'Acme' },
    { kind: 'join', agency: { id: 'agency-1', name: 'Lattice', memberCount: 12 } },
  ] as const)('returns the repository result for a $kind resolution', async (resolution) => {
    mockResolve.mockResolvedValue(resolution);

    await expect(resolveExpertAgency('founder@acme.io', true)).resolves.toEqual(resolution);
  });
});
