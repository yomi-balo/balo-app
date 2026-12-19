import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, within } from '@/test/utils';
import { axe } from '@/test/axe';
import { stubPicks } from '@/test/fixtures/featured-experts-stub';
import MarketingLayout from './layout';
import MarketingHomePage, { metadata } from './page';
import { AppFooter } from '@/components/layout/app-footer';
import * as ogImage from './opengraph-image';

const { mockGetFeaturedPicks, mockGetCurrentUser, mockResolveVisitorBucket } = vi.hoisted(() => ({
  mockGetFeaturedPicks: vi.fn(),
  mockGetCurrentUser: vi.fn(),
  mockResolveVisitorBucket: vi.fn(),
}));

vi.mock('@/lib/marketing/load-featured-experts', () => ({
  getFeaturedPicks: mockGetFeaturedPicks,
}));
// The featured experts are async server components; a jsdom render uses synchronous stand-ins.
vi.mock('./_home-v4/featured-experts', () => import('@/test/fixtures/featured-experts-stub'));
vi.mock('./_shared/featured-faces', () => import('@/test/fixtures/featured-experts-stub'));
vi.mock('@/lib/auth/session', () => ({ getCurrentUser: mockGetCurrentUser }));
vi.mock('@/lib/marketing/resolve-visitor-bucket', () => ({
  resolveVisitorBucket: mockResolveVisitorBucket,
}));
// jsdom has no `matchMedia`; the testimonial carousel reads the viewport through this hook.
vi.mock('@/hooks/use-mobile', () => ({ useIsMobile: () => false }));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
  usePathname: () => '/',
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock('@/hooks/use-auth-modal', () => ({ useAuthModal: () => ({ open: vi.fn() }) }));
// The real bell fetches /api/notifications on mount — irrelevant here (viewer is null anyway).
vi.mock('@/components/balo/notification-bell', () => ({ NotificationBell: () => null }));

/**
 * The full assembled ROUTE, not just `page.tsx` in isolation — AC-9's landmark/uniqueness
 * claims (one `banner`, one `main`, one UNIQUE `contentinfo`) are properties of the composed
 * `(marketing)/layout.tsx` + `(marketing)/page.tsx` + the ROOT layout's `<AppFooter/>`, exactly
 * as Next.js actually assembles them. `AppFooter` returning `null` on `/` (P4a's fix, BAL-493
 * §13.3) is precisely what this test proves — rendering only `page.tsx` would make the
 * uniqueness assertion vacuously true regardless of whether that fix existed.
 */
async function renderAssembledRoute() {
  const pageUi = await MarketingHomePage();
  const layoutUi = await MarketingLayout({ children: pageUi });
  return render(
    <>
      {layoutUi}
      <AppFooter />
    </>
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  stubPicks.experts = [];
  stubPicks.bucket = undefined;
  mockGetCurrentUser.mockResolvedValue(null);
  mockResolveVisitorBucket.mockResolvedValue('xx');
});

afterEach(() => {
  document.documentElement.classList.remove('dark');
});

describe('(marketing)/ — assembled route landmarks (AC-9)', () => {
  it('renders exactly one h1', async () => {
    await renderAssembledRoute();
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
  });

  /**
   * BAL-582 §4 (D1) — `resolveIsLoggedIn()` fails open to the signed-out hero on ANY session-read
   * problem, mirroring `(marketing)/layout.tsx`'s header. A rejection here must never surface as
   * an error boundary on the marketing front door.
   */
  it('still renders exactly one h1 when the session read rejects', async () => {
    mockGetCurrentUser.mockRejectedValue(new Error('session store unavailable'));
    await renderAssembledRoute();
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
  });

  it('renders exactly one banner, one main, and one UNIQUE contentinfo landmark', async () => {
    await renderAssembledRoute();
    expect(screen.getAllByRole('banner')).toHaveLength(1);
    expect(screen.getAllByRole('main')).toHaveLength(1);
    // The root layout's <AppFooter/> must suppress itself here (P4a) — the page's OWN
    // <MarketingFooter/> is the only contentinfo landmark. Two would be an axe violation
    // (landmark-no-duplicate-contentinfo) and a real screen-reader defect.
    expect(screen.getAllByRole('contentinfo')).toHaveLength(1);
  });

  it('renders the Legal nav with the three document links, signed out and signed in', async () => {
    const expected = [
      ['Privacy', '/privacy'],
      ['Terms', '/terms'],
      ['Client terms', '/terms-client'],
    ];
    for (const user of [null, { id: 'u1' }]) {
      mockGetCurrentUser.mockResolvedValue(user);
      const { unmount } = await renderAssembledRoute();
      const nav = screen.getByRole('navigation', { name: 'Legal' });
      const links = within(nav).getAllByRole('link');
      expect(links.map((l) => [l.textContent, l.getAttribute('href')])).toEqual(expected);
      unmount();
    }
  });

  it("the <main> is the v4 root and never carries v3's .mk-page", async () => {
    const { container } = await renderAssembledRoute();
    expect(container.querySelector('main.mk4-page')).not.toBeNull();
    expect(container.querySelector('.mk-page')).toBeNull();
  });

  it('renders the v4 hero: the brief form searches /experts', async () => {
    await renderAssembledRoute();
    const input = screen.getByLabelText('What do you need done?');
    expect(input.closest('form')).toHaveAttribute('action', '/experts');
    expect(screen.getByRole('button', { name: /Get proposals/ })).toBeInTheDocument();
  });
});

describe("(marketing)/ — the visitor's country", () => {
  it('hands the visitor country bucket down to the featured experts', async () => {
    mockResolveVisitorBucket.mockResolvedValue('au');

    render(await MarketingHomePage());

    expect(stubPicks.bucket).toBe('au');
  });

  it('resolves the bucket alongside the session, not after it', async () => {
    let resolveUser: (value: null) => void = () => undefined;
    mockGetCurrentUser.mockReturnValue(new Promise((resolve) => (resolveUser = resolve)));

    const rendering = MarketingHomePage();
    await Promise.resolve();
    expect(mockResolveVisitorBucket).toHaveBeenCalledTimes(1);

    resolveUser(null);
    await rendering;
  });
});

describe('(marketing)/ — does not wait on the featured experts', () => {
  it('resolves without ever calling getFeaturedPicks, so the rest of the page streams', async () => {
    mockGetFeaturedPicks.mockReturnValue(new Promise(() => undefined));

    const ui = await MarketingHomePage();

    expect(ui).toBeDefined();
    expect(mockGetFeaturedPicks).not.toHaveBeenCalled();
  });
});

describe('(marketing)/ — accessibility (AC-9)', () => {
  it('has no accessibility violations in light mode', async () => {
    const { container } = await renderAssembledRoute();
    expect(await axe(container)).toHaveNoViolations();
  }, 15000);

  it('has no accessibility violations in dark mode', async () => {
    document.documentElement.classList.add('dark');
    const { container } = await renderAssembledRoute();
    expect(await axe(container)).toHaveNoViolations();
  }, 15000);
});

describe('(marketing)/ — metadata (AC-9)', () => {
  it('sets a title, a description, and a canonical alternate', () => {
    expect(metadata.title).toBe('Make your Salesforce investment pay off — Balo');
    expect(typeof metadata.description).toBe('string');
    expect((metadata.description as string).length).toBeGreaterThan(20);
    expect(metadata.alternates?.canonical).toBe('/');
  });

  it('is indexable: no robots field', () => {
    expect(metadata.robots).toBeUndefined();
  });
});

describe('(marketing)/opengraph-image — OG image contract (AC-9)', () => {
  it('exports size, alt, and contentType', () => {
    expect(ogImage.size).toEqual({ width: 1200, height: 630 });
    expect(typeof ogImage.alt).toBe('string');
    expect(ogImage.alt.length).toBeGreaterThan(0);
    expect(ogImage.contentType).toBe('image/png');
  });
});
