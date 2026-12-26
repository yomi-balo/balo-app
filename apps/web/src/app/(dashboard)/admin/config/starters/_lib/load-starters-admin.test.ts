import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('server-only', () => ({}));

const { mockVertical, mockList, mockCounts, mockRequests } = vi.hoisted(() => ({
  mockVertical: vi.fn(),
  mockList: vi.fn(),
  mockCounts: vi.fn(),
  mockRequests: vi.fn(),
}));

vi.mock('@balo/db', () => ({
  referenceDataRepository: { getSalesforceVertical: () => mockVertical() },
  requestStartersRepository: {
    listForVertical: (...a: unknown[]) => mockList(...a),
    countOwnMatches: (...a: unknown[]) => mockCounts(...a),
    listRecentMatchedRequests: (...a: unknown[]) => mockRequests(...a),
  },
}));

import { loadStartersAdmin } from './load-starters-admin';

const NOW = new Date('2026-12-24T03:00:00Z');

beforeEach(() => {
  vi.clearAllMocks();
  mockVertical.mockResolvedValue({ id: 'v1' });
  mockCounts.mockResolvedValue([]);
  mockRequests.mockResolvedValue([]);
});

describe('loadStartersAdmin', () => {
  it('reads counts since 90 days ago and requests for suggested starters only', async () => {
    mockList.mockResolvedValue([
      { id: 'a', status: 'live', sortOrder: 1, pin: null, label: 'A', text: 't', origin: 'seed' },
      {
        id: 's',
        status: 'suggested',
        sortOrder: 2,
        pin: null,
        label: 'S',
        text: 't',
        origin: 'ai',
      },
    ]);

    const view = await loadStartersAdmin(NOW);

    expect(mockList).toHaveBeenCalledWith('v1');
    expect(mockCounts).toHaveBeenCalledWith('v1', new Date('2026-09-25T03:00:00Z'));
    expect(mockRequests).toHaveBeenCalledWith(['s']);
    expect(view.live.map((s) => s.id)).toEqual(['a']);
    expect(view.suggestions.map((s) => s.id)).toEqual(['s']);
  });

  it('propagates a read failure so the page can show its error card', async () => {
    mockList.mockRejectedValue(new Error('db down'));
    await expect(loadStartersAdmin(NOW)).rejects.toThrow('db down');
  });
});
