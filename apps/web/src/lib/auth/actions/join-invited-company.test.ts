import { describe, it, expect, vi, beforeEach } from 'vitest';
import { log } from '@/lib/logging';

const mocks = vi.hoisted(() => ({
  usersUpdate: vi.fn(),
  findForSessionSync: vi.fn(),
  accept: vi.fn(),
  switchWorkspace: vi.fn(),
  save: vi.fn(),
}));

vi.mock('@balo/db', () => ({
  usersRepository: { update: mocks.usersUpdate, findForSessionSync: mocks.findForSessionSync },
}));

// `readLiveUserRow` is `React.cache()`'d; a unit test has no request scope, so pass it through.
vi.mock('react', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react')>();
  return { ...actual, cache: <T>(fn: T): T => fn };
});
vi.mock('@/lib/analytics/server', () => ({
  trackServerAndFlush: vi.fn(),
  AUTH_SERVER_EVENTS: { SESSION_INVALIDATED: 'auth_session_invalidated' },
}));
vi.mock('@/lib/party-invites/accept-company-invite', () => ({
  acceptCompanyInvite: (...a: unknown[]) => mocks.accept(...a),
}));
vi.mock('@/lib/workspaces/switch-workspace', () => ({
  switchWorkspace: (...a: unknown[]) => mocks.switchWorkspace(...a),
}));

let mockSessionObj: Record<string, unknown>;
vi.mock('@/lib/auth/session', () => ({
  getSession: vi.fn(() => Promise.resolve(mockSessionObj)),
}));

import { joinInvitedCompanyAction } from './join-invited-company';

const INVITE_ID = '33333333-3333-4333-8333-333333333333';
const COMPANY_ID = '22222222-2222-4222-8222-222222222222';
const LIVE_ROW = { status: 'active', deletedAt: null };
const SUSPENDED_ROW = { status: 'suspended', deletedAt: null };

function sessionUser(): Record<string, unknown> {
  return {
    id: 'user-1',
    email: 'dana@northwind.com',
    activeMode: 'expert',
    onboardingCompleted: false,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  mockSessionObj = { user: sessionUser(), save: mocks.save };
  mocks.findForSessionSync.mockResolvedValue(LIVE_ROW);
  mocks.accept.mockResolvedValue({
    ok: true,
    joined: true,
    companyId: COMPANY_ID,
    companyName: 'Northwind',
  });
  mocks.usersUpdate.mockResolvedValue({});
  mocks.switchWorkspace.mockResolvedValue({ ok: true, changed: true });
  mocks.save.mockResolvedValue(undefined);
});

describe('joinInvitedCompanyAction — gates', () => {
  it('refuses a caller with no session, paying no liveness read', async () => {
    mockSessionObj = { save: mocks.save };

    expect(await joinInvitedCompanyAction(INVITE_ID)).toEqual({
      success: false,
      error: 'Your session ended. Sign in again to join.',
    });
    expect(mocks.findForSessionSync).not.toHaveBeenCalled();
    expect(mocks.accept).not.toHaveBeenCalled();
  });

  it('⚠ refuses a SUSPENDED account before accepting or writing anything', async () => {
    mocks.findForSessionSync.mockResolvedValue(SUSPENDED_ROW);

    expect(await joinInvitedCompanyAction(INVITE_ID)).toEqual({
      success: false,
      error: 'Your session ended. Sign in again to join.',
    });
    expect(mocks.accept).not.toHaveBeenCalled();
    expect(mocks.usersUpdate).not.toHaveBeenCalled();
  });

  it('refuses an already-onboarded user', async () => {
    mockSessionObj = { user: { ...sessionUser(), onboardingCompleted: true }, save: mocks.save };

    expect(await joinInvitedCompanyAction(INVITE_ID)).toEqual({
      success: false,
      error: "You've already finished setting up. Open the invite link from your email to join.",
    });
    expect(mocks.accept).not.toHaveBeenCalled();
    expect(mocks.usersUpdate).not.toHaveBeenCalled();
  });

  it('rejects a non-uuid invite id', async () => {
    expect(await joinInvitedCompanyAction('nope')).toEqual({
      success: false,
      error: "That invite link isn't valid. Open it again from your email.",
    });
    expect(mocks.accept).not.toHaveBeenCalled();
  });

  it('returns the refusal copy and completes nothing when the invite cannot be accepted', async () => {
    mocks.accept.mockResolvedValue({ ok: false, error: 'This invite has expired.' });

    expect(await joinInvitedCompanyAction(INVITE_ID)).toEqual({
      success: false,
      error: 'This invite has expired.',
    });
    expect(mocks.usersUpdate).not.toHaveBeenCalled();
    expect(mocks.switchWorkspace).not.toHaveBeenCalled();
    expect(mocks.save).not.toHaveBeenCalled();
  });
});

describe('joinInvitedCompanyAction — a join', () => {
  it('accepts from the onboarding path, completes onboarding in client mode and lands on the dashboard', async () => {
    const result = await joinInvitedCompanyAction(INVITE_ID);

    expect(result).toEqual({
      success: true,
      data: { redirectTo: '/dashboard', companyName: 'Northwind' },
    });
    expect(mocks.accept).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'user-1' }),
      INVITE_ID,
      'onboarding'
    );
    expect(mocks.usersUpdate).toHaveBeenCalledWith('user-1', {
      activeMode: 'client',
      onboardingCompleted: true,
    });
  });

  it('patches the session and hands that same session to the switch, so one save carries both', async () => {
    await joinInvitedCompanyAction(INVITE_ID);

    const user = (mockSessionObj as { user: Record<string, unknown> }).user;
    expect(user.activeMode).toBe('client');
    expect(user.onboardingCompleted).toBe(true);
    expect(mocks.switchWorkspace).toHaveBeenCalledWith(
      user,
      `company:${COMPANY_ID}`,
      'invite_accepted',
      mockSessionObj
    );
    expect(mocks.save).not.toHaveBeenCalled();
  });

  it('saves the session itself when the switch is a no-op', async () => {
    mocks.switchWorkspace.mockResolvedValue({ ok: true, changed: false });

    await joinInvitedCompanyAction(INVITE_ID);

    expect(mocks.save).toHaveBeenCalledTimes(1);
  });

  it('saves the session itself, and warns, when the switch is refused', async () => {
    mocks.switchWorkspace.mockResolvedValue({ ok: false, reason: 'not_eligible' });

    const result = await joinInvitedCompanyAction(INVITE_ID);

    expect(result.success).toBe(true);
    expect(mocks.save).toHaveBeenCalledTimes(1);
    expect(log.warn).toHaveBeenCalledWith(
      'Workspace switch after invited join was refused',
      expect.objectContaining({ reason: 'not_eligible', companyId: COMPANY_ID })
    );
  });

  it('completes onboarding for someone the accept found already on the team', async () => {
    mocks.accept.mockResolvedValue({
      ok: true,
      joined: false,
      companyId: COMPANY_ID,
      companyName: 'Northwind',
    });

    const result = await joinInvitedCompanyAction(INVITE_ID);

    expect(result.success).toBe(true);
    expect(mocks.usersUpdate).toHaveBeenCalledTimes(1);
  });

  it('fails closed with retry copy, and logs an error, when a write throws', async () => {
    mocks.usersUpdate.mockRejectedValue(new Error('db down'));

    expect(await joinInvitedCompanyAction(INVITE_ID)).toEqual({
      success: false,
      error: "We couldn't add you to that team just now. Please try again.",
    });
    expect(log.error).toHaveBeenCalledWith(
      'Failed to join invited company',
      expect.objectContaining({ userId: 'user-1', error: 'db down' })
    );
    expect(mocks.switchWorkspace).not.toHaveBeenCalled();
  });
});
