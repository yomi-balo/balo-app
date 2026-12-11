import { describe, it, expect, vi, beforeEach } from 'vitest';
import { log } from '@/lib/logging';

const mocks = vi.hoisted(() => ({
  requireUser: vi.fn(),
  accept: vi.fn(),
  switchWorkspace: vi.fn(),
  revalidatePath: vi.fn(),
}));

vi.mock('@/lib/auth/session', () => ({ requireOnboardedUser: () => mocks.requireUser() }));
vi.mock('@/lib/party-invites/accept-company-invite', () => ({
  acceptCompanyInvite: (...a: unknown[]) => mocks.accept(...a),
}));
vi.mock('@/lib/workspaces/switch-workspace', () => ({
  switchWorkspace: (...a: unknown[]) => mocks.switchWorkspace(...a),
}));
vi.mock('next/cache', () => ({ revalidatePath: (...a: unknown[]) => mocks.revalidatePath(...a) }));

import { acceptPartyInvite } from './accept-party-invite';

const USER = { id: '11111111-1111-4111-8111-111111111111' };
const COMPANY_ID = '22222222-2222-4222-8222-222222222222';
const INVITE_ID = '33333333-3333-4333-8333-333333333333';

beforeEach(() => {
  vi.clearAllMocks();
  mocks.requireUser.mockResolvedValue(USER);
  mocks.accept.mockResolvedValue({
    ok: true,
    joined: true,
    companyId: COMPANY_ID,
    companyName: 'Northwind',
  });
  mocks.switchWorkspace.mockResolvedValue({ ok: true, changed: true });
});

describe('acceptPartyInvite', () => {
  it('refuses a signed-out caller', async () => {
    mocks.requireUser.mockRejectedValue(new Error('no session'));
    expect(await acceptPartyInvite({ inviteId: INVITE_ID })).toEqual({
      success: false,
      error: 'You must be signed in to do this.',
    });
    expect(mocks.accept).not.toHaveBeenCalled();
  });

  it('rejects a non-uuid id', async () => {
    expect(await acceptPartyInvite({ inviteId: 'nope' })).toEqual({
      success: false,
      error: 'Invalid request.',
    });
    expect(mocks.accept).not.toHaveBeenCalled();
  });

  it('accepts through the shared core from the accept screen, then lands in the team workspace', async () => {
    expect(await acceptPartyInvite({ inviteId: INVITE_ID })).toEqual({
      success: true,
      joined: true,
      companyName: 'Northwind',
    });

    expect(mocks.accept).toHaveBeenCalledWith(USER, INVITE_ID, 'accept_screen');
    expect(mocks.switchWorkspace).toHaveBeenCalledWith(
      USER,
      `company:${COMPANY_ID}`,
      'invite_accepted'
    );
    expect(mocks.revalidatePath).toHaveBeenCalledWith('/', 'layout');
  });

  it('also switches for someone who was already on the team', async () => {
    mocks.accept.mockResolvedValue({
      ok: true,
      joined: false,
      companyId: COMPANY_ID,
      companyName: 'Northwind',
    });

    expect(await acceptPartyInvite({ inviteId: INVITE_ID })).toEqual({
      success: true,
      joined: false,
      companyName: 'Northwind',
    });
    expect(mocks.switchWorkspace).toHaveBeenCalledTimes(1);
  });

  it('a refused accept returns its copy and does not switch or revalidate', async () => {
    mocks.accept.mockResolvedValue({ ok: false, error: 'This invite has expired.' });

    expect(await acceptPartyInvite({ inviteId: INVITE_ID })).toEqual({
      success: false,
      error: 'This invite has expired.',
    });
    expect(mocks.switchWorkspace).not.toHaveBeenCalled();
    expect(mocks.revalidatePath).not.toHaveBeenCalled();
  });

  it('still succeeds, with a warning, when the switch is refused', async () => {
    mocks.switchWorkspace.mockResolvedValue({ ok: false, reason: 'not_eligible' });

    expect(await acceptPartyInvite({ inviteId: INVITE_ID })).toEqual({
      success: true,
      joined: true,
      companyName: 'Northwind',
    });
    expect(log.warn).toHaveBeenCalledWith(
      'Workspace switch after invite accept was refused',
      expect.objectContaining({ reason: 'not_eligible', companyId: COMPANY_ID })
    );
    expect(mocks.revalidatePath).toHaveBeenCalledWith('/', 'layout');
  });

  it('still succeeds, with a warning, when the switch throws', async () => {
    mocks.switchWorkspace.mockRejectedValue(new Error('db blip'));

    expect(await acceptPartyInvite({ inviteId: INVITE_ID })).toEqual({
      success: true,
      joined: true,
      companyName: 'Northwind',
    });
    expect(log.warn).toHaveBeenCalledWith(
      'Workspace switch after invite accept failed',
      expect.objectContaining({ error: 'db blip' })
    );
  });
});
