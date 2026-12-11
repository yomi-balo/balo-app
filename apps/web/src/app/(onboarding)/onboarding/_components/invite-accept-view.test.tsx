import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@/test/utils';
import userEvent from '@testing-library/user-event';
import { axe } from '@/test/axe';
import type { InviteAcceptView as InviteAcceptViewData } from '@/lib/party-invites/types';

// ── Mocks ───────────────────────────────────────────────────────

const mockPush = vi.fn();
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: mockPush }),
}));

const { mockAccept, mockSwitch, mockLogout, mockToastSuccess, mockCapture } = vi.hoisted(() => ({
  mockCapture: vi.fn(),
  mockAccept: vi.fn(),
  mockSwitch: vi.fn(),
  mockLogout: vi.fn(),
  mockToastSuccess: vi.fn(),
}));

vi.mock('@/lib/actions/team-members/accept-party-invite', () => ({
  acceptPartyInvite: mockAccept,
}));
vi.mock('@/lib/auth/actions/switch-workspace', () => ({
  switchWorkspaceAction: mockSwitch,
}));
vi.mock('@/components/layout/use-logout', () => ({
  useLogout: () => mockLogout,
}));
vi.mock('@sentry/nextjs', () => ({ captureException: mockCapture }));
vi.mock('sonner', () => ({ toast: { success: mockToastSuccess } }));

import { InviteAcceptView } from './invite-accept-view';

// ── Helpers ─────────────────────────────────────────────────────

const INVITE_ID = '0b8f6c52-6f0d-4a8e-9a43-7a2f3f6f0c11';
const SOON = new Date(Date.now() + 10 * 24 * 60 * 60 * 1000).toISOString();
const EARLIER = new Date(Date.now() - 40 * 24 * 60 * 60 * 1000).toISOString();

const READY: Extract<InviteAcceptViewData, { state: 'ready' }> = {
  state: 'ready',
  email: 'dana@northwind.test',
  inviteId: INVITE_ID,
  companyName: 'Northwind',
  inviterName: 'Priya Shah',
  teammateCount: 7,
  expiresAt: SOON,
};

const VIEWS = {
  already: { state: 'already', companyName: 'Northwind', workspaceKey: 'company:c1' },
  other: {
    state: 'other',
    maskedEmail: 'd••••@northwind.test',
    signedInAs: 'sam@elsewhere.test',
    inviteId: INVITE_ID,
  },
  unverified: { state: 'unverified', email: 'dana@northwind.test', expiresAt: SOON },
  expired: {
    state: 'expired',
    companyName: 'Northwind',
    inviterName: 'Priya Shah',
    inviterFirstName: 'Priya',
    sentAt: EARLIER,
  },
  closed: { state: 'closed' },
} satisfies Record<string, InviteAcceptViewData>;

beforeEach(() => {
  vi.clearAllMocks();
  mockAccept.mockResolvedValue({ success: true, joined: true, companyName: 'Northwind' });
  mockSwitch.mockResolvedValue({ success: true, data: {} });
});

// ── Tests ───────────────────────────────────────────────────────

describe('InviteAcceptView — ready', () => {
  it('shows the invite, the teammate count and the signed-in address', () => {
    render(<InviteAcceptView view={READY} />);

    expect(screen.getByRole('heading', { name: 'Join Northwind?' })).toBeInTheDocument();
    expect(screen.getByText('Priya Shah')).toBeInTheDocument();
    expect(screen.getByText(/7 teammates already on Balo/)).toBeInTheDocument();
    expect(screen.getByText('dana@northwind.test')).toBeInTheDocument();
    expect(screen.getByText(/the invite stays open until/i)).toBeInTheDocument();
  });

  it('says "1 teammate" for a team of one', () => {
    render(<InviteAcceptView view={{ ...READY, teammateCount: 1 }} />);
    expect(screen.getByText(/with 1 teammate already on Balo/)).toBeInTheDocument();
  });

  it('joins, toasts and goes to the dashboard', async () => {
    render(<InviteAcceptView view={READY} />);

    await userEvent.click(screen.getByRole('button', { name: 'Join Northwind' }));

    await waitFor(() => expect(mockPush).toHaveBeenCalledWith('/dashboard'));
    expect(mockAccept).toHaveBeenCalledWith({ inviteId: INVITE_ID });
    expect(mockToastSuccess).toHaveBeenCalledWith("You've joined Northwind");
  });

  it('tells someone already on the team that they are already in', async () => {
    mockAccept.mockResolvedValue({ success: true, joined: false, companyName: 'Northwind' });
    render(<InviteAcceptView view={READY} />);

    await userEvent.click(screen.getByRole('button', { name: 'Join Northwind' }));

    await waitFor(() => expect(mockPush).toHaveBeenCalledWith('/dashboard'));
    expect(mockToastSuccess).toHaveBeenCalledWith("You're already in Northwind");
  });

  it('shows the failure inline and stays put', async () => {
    mockAccept.mockResolvedValue({ success: false, error: 'This invite is no longer open.' });
    render(<InviteAcceptView view={READY} />);

    await userEvent.click(screen.getByRole('button', { name: 'Join Northwind' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('This invite is no longer open.');
    expect(mockPush).not.toHaveBeenCalled();
    expect(mockToastSuccess).not.toHaveBeenCalled();
  });

  it('reports a rejected accept and shows the retry copy inline', async () => {
    const failure = new Error('network down');
    mockAccept.mockRejectedValue(failure);
    render(<InviteAcceptView view={READY} />);

    await userEvent.click(screen.getByRole('button', { name: 'Join Northwind' }));

    expect(await screen.findByRole('alert')).toHaveTextContent(
      "We couldn't add you to Northwind. Check your connection and try again."
    );
    expect(mockCapture).toHaveBeenCalledWith(failure);
    expect(mockPush).not.toHaveBeenCalled();
    expect(mockToastSuccess).not.toHaveBeenCalled();
  });

  it('"Not now" goes to the dashboard without accepting', async () => {
    render(<InviteAcceptView view={READY} />);

    await userEvent.click(screen.getByRole('button', { name: 'Not now' }));

    expect(mockPush).toHaveBeenCalledWith('/dashboard');
    expect(mockAccept).not.toHaveBeenCalled();
  });

  it('has no accessibility violations', async () => {
    const { container } = render(<InviteAcceptView view={READY} />);
    expect(await axe(container)).toHaveNoViolations();
  });
});

describe('InviteAcceptView — already', () => {
  it('switches to the team workspace, then goes to the dashboard', async () => {
    render(<InviteAcceptView view={VIEWS.already} />);

    expect(
      screen.getByRole('heading', { name: "You're already on the Northwind team" })
    ).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Continue to Northwind' }));

    await waitFor(() => expect(mockPush).toHaveBeenCalledWith('/dashboard'));
    expect(mockSwitch).toHaveBeenCalledWith('company:c1');
  });

  it('still goes to the dashboard when the switch is refused', async () => {
    mockSwitch.mockResolvedValue({ success: false, error: 'Could not switch workspace.' });
    render(<InviteAcceptView view={VIEWS.already} />);

    await userEvent.click(screen.getByRole('button', { name: 'Continue to Northwind' }));

    await waitFor(() => expect(mockPush).toHaveBeenCalledWith('/dashboard'));
  });
});

describe('InviteAcceptView — already, switch failure', () => {
  it('still goes to the dashboard when the switch throws', async () => {
    const failure = new Error('network down');
    mockSwitch.mockRejectedValue(failure);
    render(<InviteAcceptView view={VIEWS.already} />);

    await userEvent.click(screen.getByRole('button', { name: 'Continue to Northwind' }));

    await waitFor(() => expect(mockPush).toHaveBeenCalledWith('/dashboard'));
    expect(mockCapture).toHaveBeenCalledWith(failure);
  });
});

describe('InviteAcceptView — other', () => {
  it('names only the masked address and the signed-in account', () => {
    const { container } = render(<InviteAcceptView view={VIEWS.other} />);

    expect(
      screen.getByRole('heading', { name: 'This invite is for a different account' })
    ).toBeInTheDocument();
    expect(screen.getByText('d••••@northwind.test')).toBeInTheDocument();
    expect(screen.getByText('sam@elsewhere.test')).toBeInTheDocument();
    expect(container).not.toHaveTextContent(/northwind\b(?!\.test)/i);
  });

  it('signs out and returns to this invite after sign-in', async () => {
    render(<InviteAcceptView view={VIEWS.other} />);

    await userEvent.click(screen.getByRole('button', { name: 'Sign out and switch account' }));

    expect(mockLogout).toHaveBeenCalledWith({ returnTo: `/onboarding/invite/${INVITE_ID}` });
  });

  it('"Back to dashboard" goes to the dashboard', async () => {
    render(<InviteAcceptView view={VIEWS.other} />);

    await userEvent.click(screen.getByRole('button', { name: 'Back to dashboard' }));

    expect(mockPush).toHaveBeenCalledWith('/dashboard');
  });
});

describe('InviteAcceptView — unverified, expired, closed', () => {
  it('unverified asks for a confirmed address and offers only the way back', async () => {
    render(<InviteAcceptView view={VIEWS.unverified} />);

    expect(
      screen.getByRole('heading', { name: 'Confirm your email address first' })
    ).toBeInTheDocument();
    expect(screen.getByText('support@getbalo.com')).toBeInTheDocument();
    expect(screen.getAllByRole('button')).toHaveLength(1);
    await userEvent.click(screen.getByRole('button', { name: 'Back to dashboard' }));
    expect(mockPush).toHaveBeenCalledWith('/dashboard');
  });

  it('expired names the inviter at the company and asks for a new invite', () => {
    render(<InviteAcceptView view={VIEWS.expired} />);

    expect(screen.getByRole('heading', { name: 'This invite has expired' })).toBeInTheDocument();
    expect(screen.getByText('Priya Shah @ Northwind')).toBeInTheDocument();
    expect(
      screen.getByText(/Ask Priya or another Northwind admin to send a new one/)
    ).toBeInTheDocument();
  });

  it('closed names nothing', () => {
    const { container } = render(<InviteAcceptView view={VIEWS.closed} />);

    expect(
      screen.getByRole('heading', { name: 'This invite is no longer open' })
    ).toBeInTheDocument();
    expect(container).not.toHaveTextContent(/northwind/i);
    expect(screen.getAllByRole('button')).toHaveLength(1);
  });

  it.each(['unverified', 'expired', 'closed'] as const)(
    '%s has no accessibility violations',
    async (state) => {
      const { container } = render(<InviteAcceptView view={VIEWS[state]} />);
      expect(await axe(container)).toHaveNoViolations();
    }
  );
});
