import { describe, expect, it, vi, beforeEach } from 'vitest';
import { render, screen } from '@/test/utils';
import userEvent from '@testing-library/user-event';
import { track, MARKETING_HOME_EVENTS } from '@/lib/analytics';
import type { ExpertCardData } from '@/components/expert/expert-card.types';
import { SpotlightGrid } from './spotlight-grid';

const mockTrack = vi.mocked(track);
const { mockPush } = vi.hoisted(() => ({ mockPush: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: mockPush }) }));

/**
 * BAL-493 fix round 2 (review MAJOR 6) — `spotlight-grid.tsx` had no emitter test at all
 * (53.84% line coverage). `ExpertCard` is stubbed here (same pattern as `experts-section.test.tsx`
 * and `search-result-card.test.tsx`) so this file tests `SpotlightGrid`'s OWN wiring — which CTA
 * maps to which `MarketingHomeSpotlightAction`, which `position` is passed, and the null-username
 * guard — rather than `ExpertCard`'s internals, which has its own dedicated test file.
 */
vi.mock('@/components/expert', () => ({
  ExpertCard: ({
    expert,
    onViewProfile,
    onBook,
    messageHref,
    onMessageClick,
  }: {
    expert: { id: string; name: string; username: string | null };
    onViewProfile?: () => void;
    onBook?: () => void;
    messageHref?: string;
    onMessageClick?: () => void;
  }) => (
    <div data-testid={`expert-card-${expert.id}`}>
      <span>{expert.name}</span>
      {onViewProfile ? (
        <button type="button" onClick={onViewProfile}>
          View profile
        </button>
      ) : (
        <span>View profile</span>
      )}
      {onBook ? (
        <button type="button" onClick={onBook}>
          Book a call
        </button>
      ) : (
        <span>Book a call</span>
      )}
      {messageHref ? (
        <a href={messageHref} onClick={onMessageClick}>
          Message
        </a>
      ) : null}
    </div>
  ),
}));

function makeExpert(overrides: Partial<ExpertCardData> = {}): ExpertCardData {
  return {
    id: 'e1',
    username: 'anil',
    name: 'Anil Pilania',
    initials: 'AP',
    avatarUrl: null,
    headline: null,
    bio: null,
    countryCode: null,
    rate: null,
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
    ...overrides,
  };
}

beforeEach(() => {
  mockTrack.mockClear();
  mockPush.mockClear();
});

describe('SpotlightGrid — spotlight_expert_clicked (AC-6)', () => {
  it('"View profile" fires action:"profile" with the expert id and 0-based position, and navigates', async () => {
    const user = userEvent.setup();
    render(
      <SpotlightGrid
        experts={[makeExpert({ id: 'e1', username: 'anil' })]}
        className="mk-experts"
      />
    );

    await user.click(screen.getByRole('button', { name: 'View profile' }));

    expect(mockTrack).toHaveBeenCalledTimes(1);
    expect(mockTrack).toHaveBeenCalledWith(MARKETING_HOME_EVENTS.SPOTLIGHT_EXPERT_CLICKED, {
      expert_id: 'e1',
      action: 'profile',
      position: 0,
      home_version: 'v3',
    });
    expect(mockPush).toHaveBeenCalledWith('/experts/anil');
  });

  it('"Book a call" fires action:"book" and deep-links with book=1&src=home_spotlight', async () => {
    const user = userEvent.setup();
    render(
      <SpotlightGrid
        experts={[makeExpert({ id: 'e1', username: 'anil' })]}
        className="mk-experts"
      />
    );

    await user.click(screen.getByRole('button', { name: 'Book a call' }));

    expect(mockTrack).toHaveBeenCalledTimes(1);
    expect(mockTrack).toHaveBeenCalledWith(MARKETING_HOME_EVENTS.SPOTLIGHT_EXPERT_CLICKED, {
      expert_id: 'e1',
      action: 'book',
      position: 0,
      home_version: 'v3',
    });
    expect(mockPush).toHaveBeenCalledWith('/experts/anil?book=1&src=home_spotlight');
  });

  it('a not-bookable expert gets a Message link to the profile composer that fires action:"message"', async () => {
    const user = userEvent.setup();
    render(
      <SpotlightGrid
        experts={[makeExpert({ id: 'e1', username: 'anil', bookable: false })]}
        className="mk-experts"
      />
    );

    const link = screen.getByRole('link', { name: 'Message' });
    expect(link).toHaveAttribute('href', '/experts/anil?message=1');
    link.addEventListener('click', (event) => event.preventDefault());
    await user.click(link);

    expect(mockTrack).toHaveBeenCalledTimes(1);
    expect(mockTrack).toHaveBeenCalledWith(MARKETING_HOME_EVENTS.SPOTLIGHT_EXPERT_CLICKED, {
      expert_id: 'e1',
      action: 'message',
      position: 0,
      home_version: 'v3',
    });
  });

  it('a bookable expert gets no Message link', () => {
    render(
      <SpotlightGrid
        experts={[makeExpert({ id: 'e1', username: 'anil', bookable: true })]}
        className="mk-experts"
      />
    );
    expect(screen.queryByRole('link', { name: 'Message' })).toBeNull();
  });

  it('a not-bookable expert with no username gets no Message link', () => {
    render(
      <SpotlightGrid
        experts={[makeExpert({ id: 'e1', username: null, bookable: false })]}
        className="mk-experts mk-experts--1"
      />
    );
    expect(screen.queryByRole('link', { name: 'Message' })).toBeNull();
  });

  it('the second card in the grid reports position 1, not 0', async () => {
    const user = userEvent.setup();
    render(
      <SpotlightGrid
        experts={[
          makeExpert({ id: 'e1', username: 'anil' }),
          makeExpert({ id: 'e2', username: 'dana', name: 'Dana Okafor' }),
        ]}
        className="mk-experts mk-experts--2"
      />
    );

    const secondCardButtons = screen.getAllByRole('button', { name: 'View profile' });
    const [, second] = secondCardButtons;
    if (!second) throw new Error('expected two "View profile" buttons');
    await user.click(second);

    expect(mockTrack).toHaveBeenCalledWith(MARKETING_HOME_EVENTS.SPOTLIGHT_EXPERT_CLICKED, {
      expert_id: 'e2',
      action: 'profile',
      position: 1,
      home_version: 'v3',
    });
  });

  it('a null-username expert gets no click handlers at all — no navigation, no track', async () => {
    render(
      <SpotlightGrid
        experts={[makeExpert({ id: 'e1', username: null })]}
        className="mk-experts mk-experts--1"
      />
    );

    expect(screen.queryByRole('button', { name: 'View profile' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Book a call' })).toBeNull();
    expect(screen.getByText('View profile')).toBeInTheDocument();
    expect(screen.getByText('Book a call')).toBeInTheDocument();
    expect(mockTrack).not.toHaveBeenCalled();
    expect(mockPush).not.toHaveBeenCalled();
  });
});

describe('SpotlightGrid — v4 mount', () => {
  it('stamps home_version "v4" on the click and renders the flat v4 frame', async () => {
    const user = userEvent.setup();
    const { container } = render(
      <SpotlightGrid
        experts={[makeExpert({ id: 'e1', username: 'anil' })]}
        className="mk4-expert-grid"
        homeVersion="v4"
      />
    );

    await user.click(screen.getByRole('button', { name: 'View profile' }));

    expect(mockTrack).toHaveBeenCalledWith(MARKETING_HOME_EVENTS.SPOTLIGHT_EXPERT_CLICKED, {
      expert_id: 'e1',
      action: 'profile',
      position: 0,
      home_version: 'v4',
    });
    expect(container.querySelector('.mk4-expert-frame')).not.toBeNull();
    expect(container.querySelector('.mk-xc-frame, .mk-reveal')).toBeNull();
  });
});
