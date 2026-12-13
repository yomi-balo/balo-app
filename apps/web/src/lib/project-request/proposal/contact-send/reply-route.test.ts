import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const mocks = vi.hoisted(() => ({
  create: vi.fn(),
  logError: vi.fn(),
}));

vi.mock('@balo/db', () => ({ emailReplyRoutesRepository: { create: mocks.create } }));
vi.mock('@/lib/logging', () => ({ log: { error: mocks.logError } }));

import { hashReplyRouteToken, extractReplyRouteToken } from '@balo/shared/inbound-email';
import { inboundReplyDomain, mintReplyAddress } from './reply-route';

const INPUT = { projectRequestId: 'req-1', proposalShareLinkId: 'link-1', createdByUserId: 'u-1' };

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv('INBOUND_EMAIL_DOMAIN', 'Reply.Getbalo.com');
  mocks.create.mockResolvedValue({ id: 'route-1' });
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('inboundReplyDomain', () => {
  it('trims and lowercases the configured domain', () => {
    vi.stubEnv('INBOUND_EMAIL_DOMAIN', '  Reply.Getbalo.com ');
    expect(inboundReplyDomain()).toBe('reply.getbalo.com');
  });

  it.each([undefined, '', '   '])('is null when the variable is %j', (value) => {
    if (value === undefined) vi.unstubAllEnvs();
    else vi.stubEnv('INBOUND_EMAIL_DOMAIN', value);
    expect(inboundReplyDomain()).toBeNull();
  });
});

describe('mintReplyAddress', () => {
  it('returns null without touching the database while the domain is unset', async () => {
    vi.stubEnv('INBOUND_EMAIL_DOMAIN', '');

    await expect(mintReplyAddress(INPUT)).resolves.toBeNull();
    expect(mocks.create).not.toHaveBeenCalled();
  });

  it('stores only the token hash and returns the matching address', async () => {
    const address = await mintReplyAddress(INPUT);

    const token = extractReplyRouteToken(address ?? '', 'reply.getbalo.com');
    expect(token).not.toBeNull();
    expect(mocks.create).toHaveBeenCalledWith({
      projectRequestId: 'req-1',
      proposalShareLinkId: 'link-1',
      createdByUserId: 'u-1',
      tokenHash: hashReplyRouteToken(token ?? ''),
    });
    expect(JSON.stringify(mocks.create.mock.calls)).not.toContain(token);
  });

  it('mints a different address on every call', async () => {
    const first = await mintReplyAddress(INPUT);
    const second = await mintReplyAddress(INPUT);

    expect(first).not.toBe(second);
  });

  it('passes a null creator through (the contact link refresh)', async () => {
    await mintReplyAddress({ ...INPUT, createdByUserId: null });

    expect(mocks.create).toHaveBeenCalledWith(expect.objectContaining({ createdByUserId: null }));
  });

  it('falls back to null and logs without the address when the insert throws', async () => {
    mocks.create.mockRejectedValue(new Error('db down'));

    await expect(mintReplyAddress(INPUT)).resolves.toBeNull();
    expect(mocks.logError).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({ projectRequestId: 'req-1', error: 'db down' })
    );
    expect(JSON.stringify(mocks.logError.mock.calls)).not.toContain('r+');
  });
});
