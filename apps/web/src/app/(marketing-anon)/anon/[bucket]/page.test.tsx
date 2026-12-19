import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import { HOME_BUCKETS } from '@balo/shared/marketing';
import { render, screen } from '@/test/utils';
import { stubPicks } from '@/test/fixtures/featured-experts-stub';
import * as ogImage from '../../opengraph-image';
import * as marketingOgImage from '../../../(marketing)/opengraph-image';
import { MARKETING_HOME_METADATA } from '../../../(marketing)/_home/marketing-home-metadata';
import { metadata as signedInMetadata } from '../../../(marketing)/page';
import AnonMarketingHomePage, {
  metadata,
  revalidate,
  dynamic,
  dynamicParams,
  generateStaticParams,
} from './page';

const { mockGetFeaturedPicks, mockLogError } = vi.hoisted(() => ({
  mockGetFeaturedPicks: vi.fn(),
  mockLogError: vi.fn(),
}));

vi.mock('@/lib/marketing/load-featured-experts', () => ({
  getFeaturedPicks: mockGetFeaturedPicks,
}));
// The featured experts are async server components; a jsdom render uses synchronous stand-ins.
vi.mock(
  '../../../(marketing)/_home-v4/featured-experts',
  () => import('@/test/fixtures/featured-experts-stub')
);
vi.mock(
  '../../(marketing)/_shared/featured-faces',
  () => import('@/test/fixtures/featured-experts-stub')
);
vi.mock('@/lib/logging', () => ({ log: { error: mockLogError, warn: vi.fn(), info: vi.fn() } }));
// `(marketing)/page.tsx` is imported below (unmocked) so the metadata-equivalence test compares
// the SAME module both routes ship — this mock keeps its `@/lib/auth/session` import (which
// starts with `import 'server-only'`) from reaching the real module in this jsdom test.
vi.mock('@/lib/auth/session', () => ({ getCurrentUser: vi.fn() }));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
  notFound: () => {
    throw new Error('NEXT_NOT_FOUND');
  },
  usePathname: () => '/anon/xx',
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock('@/hooks/use-auth-modal', () => ({ useAuthModal: () => ({ open: vi.fn() }) }));
// jsdom has no `matchMedia`; the testimonial carousel reads the viewport through this hook.
vi.mock('@/hooks/use-mobile', () => ({ useIsMobile: () => false }));

/** The route's props for a bucket segment; `xx` is the default (no country) bucket. */
function pageProps(bucket = 'xx'): { params: Promise<{ bucket: string }> } {
  return { params: Promise.resolve({ bucket }) };
}

const HEALTHY = { experts: [], degraded: false };
const DEGRADED = { experts: [], degraded: true };

beforeEach(() => {
  vi.clearAllMocks();
  stubPicks.experts = [];
  mockGetFeaturedPicks.mockResolvedValue(HEALTHY);
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('(marketing-anon)/anon — renders the signed-out hero', () => {
  it('renders exactly one h1', async () => {
    const ui = await AnonMarketingHomePage(pageProps());
    render(ui);
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
  });

  it('renders the Legal nav', async () => {
    const ui = await AnonMarketingHomePage(pageProps());
    render(ui);
    expect(screen.getByRole('navigation', { name: 'Legal' })).toBeInTheDocument();
  });

  it('mounts the v4 hero brief form (no session, no isLoggedIn prop to resolve)', async () => {
    const ui = await AnonMarketingHomePage(pageProps());
    const { container } = render(ui);
    expect(container.querySelector('main.mk4-page')).not.toBeNull();
    const input = screen.getByLabelText('What do you need done?');
    expect(input.closest('form')).toHaveAttribute('action', '/experts');
    expect(screen.getByRole('button', { name: /Get proposals/ })).toBeInTheDocument();
  });
});

describe('(marketing-anon)/anon — featured picks', () => {
  it('awaits the picks before returning the tree, so the guard runs ahead of any Suspense', async () => {
    let resolvePicks: (value: typeof HEALTHY) => void = () => undefined;
    mockGetFeaturedPicks.mockReturnValue(new Promise((resolve) => (resolvePicks = resolve)));

    let settled = false;
    const rendering = AnonMarketingHomePage(pageProps()).then(() => {
      settled = true;
    });
    await Promise.resolve();
    expect(settled).toBe(false);

    resolvePicks(HEALTHY);
    await rendering;
    expect(settled).toBe(true);
  });

  it('shows the experts section when the picks stream in', async () => {
    stubPicks.experts = [
      {
        id: 'e1',
        username: 'one',
        name: 'Expert One',
        initials: 'EO',
        avatarUrl: null,
        headline: 'H',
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
        expertise: [],
      },
    ];
    const ui = await AnonMarketingHomePage(pageProps());
    const { container } = render(ui);
    expect(container.querySelectorAll('#experts .mk4-expert-frame')).toHaveLength(1);
  });
});

describe('(marketing-anon)/anon/[bucket] — country buckets', () => {
  it("reads the picks for the URL's bucket, and only once", async () => {
    await AnonMarketingHomePage(pageProps('au'));
    expect(mockGetFeaturedPicks).toHaveBeenCalledTimes(1);
    expect(mockGetFeaturedPicks).toHaveBeenCalledWith('au');
  });

  it('is a 404 for a segment that is not a known bucket, before reading any picks', async () => {
    for (const bucket of ['fr', 'AU', 'anon', '']) {
      await expect(AnonMarketingHomePage(pageProps(bucket))).rejects.toThrow('NEXT_NOT_FOUND');
    }
    expect(mockGetFeaturedPicks).not.toHaveBeenCalled();
  });

  it('prerenders exactly the known buckets and nothing else', () => {
    expect(generateStaticParams()).toEqual(HOME_BUCKETS.map((bucket) => ({ bucket })));
    expect(dynamicParams).toBe(false);
  });
});

describe('(marketing-anon)/anon — segment config', () => {
  it('revalidates every 300s', () => {
    expect(revalidate).toBe(300);
  });

  it('errors rather than going dynamic', () => {
    expect(dynamic).toBe('error');
  });
});

describe('(marketing-anon)/anon — metadata matches (marketing)/', () => {
  it('is the exact same object as the shared metadata module exports', () => {
    expect(metadata).toBe(MARKETING_HOME_METADATA);
  });

  /**
   * Mutation-prove it: give `(marketing)/page.tsx` its own divergent `metadata` export (e.g.
   * `export const metadata: Metadata = { ...MARKETING_HOME_METADATA, title: 'Different' };`) and
   * this fails, because it imports the LIVE export from that file rather than re-checking the
   * shared module against itself.
   */
  it('is the exact same object (marketing)/page.tsx exports as its own metadata', () => {
    expect(signedInMetadata).toBe(metadata);
  });

  it('carries no robots field, on either route', () => {
    expect(metadata.robots).toBeUndefined();
    expect(signedInMetadata.robots).toBeUndefined();
  });
});

describe('(marketing-anon)/opengraph-image — re-exports (marketing)/opengraph-image verbatim', () => {
  it('re-exports the same size, alt and contentType', () => {
    expect(ogImage.size).toEqual(marketingOgImage.size);
    expect(ogImage.alt).toBe(marketingOgImage.alt);
    expect(ogImage.contentType).toBe(marketingOgImage.contentType);
  });

  it('re-exports the same default image renderer', () => {
    expect(ogImage.default).toBe(marketingOgImage.default);
  });
});

describe('(marketing-anon)/anon — the degraded guard', () => {
  it('throws at runtime in production when the data is degraded', async () => {
    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv('NEXT_PHASE', '');
    mockGetFeaturedPicks.mockResolvedValue(DEGRADED);

    await expect(AnonMarketingHomePage(pageProps())).rejects.toThrow(
      'Marketing home data degraded; keeping the last good prerender'
    );
  });

  it('renders degraded data (and only logs) during the production build phase', async () => {
    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv('NEXT_PHASE', 'phase-production-build');
    mockGetFeaturedPicks.mockResolvedValue(DEGRADED);

    const ui = await AnonMarketingHomePage(pageProps());
    render(ui);
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
    expect(mockLogError).toHaveBeenCalled();
  });

  it('never throws in development even when degraded', async () => {
    vi.stubEnv('NODE_ENV', 'development');
    mockGetFeaturedPicks.mockResolvedValue(DEGRADED);

    const ui = await AnonMarketingHomePage(pageProps());
    render(ui);
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
  });
});
