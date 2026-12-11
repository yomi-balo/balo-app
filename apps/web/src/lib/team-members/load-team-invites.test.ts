import { describe, it, expect, vi, beforeEach } from 'vitest';
import { log } from '@/lib/logging';

const mocks = vi.hoisted(() => ({ loadEligibility: vi.fn(), listWaiting: vi.fn() }));

vi.mock('@balo/db', () => ({
  partyInvitesRepository: { listWaitingForParty: mocks.listWaiting },
}));
vi.mock('@/lib/party-invites/eligibility', () => ({
  loadInviteEligibility: mocks.loadEligibility,
}));

import { loadTeamInvites } from './load-team-invites';

const PARTY_ID = '11111111-1111-4111-8111-111111111111';
const SENT = new Date(Date.now() - 2 * 86_400_000);

function row(over: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: 'invite-1',
    email: 'dana@northwind.com',
    invitedByUserId: 'u-1',
    inviterFirstName: 'Riley',
    inviterLastName: 'Chen',
    lastSentAt: SENT,
    createdAt: new Date(Date.now() - 9 * 86_400_000),
    expiresAt: new Date(Date.now() + 86_400_000),
    ...over,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.loadEligibility.mockResolvedValue({
    eligible: true,
    domains: ['northwind.com'],
    joinMode: 'auto',
  });
  mocks.listWaiting.mockResolvedValue([row()]);
});

describe('loadTeamInvites', () => {
  it('is null with no reads at all for a viewer who cannot manage', async () => {
    expect(await loadTeamInvites('company', PARTY_ID, false)).toBeNull();
    expect(mocks.loadEligibility).not.toHaveBeenCalled();
    expect(mocks.listWaiting).not.toHaveBeenCalled();
  });

  it('is null for a party that may not invite, without reading its invites', async () => {
    mocks.loadEligibility.mockResolvedValue({ eligible: false });

    expect(await loadTeamInvites('company', PARTY_ID, true)).toBeNull();
    expect(mocks.listWaiting).not.toHaveBeenCalled();
  });

  it('is null, and logs an error, when the eligibility read fails', async () => {
    mocks.loadEligibility.mockRejectedValue(new Error('db down'));

    expect(await loadTeamInvites('agency', PARTY_ID, true)).toBeNull();
    expect(log.error).toHaveBeenCalledWith(
      'Failed to read invite eligibility',
      expect.objectContaining({ partyType: 'agency', partyId: PARTY_ID, error: 'db down' })
    );
  });

  it('maps waiting invites: inviter name, and the latest send as sentAt', async () => {
    expect(await loadTeamInvites('company', PARTY_ID, true)).toEqual({
      domains: ['northwind.com'],
      waiting: [
        { id: 'invite-1', email: 'dana@northwind.com', invitedByName: 'Riley Chen', sentAt: SENT },
      ],
    });
    expect(mocks.listWaiting).toHaveBeenCalledWith('company', PARTY_ID);
  });

  it('names a missing inviter "A teammate"', async () => {
    mocks.listWaiting.mockResolvedValue([row({ inviterFirstName: null, inviterLastName: null })]);

    const result = await loadTeamInvites('company', PARTY_ID, true);

    expect(result?.waiting?.[0]?.invitedByName).toBe('A teammate');
  });

  it('keeps the controls with an empty list when nothing is waiting', async () => {
    mocks.listWaiting.mockResolvedValue([]);
    expect(await loadTeamInvites('company', PARTY_ID, true)).toEqual({
      domains: ['northwind.com'],
      waiting: [],
    });
  });

  it('keeps the controls with waiting: null, and logs an error, when the list read fails', async () => {
    mocks.listWaiting.mockRejectedValue(new Error('db down'));

    expect(await loadTeamInvites('company', PARTY_ID, true)).toEqual({
      domains: ['northwind.com'],
      waiting: null,
    });
    expect(log.error).toHaveBeenCalledWith(
      'Failed to load waiting party invites',
      expect.objectContaining({ partyId: PARTY_ID, error: 'db down' })
    );
  });
});
