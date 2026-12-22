import { db } from '../../client';
import { meetingRings } from '../../schema';
import type {
  MeetingRing,
  MeetingRingPlacement,
  MeetingRingSide,
  MeetingRingStatus,
} from '../../schema';
import { meetingFactory } from './meeting.factory';

const RING_WINDOW_MS = 45_000;

interface MeetingRingFactoryInput {
  engagementId: string;
  callerUserId: string;
  calleeUserId: string;
  /** Defaults to `client`. */
  callerSide?: MeetingRingSide;
  /** Defaults to `unanswered`. */
  status?: MeetingRingStatus;
  /** Defaults to `new_meeting`. */
  placement?: MeetingRingPlacement;
  /**
   * REQUIRED, no default: `defaultNow()` is the per-test transaction's start, shared by every
   * row the test writes, so a defaulted timestamp ties and makes "after the ring" assertions
   * meaningless.
   */
  createdAt: Date;
  /**
   * Reuse an existing meeting. Defaults to a fresh `scheduled` meeting with one `case` context
   * on `engagementId`, which is what a real ring's meeting looks like.
   */
  meetingId?: string;
  deletedAt?: Date;
}

/**
 * Seeds ONE `meeting_rings` row that satisfies the table's CHECKs: `expires_at` 45 s after
 * `created_at`, and `ended_at` set (30 s after `created_at`) exactly when the status is not
 * `ringing`.
 *
 * Inserts DIRECTLY via `db`, not `meetingRingsRepository`, so a test can seed a terminal ring
 * with a controlled `createdAt`, which the repository's compare-and-set path cannot produce.
 */
export async function meetingRingFactory(input: MeetingRingFactoryInput): Promise<MeetingRing> {
  const meetingId =
    input.meetingId ??
    (
      await meetingFactory({
        contexts: [{ contextType: 'case', contextId: input.engagementId }],
        values: { createdAt: input.createdAt },
      })
    ).meeting.id;
  const status = input.status ?? 'unanswered';

  const [row] = await db
    .insert(meetingRings)
    .values({
      meetingId,
      engagementId: input.engagementId,
      callerUserId: input.callerUserId,
      calleeUserId: input.calleeUserId,
      callerSide: input.callerSide ?? 'client',
      placement: input.placement ?? 'new_meeting',
      status,
      createdAt: input.createdAt,
      expiresAt: new Date(input.createdAt.getTime() + RING_WINDOW_MS),
      endedAt: status === 'ringing' ? null : new Date(input.createdAt.getTime() + 30_000),
      ...(input.deletedAt === undefined ? {} : { deletedAt: input.deletedAt }),
    })
    .returning();
  if (row === undefined) {
    throw new Error('meeting ring insert failed');
  }
  return row;
}
