import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, render, within } from '@/test/utils';
import { GLOBAL_FORBIDDEN, forbiddenTermsIn } from '@/lib/copy/forbidden-terms';
import { stubPicks } from '@/test/fixtures/featured-experts-stub';
import PricingPage from './page';

const { mockResolveIsLoggedIn } = vi.hoisted(() => ({ mockResolveIsLoggedIn: vi.fn() }));

vi.mock('@/lib/marketing/resolve-is-logged-in', () => ({
  resolveIsLoggedIn: mockResolveIsLoggedIn,
}));
vi.mock('../_home/home-project-panel', () => ({ HomeProjectPanel: () => null }));
vi.mock('../_shared/featured-faces', () => import('@/test/fixtures/featured-experts-stub'));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
  usePathname: () => '/pricing',
}));

/**
 * Pricing is public to clients: never fee, margin or money-to-experts language, and never a
 * pay-per-milestone promise (each expert sets payment terms in their proposal).
 */
const FORBIDDEN = [...GLOBAL_FORBIDDEN, 'markup', 'mark-up', 'fee', 'per milestone'] as const;

beforeEach(() => {
  stubPicks.experts = [];
  mockResolveIsLoggedIn.mockResolvedValue(false);
});

describe('/pricing copy invariants (design rules)', () => {
  it('the page body carries no fee, margin, markup, payout or per-milestone language', async () => {
    const ui = await PricingPage();
    let container: HTMLElement | undefined;
    await act(async () => {
      container = render(ui).container;
    });
    const main = container?.querySelector('main') as HTMLElement;
    expect(main).not.toBeNull();

    const footer = within(main).getByRole('contentinfo');
    const bodyText = Array.from(main.children)
      .filter((child) => child !== footer)
      .map((child) => child.textContent ?? '')
      .join(' ');

    expect(bodyText.length).toBeGreaterThan(500);
    expect(forbiddenTermsIn(bodyText, FORBIDDEN)).toEqual([]);
  });

  it('the guard catches a violation (positive control)', () => {
    expect(
      forbiddenTermsIn('A 20% commission, markup, fee and pay per milestone', FORBIDDEN)
    ).toEqual(['commission', 'markup', 'fee', 'per milestone']);
  });
});
