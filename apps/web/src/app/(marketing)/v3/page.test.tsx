import { readFileSync } from 'node:fs';
import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import { render, screen } from '@/test/utils';
import { axe } from '@/test/axe';
import { resolveRouteDir } from '@/invariants/_source-scan';
import type { MarketingHomeData } from '@/lib/marketing/load-home-data';
import MarketingLayout from '../layout';
import MarketingHomeV3Page, { metadata } from './page';
import { AppFooter } from '@/components/layout/app-footer';

const { mockLoadHomeData, mockGetCurrentUser } = vi.hoisted(() => ({
  mockLoadHomeData: vi.fn(),
  mockGetCurrentUser: vi.fn(),
}));

vi.mock('@/lib/marketing/load-home-data', () => ({ loadHomeData: mockLoadHomeData }));
vi.mock('@/lib/auth/session', () => ({ getCurrentUser: mockGetCurrentUser }));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
  usePathname: () => '/v3',
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock('@/hooks/use-auth-modal', () => ({ useAuthModal: () => ({ open: vi.fn() }) }));
vi.mock('@/components/balo/notification-bell', () => ({ NotificationBell: () => null }));

function makeHomeData(overrides: Partial<MarketingHomeData> = {}): MarketingHomeData {
  return {
    taxonomy: { groups: [{ id: 'g-ai', name: 'AI', items: [{ id: 'p1', name: 'Agentforce' }] }] },
    productNameMap: { p1: 'Agentforce' },
    chips: [{ id: 'p1', name: 'Agentforce' }],
    benchTiles: [],
    expertTotal: 42,
    spotlight: [],
    ...overrides,
  };
}

/** The full assembled ROUTE (layout + page + the root `<AppFooter/>`), as Next assembles it. */
async function renderAssembledRoute() {
  const pageUi = await MarketingHomeV3Page();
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
  mockLoadHomeData.mockResolvedValue(makeHomeData());
  mockGetCurrentUser.mockResolvedValue(null);
});

afterEach(() => {
  document.documentElement.classList.remove('dark');
});

describe("(marketing)/v3 — today's home, unchanged", () => {
  it('renders exactly one h1 and the v3 hero search', async () => {
    await renderAssembledRoute();
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
    expect(screen.getByRole('search')).toBeInTheDocument();
  });

  it('the <main> is the .mk-page rhythm root', async () => {
    const { container } = await renderAssembledRoute();
    expect(container.querySelector('main.mk-page')).not.toBeNull();
    expect(container.querySelector('.mk4-page')).toBeNull();
  });

  it('renders one banner, one main and one unique contentinfo at /v3', async () => {
    await renderAssembledRoute();
    expect(screen.getAllByRole('banner')).toHaveLength(1);
    expect(screen.getAllByRole('main')).toHaveLength(1);
    expect(screen.getAllByRole('contentinfo')).toHaveLength(1);
  });

  it('still renders when the session read rejects', async () => {
    mockGetCurrentUser.mockRejectedValue(new Error('session store unavailable'));
    await renderAssembledRoute();
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
  });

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

describe('(marketing)/v3 — metadata', () => {
  it("keeps today's title and description", () => {
    expect(metadata.title).toBe('Top Salesforce experts, on demand — Balo');
    expect(metadata.description).toContain('Book a vetted Salesforce expert by the minute.');
  });

  it('is kept out of search results and carries no canonical', () => {
    expect(metadata.robots).toEqual({ index: false, follow: false });
    expect(metadata.alternates).toBeUndefined();
  });
});

describe('(marketing)/ — every mk- keyframe is transform/opacity-only (no layout shift, AC-9)', () => {
  const HOME_DIR = resolveRouteDir([
    'src/app/(marketing)/_home',
    'apps/web/src/app/(marketing)/_home',
  ]);
  const css = HOME_DIR === '' ? '' : readFileSync(`${HOME_DIR}/marketing-home.css`, 'utf8');

  /** Every `@keyframes mk-*` name declared in `source`, in source order. A plain character
   * walk (no regex, S5852): finds the marker, then reads forward to the next space or `{`. */
  function markKeyframeNames(source: string): string[] {
    const marker = '@keyframes mk-';
    const names: string[] = [];
    let i = source.indexOf(marker);
    while (i !== -1) {
      const nameStart = i + '@keyframes '.length;
      let end = nameStart;
      while (end < source.length && source[end] !== ' ' && source[end] !== '{') end += 1;
      names.push(source.slice(nameStart, end));
      i = source.indexOf(marker, end);
    }
    return names;
  }

  /** The full body of `@keyframes ${name} { ... }`, matching NESTED braces (`from {}`/`to {}`/
   * percentage blocks) via brace-depth counting — a naive first-`}` `indexOf` would truncate at
   * the first inner block's close. No regex. */
  function keyframesBody(source: string, name: string): string {
    const marker = `@keyframes ${name} {`;
    const start = source.indexOf(marker);
    if (start === -1) return '';
    let depth = 1;
    let i = start + marker.length;
    const bodyStart = i;
    while (i < source.length && depth > 0) {
      if (source[i] === '{') depth += 1;
      else if (source[i] === '}') depth -= 1;
      i += 1;
    }
    return source.slice(bodyStart, i - 1);
  }

  it('found marketing-home.css with non-trivial content', () => {
    expect(css.length).toBeGreaterThan(1000);
  });

  it('declares at least one mk- keyframe (guards the two helpers above against a silent no-op)', () => {
    expect(markKeyframeNames(css).length).toBeGreaterThan(0);
  });

  it.each(['width:', 'height:', 'top:', 'left:', 'margin:'])(
    'no mk- keyframe touches the layout property "%s"',
    (layoutProp) => {
      for (const name of markKeyframeNames(css)) {
        const body = keyframesBody(css, name);
        expect(body.length, `@keyframes ${name} had an empty body`).toBeGreaterThan(0);
        expect(body.includes(layoutProp), `@keyframes ${name} touches ${layoutProp}`).toBe(false);
      }
    }
  );
});
