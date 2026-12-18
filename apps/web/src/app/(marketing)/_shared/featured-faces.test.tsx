import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render } from '@/test/utils';
import type { ExpertCardData } from '@/components/expert/expert-card.types';
import { FeaturedFaces } from './featured-faces';

const { mockGetFeaturedPicks } = vi.hoisted(() => ({ mockGetFeaturedPicks: vi.fn() }));

vi.mock('@/lib/marketing/load-featured-experts', () => ({
  getFeaturedPicks: mockGetFeaturedPicks,
}));
vi.mock('@/lib/storage/avatar-url', () => ({ getAvatarUrl: (key: string | null) => key }));

function makeExpert(id: string): ExpertCardData {
  return { id, avatarUrl: `https://cdn.example.com/${id}.jpg` } as ExpertCardData;
}

const PICKS = [makeExpert('a'), makeExpert('b'), makeExpert('c')];

beforeEach(() => {
  vi.clearAllMocks();
  mockGetFeaturedPicks.mockResolvedValue({ experts: PICKS, degraded: false });
});

describe('FeaturedFaces', () => {
  it('shows the picks as faces', async () => {
    const { container } = render(await FeaturedFaces({}));

    expect(mockGetFeaturedPicks).toHaveBeenCalledTimes(1);
    expect(container.querySelectorAll('.mk4-faces .mk4-face')).toHaveLength(3);
  });

  it('picks for the default bucket when none is given', async () => {
    render(await FeaturedFaces({}));
    expect(mockGetFeaturedPicks).toHaveBeenCalledWith('xx');
  });

  it("picks for the visitor's country bucket, the same as the experts section", async () => {
    render(await FeaturedFaces({ bucket: 'gb' }));
    expect(mockGetFeaturedPicks).toHaveBeenCalledWith('gb');
  });

  it('renders nothing when the picks have fewer than three photos', async () => {
    mockGetFeaturedPicks.mockResolvedValue({ experts: PICKS.slice(0, 2), degraded: false });
    const { container } = render(await FeaturedFaces({}));
    expect(container).toBeEmptyDOMElement();
  });
});
