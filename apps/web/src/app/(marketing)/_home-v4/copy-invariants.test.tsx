import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, within } from '@/test/utils';
import { GLOBAL_FORBIDDEN, forbiddenTermsIn } from '@/lib/copy/forbidden-terms';
import { stubPicks } from '@/test/fixtures/featured-experts-stub';
import type { ExpertCardData } from '@/components/expert/expert-card.types';
import { MarketingHomeV4 } from './marketing-home-v4';
import { PACKAGES } from './copy';

vi.mock('./featured-experts', () => import('@/test/fixtures/featured-experts-stub'));
vi.mock('../_shared/featured-faces', () => import('@/test/fixtures/featured-experts-stub'));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
  usePathname: () => '/',
}));
vi.mock('@/hooks/use-mobile', () => ({ useIsMobile: () => false }));

const SPOTLIGHT_EXPERT: ExpertCardData = {
  id: 'e1',
  username: 'leora',
  name: 'Leora G.',
  initials: 'LG',
  avatarUrl: null,
  headline: 'AppExchange and Data Cloud',
  bio: null,
  countryCode: null,
  rate: 12.5,
  nextAvailableAt: null,
  bookable: true,
  languages: [],
  agency: null,
  distinctions: { isSalesforceMvp: false, isSalesforceCta: false, isCertifiedTrainer: false },
  rating: null,
  ratingCount: 0,
  yearsExperience: null,
  consultationCount: 0,
  expertise: [{ product: 'Data Cloud', skills: ['technical'] }],
};

/** Fee, margin and money language, plus the two outcome-pricing traps this redesign removed. */
const FORBIDDEN = [...GLOBAL_FORBIDDEN, 'milestone', 'per minute', '/min'] as const;

describe('v4 home copy invariants (design rules)', () => {
  beforeEach(() => {
    stubPicks.experts = [];
  });

  it('the page body carries no fee, margin, payout, milestone or per-minute language', () => {
    const { container } = render(<MarketingHomeV4 isLoggedIn={false} />);
    const main = container.querySelector('main');
    expect(main).not.toBeNull();

    const footer = within(main as HTMLElement).getByRole('contentinfo');
    const bodyText = Array.from((main as HTMLElement).children)
      .filter((child) => child !== footer)
      .map((child) => child.textContent ?? '')
      .join(' ');

    expect(bodyText.length).toBeGreaterThan(500);
    expect(forbiddenTermsIn(bodyText, FORBIDDEN)).toEqual([]);
  });

  it('only the featured-expert cards show a rate; the rest of the page stays rate-free', () => {
    stubPicks.experts = [SPOTLIGHT_EXPERT];
    const { container } = render(<MarketingHomeV4 isLoggedIn={false} />);
    const main = container.querySelector('main') as HTMLElement;
    const experts = main.querySelector('#experts');
    expect(experts).not.toBeNull();
    expect(experts?.textContent).toContain('12.5');

    const footer = within(main).getByRole('contentinfo');
    const restText = Array.from(main.children)
      .filter((child) => child !== footer && child !== experts)
      .map((child) => child.textContent ?? '')
      .join(' ');
    expect(forbiddenTermsIn(restText, FORBIDDEN)).toEqual([]);
    expect(restText).not.toContain('12.5');
  });

  it('the guard catches a violation (positive control)', () => {
    expect(forbiddenTermsIn('Pay per milestone, 20% commission', FORBIDDEN)).toEqual([
      'commission',
      'milestone',
    ]);
  });

  it('ships no price placeholder and no price at all until MJ sets one', () => {
    for (const pkg of PACKAGES) expect(pkg.price).toBeNull();
    render(<MarketingHomeV4 isLoggedIn={false} />);
    expect(screen.queryByText(/\[PRICE\]/)).not.toBeInTheDocument();
  });
});
