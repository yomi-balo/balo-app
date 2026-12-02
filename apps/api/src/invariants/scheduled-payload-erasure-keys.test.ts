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
import type { RuleContext } from '../notifications/engine/rules.js';
import { scheduleMissedCallEmailFromContext } from '../notifications/scheduling/call-missed.js';
import { scheduleConversationUnreadDigest } from '../notifications/scheduling/conversation-unread.js';
import {
  scheduleClientAbsentNudge,
  scheduleExpertAbsentAlert,
} from '../notifications/scheduling/meeting-absence.js';
import { scheduleWaitingPartySms } from '../notifications/scheduling/meeting-waiting-sms.js';
import { allReminderSequences } from '../notifications/sequences/registry.js';
import type { SequenceEntity } from '../notifications/sequences/types.js';
import { ALL_SOURCE_FILES, codeLines, readRaw } from './_source-scan.js';

/**
 * **EVERY STRING A SCHEDULED PAYLOAD STORES IS EITHER SCRUBBED ON ERASURE OR KNOWN NOT TO BE
 * PERSONAL.**
 *
 * `scheduledNotificationsRepository.scrubPayloadsForErasedRecipient` removes the keys in
 * `ERASURE_SCRUBBED_PAYLOAD_KEYS` from the rows addressed to an erased user. A producer that
 * starts storing a new name-bearing key would survive that scrub unnoticed, so each producer's
 * stored payload is built here through its real code path and every string it carries must be
 * classified.
 *
 * ⚠ THE SCRUB REMOVES TOP-LEVEL KEYS ONLY. A string at the top level passes by being scrubbed or
 * by being in `NON_PERSONAL_KEYS`. A string NESTED inside an object or array is never reached by
 * the scrub, whatever its leaf key is called, so it passes only by its full dotted path in
 * `NON_PERSONAL_NESTED_PATHS` (arrays add no path segment).
 *
 * A new key that is genuinely not personal is added to the allowlist with a reason. A new key
 * that names a person, a company or a title goes in `ERASURE_SCRUBBED_PAYLOAD_KEYS`, or the
 * producer stops storing it and the recheck supplies it at fire time.
 *
 * A source scan ties this to every producer: each non-test file that calls `scheduleNotification(`
 * or `scheduledNotificationsRepository.schedule(`
 * is either built below or listed with the reason it needs no payload coverage here.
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
  'callerUserId',
  'calleeUserId',
  'relationshipId',
  'projectRequestId',
  'engagementId',
  'conversationId',
  'contextId',
  'meetingId',
  'companyId',
  'expertProfileId',
  // Enums.
  'contextType',
  'recipientRole',
  'callerSide',
  // Timestamps and pre-formatted dates.
  'anchorIso',
  'latestActivityAtIso',
  'scheduledStartIso',
  'firstMissedAtIso',
  'lastMissedAtIso',
  'requestedDate',
  'autoDate',
]);

/**
 * Strings nested inside an object or array, by full dotted path. The scrub never reaches these,
 * so a nested name-bearing value can only be fixed by not storing it. Empty by design: no
 * producer stores a nested string today.
 */
const NON_PERSONAL_NESTED_PATHS: ReadonlySet<string> = new Set<string>();

const SCRUBBED_KEYS: ReadonlySet<string> = new Set(ERASURE_SCRUBBED_PAYLOAD_KEYS);

/**
 * Collects the dotted path of every string value in `value`, descending into objects and arrays.
 * An array adds no segment, so `{ people: [{ name: 'x' }] }` yields `people.name`.
 */
function stringPaths(value: unknown, path: readonly string[], found: Set<string>): Set<string> {
  if (typeof value === 'string') {
    if (path.length > 0) {
      found.add(path.join('.'));
    }
  } else if (Array.isArray(value)) {
    for (const item of value) {
      stringPaths(item, path, found);
    }
  } else if (typeof value === 'object' && value !== null) {
    for (const [childKey, child] of Object.entries(value)) {
      stringPaths(child, [...path, childKey], found);
    }
  }
  return found;
}

/**
 * The string paths of `payload` that the erasure scrub would leave behind unclassified: a
 * top-level path must be scrubbed or allowlisted by key; a nested path only by its full path.
 */
function unclassifiedKeys(
  payload: unknown,
  allowedKeys: ReadonlySet<string> = NON_PERSONAL_KEYS,
  allowedNestedPaths: ReadonlySet<string> = NON_PERSONAL_NESTED_PATHS
): string[] {
  return [...stringPaths(payload, [], new Set<string>())]
    .filter((path) =>
      path.includes('.')
        ? !allowedNestedPaths.has(path)
        : !SCRUBBED_KEYS.has(path) && !allowedKeys.has(path)
    )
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
    expect(unclassifiedKeys({ nested: { personName: 'Dana Example' } })).toEqual([
      'nested.personName',
    ]);
    expect(unclassifiedKeys({ people: ['Dana Example'] })).toEqual(['people']);
  });

  it('passes a top-level scrubbed key but never a NESTED one named like a scrubbed key (positive control)', () => {
    expect(unclassifiedKeys({ title: 'CRM rollout for Dana' })).toEqual([]);
    expect(unclassifiedKeys({ nested: { title: 'CRM rollout for Dana' } })).toEqual([
      'nested.title',
    ]);
    expect(unclassifiedKeys({ parties: [{ title: 'CRM rollout for Dana' }] })).toEqual([
      'parties.title',
    ]);
  });

  it('passes a nested string only by its full path (positive control)', () => {
    const payload = { nested: { ref: 'abc' }, other: { ref: 'abc' } };
    const allowed = new Set(['nested.ref']);
    expect(unclassifiedKeys(payload, NON_PERSONAL_KEYS, allowed)).toEqual(['other.ref']);
    expect(unclassifiedKeys({ ref: 'abc' }, NON_PERSONAL_KEYS, allowed)).toEqual(['ref']);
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
      timers: DEFAULT_MEETING_TIMERS,
    });
    expect(mockScheduleNotification).toHaveBeenCalledTimes(1);
    expect(unclassifiedKeys(lastScheduledPayload())).toEqual([]);
  });

  it('the expert-absent ops alert stores no unclassified string', async () => {
    await scheduleExpertAbsentAlert({
      meetingId: 'meeting-1',
      scheduledStart: ANCHOR,
      absenceAnchor: ANCHOR,
      contextType: 'case',
      timers: DEFAULT_MEETING_TIMERS,
    });
    expect(mockScheduleNotification).toHaveBeenCalledTimes(1);
    expect(unclassifiedKeys(lastScheduledPayload())).toEqual([]);
  });

  it('the waiting-party SMS stores no unclassified string', async () => {
    await scheduleWaitingPartySms({
      meetingId: 'meeting-1',
      scheduledStart: ANCHOR,
      direction: 'to_client',
      waiterFirstJoinedAt: ANCHOR,
      companyId: 'company-1',
      expertProfileId: 'expert-profile-1',
    });
    expect(mockScheduleNotification).toHaveBeenCalledTimes(1);
    expect(unclassifiedKeys(lastScheduledPayload())).toEqual([]);
  });

  it('the missed-call email stores no unclassified string', async () => {
    await scheduleMissedCallEmailFromContext({
      event: 'call.no_answer',
      payload: {
        callerUserId: 'caller-1',
        calleeUserId: 'callee-1',
        engagementId: 'engagement-1',
        startedAt: ANCHOR.toISOString(),
        callerSide: 'client',
        callerName: 'Dana Example',
      },
    } as unknown as RuleContext);
    expect(mockScheduleNotification).toHaveBeenCalledTimes(1);
    expect(unclassifiedKeys(lastScheduledPayload())).toEqual([]);
  });
});

/**
 * Producers whose stored payload is built and classified above, keyed by source path relative to
 * `apps/api/src`.
 */
const COVERED_PRODUCERS: Readonly<Record<string, string>> = {
  'jobs/reminder-sequence-sweep.ts': 'every reminder sequence, via `sequence.buildPayload`',
  'notifications/scheduling/call-missed.ts': 'the missed-call email',
  'notifications/scheduling/conversation-unread.ts': 'the conversation unread digest',
  'notifications/scheduling/meeting-absence.ts':
    'the client-absent nudge and the expert-absent alert',
  'notifications/scheduling/meeting-waiting-sms.ts': 'the waiting-party SMS',
};

/** Producers deliberately not built above, each with the reason. */
const UNCOVERED_PRODUCERS: Readonly<Record<string, string>> = {
  'notifications/scheduling/schedule.ts':
    'the `scheduleNotification` seam itself; it stores whatever payload the producers above pass',
  'notifications/scheduling/reschedule-proposal.ts':
    "BAL-679 — arms inside the caller's transaction; its stored `expertPartyLabel` and `caseTitle` are both on ERASURE_SCRUBBED_PAYLOAD_KEYS",
};

/** The two ways to write a scheduled row: the seam, or the repository directly. */
const SCHEDULING_CALLS = ['scheduleNotification(', 'scheduledNotificationsRepository.schedule('];

/** True when `source` has a non-comment line that schedules a notification by either route. */
function callsScheduleNotification(source: string): boolean {
  const code = codeLines(source);
  return SCHEDULING_CALLS.some((call) => code.includes(call));
}

/** The files in `found` that appear in neither producer list. */
function unaccountedProducers(found: readonly string[], accounted: readonly string[]): string[] {
  return found.filter((file) => !accounted.includes(file)).sort((a, b) => a.localeCompare(b));
}

describe('every scheduled-notification producer is accounted for', () => {
  const accounted = [...Object.keys(COVERED_PRODUCERS), ...Object.keys(UNCOVERED_PRODUCERS)];
  const found = ALL_SOURCE_FILES.filter((file) => callsScheduleNotification(readRaw(file))).sort(
    (a, b) => a.localeCompare(b)
  );

  it('finds the producers (non-vacuity)', () => {
    expect(found.length).toBeGreaterThan(0);
  });

  it('flags a call and ignores a comment or a definition (positive control)', () => {
    expect(callsScheduleNotification("await scheduleNotification('x', {}, {});")).toBe(true);
    expect(callsScheduleNotification(' * `scheduleNotification(` is documented here')).toBe(false);
    expect(callsScheduleNotification('export async function scheduleNotification<E>(')).toBe(false);
    expect(
      callsScheduleNotification('await scheduledNotificationsRepository.schedule({ payload });')
    ).toBe(true);
  });

  it('flags a producer that is on neither list (positive control)', () => {
    expect(unaccountedProducers([...found, 'jobs/a-new-producer.ts'], accounted)).toEqual([
      'jobs/a-new-producer.ts',
    ]);
  });

  it('has every producer in a list, so a new one must be built above or justified', () => {
    expect(unaccountedProducers(found, accounted)).toEqual([]);
  });

  it('lists no file that no longer schedules a notification', () => {
    expect(accounted.filter((file) => !found.includes(file))).toEqual([]);
  });

  it('lists no producer twice', () => {
    expect(Object.keys(COVERED_PRODUCERS).filter((file) => file in UNCOVERED_PRODUCERS)).toEqual(
      []
    );
  });
});
