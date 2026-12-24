import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, waitFor } from '@testing-library/react';

const mockAction = vi.fn();
vi.mock('@/lib/project-request/actions/get-describe-starters', () => ({
  getDescribeStartersAction: (...a: unknown[]) => mockAction(...a),
}));

import { FALLBACK_DESCRIBE_STARTERS } from '@/lib/project-request/describe-starters';
import { resetDescribeStartersCache, useDescribeStarters } from './use-describe-starters';

const LIVE = [{ id: 'x1', label: 'Live one', text: 'Text', isPinned: true }];

describe('useDescribeStarters', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    resetDescribeStartersCache();
  });

  it('starts loading, then returns the action result', async () => {
    mockAction.mockResolvedValue({ starters: LIVE, source: 'db' });
    const { result } = renderHook(() => useDescribeStarters());
    expect(result.current.status).toBe('loading');
    await waitFor(() => expect(result.current.status).toBe('ready'));
    expect(result.current.starters).toEqual(LIVE);
  });

  it('fetches once per page load across mounts', async () => {
    mockAction.mockResolvedValue({ starters: LIVE, source: 'db' });
    const first = renderHook(() => useDescribeStarters());
    await waitFor(() => expect(first.result.current.status).toBe('ready'));
    const second = renderHook(() => useDescribeStarters());
    await waitFor(() => expect(second.result.current.status).toBe('ready'));
    expect(mockAction).toHaveBeenCalledOnce();
  });

  it('fetches again once the cached result is older than the TTL', async () => {
    mockAction.mockResolvedValue({ starters: LIVE, source: 'db' });
    const now = vi.spyOn(Date, 'now').mockReturnValue(1_000_000);
    const first = renderHook(() => useDescribeStarters());
    await waitFor(() => expect(first.result.current.status).toBe('ready'));
    now.mockReturnValue(1_000_000 + 6 * 60 * 1000);
    const second = renderHook(() => useDescribeStarters());
    await waitFor(() => expect(second.result.current.status).toBe('ready'));
    expect(mockAction).toHaveBeenCalledTimes(2);
    now.mockRestore();
  });

  it('falls back to the seed four when the action rejects, and retries on the next mount', async () => {
    mockAction.mockRejectedValueOnce(new Error('network'));
    const first = renderHook(() => useDescribeStarters());
    await waitFor(() => expect(first.result.current.status).toBe('ready'));
    expect(first.result.current.starters).toEqual(FALLBACK_DESCRIBE_STARTERS);

    mockAction.mockResolvedValueOnce({ starters: LIVE, source: 'db' });
    const second = renderHook(() => useDescribeStarters());
    await waitFor(() => expect(second.result.current.starters).toEqual(LIVE));
    expect(mockAction).toHaveBeenCalledTimes(2);
  });

  it('does not update state after unmount', async () => {
    let resolve: (v: unknown) => void = () => undefined;
    mockAction.mockReturnValue(new Promise((r) => (resolve = r)));
    const { result, unmount } = renderHook(() => useDescribeStarters());
    unmount();
    resolve({ starters: LIVE, source: 'db' });
    await Promise.resolve();
    expect(result.current.status).toBe('loading');
  });
});
