import { describe, it, expect, vi, beforeEach } from 'vitest';

const REQUEST_ID = 'a0000000-0000-4000-8000-000000000001';
const REL_ID = 'b0000000-0000-4000-8000-000000000002';
const STAFF_ID = 'e0000000-0000-4000-8000-000000000005';
const OWNER_ID = 'f0000000-0000-4000-8000-000000000006';
const LINK_ID = 'd0000000-0000-4000-8000-000000000004';

vi.mock('server-only', () => ({}));
const mockRevalidate = vi.fn();
vi.mock('next/cache', () => ({ revalidatePath: (...a: unknown[]) => mockRevalidate(...a) }));

const mockFindRequest = vi.fn();
const mockFindProposal = vi.fn();
const mockOrgName = vi.fn();
const mockFindUser = vi.fn();
const mockFindPending = vi.fn();
const mockSendToContact = vi.fn();
const mockRevokeLink = vi.fn();
vi.mock('@balo/db', () => ({
  projectRequestsRepository: { findByIdWithRelations: (...a: unknown[]) => mockFindRequest(...a) },
  proposalsRepository: {
    findCurrentByRelationship: (...a: unknown[]) => mockFindProposal(...a),
    findExpertOrgName: (...a: unknown[]) => mockOrgName(...a),
  },
  usersRepository: { findById: (...a: unknown[]) => mockFindUser(...a) },
  partyInvitesRepository: { findPendingOwnerInvite: (...a: unknown[]) => mockFindPending(...a) },
  proposalContactSendsRepository: { sendToContact: (...a: unknown[]) => mockSendToContact(...a) },
  proposalShareLinksRepository: { revoke: (...a: unknown[]) => mockRevokeLink(...a) },
}));

const mockEligibility = vi.fn();
vi.mock('@/lib/party-invites/eligibility', () => ({
  loadInviteEligibility: (...a: unknown[]) => mockEligibility(...a),
}));

const mockRequireOnboardedUser = vi.fn();
vi.mock('@/lib/auth/session', () => ({
  requireOnboardedUser: () => mockRequireOnboardedUser(),
}));

const mockCanSend = vi.fn();
const mockCanChange = vi.fn();
const mockOwnerLive = vi.fn();
vi.mock('@/lib/authz/send-proposal-to-client', () => ({
  userMayReceiveContactAlerts: (...a: unknown[]) => mockOwnerLive(...a),
  canSendProposalToClient: (...a: unknown[]) => mockCanSend(...a),
  canChangeContactEmail: (...a: unknown[]) => mockCanChange(...a),
}));

const mockPrepareKey = vi.fn();
vi.mock('@/lib/project-request/proposal/pdf/attachment-key', () => ({
  prepareProposalAttachmentKey: (...a: unknown[]) => mockPrepareKey(...a),
}));
vi.mock('@/lib/project-request/proposal/pdf/ensure-client-pdf', () => ({
  proposalPdfFileName: (title: string, version: number) => `${title}-v${version}.pdf`,
}));

const mockLoadClientDoc = vi.fn();
vi.mock('@/lib/project-request/proposal/contact-send/load-client-doc', () => ({
  loadClientReviewDoc: (...a: unknown[]) => mockLoadClientDoc(...a),
}));

const mockMint = vi.fn();
vi.mock('@/lib/project-request/proposal/contact-send/reply-route', () => ({
  mintReplyAddress: (...a: unknown[]) => mockMint(...a),
}));

const mockPublish = vi.fn();
vi.mock('@/lib/notifications/publish', () => ({
  publishNotificationEvent: (...a: unknown[]) => mockPublish(...a),
}));

const mockTrack = vi.fn();
vi.mock('@/lib/analytics/server', async () => {
  const events = await import('@balo/analytics/events');
  return {
    trackServerAndFlush: (...a: unknown[]) => mockTrack(...a),
    PROPOSAL_SHARING_SERVER_EVENTS: events.PROPOSAL_SHARING_SERVER_EVENTS,
  };
});

const mockLogInfo = vi.fn();
const mockLogError = vi.fn();
vi.mock('@/lib/logging', () => ({
  log: {
    info: (...a: unknown[]) => mockLogInfo(...a),
    error: (...a: unknown[]) => mockLogError(...a),
  },
}));

import { sendProposalToContact } from './send-to-contact';

const STAFF = { id: STAFF_ID };
const RELATIONSHIP = { id: REL_ID };
const REQUEST = {
  id: REQUEST_ID,
  title: 'CRM rebuild',
  companyId: 'company-1',
  company: { name: 'Northwind' },
  baloOwnerUserId: OWNER_ID,
  relationships: [RELATIONSHIP],
};
const PROPOSAL = {
  id: 'p-1',
  status: 'submitted',
  version: 2,
  submittedAt: new Date('2026-12-01T00:00:00.000Z'),
};
const OWNER = { id: OWNER_ID, firstName: 'Sam', lastName: 'Lee', email: 'sam@balo.expert' };
const CLIENT_DOC = {
  pricingMethod: 'fixed',
  currency: 'AUD',
  priceCents: 7_800_000,
  timeframeWeeks: 6,
  milestones: [],
  installments: [{ id: 'i1', label: 'Upfront', pct: 100 }],
  expert: { name: 'Priya Shah' },
};

const INPUT = {
  requestId: REQUEST_ID,
  relationshipId: REL_ID,
  contact: { firstName: 'Dana', lastName: 'Reyes', email: ' Dana@Northwind.test ' },
  noteHtml: '<p>Hi <strong>Dana</strong></p><script>alert(1)</script>',
  attachPdf: true,
};

beforeEach(() => {
  vi.useRealTimers();
  vi.clearAllMocks();
  mockRequireOnboardedUser.mockResolvedValue(STAFF);
  mockCanSend.mockResolvedValue(true);
  mockCanChange.mockResolvedValue(true);
  mockOwnerLive.mockResolvedValue(true);
  mockEligibility.mockResolvedValue({
    eligible: true,
    domains: ['northwind.test'],
    joinMode: 'auto',
  });
  mockRevokeLink.mockResolvedValue({ id: LINK_ID });
  mockFindRequest.mockResolvedValue(REQUEST);
  mockFindProposal.mockResolvedValue(PROPOSAL);
  mockFindUser.mockResolvedValue(OWNER);
  mockFindPending.mockResolvedValue({ inviteId: 'inv-1', email: 'old@northwind.test' });
  mockPrepareKey.mockResolvedValue('proposals/p-1/client-v2.pdf');
  mockLoadClientDoc.mockResolvedValue(CLIENT_DOC);
  mockOrgName.mockResolvedValue('CloudPeak');
  mockSendToContact.mockResolvedValue({
    outcome: 'sent',
    link: { id: LINK_ID },
    inviteId: 'inv-1',
    isResend: false,
  });
  mockPublish.mockResolvedValue(undefined);
  mockMint.mockResolvedValue(null);
});

describe('sendProposalToContact — gate', () => {
  it('returns forbidden before parsing when the session fails', async () => {
    mockRequireOnboardedUser.mockRejectedValue(new Error('Unauthorized'));
    expect(
      await sendProposalToContact({ ...INPUT, attachPdf: 'nope' as unknown as boolean })
    ).toEqual({
      ok: false,
      error: 'forbidden',
    });
    expect(mockCanSend).not.toHaveBeenCalled();
    expect(mockFindRequest).not.toHaveBeenCalled();
  });

  it('returns forbidden before parsing when the capability is refused', async () => {
    mockCanSend.mockResolvedValue(false);
    expect(await sendProposalToContact({ ...INPUT, requestId: 'not-a-uuid' })).toEqual({
      ok: false,
      error: 'forbidden',
    });
    expect(mockCanSend).toHaveBeenCalledWith(STAFF);
    expect(mockFindRequest).not.toHaveBeenCalled();
    expect(mockSendToContact).not.toHaveBeenCalled();
  });
});

describe('sendProposalToContact — validation and context', () => {
  it.each([
    ['a bad request id', { requestId: 'nope' }],
    ['a blank first name', { contact: { ...INPUT.contact, firstName: '  ' } }],
    ['an over-long last name', { contact: { ...INPUT.contact, lastName: 'x'.repeat(81) } }],
    ['an invalid email', { contact: { ...INPUT.contact, email: 'not-an-email' } }],
    ['an over-long note', { noteHtml: `<p>${'x'.repeat(20001)}</p>` }],
  ])('returns validation for %s', async (_label, patch) => {
    expect(await sendProposalToContact({ ...INPUT, ...patch })).toEqual({
      ok: false,
      error: 'validation',
    });
    expect(mockFindRequest).not.toHaveBeenCalled();
  });

  it('returns validation when the note text is over 1000 characters', async () => {
    const result = await sendProposalToContact({
      ...INPUT,
      noteHtml: `<p>${'word '.repeat(250)}</p>`,
    });
    expect(result).toEqual({ ok: false, error: 'note_too_long' });
    expect(mockSendToContact).not.toHaveBeenCalled();
  });

  it('returns note_too_long when the sanitised markup outgrows the event schema, before any write', async () => {
    // Passes the 20,000-character input cap and the 1,000-character text cap, but every `&` in an
    // href is re-encoded as `&amp;`, so the sanitised HTML is ~5x longer than what was typed.
    const link = `<a href="https://x.test/?${'&'.repeat(1500)}">hi</a>`;
    const noteHtml = `<p>${link.repeat(10)}</p>`;
    expect(noteHtml.length).toBeLessThanOrEqual(20000);
    const { sanitizeContactNoteHtml } = await import('@/lib/sanitize/contact-note-html');
    expect(sanitizeContactNoteHtml(noteHtml).length).toBeGreaterThan(20000);

    expect(await sendProposalToContact({ ...INPUT, noteHtml })).toEqual({
      ok: false,
      error: 'note_too_long',
    });
    expect(mockSendToContact).not.toHaveBeenCalled();
    expect(mockPrepareKey).not.toHaveBeenCalled();
  });

  it('refuses a changed address without the set-up-clients capability', async () => {
    mockCanChange.mockResolvedValue(false);
    const result = await sendProposalToContact(INPUT);
    expect(result).toEqual({ ok: false, error: 'email_change_forbidden' });
    expect(mockCanChange).toHaveBeenCalledWith(STAFF, 'company-1');
    expect(mockSendToContact).not.toHaveBeenCalled();
    expect(mockPublish).not.toHaveBeenCalled();
  });

  it('lets an unchanged address (any case or spacing) through without that capability', async () => {
    mockCanChange.mockResolvedValue(false);
    mockFindPending.mockResolvedValue({ inviteId: 'inv-1', email: 'Dana@Northwind.test' });
    const result = await sendProposalToContact(INPUT);
    expect(result).toEqual({ ok: true, contactFirstName: 'Dana' });
    expect(mockCanChange).not.toHaveBeenCalled();
    expect(mockSendToContact).toHaveBeenCalledTimes(1);
  });

  it('returns not_found for an unknown request', async () => {
    mockFindRequest.mockResolvedValue(undefined);
    expect(await sendProposalToContact(INPUT)).toEqual({ ok: false, error: 'not_found' });
  });

  it('returns not_found for a relationship that is not on the request', async () => {
    mockFindRequest.mockResolvedValue({ ...REQUEST, relationships: [{ id: 'other' }] });
    expect(await sendProposalToContact(INPUT)).toEqual({ ok: false, error: 'not_found' });
  });

  it.each(['draft', 'accepted', 'withdrawn'])(
    'returns not_found when the current proposal is %s',
    async (status) => {
      mockFindProposal.mockResolvedValue({ ...PROPOSAL, status });
      expect(await sendProposalToContact(INPUT)).toEqual({ ok: false, error: 'not_found' });
    }
  );

  it('returns not_found when the relationship has no current proposal', async () => {
    mockFindProposal.mockResolvedValue(undefined);
    expect(await sendProposalToContact(INPUT)).toEqual({ ok: false, error: 'not_found' });
  });

  it('returns no_owner when the request has no Balo owner', async () => {
    mockFindRequest.mockResolvedValue({ ...REQUEST, baloOwnerUserId: null });
    expect(await sendProposalToContact(INPUT)).toEqual({ ok: false, error: 'no_owner' });
    expect(mockFindUser).not.toHaveBeenCalled();
    expect(mockSendToContact).not.toHaveBeenCalled();
  });

  it('returns no_owner when the owner user is gone', async () => {
    mockFindUser.mockResolvedValue(undefined);
    expect(await sendProposalToContact(INPUT)).toEqual({ ok: false, error: 'no_owner' });
  });

  it('returns no_owner when the owner is no longer live staff', async () => {
    mockOwnerLive.mockResolvedValue(false);
    expect(await sendProposalToContact(INPUT)).toEqual({ ok: false, error: 'no_owner' });
    expect(mockOwnerLive).toHaveBeenCalledWith(OWNER_ID);
    expect(mockSendToContact).not.toHaveBeenCalled();
    expect(mockPublish).not.toHaveBeenCalled();
  });

  it('returns no_domain when the company has no live domain, and writes nothing', async () => {
    mockEligibility.mockResolvedValue({ eligible: false });
    expect(await sendProposalToContact(INPUT)).toEqual({ ok: false, error: 'no_domain' });
    expect(mockEligibility).toHaveBeenCalledWith('company', 'company-1');
    expect(mockSendToContact).not.toHaveBeenCalled();
    expect(mockPrepareKey).not.toHaveBeenCalled();
  });

  it('returns no_domain even for an unchanged address', async () => {
    mockEligibility.mockResolvedValue({ eligible: false });
    mockFindPending.mockResolvedValue({ inviteId: 'inv-1', email: 'dana@northwind.test' });
    expect(await sendProposalToContact(INPUT)).toEqual({ ok: false, error: 'no_domain' });
  });

  it('refuses a changed address off the company domains before any write', async () => {
    const result = await sendProposalToContact({
      ...INPUT,
      contact: { ...INPUT.contact, email: 'dana@gmail.example' },
    });
    expect(result).toEqual({ ok: false, error: 'domain_mismatch' });
    expect(mockSendToContact).not.toHaveBeenCalled();
    expect(mockPrepareKey).not.toHaveBeenCalled();
    expect(mockPublish).not.toHaveBeenCalled();
  });

  it('refuses a look-alike domain (a subdomain or a suffix is not the company domain)', async () => {
    for (const email of ['dana@mail.northwind.test', 'dana@notnorthwind.test']) {
      const result = await sendProposalToContact({
        ...INPUT,
        contact: { ...INPUT.contact, email },
      });
      expect(result).toEqual({ ok: false, error: 'domain_mismatch' });
    }
    expect(mockSendToContact).not.toHaveBeenCalled();
  });

  it('accepts a changed address on any one of several company domains', async () => {
    mockEligibility.mockResolvedValue({
      eligible: true,
      domains: ['northwind.example', 'northwind.test'],
      joinMode: 'auto',
    });
    expect(await sendProposalToContact(INPUT)).toEqual({ ok: true, contactFirstName: 'Dana' });
  });

  it('checks the email-change capability before the domain', async () => {
    mockCanChange.mockResolvedValue(false);
    const result = await sendProposalToContact({
      ...INPUT,
      contact: { ...INPUT.contact, email: 'dana@gmail.example' },
    });
    expect(result).toEqual({ ok: false, error: 'email_change_forbidden' });
  });

  it('returns no_pending_contact when nobody is pending as the owner', async () => {
    mockFindPending.mockResolvedValue(undefined);
    expect(await sendProposalToContact(INPUT)).toEqual({
      ok: false,
      error: 'no_pending_contact',
    });
    expect(mockFindPending).toHaveBeenCalledWith('company-1');
  });
});

describe('sendProposalToContact — send', () => {
  it('sends, publishes the client-price email and returns the first name', async () => {
    const result = await sendProposalToContact(INPUT);

    expect(result).toEqual({ ok: true, contactFirstName: 'Dana' });

    const [sendArgs] = mockSendToContact.mock.calls[0] ?? [];
    expect(sendArgs).toMatchObject({
      relationshipId: REL_ID,
      companyId: 'company-1',
      pendingInviteId: 'inv-1',
      contact: { firstName: 'Dana', lastName: 'Reyes', email: 'dana@northwind.test' },
      pdfAttached: true,
      actorUserId: STAFF_ID,
    });
    expect(sendArgs.tokenHash).toMatch(/^[0-9a-f]{64}$/);

    const [event, payload] = mockPublish.mock.calls[0] ?? [];
    expect(event).toBe('proposal.sent_to_contact');
    expect(payload).toMatchObject({
      correlationId: LINK_ID,
      recipientEmail: 'dana@northwind.test',
      contactFirstName: 'Dana',
      ownerName: 'Sam Lee',
      ownerFirstName: 'Sam',
      senderIdentity: { displayName: 'Sam Lee via Balo', replyToUserId: OWNER_ID },
      proposalTitle: 'CRM rebuild',
      expertName: 'Priya Shah',
      expertOrgName: 'CloudPeak',
      summary: {
        total: 'A$78,000, fixed price',
        timeline: 'About 6 weeks',
        payment: '100% upfront',
      },
      attachments: [
        { source: 'r2', key: 'proposals/p-1/client-v2.pdf', filename: 'CRM rebuild-v2.pdf' },
      ],
    });
    expect(mockLoadClientDoc).toHaveBeenCalledWith(
      PROPOSAL,
      RELATIONSHIP,
      'Northwind',
      'company-1'
    );
    expect(JSON.stringify(payload)).not.toMatch(/payout|margin|expertPrice/i);
  });

  it('mints a reply route for the new link, recorded against the sending staff member', async () => {
    mockMint.mockResolvedValue('r+abc@reply.getbalo.com');

    await sendProposalToContact(INPUT);

    expect(mockMint).toHaveBeenCalledWith({
      projectRequestId: REQUEST_ID,
      proposalShareLinkId: LINK_ID,
      createdByUserId: STAFF_ID,
    });
    const [, payload] = mockPublish.mock.calls[0] ?? [];
    expect(payload).toMatchObject({
      senderIdentity: {
        displayName: 'Sam Lee via Balo',
        replyToAddress: 'r+abc@reply.getbalo.com',
      },
      repliesFiled: true,
    });
    expect(payload.senderIdentity).not.toHaveProperty('replyToUserId');
  });

  it('the raw token is emailed but only its hash is stored', async () => {
    await sendProposalToContact(INPUT);
    const [{ tokenHash }] = mockSendToContact.mock.calls[0] ?? [{}];
    const [, payload] = mockPublish.mock.calls[0] ?? [];
    const { createHash } = await import('node:crypto');
    expect(createHash('sha256').update(payload.shareToken).digest('hex')).toBe(tokenHash);
    expect(payload.shareToken).not.toBe(tokenHash);
  });

  it('persists and publishes the same sanitised note', async () => {
    await sendProposalToContact(INPUT);
    const [sendArgs] = mockSendToContact.mock.calls[0] ?? [];
    const [, payload] = mockPublish.mock.calls[0] ?? [];
    expect(sendArgs.noteHtml).toContain('<strong>Dana</strong>');
    expect(sendArgs.noteHtml).not.toContain('script');
    expect(payload.noteHtml).toBe(sendArgs.noteHtml);
  });

  it('stores null and omits noteHtml when the note is empty', async () => {
    await sendProposalToContact({ ...INPUT, noteHtml: '<p></p>' });
    const [sendArgs] = mockSendToContact.mock.calls[0] ?? [];
    const [, payload] = mockPublish.mock.calls[0] ?? [];
    expect(sendArgs.noteHtml).toBeNull();
    expect(payload.noteHtml).toBeUndefined();
    expect(mockTrack).toHaveBeenCalledWith(
      'proposal_sent_to_contact',
      expect.objectContaining({ has_note: false })
    );
  });

  it('PDF off: no render, no attachment', async () => {
    await sendProposalToContact({ ...INPUT, attachPdf: false });
    expect(mockPrepareKey).not.toHaveBeenCalled();
    const [, payload] = mockPublish.mock.calls[0] ?? [];
    expect(payload.attachments).toEqual([]);
    expect(mockSendToContact.mock.calls[0]?.[0]).toMatchObject({ pdfAttached: false });
  });

  it('PDF on: renders before the write', async () => {
    const order: string[] = [];
    mockPrepareKey.mockImplementation(async () => {
      order.push('pdf');
      return 'k';
    });
    mockSendToContact.mockImplementation(async () => {
      order.push('write');
      return { outcome: 'sent', link: { id: LINK_ID }, inviteId: 'inv-1', isResend: false };
    });
    await sendProposalToContact(INPUT);
    expect(order).toEqual(['pdf', 'write']);
  });

  it('tracks the send without any address and logs ids only', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-01T01:00:00.000Z'));
    mockSendToContact.mockResolvedValue({
      outcome: 'sent',
      link: { id: LINK_ID },
      inviteId: 'inv-1',
      isResend: true,
    });
    await sendProposalToContact(INPUT);
    expect(mockTrack).toHaveBeenCalledWith('proposal_sent_to_contact', {
      has_note: true,
      pdf_attached: true,
      is_resend: true,
      review_ms: 3_600_000,
      distinct_id: STAFF_ID,
    });
    expect(mockLogInfo).toHaveBeenCalledWith('Proposal sent to contact', {
      relationshipId: REL_ID,
      shareLinkId: LINK_ID,
      isResend: true,
      pdfAttached: true,
    });
    expect(JSON.stringify(mockLogInfo.mock.calls)).not.toContain('northwind.test');
    expect(mockRevalidate).toHaveBeenCalledWith(`/projects/${REQUEST_ID}/proposal/${REL_ID}`);
  });

  it('bounds an over-long owner name in the From display name', async () => {
    mockFindUser.mockResolvedValue({ ...OWNER, firstName: 'S'.repeat(200), lastName: null });
    await sendProposalToContact(INPUT);
    const [, payload] = mockPublish.mock.calls[0] ?? [];
    expect(payload.senderIdentity.displayName.length).toBeLessThanOrEqual(120);
    expect(payload.senderIdentity.displayName.endsWith(' via Balo')).toBe(true);
  });

  it('maps invite_gone to no_pending_contact and publishes nothing', async () => {
    mockSendToContact.mockResolvedValue({ outcome: 'invite_gone' });
    expect(await sendProposalToContact(INPUT)).toEqual({
      ok: false,
      error: 'no_pending_contact',
    });
    expect(mockPublish).not.toHaveBeenCalled();
    expect(mockTrack).not.toHaveBeenCalled();
  });

  it('maps address_taken and publishes nothing', async () => {
    mockSendToContact.mockResolvedValue({ outcome: 'address_taken' });
    expect(await sendProposalToContact(INPUT)).toEqual({ ok: false, error: 'address_taken' });
    expect(mockPublish).not.toHaveBeenCalled();
  });

  it('returns send_failed with nothing persisted when the PDF render fails', async () => {
    mockPrepareKey.mockRejectedValue(new Error('render exploded'));
    expect(await sendProposalToContact(INPUT)).toEqual({ ok: false, error: 'send_failed' });
    expect(mockSendToContact).not.toHaveBeenCalled();
    expect(mockLogError).toHaveBeenCalledWith(
      'Proposal send to contact failed',
      expect.objectContaining({ relationshipId: REL_ID, error: 'render exploded' })
    );
    expect(JSON.stringify(mockLogError.mock.calls)).not.toContain('northwind.test');
  });

  it('revokes the minted link and returns send_failed when the publish throws', async () => {
    mockPublish.mockRejectedValue(new Error('queue down'));
    expect(await sendProposalToContact(INPUT)).toEqual({ ok: false, error: 'send_failed' });
    expect(mockRevokeLink).toHaveBeenCalledWith({ id: LINK_ID, actorUserId: STAFF_ID });
    expect(mockLogError).toHaveBeenCalledWith(
      'Proposal send to contact failed',
      expect.objectContaining({ error: 'queue down' })
    );
    expect(mockTrack).not.toHaveBeenCalled();
    expect(mockRevalidate).not.toHaveBeenCalled();
  });

  it('still returns send_failed, and logs, when revoking the link also fails', async () => {
    mockPublish.mockRejectedValue(new Error('queue down'));
    mockRevokeLink.mockRejectedValue(new Error('db down'));
    expect(await sendProposalToContact(INPUT)).toEqual({ ok: false, error: 'send_failed' });
    expect(mockLogError).toHaveBeenCalledWith(
      'Revoking the contact link after a failed publish failed',
      expect.objectContaining({ shareLinkId: LINK_ID, error: 'db down' })
    );
    expect(JSON.stringify(mockLogError.mock.calls)).not.toContain('northwind.test');
  });

  it('does not revoke anything when the publish succeeds', async () => {
    await sendProposalToContact(INPUT);
    expect(mockRevokeLink).not.toHaveBeenCalled();
  });

  it('returns send_failed when the transaction throws', async () => {
    mockSendToContact.mockRejectedValue(new Error('db down'));
    expect(await sendProposalToContact(INPUT)).toEqual({ ok: false, error: 'send_failed' });
    expect(mockPublish).not.toHaveBeenCalled();
  });
});
