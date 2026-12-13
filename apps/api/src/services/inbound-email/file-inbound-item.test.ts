import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  formatReplyAddress,
  generateReplyRouteToken,
  hashReplyRouteToken,
} from '@balo/shared/inbound-email';

const {
  mockResolveByTokenHash,
  mockFileReply,
  mockIsMember,
  mockListByParty,
  mockTrackServer,
  mockPublish,
  mockEnqueueAttachments,
  mockWarn,
  mockInfo,
  mockError,
} = vi.hoisted(() => ({
  mockResolveByTokenHash: vi.fn(),
  mockFileReply: vi.fn(),
  mockIsMember: vi.fn(),
  mockListByParty: vi.fn(),
  mockTrackServer: vi.fn(),
  mockPublish: vi.fn(),
  mockEnqueueAttachments: vi.fn(),
  mockWarn: vi.fn(),
  mockInfo: vi.fn(),
  mockError: vi.fn(),
}));

vi.mock('@balo/shared/logging', () => ({
  createLogger: () => ({ debug: vi.fn(), info: mockInfo, warn: mockWarn, error: mockError }),
}));
vi.mock('@balo/db', () => ({
  emailReplyRoutesRepository: { resolveByTokenHash: mockResolveByTokenHash },
  inboundEmailRepliesRepository: {
    fileReply: mockFileReply,
    isLiveCompanyMemberEmail: mockIsMember,
  },
  partyDomainsRepository: { listByParty: mockListByParty },
}));
vi.mock('@balo/analytics/server', () => ({
  trackServer: mockTrackServer,
  INBOUND_EMAIL_SERVER_EVENTS: {
    REPLY_RECEIVED: 'inbound_reply_received',
    REPLY_DROPPED: 'inbound_reply_dropped',
  },
}));
vi.mock('../../notifications/index.js', () => ({
  notificationEvents: { publish: mockPublish },
}));
vi.mock('../../jobs/inbound-email-attachments.js', () => ({
  enqueueInboundEmailAttachments: mockEnqueueAttachments,
}));

import {
  fileInboundItem,
  INBOUND_REPLY_SPAM_DROP_SCORE,
  MAX_REPLY_ATTACHMENTS,
  MAX_REPLY_BODY_CHARS,
  sanitizeAttachmentFileName,
} from './file-inbound-item.js';
import type { InboundItem } from './payload.js';

const DOMAIN = 'reply.balo.expert';
const NOW = new Date('2026-12-13T00:00:00Z');
const TOKEN = generateReplyRouteToken();
const ROUTE = {
  routeId: 'route-1',
  projectRequestId: 'req-1',
  companyId: 'co-1',
  baloOwner: { userId: 'owner-1', platformRole: 'admin', platformCapabilities: null },
  requestTitle: 'CPQ rollout',
  contactEmail: 'dana@acme.com',
};

function item(overrides: Partial<InboundItem> = {}): InboundItem {
  return {
    messageId: 'msg-1',
    fromAddress: 'dana@acme.com',
    fromName: 'Dana Lee',
    recipients: [formatReplyAddress(TOKEN, DOMAIN)],
    subject: 'Re: Proposal',
    text: 'Looks good.',
    spamScore: 1,
    sentAt: null,
    attachments: [],
    headers: {},
    ...overrides,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  mockResolveByTokenHash.mockResolvedValue(ROUTE);
  mockFileReply.mockResolvedValue({
    outcome: 'filed',
    replyId: 'reply-1',
    pendingAttachmentCount: 0,
  });
  mockIsMember.mockResolvedValue(false);
  mockListByParty.mockResolvedValue([{ domain: 'acme.com' }]);
  mockPublish.mockResolvedValue(undefined);
  mockEnqueueAttachments.mockResolvedValue(undefined);
});

describe('fileInboundItem — routing', () => {
  it('resolves the route by the token hash and files on the route request', async () => {
    const outcome = await fileInboundItem(item(), { domain: DOMAIN, now: NOW });

    expect(mockResolveByTokenHash).toHaveBeenCalledWith(hashReplyRouteToken(TOKEN));
    expect(mockFileReply).toHaveBeenCalledTimes(1);
    expect(mockFileReply.mock.calls[0]?.[0].reply).toMatchObject({
      emailReplyRouteId: 'route-1',
      projectRequestId: 'req-1',
      providerMessageId: 'msg-1',
      senderAddress: 'dana@acme.com',
      senderClass: 'contact',
      status: 'filed',
      receivedAt: NOW,
    });
    expect(outcome).toEqual({
      outcome: 'filed',
      replyId: 'reply-1',
      status: 'filed',
      senderClass: 'contact',
    });
  });

  it('uses the first recipient whose token resolves', async () => {
    const other = generateReplyRouteToken();
    mockResolveByTokenHash.mockImplementation(async (hash: string) =>
      hash === hashReplyRouteToken(other) ? { ...ROUTE, routeId: 'route-other' } : undefined
    );

    await fileInboundItem(
      item({
        recipients: [
          'someone@else.com',
          formatReplyAddress(generateReplyRouteToken(), DOMAIN),
          formatReplyAddress(other, DOMAIN),
        ],
      }),
      { domain: DOMAIN, now: NOW }
    );

    expect(mockFileReply.mock.calls[0]?.[0].reply.emailReplyRouteId).toBe('route-other');
  });

  it('drops an unknown route without any lookup when no recipient carries a token', async () => {
    const outcome = await fileInboundItem(item({ recipients: ['plain@acme.com'] }), {
      domain: DOMAIN,
      now: NOW,
    });

    expect(outcome).toEqual({ outcome: 'dropped', reason: 'unknown_route' });
    expect(mockResolveByTokenHash).not.toHaveBeenCalled();
    expect(mockTrackServer).toHaveBeenCalledWith('inbound_reply_dropped', {
      reason: 'unknown_route',
      distinct_id: 'brevo_inbound',
    });
    expect(mockFileReply).not.toHaveBeenCalled();
  });

  it('drops an unknown route when the token resolves to nothing', async () => {
    mockResolveByTokenHash.mockResolvedValue(undefined);

    const outcome = await fileInboundItem(item(), { domain: DOMAIN, now: NOW });

    expect(outcome).toEqual({ outcome: 'dropped', reason: 'unknown_route' });
  });
});

describe('fileInboundItem — drops', () => {
  it('drops an automatic reply, tracking the request', async () => {
    const outcome = await fileInboundItem(item({ headers: { 'Auto-Submitted': 'auto-replied' } }), {
      domain: DOMAIN,
      now: NOW,
    });

    expect(outcome).toEqual({ outcome: 'dropped', reason: 'auto_reply' });
    expect(mockTrackServer).toHaveBeenCalledWith('inbound_reply_dropped', {
      reason: 'auto_reply',
      distinct_id: 'req-1',
    });
    expect(mockFileReply).not.toHaveBeenCalled();
  });

  it('drops spam at the threshold and files just below it', async () => {
    const dropped = await fileInboundItem(item({ spamScore: INBOUND_REPLY_SPAM_DROP_SCORE }), {
      domain: DOMAIN,
      now: NOW,
    });
    expect(dropped).toEqual({ outcome: 'dropped', reason: 'spam' });
    expect(mockFileReply).not.toHaveBeenCalled();

    const filed = await fileInboundItem(item({ spamScore: INBOUND_REPLY_SPAM_DROP_SCORE - 0.1 }), {
      domain: DOMAIN,
      now: NOW,
    });
    expect(filed.outcome).toBe('filed');
  });

  it('treats a missing score as 0 and warns', async () => {
    const outcome = await fileInboundItem(item({ spamScore: null }), { domain: DOMAIN, now: NOW });

    expect(outcome.outcome).toBe('filed');
    expect(mockWarn).toHaveBeenCalledWith(
      { routeId: 'route-1' },
      expect.stringContaining('spam score')
    );
    expect(mockFileReply.mock.calls[0]?.[0].reply.spamScore).toBeNull();
  });
});

describe('fileInboundItem — classification', () => {
  it('holds an outside sender', async () => {
    const outcome = await fileInboundItem(item({ fromAddress: 'rando@evil.io' }), {
      domain: DOMAIN,
      now: NOW,
    });

    expect(outcome).toMatchObject({ outcome: 'filed', status: 'held', senderClass: 'outside' });
    expect(mockFileReply.mock.calls[0]?.[0].reply).toMatchObject({
      status: 'held',
      senderClass: 'outside',
    });
    expect(mockPublish.mock.calls[0]?.[1].held).toBe(true);
  });

  it('classes a company member and a company-domain sender as filed', async () => {
    mockIsMember.mockResolvedValue(true);
    const member = await fileInboundItem(item({ fromAddress: 'lee@acme.com' }), {
      domain: DOMAIN,
      now: NOW,
    });
    expect(member).toMatchObject({ senderClass: 'member', status: 'filed' });
    expect(mockIsMember).toHaveBeenCalledWith('co-1', 'lee@acme.com');

    mockIsMember.mockResolvedValue(false);
    const domain = await fileInboundItem(item({ fromAddress: 'colleague@acme.com' }), {
      domain: DOMAIN,
      now: NOW,
    });
    expect(domain).toMatchObject({ senderClass: 'domain', status: 'filed' });
    expect(mockListByParty).toHaveBeenCalledWith('company', 'co-1');
  });
});

describe('fileInboundItem — filing', () => {
  it('caps body, subject and sender name', async () => {
    await fileInboundItem(
      item({
        text: 'x'.repeat(MAX_REPLY_BODY_CHARS + 10),
        subject: 's'.repeat(400),
        fromName: 'n'.repeat(400),
      }),
      { domain: DOMAIN, now: NOW }
    );

    const { reply } = mockFileReply.mock.calls[0]?.[0] ?? {};
    expect(reply.body).toHaveLength(MAX_REPLY_BODY_CHARS);
    expect(reply.subject).toHaveLength(300);
    expect(reply.senderName).toHaveLength(160);
  });

  it('keeps the first attachments only, sanitising names and sizes', async () => {
    const attachments = Array.from({ length: MAX_REPLY_ATTACHMENTS + 2 }, (_v, index) => ({
      name: `f${index}.pdf`,
      contentType: 'application/pdf',
      contentLength: 10.7,
      downloadToken: `tok-${index}`,
    }));

    await fileInboundItem(item({ attachments }), { domain: DOMAIN, now: NOW });

    const filed = mockFileReply.mock.calls[0]?.[0].attachments;
    expect(filed).toHaveLength(MAX_REPLY_ATTACHMENTS);
    expect(filed[0]).toEqual({
      fileName: 'f0.pdf',
      contentType: 'application/pdf',
      declaredSizeBytes: 10,
      providerDownloadToken: 'tok-0',
    });
    expect(mockWarn).toHaveBeenCalledWith(
      expect.objectContaining({ received: MAX_REPLY_ATTACHMENTS + 2, kept: MAX_REPLY_ATTACHMENTS }),
      expect.stringContaining('attachments')
    );
  });

  it('falls back on a blank content type and clamps a huge or negative size', async () => {
    await fileInboundItem(
      item({
        attachments: [
          { name: 'a', contentType: ' ', contentLength: 9e12, downloadToken: null },
          { name: 'b', contentType: 'text/plain', contentLength: -5, downloadToken: 't' },
        ],
      }),
      { domain: DOMAIN, now: NOW }
    );

    const filed = mockFileReply.mock.calls[0]?.[0].attachments;
    expect(filed[0]).toMatchObject({
      contentType: 'application/octet-stream',
      declaredSizeBytes: 2_147_483_647,
      providerDownloadToken: null,
    });
    expect(filed[1].declaredSizeBytes).toBe(0);
  });

  it('tracks the filed reply, publishes only ids and the flag, and queues pending attachments', async () => {
    mockFileReply.mockResolvedValue({
      outcome: 'filed',
      replyId: 'reply-1',
      pendingAttachmentCount: 1,
    });

    await fileInboundItem(
      item({
        attachments: [
          { name: 'a.pdf', contentType: 'application/pdf', contentLength: 5, downloadToken: 't' },
        ],
      }),
      { domain: DOMAIN, now: NOW }
    );

    expect(mockTrackServer).toHaveBeenCalledWith('inbound_reply_received', {
      sender_class: 'contact',
      status: 'filed',
      attachment_count: 1,
      distinct_id: 'req-1',
    });
    expect(mockPublish).toHaveBeenCalledTimes(1);
    const [event, payload] = mockPublish.mock.calls[0] ?? [];
    expect(event).toBe('request.email_reply_received');
    expect(Object.keys(payload).sort()).toEqual(
      ['correlationId', 'held', 'projectRequestId', 'recipientUserId', 'requestTitle'].sort()
    );
    expect(payload).toEqual({
      correlationId: 'reply-1',
      recipientUserId: 'owner-1',
      projectRequestId: 'req-1',
      requestTitle: 'CPQ rollout',
      held: false,
    });
    expect(mockEnqueueAttachments).toHaveBeenCalledWith('reply-1');
  });

  it('does not queue the attachment job when none are pending', async () => {
    await fileInboundItem(item(), { domain: DOMAIN, now: NOW });
    expect(mockEnqueueAttachments).not.toHaveBeenCalled();
  });

  it('files without a notification when the request has no owner', async () => {
    mockResolveByTokenHash.mockResolvedValue({ ...ROUTE, baloOwner: null });

    const outcome = await fileInboundItem(item(), { domain: DOMAIN, now: NOW });

    expect(outcome.outcome).toBe('filed');
    expect(mockPublish).not.toHaveBeenCalled();
    expect(mockInfo).toHaveBeenCalledWith(
      expect.objectContaining({ replyId: 'reply-1' }),
      expect.stringContaining('no Balo owner')
    );
  });

  it.each([
    ['a role that never held it', 'user', null],
    ['an override that removed it', 'admin', ['send_proposal_to_client']],
  ])('files without a notification when the owner has %s', async (_label, platformRole, caps) => {
    mockResolveByTokenHash.mockResolvedValue({
      ...ROUTE,
      baloOwner: { userId: 'owner-1', platformRole, platformCapabilities: caps },
    });

    const outcome = await fileInboundItem(item(), { domain: DOMAIN, now: NOW });

    expect(outcome.outcome).toBe('filed');
    expect(mockPublish).not.toHaveBeenCalled();
    expect(mockInfo).toHaveBeenCalledWith(
      expect.objectContaining({ replyId: 'reply-1' }),
      expect.stringContaining('cannot read email replies')
    );
  });

  it('notifies an owner whose override still grants the capability', async () => {
    mockResolveByTokenHash.mockResolvedValue({
      ...ROUTE,
      baloOwner: {
        userId: 'owner-1',
        platformRole: 'admin',
        platformCapabilities: ['view_request_email_replies'],
      },
    });

    await fileInboundItem(item(), { domain: DOMAIN, now: NOW });

    expect(mockPublish).toHaveBeenCalledTimes(1);
  });

  it('still files when the notification publish fails', async () => {
    mockPublish.mockRejectedValue(new Error('redis down'));

    const outcome = await fileInboundItem(item(), { domain: DOMAIN, now: NOW });

    expect(outcome.outcome).toBe('filed');
    expect(mockError).toHaveBeenCalledTimes(1);
  });

  it('propagates an attachment enqueue failure so the route answers 429 and Brevo redelivers', async () => {
    mockFileReply.mockResolvedValue({
      outcome: 'filed',
      replyId: 'reply-1',
      pendingAttachmentCount: 1,
    });
    mockEnqueueAttachments.mockRejectedValue(new Error('redis down'));

    await expect(fileInboundItem(item(), { domain: DOMAIN, now: NOW })).rejects.toThrow(
      'redis down'
    );
  });

  it('re-enqueues on the redelivery of a reply whose enqueue failed, without repeating the notification or the event', async () => {
    mockFileReply.mockResolvedValueOnce({
      outcome: 'filed',
      replyId: 'reply-1',
      pendingAttachmentCount: 1,
    });
    mockEnqueueAttachments.mockRejectedValueOnce(new Error('redis down'));
    await expect(fileInboundItem(item(), { domain: DOMAIN, now: NOW })).rejects.toThrow();
    expect(mockPublish).toHaveBeenCalledTimes(1);
    expect(mockTrackServer).toHaveBeenCalledTimes(1);

    mockFileReply.mockResolvedValueOnce({
      outcome: 'duplicate',
      replyId: 'reply-1',
      pendingAttachmentCount: 1,
    });
    const outcome = await fileInboundItem(item(), { domain: DOMAIN, now: NOW });

    expect(outcome).toEqual({ outcome: 'duplicate', replyId: 'reply-1' });
    expect(mockEnqueueAttachments).toHaveBeenCalledTimes(2);
    expect(mockPublish).toHaveBeenCalledTimes(1);
    expect(mockTrackServer).toHaveBeenCalledTimes(1);
  });

  it('propagates a filing failure so the route can answer 429', async () => {
    mockFileReply.mockRejectedValue(new Error('db down'));

    await expect(fileInboundItem(item(), { domain: DOMAIN, now: NOW })).rejects.toThrow('db down');
    expect(mockPublish).not.toHaveBeenCalled();
  });
});

describe('fileInboundItem — replay', () => {
  it('does not notify or track a duplicate, and re-queues attachments only while pending', async () => {
    mockFileReply.mockResolvedValue({
      outcome: 'duplicate',
      replyId: 'reply-1',
      pendingAttachmentCount: 2,
    });

    const outcome = await fileInboundItem(item(), { domain: DOMAIN, now: NOW });

    expect(outcome).toEqual({ outcome: 'duplicate', replyId: 'reply-1' });
    expect(mockPublish).not.toHaveBeenCalled();
    expect(mockTrackServer).not.toHaveBeenCalled();
    expect(mockEnqueueAttachments).toHaveBeenCalledWith('reply-1');
  });

  it('does not re-queue a duplicate whose attachments are all settled', async () => {
    mockFileReply.mockResolvedValue({
      outcome: 'duplicate',
      replyId: 'reply-1',
      pendingAttachmentCount: 0,
    });

    await fileInboundItem(item(), { domain: DOMAIN, now: NOW });

    expect(mockEnqueueAttachments).not.toHaveBeenCalled();
  });
});

describe('fileInboundItem — attachment content types', () => {
  it('files a bare lowercase media type and drops declared parameters', async () => {
    await fileInboundItem(
      item({
        attachments: [
          {
            name: 'a.html',
            contentType: 'Text/HTML; charset=utf-8',
            contentLength: 1,
            downloadToken: 't',
          },
        ],
      }),
      { domain: DOMAIN, now: NOW }
    );

    expect(mockFileReply.mock.calls[0]?.[0].attachments[0].contentType).toBe('text/html');
  });

  it('files a malformed declared type as octet-stream', async () => {
    await fileInboundItem(
      item({
        attachments: [
          {
            name: 'a',
            contentType: 'text/html\r\nX-Evil: 1',
            contentLength: 1,
            downloadToken: 't',
          },
        ],
      }),
      { domain: DOMAIN, now: NOW }
    );

    expect(mockFileReply.mock.calls[0]?.[0].attachments[0].contentType).toBe(
      'application/octet-stream'
    );
  });
});

describe('fileInboundItem — sender authentication', () => {
  it('holds an email from the contact when the receiving server recorded a failed DMARC check', async () => {
    const outcome = await fileInboundItem(
      item({ headers: { 'Authentication-Results': ['mx.brevo.example; dmarc=fail'] } }),
      { domain: DOMAIN, now: NOW }
    );

    expect(outcome).toMatchObject({ outcome: 'filed', status: 'held', senderClass: 'outside' });
    expect(mockFileReply.mock.calls[0]?.[0].reply).toMatchObject({
      senderClass: 'outside',
      status: 'held',
    });
    expect(mockPublish.mock.calls[0]?.[1]).toMatchObject({ held: true });
  });

  it('files the contact normally when authentication passed or the header is missing', async () => {
    await fileInboundItem(
      item({ headers: { 'Authentication-Results': 'mx.brevo.example; spf=pass; dmarc=pass' } }),
      { domain: DOMAIN, now: NOW }
    );
    await fileInboundItem(item({ messageId: 'msg-2' }), { domain: DOMAIN, now: NOW });

    expect(mockFileReply.mock.calls.map((call) => call[0].reply.status)).toEqual([
      'filed',
      'filed',
    ]);
  });
});

describe('fileInboundItem — sent time', () => {
  it('files the sender-supplied sent time next to the received time', async () => {
    const sentAt = new Date('2026-12-12T23:58:00Z');

    await fileInboundItem(item({ sentAt }), { domain: DOMAIN, now: NOW });

    expect(mockFileReply.mock.calls[0]?.[0].reply).toMatchObject({ sentAt, receivedAt: NOW });
  });

  it('files a null sent time when the payload carried none', async () => {
    await fileInboundItem(item(), { domain: DOMAIN, now: NOW });

    expect(mockFileReply.mock.calls[0]?.[0].reply.sentAt).toBeNull();
  });
});

describe('fileInboundItem — NUL characters', () => {
  it('files a reply whose text fields carry U+0000, with the NULs removed', async () => {
    const outcome = await fileInboundItem(
      item({
        messageId: 'msg\u00001',
        fromAddress: 'dana\u0000@acme.com',
        fromName: 'Da\u0000na Lee',
        subject: 'Re:\u0000 Proposal',
        text: 'Looks\u0000 good.',
      }),
      { domain: DOMAIN, now: NOW }
    );

    expect(outcome.outcome).toBe('filed');
    expect(mockIsMember).toHaveBeenCalledWith('co-1', 'dana@acme.com');
    const reply = mockFileReply.mock.calls[0]?.[0].reply;
    expect(reply).toMatchObject({
      providerMessageId: 'msg1',
      senderAddress: 'dana@acme.com',
      senderName: 'Dana Lee',
      subject: 'Re: Proposal',
      body: 'Looks good.',
    });
    expect(JSON.stringify(reply)).not.toContain('\\u0000');
  });

  it('keeps a null sender name and subject null', async () => {
    await fileInboundItem(item({ fromName: null, subject: null }), { domain: DOMAIN, now: NOW });

    expect(mockFileReply.mock.calls[0]?.[0].reply).toMatchObject({
      senderName: null,
      subject: null,
    });
  });
});

describe('sanitizeAttachmentFileName', () => {
  it.each([
    ['plain.pdf', 'plain.pdf'],
    ['a\u0000b\u001fc.txt', 'abc.txt'],
    ['inv\u202Eoice.exe', 'invoice.exe'],
    ['x\u2066y\u2069z', 'xyz'],
    ['\u200Fname', 'name'],
    ['   ', 'attachment'],
    ['\u0000\u0001', 'attachment'],
  ])('%j → %j', (input, expected) => {
    expect(sanitizeAttachmentFileName(input)).toBe(expected);
  });

  it('caps the length at 200', () => {
    expect(sanitizeAttachmentFileName('a'.repeat(300))).toHaveLength(200);
  });
});
