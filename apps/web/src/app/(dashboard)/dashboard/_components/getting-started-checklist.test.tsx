import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@/test/utils';
import userEvent from '@testing-library/user-event';
import { expertSettingsHrefFor } from '@/lib/constants/expert-checklist';
import type { ChecklistStatus } from '@/lib/actions/expert-checklist';

vi.mock('motion/react', async () => {
  const { createMotionStub } = await import('@/test/motion-stub');
  return createMotionStub();
});

const mockPush = vi.fn();
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: mockPush }),
}));

const mockUseBookableSteps = vi.fn();
vi.mock('@/components/balo/bookable-steps/use-bookable-steps', () => ({
  useBookableSteps: (...a: unknown[]) => mockUseBookableSteps(...a),
}));
const mockBookableSteps = vi.fn();
vi.mock('@/components/balo/bookable-steps/bookable-steps', () => ({
  BookableSteps: (props: unknown) => {
    mockBookableSteps(props);
    return <div data-testid="bookable-steps" />;
  },
}));

import { GettingStartedChecklist } from './getting-started-checklist';
import type { BookableStepsView } from '@/lib/expert/bookable-steps';

function status(overrides: Partial<ChecklistStatus> = {}): ChecklistStatus {
  return {
    items: {
      profile: true,
      phone: true,
      rate: true,
      calendar: true,
      availability: true,
      payouts: false,
    },
    completedCount: 4,
    allComplete: false,
    rateCents: 313,
    calendarNeedsReconnect: false,
    calendarState: 'not_connected',
    availableForWork: true,
    searchable: true,
    bookable: true,
    username: 'dana',
    liveCelebrationSeen: false,
    liveStatus: null,
    payoutsWaitingOn: null,
    ...overrides,
  };
}

describe('GettingStartedChecklist', () => {
  it('describes the three stages in the subtitle and gives rows a visible focus ring', () => {
    render(<GettingStartedChecklist status={status()} />);

    expect(screen.getByText('Appear in search, take bookings, then get paid.')).toBeInTheDocument();
    expect(screen.queryByText('Complete these steps to go live')).not.toBeInTheDocument();
    const row = screen.getByRole('button', { name: /Set up payouts/ });
    expect(row).toHaveClass('focus-visible:ring-2', 'focus-visible:ring-offset-2');
  });

  it('shows the availability row as normal while available', () => {
    render(<GettingStartedChecklist status={status()} />);

    expect(screen.getByText('Set your weekly availability')).toBeInTheDocument();
    expect(screen.getByText("Tell clients when you're free")).toBeInTheDocument();
    expect(screen.queryByText('Paused for new work')).not.toBeInTheDocument();
  });

  it('reads the availability row as paused, pointing at Schedule, when paused', async () => {
    const user = userEvent.setup();
    render(<GettingStartedChecklist status={status({ availableForWork: false })} />);

    expect(screen.getByText('Paused for new work')).toBeInTheDocument();
    expect(screen.getByText('Turn availability back on in Schedule')).toBeInTheDocument();
    expect(screen.queryByText('Set your weekly availability')).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /Paused for new work/ }));
    expect(mockPush).toHaveBeenCalledWith(expertSettingsHrefFor('availability'));
  });

  it('leaves the other rows and the completion count untouched while paused', () => {
    render(<GettingStartedChecklist status={status({ availableForWork: false })} />);

    expect(screen.getByText('4/6')).toBeInTheDocument();
    expect(screen.getByText('Complete your profile')).toBeInTheDocument();
    expect(screen.getByText('Set up payouts')).toBeInTheDocument();
    expect(screen.getByText('Add your payout details to get paid')).toBeInTheDocument();
    expect(screen.queryByText(/Stripe/)).toBeNull();
  });

  it('renders the paused row as its own state: no strike-through, no Done, a Paused badge', () => {
    render(<GettingStartedChecklist status={status({ availableForWork: false })} />);

    const row = screen.getByRole('button', { name: /Paused for new work/ });
    expect(row).toHaveTextContent('Paused');
    expect(row).not.toHaveTextContent('Done');
    expect(screen.getByText('Paused for new work')).not.toHaveClass('line-through');
  });

  it('does not number the paused row and numbers the remaining to-do rows without a gap', () => {
    render(
      <GettingStartedChecklist
        status={status({
          availableForWork: false,
          items: {
            profile: false,
            phone: true,
            rate: true,
            calendar: true,
            availability: false,
            payouts: false,
          },
          completedCount: 2,
        })}
      />
    );

    const pausedRow = screen.getByRole('button', { name: /Paused for new work/ });
    expect(pausedRow).not.toHaveTextContent(/^\d/);
    expect(screen.getByRole('button', { name: /Complete your profile/ })).toHaveTextContent('1');
    expect(screen.getByRole('button', { name: /Set up payouts/ })).toHaveTextContent('2');
  });

  describe('setup stages', () => {
    it('groups the rows under three headings in order, with the payout note', () => {
      render(<GettingStartedChecklist status={status()} />);

      const headings = screen.getAllByRole('heading', { level: 4 });
      expect(headings.map((heading) => heading.textContent)).toEqual([
        'Appear in search',
        'Take bookings',
        'Get paid',
      ]);
      expect(screen.getByText('Needed before your first payout')).toBeInTheDocument();
    });

    it('places each row under its own stage', () => {
      render(<GettingStartedChecklist status={status()} />);

      const search = screen.getByRole('region', { name: 'Appear in search' });
      const bookings = screen.getByRole('region', { name: 'Take bookings' });
      const paid = screen.getByRole('region', { name: 'Get paid' });
      expect(search).toHaveTextContent('Complete your profile');
      expect(search).toHaveTextContent('Set your rate');
      expect(search).not.toHaveTextContent('Connect calendar');
      expect(bookings).toHaveTextContent('Connect calendar');
      expect(bookings).toHaveTextContent('Set your weekly availability');
      expect(bookings).toHaveTextContent('Verify your mobile');
      expect(paid).toHaveTextContent('Set up payouts');
    });

    it('shows the mobile row with its description and deep-links to the profile tab', async () => {
      const user = userEvent.setup();
      mockPush.mockClear();
      render(
        <GettingStartedChecklist
          status={status({
            items: {
              profile: true,
              phone: false,
              rate: true,
              calendar: true,
              availability: true,
              payouts: true,
            },
            completedCount: 5,
          })}
        />
      );

      expect(screen.getByText('So clients can reach you when a call starts')).toBeInTheDocument();
      await user.click(screen.getByRole('button', { name: /Verify your mobile/ }));
      expect(mockPush).toHaveBeenCalledWith('/expert/settings?tab=profile&setup=phone');
    });

    it('numbers the to-do rows across stages in display order', () => {
      render(
        <GettingStartedChecklist
          status={status({
            items: {
              profile: true,
              phone: false,
              rate: true,
              calendar: false,
              availability: true,
              payouts: false,
            },
            completedCount: 3,
          })}
        />
      );

      expect(screen.getByRole('button', { name: /Connect calendar/ })).toHaveTextContent('1');
      expect(screen.getByRole('button', { name: /Verify your mobile/ })).toHaveTextContent('2');
      expect(screen.getByRole('button', { name: /Set up payouts/ })).toHaveTextContent('3');
    });

    it('counts the completed steps out of six and sizes the progress bar to match', () => {
      const { container } = render(<GettingStartedChecklist status={status()} />);

      expect(screen.getByText('4/6')).toBeInTheDocument();
      const fill = container.querySelector<HTMLElement>('[style*="progressFill"]');
      expect(fill?.style.width).toBe(`${(4 / 6) * 100}%`);
    });
  });

  describe('payouts waiting on the agency', () => {
    const waiting = (overrides: Partial<ChecklistStatus> = {}): ChecklistStatus =>
      status({ payoutsWaitingOn: 'Lattice', ...overrides });

    it('relabels the payouts row and names who adds the details', () => {
      render(<GettingStartedChecklist status={waiting()} />);

      expect(screen.getByText('Payouts: waiting on Lattice')).toBeInTheDocument();
      expect(screen.getByText("Lattice's owner or an admin adds these")).toBeInTheDocument();
      expect(screen.queryByText('Set up payouts')).not.toBeInTheDocument();
    });

    it('uses the bare apostrophe for an agency name ending in s', () => {
      render(
        <GettingStartedChecklist status={waiting({ payoutsWaitingOn: 'Cloudline Partners' })} />
      );

      expect(
        screen.getByText("Cloudline Partners' owner or an admin adds these")
      ).toBeInTheDocument();
    });

    it('shows a neutral Waiting badge, with no Done, no strike-through and no number', () => {
      render(<GettingStartedChecklist status={waiting()} />);

      const row = screen.getByRole('button', { name: /Payouts: waiting on Lattice/ });
      expect(row).toHaveTextContent('Waiting');
      expect(row).not.toHaveTextContent('Done');
      expect(row).not.toHaveTextContent(/^\d/);
      expect(screen.getByText('Payouts: waiting on Lattice')).not.toHaveClass('line-through');
    });

    it('shows the same arrow affordance as a navigable to-do row', () => {
      render(<GettingStartedChecklist status={waiting()} />);

      const row = screen.getByRole('button', { name: /Payouts: waiting on Lattice/ });
      expect(row.querySelector('svg.lucide-arrow-right')).not.toBeNull();
    });

    it('links to the payouts tab with the payouts setup step', async () => {
      const user = userEvent.setup();
      mockPush.mockClear();
      render(<GettingStartedChecklist status={waiting()} />);

      await user.click(screen.getByRole('button', { name: /Payouts: waiting on Lattice/ }));
      expect(mockPush).toHaveBeenCalledWith('/expert/settings?tab=payouts&setup=payouts');
    });

    it('does not count the waiting row as a task when numbering the others', () => {
      render(
        <GettingStartedChecklist
          status={waiting({
            items: {
              profile: false,
              phone: true,
              rate: false,
              calendar: true,
              availability: true,
              payouts: false,
            },
            completedCount: 3,
          })}
        />
      );

      expect(screen.getByRole('button', { name: /Complete your profile/ })).toHaveTextContent('1');
      expect(screen.getByRole('button', { name: /Set your rate/ })).toHaveTextContent('2');
    });

    it('keeps the plain payouts row when nobody is being waited on', () => {
      render(<GettingStartedChecklist status={status()} />);

      expect(screen.getByText('Set up payouts')).toBeInTheDocument();
      expect(screen.queryByText(/waiting on/)).not.toBeInTheDocument();
    });

    it('ignores a stale waiting label once the payouts item is done', () => {
      render(
        <GettingStartedChecklist
          status={waiting({
            items: {
              profile: true,
              phone: true,
              rate: true,
              calendar: true,
              availability: true,
              payouts: true,
            },
          })}
        />
      );

      expect(screen.getByText('Set up payouts')).toBeInTheDocument();
      expect(screen.queryByText(/waiting on/)).not.toBeInTheDocument();
    });
  });
});

describe('GettingStartedChecklist — bookable steps (BAL-706)', () => {
  const STATE = { visible: true };
  function stepsView(overrides: Partial<BookableStepsView> = {}): BookableStepsView {
    return {
      bookable: false,
      missing: ['calendar'],
      blockedBeyondSteps: null,
      viewerIsExpert: true,
      unverifiedPhone: null,
      calendarState: 'not_connected',
      ...overrides,
    };
  }
  const CALENDAR_MISSING = status({
    items: {
      profile: true,
      phone: true,
      rate: true,
      calendar: false,
      availability: true,
      payouts: false,
    },
    bookable: false,
  });

  beforeEach(() => {
    vi.clearAllMocks();
    mockUseBookableSteps.mockReturnValue(STATE);
  });

  it('renders the steps in the bookings group, in place of its rows, when a step is missing', () => {
    const view = stepsView();
    render(<GettingStartedChecklist status={CALENDAR_MISSING} bookableSteps={view} />);

    expect(screen.getByTestId('bookable-steps')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Connect calendar/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Verify your mobile/ })).not.toBeInTheDocument();
    expect(mockUseBookableSteps).toHaveBeenCalledWith({ view, surface: 'dashboard' });
    expect(mockBookableSteps).toHaveBeenCalledWith(
      expect.objectContaining({
        surface: 'dashboard',
        returnTo: null,
        showCompleted: true,
        state: STATE,
      })
    );
  });

  it('keeps the other groups as rows while the steps show', () => {
    render(<GettingStartedChecklist status={CALENDAR_MISSING} bookableSteps={stepsView()} />);

    expect(screen.getByRole('button', { name: /Complete your profile/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Set up payouts/ })).toBeInTheDocument();
  });

  it('renders the original rows when nothing is missing, including the paused availability row', () => {
    render(
      <GettingStartedChecklist
        status={status({ availableForWork: false })}
        bookableSteps={stepsView({ bookable: true, missing: [] })}
      />
    );

    expect(screen.queryByTestId('bookable-steps')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Paused for new work/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Connect calendar/ })).toBeInTheDocument();
  });

  it('renders the original rows when no steps view is passed', () => {
    render(<GettingStartedChecklist status={CALENDAR_MISSING} />);

    expect(screen.queryByTestId('bookable-steps')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Connect calendar/ })).toBeInTheDocument();
  });
});
