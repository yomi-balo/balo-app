import { describe, it, expect, vi, beforeEach } from 'vitest';

const mocks = vi.hoisted(() => ({
  findLive: vi.fn(),
  findCurrent: vi.fn(),
  findRelationship: vi.fn(),
  findRequest: vi.fn(),
}));

vi.mock('@balo/db', () => ({
  proposalShareLinksRepository: { findLiveByTokenHash: mocks.findLive },
  proposalsRepository: { findCurrentByRelationship: mocks.findCurrent },
  requestExpertRelationshipsRepository: { findById: mocks.findRelationship },
  projectRequestsRepository: { findByIdWithRelations: mocks.findRequest },
}));

import { contactRequestIp, hashContactToken, resolveLiveContactLink } from './resolve-contact-link';

const TOKEN = 'a'.repeat(43);
const REL_ID = 'rel-1';

function link(over: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: 'link-1',
    relationshipId: REL_ID,
    isContactLink: true,
    tokenHash: hashContactToken(TOKEN),
    ...over,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.findLive.mockResolvedValue(link());
  mocks.findCurrent.mockResolvedValue({ id: 'prop-1', status: 'submitted' });
  mocks.findRelationship.mockResolvedValue({ id: REL_ID, projectRequestId: 'req-1' });
  mocks.findRequest.mockResolvedValue({ id: 'req-1', relationships: [{ id: REL_ID }] });
});

describe('resolveLiveContactLink', () => {
  it('resolves a live contact link with its request, relationship and proposal', async () => {
    const result = await resolveLiveContactLink(TOKEN);

    expect(result).toMatchObject({
      link: { id: 'link-1' },
      request: { id: 'req-1' },
      relationship: { id: REL_ID },
      proposal: { id: 'prop-1' },
    });
    expect(mocks.findLive).toHaveBeenCalledWith(hashContactToken(TOKEN));
  });

  it('is null for an unknown or inactive link', async () => {
    mocks.findLive.mockResolvedValue(undefined);
    expect(await resolveLiveContactLink(TOKEN)).toBeNull();
  });

  it('is null for a colleague link', async () => {
    mocks.findLive.mockResolvedValue(link({ isContactLink: false }));
    expect(await resolveLiveContactLink(TOKEN)).toBeNull();
    expect(mocks.findCurrent).not.toHaveBeenCalled();
  });

  it('is null when the stored hash does not match the presented token', async () => {
    mocks.findLive.mockResolvedValue(link({ tokenHash: 'f'.repeat(64) }));
    expect(await resolveLiveContactLink(TOKEN)).toBeNull();
  });

  it.each([
    ['no current proposal', undefined],
    ['a draft proposal', { id: 'prop-1', status: 'draft' }],
  ])('is null for %s', async (_label, proposal) => {
    mocks.findCurrent.mockResolvedValue(proposal);
    expect(await resolveLiveContactLink(TOKEN)).toBeNull();
  });

  it('resolves a withdrawn or accepted proposal (the page shows its banner)', async () => {
    mocks.findCurrent.mockResolvedValue({ id: 'prop-1', status: 'withdrawn' });
    expect(await resolveLiveContactLink(TOKEN)).not.toBeNull();
  });

  it('is null when the relationship row is gone', async () => {
    mocks.findRelationship.mockResolvedValue(undefined);
    expect(await resolveLiveContactLink(TOKEN)).toBeNull();
  });

  it('is null when the request is gone or no longer lists the relationship', async () => {
    mocks.findRequest.mockResolvedValue(null);
    expect(await resolveLiveContactLink(TOKEN)).toBeNull();
    mocks.findRequest.mockResolvedValue({ id: 'req-1', relationships: [] });
    expect(await resolveLiveContactLink(TOKEN)).toBeNull();
  });
});

describe('hashContactToken', () => {
  it('is the SHA-256 hex of the token', () => {
    expect(hashContactToken('abc')).toBe(
      'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad'
    );
  });
});

describe('contactRequestIp', () => {
  const headers = (map: Record<string, string>): Pick<Headers, 'get'> => ({
    get: (name: string) => map[name] ?? null,
  });

  it('takes the first forwarded address', () => {
    expect(contactRequestIp(headers({ 'x-forwarded-for': '1.2.3.4, 5.6.7.8' }))).toBe('1.2.3.4');
  });

  it('falls back to x-real-ip, then unknown', () => {
    expect(contactRequestIp(headers({ 'x-real-ip': '9.9.9.9' }))).toBe('9.9.9.9');
    expect(contactRequestIp(headers({ 'x-forwarded-for': ' ' }))).toBe('unknown');
  });
});
