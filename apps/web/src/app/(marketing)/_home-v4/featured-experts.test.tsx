import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render } from '@/test/utils';
import type { ExpertCardData } from '@/components/expert/expert-card.types';
import { FeaturedExperts, FeaturedFaces } from './featured-experts';

const { mockGetFeaturedPicks } = vi.hoisted(() => ({ mockGetFeaturedPicks: vi.fn() }));

vi.mock('@/lib/marketing/load-featured-experts', () => ({
  getFeaturedPicks: mockGetFeaturedPicks,
}));
vi.mock('@/lib/storage/avatar-url', () => ({ getAvatarUrl: (key: string | null) => key }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }) }));

function makeExpert(id: string): ExpertCardData {
  return {
    id,
    username: id,
    name: `Expert ${id}`,
    initials: 'EX',
    avatarUrl: `https://cdn.example.com/${id}.jpg`,
    headline: `Headline ${id}`,
    bio: null,
    countryCode: null,
    rate: 10,
    nextAvailableAt: null,
    bookable: true,
    languages: [],
    agency: null,
    distinctions: { isSalesforceMvp: false, isSalesforceCta: false, isCertifiedTrainer: false },
    rating: null,
    ratingCount: 0,
    yearsExperience: null,
    consultationCount: 0,
    expertise: [{ product: 'Agentforce', skills: ['technical'] }],
  };
}

const PICKS = [makeExpert('a'), makeExpert('b'), makeExpert('c')];

beforeEach(() => {
  vi.clearAllMocks();
  mockGetFeaturedPicks.mockResolvedValue({ experts: PICKS, degraded: false });
});

describe('FeaturedExperts', () => {
  it('reads the picks and renders them as the experts section', async () => {
    const { container } = render(await FeaturedExperts({}));

    expect(mockGetFeaturedPicks).toHaveBeenCalledTimes(1);
    expect(container.querySelector('section#experts')).not.toBeNull();
    expect(container.querySelectorAll('.mk4-expert-grid > .mk4-expert-frame')).toHaveLength(3);
  });

  it('renders nothing when there are no picks', async () => {
    mockGetFeaturedPicks.mockResolvedValue({ experts: [], degraded: false });
    const { container } = render(await FeaturedExperts({}));
    expect(container).toBeEmptyDOMElement();
  });

  it('picks for the default bucket when none is given', async () => {
    render(await FeaturedExperts({}));
    expect(mockGetFeaturedPicks).toHaveBeenCalledWith('xx');
  });

  it("picks for the visitor's country bucket", async () => {
    render(await FeaturedExperts({ bucket: 'au' }));
    expect(mockGetFeaturedPicks).toHaveBeenCalledWith('au');
  });
});

describe('FeaturedFaces', () => {
  it('shows the same picks as faces', async () => {
    const { container } = render(await FeaturedFaces({}));

    expect(mockGetFeaturedPicks).toHaveBeenCalledTimes(1);
    expect(container.querySelectorAll('.mk4-faces .mk4-face')).toHaveLength(3);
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
