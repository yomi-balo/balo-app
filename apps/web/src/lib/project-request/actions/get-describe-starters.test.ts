import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('server-only', () => ({}));

const mockLoad = vi.fn();
vi.mock('@/lib/project-request/load-describe-starters', () => ({
  loadDescribeStarters: (...args: unknown[]) => mockLoad(...args),
}));

import { getDescribeStartersAction } from './get-describe-starters';

describe('getDescribeStartersAction', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('delegates to loadDescribeStarters and returns its result', async () => {
    const result = { starters: [], source: 'db' };
    mockLoad.mockResolvedValue(result);
    expect(await getDescribeStartersAction()).toBe(result);
    expect(mockLoad).toHaveBeenCalledOnce();
  });
});
