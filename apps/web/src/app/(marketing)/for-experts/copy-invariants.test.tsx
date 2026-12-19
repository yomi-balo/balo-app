import { describe, expect, it, vi } from 'vitest';
import { render, within } from '@/test/utils';
import { FEE_TERMS, forbiddenTermsIn } from '@/lib/copy/forbidden-terms';
import ForExpertsPage from './page';

vi.mock('../_shared/featured-faces', () => import('@/test/fixtures/featured-experts-stub'));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
  usePathname: () => '/for-experts',
}));

/**
 * Fee and margin language, plus "earnings" and the bare word "fee". `payout` is deliberately NOT
 * here: this page is written for experts alone, so it may say "Payouts go to your local account"
 * (`forbidden-terms.ts` splits the money terms by audience).
 */
const FORBIDDEN = [...FEE_TERMS, 'earnings', 'fee'] as const;

describe('/for-experts copy invariants (design rules)', () => {
  it('the page body carries no fee, margin, commission or earnings language', () => {
    const { container } = render(<ForExpertsPage />);
    const main = container.querySelector('main') as HTMLElement;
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
    expect(forbiddenTermsIn('20% commission, fee and earnings', FORBIDDEN)).toEqual([
      'commission',
      'earnings',
      'fee',
    ]);
  });
});
