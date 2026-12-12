import { describe, it, expect, vi, beforeEach } from 'vitest';
import { log } from '@/lib/logging';

const mocks = vi.hoisted(() => ({
  findRefreshable: vi.fn(),
  refresh: vi.fn(),
  revoke: vi.fn(),
  findCurrent: vi.fn(),
  findRelationship: vi.fn(),
  findRequest: vi.fn(),
  findUser: vi.fn(),
  mayReceive: vi.fn(),
  prepare: vi.fn(),
  publish: vi.fn(),
  track: vi.fn(),
  limit: vi.fn(),
}));

vi.mock('next/headers', () => ({ headers: () => Promise.resolve({ get: () => null }) }));
vi.mock('@balo/db', () => ({
  projectRequestsRepository: { findByIdWithRelations: mocks.findRequest },
  proposalContactSendsRepository: { refreshContactLink: mocks.refresh },
  proposalShareLinksRepository: {
    findRefreshableContactLink: mocks.findRefreshable,
    revoke: mocks.revoke,
  },
  proposalsRepository: { findCurrentByRelationship: mocks.findCurrent },
  requestExpertRelationshipsRepository: { findById: mocks.findRelationship },
  usersRepository: { findById: mocks.findUser },
}));
vi.mock('@/lib/authz/send-proposal-to-client', () => ({
  userMayReceiveContactAlerts: mocks.mayReceive,
}));
vi.mock('@/lib/analytics/server', () => ({
  trackServerAndFlush: (...a: unknown[]) => mocks.track(...a),
  PROPOSAL_SHARING_SERVER_EVENTS: { CONTACT_LINK_REFRESHED: 'proposal_contact_link_refreshed' },
}));
vi.mock('@/lib/proposal-contact/contact-rate-limit', () => ({
  contactLimitExceeded: mocks.limit,
  contactSubjectId: (value: string) => `subject:${value}`,
}));
vi.mock('@/lib/project-request/proposal/contact-send/publish-contact-email', () => ({
  prepareContactProposalEmail: mocks.prepare,
  publishContactProposalEmail: mocks.publish,
}));

import { requestFreshContactLink } from './refresh-contact-link';

const TOKEN = 'a'.repeat(43);
const REL_ID = 'rel-1';
const OWNER = { id: 'owner-1', firstName: 'Riley', lastName: 'Chen', email: 'riley@getbalo.com' };
const CREATOR = { id: 'creator-1', firstName: 'Sam', lastName: 'Ng', email: 'sam@getbalo.com' };
const REFRESHABLE = {
  presentedLinkId: 'old-link',
  relationshipId: REL_ID,
  recipientEmail: 'dana@gmail.com',
  recipientFirstName: 'Dana',
  createdByUserId: 'creator-1',
  pdfAttached: true,
};
const PREPARED = { attachments: [], clientDoc: {}, expertOrgName: null };

beforeEach(() => {
  vi.clearAllMocks();
  mocks.limit.mockResolvedValue(false);
  mocks.findRefreshable.mockResolvedValue(REFRESHABLE);
  mocks.findCurrent.mockResolvedValue({ id: 'prop-1', status: 'submitted' });
  mocks.findRelationship.mockResolvedValue({ id: REL_ID, projectRequestId: 'req-1' });
  mocks.findRequest.mockResolvedValue({
    id: 'req-1',
    baloOwnerUserId: 'owner-1',
    relationships: [{ id: REL_ID }],
  });
  mocks.mayReceive.mockResolvedValue(true);
  mocks.findUser.mockImplementation((id: string) =>
    Promise.resolve(id === 'owner-1' ? OWNER : CREATOR)
  );
  mocks.prepare.mockResolvedValue(PREPARED);
  mocks.refresh.mockResolvedValue({
    outcome: 'refreshed',
    link: { id: 'new-link', noteHtml: '<p>Note</p>' },
    projectRequestId: 'req-1',
    companyId: 'co-1',
  });
  mocks.publish.mockResolvedValue(undefined);
  mocks.revoke.mockResolvedValue(undefined);
});

describe('requestFreshContactLink', () => {
  it('re-issues the link and emails the bound address, returning only the masked address', async () => {
    const result = await requestFreshContactLink({ token: TOKEN });

    expect(result).toEqual({ ok: true, maskedEmail: 'd••••••@gmail.com' });
    expect(mocks.refresh).toHaveBeenCalledWith({
      presentedLinkId: 'old-link',
      tokenHash: expect.stringMatching(/^[0-9a-f]{64}$/),
      pdfAttached: true,
    });
    expect(mocks.publish).toHaveBeenCalledWith(
      expect.objectContaining({
        prepared: PREPARED,
        owner: OWNER,
        linkId: 'new-link',
        recipientEmail: 'dana@gmail.com',
        contactFirstName: 'Dana',
        noteHtml: '<p>Note</p>',
        rawToken: expect.any(String),
      })
    );
  });

  it('has no address input: the email goes to the lapsed row address whatever else is passed', async () => {
    await requestFreshContactLink({
      token: TOKEN,
      email: 'attacker@evil.example',
    } as unknown as { token: string });

    expect(mocks.publish).toHaveBeenCalledWith(
      expect.objectContaining({ recipientEmail: 'dana@gmail.com' })
    );
  });

  it('stores only the hash of the new token, and the emailed token hashes to it', async () => {
    await requestFreshContactLink({ token: TOKEN });

    const { createHash } = await import('node:crypto');
    const { tokenHash } = mocks.refresh.mock.calls[0]?.[0] as { tokenHash: string };
    const { rawToken } = mocks.publish.mock.calls[0]?.[0] as { rawToken: string };
    expect(createHash('sha256').update(rawToken).digest('hex')).toBe(tokenHash);
    expect(rawToken).not.toBe(TOKEN);
  });

  it('names the creator as sender when the Balo owner is no longer live staff', async () => {
    mocks.mayReceive.mockResolvedValue(false);

    await requestFreshContactLink({ token: TOKEN });

    expect(mocks.publish).toHaveBeenCalledWith(expect.objectContaining({ owner: CREATOR }));
  });

  it('names the creator as sender when the request has no owner', async () => {
    mocks.findRequest.mockResolvedValue({
      id: 'req-1',
      baloOwnerUserId: null,
      relationships: [{ id: REL_ID }],
    });

    await requestFreshContactLink({ token: TOKEN });

    expect(mocks.mayReceive).not.toHaveBeenCalled();
    expect(mocks.publish).toHaveBeenCalledWith(expect.objectContaining({ owner: CREATOR }));
  });

  it('greets a contact with no stored first name generically', async () => {
    mocks.findRefreshable.mockResolvedValue({ ...REFRESHABLE, recipientFirstName: null });

    await requestFreshContactLink({ token: TOKEN });

    expect(mocks.publish).toHaveBeenCalledWith(
      expect.objectContaining({ contactFirstName: 'there' })
    );
  });

  it.each([
    ['the proposal is no longer submitted', { id: 'prop-1', status: 'withdrawn' }, true],
    ['the lapsed link did not attach it', { id: 'prop-1', status: 'submitted' }, false],
  ])('leaves the PDF off when %s', async (_label, proposal, pdfAttached) => {
    mocks.findCurrent.mockResolvedValue(proposal);
    mocks.findRefreshable.mockResolvedValue({ ...REFRESHABLE, pdfAttached });

    await requestFreshContactLink({ token: TOKEN });

    expect(mocks.prepare).toHaveBeenCalledWith(expect.objectContaining({ attachPdf: false }));
    expect(mocks.refresh).toHaveBeenCalledWith(expect.objectContaining({ pdfAttached: false }));
  });

  it('records the refresh without any address, token or code', async () => {
    await requestFreshContactLink({ token: TOKEN });

    expect(mocks.track).toHaveBeenCalledWith('proposal_contact_link_refreshed', {
      distinct_id: 'share_new-link',
    });
    expect(log.info).toHaveBeenCalledWith('Contact link refreshed', {
      presentedLinkId: 'old-link',
      newLinkId: 'new-link',
    });
    expect(JSON.stringify(vi.mocked(log.info).mock.calls)).not.toContain('gmail');
  });

  describe('rate limits', () => {
    it('refuses with the rate-limit copy when a window is spent', async () => {
      mocks.limit.mockResolvedValue(true);

      expect(await requestFreshContactLink({ token: TOKEN })).toEqual({
        ok: false,
        error: 'rate_limited',
        message: "You've asked for a few links already. Check your inbox, or try again in an hour.",
      });
      expect(mocks.findRefreshable).not.toHaveBeenCalled();
      expect(log.warn).toHaveBeenCalledWith(
        'Contact link refresh rate limited',
        expect.any(Object)
      );
    });

    it('spends the per-link and per-address windows on the shared counter before any read', async () => {
      await requestFreshContactLink({ token: TOKEN });

      expect(mocks.limit).toHaveBeenCalledTimes(1);
      expect(mocks.limit).toHaveBeenCalledWith([
        {
          bucket: 'contact-refresh-link',
          subject: expect.stringMatching(/^subject:[0-9a-f]{64}$/),
        },
        { bucket: 'contact-refresh-ip', subject: 'subject:unknown' },
      ]);
    });
  });

  describe('refusals read the same and reveal nothing', () => {
    const GENERIC =
      "We couldn't send a fresh link. Ask whoever sent you the proposal to send it again.";

    it.each([
      [
        'a link that is not refreshable (a colleague link, a live link, an unknown token)',
        () => mocks.findRefreshable.mockResolvedValue(undefined),
      ],
      ['no current proposal', () => mocks.findCurrent.mockResolvedValue(undefined)],
      [
        'a draft proposal',
        () => mocks.findCurrent.mockResolvedValue({ id: 'prop-1', status: 'draft' }),
      ],
      ['a relationship that is gone', () => mocks.findRelationship.mockResolvedValue(undefined)],
      ['a request that is gone', () => mocks.findRequest.mockResolvedValue(null)],
      ['no sender at all', () => mocks.findUser.mockResolvedValue(undefined)],
      [
        'an address that lost the invite and membership',
        () => mocks.refresh.mockResolvedValue({ outcome: 'not_refreshable' }),
      ],
    ])('says the generic copy for %s', async (_label, arrange) => {
      arrange();

      expect(await requestFreshContactLink({ token: TOKEN })).toEqual({
        ok: false,
        error: 'unavailable',
        message: GENERIC,
      });
      expect(mocks.publish).not.toHaveBeenCalled();
    });

    it('refuses an invalid token as invalid input with the same copy', async () => {
      expect(await requestFreshContactLink({ token: 'x' })).toEqual({
        ok: false,
        error: 'validation',
        message: GENERIC,
      });
    });
  });

  describe('failures', () => {
    it('takes the new link back when the email cannot be published', async () => {
      mocks.publish.mockRejectedValue(new Error('queue down'));

      expect(await requestFreshContactLink({ token: TOKEN })).toMatchObject({
        ok: false,
        error: 'send_failed',
      });
      expect(mocks.revoke).toHaveBeenCalledWith({ id: 'new-link', actorUserId: 'creator-1' });
      expect(mocks.track).not.toHaveBeenCalled();
      expect(log.error).toHaveBeenCalledWith(
        'Contact link refresh failed',
        expect.objectContaining({ error: 'queue down' })
      );
    });

    it('still reports the failure when revoking the unsent link also fails', async () => {
      mocks.publish.mockRejectedValue(new Error('queue down'));
      mocks.revoke.mockRejectedValue(new Error('db down'));

      expect(await requestFreshContactLink({ token: TOKEN })).toMatchObject({
        error: 'send_failed',
      });
      expect(log.error).toHaveBeenCalledWith(
        'Revoking the refreshed contact link after a failed publish failed',
        expect.objectContaining({ shareLinkId: 'new-link' })
      );
    });

    it('writes nothing when the PDF cannot be rendered', async () => {
      mocks.prepare.mockRejectedValue(new Error('render failed'));

      expect(await requestFreshContactLink({ token: TOKEN })).toMatchObject({
        error: 'send_failed',
      });
      expect(mocks.refresh).not.toHaveBeenCalled();
    });
  });
});
