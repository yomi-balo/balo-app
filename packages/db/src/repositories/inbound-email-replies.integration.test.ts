import { describe, it, expect } from 'vitest';
import { randomBytes, randomUUID } from 'node:crypto';
import { eq, inArray } from 'drizzle-orm';
import { db } from '../client';
import {
  companyMembers,
  emailReplyRoutes,
  inboundEmailAttachments,
  inboundEmailReplies,
  projectRequests,
  proposalShareLinks,
  users,
} from '../schema';
import {
  companyFactory,
  companyMemberFactory,
  projectRequestFactory,
  proposalShareLinkFactory,
  requestExpertRelationshipFactory,
  userFactory,
} from '../test/factories';
import { expectConstraintViolation } from '../test/helpers/expect-check-violation';
import { emailReplyRoutesRepository } from './email-reply-routes';
import {
  inboundEmailRepliesRepository,
  type NewInboundAttachmentInput,
  type NewInboundEmailReplyInput,
} from './inbound-email-replies';

/**
 * BAL-697 — `inbound_email_replies` + `inbound_email_attachments`, client email replies filed on
 * a request.
 *
 * What this suite holds beyond the happy paths:
 *
 *  1. **A replay files nothing.** `fileReply` is driven twice with the same (message, route)
 *     pair, so the `ON CONFLICT` arbiter is really reached: one reply row, no extra attachment
 *     rows, `duplicate` with the first reply's id.
 *  2. **Attachment settlement is compare-and-set.** A settled row is never overwritten, and the
 *     Brevo download token is cleared on both exits (pinned by the table's CHECK too).
 *  3. **The staff read never selects an object key or a token.** Asserted on the exact key set.
 *  4. **A reply survives a hard delete of its route** (directly, or through the link above it),
 *     keeping its request and body with a NULL route id.
 *  5. **Deleting the request takes routes, replies and attachments with it.**
 */

const CONTACT_EMAIL = 'dana@northwind.example';

/** A request with a contact link and one reply route on it. */
async function seedRoute() {
  const owner = await userFactory({ platformRole: 'admin' });
  const request = await projectRequestFactory({ baloOwnerUserId: owner.id });
  const relationship = await requestExpertRelationshipFactory({
    projectRequestId: request.id,
    values: { status: 'proposal_submitted' },
  });
  const { link } = await proposalShareLinkFactory({
    relationship,
    createdByUserId: owner.id,
    contact: {},
    values: { recipientEmail: CONTACT_EMAIL },
  });
  const route = await emailReplyRoutesRepository.create({
    projectRequestId: request.id,
    proposalShareLinkId: link.id,
    createdByUserId: owner.id,
    tokenHash: randomBytes(32).toString('hex'),
  });
  return { owner, request, link, routeId: route.id };
}

function replyInput(
  route: { routeId: string; request: { id: string } },
  overrides: Partial<NewInboundEmailReplyInput> = {}
): NewInboundEmailReplyInput {
  return {
    emailReplyRouteId: route.routeId,
    projectRequestId: route.request.id,
    providerMessageId: `<${randomUUID()}@mail.gmail.com>`,
    senderAddress: CONTACT_EMAIL,
    senderName: 'Dana Reyes',
    senderClass: 'contact',
    status: 'filed',
    subject: 'Re: Your proposal for Service Cloud rollout',
    body: 'Looks good. Can we start on the 3rd?',
    spamScore: 3.3,
    sentAt: null,
    ...overrides,
  };
}

function attachmentInput(fileName: string): NewInboundAttachmentInput {
  return {
    fileName,
    contentType: 'application/pdf',
    declaredSizeBytes: 2048,
    providerDownloadToken: `token-${randomUUID()}`,
  };
}

async function attachmentRows(replyId: string) {
  return db
    .select()
    .from(inboundEmailAttachments)
    .where(eq(inboundEmailAttachments.inboundEmailReplyId, replyId));
}

async function rawAttachment(id: string) {
  const [row] = await db
    .select()
    .from(inboundEmailAttachments)
    .where(eq(inboundEmailAttachments.id, id));
  return row;
}

/** File one reply with the given attachments and return its id and attachment ids. */
async function fileWithAttachments(
  route: Awaited<ReturnType<typeof seedRoute>>,
  fileNames: string[],
  overrides: Partial<NewInboundEmailReplyInput> = {}
) {
  const result = await inboundEmailRepliesRepository.fileReply({
    reply: replyInput(route, overrides),
    attachments: fileNames.map(attachmentInput),
  });
  const rows = await attachmentRows(result.replyId);
  const idByName = new Map(rows.map((row) => [row.fileName, row.id]));
  const attachmentId = (name: string): string => {
    const id = idByName.get(name);
    if (id === undefined) throw new Error(`no attachment named ${name}`);
    return id;
  };
  return { replyId: result.replyId, attachmentId };
}

describe('inboundEmailRepliesRepository.fileReply', () => {
  it('files the reply and its attachments as pending, in one call', async () => {
    const route = await seedRoute();
    const input = replyInput(route);

    const result = await inboundEmailRepliesRepository.fileReply({
      reply: input,
      attachments: [attachmentInput('scope.pdf'), attachmentInput('logo.png')],
    });

    expect(result).toEqual({
      outcome: 'filed',
      replyId: expect.any(String),
      pendingAttachmentCount: 2,
    });
    const [reply] = await db
      .select()
      .from(inboundEmailReplies)
      .where(eq(inboundEmailReplies.id, result.replyId));
    expect(reply).toMatchObject({
      emailReplyRouteId: route.routeId,
      projectRequestId: route.request.id,
      providerMessageId: input.providerMessageId,
      senderAddress: CONTACT_EMAIL,
      senderName: 'Dana Reyes',
      senderClass: 'contact',
      status: 'filed',
      subject: input.subject,
      body: input.body,
      deletedAt: null,
    });
    expect(reply?.spamScore).toBeCloseTo(3.3);
    expect(reply?.receivedAt).toBeInstanceOf(Date);

    const attachments = await attachmentRows(result.replyId);
    expect(attachments).toHaveLength(2);
    for (const attachment of attachments) {
      expect(attachment.status).toBe('pending');
      expect(attachment.providerDownloadToken).toMatch(/^token-/);
      expect(attachment.r2Key).toBeNull();
      expect(attachment.sizeBytes).toBeNull();
      expect(attachment.declaredSizeBytes).toBe(2048);
    }
  });

  it('files a held reply with no attachments, no subject and no spam score', async () => {
    const route = await seedRoute();

    const result = await inboundEmailRepliesRepository.fileReply({
      reply: replyInput(route, {
        senderAddress: 'someone@elsewhere.example',
        senderName: null,
        senderClass: 'outside',
        status: 'held',
        subject: null,
        body: '',
        spamScore: null,
      }),
      attachments: [],
    });

    expect(result.outcome).toBe('filed');
    expect(result.pendingAttachmentCount).toBe(0);
    const [reply] = await db
      .select()
      .from(inboundEmailReplies)
      .where(eq(inboundEmailReplies.id, result.replyId));
    expect(reply).toMatchObject({
      senderClass: 'outside',
      status: 'held',
      senderName: null,
      subject: null,
      body: '',
      spamScore: null,
    });
    expect(await attachmentRows(result.replyId)).toHaveLength(0);
  });

  it('stores an explicit receivedAt', async () => {
    const route = await seedRoute();
    const receivedAt = new Date('2026-12-01T09:30:00Z');

    const { replyId } = await inboundEmailRepliesRepository.fileReply({
      reply: replyInput(route, { receivedAt }),
      attachments: [],
    });

    const [reply] = await db
      .select()
      .from(inboundEmailReplies)
      .where(eq(inboundEmailReplies.id, replyId));
    expect(reply?.receivedAt.toISOString()).toBe(receivedAt.toISOString());
  });

  it('stores the sent time, and null when none was given', async () => {
    const route = await seedRoute();
    const sentAt = new Date('2026-12-01T09:29:41Z');

    const withSent = await inboundEmailRepliesRepository.fileReply({
      reply: replyInput(route, { sentAt }),
      attachments: [],
    });
    const withoutSent = await inboundEmailRepliesRepository.fileReply({
      reply: replyInput(route),
      attachments: [],
    });

    const rows = await db.select().from(inboundEmailReplies);
    expect(rows.find((row) => row.id === withSent.replyId)?.sentAt?.toISOString()).toBe(
      sentAt.toISOString()
    );
    expect(rows.find((row) => row.id === withoutSent.replyId)?.sentAt).toBeNull();
  });

  it('files a replay of the same message on the same route once (duplicate, no extra rows)', async () => {
    const route = await seedRoute();
    const input = replyInput(route);
    const attachments = [attachmentInput('scope.pdf'), attachmentInput('logo.png')];

    const first = await inboundEmailRepliesRepository.fileReply({ reply: input, attachments });
    const second = await inboundEmailRepliesRepository.fileReply({
      reply: { ...input, body: 'a different body on the replay' },
      attachments,
    });

    expect(second).toEqual({
      outcome: 'duplicate',
      replyId: first.replyId,
      pendingAttachmentCount: 2,
    });
    const replies = await db
      .select()
      .from(inboundEmailReplies)
      .where(eq(inboundEmailReplies.providerMessageId, input.providerMessageId));
    expect(replies).toHaveLength(1);
    expect(replies[0]?.body).toBe(input.body);
    expect(await attachmentRows(first.replyId)).toHaveLength(2);
  });

  it('counts only the still-pending attachments on a duplicate', async () => {
    const route = await seedRoute();
    const input = replyInput(route);
    const { replyId, attachmentId } = await fileWithAttachments(route, ['a.pdf', 'b.pdf'], input);
    await inboundEmailRepliesRepository.markAttachmentStored({
      id: attachmentId('a.pdf'),
      r2Key: `inbound-email/${replyId}/${attachmentId('a.pdf')}`,
      sizeBytes: 2000,
    });

    const replay = await inboundEmailRepliesRepository.fileReply({
      reply: input,
      attachments: [attachmentInput('a.pdf'), attachmentInput('b.pdf')],
    });

    expect(replay).toEqual({ outcome: 'duplicate', replyId, pendingAttachmentCount: 1 });
  });

  it('answers duplicate even after the filed reply was soft-deleted', async () => {
    const route = await seedRoute();
    const input = replyInput(route);
    const first = await inboundEmailRepliesRepository.fileReply({ reply: input, attachments: [] });
    await db
      .update(inboundEmailReplies)
      .set({ deletedAt: new Date() })
      .where(eq(inboundEmailReplies.id, first.replyId));

    const replay = await inboundEmailRepliesRepository.fileReply({ reply: input, attachments: [] });

    expect(replay).toEqual({
      outcome: 'duplicate',
      replyId: first.replyId,
      pendingAttachmentCount: 0,
    });
  });

  it('files the same message once per route when it was addressed to two routes', async () => {
    const routeA = await seedRoute();
    const routeB = await seedRoute();
    const providerMessageId = `<${randomUUID()}@mail.gmail.com>`;

    const onA = await inboundEmailRepliesRepository.fileReply({
      reply: replyInput(routeA, { providerMessageId }),
      attachments: [],
    });
    const onB = await inboundEmailRepliesRepository.fileReply({
      reply: replyInput(routeB, { providerMessageId }),
      attachments: [],
    });

    expect(onA.outcome).toBe('filed');
    expect(onB.outcome).toBe('filed');
    expect(onA.replyId).not.toBe(onB.replyId);
  });

  it('rolls the reply back when an attachment insert fails', async () => {
    const route = await seedRoute();
    const input = replyInput(route);

    await expect(
      db.transaction(async () =>
        inboundEmailRepliesRepository.fileReply({
          reply: input,
          attachments: [{ ...attachmentInput('bad.pdf'), declaredSizeBytes: -1 }],
        })
      )
    ).rejects.toMatchObject({
      code: '23514',
      constraint_name: 'inbound_email_attachments_declared_size_nonneg',
    });

    const replies = await db
      .select()
      .from(inboundEmailReplies)
      .where(eq(inboundEmailReplies.providerMessageId, input.providerMessageId));
    expect(replies).toHaveLength(0);
  });
});

describe('inboundEmailRepliesRepository.isLiveCompanyMemberEmail', () => {
  it('matches a live member of the company, case-insensitively', async () => {
    const company = await companyFactory();
    const user = await userFactory({ email: `Priya.${randomUUID()}@Northwind.example` });
    await companyMemberFactory({ companyId: company.id, userId: user.id });

    await expect(
      inboundEmailRepliesRepository.isLiveCompanyMemberEmail(company.id, user.email.toLowerCase())
    ).resolves.toBe(true);
    await expect(
      inboundEmailRepliesRepository.isLiveCompanyMemberEmail(company.id, user.email.toUpperCase())
    ).resolves.toBe(true);
  });

  it('is false for an address with no account', async () => {
    const company = await companyFactory();

    await expect(
      inboundEmailRepliesRepository.isLiveCompanyMemberEmail(company.id, 'nobody@northwind.example')
    ).resolves.toBe(false);
  });

  it('is false for a member of a different company', async () => {
    const company = await companyFactory();
    const other = await companyFactory();
    const user = await userFactory();
    await companyMemberFactory({ companyId: other.id, userId: user.id });

    await expect(
      inboundEmailRepliesRepository.isLiveCompanyMemberEmail(company.id, user.email)
    ).resolves.toBe(false);
  });

  it('is false once the membership is soft-deleted', async () => {
    const company = await companyFactory();
    const user = await userFactory();
    await companyMemberFactory({ companyId: company.id, userId: user.id, deletedAt: new Date() });

    await expect(
      inboundEmailRepliesRepository.isLiveCompanyMemberEmail(company.id, user.email)
    ).resolves.toBe(false);
  });

  it('is false once the user is soft-deleted', async () => {
    const company = await companyFactory();
    const user = await userFactory();
    await companyMemberFactory({ companyId: company.id, userId: user.id });
    await db.update(users).set({ deletedAt: new Date() }).where(eq(users.id, user.id));

    await expect(
      inboundEmailRepliesRepository.isLiveCompanyMemberEmail(company.id, user.email)
    ).resolves.toBe(false);
  });

  it('ignores a soft-deleted membership row beside the live one', async () => {
    const company = await companyFactory();
    const user = await userFactory();
    await companyMemberFactory({ companyId: company.id, userId: user.id });
    await db
      .update(companyMembers)
      .set({ deletedAt: new Date() })
      .where(eq(companyMembers.userId, user.id));
    await companyMemberFactory({ companyId: company.id, userId: user.id });

    await expect(
      inboundEmailRepliesRepository.isLiveCompanyMemberEmail(company.id, user.email)
    ).resolves.toBe(true);
  });
});

describe('inboundEmailRepliesRepository.listForRequest', () => {
  it('lists the request’s live replies newest first, each with its live attachments', async () => {
    const route = await seedRoute();
    const older = await fileWithAttachments(route, ['b.pdf', 'a.pdf'], {
      receivedAt: new Date('2026-12-01T09:00:00Z'),
    });
    const newer = await fileWithAttachments(route, [], {
      receivedAt: new Date('2026-12-02T09:00:00Z'),
      senderClass: 'outside',
      status: 'held',
    });
    await inboundEmailRepliesRepository.markAttachmentStored({
      id: older.attachmentId('a.pdf'),
      r2Key: `inbound-email/${older.replyId}/${older.attachmentId('a.pdf')}`,
      sizeBytes: 1999,
    });

    const list = await inboundEmailRepliesRepository.listForRequest(route.request.id);

    expect(list.map((reply) => reply.id)).toEqual([newer.replyId, older.replyId]);
    expect(list[0]).toMatchObject({ status: 'held', senderClass: 'outside', attachments: [] });
    expect(list[1]?.attachments).toEqual([
      {
        id: older.attachmentId('a.pdf'),
        fileName: 'a.pdf',
        contentType: 'application/pdf',
        declaredSizeBytes: 2048,
        sizeBytes: 1999,
        status: 'stored',
      },
      {
        id: older.attachmentId('b.pdf'),
        fileName: 'b.pdf',
        contentType: 'application/pdf',
        declaredSizeBytes: 2048,
        sizeBytes: null,
        status: 'pending',
      },
    ]);
  });

  it('projects the sent time alongside the received time', async () => {
    const route = await seedRoute();
    const sentAt = new Date('2026-12-01T08:59:00Z');
    await fileWithAttachments(route, [], { sentAt, receivedAt: new Date('2026-12-01T09:00:00Z') });

    const [reply] = await inboundEmailRepliesRepository.listForRequest(route.request.id);

    expect(reply?.sentAt?.toISOString()).toBe(sentAt.toISOString());
    expect(reply?.receivedAt.toISOString()).toBe('2026-12-01T09:00:00.000Z');
  });

  it('projects exactly the staff-view keys: no object key, no download token', async () => {
    const route = await seedRoute();
    await fileWithAttachments(route, ['a.pdf']);

    const [reply] = await inboundEmailRepliesRepository.listForRequest(route.request.id);

    expect(Object.keys(reply ?? {}).sort((a, b) => a.localeCompare(b))).toEqual([
      'attachments',
      'body',
      'id',
      'receivedAt',
      'senderAddress',
      'senderClass',
      'senderName',
      'sentAt',
      'status',
      'subject',
    ]);
    expect(Object.keys(reply?.attachments[0] ?? {}).sort((a, b) => a.localeCompare(b))).toEqual([
      'contentType',
      'declaredSizeBytes',
      'fileName',
      'id',
      'sizeBytes',
      'status',
    ]);
  });

  it('excludes soft-deleted replies, soft-deleted attachments and other requests’ replies', async () => {
    const route = await seedRoute();
    const otherRoute = await seedRoute();
    const kept = await fileWithAttachments(route, ['keep.pdf', 'gone.pdf']);
    const deleted = await fileWithAttachments(route, []);
    await fileWithAttachments(otherRoute, ['other.pdf']);
    await db
      .update(inboundEmailReplies)
      .set({ deletedAt: new Date() })
      .where(eq(inboundEmailReplies.id, deleted.replyId));
    await db
      .update(inboundEmailAttachments)
      .set({ deletedAt: new Date() })
      .where(eq(inboundEmailAttachments.id, kept.attachmentId('gone.pdf')));

    const list = await inboundEmailRepliesRepository.listForRequest(route.request.id);

    expect(list.map((reply) => reply.id)).toEqual([kept.replyId]);
    expect(list[0]?.attachments.map((attachment) => attachment.fileName)).toEqual(['keep.pdf']);
  });

  it('returns an empty list for a request with no replies', async () => {
    const route = await seedRoute();

    await expect(inboundEmailRepliesRepository.listForRequest(route.request.id)).resolves.toEqual(
      []
    );
  });

  it('returns an empty list for a non-uuid request id without querying', async () => {
    await expect(inboundEmailRepliesRepository.listForRequest('not-a-uuid')).resolves.toEqual([]);
  });
});

describe('inboundEmailRepliesRepository — soft-deleted request', () => {
  it('lists nothing for a soft-deleted request, though its replies are live', async () => {
    const route = await seedRoute();
    await fileWithAttachments(route, []);
    await db
      .update(projectRequests)
      .set({ deletedAt: new Date() })
      .where(eq(projectRequests.id, route.request.id));

    await expect(inboundEmailRepliesRepository.listForRequest(route.request.id)).resolves.toEqual(
      []
    );
  });

  it('finds no stored attachment on a soft-deleted request', async () => {
    const route = await seedRoute();
    const { replyId, attachmentId } = await fileWithAttachments(route, ['scope.pdf']);
    const id = attachmentId('scope.pdf');
    await inboundEmailRepliesRepository.markAttachmentStored({
      id,
      r2Key: `inbound-email/${replyId}/${id}`,
      sizeBytes: 1,
    });
    await db
      .update(projectRequests)
      .set({ deletedAt: new Date() })
      .where(eq(projectRequests.id, route.request.id));

    await expect(
      inboundEmailRepliesRepository.findStoredAttachmentForRequest(id, route.request.id)
    ).resolves.toBe(undefined);
  });
});

describe('inboundEmailRepliesRepository.listPendingAttachments', () => {
  it('lists only the reply’s live pending attachments, with their download tokens', async () => {
    const route = await seedRoute();
    const { replyId, attachmentId } = await fileWithAttachments(route, [
      'pending.pdf',
      'stored.pdf',
      'failed.pdf',
      'deleted.pdf',
    ]);
    await inboundEmailRepliesRepository.markAttachmentStored({
      id: attachmentId('stored.pdf'),
      r2Key: `inbound-email/${replyId}/${attachmentId('stored.pdf')}`,
      sizeBytes: 10,
    });
    await inboundEmailRepliesRepository.markAttachmentFailed(attachmentId('failed.pdf'));
    await db
      .update(inboundEmailAttachments)
      .set({ deletedAt: new Date() })
      .where(eq(inboundEmailAttachments.id, attachmentId('deleted.pdf')));

    const pending = await inboundEmailRepliesRepository.listPendingAttachments(replyId);

    expect(pending).toEqual([
      {
        id: attachmentId('pending.pdf'),
        fileName: 'pending.pdf',
        contentType: 'application/pdf',
        declaredSizeBytes: 2048,
        providerDownloadToken: expect.stringMatching(/^token-/),
      },
    ]);
  });

  it('returns an empty list for a reply with nothing pending', async () => {
    const route = await seedRoute();
    const { replyId } = await fileWithAttachments(route, []);

    await expect(inboundEmailRepliesRepository.listPendingAttachments(replyId)).resolves.toEqual(
      []
    );
  });
});

describe('inboundEmailRepliesRepository.markAttachmentStored', () => {
  it('moves a pending attachment to stored, records key and size, clears the token', async () => {
    const route = await seedRoute();
    const { replyId, attachmentId } = await fileWithAttachments(route, ['a.pdf']);
    const id = attachmentId('a.pdf');
    const r2Key = `inbound-email/${replyId}/${id}`;

    await expect(
      inboundEmailRepliesRepository.markAttachmentStored({ id, r2Key, sizeBytes: 4096 })
    ).resolves.toBe(true);

    expect(await rawAttachment(id)).toMatchObject({
      status: 'stored',
      r2Key,
      sizeBytes: 4096,
      providerDownloadToken: null,
    });
  });

  it('refuses an already-settled attachment and leaves it unchanged', async () => {
    const route = await seedRoute();
    const { replyId, attachmentId } = await fileWithAttachments(route, ['a.pdf', 'b.pdf']);
    const stored = attachmentId('a.pdf');
    const failed = attachmentId('b.pdf');
    const r2Key = `inbound-email/${replyId}/${stored}`;
    await inboundEmailRepliesRepository.markAttachmentStored({ id: stored, r2Key, sizeBytes: 1 });
    await inboundEmailRepliesRepository.markAttachmentFailed(failed);

    await expect(
      inboundEmailRepliesRepository.markAttachmentStored({
        id: stored,
        r2Key: `${r2Key}-again`,
        sizeBytes: 2,
      })
    ).resolves.toBe(false);
    await expect(
      inboundEmailRepliesRepository.markAttachmentStored({
        id: failed,
        r2Key: `inbound-email/${replyId}/${failed}`,
        sizeBytes: 2,
      })
    ).resolves.toBe(false);

    expect(await rawAttachment(stored)).toMatchObject({ status: 'stored', r2Key, sizeBytes: 1 });
    expect(await rawAttachment(failed)).toMatchObject({ status: 'failed', r2Key: null });
  });

  it('refuses a soft-deleted or missing attachment', async () => {
    const route = await seedRoute();
    const { replyId, attachmentId } = await fileWithAttachments(route, ['a.pdf']);
    const id = attachmentId('a.pdf');
    await db
      .update(inboundEmailAttachments)
      .set({ deletedAt: new Date() })
      .where(eq(inboundEmailAttachments.id, id));

    await expect(
      inboundEmailRepliesRepository.markAttachmentStored({
        id,
        r2Key: `inbound-email/${replyId}/${id}`,
        sizeBytes: 1,
      })
    ).resolves.toBe(false);
    await expect(
      inboundEmailRepliesRepository.markAttachmentStored({
        id: randomUUID(),
        r2Key: `inbound-email/${replyId}/${randomUUID()}`,
        sizeBytes: 1,
      })
    ).resolves.toBe(false);
  });
});

describe('inboundEmailRepliesRepository.markAttachmentFailed', () => {
  it('moves a pending attachment to failed and clears the token', async () => {
    const route = await seedRoute();
    const { attachmentId } = await fileWithAttachments(route, ['a.pdf']);
    const id = attachmentId('a.pdf');

    await expect(inboundEmailRepliesRepository.markAttachmentFailed(id)).resolves.toBe(true);

    expect(await rawAttachment(id)).toMatchObject({
      status: 'failed',
      providerDownloadToken: null,
      r2Key: null,
    });
  });

  it('refuses a stored attachment and a missing one', async () => {
    const route = await seedRoute();
    const { replyId, attachmentId } = await fileWithAttachments(route, ['a.pdf']);
    const id = attachmentId('a.pdf');
    await inboundEmailRepliesRepository.markAttachmentStored({
      id,
      r2Key: `inbound-email/${replyId}/${id}`,
      sizeBytes: 1,
    });

    await expect(inboundEmailRepliesRepository.markAttachmentFailed(id)).resolves.toBe(false);
    await expect(inboundEmailRepliesRepository.markAttachmentFailed(randomUUID())).resolves.toBe(
      false
    );
    expect((await rawAttachment(id))?.status).toBe('stored');
  });
});

describe('inboundEmailRepliesRepository.findStoredAttachmentForRequest', () => {
  it('returns the key and file name of a stored attachment on the request', async () => {
    const route = await seedRoute();
    const { replyId, attachmentId } = await fileWithAttachments(route, ['scope.pdf']);
    const id = attachmentId('scope.pdf');
    const r2Key = `inbound-email/${replyId}/${id}`;
    await inboundEmailRepliesRepository.markAttachmentStored({ id, r2Key, sizeBytes: 1 });

    await expect(
      inboundEmailRepliesRepository.findStoredAttachmentForRequest(id, route.request.id)
    ).resolves.toEqual({ r2Key, fileName: 'scope.pdf' });
  });

  it('returns undefined for an attachment filed on another request', async () => {
    const route = await seedRoute();
    const otherRoute = await seedRoute();
    const { replyId, attachmentId } = await fileWithAttachments(route, ['scope.pdf']);
    const id = attachmentId('scope.pdf');
    await inboundEmailRepliesRepository.markAttachmentStored({
      id,
      r2Key: `inbound-email/${replyId}/${id}`,
      sizeBytes: 1,
    });

    await expect(
      inboundEmailRepliesRepository.findStoredAttachmentForRequest(id, otherRoute.request.id)
    ).resolves.toBe(undefined);
  });

  it('returns undefined for a pending or failed attachment', async () => {
    const route = await seedRoute();
    const { attachmentId } = await fileWithAttachments(route, ['pending.pdf', 'failed.pdf']);
    await inboundEmailRepliesRepository.markAttachmentFailed(attachmentId('failed.pdf'));

    await expect(
      inboundEmailRepliesRepository.findStoredAttachmentForRequest(
        attachmentId('pending.pdf'),
        route.request.id
      )
    ).resolves.toBe(undefined);
    await expect(
      inboundEmailRepliesRepository.findStoredAttachmentForRequest(
        attachmentId('failed.pdf'),
        route.request.id
      )
    ).resolves.toBe(undefined);
  });

  it('returns undefined when the attachment or its reply is soft-deleted', async () => {
    const route = await seedRoute();
    const first = await fileWithAttachments(route, ['a.pdf']);
    const second = await fileWithAttachments(route, ['b.pdf']);
    const a = first.attachmentId('a.pdf');
    const b = second.attachmentId('b.pdf');
    await inboundEmailRepliesRepository.markAttachmentStored({
      id: a,
      r2Key: `inbound-email/${first.replyId}/${a}`,
      sizeBytes: 1,
    });
    await inboundEmailRepliesRepository.markAttachmentStored({
      id: b,
      r2Key: `inbound-email/${second.replyId}/${b}`,
      sizeBytes: 1,
    });
    await db
      .update(inboundEmailAttachments)
      .set({ deletedAt: new Date() })
      .where(eq(inboundEmailAttachments.id, a));
    await db
      .update(inboundEmailReplies)
      .set({ deletedAt: new Date() })
      .where(eq(inboundEmailReplies.id, second.replyId));

    await expect(
      inboundEmailRepliesRepository.findStoredAttachmentForRequest(a, route.request.id)
    ).resolves.toBe(undefined);
    await expect(
      inboundEmailRepliesRepository.findStoredAttachmentForRequest(b, route.request.id)
    ).resolves.toBe(undefined);
  });

  it('returns undefined for non-uuid ids without querying', async () => {
    const route = await seedRoute();

    await expect(
      inboundEmailRepliesRepository.findStoredAttachmentForRequest('nope', route.request.id)
    ).resolves.toBe(undefined);
    await expect(
      inboundEmailRepliesRepository.findStoredAttachmentForRequest(randomUUID(), 'nope')
    ).resolves.toBe(undefined);
  });
});

describe('inbound email constraints', () => {
  it('rejects a stored attachment without an object key, and a key on a pending one', async () => {
    const route = await seedRoute();
    const { replyId, attachmentId } = await fileWithAttachments(route, ['a.pdf']);
    const id = attachmentId('a.pdf');

    await expectConstraintViolation(
      '23514',
      (tx) =>
        tx
          .update(inboundEmailAttachments)
          .set({ status: 'stored', providerDownloadToken: null })
          .where(eq(inboundEmailAttachments.id, id)),
      'inbound_email_attachments_r2_key_iff_stored'
    );
    await expectConstraintViolation(
      '23514',
      (tx) =>
        tx
          .update(inboundEmailAttachments)
          .set({ r2Key: `inbound-email/${replyId}/${id}` })
          .where(eq(inboundEmailAttachments.id, id)),
      'inbound_email_attachments_r2_key_iff_stored'
    );
  });

  it('rejects a settled attachment that still carries its download token', async () => {
    const route = await seedRoute();
    const { attachmentId } = await fileWithAttachments(route, ['a.pdf']);

    await expectConstraintViolation(
      '23514',
      (tx) =>
        tx
          .update(inboundEmailAttachments)
          .set({ status: 'failed' })
          .where(eq(inboundEmailAttachments.id, attachmentId('a.pdf'))),
      'inbound_email_attachments_token_only_pending'
    );
  });

  it('rejects a negative stored size', async () => {
    const route = await seedRoute();
    const { attachmentId } = await fileWithAttachments(route, ['a.pdf']);

    await expectConstraintViolation(
      '23514',
      (tx) =>
        tx
          .update(inboundEmailAttachments)
          .set({ sizeBytes: -1 })
          .where(eq(inboundEmailAttachments.id, attachmentId('a.pdf'))),
      'inbound_email_attachments_size_nonneg'
    );
  });

  it('keeps a filed reply, with a null route id, when its route is hard-deleted', async () => {
    const route = await seedRoute();
    const { replyId } = await fileWithAttachments(route, ['a.pdf']);

    await db.delete(emailReplyRoutes).where(eq(emailReplyRoutes.id, route.routeId));

    const [reply] = await db
      .select()
      .from(inboundEmailReplies)
      .where(eq(inboundEmailReplies.id, replyId));
    expect(reply?.emailReplyRouteId).toBeNull();
    expect(reply?.projectRequestId).toBe(route.request.id);
    expect(reply?.body).toBe('Looks good. Can we start on the 3rd?');
    expect(await attachmentRows(replyId)).toHaveLength(1);
    expect(
      (await inboundEmailRepliesRepository.listForRequest(route.request.id)).map((r) => r.id)
    ).toEqual([replyId]);
  });

  it('keeps a filed reply when the contact link above its route is hard-deleted', async () => {
    const route = await seedRoute();
    const { replyId } = await fileWithAttachments(route, []);

    await db.delete(proposalShareLinks).where(eq(proposalShareLinks.id, route.link.id));

    expect(
      await db.select().from(emailReplyRoutes).where(eq(emailReplyRoutes.id, route.routeId))
    ).toHaveLength(0);
    const [reply] = await db
      .select()
      .from(inboundEmailReplies)
      .where(eq(inboundEmailReplies.id, replyId));
    expect(reply?.emailReplyRouteId).toBeNull();
  });

  it('deleting the request removes its routes, replies and attachments', async () => {
    const route = await seedRoute();
    const { replyId } = await fileWithAttachments(route, ['a.pdf']);

    await db.delete(projectRequests).where(eq(projectRequests.id, route.request.id));

    expect(
      await db.select().from(emailReplyRoutes).where(eq(emailReplyRoutes.id, route.routeId))
    ).toHaveLength(0);
    expect(
      await db.select().from(inboundEmailReplies).where(eq(inboundEmailReplies.id, replyId))
    ).toHaveLength(0);
    expect(await attachmentRows(replyId)).toHaveLength(0);
    expect(
      await db
        .select()
        .from(proposalShareLinks)
        .where(inArray(proposalShareLinks.id, [route.link.id]))
    ).toHaveLength(0);
  });
});
