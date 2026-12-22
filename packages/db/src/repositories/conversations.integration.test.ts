import { describe, it, expect, vi } from 'vitest';
import { randomUUID } from 'node:crypto';
import { and, eq, isNull, sql } from 'drizzle-orm';
import { db } from '../client';
import {
  conversationContexts,
  conversationMessages,
  conversationFiles,
  conversationReadStates,
  conversations,
  expertProfiles,
  meetingContexts,
  meetings,
  requestSharedFiles,
  type NewMeeting,
} from '../schema';
import {
  userFactory,
  requestExpertRelationshipFactory,
  caseEngagementFactory,
  conversationFactory,
  conversationFileFactory,
  conversationMessageFactory,
  expertDraftFactory,
  meetingFactory,
  meetingFileFactory,
  meetingRecordingFactory,
  scheduledNotificationFactory,
  transcriptFactory,
} from '../test/factories';
import { expectConstraintViolation } from '../test/helpers/expect-check-violation';
import { conversationsRepository, ConversationContextTakenError } from './conversations';
import { requestSharedFilesRepository } from './request-shared-files';

/** Every party call site states the full scope explicitly — see `listMessages`'s docblock. */
const FULL = { kind: 'full' } as const;

describe('conversationsRepository context seam', () => {
  it('I1 — ensureForContext is idempotent: same conversation, created:false, ONE live context row', async () => {
    const { engagement } = await caseEngagementFactory();
    // The case factory already provisioned a thread; soft-delete it so this test owns the
    // subject outright and the first `ensureForContext` is genuinely a create.
    await db
      .update(conversationContexts)
      .set({ deletedAt: new Date() })
      .where(eq(conversationContexts.contextId, engagement.id));

    const ref = { contextType: 'engagement' as const, contextId: engagement.id };
    const first = await conversationsRepository.ensureForContext(ref);
    const second = await conversationsRepository.ensureForContext(ref);

    expect(first.created).toBe(true);
    expect(second.created).toBe(false);
    expect(second.conversation.id).toBe(first.conversation.id);

    const live = await db
      .select({ id: conversationContexts.id })
      .from(conversationContexts)
      .where(
        and(
          eq(conversationContexts.contextId, engagement.id),
          isNull(conversationContexts.deletedAt)
        )
      );
    expect(live).toHaveLength(1);

    // No orphan conversation was left behind by the losing insert.
    const allConversations = await db
      .select({ id: conversations.id })
      .from(conversations)
      .where(eq(conversations.id, first.conversation.id));
    expect(allConversations).toHaveLength(1);
  });

  it('I2 — ensureForContext after the context row is SOFT-DELETED mints a NEW conversation', async () => {
    const { relationship, conversationId } = await requestExpertRelationshipFactory();
    const ref = { contextType: 'relationship' as const, contextId: relationship.id };

    const before = await conversationsRepository.findByContext(ref);
    expect(before?.id).toBe(conversationId);

    await db
      .update(conversationContexts)
      .set({ deletedAt: new Date() })
      .where(eq(conversationContexts.contextId, relationship.id));

    const after = await conversationsRepository.ensureForContext(ref);
    expect(after.created).toBe(true);
    expect(after.conversation.id).not.toBe(conversationId);
  });

  it('I3 — two conversations cannot claim the same live subject (attachContext throws; a raw insert violates the index)', async () => {
    const { relationship, conversationId } = await requestExpertRelationshipFactory();
    const other = await conversationFactory();

    await expect(
      conversationsRepository.attachContext({
        conversationId: other.conversation.id,
        contextType: 'relationship',
        contextId: relationship.id,
      })
    ).rejects.toThrow(ConversationContextTakenError);

    // Re-attaching the SAME conversation is an idempotent no-op, not an error.
    const reattached = await conversationsRepository.attachContext({
      conversationId,
      contextType: 'relationship',
      contextId: relationship.id,
    });
    expect(reattached.conversationId).toBe(conversationId);

    // The raw second live insert hits `conversation_context_subject_idx`. Wrapped in a
    // transaction so the violation aborts a SAVEPOINT, not the per-test transaction.
    await expect(
      db.transaction(async (tx) => {
        await tx.insert(conversationContexts).values({
          conversationId: other.conversation.id,
          contextType: 'relationship',
          contextId: relationship.id,
        });
      })
    ).rejects.toThrow();

    const live = await db
      .select({ conversationId: conversationContexts.conversationId })
      .from(conversationContexts)
      .where(
        and(
          eq(conversationContexts.contextId, relationship.id),
          isNull(conversationContexts.deletedAt)
        )
      );
    expect(live).toHaveLength(1);
  });

  it('I4 — carry-over: ONE conversation holds a live relationship row AND a live engagement row', async () => {
    const { relationship, conversationId } = await requestExpertRelationshipFactory();
    const { engagement } = await caseEngagementFactory();
    // Free the engagement subject the case factory already claimed, so the carry-over can
    // attach it to the RELATIONSHIP's thread — exactly what `materializeFromKickoff` does.
    await db
      .update(conversationContexts)
      .set({ deletedAt: new Date() })
      .where(eq(conversationContexts.contextId, engagement.id));

    await conversationsRepository.attachContext({
      conversationId,
      contextType: 'engagement',
      contextId: engagement.id,
    });

    const contexts = await conversationsRepository.listContexts(conversationId);
    expect(contexts.map((c) => c.contextType).sort()).toEqual(['engagement', 'relationship']);
    expect(contexts.map((c) => c.contextId).sort()).toEqual(
      [relationship.id, engagement.id].sort()
    );

    // Reachable from BOTH ends — the whole point of not removing the relationship context.
    expect(
      (
        await conversationsRepository.findByContext({
          contextType: 'relationship',
          contextId: relationship.id,
        })
      )?.id
    ).toBe(conversationId);
    expect(
      (
        await conversationsRepository.findByContext({
          contextType: 'engagement',
          contextId: engagement.id,
        })
      )?.id
    ).toBe(conversationId);
  });

  it('I5 — context_id is NOT NULL (23502), the deviation from meeting_contexts', async () => {
    const { conversation } = await conversationFactory();

    // Raw SQL: the Drizzle type forbids NULL, which is what we are pinning at the DB level.
    await expect(
      db.transaction(async (tx) => {
        await tx.execute(sql`
          INSERT INTO conversation_contexts (conversation_id, context_type, context_id)
          VALUES (${conversation.id}, 'engagement', NULL)
        `);
      })
    ).rejects.toThrow();
  });

  it('I16 — conversationIdsForContexts batches BOTH context types and omits misses', async () => {
    const rel = await requestExpertRelationshipFactory();
    const kase = await caseEngagementFactory();
    const missing = randomUUID();

    expect(await conversationsRepository.conversationIdsForContexts([])).toEqual(new Map());

    const found = await conversationsRepository.conversationIdsForContexts([
      { contextType: 'relationship', contextId: rel.relationship.id },
      { contextType: 'engagement', contextId: kase.engagement.id },
      { contextType: 'engagement', contextId: missing },
    ]);

    expect(found.get(`relationship:${rel.relationship.id}`)).toBe(rel.conversationId);
    expect(found.get(`engagement:${kase.engagement.id}`)).toBe(kase.conversationId);
    expect(found.has(`engagement:${missing}`)).toBe(false);
    expect(found.size).toBe(2);
  });

  it('ensureManyForContexts fills only the misses', async () => {
    const rel = await requestExpertRelationshipFactory();
    const kase = await caseEngagementFactory();
    await db
      .update(conversationContexts)
      .set({ deletedAt: new Date() })
      .where(eq(conversationContexts.contextId, kase.engagement.id));

    const map = await conversationsRepository.ensureManyForContexts([
      { contextType: 'relationship', contextId: rel.relationship.id },
      { contextType: 'engagement', contextId: kase.engagement.id },
    ]);

    expect(map.get(`relationship:${rel.relationship.id}`)).toBe(rel.conversationId);
    const minted = map.get(`engagement:${kase.engagement.id}`);
    expect(minted).toBeDefined();
    expect(minted).not.toBe(kase.conversationId);
  });

  it('AC — a Case engagement has a conversation and NO relationship context row anywhere', async () => {
    const { engagement, conversationId } = await caseEngagementFactory();

    const contexts = await conversationsRepository.listContexts(conversationId);
    expect(contexts).toHaveLength(1);
    expect(contexts[0]?.contextType).toBe('engagement');
    expect(contexts[0]?.contextId).toBe(engagement.id);

    const relationshipRows = await db
      .select({ id: conversationContexts.id })
      .from(conversationContexts)
      .where(
        and(
          eq(conversationContexts.conversationId, conversationId),
          eq(conversationContexts.contextType, 'relationship')
        )
      );
    expect(relationshipRows).toHaveLength(0);
  });
});

describe('conversationsRepository messages', () => {
  it('posts a message and lists it', async () => {
    const { conversationId } = await requestExpertRelationshipFactory();
    const sender = await userFactory();

    const msg = await conversationsRepository.postMessage({
      conversationId,
      senderUserId: sender.id,
      body: '<p>Hi, a quick question on scope.</p>',
    });

    expect(msg.conversationId).toBe(conversationId);
    expect(msg.senderUserId).toBe(sender.id);
    expect(msg.sentDuringMeetingId).toBeNull();

    const list = await conversationsRepository.listMessages(conversationId, FULL);
    expect(list.map((m) => m.id)).toContain(msg.id);
  });

  it('I6 — postMessage persists sentDuringMeetingId when given, NULL when omitted', async () => {
    const { conversationId } = await requestExpertRelationshipFactory();
    const sender = await userFactory();
    const { meeting } = await meetingFactory({ contexts: [] });

    const inCall = await conversationsRepository.postMessage({
      conversationId,
      senderUserId: sender.id,
      body: '<p>During the call.</p>',
      sentDuringMeetingId: meeting.id,
    });
    const between = await conversationsRepository.postMessage({
      conversationId,
      senderUserId: sender.id,
      body: '<p>Between calls.</p>',
    });

    expect(inCall.sentDuringMeetingId).toBe(meeting.id);
    expect(between.sentDuringMeetingId).toBeNull();
  });

  it('lists messages chronologically and excludes soft-deleted', async () => {
    const { conversationId } = await requestExpertRelationshipFactory();
    const sender = await userFactory();

    const first = await conversationsRepository.postMessage({
      conversationId,
      senderUserId: sender.id,
      body: '<p>First.</p>',
    });
    const second = await conversationsRepository.postMessage({
      conversationId,
      senderUserId: sender.id,
      body: '<p>Second.</p>',
    });
    const deleted = await conversationsRepository.postMessage({
      conversationId,
      senderUserId: sender.id,
      body: '<p>Deleted.</p>',
    });
    await db
      .update(conversationMessages)
      .set({ deletedAt: new Date() })
      .where(eq(conversationMessages.id, deleted.id));

    const list = await conversationsRepository.listMessages(conversationId, FULL);
    const ids = list.map((m) => m.id);

    expect(ids).toEqual([first.id, second.id]); // chronological, deleted excluded
    for (let i = 1; i < list.length; i++) {
      const previous = list[i - 1];
      const current = list[i];
      if (previous === undefined || current === undefined) throw new Error('unexpected gap');
      expect(previous.createdAt.getTime()).toBeLessThanOrEqual(current.createdAt.getTime());
    }
  });

  it('throws on a non-existent conversation id (FK)', async () => {
    const sender = await userFactory();
    await expect(
      conversationsRepository.postMessage({
        conversationId: randomUUID(),
        senderUserId: sender.id,
        body: '<p>No conversation.</p>',
      })
    ).rejects.toThrow();
  });

  it('throws on a non-existent sender id (FK)', async () => {
    const { conversationId } = await requestExpertRelationshipFactory();
    await expect(
      conversationsRepository.postMessage({
        conversationId,
        senderUserId: randomUUID(),
        body: '<p>No sender.</p>',
      })
    ).rejects.toThrow();
  });
});

describe('conversationsRepository files', () => {
  it('adds a file and lists it', async () => {
    const { conversationId } = await requestExpertRelationshipFactory();
    const uploader = await userFactory();

    const file = await conversationsRepository.addFile({
      conversationId,
      uploadedByUserId: uploader.id,
      r2Key: `conversation-files/${randomUUID()}`,
      fileName: 'spec.pdf',
      contentType: 'application/pdf',
      sizeBytes: 1024,
    });

    expect(file.conversationId).toBe(conversationId);
    expect(file.uploadedByUserId).toBe(uploader.id);

    const list = await conversationsRepository.listFiles(conversationId, FULL);
    expect(list.map((f) => f.id)).toContain(file.id);
  });

  it('rejects a duplicate r2_key (unique index)', async () => {
    const { conversationId } = await requestExpertRelationshipFactory();
    const uploader = await userFactory();
    const dupKey = `conversation-files/${randomUUID()}`;

    await conversationsRepository.addFile({
      conversationId,
      uploadedByUserId: uploader.id,
      r2Key: dupKey,
      fileName: 'a.pdf',
      contentType: 'application/pdf',
      sizeBytes: 1,
    });

    // The first file persisted — assert it BEFORE provoking the violation.
    const before = await conversationsRepository.listFiles(conversationId, FULL);
    expect(before).toHaveLength(1);

    // The unique r2_key index rejects the duplicate. This insert is a single un-wrapped
    // statement, so its failure aborts the surrounding per-test transaction; we therefore
    // make it the test's last DB action and never query after it (a post-abort query throws
    // "current transaction is aborted"). Mirrors the FK-violation tests in this file.
    await expect(
      conversationsRepository.addFile({
        conversationId,
        uploadedByUserId: uploader.id,
        r2Key: dupKey,
        fileName: 'b.pdf',
        contentType: 'application/pdf',
        sizeBytes: 1,
      })
    ).rejects.toThrow();
  });

  it('excludes soft-deleted files from the list', async () => {
    const { conversationId } = await requestExpertRelationshipFactory();
    const uploader = await userFactory();
    const file = await conversationsRepository.addFile({
      conversationId,
      uploadedByUserId: uploader.id,
      r2Key: `conversation-files/${randomUUID()}`,
      fileName: 'gone.pdf',
      contentType: 'application/pdf',
      sizeBytes: 1,
    });
    await db
      .update(conversationFiles)
      .set({ deletedAt: new Date() })
      .where(eq(conversationFiles.id, file.id));

    const list = await conversationsRepository.listFiles(conversationId, FULL);
    expect(list.map((f) => f.id)).not.toContain(file.id);
  });

  it('throws on a non-existent conversation id (FK)', async () => {
    const uploader = await userFactory();
    await expect(
      conversationsRepository.addFile({
        conversationId: randomUUID(),
        uploadedByUserId: uploader.id,
        r2Key: `conversation-files/${randomUUID()}`,
        fileName: 'x.pdf',
        contentType: 'application/pdf',
        sizeBytes: 1,
      })
    ).rejects.toThrow();
  });

  it('throws on a non-existent uploader id (FK)', async () => {
    const { conversationId } = await requestExpertRelationshipFactory();
    await expect(
      conversationsRepository.addFile({
        conversationId,
        uploadedByUserId: randomUUID(),
        r2Key: `conversation-files/${randomUUID()}`,
        fileName: 'x.pdf',
        contentType: 'application/pdf',
        sizeBytes: 1,
      })
    ).rejects.toThrow();
  });
});

describe('conversationsRepository.listMessagesPage', () => {
  it('pages newest-first via keyset, returns chronological ascending with sender names', async () => {
    const { conversationId } = await requestExpertRelationshipFactory();
    const sender = await userFactory();
    const base = Date.parse('2026-06-01T00:00:00Z');
    for (let i = 1; i <= 5; i++) {
      await conversationMessageFactory({
        conversationId,
        senderUserId: sender.id,
        body: `<p>m${i}</p>`,
        createdAt: new Date(base + i * 1000),
      });
    }

    // Page 1 (no cursor): the NEWEST two, returned oldest→newest.
    const page1 = await conversationsRepository.listMessagesPage({
      conversationId,
      scope: FULL,
      limit: 2,
    });
    expect(page1.hasEarlier).toBe(true);
    expect(page1.messages.map((m) => m.body)).toEqual(['<p>m4</p>', '<p>m5</p>']);
    const [page1Oldest] = page1.messages;
    if (page1Oldest === undefined) throw new Error('expected a first message on page 1');
    expect(page1Oldest.senderFirstName).toBe(sender.firstName);
    expect(page1Oldest.senderLastName).toBe(sender.lastName);

    // Page 2: strictly EARLIER than page 1's oldest — no overlap.
    const page2 = await conversationsRepository.listMessagesPage({
      conversationId,
      scope: FULL,
      before: { createdAt: page1Oldest.createdAt, id: page1Oldest.id },
      limit: 2,
    });
    expect(page2.hasEarlier).toBe(true);
    expect(page2.messages.map((m) => m.body)).toEqual(['<p>m2</p>', '<p>m3</p>']);

    // Page 3: the final remainder — hasEarlier flips false.
    const [page2Oldest] = page2.messages;
    if (page2Oldest === undefined) throw new Error('expected a first message on page 2');
    const page3 = await conversationsRepository.listMessagesPage({
      conversationId,
      scope: FULL,
      before: { createdAt: page2Oldest.createdAt, id: page2Oldest.id },
      limit: 2,
    });
    expect(page3.hasEarlier).toBe(false);
    expect(page3.messages.map((m) => m.body)).toEqual(['<p>m1</p>']);
  });

  it('breaks same-timestamp ties by id — no duplicates or gaps across pages', async () => {
    const { conversationId } = await requestExpertRelationshipFactory();
    const sender = await userFactory();
    const at = new Date('2026-06-02T00:00:00Z');
    const idA = '00000000-0000-4000-8000-00000000000a';
    const idB = '00000000-0000-4000-8000-00000000000b';
    const idC = '00000000-0000-4000-8000-00000000000c';
    for (const id of [idA, idB, idC]) {
      await conversationMessageFactory({
        conversationId,
        senderUserId: sender.id,
        body: `<p>${id}</p>`,
        createdAt: at,
        id,
      });
    }

    // Internal order is (created_at DESC, id DESC) → c, b, a. Page of 2 → [c, b] →
    // chronological [b, c].
    const page1 = await conversationsRepository.listMessagesPage({
      conversationId,
      scope: FULL,
      limit: 2,
    });
    expect(page1.messages.map((m) => m.id)).toEqual([idB, idC]);
    expect(page1.hasEarlier).toBe(true);

    // Cursor on (same timestamp, idB) → strict tuple < returns only idA.
    const [oldest] = page1.messages;
    if (oldest === undefined) throw new Error('expected a first message on page 1');
    const page2 = await conversationsRepository.listMessagesPage({
      conversationId,
      scope: FULL,
      before: { createdAt: oldest.createdAt, id: oldest.id },
      limit: 2,
    });
    expect(page2.messages.map((m) => m.id)).toEqual([idA]);
    expect(page2.hasEarlier).toBe(false);
  });

  it('excludes soft-deleted messages from pages and from hasEarlier', async () => {
    const { conversationId } = await requestExpertRelationshipFactory();
    const sender = await userFactory();
    const base = Date.parse('2026-06-03T00:00:00Z');
    const live1 = await conversationMessageFactory({
      conversationId,
      senderUserId: sender.id,
      body: '<p>live-1</p>',
      createdAt: new Date(base),
    });
    await conversationMessageFactory({
      conversationId,
      senderUserId: sender.id,
      body: '<p>deleted</p>',
      createdAt: new Date(base + 1000),
      deletedAt: new Date(),
    });
    const live2 = await conversationMessageFactory({
      conversationId,
      senderUserId: sender.id,
      body: '<p>live-2</p>',
      createdAt: new Date(base + 2000),
    });

    // 2 live + 1 deleted with limit 2: the deleted row must not appear AND must not count
    // as an "earlier" row.
    const page = await conversationsRepository.listMessagesPage({
      conversationId,
      scope: FULL,
      limit: 2,
    });
    expect(page.messages.map((m) => m.id)).toEqual([live1.id, live2.id]);
    expect(page.hasEarlier).toBe(false);
  });
});

describe('the meeting-level guest read filter', () => {
  it('I7/I9 — a meeting scope returns EXACTLY that call, excluding NULL-meeting messages; full returns all', async () => {
    const { conversationId } = await requestExpertRelationshipFactory();
    const sender = await userFactory();
    const meetingA = (await meetingFactory({ contexts: [] })).meeting;
    const meetingB = (await meetingFactory({ contexts: [] })).meeting;
    const base = Date.parse('2026-06-10T00:00:00Z');

    const duringA = await conversationMessageFactory({
      conversationId,
      senderUserId: sender.id,
      body: '<p>in call A</p>',
      createdAt: new Date(base),
      sentDuringMeetingId: meetingA.id,
    });
    const duringB = await conversationMessageFactory({
      conversationId,
      senderUserId: sender.id,
      body: '<p>in call B</p>',
      createdAt: new Date(base + 1000),
      sentDuringMeetingId: meetingB.id,
    });
    const betweenCalls = await conversationMessageFactory({
      conversationId,
      senderUserId: sender.id,
      body: '<p>between calls</p>',
      createdAt: new Date(base + 2000),
    });

    const scopedList = await conversationsRepository.listMessages(conversationId, {
      kind: 'meeting',
      meetingId: meetingA.id,
    });
    expect(scopedList.map((m) => m.id)).toEqual([duringA.id]);

    const scopedPage = await conversationsRepository.listMessagesPage({
      conversationId,
      scope: { kind: 'meeting', meetingId: meetingA.id },
      limit: 50,
    });
    expect(scopedPage.messages.map((m) => m.id)).toEqual([duringA.id]);
    // The NULL-meeting message is EXCLUDED — the security AC.
    expect(scopedPage.messages.map((m) => m.id)).not.toContain(betweenCalls.id);
    expect(scopedPage.messages.map((m) => m.id)).not.toContain(duringB.id);

    const full = await conversationsRepository.listMessagesPage({
      conversationId,
      scope: FULL,
      limit: 50,
    });
    expect(full.messages.map((m) => m.id)).toEqual([duringA.id, duringB.id, betweenCalls.id]);
  });

  it('I8 — listFiles under a meeting scope returns [] even when live files exist', async () => {
    const { conversationId } = await requestExpertRelationshipFactory();
    const uploader = await userFactory();
    const { meeting } = await meetingFactory({ contexts: [] });
    await conversationFileFactory({
      conversationId,
      uploadedByUserId: uploader.id,
      createdAt: new Date('2026-06-11T00:00:00Z'),
    });

    expect(await conversationsRepository.listFiles(conversationId, FULL)).toHaveLength(1);
    expect(
      await conversationsRepository.listFiles(conversationId, {
        kind: 'meeting',
        meetingId: meeting.id,
      })
    ).toEqual([]);
  });

  it('I10 — deleting the meeting SET-NULLs the column, the message survives, and it falls OUT of a meeting scope', async () => {
    const { conversationId } = await requestExpertRelationshipFactory();
    const sender = await userFactory();
    const { meeting } = await meetingFactory({ contexts: [] });
    const message = await conversationMessageFactory({
      conversationId,
      senderUserId: sender.id,
      body: '<p>in call</p>',
      createdAt: new Date('2026-06-12T00:00:00Z'),
      sentDuringMeetingId: meeting.id,
    });

    await db.delete(meetings).where(eq(meetings.id, meeting.id));

    const survivors = await conversationsRepository.listMessages(conversationId, FULL);
    expect(survivors.map((m) => m.id)).toEqual([message.id]);
    expect(survivors[0]?.sentDuringMeetingId).toBeNull();

    // FAIL-CLOSED DIRECTION: nulling REMOVES visibility rather than granting it.
    expect(
      await conversationsRepository.listMessages(conversationId, {
        kind: 'meeting',
        meetingId: meeting.id,
      })
    ).toEqual([]);
  });
});

describe('conversationsRepository.listThreadSummaries', () => {
  it('returns [] for empty input and the zero shape for an empty thread', async () => {
    const { conversationId } = await requestExpertRelationshipFactory();
    const viewer = await userFactory();

    expect(
      await conversationsRepository.listThreadSummaries({
        conversationIds: [],
        viewerUserId: viewer.id,
      })
    ).toEqual([]);

    const summaries = await conversationsRepository.listThreadSummaries({
      conversationIds: [conversationId],
      viewerUserId: viewer.id,
    });
    expect(summaries).toEqual([
      {
        conversationId,
        latestMessage: null,
        latestInboundActivityAt: null,
        latestOutboundMessageAt: null,
        fileCount: 0,
        lastReadAt: null,
      },
    ]);
  });

  it('latestOutboundMessageAt is the viewer’s newest LIVE message, whoever wrote last', async () => {
    const { conversationId } = await requestExpertRelationshipFactory();
    const viewer = await userFactory();
    const other = await userFactory();
    const base = Date.parse('2026-06-03T00:00:00Z');

    const own = await conversationMessageFactory({
      conversationId,
      senderUserId: viewer.id,
      createdAt: new Date(base),
    });
    // A newer own message that was deleted, and a newer message from the other party: neither
    // moves the viewer's outbound instant.
    await conversationMessageFactory({
      conversationId,
      senderUserId: viewer.id,
      createdAt: new Date(base + 1000),
      deletedAt: new Date(base + 1500),
    });
    await conversationMessageFactory({
      conversationId,
      senderUserId: other.id,
      createdAt: new Date(base + 2000),
    });

    const [asViewer] = await conversationsRepository.listThreadSummaries({
      conversationIds: [conversationId],
      viewerUserId: viewer.id,
    });
    expect(asViewer?.latestOutboundMessageAt?.getTime()).toBe(own.createdAt.getTime());

    const [asStranger] = await conversationsRepository.listThreadSummaries({
      conversationIds: [conversationId],
      viewerUserId: (await userFactory()).id,
    });
    expect(asStranger?.latestOutboundMessageAt).toBeNull();
  });

  it('I12 — batches N threads in input order: latest any-sender message, inbound excludes viewer, files count toward inbound', async () => {
    const viewer = await userFactory({ firstName: 'Priya' });
    const other = await userFactory();
    const a = await requestExpertRelationshipFactory();
    const b = await requestExpertRelationshipFactory();
    const base = Date.parse('2026-06-04T00:00:00Z');

    // Thread A: other m1 → viewer m2 (newest message) → other FILE (newest inbound
    // overall) — and the viewer marked read in between.
    await conversationMessageFactory({
      conversationId: a.conversationId,
      senderUserId: other.id,
      body: '<p>a-inbound</p>',
      createdAt: new Date(base),
    });
    const aViewerMsg = await conversationMessageFactory({
      conversationId: a.conversationId,
      senderUserId: viewer.id,
      body: '<p>a-own-latest</p>',
      createdAt: new Date(base + 1000),
    });
    const aInboundFile = await conversationFileFactory({
      conversationId: a.conversationId,
      uploadedByUserId: other.id,
      createdAt: new Date(base + 2000),
    });
    const aReadAt = new Date(base + 500);
    await conversationsRepository.markThreadRead({
      conversationId: a.conversationId,
      userId: viewer.id,
      at: aReadAt,
    });

    // Thread B: file-only — other's file at base, viewer's NEWER file at base+1000 (own
    // activity must not count as inbound; both count for size).
    const bInboundFile = await conversationFileFactory({
      conversationId: b.conversationId,
      uploadedByUserId: other.id,
      createdAt: new Date(base),
    });
    await conversationFileFactory({
      conversationId: b.conversationId,
      uploadedByUserId: viewer.id,
      createdAt: new Date(base + 1000),
    });

    const summaries = await conversationsRepository.listThreadSummaries({
      conversationIds: [a.conversationId, b.conversationId],
      viewerUserId: viewer.id,
    });
    expect(summaries.map((s) => s.conversationId)).toEqual([a.conversationId, b.conversationId]);
    const [summaryA, summaryB] = summaries;
    if (summaryA === undefined || summaryB === undefined) {
      throw new Error('expected one summary per input id');
    }

    // A: preview = newest message ANY sender (the viewer's own); inbound = the other
    // party's newer FILE (max across message/file legs).
    expect(summaryA.latestMessage?.id).toBe(aViewerMsg.id);
    expect(summaryA.latestMessage?.senderUserId).toBe(viewer.id);
    expect(summaryA.latestMessage?.senderFirstName).toBe('Priya');
    expect(summaryA.latestInboundActivityAt?.getTime()).toBe(aInboundFile.createdAt.getTime());
    expect(summaryA.fileCount).toBe(1);
    expect(summaryA.lastReadAt?.getTime()).toBe(aReadAt.getTime());
    expect(summaryA.latestOutboundMessageAt?.getTime()).toBe(aViewerMsg.createdAt.getTime());

    // B: no messages at all; inbound = the OTHER party's older file (the viewer's newer
    // upload is excluded); fileCount counts both.
    expect(summaryB.latestMessage).toBeNull();
    expect(summaryB.latestInboundActivityAt?.getTime()).toBe(bInboundFile.createdAt.getTime());
    expect(summaryB.fileCount).toBe(2);
    expect(summaryB.lastReadAt).toBeNull();
    // The viewer's own upload is not a message.
    expect(summaryB.latestOutboundMessageAt).toBeNull();

    // Unknown ids still get exactly one empty element, in input order.
    const unknown = randomUUID();
    const withUnknown = await conversationsRepository.listThreadSummaries({
      conversationIds: [unknown, a.conversationId],
      viewerUserId: viewer.id,
    });
    expect(withUnknown.map((s) => s.conversationId)).toEqual([unknown, a.conversationId]);
    expect(withUnknown[0]?.latestMessage).toBeNull();
    expect(withUnknown[0]?.fileCount).toBe(0);
  });

  it('excludes soft-deleted messages, files, and read states from every leg', async () => {
    const { conversationId } = await requestExpertRelationshipFactory();
    const viewer = await userFactory();
    const other = await userFactory({ firstName: 'Dana' });
    const base = Date.parse('2026-06-05T00:00:00Z');

    const liveMsg = await conversationMessageFactory({
      conversationId,
      senderUserId: other.id,
      body: '<p>live</p>',
      createdAt: new Date(base),
    });
    // Newer but soft-deleted message/file must influence NOTHING.
    await conversationMessageFactory({
      conversationId,
      senderUserId: other.id,
      body: '<p>deleted</p>',
      createdAt: new Date(base + 1000),
      deletedAt: new Date(),
    });
    await conversationFileFactory({
      conversationId,
      uploadedByUserId: other.id,
      createdAt: new Date(base + 2000),
      deletedAt: new Date(),
    });
    // Soft-deleted read state for the viewer → lastReadAt null.
    await db.insert(conversationReadStates).values({
      conversationId,
      userId: viewer.id,
      lastReadAt: new Date(base),
      deletedAt: new Date(),
    });
    // ANOTHER user's live read state must not leak into the viewer's summary.
    await conversationsRepository.markThreadRead({
      conversationId,
      userId: other.id,
      at: new Date(base + 3000),
    });

    const summaries = await conversationsRepository.listThreadSummaries({
      conversationIds: [conversationId],
      viewerUserId: viewer.id,
    });
    const [summary] = summaries;
    if (summary === undefined) throw new Error('expected one summary');

    expect(summary.latestMessage?.id).toBe(liveMsg.id);
    expect(summary.latestMessage?.senderFirstName).toBe('Dana');
    expect(summary.latestInboundActivityAt?.getTime()).toBe(liveMsg.createdAt.getTime());
    expect(summary.fileCount).toBe(0);
    expect(summary.lastReadAt).toBeNull();
  });

  it('I13 — excludes a SOFT-DELETED conversation (the behaviour change from driving off `conversations`)', async () => {
    const { conversationId } = await requestExpertRelationshipFactory();
    const sender = await userFactory();
    await conversationMessageFactory({
      conversationId,
      senderUserId: sender.id,
      body: '<p>hello</p>',
      createdAt: new Date('2026-06-13T00:00:00Z'),
    });

    await db
      .update(conversations)
      .set({ deletedAt: new Date() })
      .where(eq(conversations.id, conversationId));

    const summaries = await conversationsRepository.listThreadSummaries({
      conversationIds: [conversationId],
      viewerUserId: sender.id,
    });
    // One element per INPUT id is still the contract — but it is the EMPTY shape.
    expect(summaries).toHaveLength(1);
    expect(summaries[0]?.latestMessage).toBeNull();
    expect(summaries[0]?.fileCount).toBe(0);
  });
});

describe('conversationsRepository.latestMessagesForRelationships', () => {
  it('I14 — newest live message per relationship, skips relationships with none, empty input ⇒ no query', async () => {
    expect(await conversationsRepository.latestMessagesForRelationships([])).toEqual(new Map());

    const withMessages = await requestExpertRelationshipFactory();
    const withoutMessages = await requestExpertRelationshipFactory();
    const sender = await userFactory();
    const base = Date.parse('2026-06-14T00:00:00Z');

    await conversationMessageFactory({
      conversationId: withMessages.conversationId,
      senderUserId: sender.id,
      body: '<p>older</p>',
      createdAt: new Date(base),
    });
    const newest = await conversationMessageFactory({
      conversationId: withMessages.conversationId,
      senderUserId: sender.id,
      body: '<p>newest</p>',
      createdAt: new Date(base + 2000),
    });
    // A newer SOFT-DELETED message must not win.
    await conversationMessageFactory({
      conversationId: withMessages.conversationId,
      senderUserId: sender.id,
      body: '<p>deleted</p>',
      createdAt: new Date(base + 3000),
      deletedAt: new Date(),
    });

    const map = await conversationsRepository.latestMessagesForRelationships([
      withMessages.relationship.id,
      withoutMessages.relationship.id,
      randomUUID(),
    ]);

    expect(map.get(withMessages.relationship.id)?.id).toBe(newest.id);
    expect(map.get(withMessages.relationship.id)?.createdAt.getTime()).toBe(base + 2000);
    expect(map.has(withoutMessages.relationship.id)).toBe(false);
    expect(map.size).toBe(1);
  });

  it('never reaches an ENGAGEMENT-anchored thread through the relationship label', async () => {
    const { relationship, conversationId } = await requestExpertRelationshipFactory();
    const { engagement } = await caseEngagementFactory();
    const sender = await userFactory();

    // Carry-over: the SAME conversation also names the engagement.
    await db
      .update(conversationContexts)
      .set({ deletedAt: new Date() })
      .where(eq(conversationContexts.contextId, engagement.id));
    await conversationsRepository.attachContext({
      conversationId,
      contextType: 'engagement',
      contextId: engagement.id,
    });
    const message = await conversationMessageFactory({
      conversationId,
      senderUserId: sender.id,
      body: '<p>carried over</p>',
      createdAt: new Date('2026-06-15T00:00:00Z'),
    });

    // Looked up by RELATIONSHIP id — exactly one entry, not two.
    const map = await conversationsRepository.latestMessagesForRelationships([
      relationship.id,
      engagement.id,
    ]);
    expect(map.get(relationship.id)?.id).toBe(message.id);
    expect(map.has(engagement.id)).toBe(false);
  });
});

describe('conversationsRepository.latestChatActivityAtForEngagements (BAL-572)', () => {
  const DAY_MS = 86_400_000;
  const daysAgo = (days: number): Date => new Date(Date.now() - days * DAY_MS);

  const read = (ids: string[]): Promise<Map<string, Date | null>> =>
    conversationsRepository.latestChatActivityAtForEngagements(ids);

  /** A live case — the factory mints its `engagement` thread — and a user to write into it. */
  async function seedCase(): Promise<{
    engagementId: string;
    conversationId: string;
    userId: string;
  }> {
    const { engagement, conversationId } = await caseEngagementFactory();
    const user = await userFactory();
    return { engagementId: engagement.id, conversationId, userId: user.id };
  }

  /** One meeting carrying one live context of `contextType` on `engagementId`. */
  async function seedMeeting(
    engagementId: string,
    contextType: 'case' | 'project_kickoff' = 'case',
    values: Partial<NewMeeting> = {}
  ): Promise<string> {
    const { meeting } = await meetingFactory({
      contexts: [{ contextType, contextId: engagementId }],
      values,
    });
    return meeting.id;
  }

  it('1 — empty input returns an empty Map without querying', async () => {
    const select = vi.spyOn(db, 'select');
    try {
      const result = await read([]);

      expect(result.size).toBe(0);
      expect(select).not.toHaveBeenCalled();
    } finally {
      select.mockRestore();
    }
  });

  it('2 — pre-fills EVERY requested id: a messaged case, an empty thread and an unknown id', async () => {
    const messaged = await seedCase();
    const empty = await seedCase();
    const unknown = randomUUID();
    const message = await conversationMessageFactory({
      conversationId: messaged.conversationId,
      senderUserId: messaged.userId,
      createdAt: daysAgo(2),
    });

    const result = await read([messaged.engagementId, empty.engagementId, unknown]);

    expect(result.size).toBe(3);
    expect(result).toEqual(
      new Map([
        [messaged.engagementId, message.createdAt],
        [empty.engagementId, null],
        [unknown, null],
      ])
    );
  });

  it('3 — the NEWEST of several messages wins, whatever the insert order, as a real Date', async () => {
    const kase = await seedCase();
    const seed = (days: number): Promise<{ id: string; createdAt: Date }> =>
      conversationMessageFactory({
        conversationId: kase.conversationId,
        senderUserId: kase.userId,
        createdAt: daysAgo(days),
      });
    await seed(5);
    const newest = await seed(1);
    await seed(3);

    const value = (await read([kase.engagementId])).get(kase.engagementId);

    expect(value).toBeInstanceOf(Date);
    expect(value?.getTime()).toBe(newest.createdAt.getTime());
  });

  it('4 — a newer SOFT-DELETED message is ignored; a thread whose only message is deleted reads null', async () => {
    const mixed = await seedCase();
    const onlyDeleted = await seedCase();
    const live = await conversationMessageFactory({
      conversationId: mixed.conversationId,
      senderUserId: mixed.userId,
      createdAt: daysAgo(5),
    });
    for (const kase of [mixed, onlyDeleted]) {
      await conversationMessageFactory({
        conversationId: kase.conversationId,
        senderUserId: kase.userId,
        createdAt: daysAgo(1),
        deletedAt: daysAgo(1),
      });
    }

    expect(await read([mixed.engagementId, onlyDeleted.engagementId])).toEqual(
      new Map([
        [mixed.engagementId, live.createdAt],
        [onlyDeleted.engagementId, null],
      ])
    );
  });

  it('5 — a SOFT-DELETED conversation and a SOFT-DELETED context each read null, message and file alike', async () => {
    const deletedThread = await seedCase();
    const deletedContext = await seedCase();
    for (const kase of [deletedThread, deletedContext]) {
      await conversationMessageFactory({
        conversationId: kase.conversationId,
        senderUserId: kase.userId,
        createdAt: daysAgo(2),
      });
      await conversationFileFactory({
        conversationId: kase.conversationId,
        uploadedByUserId: kase.userId,
        createdAt: daysAgo(1),
      });
    }
    await db
      .update(conversations)
      .set({ deletedAt: new Date() })
      .where(eq(conversations.id, deletedThread.conversationId));
    await db
      .update(conversationContexts)
      .set({ deletedAt: new Date() })
      .where(eq(conversationContexts.contextId, deletedContext.engagementId));

    expect(await read([deletedThread.engagementId, deletedContext.engagementId])).toEqual(
      new Map([
        [deletedThread.engagementId, null],
        [deletedContext.engagementId, null],
      ])
    );
  });

  it('6 — a `relationship`-labelled thread is never read, even on the same uuid as a case', async () => {
    const author = await userFactory();
    const bareId = randomUUID();
    const relationshipOnly = await conversationFactory({
      contextType: 'relationship',
      contextId: bareId,
    });
    await conversationMessageFactory({
      conversationId: relationshipOnly.conversation.id,
      senderUserId: author.id,
      createdAt: daysAgo(1),
    });
    await conversationFileFactory({
      conversationId: relationshipOnly.conversation.id,
      uploadedByUserId: author.id,
      createdAt: daysAgo(1),
    });

    expect(await read([bareId])).toEqual(new Map([[bareId, null]]));

    // The same uuid under BOTH labels reads the engagement thread, never the newer
    // relationship message.
    const kase = await seedCase();
    const caseMessage = await conversationMessageFactory({
      conversationId: kase.conversationId,
      senderUserId: kase.userId,
      createdAt: daysAgo(5),
    });
    const shadow = await conversationFactory({
      contextType: 'relationship',
      contextId: kase.engagementId,
    });
    await conversationMessageFactory({
      conversationId: shadow.conversation.id,
      senderUserId: author.id,
      createdAt: daysAgo(1),
    });

    expect(await read([kase.engagementId])).toEqual(
      new Map([[kase.engagementId, caseMessage.createdAt]])
    );
  });

  it('7 — a message sent from the in-call panel counts', async () => {
    const kase = await seedCase();
    const inCall = await conversationMessageFactory({
      conversationId: kase.conversationId,
      senderUserId: kase.userId,
      createdAt: daysAgo(3),
      sentDuringMeetingId: await seedMeeting(kase.engagementId),
    });

    expect(await read([kase.engagementId])).toEqual(
      new Map([[kase.engagementId, inCall.createdAt]])
    );
  });

  it('8 — either party counts: an expert-only thread, a client-only thread, an expert-uploaded file', async () => {
    const expert = await expertDraftFactory();
    const seedParties = async (): Promise<{
      engagementId: string;
      conversationId: string;
      clientUserId: string;
    }> => {
      const { engagement, conversationId, clientMemberUserId } = await caseEngagementFactory({
        expertProfileId: expert.id,
        withClientMember: true,
      });
      if (clientMemberUserId === undefined) throw new Error('expected a client member');
      return { engagementId: engagement.id, conversationId, clientUserId: clientMemberUserId };
    };
    const expertOnly = await seedParties();
    const clientOnly = await seedParties();
    const expertFile = await seedParties();

    const fromExpert = await conversationMessageFactory({
      conversationId: expertOnly.conversationId,
      senderUserId: expert.userId,
      createdAt: daysAgo(3),
    });
    const fromClient = await conversationMessageFactory({
      conversationId: clientOnly.conversationId,
      senderUserId: clientOnly.clientUserId,
      createdAt: daysAgo(4),
    });
    const file = await conversationFileFactory({
      conversationId: expertFile.conversationId,
      uploadedByUserId: expert.userId,
      createdAt: daysAgo(2),
    });

    expect(
      await read([expertOnly.engagementId, clientOnly.engagementId, expertFile.engagementId])
    ).toEqual(
      new Map([
        [expertOnly.engagementId, fromExpert.createdAt],
        [clientOnly.engagementId, fromClient.createdAt],
        [expertFile.engagementId, file.createdAt],
      ])
    );
  });

  it('9 — NO `now` bound: a message dated tomorrow is returned as-is', async () => {
    const kase = await seedCase();
    const tomorrow = new Date(Date.now() + DAY_MS);
    await conversationMessageFactory({
      conversationId: kase.conversationId,
      senderUserId: kase.userId,
      createdAt: tomorrow,
    });

    expect(await read([kase.engagementId])).toEqual(new Map([[kase.engagementId, tomorrow]]));
  });

  it('10 — a case-chat FILE with no message reads as the file', async () => {
    const kase = await seedCase();
    const file = await conversationFileFactory({
      conversationId: kase.conversationId,
      uploadedByUserId: kase.userId,
      createdAt: daysAgo(4),
    });

    expect(await read([kase.engagementId])).toEqual(new Map([[kase.engagementId, file.createdAt]]));
  });

  it('11 — the newer of message and file wins, in either order', async () => {
    const messageNewer = await seedCase();
    const fileNewer = await seedCase();
    const newerMessage = await conversationMessageFactory({
      conversationId: messageNewer.conversationId,
      senderUserId: messageNewer.userId,
      createdAt: daysAgo(2),
    });
    await conversationFileFactory({
      conversationId: messageNewer.conversationId,
      uploadedByUserId: messageNewer.userId,
      createdAt: daysAgo(5),
    });
    await conversationMessageFactory({
      conversationId: fileNewer.conversationId,
      senderUserId: fileNewer.userId,
      createdAt: daysAgo(5),
    });
    const newerFile = await conversationFileFactory({
      conversationId: fileNewer.conversationId,
      uploadedByUserId: fileNewer.userId,
      createdAt: daysAgo(2),
    });

    expect(await read([messageNewer.engagementId, fileNewer.engagementId])).toEqual(
      new Map([
        [messageNewer.engagementId, newerMessage.createdAt],
        [fileNewer.engagementId, newerFile.createdAt],
      ])
    );
  });

  it('12 — a newer SOFT-DELETED file is ignored; a thread whose only file is deleted reads null', async () => {
    const mixed = await seedCase();
    const onlyDeleted = await seedCase();
    const live = await conversationFileFactory({
      conversationId: mixed.conversationId,
      uploadedByUserId: mixed.userId,
      createdAt: daysAgo(5),
    });
    for (const kase of [mixed, onlyDeleted]) {
      await conversationFileFactory({
        conversationId: kase.conversationId,
        uploadedByUserId: kase.userId,
        createdAt: daysAgo(1),
        deletedAt: daysAgo(1),
      });
    }

    expect(await read([mixed.engagementId, onlyDeleted.engagementId])).toEqual(
      new Map([
        [mixed.engagementId, live.createdAt],
        [onlyDeleted.engagementId, null],
      ])
    );
  });

  it.each(['chat', 'files_tab'] as const)(
    '13 — an in-call upload from `%s` on a live case meeting counts, with an empty thread',
    async (source) => {
      const kase = await seedCase();
      const upload = await meetingFileFactory({
        meetingId: await seedMeeting(kase.engagementId),
        source,
        createdAt: daysAgo(3),
      });

      expect(await read([kase.engagementId])).toEqual(
        new Map([[kase.engagementId, upload.createdAt]])
      );
    }
  );

  it('14 — the newer of the thread and an in-call upload wins, in either order', async () => {
    const uploadNewer = await seedCase();
    const messageNewer = await seedCase();
    await conversationMessageFactory({
      conversationId: uploadNewer.conversationId,
      senderUserId: uploadNewer.userId,
      createdAt: daysAgo(5),
    });
    const newerUpload = await meetingFileFactory({
      meetingId: await seedMeeting(uploadNewer.engagementId),
      source: 'chat',
      createdAt: daysAgo(2),
    });
    const newerMessage = await conversationMessageFactory({
      conversationId: messageNewer.conversationId,
      senderUserId: messageNewer.userId,
      createdAt: daysAgo(2),
    });
    await meetingFileFactory({
      meetingId: await seedMeeting(messageNewer.engagementId),
      source: 'files_tab',
      createdAt: daysAgo(5),
    });

    expect(await read([uploadNewer.engagementId, messageNewer.engagementId])).toEqual(
      new Map([
        [uploadNewer.engagementId, newerUpload.createdAt],
        [messageNewer.engagementId, newerMessage.createdAt],
      ])
    );
  });

  it('15 — an upload reads null when its row, its meeting or its case context is soft-deleted, or its meeting is not a case meeting', async () => {
    const deletedFile = await seedCase();
    const deletedMeeting = await seedCase();
    const deletedContext = await seedCase();
    const kickoffOnly = await seedCase();
    const control = await seedCase();

    await meetingFileFactory({
      meetingId: await seedMeeting(deletedFile.engagementId),
      source: 'chat',
      createdAt: daysAgo(1),
      deletedAt: daysAgo(1),
    });
    // `meetingFactory` leaves the context row LIVE, so only the meeting's own `deleted_at`
    // can exclude this one.
    await meetingFileFactory({
      meetingId: await seedMeeting(deletedMeeting.engagementId, 'case', { deletedAt: new Date() }),
      source: 'chat',
      createdAt: daysAgo(1),
    });
    const detachedMeetingId = await seedMeeting(deletedContext.engagementId);
    await db
      .update(meetingContexts)
      .set({ deletedAt: new Date() })
      .where(eq(meetingContexts.meetingId, detachedMeetingId));
    await meetingFileFactory({
      meetingId: detachedMeetingId,
      source: 'chat',
      createdAt: daysAgo(1),
    });
    await meetingFileFactory({
      meetingId: await seedMeeting(kickoffOnly.engagementId, 'project_kickoff'),
      source: 'chat',
      createdAt: daysAgo(1),
    });
    const controlUpload = await meetingFileFactory({
      meetingId: await seedMeeting(control.engagementId),
      source: 'chat',
      createdAt: daysAgo(1),
    });

    expect(
      await read([
        deletedFile.engagementId,
        deletedMeeting.engagementId,
        deletedContext.engagementId,
        kickoffOnly.engagementId,
        control.engagementId,
      ])
    ).toEqual(
      new Map([
        [deletedFile.engagementId, null],
        [deletedMeeting.engagementId, null],
        [deletedContext.engagementId, null],
        [kickoffOnly.engagementId, null],
        [control.engagementId, controlUpload.createdAt],
      ])
    );
  });

  it('16 — an engagement with an upload but NO conversation at all still reads its upload', async () => {
    const kase = await seedCase();
    // A hard delete cascades the context row, so no thread row exists for this id at all.
    await db.delete(conversations).where(eq(conversations.id, kase.conversationId));
    const upload = await meetingFileFactory({
      meetingId: await seedMeeting(kase.engagementId),
      source: 'files_tab',
      createdAt: daysAgo(6),
    });

    expect(await read([kase.engagementId])).toEqual(
      new Map([[kase.engagementId, upload.createdAt]])
    );
  });

  it('17 — a recording and a transcript on a live case meeting are NOT chat activity', async () => {
    const kase = await seedCase();
    const meetingId = await seedMeeting(kase.engagementId);
    await meetingRecordingFactory({ meetingId, status: 'ready', createdAt: daysAgo(1) });
    await transcriptFactory({
      engagementId: kase.engagementId,
      meetingId,
      values: { createdAt: daysAgo(1) },
    });

    expect(await read([kase.engagementId])).toEqual(new Map([[kase.engagementId, null]]));
  });

  it('18 — CROSS-CASE ISOLATION: an unrequested case and a non-case meeting never leak into a requested one', async () => {
    const a = await seedCase();
    const b = await seedCase();
    const c = await seedCase();

    // Requested A: message 10d, case-chat file 9d, in-call upload 8d.
    await conversationMessageFactory({
      conversationId: a.conversationId,
      senderUserId: a.userId,
      createdAt: daysAgo(10),
    });
    await conversationFileFactory({
      conversationId: a.conversationId,
      uploadedByUserId: a.userId,
      createdAt: daysAgo(9),
    });
    const aUpload = await meetingFileFactory({
      meetingId: await seedMeeting(a.engagementId),
      source: 'chat',
      createdAt: daysAgo(8),
    });

    // Requested B: an empty thread, a live case meeting with NO upload, and a
    // `project_kickoff` meeting on B's id that DOES carry a newer upload.
    await seedMeeting(b.engagementId);
    await meetingFileFactory({
      meetingId: await seedMeeting(b.engagementId, 'project_kickoff'),
      source: 'chat',
      createdAt: daysAgo(1),
    });

    // UNREQUESTED C: a message, a file and an upload, each newer than anything above.
    await conversationMessageFactory({
      conversationId: c.conversationId,
      senderUserId: c.userId,
      createdAt: daysAgo(1),
    });
    await conversationFileFactory({
      conversationId: c.conversationId,
      uploadedByUserId: c.userId,
      createdAt: daysAgo(1),
    });
    await meetingFileFactory({
      meetingId: await seedMeeting(c.engagementId),
      source: 'files_tab',
      createdAt: daysAgo(1),
    });

    const result = await read([a.engagementId, b.engagementId]);

    expect(result.size).toBe(2);
    expect(result).toEqual(
      new Map([
        [a.engagementId, aUpload.createdAt],
        [b.engagementId, null],
      ])
    );
  });
});

describe('conversationsRepository.unreadSummaryFor', () => {
  it('I15 — counts only OTHER users activity strictly after the watermark; no watermark counts everything', async () => {
    const { conversationId } = await requestExpertRelationshipFactory();
    const viewer = await userFactory();
    const other = await userFactory();
    const base = Date.parse('2026-06-16T00:00:00Z');

    await conversationMessageFactory({
      conversationId,
      senderUserId: other.id,
      body: '<p>inbound-1</p>',
      createdAt: new Date(base),
    });
    await conversationMessageFactory({
      conversationId,
      senderUserId: viewer.id,
      body: '<p>own</p>',
      createdAt: new Date(base + 1000),
    });
    const inbound2 = await conversationMessageFactory({
      conversationId,
      senderUserId: other.id,
      body: '<p>inbound-2</p>',
      createdAt: new Date(base + 2000),
    });

    // No watermark yet → everything inbound counts.
    const noWatermark = await conversationsRepository.unreadSummaryFor({
      conversationId,
      viewerUserId: viewer.id,
    });
    expect(noWatermark.unreadMessageCount).toBe(2);
    expect(noWatermark.unreadFileCount).toBe(0);
    expect(noWatermark.latestInboundAt?.getTime()).toBe(base + 2000);
    expect(noWatermark.latestInboundSenderUserId).toBe(other.id);
    expect(noWatermark.latestInboundBody).toBe('<p>inbound-2</p>');
    expect(noWatermark.latestInboundFileName).toBeNull();

    // Watermark between the two inbound messages → only the later one counts.
    await conversationsRepository.markThreadRead({
      conversationId,
      userId: viewer.id,
      at: new Date(base + 1500),
    });
    const partial = await conversationsRepository.unreadSummaryFor({
      conversationId,
      viewerUserId: viewer.id,
    });
    expect(partial.unreadMessageCount).toBe(1);
    expect(partial.latestInboundAt?.getTime()).toBe(inbound2.createdAt.getTime());

    // Watermark past everything → zero, and the digest guard skips.
    await conversationsRepository.markThreadRead({
      conversationId,
      userId: viewer.id,
      at: new Date(base + 9000),
    });
    const caughtUp = await conversationsRepository.unreadSummaryFor({
      conversationId,
      viewerUserId: viewer.id,
    });
    expect(caughtUp.unreadMessageCount).toBe(0);
    expect(caughtUp.unreadFileCount).toBe(0);
    expect(caughtUp.latestInboundAt).toBeNull();
    expect(caughtUp.latestInboundBody).toBeNull();
    expect(caughtUp.latestInboundFileName).toBeNull();
  });

  it('I15b — a FILE-ONLY exchange still reports unread (the regression that produced no email, ever)', async () => {
    const { conversationId } = await requestExpertRelationshipFactory();
    const viewer = await userFactory();
    const other = await userFactory();

    const file = await conversationFileFactory({
      conversationId,
      uploadedByUserId: other.id,
      createdAt: new Date('2026-06-17T00:00:00Z'),
      fileName: 'architecture.pdf',
    });

    const summary = await conversationsRepository.unreadSummaryFor({
      conversationId,
      viewerUserId: viewer.id,
    });
    expect(summary.unreadMessageCount).toBe(0);
    expect(summary.unreadFileCount).toBe(1);
    expect(summary.latestInboundAt?.getTime()).toBe(file.createdAt.getTime());
    expect(summary.latestInboundSenderUserId).toBe(other.id);
    expect(summary.latestInboundBody).toBeNull();
    expect(summary.latestInboundFileName).toBe('architecture.pdf');
  });

  /**
   * BAL-424 — `distinctInboundSenderCount` is what lets the digest decide whether it may
   * honestly NAME a sender. A coalesced 10-minute window legitimately spans two people, and
   * naming only the newest would misattribute everything the other one wrote.
   */
  it('I15d — distinctInboundSenderCount counts PEOPLE across both legs, not rows', async () => {
    const { conversationId } = await requestExpertRelationshipFactory();
    const viewer = await userFactory();
    const priya = await userFactory();
    const marcus = await userFactory();

    // Priya writes twice AND shares a file — still ONE distinct sender.
    await conversationMessageFactory({
      conversationId,
      senderUserId: priya.id,
      body: '<p>from priya</p>',
      createdAt: new Date('2026-06-17T00:00:00Z'),
    });
    await conversationMessageFactory({
      conversationId,
      senderUserId: priya.id,
      body: '<p>from priya</p>',
      createdAt: new Date('2026-06-17T00:01:00Z'),
    });
    await conversationFileFactory({
      conversationId,
      uploadedByUserId: priya.id,
      createdAt: new Date('2026-06-17T00:02:00Z'),
    });

    const onePerson = await conversationsRepository.unreadSummaryFor({
      conversationId,
      viewerUserId: viewer.id,
    });
    expect(onePerson.unreadMessageCount).toBe(2);
    expect(onePerson.unreadFileCount).toBe(1);
    expect(onePerson.distinctInboundSenderCount).toBe(1);

    // A second person joins the window ⇒ two.
    await conversationMessageFactory({
      conversationId,
      senderUserId: marcus.id,
      body: '<p>from marcus</p>',
      createdAt: new Date('2026-06-17T00:03:00Z'),
    });
    const twoPeople = await conversationsRepository.unreadSummaryFor({
      conversationId,
      viewerUserId: viewer.id,
    });
    expect(twoPeople.distinctInboundSenderCount).toBe(2);

    // The VIEWER's own activity is never inbound, so it never inflates the count.
    await conversationMessageFactory({
      conversationId,
      senderUserId: viewer.id,
      body: '<p>from viewer</p>',
      createdAt: new Date('2026-06-17T00:04:00Z'),
    });
    const stillTwo = await conversationsRepository.unreadSummaryFor({
      conversationId,
      viewerUserId: viewer.id,
    });
    expect(stillTwo.distinctInboundSenderCount).toBe(2);
  });

  it('I15e — distinctInboundSenderCount is 0 when nothing is unread', async () => {
    const { conversationId } = await requestExpertRelationshipFactory();
    const viewer = await userFactory();
    const summary = await conversationsRepository.unreadSummaryFor({
      conversationId,
      viewerUserId: viewer.id,
    });
    expect(summary.distinctInboundSenderCount).toBe(0);
    expect(summary.latestInboundAt).toBeNull();
  });

  it('I15c — latestInboundAt agrees with listThreadSummaries across all four combinations', async () => {
    const viewer = await userFactory();
    const other = await userFactory();
    const base = Date.parse('2026-06-18T00:00:00Z');

    const messageOnly = await requestExpertRelationshipFactory();
    await conversationMessageFactory({
      conversationId: messageOnly.conversationId,
      senderUserId: other.id,
      body: '<p>m</p>',
      createdAt: new Date(base),
    });

    const fileOnly = await requestExpertRelationshipFactory();
    await conversationFileFactory({
      conversationId: fileOnly.conversationId,
      uploadedByUserId: other.id,
      createdAt: new Date(base + 1000),
    });

    const both = await requestExpertRelationshipFactory();
    await conversationMessageFactory({
      conversationId: both.conversationId,
      senderUserId: other.id,
      body: '<p>m</p>',
      createdAt: new Date(base + 2000),
    });
    await conversationFileFactory({
      conversationId: both.conversationId,
      uploadedByUserId: other.id,
      createdAt: new Date(base + 3000),
    });

    const neither = await requestExpertRelationshipFactory();

    const ids = [
      messageOnly.conversationId,
      fileOnly.conversationId,
      both.conversationId,
      neither.conversationId,
    ];
    const summaries = await conversationsRepository.listThreadSummaries({
      conversationIds: ids,
      viewerUserId: viewer.id,
    });

    for (const [index, conversationId] of ids.entries()) {
      const summary = summaries[index];
      if (summary === undefined) throw new Error('expected one summary per input id');
      const unread = await conversationsRepository.unreadSummaryFor({
        conversationId,
        viewerUserId: viewer.id,
      });
      expect(unread.latestInboundAt?.getTime() ?? null).toBe(
        summary.latestInboundActivityAt?.getTime() ?? null
      );
    }
  });

  describe('excludeMessagesMarkedByKeyPrefix (BAL-707)', () => {
    const PREFIX = 'call-missed-message:';
    const base = Date.parse('2026-06-18T00:00:00Z');

    async function seedThread(): Promise<{
      conversationId: string;
      viewerId: string;
      senderId: string;
      otherSenderId: string;
      earlier: { id: string };
      marked: { id: string };
    }> {
      const { conversationId } = await requestExpertRelationshipFactory();
      const viewer = await userFactory();
      const sender = await userFactory();
      const otherSender = await userFactory();
      const earlier = await conversationMessageFactory({
        conversationId,
        senderUserId: sender.id,
        body: '<p>earlier</p>',
        createdAt: new Date(base),
      });
      const marked = await conversationMessageFactory({
        conversationId,
        senderUserId: otherSender.id,
        body: '<p>left from the call box</p>',
        createdAt: new Date(base + 1000),
      });
      return {
        conversationId,
        viewerId: viewer.id,
        senderId: sender.id,
        otherSenderId: otherSender.id,
        earlier,
        marked,
      };
    }

    it.each(['pending', 'claimed', 'published'] as const)(
      'drops a message with a %s marker from the counts, the preview and the sender count',
      async (status) => {
        const t = await seedThread();
        await scheduledNotificationFactory({
          dedupeKey: `${PREFIX}${t.marked.id}`,
          values: { status },
        });

        const summary = await conversationsRepository.unreadSummaryFor({
          conversationId: t.conversationId,
          viewerUserId: t.viewerId,
          excludeMessagesMarkedByKeyPrefix: PREFIX,
        });

        expect(summary.unreadMessageCount).toBe(1);
        expect(summary.distinctInboundSenderCount).toBe(1);
        expect(summary.latestInboundSenderUserId).toBe(t.senderId);
        expect(summary.latestInboundBody).toBe('<p>earlier</p>');
      }
    );

    it.each(['skipped', 'failed', 'cancelled'] as const)(
      'still counts a message whose marker is %s, so a lost email falls back to the digest',
      async (status) => {
        const t = await seedThread();
        await scheduledNotificationFactory({
          dedupeKey: `${PREFIX}${t.marked.id}`,
          values: { status },
        });

        const summary = await conversationsRepository.unreadSummaryFor({
          conversationId: t.conversationId,
          viewerUserId: t.viewerId,
          excludeMessagesMarkedByKeyPrefix: PREFIX,
        });

        expect(summary.unreadMessageCount).toBe(2);
        expect(summary.latestInboundBody).toBe('<p>left from the call box</p>');
      }
    );

    it('ignores a soft-deleted marker, another prefix, and the exclusion when the prefix is omitted', async () => {
      const t = await seedThread();
      await scheduledNotificationFactory({
        dedupeKey: `${PREFIX}${t.marked.id}`,
        values: { status: 'pending', deletedAt: new Date() },
      });
      await scheduledNotificationFactory({
        dedupeKey: `other-prefix:${t.earlier.id}`,
        values: { status: 'pending' },
      });

      const withPrefix = await conversationsRepository.unreadSummaryFor({
        conversationId: t.conversationId,
        viewerUserId: t.viewerId,
        excludeMessagesMarkedByKeyPrefix: PREFIX,
      });
      expect(withPrefix.unreadMessageCount).toBe(2);

      await scheduledNotificationFactory({
        dedupeKey: `${PREFIX}${t.marked.id}`,
        values: { status: 'pending' },
      });
      const without = await conversationsRepository.unreadSummaryFor({
        conversationId: t.conversationId,
        viewerUserId: t.viewerId,
      });
      expect(without.unreadMessageCount).toBe(2);
    });
  });
});

describe('conversationsRepository.markThreadRead', () => {
  it('inserts a fresh watermark for a first mark', async () => {
    const { conversationId } = await requestExpertRelationshipFactory();
    const viewer = await userFactory();
    const at = new Date('2026-06-06T00:00:00Z');

    const row = await conversationsRepository.markThreadRead({
      conversationId,
      userId: viewer.id,
      at,
    });

    expect(row.conversationId).toBe(conversationId);
    expect(row.userId).toBe(viewer.id);
    expect(row.lastReadAt.getTime()).toBe(at.getTime());
    expect(row.deletedAt).toBeNull();
  });

  it('I11 — advances on a newer mark and never regresses on an older one (GREATEST)', async () => {
    const { conversationId } = await requestExpertRelationshipFactory();
    const viewer = await userFactory();
    const t1 = new Date('2026-06-06T10:00:00Z');
    const t2 = new Date('2026-06-06T11:00:00Z');

    const first = await conversationsRepository.markThreadRead({
      conversationId,
      userId: viewer.id,
      at: t1,
    });
    // Newer mark → conflict path on the partial unique index updates the SAME row forward.
    const advanced = await conversationsRepository.markThreadRead({
      conversationId,
      userId: viewer.id,
      at: t2,
    });
    expect(advanced.id).toBe(first.id);
    expect(advanced.lastReadAt.getTime()).toBe(t2.getTime());

    // Older (out-of-order/concurrent) mark → watermark must NOT move back.
    const noRegress = await conversationsRepository.markThreadRead({
      conversationId,
      userId: viewer.id,
      at: t1,
    });
    expect(noRegress.id).toBe(first.id);
    expect(noRegress.lastReadAt.getTime()).toBe(t2.getTime());

    // Still exactly one live row for (conversation, user).
    const rows = await db
      .select()
      .from(conversationReadStates)
      .where(
        and(
          eq(conversationReadStates.conversationId, conversationId),
          eq(conversationReadStates.userId, viewer.id)
        )
      );
    expect(rows).toHaveLength(1);
  });

  it('re-creates a fresh row after soft delete (partial unique frees the slot)', async () => {
    const { conversationId } = await requestExpertRelationshipFactory();
    const viewer = await userFactory();

    const first = await conversationsRepository.markThreadRead({
      conversationId,
      userId: viewer.id,
      at: new Date('2026-06-07T00:00:00Z'),
    });
    await db
      .update(conversationReadStates)
      .set({ deletedAt: new Date() })
      .where(eq(conversationReadStates.id, first.id));

    // The soft-deleted row no longer occupies the (partial) unique slot — the next mark
    // INSERTS a new live row instead of silently failing.
    const at = new Date('2026-06-07T01:00:00Z');
    const second = await conversationsRepository.markThreadRead({
      conversationId,
      userId: viewer.id,
      at,
    });
    expect(second.id).not.toBe(first.id);
    expect(second.lastReadAt.getTime()).toBe(at.getTime());
    expect(second.deletedAt).toBeNull();
  });

  it('rejects a second LIVE row at the DB level (partial unique index)', async () => {
    const { conversationId } = await requestExpertRelationshipFactory();
    const viewer = await userFactory();
    await conversationsRepository.markThreadRead({
      conversationId,
      userId: viewer.id,
      at: new Date('2026-06-08T00:00:00Z'),
    });

    // A raw second live insert hits `conversation_read_state_unique_idx`. Wrapped in
    // db.transaction() so the violation aborts a SAVEPOINT, not the per-test transaction.
    await expect(
      db.transaction(async (tx) => {
        await tx.insert(conversationReadStates).values({
          conversationId,
          userId: viewer.id,
          lastReadAt: new Date('2026-06-08T01:00:00Z'),
        });
      })
    ).rejects.toThrow();

    const rows = await db
      .select()
      .from(conversationReadStates)
      .where(
        and(
          eq(conversationReadStates.conversationId, conversationId),
          eq(conversationReadStates.userId, viewer.id)
        )
      );
    expect(rows).toHaveLength(1);
  });

  it('throws on a non-existent conversation id (FK)', async () => {
    const viewer = await userFactory();
    await expect(
      conversationsRepository.markThreadRead({
        conversationId: randomUUID(),
        userId: viewer.id,
        at: new Date(),
      })
    ).rejects.toThrow();
  });
});

describe('conversationsRepository.countThreadActivity', () => {
  it('counts live messages and files for the thread, any sender/uploader, scoped to the conversation', async () => {
    const a = await requestExpertRelationshipFactory();
    const b = await requestExpertRelationshipFactory();
    const client = await userFactory();
    const expert = await userFactory();
    const base = Date.parse('2026-06-09T00:00:00Z');

    // Thread A: two messages from DIFFERENT senders + one file.
    await conversationMessageFactory({
      conversationId: a.conversationId,
      senderUserId: client.id,
      body: '<p>from client</p>',
      createdAt: new Date(base),
    });
    await conversationMessageFactory({
      conversationId: a.conversationId,
      senderUserId: expert.id,
      body: '<p>from expert</p>',
      createdAt: new Date(base + 1000),
    });
    await conversationFileFactory({
      conversationId: a.conversationId,
      uploadedByUserId: expert.id,
      createdAt: new Date(base + 2000),
    });

    // Thread B: noise that must NOT leak into A's counts.
    await conversationMessageFactory({
      conversationId: b.conversationId,
      senderUserId: client.id,
      body: '<p>other thread</p>',
      createdAt: new Date(base),
    });
    await conversationFileFactory({
      conversationId: b.conversationId,
      uploadedByUserId: client.id,
      createdAt: new Date(base + 1000),
    });

    expect(await conversationsRepository.countThreadActivity(a.conversationId)).toEqual({
      messageCount: 2,
      fileCount: 1,
    });
    expect(await conversationsRepository.countThreadActivity(b.conversationId)).toEqual({
      messageCount: 1,
      fileCount: 1,
    });
  });

  it('excludes soft-deleted messages and files', async () => {
    const { conversationId } = await requestExpertRelationshipFactory();
    const sender = await userFactory();
    const base = Date.parse('2026-06-09T01:00:00Z');

    await conversationMessageFactory({
      conversationId,
      senderUserId: sender.id,
      body: '<p>live</p>',
      createdAt: new Date(base),
    });
    await conversationMessageFactory({
      conversationId,
      senderUserId: sender.id,
      body: '<p>deleted</p>',
      createdAt: new Date(base + 1000),
      deletedAt: new Date(),
    });
    await conversationFileFactory({
      conversationId,
      uploadedByUserId: sender.id,
      createdAt: new Date(base + 2000),
      deletedAt: new Date(),
    });

    expect(await conversationsRepository.countThreadActivity(conversationId)).toEqual({
      messageCount: 1,
      fileCount: 0,
    });
  });

  it('returns zeros for an empty thread and for an unknown conversation id', async () => {
    const { conversationId } = await requestExpertRelationshipFactory();

    expect(await conversationsRepository.countThreadActivity(conversationId)).toEqual({
      messageCount: 0,
      fileCount: 0,
    });
    // COUNT over no rows — a bad id is zeros, never a throw.
    expect(await conversationsRepository.countThreadActivity(randomUUID())).toEqual({
      messageCount: 0,
      fileCount: 0,
    });
  });
});

describe('BAL-424 invariants', () => {
  it('conversation_messages has NO party / senderRole column — role is derived at read time', () => {
    const columns = Object.keys(conversationMessages);
    expect(columns).not.toContain('party');
    expect(columns).not.toContain('senderRole');
    expect(columns).toContain('senderUserId');
  });
});

describe('conversationsRepository.countUnreadForViewer', () => {
  const base = Date.parse('2026-06-16T00:00:00Z');

  it('returns an empty Map for no ids', async () => {
    const viewer = await userFactory();
    const result = await conversationsRepository.countUnreadForViewer({
      conversationIds: [],
      viewerUserId: viewer.id,
    });
    expect(result.size).toBe(0);
  });

  it('counts all inbound with no watermark, excluding own and soft-deleted activity', async () => {
    const { conversationId } = await requestExpertRelationshipFactory();
    const viewer = await userFactory();
    const other = await userFactory();
    await conversationMessageFactory({
      conversationId,
      senderUserId: other.id,
      createdAt: new Date(base + 1000),
    });
    await conversationMessageFactory({
      conversationId,
      senderUserId: viewer.id,
      createdAt: new Date(base),
    });
    await conversationMessageFactory({
      conversationId,
      senderUserId: other.id,
      createdAt: new Date(base - 5000),
      deletedAt: new Date(),
    });
    await conversationFileFactory({
      conversationId,
      uploadedByUserId: other.id,
      createdAt: new Date(base + 2000),
    });
    await conversationFileFactory({
      conversationId,
      uploadedByUserId: other.id,
      createdAt: new Date(base - 6000),
      deletedAt: new Date(),
    });
    await conversationFileFactory({
      conversationId,
      uploadedByUserId: viewer.id,
      createdAt: new Date(base - 7000),
    });

    const result = await conversationsRepository.countUnreadForViewer({
      conversationIds: [conversationId],
      viewerUserId: viewer.id,
    });
    expect(result.get(conversationId)).toEqual({
      unreadCount: 2,
      earliestUnreadAt: new Date(base + 1000),
    });
  });

  it('excludes activity at or before the watermark and takes the earliest across messages and files', async () => {
    const { conversationId } = await requestExpertRelationshipFactory();
    const viewer = await userFactory();
    const other = await userFactory();
    await conversationMessageFactory({
      conversationId,
      senderUserId: other.id,
      createdAt: new Date(base),
    });
    await conversationMessageFactory({
      conversationId,
      senderUserId: other.id,
      createdAt: new Date(base + 3000),
    });
    await conversationFileFactory({
      conversationId,
      uploadedByUserId: other.id,
      createdAt: new Date(base + 2000),
    });
    await conversationsRepository.markThreadRead({
      conversationId,
      userId: viewer.id,
      at: new Date(base),
    });

    const result = await conversationsRepository.countUnreadForViewer({
      conversationIds: [conversationId],
      viewerUserId: viewer.id,
    });
    expect(result.get(conversationId)).toEqual({
      unreadCount: 2,
      earliestUnreadAt: new Date(base + 2000),
    });
  });

  it('treats a soft-deleted read state as never read', async () => {
    const { conversationId } = await requestExpertRelationshipFactory();
    const viewer = await userFactory();
    const other = await userFactory();
    await conversationMessageFactory({
      conversationId,
      senderUserId: other.id,
      createdAt: new Date(base),
    });
    await db.insert(conversationReadStates).values({
      conversationId,
      userId: viewer.id,
      lastReadAt: new Date(base + 5000),
      deletedAt: new Date(),
    });

    const result = await conversationsRepository.countUnreadForViewer({
      conversationIds: [conversationId],
      viewerUserId: viewer.id,
    });
    expect(result.get(conversationId)?.unreadCount).toBe(1);
  });

  it('answers two conversations in one call, with a zero entry for a quiet one', async () => {
    const { conversationId: busy } = await requestExpertRelationshipFactory();
    const { conversationId: quiet } = await requestExpertRelationshipFactory();
    const viewer = await userFactory();
    const other = await userFactory();
    await conversationMessageFactory({
      conversationId: busy,
      senderUserId: other.id,
      createdAt: new Date(base),
    });

    const result = await conversationsRepository.countUnreadForViewer({
      conversationIds: [busy, quiet],
      viewerUserId: viewer.id,
    });
    expect(result.get(busy)?.unreadCount).toBe(1);
    expect(result.get(quiet)).toEqual({ unreadCount: 0, earliestUnreadAt: null });
  });
});

// ── Request-share card messages (BAL-617) ──────────────────────────────

/** One relationship thread plus a request-grain file on the same request to card into it. */
async function seedThreadWithSharedFile(): Promise<{
  conversationId: string;
  senderUserId: string;
  fileId: string;
}> {
  const { conversationId, projectRequestId } = await requestExpertRelationshipFactory({
    values: { status: 'eoi_submitted' },
  });
  const sender = await userFactory();
  const { file } = await requestSharedFilesRepository.share({
    projectRequestId,
    uploadedByUserId: sender.id,
    side: 'client',
    audience: 'all_live_tracks',
    expertRelationshipId: null,
    grantRelationshipIds: [],
    r2Key: `request-files/${projectRequestId}/${sender.id}/${randomUUID()}`,
    fileName: 'discovery-brief.pdf',
    contentType: 'application/pdf',
    sizeBytes: 24_576,
  });
  return { conversationId, senderUserId: sender.id, fileId: file.id };
}

describe('request-share card messages (BAL-617)', () => {
  it('a message must have a body OR a shared file — `body = ""` alone violates the CHECK', async () => {
    const { conversationId, senderUserId, fileId } = await seedThreadWithSharedFile();

    await expectConstraintViolation(
      '23514',
      (tx) => tx.insert(conversationMessages).values({ conversationId, senderUserId, body: '' }),
      'conversation_message_body_or_file'
    );

    // A note-less share card is the one legitimate empty body.
    const card = await conversationsRepository.postMessage({
      conversationId,
      senderUserId,
      body: '',
      requestSharedFileId: fileId,
    });
    expect(card.body).toBe('');
    expect(card.requestSharedFileId).toBe(fileId);

    // And a written message needs no file.
    const plain = await conversationsRepository.postMessage({
      conversationId,
      senderUserId,
      body: '<p>Written.</p>',
    });
    expect(plain.requestSharedFileId).toBeNull();
  });

  it('the shared-file FK index is NON-partial, so the ON DELETE CASCADE scan can use it', async () => {
    const rows = await db.execute(sql`
      SELECT indexdef FROM pg_indexes
      WHERE schemaname = 'public' AND tablename = 'conversation_messages'
        AND indexname = 'conversation_message_shared_file_idx'
    `);

    expect(rows).toHaveLength(1);
    const [row] = rows;
    if (row === undefined) throw new Error('expected conversation_message_shared_file_idx');
    const indexdef = String(row.indexdef);
    expect(indexdef).toContain('(request_shared_file_id)');
    expect(indexdef).not.toContain('WHERE');
  });

  it('a SOFT delete of the file keeps its card; a HARD delete cascades the card away', async () => {
    const { conversationId, senderUserId, fileId } = await seedThreadWithSharedFile();
    const card = await conversationsRepository.postMessage({
      conversationId,
      senderUserId,
      body: '',
      requestSharedFileId: fileId,
    });

    await db
      .update(requestSharedFiles)
      .set({ deletedAt: new Date(), deletedByUserId: senderUserId })
      .where(eq(requestSharedFiles.id, fileId));
    const afterSoft = await db
      .select({ id: conversationMessages.id })
      .from(conversationMessages)
      .where(eq(conversationMessages.id, card.id));
    expect(afterSoft).toHaveLength(1);

    await db.delete(requestSharedFiles).where(eq(requestSharedFiles.id, fileId));
    const afterHard = await db
      .select({ id: conversationMessages.id })
      .from(conversationMessages)
      .where(eq(conversationMessages.id, card.id));
    expect(afterHard).toEqual([]);
  });

  it('postMessage(…, tx) isolates a failed insert in a SAVEPOINT — the caller’s transaction stays usable', async () => {
    const { conversationId, senderUserId } = await seedThreadWithSharedFile();

    const posted = await db.transaction(async (tx) => {
      await expect(
        conversationsRepository.postMessage(
          { conversationId: randomUUID(), senderUserId, body: '<p>No such thread.</p>' },
          tx
        )
      ).rejects.toMatchObject({ code: '23503' });

      // Without the savepoint this statement would fail `25P02`.
      return conversationsRepository.postMessage(
        { conversationId, senderUserId, body: '<p>Still writable.</p>' },
        tx
      );
    });

    const list = await conversationsRepository.listMessages(conversationId, FULL);
    expect(list.map((m) => m.id)).toEqual([posted.id]);
  });

  it('postMessage(…, tx) propagates the error, so an uncaught failure rolls the caller back', async () => {
    const { conversationId, senderUserId } = await seedThreadWithSharedFile();

    await expect(
      db.transaction(async (tx) => {
        await conversationsRepository.postMessage(
          { conversationId, senderUserId, body: '<p>Rolled back with its caller.</p>' },
          tx
        );
        await conversationsRepository.postMessage(
          { conversationId: randomUUID(), senderUserId, body: '<p>Fails.</p>' },
          tx
        );
      })
    ).rejects.toMatchObject({ code: '23503' });

    expect(await conversationsRepository.listMessages(conversationId, FULL)).toEqual([]);
  });

  it('message reads EXCLUDE share cards by default and include them only on opt-in', async () => {
    const { conversationId, senderUserId, fileId } = await seedThreadWithSharedFile();
    const first = await conversationsRepository.postMessage({
      conversationId,
      senderUserId,
      body: '<p>First.</p>',
    });
    const second = await conversationsRepository.postMessage({
      conversationId,
      senderUserId,
      body: '<p>Second.</p>',
    });
    const card = await conversationsRepository.postMessage({
      conversationId,
      senderUserId,
      body: '<p>Here is the brief.</p>',
      requestSharedFileId: fileId,
    });

    const byDefault = await conversationsRepository.listMessages(conversationId, FULL);
    expect(byDefault.map((m) => m.id).sort()).toEqual([first.id, second.id].sort());
    const optedIn = await conversationsRepository.listMessages(conversationId, FULL, {
      includeRequestFileShares: true,
    });
    expect(optedIn.map((m) => m.id).sort()).toEqual([first.id, second.id, card.id].sort());

    // The page read: the excluded card neither appears nor counts toward `hasEarlier`.
    const page = await conversationsRepository.listMessagesPage({
      conversationId,
      scope: FULL,
      limit: 2,
    });
    expect(page.messages.map((m) => m.id).sort()).toEqual([first.id, second.id].sort());
    expect(page.hasEarlier).toBe(false);

    const optedInPage = await conversationsRepository.listMessagesPage({
      conversationId,
      scope: FULL,
      limit: 3,
      includeRequestFileShares: true,
    });
    expect(optedInPage.messages.map((m) => m.id).sort()).toEqual(
      [first.id, second.id, card.id].sort()
    );
    const card0 = optedInPage.messages.find((m) => m.id === card.id);
    expect(card0?.requestSharedFileId).toBe(fileId);
  });

  it('unreadSummaryFor flags the newest inbound message as a share card only while it is newest', async () => {
    const { conversationId, senderUserId, fileId } = await seedThreadWithSharedFile();
    const viewer = await userFactory();
    const base = Date.now() - 60_000;
    const summarize = (): ReturnType<typeof conversationsRepository.unreadSummaryFor> =>
      conversationsRepository.unreadSummaryFor({ conversationId, viewerUserId: viewer.id });

    // Newest inbound is a plain message.
    await conversationMessageFactory({
      conversationId,
      senderUserId,
      body: '<p>Plain.</p>',
      createdAt: new Date(base),
    });
    const plain = await summarize();
    expect(plain.latestInboundBody).toBe('<p>Plain.</p>');
    expect(plain.latestInboundIsRequestFileShare).toBe(false);

    // A note-less share card arrives after it — now the newest inbound.
    await db.insert(conversationMessages).values({
      conversationId,
      senderUserId,
      body: '',
      requestSharedFileId: fileId,
      createdAt: new Date(base + 1_000),
    });
    const shared = await summarize();
    expect(shared.latestInboundBody).toBe('');
    expect(shared.latestInboundIsRequestFileShare).toBe(true);
    expect(shared.unreadMessageCount).toBe(2);

    // A newer plain message follows the share — the flag clears.
    await conversationMessageFactory({
      conversationId,
      senderUserId,
      body: '<p>Follow-up.</p>',
      createdAt: new Date(base + 2_000),
    });
    const followedUp = await summarize();
    expect(followedUp.latestInboundBody).toBe('<p>Follow-up.</p>');
    expect(followedUp.latestInboundIsRequestFileShare).toBe(false);
  });

  it('listThreadSummaries carries the newest message’s requestSharedFileId (null for a written one)', async () => {
    const { conversationId, senderUserId, fileId } = await seedThreadWithSharedFile();
    const viewer = await userFactory();

    await conversationMessageFactory({
      conversationId,
      senderUserId,
      body: '<p>Older written message.</p>',
      createdAt: new Date(Date.now() - 60_000),
    });
    const [written] = await conversationsRepository.listThreadSummaries({
      conversationIds: [conversationId],
      viewerUserId: viewer.id,
    });
    expect(written?.latestMessage?.requestSharedFileId).toBeNull();

    const card = await conversationsRepository.postMessage({
      conversationId,
      senderUserId,
      body: '',
      requestSharedFileId: fileId,
    });
    const [shared] = await conversationsRepository.listThreadSummaries({
      conversationIds: [conversationId],
      viewerUserId: viewer.id,
    });
    expect(shared?.latestMessage).toMatchObject({
      id: card.id,
      body: '',
      requestSharedFileId: fileId,
    });
  });
});

describe('conversationsRepository.relationshipsWithExpertMessage', () => {
  const at = new Date('2026-11-10T00:00:00.000Z');

  async function expertUserOf(expertProfileId: string): Promise<string> {
    const [expert] = await db
      .select({ userId: expertProfiles.userId })
      .from(expertProfiles)
      .where(eq(expertProfiles.id, expertProfileId));
    if (expert === undefined) throw new Error('expert not found');
    return expert.userId;
  }

  it('returns an empty Set for empty input', async () => {
    expect(await conversationsRepository.relationshipsWithExpertMessage([])).toEqual(new Set());
  });

  it('includes a relationship whose expert user wrote a live message', async () => {
    const { relationship, conversationId, expertProfileId } =
      await requestExpertRelationshipFactory();
    await conversationMessageFactory({
      conversationId,
      senderUserId: await expertUserOf(expertProfileId),
      createdAt: at,
    });

    const got = await conversationsRepository.relationshipsWithExpertMessage([relationship.id]);

    expect(got).toEqual(new Set([relationship.id]));
  });

  it('excludes client-only, soft-deleted-message and soft-deleted-conversation threads', async () => {
    const clientOnly = await requestExpertRelationshipFactory();
    const client = await userFactory();
    await conversationMessageFactory({
      conversationId: clientOnly.conversationId,
      senderUserId: client.id,
      createdAt: at,
    });

    const deletedMessage = await requestExpertRelationshipFactory();
    await conversationMessageFactory({
      conversationId: deletedMessage.conversationId,
      senderUserId: await expertUserOf(deletedMessage.expertProfileId),
      createdAt: at,
      deletedAt: at,
    });

    const deletedThread = await requestExpertRelationshipFactory();
    await conversationMessageFactory({
      conversationId: deletedThread.conversationId,
      senderUserId: await expertUserOf(deletedThread.expertProfileId),
      createdAt: at,
    });
    await db
      .update(conversations)
      .set({ deletedAt: at })
      .where(eq(conversations.id, deletedThread.conversationId));

    const got = await conversationsRepository.relationshipsWithExpertMessage([
      clientOnly.relationship.id,
      deletedMessage.relationship.id,
      deletedThread.relationship.id,
    ]);

    expect(got).toEqual(new Set());
  });

  it('only reports the relationships asked about', async () => {
    const asked = await requestExpertRelationshipFactory();
    const notAsked = await requestExpertRelationshipFactory();
    for (const r of [asked, notAsked]) {
      await conversationMessageFactory({
        conversationId: r.conversationId,
        senderUserId: await expertUserOf(r.expertProfileId),
        createdAt: at,
      });
    }

    const got = await conversationsRepository.relationshipsWithExpertMessage([
      asked.relationship.id,
    ]);

    expect(got).toEqual(new Set([asked.relationship.id]));
  });
});

describe('conversationsRepository.findLiveMessageBody (BAL-707)', () => {
  it('returns the body of a live message by that sender in that conversation, else undefined', async () => {
    const { conversationId } = await requestExpertRelationshipFactory();
    const author = await userFactory();
    const live = await conversationMessageFactory({
      conversationId,
      senderUserId: author.id,
      body: '<p>hello</p>',
      createdAt: new Date('2026-06-18T00:00:00Z'),
    });
    const deleted = await conversationMessageFactory({
      conversationId,
      senderUserId: author.id,
      createdAt: new Date('2026-06-18T00:01:00Z'),
      deletedAt: new Date('2026-06-18T00:02:00Z'),
    });

    const find = (messageId: string, conv = conversationId, sender = author.id) =>
      conversationsRepository.findLiveMessageBody({
        messageId,
        conversationId: conv,
        senderUserId: sender,
      });

    expect(await find(live.id)).toBe('<p>hello</p>');
    expect(await find(deleted.id)).toBeUndefined();
    expect(await find(randomUUID())).toBeUndefined();
    expect(await find(live.id, randomUUID())).toBeUndefined();
    expect(await find(live.id, conversationId, randomUUID())).toBeUndefined();
  });
});
