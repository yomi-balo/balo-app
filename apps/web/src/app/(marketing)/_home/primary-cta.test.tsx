import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@/test/utils';
import { resolveRouteDir } from '@/invariants/_source-scan';
import { HeroSearch } from './hero-search';
import { ExpertsSection } from './experts-section';
import { FinalCtaSection } from './final-cta-section';
import { WaysSection } from './ways-section';
import { HowItWorksSection } from './how-it-works-section';
import { PricingSection } from './pricing-section';
import { ExpertBandSection } from './expert-band-section';
import { TestimonialsSection } from './testimonials-section';

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }) }));

/**
 * Primary CTAs on the marketing home are SOLID primary blue with white text (2026-12-10: the
 * blue→violet gradient button was removed from the app). Three surfaces:
 * - `hero-search.tsx`'s submit and `experts-section.tsx`'s 0-card "Browse every vetted expert"
 *   invitation carry `.mk-btn-solid`;
 * - the spotlight "Book a call" is the canonical `ExpertCard`'s `BookCallButton`, which uses
 *   Tailwind's `bg-primary` utilities (verified by a source scan of `expert-card.tsx` rather than
 *   a full `ExpertCard` render, which needs a much larger mock surface).
 * The final CTA band's gradient is the `.mk-final-card` PANEL, not a button: its two buttons are
 * `mk-btn-white` / `mk-btn-outline-light`.
 */
const HOME_DIR = resolveRouteDir([
  'src/app/(marketing)/_home',
  'apps/web/src/app/(marketing)/_home',
]);
const marketingHomeCss =
  HOME_DIR === '' ? '' : readFileSync(`${HOME_DIR}/marketing-home.css`, 'utf8');

const EXPERT_CARD_CANDIDATES = [
  'src/components/expert/expert-card.tsx',
  'apps/web/src/components/expert/expert-card.tsx',
];
const expertCardPath = EXPERT_CARD_CANDIDATES.map((c) => resolveRouteDir([c])).find(
  (p) => p !== ''
);
const expertCardSource = expertCardPath ? readFileSync(expertCardPath, 'utf8') : '';

/** The body of the block whose selector text is exactly `${selector} {`, up to its own `}` —
 * every rule this file looks up is a single-level (non-nested) declaration block. */
function ruleBody(source: string, selector: string): string {
  const marker = `${selector} {`;
  const start = source.indexOf(marker);
  if (start === -1) return '';
  const end = source.indexOf('}', start + marker.length);
  return end === -1 ? '' : source.slice(start + marker.length, end);
}

describe('primary-cta — source files were found (guard)', () => {
  it('resolved marketing-home.css and expert-card.tsx with non-trivial content', () => {
    expect(marketingHomeCss.length).toBeGreaterThan(1000);
    expect(expertCardSource.length).toBeGreaterThan(1000);
  });
});

describe('primary-cta — the hero search submit (surface 1 of 3)', () => {
  it('carries .mk-btn-solid', () => {
    render(
      <HeroSearch
        taxonomy={{ groups: [] }}
        productNameMap={{}}
        chips={[]}
        phrases={['fix a broken Flow before lunch']}
        projectPhrases={['migrate us from HubSpot to Sales Cloud']}
        verticalName="Salesforce"
        isLoggedIn={false}
      />
    );
    const submit = screen.getByRole('button', { name: /Find experts/i });
    expect(submit.className).toContain('mk-btn-solid');
    expect(submit.className).not.toContain('mk-btn-grad');
  });
});

describe('primary-cta — the experts-section 0-card invitation CTA (surface 2 of 3)', () => {
  it('carries .mk-btn-solid, and the sibling "Browse all experts" head-link does not', () => {
    render(<ExpertsSection experts={[]} expertTotal={null} />);
    const invite = screen.getByRole('link', { name: 'Browse every vetted expert' });
    expect(invite.className).toContain('mk-btn-solid');

    const headLink = screen.getByRole('link', { name: 'Browse all experts' });
    expect(headLink.className).not.toContain('mk-btn-solid');
  });
});

describe('primary-cta — the spotlight "Book a call" button (surface 3 of 3, a DIFFERENT mechanism)', () => {
  it("expert-card.tsx's BookCallButton uses solid primary utility classes, not a gradient", () => {
    const marker = 'function BookCallButton(';
    const start = expertCardSource.indexOf(marker);
    expect(start).toBeGreaterThan(-1);
    const end = expertCardSource.indexOf('\n}\n', start);
    const body = end === -1 ? expertCardSource.slice(start) : expertCardSource.slice(start, end);

    expect(body).toContain('Book a call');
    expect(body).toContain('bg-primary');
    expect(body).toContain('text-primary-foreground');
    expect(body).not.toContain('bg-gradient-to-r');
    expect(body).not.toContain('mk-btn-grad');
  });
});

describe('primary-cta — the final CTA band is the gradient PANEL, and its two buttons are not', () => {
  it('renders mk-btn-white / mk-btn-outline-light on the buttons, and .mk-final-card wraps them', () => {
    const { container } = render(<FinalCtaSection />);
    const findAnExpert = screen.getByRole('link', { name: 'Find an expert' });
    const createAccount = screen.getByRole('link', { name: 'Create a free account' });

    expect(findAnExpert.className).toContain('mk-btn-white');
    expect(createAccount.className).toContain('mk-btn-outline-light');

    const card = container.querySelector('.mk-final-card');
    expect(card).not.toBeNull();
    expect(card?.contains(findAnExpert)).toBe(true);
  });

  /**
   * BAL-493 fix round 1 (review MAJOR 5) — plan §19 deviation #12 shipped IN REVERSE. D3
   * removed "Get started" from the signed-out header on the condition that the page keeps a
   * prominent client-signup path; as first built, the final band offered a THIRD expert CTA
   * and the footer held the only client-signup link on the page. This pins the direction.
   */
  it('the secondary CTA is the CLIENT signup path (/signup), not a third expert-funnel link', () => {
    render(<FinalCtaSection />);

    const createAccount = screen.getByRole('link', { name: 'Create a free account' });
    expect(createAccount).toHaveAttribute('href', '/signup');
    expect(screen.queryByRole('link', { name: 'Become an expert' })).toBeNull();
  });

  it('CSS: .mk-final-card carries the gradient background AND white foreground text (AC-2 amendment)', () => {
    const body = ruleBody(marketingHomeCss, '.mk-final-card');
    expect(body).toContain('background: var(--grad)');
    expect(body).toContain('color: var(--primary-foreground)');
  });
});

describe('primary-cta — no OTHER section on the page carries a primary CTA', () => {
  it('Ways / How-it-works / Pricing / For-experts / Testimonials render zero .mk-btn-solid elements', () => {
    for (const Section of [
      WaysSection,
      HowItWorksSection,
      PricingSection,
      ExpertBandSection,
      TestimonialsSection,
    ]) {
      const { container, unmount } = render(<Section />);
      expect(container.querySelectorAll('.mk-btn-solid')).toHaveLength(0);
      unmount();
    }
  });
});

describe('primary-cta — CSS: the solid CTA keeps white text, and no gradient button rule is left', () => {
  it('.mk-btn-solid sets color: var(--primary-foreground), and :hover does not redeclare it', () => {
    const base = ruleBody(marketingHomeCss, '.mk-btn-solid');
    expect(base).toContain('background: var(--primary)');
    expect(base).toContain('color: var(--primary-foreground)');
    expect(ruleBody(marketingHomeCss, '.mk-btn-solid:hover')).not.toContain('color:');
  });

  it('declares no .mk-btn-grad rule', () => {
    expect(marketingHomeCss).not.toContain('.mk-btn-grad');
  });
});
