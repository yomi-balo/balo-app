import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@/test/utils';

// ── Mocks ───────────────────────────────────────────────────────
// `redirect` throws (mirroring Next's NEXT_REDIRECT control-flow throw) so the target can be
// asserted. The view loader and the client view are stubbed to markers.

const { mockRedirect } = vi.hoisted(() => ({
  mockRedirect: vi.fn((url: string) => {
    throw new Error(`REDIRECT:${url}`);
  }),
}));
vi.mock('next/navigation', () => ({ redirect: mockRedirect }));

const { mockGetCurrentUser } = vi.hoisted(() => ({ mockGetCurrentUser: vi.fn() }));
vi.mock('@/lib/auth/session', () => ({ getCurrentUser: mockGetCurrentUser }));

const { mockLoadView } = vi.hoisted(() => ({ mockLoadView: vi.fn() }));
vi.mock('@/lib/party-invites/accept-view', () => ({ loadInviteAcceptView: mockLoadView }));

const { mockView } = vi.hoisted(() => ({ mockView: vi.fn() }));
vi.mock('../../_components/invite-accept-view', () => ({
  InviteAcceptView: (props: Record<string, unknown>) => {
    mockView(props);
    return <div data-testid="invite-accept-view" />;
  },
}));

vi.mock('@/components/providers/analytics-identify', () => ({ AnalyticsIdentify: () => null }));

import InviteAcceptPage from './page';

const INVITE_ID = '0b8f6c52-6f0d-4a8e-9a43-7a2f3f6f0c11';

function run(inviteId: string) {
  return InviteAcceptPage({ params: Promise.resolve({ inviteId }) });
}

beforeEach(() => {
  vi.clearAllMocks();
  mockGetCurrentUser.mockResolvedValue({
    id: 'user-1',
    email: 'dana@northwind.test',
    onboardingCompleted: true,
  });
  mockLoadView.mockResolvedValue({ state: 'closed' });
});

// ── Tests ───────────────────────────────────────────────────────

describe('InviteAcceptPage', () => {
  it('sends a signed-out visitor to sign in and back here', async () => {
    mockGetCurrentUser.mockResolvedValue(null);

    const returnTo = encodeURIComponent(`/onboarding/invite/${INVITE_ID}`);
    await expect(run(INVITE_ID)).rejects.toThrow(`REDIRECT:/login?returnTo=${returnTo}`);
    expect(mockLoadView).not.toHaveBeenCalled();
  });

  it('sends an account that has not finished onboarding into the wizard', async () => {
    mockGetCurrentUser.mockResolvedValue({ id: 'user-1', onboardingCompleted: false });

    await expect(run(INVITE_ID)).rejects.toThrow('REDIRECT:/onboarding');
    expect(mockLoadView).not.toHaveBeenCalled();
  });

  it('renders closed for a malformed id without reading anything', async () => {
    render(await run('not-a-uuid'));

    expect(mockLoadView).not.toHaveBeenCalled();
    expect(screen.getByTestId('invite-accept-view')).toBeInTheDocument();
    expect(mockView).toHaveBeenCalledWith({ view: { state: 'closed' } });
  });

  it('passes the loaded view through', async () => {
    const view = { state: 'already', companyName: 'Northwind', workspaceKey: 'company:c1' };
    mockLoadView.mockResolvedValue(view);

    render(await run(INVITE_ID));

    expect(mockLoadView).toHaveBeenCalledWith(expect.objectContaining({ id: 'user-1' }), INVITE_ID);
    expect(mockView).toHaveBeenCalledWith({ view });
  });
});
