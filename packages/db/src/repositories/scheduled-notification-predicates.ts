import { sql, type SQL } from 'drizzle-orm';
import { scheduledNotifications } from '../schema';

/**
 * The `payload.recipientUserId` text of a row.
 *
 * ⚠ Must match the expression of `scheduled_notification_recipient_idx` exactly, or the planner
 * cannot use that index. `scheduled-notification-predicates.integration.test.ts` pins it with
 * EXPLAIN.
 */
export const PAYLOAD_RECIPIENT_USER_ID = sql`${scheduledNotifications.payload}->>'recipientUserId'`;

/** True when the row is addressed to `userId`. */
export function payloadRecipientIs(userId: string): SQL {
  return sql`${PAYLOAD_RECIPIENT_USER_ID} = ${userId}`;
}

const OR_SEPARATOR = sql` OR `;

/**
 * True when the row's dedupe key starts with any of `prefixes`.
 *
 * `starts_with`, never `LIKE`: a key holds `_`, which is a `LIKE` wildcard, so a prefix built from
 * one entity would otherwise match its siblings. Served by `scheduled_notification_key_prefix_idx`
 * (`text_pattern_ops`); the EXPLAIN test in the integration suite pins that.
 */
export function dedupeKeyStartsWithAny(prefixes: readonly [string, ...string[]]): SQL {
  const matches = prefixes.map(
    (prefix) => sql`starts_with(${scheduledNotifications.dedupeKey}, ${prefix})`
  );
  const disjunction = sql.join(matches, OR_SEPARATOR);
  return sql`(${disjunction})`;
}
