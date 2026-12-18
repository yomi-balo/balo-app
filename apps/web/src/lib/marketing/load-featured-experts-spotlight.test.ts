import { describe, it, expect, vi, beforeEach } from 'vitest';

const { mockFind, mockMapView, mockGetAvatarUrl, mockMapCard } = vi.hoisted(() => ({
  mockFind: vi.fn(),
  mockMapView: vi.fn(),
  mockGetAvatarUrl: vi.fn(),
  mockMapCard: vi.fn(),
}));

vi.mock('server-only', () => ({}));
vi.mock('@balo/db', () => ({ expertsRepository: { findPublicProfileByUsername: mockFind } }));
vi.mock('@/lib/expert-profile/profile-view', () => ({ mapProfileToView: mockMapView }));
vi.mock('@/lib/storage/avatar-url', () => ({ getAvatarUrl: mockGetAvatarUrl }));
vi.mock('./spotlight-mapper', () => ({ mapPublicProfileToCardData: mockMapCard }));

import { loadSpotlightCards } from './load-featured-experts-spotlight';

beforeEach(() => {
  vi.clearAllMocks();
  mockMapView.mockReturnValue({ avatarKey: null });
  mockGetAvatarUrl.mockReturnValue(null);
  mockMapCard.mockImplementation((_row: unknown, _view: unknown, username: string) => ({
    id: username,
  }));
});

describe('loadSpotlightCards', () => {
  it('maps every visible username to a card, in the order given', async () => {
    mockFind.mockResolvedValue({ row: true });

    const result = await loadSpotlightCards(['b', 'a']);

    expect(result).toEqual({ cards: [{ id: 'b' }, { id: 'a' }], hadFailure: false });
  });

  it('omits a profile that is not public without flagging a failure', async () => {
    mockFind.mockImplementation(async (username: string) => (username === 'a' ? null : { row: 1 }));

    const result = await loadSpotlightCards(['a', 'b']);

    expect(result).toEqual({ cards: [{ id: 'b' }], hadFailure: false });
  });

  it('costs one card, and flags a failure, for a rejected lookup or a throwing mapper', async () => {
    mockFind.mockImplementation(async (username: string) => {
      if (username === 'a') throw new Error('db down');
      return { row: 1 };
    });
    mockMapCard.mockImplementation((_row: unknown, _view: unknown, username: string) => {
      if (username === 'c') throw new Error('bad rating');
      return { id: username };
    });

    const result = await loadSpotlightCards(['a', 'b', 'c']);

    expect(result).toEqual({ cards: [{ id: 'b' }], hadFailure: true });
  });

  it('returns an empty, healthy result for no usernames', async () => {
    await expect(loadSpotlightCards([])).resolves.toEqual({ cards: [], hadFailure: false });
  });
});
