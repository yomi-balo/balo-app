import type React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, act, within, waitFor } from '@/test/utils';
import userEvent from '@testing-library/user-event';
import { axe } from '@/test/axe';
import {
  track,
  CASE_MESSAGING_EVENTS,
  EXPERT_PROFILE_EVENTS,
  PROJECT_EVENTS,
} from '@/lib/analytics';
import { toast } from 'sonner';
import type { ExpertProfileView } from '@/components/expert/profile';
import { EMPTY_TAXONOMY } from '@/lib/search/taxonomy';
import type { BookingContext } from '@/components/booking';

const EMPTY_TAXONOMIES = { tags: EMPTY_TAXONOMY, products: EMPTY_TAXONOMY };

vi.mock('sonner', () => ({
  toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }),
}));

const mockTrack = vi.mocked(track);
const mockToast = vi.mocked(toast);

// useIsMobile reads window.matchMedia (absent in jsdom). The codebase pattern is
// to mock the hook directly (see top-nav.test.tsx / drawer.test.tsx). It only
// drives the analytics `viewport` value here, not layout — default to desktop.
vi.mock('@/hooks/use-mobile', () => ({ useIsMobile: () => false }));

// The mounted ProjectRequestPanel imports the `'use server'` action (pulls
// server-only deps at module load). Mock it so the client tree mounts cleanly.
vi.mock('@/lib/project-request/actions/submit-project-request', () => ({
  submitProjectRequestAction: vi.fn(),
}));

// BAL-400 — the mounted BookingFlowDialog imports THREE `'use server'` action modules at
// module load (same reason as the project-request mock above). Mock all three so the client
// tree mounts cleanly without dragging `@balo/db` into the test.
vi.mock('@/lib/booking/actions/book-consultation', () => ({
  bookConsultationAction: vi.fn(),
}));
vi.mock('@/lib/booking/actions/refetch-open-cases', () => ({
  refetchOpenCasesAction: vi.fn().mockResolvedValue({ ok: false }),
}));
// The mounted MessageComposerDialog imports the open-case Server Action at module load.
vi.mock('@/lib/cases/actions/open-case-by-message', () => ({
  openCaseByMessageAction: vi.fn(),
}));
vi.mock('@/lib/booking/actions/refetch-booking-context', () => ({
  refetchBookingContextAction: vi.fn().mockResolvedValue({ ok: false }),
}));

const { mockAuthModalOpen } = vi.hoisted(() => ({ mockAuthModalOpen: vi.fn() }));
vi.mock('@/hooks/use-auth-modal', () => ({
  useAuthModal: () => ({ open: mockAuthModalOpen, close: vi.fn(), isOpen: false }),
}));

const mockRouterRefresh = vi.fn();
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), refresh: mockRouterRefresh }),
}));

// `ExpertAvailabilityCalendar` (embedded by Step 1) calls `fetch` on mount. No test in this
// file exercises the calendar's own states (that's `ExpertAvailabilityCalendar.test.tsx`'s
// job) — stub a rejection so it resolves to its (already-tested) error state instantly, never
// a real network attempt.
beforeEach(() => {
  globalThis.localStorage.clear();
  vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('not mocked in this test file')));
});
afterEach(() => {
  vi.unstubAllGlobals();
});

import { ExpertProfileClient } from './expert-profile-client';

const DEFAULT_BOOKING_CONTEXT: BookingContext = {
  arm: 'single_company',
  viewerUserId: 'user-1',
  company: { id: 'company-1', name: 'Northwind Industrial', logoUrl: null },
  openCases: [],
  resolvedCaseCount: 0,
};

/** The five BAL-400 props every render call site now needs, with sane defaults. */
const bookingProps = {
  bookingAvatarUrl: null,
  productsTaxonomy: EMPTY_TAXONOMY,
  bookingContext: DEFAULT_BOOKING_CONTEXT as BookingContext | null,
  viewerEmailDomain: null as string | null,
  autoOpenBooking: false,
  autoOpenBookingSource: 'profile' as const,
  autoOpenProject: false,
  autoOpenProjectEntryPoint: 'profile' as const,
  autoOpenMessage: false,
};

/**
 * A fully serializable `ExpertProfileView` mirroring the exact shape in
 * `components/expert/profile/types.ts` and what `mapProfileToView` produces
 * (string-formatted dates, no Drizzle rows). Overridable per test.
 */
function makeView(overrides: Partial<ExpertProfileView> = {}): ExpertProfileView {
  return {
    expertId: 'expert-1',
    agencyId: 'agency-1',
    name: 'Anil Pilania',
    firstName: 'Anil',
    initials: 'AP',
    headline: 'Salesforce Solution Architect',
    bio: 'Seasoned architect.\n\nLed dozens of orgs through complex migrations.',
    avatarKey: 'avatars/anil.png',
    countryCode: 'CA',
    country: 'Canada',
    rate: 9.5,
    yearsExperience: 9,
    consultationCount: 124,
    certCount: 2,
    availableForWork: true,
    bookable: true,
    vertical: { name: 'Salesforce', slug: 'salesforce' },
    baloVerified: true,
    topRated: false,
    // BAL-422 — the DEFAULT fixture is UNRATED, so every existing assertion in this file
    // keeps exercising the zero-review path (hero stat omitted, reviews section shows the
    // invitation empty state). Tests that want the rated path override both explicitly.
    ratingAverage: null,
    ratingCount: 0,
    competencies: [
      { id: 's1', name: 'Apex', proficiency: 10, title: 'Master', pct: 100 },
      { id: 's2', name: 'Flows', proficiency: 5, title: 'Intermediate', pct: 50 },
      { id: 's3', name: 'LWC', proficiency: 2, title: 'Basic awareness', pct: 20 },
    ],
    certifications: [
      { id: 'c1', name: 'Platform Developer I', logoUrl: 'https://cdn.test/pd1.png' },
      { id: 'c2', name: 'Administrator', logoUrl: null },
    ],
    languages: [
      { name: 'English', flagEmoji: '🇬🇧' },
      { name: 'Tamil', flagEmoji: null },
    ],
    languagesLabel: 'English, Tamil',
    agency: {
      name: 'Cloud Partners',
      slug: 'cloud-partners',
      logoUrl: null,
      initials: 'CP',
    },
    workHistory: [
      {
        role: 'Lead Architect',
        company: 'Cloud Partners',
        periodLabel: 'Apr 2025 — Present',
        durationLabel: '',
        isCurrent: true,
        responsibilitiesHtml: '<p>Leading the architecture practice.</p>',
      },
      {
        role: 'Senior Developer',
        company: 'Acme Corp',
        periodLabel: 'Nov 2017 — Apr 2020',
        durationLabel: '2 yrs 5 mos',
        isCurrent: false,
        responsibilitiesHtml: null,
      },
    ],
    reviews: [],
    ...overrides,
  };
}

/** A bare-bones profile that exercises every empty-state / null-gating branch. */
function makeSparseView(): ExpertProfileView {
  return makeView({
    expertId: 'expert-2',
    name: 'Salesforce Expert',
    firstName: 'this expert',
    initials: 'SE',
    headline: null,
    bio: null,
    avatarKey: null,
    countryCode: null,
    country: null,
    rate: null,
    yearsExperience: null,
    consultationCount: 0,
    certCount: 0,
    availableForWork: false,
    vertical: { name: 'Salesforce', slug: 'salesforce' },
    competencies: [],
    certifications: [],
    languages: [],
    languagesLabel: '',
    agency: null,
    workHistory: [],
  });
}

describe('ExpertProfileClient — full profile', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('renders the expert name, the section nav, and the booking CTA', () => {
    render(
      <ExpertProfileClient
        view={makeView()}
        portraitUrl="https://cdn.test/anil.png"
        isLoggedIn
        projectTaxonomies={EMPTY_TAXONOMIES}
        {...bookingProps}
      />
    );

    // Name appears in the hero.
    expect(screen.getByRole('heading', { name: 'Anil Pilania', level: 1 })).toBeInTheDocument();

    // Full section nav including Work (workHistory present).
    expect(screen.getByRole('button', { name: 'About' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Expertise' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Quick Starts' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Work' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Reviews' })).toBeInTheDocument();

    // Booking CTA + per-minute rate.
    expect(screen.getByRole('button', { name: /book a consultation/i })).toBeInTheDocument();
    expect(screen.getByText('A$9.50')).toBeInTheDocument();
  });

  it('renders the skills, certifications, work history, and agency lockup', () => {
    render(
      <ExpertProfileClient
        view={makeView()}
        portraitUrl={null}
        isLoggedIn={false}
        projectTaxonomies={EMPTY_TAXONOMIES}
        {...bookingProps}
      />
    );

    expect(screen.getByText('Apex')).toBeInTheDocument();
    expect(screen.getByText('Platform Developer I')).toBeInTheDocument();
    expect(screen.getByText('Lead Architect')).toBeInTheDocument();
    // Agency name shows in the hero lockup AND as the current role's company.
    expect(screen.getAllByText('Cloud Partners').length).toBeGreaterThan(0);
  });

  it('falls back to the illustrated portrait when portraitUrl is null', () => {
    const { container } = render(
      <ExpertProfileClient
        view={makeView()}
        portraitUrl={null}
        isLoggedIn
        projectTaxonomies={EMPTY_TAXONOMIES}
        {...bookingProps}
      />
    );
    // HeroPortrait is an inline SVG placeholder (no <img>).
    expect(container.querySelector('svg')).toBeTruthy();
  });
});

describe('ExpertProfileClient — sparse profile', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('omits the Work section and drops it from the nav when there is no history', () => {
    render(
      <ExpertProfileClient
        view={makeSparseView()}
        portraitUrl={null}
        isLoggedIn={false}
        projectTaxonomies={EMPTY_TAXONOMIES}
        {...bookingProps}
      />
    );
    expect(screen.queryByRole('button', { name: 'Work' })).not.toBeInTheDocument();
    // Remaining sections still render.
    expect(screen.getByRole('button', { name: 'About' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Reviews' })).toBeInTheDocument();
  });

  it('shows the empty states for bio, expertise, and reviews', () => {
    render(
      <ExpertProfileClient
        view={makeSparseView()}
        portraitUrl={null}
        isLoggedIn={false}
        projectTaxonomies={EMPTY_TAXONOMIES}
        {...bookingProps}
      />
    );
    expect(screen.getByText(/hasn't added a bio yet/i)).toBeInTheDocument();
    expect(
      screen.getByText(/Skills and certifications will appear here once they're added\./i)
    ).toBeInTheDocument();
    // ⚠ BAL-422 reframed this heading off the absence-framed "No reviews yet". It must not
    // simply restate the invitation beneath it either (an earlier fix made it "Be the first
    // to review", directly above "Be the first to work with …"), so the heading states where
    // ratings come from and the BODY does the inviting.
    expect(screen.getByText('Ratings come from completed work')).toBeInTheDocument();
    expect(screen.queryByText(/no reviews yet/i)).not.toBeInTheDocument();
  });

  /**
   * ⚠ BAL-422 — the hero stat and the reviews section read the SAME aggregate, so they
   * cannot contradict each other. This pins both halves of the zero-review case: the hero
   * omits the rating stat entirely (never `0.0`) while the section invites a first review.
   */
  it('omits the hero rating stat AND invites a first review when unrated', () => {
    const { container } = render(
      <ExpertProfileClient
        view={makeSparseView()}
        portraitUrl={null}
        isLoggedIn={false}
        projectTaxonomies={EMPTY_TAXONOMIES}
        {...bookingProps}
      />
    );
    expect(container.textContent ?? '').not.toContain('0.0');
    expect(
      screen.getByText('Be the first to work with this expert and share how it went.')
    ).toBeInTheDocument();
  });

  it('shows the aggregate in BOTH the hero and the reviews section when rated', () => {
    render(
      <ExpertProfileClient
        view={makeView({ ratingAverage: 4.8, ratingCount: 12 })}
        portraitUrl={null}
        isLoggedIn={false}
        projectTaxonomies={EMPTY_TAXONOMIES}
        {...bookingProps}
      />
    );
    // Hero stat: average + count, never one without the other.
    expect(screen.getByText('Rating')).toBeInTheDocument();
    expect(screen.getByText('(12)')).toBeInTheDocument();
    // ⚠ …AND THE HERO STAT HAS AN ACCESSIBLE NAME. Its visible "Rating" label sits in a
    // separate <p> with no programmatic tie to the number, so unaided it announced as
    // "4.8 (12) Rating" — no scale, and no noun on the denominator.
    expect(screen.getByText('Rated 4.8 out of 5 across 12 engagements')).toBeInTheDocument();
    // The section beneath agrees rather than contradicting it.
    expect(screen.getByText('from 12 engagements')).toBeInTheDocument();
    expect(screen.queryByText('Ratings come from completed work')).not.toBeInTheDocument();
  });

  it('shows "Rate on request" and the unavailable state when rate is null and not available', () => {
    render(
      <ExpertProfileClient
        view={makeSparseView()}
        portraitUrl={null}
        isLoggedIn={false}
        projectTaxonomies={EMPTY_TAXONOMIES}
        {...bookingProps}
      />
    );
    expect(screen.getByText('Rate on request')).toBeInTheDocument();
    // The hero pill reads the same as the booking card's availability copy.
    // Hero pill and booking card.
    expect(screen.getAllByText('Not taking on new work right now')).toHaveLength(2);
    expect(screen.queryByText('Currently unavailable')).not.toBeInTheDocument();
  });

  describe('paused expert (BAL-591)', () => {
    function renderPaused(extra: Partial<React.ComponentProps<typeof ExpertProfileClient>> = {}) {
      return render(
        <ExpertProfileClient
          view={makeView({ availableForWork: false })}
          portraitUrl={null}
          isLoggedIn
          projectTaxonomies={EMPTY_TAXONOMIES}
          {...bookingProps}
          {...extra}
        />
      );
    }

    it('replaces the Book CTA with the paused alternatives, the search link scoped to the top expertise', () => {
      renderPaused();
      expect(
        screen.queryByRole('button', { name: /book a consultation/i })
      ).not.toBeInTheDocument();
      const link = screen.getByRole('link', { name: /find a similar expert/i });
      const href = link.getAttribute('href') ?? '';
      expect(href.startsWith('/experts?')).toBe(true);
      const params = new URLSearchParams(href.split('?')[1]);
      expect(params.getAll('products')).toEqual(['s1']);
      expect(params.get('timeframe')).toBe('week');
      expect(params.get('sort')).toBe('soonest');
    });

    it('"Get matched for a project" opens the project panel and fires match_project', async () => {
      const user = userEvent.setup();
      renderPaused();
      await user.click(screen.getByRole('button', { name: /get matched for a project/i }));

      // Matched, not a quote from Anil: the panel opens under the generic heading.
      expect(
        (await screen.findAllByRole('heading', { name: /^start a project$/i })).length
      ).toBeGreaterThan(0);
      expect(
        screen.queryByRole('heading', { name: /request a quote from/i })
      ).not.toBeInTheDocument();
      expect(mockTrack).toHaveBeenCalledWith(EXPERT_PROFILE_EVENTS.PROFILE_CTA_CLICKED, {
        expert_id: 'expert-1',
        cta: 'match_project',
      });
      // The panel opened on Match: its autosaved draft carries that routing.
      await waitFor(() =>
        expect(globalThis.localStorage.getItem('balo:project-draft:expert-1')).toContain(
          '"routing":"match"'
        )
      );
    });

    it('"Get matched" opens the auth modal for a signed-out visitor', async () => {
      const user = userEvent.setup();
      renderPaused({ isLoggedIn: false, bookingContext: null });
      await user.click(screen.getByRole('button', { name: /get matched for a project/i }));
      expect(mockAuthModalOpen).toHaveBeenCalledTimes(1);
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });

    it('ignores the ?book=1 deep link: no booking wrapper opens', () => {
      renderPaused({ autoOpenBooking: true, autoOpenBookingSource: 'search' });
      expect(screen.queryByText('Book a consultation with Anil Pilania')).not.toBeInTheDocument();
    });

    it('keeps messaging live: the paused card opens the composer with the paused source', async () => {
      const user = userEvent.setup();
      renderPaused();
      await user.click(screen.getByRole('button', { name: /send anil a message/i }));
      expect(await screen.findByRole('heading', { name: 'Message Anil' })).toBeInTheDocument();
      expect(mockTrack).toHaveBeenCalledWith(CASE_MESSAGING_EVENTS.EXPERT_MESSAGE_COMPOSER_OPENED, {
        expert_id: 'expert-1',
        source: 'paused',
      });
    });
  });

  // Axe runs on the sparse variant: it renders nearly the entire presentational
  // tree (Hero, StickyNav, About, Expertise, QuickStarts, Reviews, BookingCard)
  // but omits WorkSection, whose `<h3>` directly under the hero `<h1>` trips a
  // pre-existing heading-order finding in the source (an h2 is skipped).
  it('has no accessibility violations', async () => {
    const { container } = render(
      <ExpertProfileClient
        view={makeSparseView()}
        portraitUrl={null}
        isLoggedIn={false}
        projectTaxonomies={EMPTY_TAXONOMIES}
        {...bookingProps}
      />
    );
    expect(await axe(container)).toHaveNoViolations();
  });
});

describe('ExpertProfileClient — CTA handlers', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('opens the message composer from "Send a message first" and tracks the click', async () => {
    const user = userEvent.setup();
    render(
      <ExpertProfileClient
        view={makeView()}
        portraitUrl={null}
        isLoggedIn
        projectTaxonomies={EMPTY_TAXONOMIES}
        {...bookingProps}
      />
    );

    await user.click(screen.getByRole('button', { name: /send a message first/i }));

    expect(mockTrack).toHaveBeenCalledWith(EXPERT_PROFILE_EVENTS.PROFILE_CTA_CLICKED, {
      expert_id: 'expert-1',
      cta: 'message',
    });
    expect(await screen.findByRole('heading', { name: 'Message Anil' })).toBeInTheDocument();
    expect(mockTrack).toHaveBeenCalledWith(CASE_MESSAGING_EVENTS.EXPERT_MESSAGE_COMPOSER_OPENED, {
      expert_id: 'expert-1',
      source: 'profile',
    });
    expect(mockToast).not.toHaveBeenCalled();
  });

  it('a not-bookable expert shows Message as the primary button, which opens the composer', async () => {
    const user = userEvent.setup();
    render(
      <ExpertProfileClient
        view={makeView({ bookable: false })}
        portraitUrl={null}
        isLoggedIn
        projectTaxonomies={EMPTY_TAXONOMIES}
        {...bookingProps}
      />
    );

    expect(screen.queryByRole('button', { name: /book a consultation/i })).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /^message anil$/i }));
    expect(await screen.findByRole('heading', { name: 'Message Anil' })).toBeInTheDocument();
  });

  it('a signed-out visitor sees the auth modal, then the composer once signed in', async () => {
    const user = userEvent.setup();
    const { rerender } = render(
      <ExpertProfileClient
        view={makeView()}
        portraitUrl={null}
        isLoggedIn={false}
        projectTaxonomies={EMPTY_TAXONOMIES}
        {...bookingProps}
        bookingContext={null}
      />
    );

    await user.click(screen.getByRole('button', { name: /send a message first/i }));
    expect(mockAuthModalOpen).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('heading', { name: 'Message Anil' })).not.toBeInTheDocument();

    rerender(
      <ExpertProfileClient
        view={makeView()}
        portraitUrl={null}
        isLoggedIn
        projectTaxonomies={EMPTY_TAXONOMIES}
        {...bookingProps}
      />
    );
    expect(await screen.findByRole('heading', { name: 'Message Anil' })).toBeInTheDocument();
  });

  it('a later Book intent overrides a Message intent armed while signed out', async () => {
    const user = userEvent.setup();
    const { rerender } = render(
      <ExpertProfileClient
        view={makeView()}
        portraitUrl={null}
        isLoggedIn={false}
        projectTaxonomies={EMPTY_TAXONOMIES}
        {...bookingProps}
        bookingContext={null}
      />
    );

    await user.click(screen.getByRole('button', { name: /send a message first/i }));
    await user.click(screen.getByRole('button', { name: /book a consultation/i }));

    rerender(
      <ExpertProfileClient
        view={makeView()}
        portraitUrl={null}
        isLoggedIn
        projectTaxonomies={EMPTY_TAXONOMIES}
        {...bookingProps}
      />
    );
    expect(await screen.findByText('Book a consultation with Anil Pilania')).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Message Anil' })).not.toBeInTheDocument();
  });

  it('?message=1 opens the composer once with the search source and strips the parameter', async () => {
    globalThis.history.replaceState(null, '', '/experts/anil?message=1&ref=x');
    render(
      <ExpertProfileClient
        view={makeView()}
        portraitUrl={null}
        isLoggedIn
        projectTaxonomies={EMPTY_TAXONOMIES}
        {...bookingProps}
        autoOpenMessage
      />
    );

    expect(await screen.findByRole('heading', { name: 'Message Anil' })).toBeInTheDocument();
    expect(mockTrack).toHaveBeenCalledWith(CASE_MESSAGING_EVENTS.EXPERT_MESSAGE_COMPOSER_OPENED, {
      expert_id: 'expert-1',
      source: 'search',
    });
    expect(globalThis.location.search).toBe('?ref=x');
    globalThis.history.replaceState(null, '', '/');
  });

  it('keeps ?message=1 while a signed-out visitor signs in, then drops it once the composer opens', async () => {
    globalThis.history.replaceState(null, '', '/experts/anil?message=1');
    const { rerender } = render(
      <ExpertProfileClient
        view={makeView()}
        portraitUrl={null}
        isLoggedIn={false}
        projectTaxonomies={EMPTY_TAXONOMIES}
        {...bookingProps}
        bookingContext={null}
        autoOpenMessage
      />
    );

    expect(mockAuthModalOpen).toHaveBeenCalledOnce();
    expect(globalThis.location.search).toBe('?message=1');

    rerender(
      <ExpertProfileClient
        view={makeView()}
        portraitUrl={null}
        isLoggedIn
        projectTaxonomies={EMPTY_TAXONOMIES}
        {...bookingProps}
        autoOpenMessage
      />
    );
    expect(await screen.findByRole('heading', { name: 'Message Anil' })).toBeInTheDocument();
    expect(globalThis.location.search).toBe('');
    globalThis.history.replaceState(null, '', '/');
  });

  // BAL-400 — "book" is no longer a stub: it opens the BookingFlowDialog directly for a
  // signed-in visitor (D4a entry point 1).
  it('opens the booking wrapper (not a toast) for a signed-in visitor', async () => {
    const user = userEvent.setup();
    render(
      <ExpertProfileClient
        view={makeView()}
        portraitUrl={null}
        isLoggedIn
        projectTaxonomies={EMPTY_TAXONOMIES}
        {...bookingProps}
      />
    );

    await user.click(screen.getByRole('button', { name: /book a consultation/i }));

    expect(mockTrack).toHaveBeenCalledWith(EXPERT_PROFILE_EVENTS.PROFILE_CTA_CLICKED, {
      expert_id: 'expert-1',
      cta: 'book',
    });
    // The wrapper's header renders the expert's name — the dialog is genuinely open.
    expect(await screen.findByText('Book a consultation with Anil Pilania')).toBeInTheDocument();
    expect(mockToast).not.toHaveBeenCalledWith('Coming soon', expect.anything());
    expect(mockAuthModalOpen).not.toHaveBeenCalled();
  });

  // Edge Case (design spec): signed-out visitor clicking "Book" sees the auth modal first,
  // never the wrapper directly.
  it('opens the auth modal instead of the wrapper for a signed-out visitor', async () => {
    const user = userEvent.setup();
    render(
      <ExpertProfileClient
        view={makeView()}
        portraitUrl={null}
        isLoggedIn={false}
        projectTaxonomies={EMPTY_TAXONOMIES}
        {...bookingProps}
        bookingContext={null}
      />
    );

    await user.click(screen.getByRole('button', { name: /book a consultation/i }));

    expect(mockAuthModalOpen).toHaveBeenCalledWith(
      expect.objectContaining({ onSuccess: expect.any(Function) })
    );
    expect(screen.queryByText(/book a consultation with anil pilania/i)).not.toBeInTheDocument();
  });

  // `?book=1` deep link (entry points 2/4, D4a) — auto-opens once mounted.
  it('auto-opens the booking wrapper when autoOpenBooking is true', async () => {
    render(
      <ExpertProfileClient
        view={makeView()}
        portraitUrl={null}
        isLoggedIn
        projectTaxonomies={EMPTY_TAXONOMIES}
        {...bookingProps}
        autoOpenBooking
        autoOpenBookingSource="search"
      />
    );

    expect(await screen.findByText('Book a consultation with Anil Pilania')).toBeInTheDocument();
  });

  it('opens the ProjectRequestPanel (not a toast) and still fires cta_clicked {cta:project}', async () => {
    const user = userEvent.setup();
    render(
      <ExpertProfileClient
        view={makeView()}
        portraitUrl={null}
        isLoggedIn
        projectTaxonomies={EMPTY_TAXONOMIES}
        {...bookingProps}
      />
    );

    // The drawer is closed initially — its start-step heading is absent.
    expect(
      screen.queryByRole('heading', { name: /request a quote from anil pilania/i })
    ).not.toBeInTheDocument();

    // "Request a quote" appears in both the BookingCard and the QuickStarts
    // empty-state — both route through the same `project` handler.
    const [startProject] = screen.getAllByRole('button', { name: /request a quote/i });
    if (startProject) await user.click(startProject);

    // Drawer opened — start-step heading visible.
    expect(
      await screen.findByRole('heading', { name: /request a quote from anil pilania/i })
    ).toBeInTheDocument();

    // Profile-level CTA event still fired with cta:'project'.
    expect(mockTrack).toHaveBeenCalledWith(EXPERT_PROFILE_EVENTS.PROFILE_CTA_CLICKED, {
      expert_id: 'expert-1',
      cta: 'project',
    });
    // No "Coming soon" toast for the project CTA.
    expect(mockToast).not.toHaveBeenCalled();
  });

  it('passes the expert headline into the panel — the pinned recipient card shows it', async () => {
    const user = userEvent.setup();
    render(
      <ExpertProfileClient
        view={makeView()}
        portraitUrl={null}
        isLoggedIn
        projectTaxonomies={EMPTY_TAXONOMIES}
        {...bookingProps}
      />
    );
    const [startProject] = screen.getAllByRole('button', { name: /request a quote/i });
    if (startProject) await user.click(startProject);
    await user.click(await screen.findByRole('button', { name: /describe it yourself/i }));

    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText('Salesforce Solution Architect')).toBeInTheDocument();
  });

  it('passes availableForWork into the panel — an unavailable expert shows the notice', async () => {
    const user = userEvent.setup();
    render(
      <ExpertProfileClient
        view={makeView({ availableForWork: false })}
        portraitUrl={null}
        isLoggedIn
        projectTaxonomies={EMPTY_TAXONOMIES}
        {...bookingProps}
      />
    );
    const [startProject] = screen.getAllByRole('button', { name: /request a quote/i });
    if (startProject) await user.click(startProject);
    await user.click(await screen.findByRole('button', { name: /describe it yourself/i }));

    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText(/isn't taking on new work right now/i)).toBeInTheDocument();
  });

  /**
   * ⚠⚠ Sentry BALO-WEB-19 — this page is PUBLIC and every action behind the panel is
   * `withAuth`. Before the gate, a signed-out visitor reached the panel and the presign threw
   * `Error: Unauthorized` the moment they attached a file. Same rule as Book.
   *
   * ⚠ The render + click is a helper, not a copy in each test. Written out twice it was a
   * 15-line clone between these two cases and a 12-line clone against the Book equivalent
   * above — enough new duplicated lines on its own to fail SonarCloud's 3% new-code gate.
   */
  const PANEL_HEADING = /request a quote from anil pilania/i;

  function renderProfile(isLoggedIn: boolean) {
    return render(
      <ExpertProfileClient
        view={makeView()}
        portraitUrl={null}
        isLoggedIn={isLoggedIn}
        projectTaxonomies={EMPTY_TAXONOMIES}
        {...bookingProps}
        {...(isLoggedIn ? {} : { bookingContext: null })}
      />
    );
  }

  async function clickStartProject(user: ReturnType<typeof userEvent.setup>): Promise<void> {
    const [startProject] = screen.getAllByRole('button', { name: /request a quote/i });
    if (startProject) await user.click(startProject);
  }

  /** What `router.refresh()` produces: the same tree re-rendered with a signed-in viewer. */
  function rerenderSignedIn(rerender: (ui: React.ReactElement) => void): void {
    rerender(
      <ExpertProfileClient
        view={makeView()}
        portraitUrl={null}
        isLoggedIn
        projectTaxonomies={EMPTY_TAXONOMIES}
        {...bookingProps}
      />
    );
  }

  it('opens the auth modal instead of the ProjectRequestPanel for a signed-out visitor', async () => {
    const user = userEvent.setup();
    renderProfile(false);

    await clickStartProject(user);

    expect(mockAuthModalOpen).toHaveBeenCalledWith(
      expect.objectContaining({ onSuccess: expect.any(Function) })
    );
    // The panel stayed shut — no action behind it can fire.
    expect(screen.queryByRole('heading', { name: PANEL_HEADING })).not.toBeInTheDocument();
    // The click itself is still measured.
    expect(mockTrack).toHaveBeenCalledWith(EXPERT_PROFILE_EVENTS.PROFILE_CTA_CLICKED, {
      expert_id: 'expert-1',
      cta: 'project',
    });
  });

  // The gate defers the panel, it does not discard the intent: `router.refresh()` re-resolves
  // `isLoggedIn` server-side, and the panel then opens without a second click.
  // `?project=1&src=search` — a search card's Request a quote lands here with the panel opening.
  it('auto-opens the project panel on a ?project=1 arrival, counted as a search entry and not as a profile click', async () => {
    render(
      <ExpertProfileClient
        view={makeView()}
        portraitUrl={null}
        isLoggedIn
        projectTaxonomies={EMPTY_TAXONOMIES}
        {...bookingProps}
        autoOpenProject
        autoOpenProjectEntryPoint="search"
      />
    );

    expect(await screen.findByRole('heading', { name: PANEL_HEADING })).toBeInTheDocument();
    // The card click was counted on search; the arrival is not a second, profile-level click.
    expect(mockTrack).not.toHaveBeenCalledWith(
      EXPERT_PROFILE_EVENTS.PROFILE_CTA_CLICKED,
      expect.anything()
    );
    expect(mockTrack).toHaveBeenCalledWith(
      PROJECT_EVENTS.PROJECT_DRAWER_OPENED,
      expect.objectContaining({ expert_id: 'expert-1', entry_point: 'search' })
    );
  });

  it("counts the profile's own Request a quote as a profile entry", async () => {
    const user = userEvent.setup();
    renderProfile(true);

    await clickStartProject(user);

    expect(await screen.findByRole('heading', { name: PANEL_HEADING })).toBeInTheDocument();
    expect(mockTrack).toHaveBeenCalledWith(
      PROJECT_EVENTS.PROJECT_DRAWER_OPENED,
      expect.objectContaining({ expert_id: 'expert-1', entry_point: 'profile' })
    );
  });

  it('opens Request a quote on Direct even when the saved draft was switched to Match, keeping the brief', async () => {
    globalThis.localStorage.setItem(
      'balo:project-draft:expert-1',
      JSON.stringify({ routing: 'match', title: 'Migrate our CPQ' })
    );
    const user = userEvent.setup();
    renderProfile(true);

    await clickStartProject(user);

    expect(await screen.findByRole('heading', { name: PANEL_HEADING })).toBeInTheDocument();
    await waitFor(() => {
      const saved = globalThis.localStorage.getItem('balo:project-draft:expert-1') ?? '';
      expect(saved).toContain('"routing":"direct"');
      expect(saved).toContain('"title":"Migrate our CPQ"');
    });
  });

  it('drops the deep-link parameters from the address bar once the panel opens', async () => {
    globalThis.history.replaceState(null, '', '/experts/anil?project=1&src=search&ref=x');
    render(
      <ExpertProfileClient
        view={makeView()}
        portraitUrl={null}
        isLoggedIn
        projectTaxonomies={EMPTY_TAXONOMIES}
        {...bookingProps}
        autoOpenProject
        autoOpenProjectEntryPoint="search"
      />
    );

    expect(await screen.findByRole('heading', { name: PANEL_HEADING })).toBeInTheDocument();
    // A reload, or Back to this page, does not reopen the panel; unrelated parameters stay.
    expect(globalThis.location.pathname).toBe('/experts/anil');
    expect(globalThis.location.search).toBe('?ref=x');
    globalThis.history.replaceState(null, '', '/');
  });

  // Google / Microsoft sign-in leaves the page and returns to `pathname + search` as it stood at
  // the click: the parameters must survive until the panel actually opens.
  it('keeps ?project=1 in the address bar while a signed-out visitor signs in, then drops it once the panel opens', async () => {
    globalThis.history.replaceState(null, '', '/experts/anil?project=1&src=search');
    const { rerender } = render(
      <ExpertProfileClient
        view={makeView()}
        portraitUrl={null}
        isLoggedIn={false}
        projectTaxonomies={EMPTY_TAXONOMIES}
        {...bookingProps}
        bookingContext={null}
        autoOpenProject
        autoOpenProjectEntryPoint="search"
      />
    );

    expect(mockAuthModalOpen).toHaveBeenCalledOnce();
    expect(globalThis.location.search).toBe('?project=1&src=search');

    rerender(
      <ExpertProfileClient
        view={makeView()}
        portraitUrl={null}
        isLoggedIn
        projectTaxonomies={EMPTY_TAXONOMIES}
        {...bookingProps}
        autoOpenProject
        autoOpenProjectEntryPoint="search"
      />
    );

    expect(await screen.findByRole('heading', { name: PANEL_HEADING })).toBeInTheDocument();
    expect(globalThis.location.search).toBe('');
    globalThis.history.replaceState(null, '', '/');
  });

  it('keeps ?book=1 in the address bar while a signed-out visitor signs in, then drops it once booking opens', async () => {
    globalThis.history.replaceState(null, '', '/experts/anil?book=1&src=book_again');
    const { rerender } = render(
      <ExpertProfileClient
        view={makeView()}
        portraitUrl={null}
        isLoggedIn={false}
        projectTaxonomies={EMPTY_TAXONOMIES}
        {...bookingProps}
        bookingContext={null}
        autoOpenBooking
        autoOpenBookingSource="book_again"
      />
    );

    expect(mockAuthModalOpen).toHaveBeenCalledOnce();
    expect(globalThis.location.search).toBe('?book=1&src=book_again');

    rerender(
      <ExpertProfileClient
        view={makeView()}
        portraitUrl={null}
        isLoggedIn
        projectTaxonomies={EMPTY_TAXONOMIES}
        {...bookingProps}
        autoOpenBooking
        autoOpenBookingSource="book_again"
      />
    );

    expect(await screen.findByText('Book a consultation with Anil Pilania')).toBeInTheDocument();
    expect(globalThis.location.search).toBe('');
    globalThis.history.replaceState(null, '', '/');
  });

  it('drops the ?book=1 parameters once the booking flow opens, without a profile click event', async () => {
    globalThis.history.replaceState(null, '', '/experts/anil?book=1&src=search');
    render(
      <ExpertProfileClient
        view={makeView()}
        portraitUrl={null}
        isLoggedIn
        projectTaxonomies={EMPTY_TAXONOMIES}
        {...bookingProps}
        autoOpenBooking
        autoOpenBookingSource="search"
      />
    );

    expect(await screen.findByText('Book a consultation with Anil Pilania')).toBeInTheDocument();
    expect(globalThis.location.search).toBe('');
    expect(mockTrack).not.toHaveBeenCalledWith(
      EXPERT_PROFILE_EVENTS.PROFILE_CTA_CLICKED,
      expect.anything()
    );
    globalThis.history.replaceState(null, '', '/');
  });

  it('routes the ?project=1 deep link through the auth gate for a signed-out visitor', async () => {
    const { rerender } = render(
      <ExpertProfileClient
        view={makeView()}
        portraitUrl={null}
        isLoggedIn={false}
        projectTaxonomies={EMPTY_TAXONOMIES}
        {...bookingProps}
        bookingContext={null}
        autoOpenProject
      />
    );

    expect(mockAuthModalOpen).toHaveBeenCalledOnce();
    expect(screen.queryByRole('heading', { name: PANEL_HEADING })).not.toBeInTheDocument();

    rerender(
      <ExpertProfileClient
        view={makeView()}
        portraitUrl={null}
        isLoggedIn
        projectTaxonomies={EMPTY_TAXONOMIES}
        {...bookingProps}
        autoOpenProject
      />
    );

    expect(await screen.findByRole('heading', { name: PANEL_HEADING })).toBeInTheDocument();
    // One open, not one per render: the refresh after auth does not fire the deep link again.
    expect(mockAuthModalOpen).toHaveBeenCalledOnce();
  });

  it('opens the ProjectRequestPanel once auth resolves after a signed-out click', async () => {
    const user = userEvent.setup();
    const { rerender } = renderProfile(false);

    await clickStartProject(user);
    expect(screen.queryByRole('heading', { name: PANEL_HEADING })).not.toBeInTheDocument();

    rerenderSignedIn(rerender);

    expect(await screen.findByRole('heading', { name: PANEL_HEADING })).toBeInTheDocument();
  });

  /**
   * ⚠⚠ TWO ARMED INTENTS, ONE AUTH FLIP. A signed-out visitor can click Book, dismiss the auth
   * modal, then click Request a quote before signing in. Nothing clears a pending ref on
   * dismiss, so with one boolean per surface BOTH were still set when `router.refresh()`
   * flipped `isLoggedIn`, and the booking dialog and the request panel opened on top of each
   * other. One `pendingOpenRef` slot makes the LAST intent win.
   */
  it('⚠ Book then Start-a-project while signed out opens ONLY the panel after auth', async () => {
    const user = userEvent.setup();
    const { rerender } = renderProfile(false);

    // Intent 1: Book. The modal opens; dismissing it clears nothing.
    await user.click(screen.getByRole('button', { name: /book a consultation/i }));
    // Intent 2: Request a quote, which supersedes it.
    await clickStartProject(user);

    // Auth lands.
    rerenderSignedIn(rerender);

    // The panel opened...
    expect(await screen.findByRole('heading', { name: PANEL_HEADING })).toBeInTheDocument();
    // ...and the booking wrapper did NOT open underneath it.
    expect(screen.queryByText('Book a consultation with Anil Pilania')).not.toBeInTheDocument();
  });

  it('jumps to a section (and stays green despite scrollIntoView) when a nav tab is clicked', async () => {
    const user = userEvent.setup();
    render(
      <ExpertProfileClient
        view={makeView()}
        portraitUrl={null}
        isLoggedIn
        projectTaxonomies={EMPTY_TAXONOMIES}
        {...bookingProps}
      />
    );
    // handleJump sets active + smooth-scrolls; scrollIntoView is stubbed in setup.
    await user.click(screen.getByRole('button', { name: 'Reviews' }));
    expect(screen.getByRole('button', { name: 'Reviews' })).toHaveAttribute('aria-current', 'true');
  });
});

describe('ExpertProfileClient — #section-* deep link', () => {
  const scrollSpy = vi.spyOn(Element.prototype, 'scrollIntoView');

  beforeEach(() => {
    vi.clearAllMocks();
    scrollSpy.mockClear();
  });

  afterEach(() => {
    globalThis.history.replaceState(null, '', '/');
  });

  function renderProfile(): void {
    render(
      <ExpertProfileClient
        view={makeView()}
        portraitUrl={null}
        isLoggedIn
        projectTaxonomies={EMPTY_TAXONOMIES}
        {...bookingProps}
      />
    );
  }

  it('scrolls to the hashed section on mount and marks its nav tab active', () => {
    globalThis.history.replaceState(null, '', '/#section-expertise');
    renderProfile();

    expect(scrollSpy).toHaveBeenCalledTimes(1);
    expect(scrollSpy.mock.contexts[0]).toHaveProperty('id', 'section-expertise');
    expect(screen.getByRole('button', { name: 'Expertise' })).toHaveAttribute(
      'aria-current',
      'true'
    );
  });

  it.each(['', '#unknown', '#section-nonsense'])('does not scroll for hash "%s"', (hash) => {
    globalThis.history.replaceState(null, '', `/${hash}`);
    renderProfile();

    expect(scrollSpy).not.toHaveBeenCalled();
  });
});

describe('ExpertProfileClient — IntersectionObserver effects', () => {
  type Cb = (entries: ReadonlyArray<Partial<IntersectionObserverEntry>>) => void;
  const callbacks: Cb[] = [];
  const observerInits: IntersectionObserverInit[] = [];
  const original = globalThis.IntersectionObserver;

  beforeEach(() => {
    vi.clearAllMocks();
    callbacks.length = 0;
    observerInits.length = 0;
    // Capture each observer's callback so the test can feed it entries, exercising
    // the scroll-spy (client) and section-viewed (analytics) callback bodies.
    class CapturingObserver {
      constructor(cb: IntersectionObserverCallback, init?: IntersectionObserverInit) {
        callbacks.push(cb as unknown as Cb);
        if (init) observerInits.push(init);
      }
      observe(): void {}
      unobserve(): void {}
      disconnect(): void {}
      takeRecords(): IntersectionObserverEntry[] {
        return [];
      }
    }
    globalThis.IntersectionObserver = CapturingObserver as unknown as typeof IntersectionObserver;
  });

  afterEach(() => {
    globalThis.IntersectionObserver = original;
  });

  function entry(section: string, isIntersecting: boolean): Partial<IntersectionObserverEntry> {
    const target = document.createElement('section');
    target.setAttribute('data-section', section);
    return {
      isIntersecting,
      target,
      boundingClientRect: { top: 0 } as DOMRectReadOnly,
    };
  }

  it('updates the active nav from the scroll-spy and fires section-viewed analytics', () => {
    render(
      <ExpertProfileClient
        view={makeView()}
        portraitUrl={null}
        isLoggedIn
        projectTaxonomies={EMPTY_TAXONOMIES}
        {...bookingProps}
      />
    );

    // Two observers are registered: scroll-spy (client) + section-viewed (analytics).
    expect(callbacks.length).toBeGreaterThanOrEqual(2);
    // Feed an intersecting "expertise" entry to every observer. Wrap in act so
    // the scroll-spy's setActiveNav state update flushes before asserting.
    const entries = [entry('expertise', true), entry('about', false)];
    act(() => {
      for (const cb of callbacks) cb(entries);
    });

    // Scroll-spy marks expertise active.
    expect(screen.getByRole('button', { name: 'Expertise' })).toHaveAttribute(
      'aria-current',
      'true'
    );
    // Analytics fires the section-viewed event for the intersecting section.
    expect(mockTrack).toHaveBeenCalledWith(EXPERT_PROFILE_EVENTS.PROFILE_SECTION_VIEWED, {
      expert_id: 'expert-1',
      section: 'expertise',
    });
  });

  // ⚠ BAL-502 FIX round — the scroll-spy's rootMargin top offset must match the sections'
  // `scroll-mt-[128px]`. A regression here (e.g. reverting to the stale `-72px`) means the
  // active-nav pill highlights a section still hidden behind the sticky header + StickyNav.
  it('scroll-spy rootMargin top offset matches the sections scroll-mt (128px)', () => {
    render(
      <ExpertProfileClient
        view={makeView()}
        portraitUrl={null}
        isLoggedIn
        projectTaxonomies={EMPTY_TAXONOMIES}
        {...bookingProps}
      />
    );

    // Isolate the scroll-spy's own observer: the analytics observer in
    // `ExpertProfileAnalytics` sets no `rootMargin` at all, and the mounted
    // `ProjectRequestPanel` registers its own (a positive `200px` lookahead) — neither
    // matches the scroll-spy's negative top-offset shape.
    const scrollSpyInits = observerInits.filter(
      (init) => typeof init.rootMargin === 'string' && init.rootMargin.startsWith('-')
    );
    expect(scrollSpyInits.length).toBeGreaterThanOrEqual(1);
    for (const init of scrollSpyInits) {
      expect(init.rootMargin).toBe('-128px 0px -55% 0px');
    }
  });
});
