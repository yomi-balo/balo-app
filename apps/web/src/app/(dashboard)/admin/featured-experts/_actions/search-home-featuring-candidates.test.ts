import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('server-only', () => ({}));

const { mockRequireManager, mockSearch, mockLogError } = vi.hoisted(() => ({
  mockRequireManager: vi.fn(),
  mockSearch: vi.fn(),
  mockLogError: vi.fn(),
}));

vi.mock('@balo/db', () => ({
  homeFeaturedExpertsRepository: { searchCandidates: (...a: unknown[]) => mockSearch(...a) },
}));
vi.mock('./_shared/require-home-featuring-manager', () => ({
  requireHomeFeaturingManager: () => mockRequireManager(),
}));
vi.mock('@/lib/logging', () => ({
  log: { info: vi.fn(), error: mockLogError, warn: vi.fn() },
}));

import { searchHomeFeaturingCandidatesAction } from './search-home-featuring-candidates';

const STAFF = { id: 'staff-1', platformRole: 'admin' };

const input = (overrides: Record<string, unknown> = {}) =>
  ({ query: 'dana', ...overrides }) as Parameters<typeof searchHomeFeaturingCandidatesAction>[0];

beforeEach(() => {
  vi.clearAllMocks();
  mockRequireManager.mockResolvedValue({ ok: true, user: STAFF });
  mockSearch.mockResolvedValue([]);
});

describe('searchHomeFeaturingCandidatesAction', () => {
  it('denies before parsing or touching the repository', async () => {
    mockRequireManager.mockResolvedValue({ ok: false, error: 'nope' });

    expect(await searchHomeFeaturingCandidatesAction({ junk: 1 } as never)).toEqual({
      success: false,
      error: 'nope',
    });
    expect(mockSearch).not.toHaveBeenCalled();
  });

  it.each([
    ['an empty query', { query: '' }],
    ['a whitespace-only query', { query: '   ' }],
    ['a query over 80 characters', { query: 'a'.repeat(81) }],
    ['a non-string query', { query: 5 }],
    ['an unknown key', { extra: 1 }],
  ])('rejects %s without searching', async (_label, overrides) => {
    expect(await searchHomeFeaturingCandidatesAction(input(overrides))).toEqual({
      success: false,
      error: "That request wasn't valid. Refresh and try again.",
    });
    expect(mockSearch).not.toHaveBeenCalled();
  });

  it('searches the trimmed query with the result limit and maps rows to DTOs', async () => {
    mockSearch.mockResolvedValue([
      {
        expertProfileId: 'p-1',
        username: 'dana-lee',
        firstName: 'Dana',
        lastName: 'Lee',
        headline: 'Agentforce architect',
        countryCode: 'AU',
        avatarUrl: null,
      },
    ]);

    const result = await searchHomeFeaturingCandidatesAction(input({ query: '  dana  ' }));

    expect(mockSearch).toHaveBeenCalledWith('dana', 8);
    expect(result).toEqual({
      success: true,
      results: [
        {
          expertProfileId: 'p-1',
          username: 'dana-lee',
          name: 'Dana Lee',
          headline: 'Agentforce architect',
          countryCode: 'AU',
          avatarUrl: null,
        },
      ],
    });
  });

  it('logs a failed search without the query text and returns the retry copy', async () => {
    mockSearch.mockRejectedValue(new Error('db down'));

    const result = await searchHomeFeaturingCandidatesAction(input({ query: 'secret-name' }));

    expect(result).toEqual({
      success: false,
      error: "Search isn't working right now. Try again in a moment.",
    });
    expect(mockLogError).toHaveBeenCalledWith(
      'Failed to search home featuring candidates',
      expect.objectContaining({ actorUserId: 'staff-1', queryLength: 11, error: 'db down' })
    );
    expect(JSON.stringify(mockLogError.mock.calls)).not.toContain('secret-name');
  });
});
