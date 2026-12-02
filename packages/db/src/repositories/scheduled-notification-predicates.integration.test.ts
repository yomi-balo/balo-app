import { describe, it, expect } from 'vitest';
import { randomUUID } from 'node:crypto';
import { sql, type SQL } from 'drizzle-orm';
import { db } from '../client';
import { scheduledNotifications } from '../schema';
import { scheduledNotificationFactory } from '../test/factories';
import { dedupeKeyStartsWithAny, payloadRecipientIs } from './scheduled-notification-predicates';

const NOISE_ROWS = 3000;

/** Non-matching rows in bulk, so the planner has a reason to prefer an index over a scan. */
async function seedNoise(): Promise<void> {
  await db.execute(sql`
    INSERT INTO scheduled_notifications (dedupe_key, event, payload, scheduled_for, status)
    SELECT 'noise:' || g,
           'meeting.participant_absent',
           jsonb_build_object('recipientUserId', 'noise-user-' || g),
           now(),
           'published'
    FROM generate_series(1, ${NOISE_ROWS}) AS g
  `);
}

async function explain(where: SQL): Promise<string> {
  const rows = await db.execute<Record<string, string>>(
    sql`EXPLAIN SELECT ${scheduledNotifications.id} FROM ${scheduledNotifications} WHERE ${where}`
  );
  return Array.from(rows, (row) => row['QUERY PLAN']).join('\n');
}

async function matchingIds(where: SQL): Promise<string[]> {
  const rows = await db
    .select({ id: scheduledNotifications.id })
    .from(scheduledNotifications)
    .where(where);
  return rows.map((row) => row.id);
}

describe('scheduled-notification predicates — index use', () => {
  it('EXPLAIN — a prefix read rides scheduled_notification_key_prefix_idx', async () => {
    await seedNoise();
    await scheduledNotificationFactory({ dedupeKey: 'seq:proposal_review:a:' + randomUUID() });
    await db.execute(sql`ANALYZE scheduled_notifications`);

    const plan = await explain(
      sql`${scheduledNotifications.deletedAt} IS NULL AND ${dedupeKeyStartsWithAny(['seq:proposal_review:a:', 'seq:invitation:b:'])}`
    );

    expect(plan).toContain('scheduled_notification_key_prefix_idx');
    expect(plan).not.toContain('Seq Scan on scheduled_notifications');
  });

  it('EXPLAIN — a recipient read rides scheduled_notification_recipient_idx, with and without the live filter', async () => {
    await seedNoise();
    const userId = randomUUID();
    await scheduledNotificationFactory({ values: { payload: { recipientUserId: userId } } });
    await db.execute(sql`ANALYZE scheduled_notifications`);

    const withLiveFilter = await explain(
      sql`${scheduledNotifications.deletedAt} IS NULL AND ${payloadRecipientIs(userId)}`
    );
    const withoutLiveFilter = await explain(payloadRecipientIs(userId));

    expect(withLiveFilter).toContain('scheduled_notification_recipient_idx');
    expect(withoutLiveFilter).toContain('scheduled_notification_recipient_idx');
    expect(withoutLiveFilter).not.toContain('Seq Scan on scheduled_notifications');
  });
});

describe('scheduled-notification predicates — correctness', () => {
  it('dedupeKeyStartsWithAny matches any listed prefix and nothing else', async () => {
    const a = await scheduledNotificationFactory({ dedupeKey: 'seq:one:x' });
    const b = await scheduledNotificationFactory({ dedupeKey: 'seq:two:y' });
    await scheduledNotificationFactory({ dedupeKey: 'seq:three:z' });

    const ids = await matchingIds(dedupeKeyStartsWithAny(['seq:one:', 'seq:two:']));

    expect(ids.sort()).toEqual([a.id, b.id].sort());
  });

  it('treats `_`, `%` and `\\` in a prefix literally', async () => {
    const underscore = await scheduledNotificationFactory({ dedupeKey: 'seq:a_b:1' });
    await scheduledNotificationFactory({ dedupeKey: 'seq:aXb:1' });
    const percent = await scheduledNotificationFactory({ dedupeKey: 'seq:50%:1' });
    await scheduledNotificationFactory({ dedupeKey: 'seq:50ish:1' });
    const backslash = await scheduledNotificationFactory({ dedupeKey: 'seq:c\\d:1' });
    await scheduledNotificationFactory({ dedupeKey: 'seq:cd:1' });

    expect(await matchingIds(dedupeKeyStartsWithAny(['seq:a_b:']))).toEqual([underscore.id]);
    expect(await matchingIds(dedupeKeyStartsWithAny(['seq:50%:']))).toEqual([percent.id]);
    expect(await matchingIds(dedupeKeyStartsWithAny(['seq:c\\d:']))).toEqual([backslash.id]);
  });

  it('payloadRecipientIs matches only rows addressed to that user', async () => {
    const userId = randomUUID();
    const mine = await scheduledNotificationFactory({
      values: { payload: { recipientUserId: userId } },
    });
    await scheduledNotificationFactory({ values: { payload: { recipientUserId: randomUUID() } } });
    await scheduledNotificationFactory({ values: { payload: { meetingId: randomUUID() } } });

    expect(await matchingIds(payloadRecipientIs(userId))).toEqual([mine.id]);
  });
});
