import { describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  closeDb: vi.fn(async () => undefined),
  repository: { ensureIdMap: vi.fn() },
}));

vi.mock('@balo/db', () => ({
  bubbleMigrationAccountsRepository: mocks.repository,
  closeDb: mocks.closeDb,
}));

describe('openAccountTarget', () => {
  it('hands back the repository and the pool closer from @balo/db', async () => {
    const { openAccountTarget } = await import('./account-target');
    const handle = await openAccountTarget();
    expect(handle.target).toBe(mocks.repository);
    await handle.close();
    expect(mocks.closeDb).toHaveBeenCalledTimes(1);
  });
});
