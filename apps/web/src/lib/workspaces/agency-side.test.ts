import { describe, it, expect, vi, beforeEach } from 'vitest';
import { AGENCY_SIDE_EXPERT_WORKSPACE, EXPERT_WORKSPACE } from '@balo/shared/workspaces';

vi.mock('server-only', () => ({}));
vi.mock('react', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react')>();
  return { ...actual, cache: <T>(fn: T): T => fn };
});

const mockDeriveWorkspacesForUser = vi.fn();
vi.mock('./derive-workspaces', () => ({
  deriveWorkspacesForUser: (...args: unknown[]) => mockDeriveWorkspacesForUser(...args),
}));

import { resolveAgencySide } from './agency-side';

const COMPANY_WORKSPACE = {
  type: 'company',
  key: 'company:c1',
  companyId: 'c1',
  name: 'Acme',
  isPersonal: false,
  via: 'membership',
  role: 'owner',
} as const;

function derived(activeWorkspace: unknown): unknown {
  return { workspaces: [activeWorkspace], activeWorkspace, session: {} };
}

describe('resolveAgencySide', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('is true when the active workspace is the agency side of the expert workspace', async () => {
    mockDeriveWorkspacesForUser.mockResolvedValue(derived(AGENCY_SIDE_EXPERT_WORKSPACE));
    await expect(resolveAgencySide('user-1')).resolves.toBe(true);
    expect(mockDeriveWorkspacesForUser).toHaveBeenCalledWith('user-1');
  });

  it('is false for the full expert workspace', async () => {
    mockDeriveWorkspacesForUser.mockResolvedValue(derived(EXPERT_WORKSPACE));
    await expect(resolveAgencySide('user-1')).resolves.toBe(false);
  });

  it('is false when a company workspace is active, even if the expert workspace is held', async () => {
    mockDeriveWorkspacesForUser.mockResolvedValue({
      workspaces: [COMPANY_WORKSPACE, AGENCY_SIDE_EXPERT_WORKSPACE],
      activeWorkspace: COMPANY_WORKSPACE,
      session: {},
    });
    await expect(resolveAgencySide('user-1')).resolves.toBe(false);
  });

  it('is false when the viewer has no derivable workspace', async () => {
    mockDeriveWorkspacesForUser.mockResolvedValue(null);
    await expect(resolveAgencySide('user-1')).resolves.toBe(false);
  });

  it('lets a failed derivation propagate rather than guessing', async () => {
    mockDeriveWorkspacesForUser.mockRejectedValue(new Error('db down'));
    await expect(resolveAgencySide('user-1')).rejects.toThrow('db down');
  });
});
