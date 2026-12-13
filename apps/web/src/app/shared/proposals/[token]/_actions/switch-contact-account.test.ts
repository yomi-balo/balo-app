import { describe, it, expect, vi, beforeEach } from 'vitest';
import { log } from '@/lib/logging';

const mocks = vi.hoisted(() => ({ getSession: vi.fn(), destroy: vi.fn() }));

vi.mock('@/lib/auth/session', () => ({ getSession: mocks.getSession }));

import { switchContactAccount } from './switch-contact-account';

const TOKEN = 'a'.repeat(43);

beforeEach(() => {
  vi.clearAllMocks();
  mocks.getSession.mockResolvedValue({ user: { id: 'user-1' }, destroy: mocks.destroy });
});

describe('switchContactAccount', () => {
  it('destroys the session and returns the standing page for the same action', async () => {
    const result = await switchContactAccount({ token: TOKEN, action: 'changes' });

    expect(mocks.destroy).toHaveBeenCalledTimes(1);
    expect(log.info).toHaveBeenCalledWith('User signed out', {
      userId: 'user-1',
      via: 'proposal_standing_screen',
    });
    expect(result).toEqual({
      ok: true,
      redirectTo: `/shared/proposals/${TOKEN}?continue=changes`,
    });
  });

  it('encodes the token in the returned path', async () => {
    const token = `${'b'.repeat(40)}/?#`;

    const result = await switchContactAccount({ token, action: 'accept' });

    expect(result).toEqual({
      ok: true,
      redirectTo: `/shared/proposals/${encodeURIComponent(token)}?continue=accept`,
    });
  });

  it.each([
    ['a short token', { token: 'x', action: 'accept' }],
    ['an unknown action', { token: TOKEN, action: 'delete' }],
  ])('refuses %s without touching the session', async (_label, input) => {
    const result = await switchContactAccount(
      input as unknown as Parameters<typeof switchContactAccount>[0]
    );

    expect(result).toMatchObject({ ok: false, error: 'validation' });
    expect(mocks.getSession).not.toHaveBeenCalled();
  });

  it('logs and refuses when the session cannot be destroyed', async () => {
    mocks.getSession.mockRejectedValue(new Error('cookie store down'));

    expect(await switchContactAccount({ token: TOKEN, action: 'accept' })).toMatchObject({
      ok: false,
      error: 'failed',
    });
    expect(log.error).toHaveBeenCalledWith(
      'Contact account switch failed',
      expect.objectContaining({ error: 'cookie store down' })
    );
  });
});
