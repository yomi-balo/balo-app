import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { axe } from '@/test/axe';

// ── Mocks ───────────────────────────────────────────────────────

// Filter motion-only props so jsdom doesn't warn about unknown DOM attributes.
// Includes `button` (CTAs + heart) on top of div/span used by the card.
vi.mock('motion/react', () => {
  const MOTION_PROPS = new Set([
    'variants',
    'initial',
    'animate',
    'exit',
    'whileHover',
    'whileTap',
    'transition',
  ]);
  const filterMotion = (props: Record<string, unknown>): Record<string, unknown> =>
    Object.fromEntries(Object.entries(props).filter(([k]) => !MOTION_PROPS.has(k)));

  return {
    motion: {
      div: ({ children, ...props }: React.PropsWithChildren<Record<string, unknown>>) => (
        <div {...filterMotion(props)}>{children}</div>
      ),
      span: ({ children, ...props }: React.PropsWithChildren<Record<string, unknown>>) => (
        <span {...filterMotion(props)}>{children}</span>
      ),
      button: ({ children, ...props }: React.PropsWithChildren<Record<string, unknown>>) => (
        <button {...filterMotion(props)}>{children}</button>
      ),
    },
    AnimatePresence: ({ children }: React.PropsWithChildren) => children,
  };
});

// Control photo ↔ initials deterministically. The card calls
// getAvatarUrl(expert.avatarUrl, 'profile'); a non-null return → photo state.
const mockGetAvatarUrl = vi.fn<(key: string | null, size: string) => string | null>();
vi.mock('@/lib/storage/avatar-url', () => ({
  getAvatarUrl: (key: string | null, size: string) => mockGetAvatarUrl(key, size),
}));

import { ExpertCard } from './expert-card';
import type { ExpertCardData } from './expert-card.types';

// ── Factory ─────────────────────────────────────────────────────

function makeExpert(overrides: Partial<ExpertCardData> = {}): ExpertCardData {
  return {
    id: 'expert-1',
    username: 'jane-doe',
    name: 'Jane Doe',
    initials: 'JD',
    avatarUrl: 'avatars/jane.jpg',
    headline: 'Senior Salesforce Architect',
    bio: 'Ten years building scalable orgs across finance and healthcare verticals.',
    countryCode: 'AU',
    rate: 3.44,
    nextAvailableAt: null,
    bookable: true,
    languages: [{ name: 'English', flagEmoji: '🇬🇧' }],
    agency: null,
    distinctions: {
      isSalesforceMvp: false,
      isSalesforceCta: false,
      isCertifiedTrainer: false,
    },
    rating: null,
    ratingCount: 0,
    yearsExperience: 8,
    consultationCount: 132,
    expertise: [
      { product: 'Sales Cloud', skills: ['technical', 'architecture'] },
      { product: 'Service Cloud', skills: ['admin'] },
    ],
    ...overrides,
  };
}

describe('ExpertCard', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    // Default: a real CDN URL → photo state.
    mockGetAvatarUrl.mockReturnValue('https://cdn.balo.dev/avatars/jane.jpg');
  });

  // ── Avatar: photo vs initials ─────────────────────────────────

  it('renders the avatar photo when getAvatarUrl returns a URL', () => {
    render(<ExpertCard expert={makeExpert()} />);
    const img = screen.getByRole('img', { name: 'Jane Doe' });
    expect(img).toHaveAttribute('src', expect.stringContaining('jane.jpg'));
    // Initials are not painted while the photo is showing.
    expect(screen.queryByText('JD')).not.toBeInTheDocument();
  });

  it('falls back to initials when getAvatarUrl returns null', () => {
    mockGetAvatarUrl.mockReturnValue(null);
    render(<ExpertCard expert={makeExpert()} />);
    expect(screen.queryByRole('img', { name: 'Jane Doe' })).not.toBeInTheDocument();
    expect(screen.getByText('JD')).toBeInTheDocument();
  });

  it('swaps to the initials fallback when the photo errors', () => {
    render(<ExpertCard expert={makeExpert()} />);
    const img = screen.getByRole('img', { name: 'Jane Doe' });
    fireEvent.error(img);
    expect(screen.queryByRole('img', { name: 'Jane Doe' })).not.toBeInTheDocument();
    expect(screen.getByText('JD')).toBeInTheDocument();
  });

  // ── Agency badge: logo vs name vs none ────────────────────────

  it('renders the agency logo image when a logoUrl is present', () => {
    render(
      <ExpertCard
        expert={makeExpert({ agency: { name: 'MIDCAI', logoUrl: 'https://logos/midcai.png' } })}
      />
    );
    const logo = screen.getByRole('img', { name: /MIDCAI/i });
    expect(logo).toHaveAttribute('src', expect.stringContaining('midcai.png'));
  });

  it('renders the agency name as text when no logoUrl', () => {
    render(<ExpertCard expert={makeExpert({ agency: { name: 'MIDCAI', logoUrl: null } })} />);
    expect(screen.getByText('MIDCAI')).toBeInTheDocument();
    expect(screen.queryByRole('img', { name: /MIDCAI/i })).not.toBeInTheDocument();
  });

  it('renders no agency badge when agency is null', () => {
    render(<ExpertCard expert={makeExpert({ agency: null })} />);
    expect(screen.queryByText('MIDCAI')).not.toBeInTheDocument();
  });

  // ── Rating gate (always null in v1) ───────────────────────────

  it('renders no rating UI when rating is null', () => {
    render(<ExpertCard expert={makeExpert({ rating: null, ratingCount: 0 })} />);
    expect(screen.queryByText('(0)')).not.toBeInTheDocument();
    // No rating value text either.
    expect(screen.queryByText(/^\d\.\d$/)).not.toBeInTheDocument();
  });

  it('renders the rating badge with value and review count when rating is set', () => {
    render(<ExpertCard expert={makeExpert({ rating: 4.8, ratingCount: 27 })} />);
    expect(screen.getByText('4.8')).toBeInTheDocument();
    expect(screen.getByText('(27)')).toBeInTheDocument();
  });

  /**
   * ⚠ THE BADGE HAS AN ACCESSIBLE NAME, AND THE COUNT IS "ENGAGEMENTS". The three nodes
   * announced as "4.8 27" before — two orphan numbers with no scale and no noun.
   */
  it('gives the rating badge an accessible name that says engagements', () => {
    render(<ExpertCard expert={makeExpert({ rating: 4.8, ratingCount: 27 })} />);
    expect(screen.getByText('Rated 4.8 out of 5 across 27 engagements')).toBeInTheDocument();
  });

  // ── Sessions / New ────────────────────────────────────────────

  it('shows "New" and no session count when consultationCount is 0 (grid)', () => {
    render(<ExpertCard expert={makeExpert({ consultationCount: 0, rating: null })} />);
    expect(screen.getByText('New')).toBeInTheDocument();
    expect(screen.queryByText(/sessions/)).not.toBeInTheDocument();
  });

  it('shows "N sessions" and no "New" when consultationCount is positive (grid)', () => {
    render(<ExpertCard expert={makeExpert({ consultationCount: 132 })} />);
    expect(screen.getByText('132 sessions')).toBeInTheDocument();
    expect(screen.queryByText('New')).not.toBeInTheDocument();
  });

  /**
   * ⚠⚠ "PROVEN AND UNPROVEN AT ONCE" — the contradiction BAL-422 made reachable. `New` used
   * to be the plain `else` of "has sessions", but reviews anchor to ENGAGEMENTS, not
   * consultations: an expert with reviewed PROJECT work and no confirmed consultations has
   * `consultationCount === 0` AND a real rating, so the card read "4.8 (12)" and "New" side
   * by side. Unreachable before this PR only because `RatingBadge` never rendered.
   */
  it('does NOT call a rated expert "New", even with zero sessions (grid)', () => {
    render(
      <ExpertCard expert={makeExpert({ consultationCount: 0, rating: 4.8, ratingCount: 12 })} />
    );
    expect(screen.getByText('4.8')).toBeInTheDocument();
    expect(screen.queryByText('New')).not.toBeInTheDocument();
    // …and it does not invent a session count to fill the gap either.
    expect(screen.queryByText(/sessions/)).not.toBeInTheDocument();
  });

  it('does NOT call a rated expert "New expert", even with zero sessions (list)', () => {
    render(
      <ExpertCard
        variant="list"
        expert={makeExpert({ consultationCount: 0, rating: 4.8, ratingCount: 12 })}
      />
    );
    expect(screen.queryByText('New expert')).not.toBeInTheDocument();
  });

  // ── Distinctions ──────────────────────────────────────────────

  it('renders the Salesforce MVP label when isSalesforceMvp is true', () => {
    render(
      <ExpertCard
        expert={makeExpert({
          distinctions: {
            isSalesforceMvp: true,
            isSalesforceCta: false,
            isCertifiedTrainer: false,
          },
        })}
      />
    );
    expect(screen.getByText('Salesforce MVP')).toBeInTheDocument();
    expect(screen.queryByText('CTA')).not.toBeInTheDocument();
    expect(screen.queryByText('Certified Trainer')).not.toBeInTheDocument();
  });

  it('renders the CTA label when isSalesforceCta is true', () => {
    render(
      <ExpertCard
        expert={makeExpert({
          distinctions: {
            isSalesforceMvp: false,
            isSalesforceCta: true,
            isCertifiedTrainer: false,
          },
        })}
      />
    );
    expect(screen.getByText('CTA')).toBeInTheDocument();
    expect(screen.queryByText('Salesforce MVP')).not.toBeInTheDocument();
  });

  it('does not render a Certified Trainer label when isCertifiedTrainer is true', () => {
    render(
      <ExpertCard
        expert={makeExpert({
          distinctions: {
            isSalesforceMvp: false,
            isSalesforceCta: false,
            isCertifiedTrainer: true,
          },
        })}
      />
    );
    expect(screen.queryByText('Certified Trainer')).not.toBeInTheDocument();
    expect(screen.queryByText('CTA')).not.toBeInTheDocument();
  });

  it('renders no distinction labels when all flags are false', () => {
    render(<ExpertCard expert={makeExpert()} />);
    expect(screen.queryByText('Salesforce MVP')).not.toBeInTheDocument();
    expect(screen.queryByText('CTA')).not.toBeInTheDocument();
  });

  // ── Availability ──────────────────────────────────────────────

  it.each(['grid', 'list'] as const)(
    'shows no availability pill for a bookable expert with no slot, and keeps Book a call (%s)',
    (variant) => {
      render(
        <ExpertCard
          expert={makeExpert({ bookable: true, nextAvailableAt: null })}
          variant={variant}
        />
      );
      expect(screen.queryByText('No availability')).not.toBeInTheDocument();
      expect(screen.queryByText(/Next:|Available/)).not.toBeInTheDocument();
      expect(screen.getByText('Book a call')).toBeInTheDocument();
    }
  );

  it.each(['grid', 'list'] as const)(
    'shows no availability pill when not bookable, even with a cached slot (%s)',
    (variant) => {
      render(
        <ExpertCard
          expert={makeExpert({ bookable: false, nextAvailableAt: '2030-01-01T00:00:00Z' })}
          variant={variant}
        />
      );
      expect(screen.queryByText('Message to arrange')).not.toBeInTheDocument();
      expect(screen.queryByText('No availability')).not.toBeInTheDocument();
      expect(screen.queryByText(/Next:|Available/)).not.toBeInTheDocument();
    }
  );

  // ── Location ──────────────────────────────────────────────────

  it('renders the country name for a known countryCode', () => {
    render(<ExpertCard expert={makeExpert({ countryCode: 'AU' })} />);
    expect(screen.getByText('Australia')).toBeInTheDocument();
  });

  it('renders "Remote" when countryCode is null', () => {
    render(<ExpertCard expert={makeExpert({ countryCode: null })} />);
    expect(screen.getByText('Remote')).toBeInTheDocument();
  });

  // ── Rate ──────────────────────────────────────────────────────

  it('renders the formatted rate with a per-minute label (grid)', () => {
    render(<ExpertCard expert={makeExpert({ rate: 3.44 })} />);
    expect(screen.getByText('A$3.44')).toBeInTheDocument();
    expect(screen.getByText('per minute')).toBeInTheDocument();
  });

  it('renders a placeholder (no NaN / no A$null) when rate is null', () => {
    render(<ExpertCard expert={makeExpert({ rate: null })} />);
    expect(screen.getByText('rate not set')).toBeInTheDocument();
    expect(screen.queryByText(/NaN/)).not.toBeInTheDocument();
    expect(screen.queryByText(/A\$null/)).not.toBeInTheDocument();
  });

  it('renders a rate placeholder (no NaN / no A$null) in the list variant when rate is null', () => {
    render(<ExpertCard expert={makeExpert({ rate: null })} variant="list" />);
    expect(screen.getByText('rate not set')).toBeInTheDocument();
    expect(screen.queryByText(/NaN/)).not.toBeInTheDocument();
    expect(screen.queryByText(/A\$null/)).not.toBeInTheDocument();
  });

  // ── Headline fallback ─────────────────────────────────────────

  it('falls back to the first expertise product when headline is null', () => {
    // "Sales Cloud" also appears as an expertise pill, so the fallback headline
    // makes it appear twice (headline + pill) rather than once.
    render(<ExpertCard expert={makeExpert({ headline: null })} />);
    expect(screen.getAllByText('Sales Cloud').length).toBeGreaterThanOrEqual(2);
  });

  it('falls back to "Salesforce Expert" when headline is null and there is no expertise', () => {
    render(<ExpertCard expert={makeExpert({ headline: null, expertise: [] })} />);
    expect(screen.getByText('Salesforce Expert')).toBeInTheDocument();
  });

  // ── List variant ──────────────────────────────────────────────

  it('renders the list variant with name, meta, bio and CTAs', () => {
    render(<ExpertCard expert={makeExpert()} variant="list" />);
    expect(screen.getByText('Jane Doe')).toBeInTheDocument();
    // Meta line shows flag + country name together.
    expect(screen.getByText(/Australia/)).toBeInTheDocument();
    expect(screen.getByText('132 sessions')).toBeInTheDocument();
    expect(screen.getByText(/Ten years building scalable orgs/)).toBeInTheDocument();
    expect(screen.getByText('View profile')).toBeInTheDocument();
    expect(screen.getByText('Book a call')).toBeInTheDocument();
  });

  it('uses the "New expert" meta label in the list variant when there are no sessions', () => {
    render(
      <ExpertCard expert={makeExpert({ consultationCount: 0, rating: null })} variant="list" />
    );
    expect(screen.getByText('New expert')).toBeInTheDocument();
  });

  // ── CTA callbacks ─────────────────────────────────────────────

  it('fires onViewProfile and onBook when their CTAs are clicked', async () => {
    const onBook = vi.fn();
    const onViewProfile = vi.fn();
    const user = userEvent.setup();
    render(<ExpertCard expert={makeExpert()} onBook={onBook} onViewProfile={onViewProfile} />);

    await user.click(screen.getByRole('button', { name: /view profile/i }));
    expect(onViewProfile).toHaveBeenCalledOnce();

    await user.click(screen.getByRole('button', { name: /book a call/i }));
    expect(onBook).toHaveBeenCalledOnce();
  });

  it.each(['grid', 'list'] as const)(
    'marks a pending Book a call busy and ignores clicks, keeping focus (%s)',
    async (variant) => {
      const onBook = vi.fn();
      const user = userEvent.setup();
      render(<ExpertCard expert={makeExpert()} variant={variant} onBook={onBook} bookPending />);

      const button = screen.getByRole('button', { name: /book a call/i });
      expect(button).not.toBeDisabled();
      expect(button).toHaveAttribute('aria-disabled', 'true');
      expect(button).toHaveAttribute('aria-busy', 'true');
      button.focus();
      await user.click(button);
      expect(onBook).not.toHaveBeenCalled();
      expect(button).toHaveFocus();
    }
  );

  it('toggles the favorite heart aria-label on click', async () => {
    const user = userEvent.setup();
    render(<ExpertCard expert={makeExpert()} />);

    const heart = screen.getByRole('button', { name: /add to favorites/i });
    await user.click(heart);
    expect(screen.getByRole('button', { name: /remove from favorites/i })).toBeInTheDocument();
  });

  it('renders the favorite heart in the list variant too', () => {
    render(<ExpertCard expert={makeExpert()} variant="list" />);
    expect(screen.getByRole('button', { name: /add to favorites/i })).toBeInTheDocument();
  });
});

// ── Profile links (BAL-640) ─────────────────────────────────────

describe('ExpertCard — profile links', () => {
  const SIX_PRODUCTS = [
    'Sales Cloud',
    'Service Cloud',
    'Experience Cloud',
    'CPQ',
    'Pardot',
    'MuleSoft',
  ];
  const manyProducts = makeExpert({
    expertise: SIX_PRODUCTS.map((product) => ({ product, skills: ['technical' as const] })),
  });

  function renderLinked(variant: 'grid' | 'list', expert = manyProducts) {
    const onProfileLinkClick = vi.fn();
    const onBook = vi.fn();
    const utils = render(
      <ExpertCard
        expert={expert}
        variant={variant}
        profileHref="/experts/jane"
        onProfileLinkClick={onProfileLinkClick}
        onBook={onBook}
      />
    );
    return { ...utils, onProfileLinkClick, onBook };
  }

  it.each(['grid', 'list'] as const)(
    'exposes exactly one link named for the expert, to the profile (%s)',
    async (variant) => {
      const user = userEvent.setup();
      const { onProfileLinkClick } = renderLinked(variant);

      const link = screen.getByRole('link', { name: 'Jane Doe' });
      expect(link).toHaveAttribute('href', '/experts/jane');

      await user.click(link);
      expect(onProfileLinkClick).toHaveBeenCalledExactlyOnceWith('card');
    }
  );

  it.each(['grid', 'list'] as const)('tracks a middle-click on the name link (%s)', (variant) => {
    const { onProfileLinkClick } = renderLinked(variant);
    const link = screen.getByRole('link', { name: 'Jane Doe' });

    fireEvent(link, new MouseEvent('auxclick', { bubbles: true, button: 2 }));
    expect(onProfileLinkClick).not.toHaveBeenCalled();

    fireEvent(link, new MouseEvent('auxclick', { bubbles: true, button: 1 }));
    expect(onProfileLinkClick).toHaveBeenCalledExactlyOnceWith('card');
  });

  it.each(['grid', 'list'] as const)(
    'keeps the View profile link out of the tab order and accessibility tree (%s)',
    async (variant) => {
      const user = userEvent.setup();
      const { container, onProfileLinkClick } = renderLinked(variant);

      const viewProfile = container.querySelector<HTMLAnchorElement>('a[tabindex="-1"]');
      expect(viewProfile).not.toBeNull();
      expect(viewProfile).toHaveAttribute('href', '/experts/jane');
      expect(viewProfile).toHaveAttribute('aria-hidden', 'true');
      expect(screen.queryByRole('link', { name: /view profile/i })).not.toBeInTheDocument();

      await user.click(viewProfile as HTMLAnchorElement);
      expect(onProfileLinkClick).toHaveBeenCalledExactlyOnceWith('button');
    }
  );

  it.each(['grid', 'list'] as const)(
    'tabs heart → name link → more products → Book a call (%s)',
    async (variant) => {
      const user = userEvent.setup();
      renderLinked(variant);

      await user.tab();
      expect(screen.getByRole('button', { name: /add to favorites/i })).toHaveFocus();
      await user.tab();
      expect(screen.getByRole('link', { name: 'Jane Doe' })).toHaveFocus();
      await user.tab();
      expect(screen.getByRole('link', { name: /more products/i })).toHaveFocus();
      await user.tab();
      expect(screen.getByRole('button', { name: /book a call/i })).toHaveFocus();
    }
  );

  it('links "+N more products" to the profile expertise section (grid)', async () => {
    const user = userEvent.setup();
    const { onProfileLinkClick } = renderLinked('grid');

    const more = screen.getByRole('link', { name: '+2 more products' });
    expect(more).toHaveAttribute('href', '/experts/jane#section-expertise');

    await user.click(more);
    expect(onProfileLinkClick).toHaveBeenCalledExactlyOnceWith('more_products');
  });

  it('links "+N more products" in the list variant after five visible products', () => {
    renderLinked('list');
    expect(screen.getByRole('link', { name: '+1 more products' })).toHaveAttribute(
      'href',
      '/experts/jane#section-expertise'
    );
  });

  it('tracks a middle-click on the more-products link', () => {
    const { onProfileLinkClick } = renderLinked('grid');
    fireEvent(
      screen.getByRole('link', { name: '+2 more products' }),
      new MouseEvent('auxclick', { bubbles: true, button: 1 })
    );
    expect(onProfileLinkClick).toHaveBeenCalledExactlyOnceWith('more_products');
  });

  it('renders no more-products link when expertise fits the limit', () => {
    renderLinked('grid', makeExpert());
    expect(screen.queryByText(/more products/)).not.toBeInTheDocument();
  });

  it.each(['grid', 'list'] as const)(
    'fires Book and the heart on their own handlers, not the profile link (%s)',
    async (variant) => {
      const user = userEvent.setup();
      const { onBook, onProfileLinkClick } = renderLinked(variant);

      await user.click(screen.getByRole('button', { name: /book a call/i }));
      await user.click(screen.getByRole('button', { name: /add to favorites/i }));

      expect(onBook).toHaveBeenCalledOnce();
      expect(onProfileLinkClick).not.toHaveBeenCalled();
      expect(screen.getByRole('button', { name: /remove from favorites/i })).toBeInTheDocument();
    }
  );

  it.each(['grid', 'list'] as const)(
    'renders the same text but no links without profileHref (%s)',
    (variant) => {
      render(<ExpertCard expert={manyProducts} variant={variant} />);
      expect(screen.queryByRole('link')).not.toBeInTheDocument();
      expect(screen.getByText('Jane Doe')).toBeInTheDocument();
      expect(
        screen.getByText(variant === 'grid' ? '+2 more products' : '+1 more products')
      ).toBeInTheDocument();
    }
  );

  it('keeps the onViewProfile button when there is no profileHref', () => {
    render(<ExpertCard expert={makeExpert()} onViewProfile={vi.fn()} />);
    expect(screen.getByRole('button', { name: /view profile/i })).toBeInTheDocument();
  });

  function renderWithQuote(variant: 'grid' | 'list') {
    const onProfileLinkClick = vi.fn();
    const onQuoteClick = vi.fn();
    const utils = render(
      <ExpertCard
        expert={manyProducts}
        variant={variant}
        profileHref="/experts/jane"
        onProfileLinkClick={onProfileLinkClick}
        onBook={vi.fn()}
        quoteHref="/experts/jane?project=1"
        onQuoteClick={onQuoteClick}
      />
    );
    return { ...utils, onProfileLinkClick, onQuoteClick };
  }

  it.each(['grid', 'list'] as const)(
    'replaces View profile with a Request a quote link when quoteHref is set (%s)',
    async (variant) => {
      const user = userEvent.setup();
      const { container, onProfileLinkClick, onQuoteClick } = renderWithQuote(variant);

      const quote = screen.getByRole('link', { name: 'Request a quote' });
      expect(quote).toHaveAttribute('href', '/experts/jane?project=1');
      expect(screen.queryByText('View profile')).not.toBeInTheDocument();
      expect(container.querySelector('a[aria-hidden="true"]')).toBeNull();

      await user.click(quote);
      expect(onQuoteClick).toHaveBeenCalledOnce();
      expect(onProfileLinkClick).not.toHaveBeenCalled();
    }
  );

  it('tracks a middle-click on Request a quote', () => {
    const { onQuoteClick } = renderWithQuote('grid');
    const quote = screen.getByRole('link', { name: 'Request a quote' });

    fireEvent(quote, new MouseEvent('auxclick', { bubbles: true, button: 2 }));
    expect(onQuoteClick).not.toHaveBeenCalled();

    fireEvent(quote, new MouseEvent('auxclick', { bubbles: true, button: 1 }));
    expect(onQuoteClick).toHaveBeenCalledOnce();
  });

  it.each(['grid', 'list'] as const)(
    'tabs name link → more products → Request a quote → Book a call (%s)',
    async (variant) => {
      const user = userEvent.setup();
      renderWithQuote(variant);

      await user.tab();
      await user.tab();
      expect(screen.getByRole('link', { name: 'Jane Doe' })).toHaveFocus();
      await user.tab();
      expect(screen.getByRole('link', { name: /more products/i })).toHaveFocus();
      await user.tab();
      expect(screen.getByRole('link', { name: 'Request a quote' })).toHaveFocus();
      await user.tab();
      expect(screen.getByRole('button', { name: /book a call/i })).toHaveFocus();
    }
  );

  it.each(['grid', 'list'] as const)(
    'has no axe violations with Request a quote (%s)',
    async (variant) => {
      const { container } = renderWithQuote(variant);
      expect(await axe(container)).toHaveNoViolations();
    }
  );

  it.each(['grid', 'list'] as const)(
    'offers a Message link and no Book a call when not bookable (%s)',
    (variant) => {
      const onMessageClick = vi.fn();
      render(
        <ExpertCard
          expert={makeExpert({ bookable: false })}
          variant={variant}
          profileHref="/experts/jane-doe"
          messageHref="/experts/jane-doe?message=1"
          onMessageClick={onMessageClick}
        />
      );
      const message = screen.getByRole('link', { name: 'Message' });
      expect(message).toHaveAttribute('href', '/experts/jane-doe?message=1');
      expect(message).toHaveClass('bg-primary', 'text-primary-foreground');
      expect(message).toHaveClass('active:scale-[.98]', 'motion-reduce:active:scale-100');
      expect(screen.queryByText('Book a call')).not.toBeInTheDocument();
    }
  );

  it('fires onMessageClick when Message is followed, and on middle-click', async () => {
    const onMessageClick = vi.fn();
    const user = userEvent.setup();
    render(
      <ExpertCard
        expert={makeExpert({ bookable: false })}
        profileHref="/experts/jane-doe"
        messageHref="/experts/jane-doe?message=1"
        onMessageClick={onMessageClick}
      />
    );
    const message = screen.getByRole('link', { name: 'Message' });
    message.addEventListener('click', (event) => event.preventDefault());
    await user.click(message);
    expect(onMessageClick).toHaveBeenCalledOnce();

    fireEvent(message, new MouseEvent('auxclick', { bubbles: true, button: 1 }));
    expect(onMessageClick).toHaveBeenCalledTimes(2);
  });

  it('renders Message as a static label when the card has no message link', () => {
    render(<ExpertCard expert={makeExpert({ bookable: false })} />);
    expect(screen.getByText('Message')).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Message' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /book a call/i })).not.toBeInTheDocument();
  });

  it('keeps Book a call for a bookable expert even with a message link', () => {
    render(
      <ExpertCard
        expert={makeExpert()}
        onBook={vi.fn()}
        messageHref="/experts/jane-doe?message=1"
      />
    );
    expect(screen.getByRole('button', { name: /book a call/i })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Message' })).not.toBeInTheDocument();
  });

  it.each(['grid', 'list'] as const)(
    'has no axe violations when not bookable (%s)',
    async (variant) => {
      const { container } = render(
        <ExpertCard
          expert={makeExpert({ bookable: false })}
          variant={variant}
          profileHref="/experts/jane-doe"
          messageHref="/experts/jane-doe?message=1"
        />
      );
      expect(await axe(container)).toHaveNoViolations();
    }
  );

  it('renders Book a call as a solid primary button, not a gradient', () => {
    renderLinked('grid');
    const book = screen.getByRole('button', { name: /book a call/i });
    expect(book).toHaveClass('bg-primary', 'text-primary-foreground');
    expect(book).not.toHaveClass('bg-gradient-to-r');
  });

  it.each(['grid', 'list'] as const)('has no axe violations when linked (%s)', async (variant) => {
    const { container } = renderLinked(variant);
    expect(await axe(container)).toHaveNoViolations();
  });
});
