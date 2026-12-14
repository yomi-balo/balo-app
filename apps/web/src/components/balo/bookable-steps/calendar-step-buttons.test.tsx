import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { toast } from 'sonner';
import * as Sentry from '@sentry/nextjs';
import { track } from '@/lib/analytics';
import { CALENDAR_EVENTS } from '@balo/analytics/events';

vi.mock('sonner', () => ({
  toast: { info: vi.fn(), success: vi.fn(), error: vi.fn(), warning: vi.fn() },
}));
vi.mock('@sentry/nextjs', () => ({ captureException: vi.fn() }));

const mockInitiate = vi.fn();
vi.mock('@/app/(dashboard)/expert/settings/_actions/initiate-calendar-connect', () => ({
  initiateCalendarConnectAction: (...args: unknown[]) => mockInitiate(...args),
}));

import { CalendarStepButtons } from './calendar-step-buttons';

const RETURN_TO = '/projects/0b8a5f3c-1d2e-4f6a-9b7c-8d9e0f1a2b3c';
const originalLocation = globalThis.location;

beforeEach(() => {
  vi.clearAllMocks();
  Object.defineProperty(globalThis, 'location', {
    configurable: true,
    value: { href: 'http://localhost/' },
  });
});

afterEach(() => {
  Object.defineProperty(globalThis, 'location', { configurable: true, value: originalLocation });
});

describe('CalendarStepButtons', () => {
  it('re-enables the buttons when the page is restored from the bfcache', async () => {
    mockInitiate.mockResolvedValue({ success: true, connectUrl: 'https://oauth.example.com/go' });
    const user = userEvent.setup();
    render(<CalendarStepButtons surface="eoi" returnTo={RETURN_TO} source="first_connect" />);

    await user.click(screen.getByRole('button', { name: 'Google Calendar' }));
    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Microsoft Outlook' })).toBeDisabled();
    });

    act(() => {
      globalThis.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: false }));
    });
    expect(screen.getByRole('button', { name: 'Microsoft Outlook' })).toBeDisabled();

    act(() => {
      globalThis.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }));
    });
    expect(screen.getByRole('button', { name: 'Microsoft Outlook' })).toBeEnabled();
    expect(screen.getByRole('button', { name: 'Google Calendar' })).toBeEnabled();
  });

  it('renders both provider buttons with their official logos', () => {
    const { container } = render(
      <CalendarStepButtons surface="eoi" returnTo={RETURN_TO} source="first_connect" />
    );

    expect(screen.getByRole('button', { name: 'Google Calendar' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Microsoft Outlook' })).toBeInTheDocument();
    expect(container.querySelectorAll('svg[aria-hidden="true"]')).toHaveLength(2);
  });

  it('sends Google straight to OAuth with the return path, tracking the surface', async () => {
    mockInitiate.mockResolvedValue({ success: true, connectUrl: 'https://oauth.example.com/go' });
    const user = userEvent.setup();
    render(<CalendarStepButtons surface="eoi" returnTo={RETURN_TO} source="first_connect" />);

    await user.click(screen.getByRole('button', { name: 'Google Calendar' }));

    await waitFor(() => {
      expect(globalThis.location.href).toBe('https://oauth.example.com/go');
    });
    expect(track).toHaveBeenCalledWith(CALENDAR_EVENTS.CONNECT_INITIATED, {
      provider: 'google',
      source: 'first_connect',
      surface: 'eoi',
    });
    expect(mockInitiate).toHaveBeenCalledWith('google', RETURN_TO);
  });

  it('sends no return path when there is none, so the callback lands on Settings', async () => {
    mockInitiate.mockResolvedValue({ success: true, connectUrl: 'https://oauth.example.com/go' });
    const user = userEvent.setup();
    render(<CalendarStepButtons surface="dashboard" returnTo={null} source="first_connect" />);

    await user.click(screen.getByRole('button', { name: 'Google Calendar' }));

    await waitFor(() => expect(mockInitiate).toHaveBeenCalledWith('google', undefined));
  });

  it('shows the admin-approval guidance before Microsoft, and connects on Continue', async () => {
    mockInitiate.mockResolvedValue({ success: true, connectUrl: 'https://oauth.example.com/ms' });
    const user = userEvent.setup();
    render(<CalendarStepButtons surface="case" returnTo={RETURN_TO} source="first_connect" />);

    await user.click(screen.getByRole('button', { name: 'Microsoft Outlook' }));
    expect(track).toHaveBeenCalledWith(CALENDAR_EVENTS.O365_GUIDANCE_SHOWN, {});
    expect(mockInitiate).not.toHaveBeenCalled();

    await user.click(await screen.findByRole('button', { name: /continue to microsoft 365/i }));

    await waitFor(() => expect(mockInitiate).toHaveBeenCalledWith('microsoft', RETURN_TO));
    expect(track).toHaveBeenCalledWith(CALENDAR_EVENTS.O365_GUIDANCE_CONTINUED, {});
    expect(track).toHaveBeenCalledWith(CALENDAR_EVENTS.CONNECT_INITIATED, {
      provider: 'microsoft',
      source: 'first_connect',
      surface: 'case',
    });
  });

  it('does not connect when the guidance is cancelled', async () => {
    const user = userEvent.setup();
    render(<CalendarStepButtons surface="case" returnTo={RETURN_TO} source="first_connect" />);

    await user.click(screen.getByRole('button', { name: 'Microsoft Outlook' }));
    await user.click(await screen.findByRole('button', { name: /cancel/i }));

    expect(track).toHaveBeenCalledWith(CALENDAR_EVENTS.O365_GUIDANCE_CANCELLED, {});
    expect(mockInitiate).not.toHaveBeenCalled();
  });

  it('toasts the refusal and re-enables the buttons', async () => {
    mockInitiate.mockResolvedValue({
      success: false,
      error: 'Failed to initiate calendar connection',
    });
    const user = userEvent.setup();
    render(<CalendarStepButtons surface="eoi" returnTo={RETURN_TO} source="first_connect" />);

    await user.click(screen.getByRole('button', { name: 'Google Calendar' }));

    await waitFor(() => {
      expect(toast.error).toHaveBeenCalledWith('Failed to initiate calendar connection');
    });
    expect(screen.getByRole('button', { name: 'Google Calendar' })).toBeEnabled();
  });

  it('reports a thrown action to Sentry and toasts', async () => {
    const boom = new Error('boom');
    mockInitiate.mockRejectedValue(boom);
    const user = userEvent.setup();
    render(<CalendarStepButtons surface="eoi" returnTo={RETURN_TO} source="first_connect" />);

    await user.click(screen.getByRole('button', { name: 'Google Calendar' }));

    await waitFor(() => expect(Sentry.captureException).toHaveBeenCalledWith(boom));
    expect(toast.error).toHaveBeenCalledWith('Failed to initiate calendar connection');
  });

  it('disables both buttons while a connect is in flight', async () => {
    mockInitiate.mockReturnValue(new Promise(() => {}));
    const user = userEvent.setup();
    render(<CalendarStepButtons surface="eoi" returnTo={RETURN_TO} source="first_connect" />);

    await user.click(screen.getByRole('button', { name: 'Google Calendar' }));

    expect(screen.getByRole('button', { name: 'Google Calendar' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Microsoft Outlook' })).toBeDisabled();
  });
});
