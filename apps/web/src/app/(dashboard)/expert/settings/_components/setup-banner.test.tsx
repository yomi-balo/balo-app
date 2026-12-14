import { describe, it, expect } from 'vitest';
import { render, screen } from '@/test/utils';
import { CHECKLIST_ITEMS } from '@/lib/constants/expert-checklist';
import type { ChecklistStatus } from '@/lib/actions/expert-checklist';
import { SetupBanner } from './setup-banner';

type ItemKey = keyof ChecklistStatus['items'];

/** Every item done except the ones named; counts derived from the items themselves. */
function statusWithOpen(...open: ItemKey[]): ChecklistStatus {
  const items: ChecklistStatus['items'] = {
    profile: true,
    phone: true,
    rate: true,
    calendar: true,
    availability: true,
    payouts: true,
  };
  for (const key of open) items[key] = false;
  const completedCount = Object.values(items).filter(Boolean).length;
  const searchable = items.profile && items.rate;
  const bookable = searchable && items.calendar && items.availability && items.phone;
  return {
    items,
    completedCount,
    allComplete: completedCount === CHECKLIST_ITEMS.length,
    rateCents: 10000,
    availableForWork: true,
    calendarNeedsReconnect: false,
    calendarState: 'not_connected',
    searchable,
    bookable,
    username: 'dana',
    liveCelebrationSeen: false,
    liveStatus: null,
    payoutsWaitingOn: null,
  };
}

const LEAD =
  /^(Not visible to clients yet|In search, not bookable yet|You're in search and taking bookings)/;

function bannerText(): string {
  return screen.getByText(LEAD).textContent ?? '';
}

function continueLink(): HTMLElement | null {
  return screen.queryByRole('link', { name: /continue setup/i });
}

describe('SetupBanner — not in search yet', () => {
  it('names the first open search step, first letter lower-cased, with the others counted', () => {
    render(
      <SetupBanner
        status={statusWithOpen('payouts', 'rate', 'calendar')}
        activeTab="profile"
        setupStep={null}
      />
    );

    expect(screen.getByText('set your rate').tagName).toBe('STRONG');
    expect(bannerText()).toBe(
      'Not visible to clients yet — next, set your rate (2 more steps after that)'
    );
  });

  it('names the profile ahead of every later step', () => {
    const allOpen = CHECKLIST_ITEMS.map((item) => item.key);
    render(<SetupBanner status={statusWithOpen(...allOpen)} activeTab="rate" setupStep={null} />);

    expect(bannerText()).toBe(
      `Not visible to clients yet — next, complete your profile (${CHECKLIST_ITEMS.length - 1} more steps after that)`
    );
  });

  it('uses the singular when one step follows', () => {
    render(
      <SetupBanner
        status={statusWithOpen('rate', 'payouts')}
        activeTab="profile"
        setupStep={null}
      />
    );

    expect(bannerText()).toBe(
      'Not visible to clients yet — next, set your rate (1 more step after that)'
    );
  });

  it('is not-searchable even when only a hold keeps the search items from counting', () => {
    render(
      <SetupBanner
        status={{ ...statusWithOpen('availability'), searchable: false, bookable: false }}
        activeTab="rate"
        setupStep={null}
      />
    );

    expect(bannerText()).toBe('Not visible to clients yet — next, set your weekly availability');
  });

  it('is invitation-framed, never absence-framed', () => {
    render(<SetupBanner status={statusWithOpen('profile')} activeTab="rate" setupStep={null} />);

    expect(screen.queryByText(/no .* yet/i)).not.toBeInTheDocument();
    expect(bannerText()).toContain('next, complete your profile');
  });
});

describe('SetupBanner — in search, not bookable yet', () => {
  it('leads with the bookable stage and names the first open booking step in checklist order', () => {
    render(
      <SetupBanner
        status={statusWithOpen('payouts', 'phone', 'calendar')}
        activeTab="rate"
        setupStep={null}
      />
    );

    // `calendar` precedes `phone` in CHECKLIST_ITEMS, whatever order the fixture opened them.
    expect(screen.getByText('connect calendar').tagName).toBe('STRONG');
    expect(bannerText()).toBe(
      'In search, not bookable yet — next, connect calendar (2 more steps after that)'
    );
  });

  it('drops the parenthetical when the next step is the last one open', () => {
    render(<SetupBanner status={statusWithOpen('phone')} activeTab="rate" setupStep={null} />);

    expect(bannerText()).toBe('In search, not bookable yet — next, verify your mobile');
    expect(screen.queryByText(/after that/)).not.toBeInTheDocument();
  });

  it('is a warning banner, not the neutral one', () => {
    const { container } = render(
      <SetupBanner status={statusWithOpen('calendar')} activeTab="rate" setupStep={null} />
    );

    expect(container.firstElementChild).toHaveClass('bg-warning/10');
    expect(container.firstElementChild).not.toHaveClass('bg-paused-surface');
  });
});

describe('SetupBanner — the Continue setup link', () => {
  it.each([
    ['profile', 'rate', '/expert/settings?tab=profile&setup=profile'],
    ['phone', 'rate', '/expert/settings?tab=profile&setup=phone'],
    ['rate', 'profile', '/expert/settings?tab=rate&setup=rate'],
    ['calendar', 'rate', '/expert/settings?tab=schedule&setup=calendar'],
    ['availability', 'rate', '/expert/settings?tab=schedule&setup=availability'],
    ['payouts', 'rate', '/expert/settings?tab=payouts&setup=payouts'],
  ] as const)('links the next step %s to its own tab (from %s)', (open, activeTab, href) => {
    render(<SetupBanner status={statusWithOpen(open)} activeTab={activeTab} setupStep={null} />);

    expect(continueLink()).toHaveAttribute('href', href);
  });

  it.each([
    ['profile', 'profile'],
    ['phone', 'profile'],
    ['rate', 'rate'],
    ['calendar', 'schedule'],
    ['availability', 'schedule'],
    ['payouts', 'payouts'],
  ] as const)('is hidden while the next step %s is already on its tab (%s)', (open, activeTab) => {
    render(<SetupBanner status={statusWithOpen(open)} activeTab={activeTab} setupStep={null} />);

    expect(bannerText()).toMatch(LEAD);
    expect(continueLink()).not.toBeInTheDocument();
  });

  it('shows on a profile sub-tab that is not the profile step’s own panel', () => {
    render(
      <SetupBanner status={statusWithOpen('profile')} activeTab="expertise" setupStep={null} />
    );

    expect(continueLink()).toHaveAttribute('href', '/expert/settings?tab=profile&setup=profile');
  });
});

describe('SetupBanner — arriving from the checklist (?setup=)', () => {
  function dashboardLink(): HTMLElement | null {
    return screen.queryByRole('link', { name: 'Dashboard' });
  }

  it('names the step the expert came to do, even with an earlier step still open', () => {
    render(
      <SetupBanner
        status={statusWithOpen('profile', 'calendar', 'payouts')}
        activeTab="schedule"
        setupStep="calendar"
      />
    );

    expect(screen.getByText('connect calendar').tagName).toBe('STRONG');
    expect(bannerText()).toBe(
      'Not visible to clients yet — step 3 of 6, connect calendar (2 other steps still to do)'
    );
    expect(screen.queryByText('complete your profile')).not.toBeInTheDocument();
  });

  it('counts every other open step for the chosen step, even when it is the last', () => {
    render(
      <SetupBanner
        status={statusWithOpen('profile', 'phone', 'rate', 'calendar', 'availability', 'payouts')}
        activeTab="profile"
        setupStep="phone"
      />
    );

    expect(bannerText()).toBe(
      'Not visible to clients yet — step 5 of 6, verify your mobile (5 other steps still to do)'
    );
  });

  it('uses the singular when one other step is open for the chosen step', () => {
    render(
      <SetupBanner
        status={statusWithOpen('phone', 'calendar')}
        activeTab="schedule"
        setupStep="calendar"
      />
    );

    expect(bannerText()).toBe(
      'In search, not bookable yet — step 3 of 6, connect calendar (1 other step still to do)'
    );
  });

  it('hides Continue setup while the chosen step is on its own tab', () => {
    render(
      <SetupBanner
        status={statusWithOpen('phone', 'calendar')}
        activeTab="schedule"
        setupStep="calendar"
      />
    );

    expect(continueLink()).not.toBeInTheDocument();
  });

  it('points Continue setup back at the chosen step from another tab', () => {
    render(
      <SetupBanner
        status={statusWithOpen('phone', 'calendar')}
        activeTab="rate"
        setupStep="calendar"
      />
    );

    expect(continueLink()).toHaveAttribute('href', '/expert/settings?tab=schedule&setup=calendar');
  });

  it('falls back to the next open step once the chosen step is already done', () => {
    render(
      <SetupBanner status={statusWithOpen('phone')} activeTab="schedule" setupStep="calendar" />
    );

    expect(bannerText()).toBe('In search, not bookable yet — next, verify your mobile');
    expect(continueLink()).toHaveAttribute('href', '/expert/settings?tab=profile&setup=phone');
  });

  it('offers the way back to the dashboard only when the expert came from the checklist', () => {
    const { rerender } = render(
      <SetupBanner status={statusWithOpen('calendar')} activeTab="schedule" setupStep="calendar" />
    );
    expect(dashboardLink()).toHaveAttribute('href', '/dashboard');

    rerender(
      <SetupBanner status={statusWithOpen('calendar')} activeTab="schedule" setupStep={null} />
    );
    expect(dashboardLink()).not.toBeInTheDocument();
  });

  it('keeps the dashboard link beside Continue setup', () => {
    render(
      <SetupBanner
        status={statusWithOpen('rate', 'calendar')}
        activeTab="rate"
        setupStep="calendar"
      />
    );

    expect(dashboardLink()).toBeInTheDocument();
    expect(continueLink()).toBeInTheDocument();
  });
});

describe('SetupBanner — only payouts left', () => {
  it('says the expert is in search and taking bookings, and asks for payout details', () => {
    render(<SetupBanner status={statusWithOpen('payouts')} activeTab="rate" setupStep={null} />);

    expect(bannerText()).toBe(
      "You're in search and taking bookings — add payout details before your first payout"
    );
    expect(continueLink()).toHaveAttribute('href', '/expert/settings?tab=payouts&setup=payouts');
  });

  it('uses the neutral surface, not the amber warning one', () => {
    const { container } = render(
      <SetupBanner status={statusWithOpen('payouts')} activeTab="rate" setupStep={null} />
    );

    expect(container.firstElementChild).toHaveClass('bg-paused-surface');
    expect(container.firstElementChild).not.toHaveClass('bg-warning/10');
  });

  it('hides Continue setup on the payouts tab and keeps the dashboard link from the checklist', () => {
    render(
      <SetupBanner status={statusWithOpen('payouts')} activeTab="payouts" setupStep="payouts" />
    );

    expect(continueLink()).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Dashboard' })).toHaveAttribute('href', '/dashboard');
  });
});

describe('SetupBanner — setup complete', () => {
  it('shows the quiet one-line confirmation and nothing else', () => {
    render(<SetupBanner status={statusWithOpen()} activeTab="profile" setupStep={null} />);

    expect(screen.getByText("You're appearing in search.")).toBeInTheDocument();
    expect(screen.queryByText(LEAD)).not.toBeInTheDocument();
    expect(continueLink()).not.toBeInTheDocument();
  });

  it('renders nothing for an inconsistent snapshot that is not complete but has no open item', () => {
    const { container } = render(
      <SetupBanner
        status={{ ...statusWithOpen(), allComplete: false }}
        activeTab="profile"
        setupStep={null}
      />
    );

    expect(container).toBeEmptyDOMElement();
  });
});

describe('SetupBanner — payouts waiting on the agency', () => {
  function waitingStatus(): ChecklistStatus {
    return { ...statusWithOpen('payouts'), payoutsWaitingOn: 'Lattice' };
  }

  it('names the agency the payouts step is waiting on, with no call to action', () => {
    render(<SetupBanner status={waitingStatus()} activeTab="rate" setupStep={null} />);

    expect(bannerText()).toBe(
      "You're in search and taking bookings — waiting on Lattice to add payout details before your first payout"
    );
    expect(screen.getByText('Lattice').tagName).toBe('STRONG');
    expect(continueLink()).not.toBeInTheDocument();
  });

  it('uses a neutral tone, not the amber warning one', () => {
    const { container } = render(
      <SetupBanner status={waitingStatus()} activeTab="rate" setupStep={null} />
    );

    expect(container.firstElementChild).toHaveClass('bg-paused-surface');
    expect(container.firstElementChild).not.toHaveClass('bg-warning/10');
  });

  it('words the chosen step the same way, keeping the way back to the dashboard', () => {
    render(<SetupBanner status={waitingStatus()} activeTab="payouts" setupStep="payouts" />);

    expect(bannerText()).toContain('waiting on Lattice to add payout details');
    expect(screen.getByRole('link', { name: /dashboard/i })).toHaveAttribute('href', '/dashboard');
    expect(continueLink()).not.toBeInTheDocument();
  });

  it('keeps naming the stage step while an earlier stage is open, even when payouts is chosen', () => {
    const status = { ...statusWithOpen('calendar', 'payouts'), payoutsWaitingOn: 'Lattice' };
    render(<SetupBanner status={status} activeTab="rate" setupStep="payouts" />);

    expect(screen.getByText('connect calendar').tagName).toBe('STRONG');
    expect(bannerText()).not.toContain('waiting on');
  });

  it('ignores a chosen payouts step while an earlier stage is open, even when nobody is being waited on', () => {
    render(
      <SetupBanner
        status={statusWithOpen('calendar', 'payouts')}
        activeTab="rate"
        setupStep="payouts"
      />
    );

    expect(screen.getByText('connect calendar').tagName).toBe('STRONG');
    expect(bannerText()).toBe(
      'In search, not bookable yet — next, connect calendar (1 more step after that)'
    );
  });
});
