import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { BookableStepsView } from '@/lib/expert/bookable-steps';

const mockRefresh = vi.fn();
vi.mock('next/navigation', () => ({
  useRouter: () => ({ refresh: mockRefresh, replace: vi.fn() }),
  usePathname: () => '/projects/x',
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock('@/hooks/use-auth-modal', () => ({ useAuthModal: () => ({ open: vi.fn() }) }));
vi.mock('@/lib/phone/actions', () => ({
  sendPhoneOtpAction: vi.fn(),
  verifyPhoneOtpAction: vi.fn(),
}));
vi.mock('@/app/(dashboard)/expert/settings/_actions/initiate-calendar-connect', () => ({
  initiateCalendarConnectAction: vi.fn(),
}));
vi.mock('@/lib/analytics', () => ({
  track: vi.fn(),
  CALENDAR_EVENTS: { CONNECT_INITIATED: 'calendar_connect_initiated' },
}));

import { track } from '@/lib/analytics';
import { initiateCalendarConnectAction } from '@/app/(dashboard)/expert/settings/_actions/initiate-calendar-connect';
import { BookableSteps } from './bookable-steps';
import type { BookableStepsState } from './use-bookable-steps';

function view(overrides: Partial<BookableStepsView> = {}): BookableStepsView {
  return {
    bookable: false,
    missing: ['phone', 'calendar', 'availability'],
    blockedBeyondSteps: null,
    viewerIsExpert: true,
    unverifiedPhone: null,
    calendarState: 'not_connected',
    ...overrides,
  };
}

function state(overrides: Partial<BookableStepsState> = {}): BookableStepsState {
  return {
    visible: true,
    justVerifiedPhone: null,
    justConnected: null,
    editingPhone: false,
    setEditingPhone: vi.fn(),
    markPhoneVerified: vi.fn(),
    ...overrides,
  };
}

const RETURN_TO = '/projects/0b8a5f3c-1d2e-4f6a-9b7c-8d9e0f1a2b3c';

function renderSteps(
  v: BookableStepsView,
  s: BookableStepsState,
  extra: Partial<React.ComponentProps<typeof BookableSteps>> = {}
): ReturnType<typeof render> {
  return render(
    <BookableSteps
      view={v}
      surface="eoi"
      state={s}
      companyName="Northwind"
      returnTo={RETURN_TO}
      {...extra}
    />
  );
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe('BookableSteps — expert viewer', () => {
  it('lists phone, calendar and availability in that order', () => {
    renderSteps(view(), state());

    const titles = screen.getAllByRole('listitem').map((li) => li.querySelector('p')?.textContent);
    expect(titles).toEqual([
      'Verify your mobile number',
      'Connect a calendar',
      'Set your weekly availability',
    ]);
  });

  it('shows the phone field with no click needed', () => {
    renderSteps(view(), state());

    expect(screen.getByRole('combobox', { name: 'Select country code' })).toBeInTheDocument();
    expect(screen.getByRole('textbox', { name: 'Mobile number' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Add number' })).not.toBeInTheDocument();
  });

  it('shows both provider buttons and, on the EOI card, the draft note and company name', () => {
    renderSteps(view({ missing: ['calendar'] }), state());

    expect(screen.getByRole('button', { name: 'Google Calendar' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Microsoft Outlook' })).toBeInTheDocument();
    expect(screen.getByText(/Northwind books discovery calls from your interest/)).toBeVisible();
    expect(screen.getByText("Your draft is kept. You'll come straight back here.")).toBeVisible();
  });

  it('leaves the draft note off the other surfaces', () => {
    renderSteps(view({ missing: ['calendar'] }), state(), { surface: 'case' });

    expect(screen.queryByText(/Your draft is kept/)).not.toBeInTheDocument();
    expect(screen.getByText(/So Balo only offers times you're free/)).toBeVisible();
  });

  it('shows the availability row only when it is missing, linked to Settings', () => {
    const { rerender } = renderSteps(view({ missing: ['availability'] }), state());
    expect(screen.getByRole('link', { name: 'Set availability' })).toHaveAttribute(
      'href',
      '/expert/settings?tab=schedule&setup=availability'
    );

    rerender(
      <BookableSteps
        view={view({ missing: ['phone'] })}
        surface="eoi"
        state={state()}
        companyName="Northwind"
        returnTo={RETURN_TO}
      />
    );
    expect(screen.queryByText('Set your weekly availability')).not.toBeInTheDocument();
  });

  it('renders nothing when the state is not visible', () => {
    const { container } = renderSteps(view({ missing: [] }), state({ visible: false }));

    expect(container).toBeEmptyDOMElement();
  });

  it('renders the heading when given', () => {
    renderSteps(view(), state(), { heading: 'Before you send' });

    expect(screen.getByText('Before you send')).toBeInTheDocument();
  });
});

describe('BookableSteps — done rows', () => {
  it('reads "Mobile verified" with the number and a Change link after a verify here', async () => {
    const setEditingPhone = vi.fn();
    const user = userEvent.setup();
    renderSteps(
      view({ missing: ['calendar'] }),
      state({ justVerifiedPhone: '+61412345678', setEditingPhone })
    );

    const row = screen.getByText('Mobile verified').closest('li') as HTMLElement;
    expect(within(row).getByText(/\+61 412 345 678/)).toBeInTheDocument();
    await user.click(within(row).getByRole('button', { name: 'Change' }));
    expect(setEditingPhone).toHaveBeenCalledWith(true);
  });

  it('moves focus to the done row once a number is verified here', () => {
    renderSteps(view({ missing: ['calendar'] }), state({ justVerifiedPhone: '+61412345678' }));

    const row = screen.getByText('Mobile verified').closest('li') as HTMLElement;
    expect(row).toHaveAttribute('tabindex', '-1');
    expect(row).toHaveFocus();
  });

  it('does not take focus for a step that was already done on load', () => {
    renderSteps(view({ missing: ['calendar'] }), state(), { showCompleted: true });

    const row = screen.getByText('Mobile verified').closest('li') as HTMLElement;
    expect(row).not.toHaveFocus();
  });

  it('falls back to the raw number when it cannot be formatted', () => {
    renderSteps(view({ missing: ['calendar'] }), state({ justVerifiedPhone: 'garbled' }));

    expect(screen.getByText(/garbled/)).toBeInTheDocument();
  });

  it('reopens the inline flow with the number prefilled while editing', () => {
    renderSteps(
      view({ missing: ['calendar'] }),
      state({ justVerifiedPhone: '+61412345678', editingPhone: true })
    );

    expect(screen.getByRole('textbox', { name: 'Mobile number' })).toHaveValue('412345678');
    expect(screen.getByRole('button', { name: 'Keep current number' })).toBeInTheDocument();
  });

  it('names the provider once connected here', () => {
    renderSteps(
      view({ missing: [] }),
      state({ justConnected: { provider: 'google', syncPending: false } })
    );

    expect(screen.getByText('Google Calendar connected')).toBeInTheDocument();
  });

  it('falls back to a plain title when the provider is unknown', () => {
    renderSteps(
      view({ missing: [] }),
      state({ justConnected: { provider: undefined, syncPending: false } })
    );

    expect(screen.getByText('Calendar connected')).toBeInTheDocument();
  });

  it('hides rows that were done before this page unless showCompleted is set', () => {
    const done = view({ missing: [], bookable: true });
    const { rerender } = renderSteps(done, state({ justVerifiedPhone: '+61412345678' }));
    expect(screen.queryByText('Weekly availability set')).not.toBeInTheDocument();
    expect(screen.queryByText('Calendar connected')).not.toBeInTheDocument();

    rerender(
      <BookableSteps
        view={done}
        surface="dashboard"
        state={state()}
        companyName="Northwind"
        returnTo={null}
        showCompleted
      />
    );
    expect(screen.getByText('Mobile verified')).toBeInTheDocument();
    expect(screen.getByText('Calendar connected')).toBeInTheDocument();
    expect(screen.getByText('Weekly availability set')).toBeInTheDocument();
  });
});

describe('BookableSteps — sync pending', () => {
  it('keeps the calendar a to-do with a Check again action and no provider buttons', async () => {
    const user = userEvent.setup();
    renderSteps(
      view({ missing: ['calendar'] }),
      state({ justConnected: { provider: 'google', syncPending: true } })
    );

    expect(screen.getByText(/We're finishing setting up this calendar/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Google Calendar' })).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Check again' }));
    expect(mockRefresh).toHaveBeenCalled();
  });
});

describe('BookableSteps — covering admin', () => {
  const covering = view({ viewerIsExpert: false });

  it('names the teammate and offers no field or buttons', () => {
    renderSteps(covering, state());

    expect(screen.getByText('Your teammate needs to verify a mobile number')).toBeInTheDocument();
    expect(screen.getByText('Your teammate needs to connect a calendar')).toBeInTheDocument();
    expect(
      screen.getByText('Your teammate needs to set their weekly availability')
    ).toBeInTheDocument();
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
    expect(screen.queryByRole('link')).not.toBeInTheDocument();
  });

  it('offers no Change link on a completed row', () => {
    renderSteps(view({ viewerIsExpert: false, missing: ['calendar'] }), state(), {
      showCompleted: true,
    });

    expect(screen.getByText('Mobile verified')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Change' })).not.toBeInTheDocument();
  });
});

describe('BookableSteps — calendar state from the loaded view', () => {
  it('shows the setting-up row for a connection that is still pending on load', () => {
    renderSteps(view({ missing: ['calendar'], calendarState: 'pending' }), state());

    expect(screen.getByText(/We're finishing setting up this calendar/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Google Calendar' })).not.toBeInTheDocument();
  });

  it('asks for a reconnect, and counts it as one, when the connection has broken', async () => {
    vi.mocked(initiateCalendarConnectAction).mockResolvedValue({ success: false, error: 'x' });
    const user = userEvent.setup();
    renderSteps(view({ missing: ['calendar'], calendarState: 'needs_reconnect' }), state());

    expect(screen.getByText('Reconnect your calendar')).toBeInTheDocument();
    expect(screen.getByText(/Your calendar stopped syncing/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Google Calendar' }));
    expect(track).toHaveBeenCalledWith('calendar_connect_initiated', {
      provider: 'google',
      source: 'reconnect',
      surface: 'eoi',
    });
  });

  it('counts a never-connected calendar as a first connect', async () => {
    vi.mocked(initiateCalendarConnectAction).mockResolvedValue({ success: false, error: 'x' });
    const user = userEvent.setup();
    renderSteps(view({ missing: ['calendar'] }), state());

    await user.click(screen.getByRole('button', { name: 'Google Calendar' }));
    expect(track).toHaveBeenCalledWith('calendar_connect_initiated', {
      provider: 'google',
      source: 'first_connect',
      surface: 'eoi',
    });
  });

  it('tells a covering admin the teammate must reconnect', () => {
    renderSteps(
      view({ viewerIsExpert: false, missing: ['calendar'], calendarState: 'needs_reconnect' }),
      state()
    );

    expect(screen.getByText('Your teammate needs to reconnect their calendar')).toBeInTheDocument();
  });
});
