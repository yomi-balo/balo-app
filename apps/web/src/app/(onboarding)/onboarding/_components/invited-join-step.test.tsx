import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@/test/utils';
import userEvent from '@testing-library/user-event';
import { axe } from '@/test/axe';
import { track, AUTH_EVENTS, ONBOARDING_EVENTS } from '@/lib/analytics';
import type { InvitedCompanyView } from '@/lib/party-invites/types';

// ── Mocks ───────────────────────────────────────────────────────

const mockPush = vi.fn();
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: mockPush }),
}));

const { mockJoin, mockToastSuccess, mockCapture } = vi.hoisted(() => ({
  mockCapture: vi.fn(),
  mockJoin: vi.fn(),
  mockToastSuccess: vi.fn(),
}));
vi.mock('@/lib/auth/actions', () => ({ joinInvitedCompanyAction: mockJoin }));
vi.mock('@sentry/nextjs', () => ({ captureException: mockCapture }));
vi.mock('sonner', () => ({ toast: { success: mockToastSuccess } }));

import { InvitedJoinStep } from './invited-join-step';

// ── Helpers ─────────────────────────────────────────────────────

const INVITE: InvitedCompanyView = {
  inviteId: '0b8f6c52-6f0d-4a8e-9a43-7a2f3f6f0c11',
  companyName: 'Northwind',
  inviterName: 'Priya Shah',
  teammateCount: 3,
  expiresAt: new Date(Date.now() + 10 * 24 * 60 * 60 * 1000).toISOString(),
};

function renderStep(overrides: Partial<React.ComponentProps<typeof InvitedJoinStep>> = {}) {
  const onNotNow = vi.fn();
  render(
    <InvitedJoinStep
      invite={INVITE}
      authMethod="email"
      timezone="Europe/London"
      stepNumber={4}
      onNotNow={onNotNow}
      {...overrides}
    />
  );
  return { onNotNow };
}

beforeEach(() => {
  vi.clearAllMocks();
  mockJoin.mockResolvedValue({
    success: true,
    data: { redirectTo: '/dashboard', companyName: 'Northwind' },
  });
});

// ── Tests ───────────────────────────────────────────────────────

describe('InvitedJoinStep', () => {
  it('shows the invite and when it stays open', () => {
    renderStep();

    expect(screen.getByRole('heading', { name: 'Join Northwind?' })).toBeInTheDocument();
    expect(screen.getByText('Priya Shah')).toBeInTheDocument();
    expect(screen.getByText(/with 3 teammates already on Balo/)).toBeInTheDocument();
    expect(screen.getByText(/you can still join later from the invite email/i)).toBeInTheDocument();
  });

  it('joins, fires the onboarding analytics, toasts and goes to the dashboard', async () => {
    renderStep();

    await userEvent.click(screen.getByRole('button', { name: 'Join Northwind' }));

    await waitFor(() => expect(mockPush).toHaveBeenCalledWith('/dashboard'));
    expect(mockJoin).toHaveBeenCalledWith(INVITE.inviteId);
    expect(track).toHaveBeenCalledWith(AUTH_EVENTS.SIGNUP_COMPANY_JOINED, {
      party_type: 'company',
      auth_method: 'email',
    });
    expect(track).toHaveBeenCalledWith(ONBOARDING_EVENTS.STEP_COMPLETED, {
      step: 'company',
      step_number: 4,
      auth_method: 'email',
    });
    expect(track).toHaveBeenCalledWith(ONBOARDING_EVENTS.COMPLETED, {
      intent: 'client',
      timezone: 'Europe/London',
    });
    expect(mockToastSuccess).toHaveBeenCalledWith("You've joined Northwind");
  });

  it('lets a pending return-to override the redirect', async () => {
    renderStep({ resolveReturnTo: () => '/expert/apply' });

    await userEvent.click(screen.getByRole('button', { name: 'Join Northwind' }));

    await waitFor(() => expect(mockPush).toHaveBeenCalledWith('/expert/apply'));
  });

  it('shows a refusal inline, with no navigation or analytics', async () => {
    mockJoin.mockResolvedValue({ success: false, error: "We couldn't add you to that team." });
    renderStep();

    await userEvent.click(screen.getByRole('button', { name: 'Join Northwind' }));

    expect(await screen.findByRole('alert')).toHaveTextContent("We couldn't add you to that team.");
    expect(mockPush).not.toHaveBeenCalled();
    expect(track).not.toHaveBeenCalledWith(AUTH_EVENTS.SIGNUP_COMPANY_JOINED, expect.anything());
    expect(mockToastSuccess).not.toHaveBeenCalled();
  });

  it('reports a rejected join and shows the retry copy inline', async () => {
    const failure = new Error('network down');
    mockJoin.mockRejectedValue(failure);
    renderStep();

    await userEvent.click(screen.getByRole('button', { name: 'Join Northwind' }));

    expect(await screen.findByRole('alert')).toHaveTextContent(
      "We couldn't add you to Northwind. Check your connection and try again."
    );
    expect(mockCapture).toHaveBeenCalledWith(failure);
    expect(mockPush).not.toHaveBeenCalled();
    expect(track).not.toHaveBeenCalledWith(AUTH_EVENTS.SIGNUP_COMPANY_JOINED, expect.anything());
  });

  it('"Not now" calls back without joining', async () => {
    const { onNotNow } = renderStep();

    await userEvent.click(screen.getByRole('button', { name: 'Not now' }));

    expect(onNotNow).toHaveBeenCalledTimes(1);
    expect(mockJoin).not.toHaveBeenCalled();
  });

  it('has no accessibility violations', async () => {
    const { container } = render(
      <InvitedJoinStep invite={INVITE} stepNumber={4} onNotNow={vi.fn()} />
    );
    expect(await axe(container)).toHaveNoViolations();
  });
});
