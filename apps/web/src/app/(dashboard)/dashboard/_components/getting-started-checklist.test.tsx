import { describe, it, expect, vi } from 'vitest';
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

import { GettingStartedChecklist } from './getting-started-checklist';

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
    availableForWork: true,
    searchable: false,
    username: 'dana',
    liveCelebrationSeen: false,
    liveStatus: null,
    payoutsWaitingOn: null,
    ...overrides,
  };
}

describe('GettingStartedChecklist', () => {
  it('shows the availability row as normal while available', () => {
    render(<GettingStartedChecklist status={status()} />);

    expect(screen.getByText('Set your availability')).toBeInTheDocument();
    expect(screen.getByText("Tell clients when you're free")).toBeInTheDocument();
    expect(screen.queryByText('Paused for new work')).not.toBeInTheDocument();
  });

  it('reads the availability row as paused, pointing at Schedule, when paused', async () => {
    const user = userEvent.setup();
    render(<GettingStartedChecklist status={status({ availableForWork: false })} />);

    expect(screen.getByText('Paused for new work')).toBeInTheDocument();
    expect(screen.getByText('Turn availability back on in Schedule')).toBeInTheDocument();
    expect(screen.queryByText('Set your availability')).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /Paused for new work/ }));
    expect(mockPush).toHaveBeenCalledWith(expertSettingsHrefFor('availability'));
  });

  it('leaves the other rows and the completion count untouched while paused', () => {
    render(<GettingStartedChecklist status={status({ availableForWork: false })} />);

    expect(screen.getByText('4/5')).toBeInTheDocument();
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
