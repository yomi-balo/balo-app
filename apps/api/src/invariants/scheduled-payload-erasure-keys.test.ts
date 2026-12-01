import { beforeEach, describe, expect, it, vi } from 'vitest';

const { mockScheduleNotification, mockKeyDecided, mockResolveSubject } = vi.hoisted(() => ({
  mockScheduleNotification: vi.fn(),
  mockKeyDecided: vi.fn(),
  mockResolveSubject: vi.fn(),
}));

vi.mock('../notifications/scheduling/schedule.js', () => ({
  scheduleNotification: mockScheduleNotification,
}));
vi.mock('../notifications/scheduling/scheduled-key-decided.js', () => ({
  isScheduledKeyDecided: mockKeyDecided,
}));
vi.mock('../services/credit-session/case-billing-subject.js', () => ({
  resolveCaseBillingSubject: mockResolveSubject,
}));

import { ERASURE_SCRUBBED_PAYLOAD_KEYS } from '@balo/db';
import { DEFAULT_MEETING_TIMERS } from '@balo/shared/meetings';
import { scheduleConversationUnreadDigest } from '../notifications/scheduling/conversation-unread.js';
import { scheduleClientAbsentNudge } from '../notifications/scheduling/meeting-absence.js';
import { allReminderSequences } from '../notifications/sequences/registry.js';
import type { SequenceEntity } from '../notifications/sequences/types.js';

/**
 * **EVERY STRING A SCHEDULED PAYLOAD STORES IS EITHER SCRUBBED ON ERASURE OR KNOWN NOT TO BE
 * PERSONAL.**
 *
 * `scheduledNotificationsRepository.scrubPayloadsForErasedRecipient` removes the keys in
 * `ERASURE_SCRUBBED_PAYLOAD_KEYS` from the rows addressed to an erased user. A producer that
 * starts storing a new name-bearing key would survive that scrub unnoticed, so each producer's
 * stored payload is built here through its real code path and every string-valued key it carries
 * must be classified: scrubbed, or on the allowlist below.
 *
 * A new key that is genuinely not personal is added to `NON_PERSONAL_KEYS` with a reason. A new
 * key that names a person, a company or a title goes in `ERASURE_SCRUBBED_PAYLOAD_KEYS`, or the
 * producer stops storing it and the recheck supplies it at fire time.
 */

/** Keys that hold ids, enums, correlation or dedupe handles and timestamps — never a name. */
const NON_PERSONAL_KEYS: ReadonlySet<string> = new Set([
  // Correlation and dedupe handles (a uuid or a step key).
  'correlationId',
  'sequenceId',
  'step',
  // Entity and recipient ids — uuids, resolved to a name only at fire time.
  'entityId',
  'recipientUserId',
  'recipientId',
  'relationshipId',
  'projectRequestId',
  'engagementId',
  'conversationId',
  'contextId',
  'meetingId',
  'companyId',
  'expertProfileId',
  'deliveringAgencyId',
  // Enums.
  'contextType',
  'recipientRole',
  'from',
  // Timestamps and pre-formatted dates.
  'anchorIso',
  'latestActivityAtIso',
  'scheduledStartIso',
  'requestedDate',
  'autoDate',
]);

const SCRUBBED_KEYS: ReadonlySet<string> = new Set(ERASURE_SCRUBBED_PAYLOAD_KEYS);

/** Collects the key of every string value in `value`, descending into objects and arrays. */
function stringKeys(value: unknown, key: string | null, found: Set<string>): Set<string> {
  if (typeof value === 'string') {
    if (key !== null) {
      found.add(key);
    }
  } else if (Array.isArray(value)) {
    for (const item of value) {
      stringKeys(item, key, found);
    }
  } else if (typeof value === 'object' && value !== null) {
    for (const [childKey, child] of Object.entries(value)) {
      stringKeys(child, childKey, found);
    }
  }
  return found;
}

/** The string-valued keys of `payload` that are neither scrubbed on erasure nor allowlisted. */
function unclassifiedKeys(payload: unknown): string[] {
  return [...stringKeys(payload, null, new Set<string>())]
    .filter((key) => !SCRUBBED_KEYS.has(key) && !NON_PERSONAL_KEYS.has(key))
    .sort((a, b) => a.localeCompare(b));
}

const ANCHOR = new Date('2026-08-14T10:00:00.000Z');

/** An entity whose `fresh` answers every field a producer asks for with a name-like string. */
function nameBearingEntity(): SequenceEntity {
  const fresh = new Proxy<Record<string, unknown>>(
    {},
    { get: (_target, field) => (typeof field === 'string' ? 'Dana Example' : undefined) }
  );
  return {
    entityId: 'entity-1',
    anchor: ANCHOR,
    companyId: 'company-1',
    candidateUserIds: ['user-1'],
    fresh,
  };
}

function lastScheduledPayload(): unknown {
  const call = mockScheduleNotification.mock.calls.at(-1);
  return call?.[1];
}

beforeEach(() => {
  vi.clearAllMocks();
  mockScheduleNotification.mockResolvedValue({ outcome: 'scheduled' });
  mockKeyDecided.mockResolvedValue(false);
  mockResolveSubject.mockResolvedValue({ isActive: true, closedAt: null });
});

describe('scheduled payload erasure keys', () => {
  it('keeps the scrubbed and the non-personal key sets disjoint', () => {
    expect([...SCRUBBED_KEYS].filter((key) => NON_PERSONAL_KEYS.has(key))).toEqual([]);
  });

  it('flags a new name-bearing key (positive control)', () => {
    expect(unclassifiedKeys({ correlationId: 'c-1', personName: 'Dana Example' })).toEqual([
      'personName',
    ]);
    expect(unclassifiedKeys({ nested: { personName: 'Dana Example' } })).toEqual(['personName']);
    expect(unclassifiedKeys({ people: ['Dana Example'] })).toEqual(['people']);
  });

  it.each(allReminderSequences().map((sequence) => [sequence.id, sequence] as const))(
    'the %s reminder sequence stores no unclassified string',
    (_id, sequence) => {
      const payload = sequence.buildPayload(nameBearingEntity(), 'day_1', 'user-1', 'c-1');
      expect(unclassifiedKeys(payload)).toEqual([]);
    }
  );

  it('the conversation unread digest stores no unclassified string', async () => {
    await scheduleConversationUnreadDigest({
      conversationId: 'conversation-1',
      contextType: 'relationship',
      contextId: 'context-1',
      recipientUserId: 'user-1',
      recipientRole: 'client',
      title: 'CRM rollout for Dana',
      preview: 'Hello Dana',
      fileName: 'dana-brief.pdf',
      projectRequestId: 'request-1',
      engagementId: 'engagement-1',
    });
    expect(mockScheduleNotification).toHaveBeenCalledTimes(1);
    expect(unclassifiedKeys(lastScheduledPayload())).toEqual([]);
  });

  it('the client-absent nudge stores no unclassified string', async () => {
    await scheduleClientAbsentNudge({
      meetingId: 'meeting-1',
      companyId: 'company-1',
      scheduledStart: ANCHOR,
      clockStart: ANCHOR,
      waitingParty: {
        expertProfileId: 'expert-profile-1',
        deliveringAgency: { from: 'engagement', deliveringAgencyId: 'agency-1' },
      },
      timers: DEFAULT_MEETING_TIMERS,
    });
    expect(mockScheduleNotification).toHaveBeenCalledTimes(1);
    expect(unclassifiedKeys(lastScheduledPayload())).toEqual([]);
  });
});
