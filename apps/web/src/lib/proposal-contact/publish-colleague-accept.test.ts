import { describe, it, expect, vi, beforeEach } from 'vitest';
import { log } from '@/lib/logging';

const mocks = vi.hoisted(() => ({
  findLink: vi.fn(),
  findByEmail: vi.fn(),
  getMemberRole: vi.fn(),
  claimable: vi.fn(),
  publish: vi.fn(),
}));

vi.mock('@balo/db', () => ({
  proposalShareLinksRepository: { findLiveContactLink: mocks.findLink },
  usersRepository: { findByEmail: mocks.findByEmail },
  partyMembershipsRepository: { getMemberRole: mocks.getMemberRole },
}));
vi.mock('@/lib/party-invites/claimable-contact-invite', () => ({
  findClaimableContactInvite: mocks.claimable,
}));
vi.mock('@/lib/notifications/publish', () => ({
  publishNotificationEventNow: (...a: unknown[]) => mocks.publish(...a),
}));

import { publishColleagueAcceptBestEffort } from './publish-colleague-accept';

const COMPANY_ID = 'company-1';
const PROPOSAL_ID = 'proposal-1';

function input(
  over: { email?: string; baloOwnerUserId?: string | null; companyName?: string | null } = {}
): Parameters<typeof publishColleagueAcceptBestEffort>[0] {
  const request = {
    id: 'request-1',
    companyId: COMPANY_ID,
    title: 'CPQ rollout',
    company: over.companyName === null ? null : { name: over.companyName ?? 'Northwind' },
    baloOwnerUserId: over.baloOwnerUserId === undefined ? 'balo-owner' : over.baloOwnerUserId,
  };
  const relationship = {
    id: 'rel-1',
    expertProfile: { user: { firstName: 'Priya', lastName: 'Shah' } },
  };
  return {
    acceptor: { id: 'user-sam', email: over.email ?? 'sam@northwind.io' },
    acceptorName: 'Sam Lee',
    request,
    relationship,
    proposal: { id: PROPOSAL_ID },
  } as unknown as Parameters<typeof publishColleagueAcceptBestEffort>[0];
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.findLink.mockResolvedValue({
    recipientEmail: 'dana@gmail.com',
    recipientFirstName: 'Dana',
  });
  mocks.claimable.mockResolvedValue(null);
  mocks.findByEmail.mockResolvedValue(undefined);
  mocks.getMemberRole.mockResolvedValue(undefined);
  mocks.publish.mockResolvedValue(undefined);
});

describe('publishColleagueAcceptBestEffort', () => {
  it('does nothing when the relationship has no live contact link', async () => {
    mocks.findLink.mockResolvedValue(undefined);

    await publishColleagueAcceptBestEffort(input());

    expect(mocks.publish).not.toHaveBeenCalled();
  });

  it.each(['dana@gmail.com', 'DANA@Gmail.com'])(
    'does nothing when the contact (%s) accepted',
    async (email) => {
      await publishColleagueAcceptBestEffort(input({ email }));

      expect(mocks.publish).not.toHaveBeenCalled();
      expect(mocks.claimable).not.toHaveBeenCalled();
    }
  );

  it('emails the contact while an owner invite is still unclaimed', async () => {
    mocks.claimable.mockResolvedValue({ invite: { id: 'invite-1' } });

    await publishColleagueAcceptBestEffort(input());

    expect(mocks.claimable).toHaveBeenCalledWith('dana@gmail.com', expect.any(Date), {
      companyId: COMPANY_ID,
    });
    expect(mocks.findByEmail).not.toHaveBeenCalled();
    expect(mocks.publish).toHaveBeenCalledWith('proposal.accepted_by_colleague', {
      correlationId: PROPOSAL_ID,
      projectRequestId: 'request-1',
      relationshipId: 'rel-1',
      proposalTitle: 'CPQ rollout',
      companyName: 'Northwind',
      expertName: 'Priya Shah',
      acceptorName: 'Sam Lee',
      contactFirstName: 'Dana',
      recipientEmail: 'dana@gmail.com',
      recipientUserId: 'balo-owner',
    });
  });

  it('emails the contact when they have no account', async () => {
    await publishColleagueAcceptBestEffort(input());

    expect(mocks.publish).toHaveBeenCalledWith(
      'proposal.accepted_by_colleague',
      expect.objectContaining({ recipientEmail: 'dana@gmail.com' })
    );
    const payload = mocks.publish.mock.calls[0]?.[1] as Record<string, unknown>;
    expect(payload).not.toHaveProperty('ownerUserId');
  });

  it('emails the contact when their account is not a member of the company', async () => {
    mocks.findByEmail.mockResolvedValue({ id: 'user-dana' });

    await publishColleagueAcceptBestEffort(input());

    expect(mocks.getMemberRole).toHaveBeenCalledWith('company', COMPANY_ID, 'user-dana');
    const payload = mocks.publish.mock.calls[0]?.[1] as Record<string, unknown>;
    expect(payload).toMatchObject({ recipientEmail: 'dana@gmail.com' });
    expect(payload).not.toHaveProperty('ownerUserId');
  });

  it('tells the contact in-app, with no email address, once they hold the company', async () => {
    mocks.findByEmail.mockResolvedValue({ id: 'user-dana' });
    mocks.getMemberRole.mockResolvedValue('owner');

    await publishColleagueAcceptBestEffort(input());

    const payload = mocks.publish.mock.calls[0]?.[1] as Record<string, unknown>;
    expect(payload).toMatchObject({ ownerUserId: 'user-dana' });
    expect(payload).not.toHaveProperty('recipientEmail');
  });

  it('omits the Balo owner when the request has none', async () => {
    await publishColleagueAcceptBestEffort(input({ baloOwnerUserId: null }));

    const payload = mocks.publish.mock.calls[0]?.[1] as Record<string, unknown>;
    expect(payload).not.toHaveProperty('recipientUserId');
  });

  it('falls back on neutral wording when the names are missing', async () => {
    mocks.findLink.mockResolvedValue({
      recipientEmail: 'dana@gmail.com',
      recipientFirstName: null,
    });

    await publishColleagueAcceptBestEffort(input({ companyName: null }));

    expect(mocks.publish).toHaveBeenCalledWith(
      'proposal.accepted_by_colleague',
      expect.objectContaining({ contactFirstName: 'there', companyName: 'their company' })
    );
  });

  it('logs a warning and never throws when a read fails', async () => {
    mocks.findLink.mockRejectedValue(new Error('db down'));

    await expect(publishColleagueAcceptBestEffort(input())).resolves.toBeUndefined();

    expect(log.warn).toHaveBeenCalledWith(
      'Colleague accept notification failed',
      expect.objectContaining({ proposalId: PROPOSAL_ID, error: 'db down' })
    );
    expect(mocks.publish).not.toHaveBeenCalled();
  });
});
