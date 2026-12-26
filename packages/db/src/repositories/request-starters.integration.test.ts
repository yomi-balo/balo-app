import { describe, it, expect } from 'vitest';
import { randomUUID } from 'node:crypto';
import { and, asc, eq } from 'drizzle-orm';
import {
  REQUEST_STARTER_AUDIT_ACTIONS,
  REQUEST_STARTER_AUDIT_ENTITY_TYPE,
  SALESFORCE_SEED_REQUEST_STARTERS,
} from '@balo/shared/project-requests';
import { db } from '../client';
import {
  auditEvents,
  projectRequests,
  requestStarterMatches,
  requestStarters,
  verticals,
} from '../schema';
import { companyFactory, projectRequestFactory, userFactory } from '../test/factories';
import { expectConstraintViolation } from '../test/helpers/expect-check-violation';
import { seedRequestStartersForVertical } from '../reference-data/seed-reference';
import { requestStartersRepository as repo, type RequestStarterRow } from './request-starters';

const MODEL = 'claude-sonnet-5-5';
const PROMPT = 'v1';
const DAY_MS = 24 * 60 * 60 * 1000;

let verticalSeq = 0;

/**
 * A fresh vertical per test. `test/global-setup.ts` seeds one shared Salesforce vertical; using
 * our own keeps the minimum-of-four and ordering assertions independent of anything else.
 * There is no vertical factory, so this is the one direct insert (the reference-data seed is
 * the only other writer of `verticals`).
 */
async function newVertical(): Promise<string> {
  verticalSeq += 1;
  const slug = `starters-${verticalSeq}-${randomUUID()}`;
  const [row] = await db
    .insert(verticals)
    .values({ name: `Starters ${verticalSeq}`, slug })
    .returning({ id: verticals.id });
  if (row === undefined) throw new Error('vertical insert failed');
  return row.id;
}

async function staffId(): Promise<string> {
  return (await userFactory()).id;
}

/** Add `count` live starters, labelled `Option 1…n`, in that staff order. */
async function addLive(
  verticalId: string,
  count: number,
  actorUserId: string
): Promise<RequestStarterRow[]> {
  const rows: RequestStarterRow[] = [];
  for (let i = 1; i <= count; i += 1) {
    const result = await repo.create({
      verticalId,
      label: `Option ${i}`,
      text: `Starter text ${i}`,
      pin: null,
      actorUserId,
    });
    if (result.outcome !== 'created') throw new Error(`create returned ${result.outcome}`);
    rows.push(result.row);
  }
  return rows;
}

async function candidateIds(verticalId: string): Promise<string[]> {
  return (await repo.listForVertical(verticalId)).map((row) => row.id);
}

/** A `suggested` starter written the way the matching job writes one. */
async function suggest(verticalId: string, label: string): Promise<string> {
  const request = await projectRequestFactory();
  const result = await repo.recordMatch({
    projectRequestId: request.id,
    verticalId,
    candidateIds: await candidateIds(verticalId),
    decision: { kind: 'new', label, text: `${label} text`, closestStarterId: null },
    modelId: MODEL,
    promptVersion: PROMPT,
  });
  if (result.outcome !== 'suggested') throw new Error(`recordMatch returned ${result.outcome}`);
  return result.starterId;
}

async function matchExisting(
  verticalId: string,
  starterId: string,
  requestId: string
): Promise<void> {
  const result = await repo.recordMatch({
    projectRequestId: requestId,
    verticalId,
    candidateIds: await candidateIds(verticalId),
    decision: { kind: 'existing', starterId },
    modelId: MODEL,
    promptVersion: PROMPT,
  });
  if (result.outcome !== 'matched') throw new Error(`recordMatch returned ${result.outcome}`);
}

async function rawStarter(id: string): Promise<typeof requestStarters.$inferSelect> {
  const [row] = await db.select().from(requestStarters).where(eq(requestStarters.id, id));
  if (row === undefined) throw new Error('starter missing');
  return row;
}

async function matchRows(
  projectRequestId: string
): Promise<(typeof requestStarterMatches.$inferSelect)[]> {
  return db
    .select()
    .from(requestStarterMatches)
    .where(eq(requestStarterMatches.projectRequestId, projectRequestId));
}

async function auditsFor(starterId: string): Promise<(typeof auditEvents.$inferSelect)[]> {
  return db
    .select()
    .from(auditEvents)
    .where(
      and(
        eq(auditEvents.entityType, REQUEST_STARTER_AUDIT_ENTITY_TYPE),
        eq(auditEvents.entityId, starterId)
      )
    )
    .orderBy(asc(auditEvents.createdAt), asc(auditEvents.seq));
}

async function softDeleteStarter(id: string): Promise<void> {
  await db.update(requestStarters).set({ deletedAt: new Date() }).where(eq(requestStarters.id, id));
}

// ── Reads ─────────────────────────────────────────────────────────────

describe('requestStartersRepository.listForVertical / listLiveForVertical', () => {
  it('lists every status for staff but only live starters, in staff order, for clients (AC 9)', async () => {
    const verticalId = await newVertical();
    const actor = await staffId();
    const live = await addLive(verticalId, 6, actor);
    const suggestedId = await suggest(verticalId, 'Plan a renewal');
    const [first, second, third] = live;
    if (first === undefined || second === undefined || third === undefined)
      throw new Error('setup');
    await repo.setStatus({ starterId: first.id, action: 'hide', actorUserId: actor });
    await repo.merge({ starterId: second.id, targetId: third.id, actorUserId: actor });

    const all = await repo.listForVertical(verticalId);
    expect(all.map((row) => row.status).sort()).toEqual(
      ['hidden', 'live', 'live', 'live', 'live', 'merged', 'suggested'].sort()
    );
    expect(all.find((row) => row.id === suggestedId)?.origin).toBe('ai');

    const clientRows = await repo.listLiveForVertical(verticalId);
    expect(clientRows.map((row) => row.label)).toEqual([
      'Option 3',
      'Option 4',
      'Option 5',
      'Option 6',
    ]);
    expect(clientRows.every((row) => row.status === 'live')).toBe(true);
  });

  it('leaves out soft-deleted starters and other verticals', async () => {
    const verticalId = await newVertical();
    const otherVerticalId = await newVertical();
    const actor = await staffId();
    const [kept, deleted] = await addLive(verticalId, 2, actor);
    await addLive(otherVerticalId, 1, actor);
    if (kept === undefined || deleted === undefined) throw new Error('setup');
    await softDeleteStarter(deleted.id);

    expect((await repo.listForVertical(verticalId)).map((row) => row.id)).toEqual([kept.id]);
    expect((await repo.listLiveForVertical(verticalId)).map((row) => row.id)).toEqual([kept.id]);
  });

  it('maps a stored pin to { startDate, endDate } and no pin to null', async () => {
    const verticalId = await newVertical();
    const actor = await staffId();
    await repo.create({
      verticalId,
      label: 'Get ready for renewal',
      text: 'Our Salesforce contract renews soon. Before then we want to',
      pin: { startDate: '2027-01-05', endDate: '2027-01-31' },
      actorUserId: actor,
    });
    await addLive(verticalId, 1, actor);

    const rows = await repo.listLiveForVertical(verticalId);
    expect(rows.map((row) => row.pin)).toEqual([
      { startDate: '2027-01-05', endDate: '2027-01-31' },
      null,
    ]);
  });
});

describe('requestStartersRepository.countOwnMatches', () => {
  it('counts all-time, the recent window on the request submit time, and distinct companies', async () => {
    const verticalId = await newVertical();
    const actor = await staffId();
    const [a, b] = await addLive(verticalId, 2, actor);
    if (a === undefined || b === undefined) throw new Error('setup');
    const company = await companyFactory();
    const now = Date.now();

    const recent = await projectRequestFactory({ companyId: company.id });
    const sameCompanyOld = await projectRequestFactory({
      companyId: company.id,
      createdAt: new Date(now - 100 * DAY_MS),
    });
    const otherCompany = await projectRequestFactory();
    const onB = await projectRequestFactory();
    await matchExisting(verticalId, a.id, recent.id);
    await matchExisting(verticalId, a.id, sameCompanyOld.id);
    await matchExisting(verticalId, a.id, otherCompany.id);
    await matchExisting(verticalId, b.id, onB.id);

    const counts = await repo.countOwnMatches(verticalId, new Date(now - 90 * DAY_MS));
    const byStarter = new Map(counts.map((row) => [row.starterId, row]));
    expect(byStarter.get(a.id)).toEqual({
      starterId: a.id,
      allTime: 3,
      last90Days: 2,
      companyCount: 2,
    });
    expect(byStarter.get(b.id)).toEqual({
      starterId: b.id,
      allTime: 1,
      last90Days: 1,
      companyCount: 1,
    });
  });

  it('does not count a soft-deleted request, and leaves unmatched starters out', async () => {
    const verticalId = await newVertical();
    const actor = await staffId();
    const [a, unmatched] = await addLive(verticalId, 2, actor);
    if (a === undefined || unmatched === undefined) throw new Error('setup');
    const kept = await projectRequestFactory();
    const deleted = await projectRequestFactory();
    await matchExisting(verticalId, a.id, kept.id);
    await matchExisting(verticalId, a.id, deleted.id);
    await db
      .update(projectRequests)
      .set({ deletedAt: new Date() })
      .where(eq(projectRequests.id, deleted.id));

    const counts = await repo.countOwnMatches(verticalId, new Date(Date.now() - 90 * DAY_MS));
    expect(counts).toEqual([{ starterId: a.id, allTime: 1, last90Days: 1, companyCount: 1 }]);
  });
});

describe('requestStartersRepository.listRecentMatchedRequests', () => {
  it('returns each starter’s newest requests first, capped per starter, with the company name', async () => {
    const verticalId = await newVertical();
    const actor = await staffId();
    const [a, b] = await addLive(verticalId, 2, actor);
    if (a === undefined || b === undefined) throw new Error('setup');
    const company = await companyFactory({ name: 'Northwind Industrial' });
    const now = Date.now();
    const oldest = await projectRequestFactory({
      companyId: company.id,
      title: 'Oldest',
      createdAt: new Date(now - 3 * DAY_MS),
    });
    const middle = await projectRequestFactory({
      companyId: company.id,
      title: 'Middle',
      createdAt: new Date(now - 2 * DAY_MS),
    });
    const newest = await projectRequestFactory({
      companyId: company.id,
      title: 'Newest',
      createdAt: new Date(now - DAY_MS),
    });
    const onB = await projectRequestFactory({ title: 'On B' });
    for (const request of [oldest, middle, newest])
      await matchExisting(verticalId, a.id, request.id);
    await matchExisting(verticalId, b.id, onB.id);

    const rows = await repo.listRecentMatchedRequests([a.id, b.id], 2);
    const forA = rows.filter((row) => row.starterId === a.id);
    expect(forA.map((row) => row.title)).toEqual(['Newest', 'Middle']);
    expect(forA[0]).toEqual({
      starterId: a.id,
      projectRequestId: newest.id,
      title: 'Newest',
      companyName: 'Northwind Industrial',
      submittedAt: newest.createdAt,
    });
    expect(rows.filter((row) => row.starterId === b.id).map((row) => row.title)).toEqual(['On B']);
  });

  it('leaves out soft-deleted requests and answers [] for no starters or a zero cap', async () => {
    const verticalId = await newVertical();
    const actor = await staffId();
    const [a] = await addLive(verticalId, 1, actor);
    if (a === undefined) throw new Error('setup');
    const deleted = await projectRequestFactory();
    await matchExisting(verticalId, a.id, deleted.id);
    await db
      .update(projectRequests)
      .set({ deletedAt: new Date() })
      .where(eq(projectRequests.id, deleted.id));

    expect(await repo.listRecentMatchedRequests([a.id])).toEqual([]);
    expect(await repo.listRecentMatchedRequests([])).toEqual([]);
    expect(await repo.listRecentMatchedRequests([a.id], 0)).toEqual([]);
  });
});

describe('requestStartersRepository.findMatchForRequest', () => {
  it('is undefined before a match and names the starter after', async () => {
    const verticalId = await newVertical();
    const [a] = await addLive(verticalId, 1, await staffId());
    if (a === undefined) throw new Error('setup');
    const request = await projectRequestFactory();

    expect(await repo.findMatchForRequest(request.id)).toBeUndefined();
    await matchExisting(verticalId, a.id, request.id);
    expect(await repo.findMatchForRequest(request.id)).toEqual({ starterId: a.id });
  });
});

// ── recordMatch ───────────────────────────────────────────────────────

describe('requestStartersRepository.recordMatch', () => {
  it('records a match to an existing starter, with the model and prompt version', async () => {
    const verticalId = await newVertical();
    const [a] = await addLive(verticalId, 1, await staffId());
    if (a === undefined) throw new Error('setup');
    const request = await projectRequestFactory();

    const result = await repo.recordMatch({
      projectRequestId: request.id,
      verticalId,
      candidateIds: [a.id],
      decision: { kind: 'existing', starterId: a.id },
      modelId: MODEL,
      promptVersion: PROMPT,
    });

    expect(result).toEqual({ outcome: 'matched', starterId: a.id });
    const rows = await matchRows(request.id);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ starterId: a.id, modelId: MODEL, promptVersion: PROMPT });
  });

  it('a retry for the same request is already_matched and still leaves one row (AC 4)', async () => {
    const verticalId = await newVertical();
    const [a, b] = await addLive(verticalId, 2, await staffId());
    if (a === undefined || b === undefined) throw new Error('setup');
    const request = await projectRequestFactory();
    await matchExisting(verticalId, a.id, request.id);

    const retry = await repo.recordMatch({
      projectRequestId: request.id,
      verticalId,
      candidateIds: [a.id, b.id],
      decision: { kind: 'existing', starterId: b.id },
      modelId: MODEL,
      promptVersion: PROMPT,
    });

    expect(retry).toEqual({ outcome: 'already_matched' });
    expect((await matchRows(request.id)).map((row) => row.starterId)).toEqual([a.id]);
  });

  it('a soft-deleted match still holds the request’s one slot', async () => {
    const verticalId = await newVertical();
    const [a] = await addLive(verticalId, 1, await staffId());
    if (a === undefined) throw new Error('setup');
    const request = await projectRequestFactory();
    await matchExisting(verticalId, a.id, request.id);
    await db
      .update(requestStarterMatches)
      .set({ deletedAt: new Date() })
      .where(eq(requestStarterMatches.projectRequestId, request.id));

    expect(await repo.findMatchForRequest(request.id)).toBeUndefined();
    const retry = await repo.recordMatch({
      projectRequestId: request.id,
      verticalId,
      candidateIds: [a.id],
      decision: { kind: 'existing', starterId: a.id },
      modelId: MODEL,
      promptVersion: PROMPT,
    });
    expect(retry).toEqual({ outcome: 'already_matched' });
  });

  it('a candidate list missing a newer starter is stale and inserts nothing (AC 3)', async () => {
    const verticalId = await newVertical();
    const [a] = await addLive(verticalId, 1, await staffId());
    if (a === undefined) throw new Error('setup');
    const snapshot = await candidateIds(verticalId);
    await suggest(verticalId, 'Clean up duplicate records');
    const before = await repo.listForVertical(verticalId);
    const request = await projectRequestFactory();

    const result = await repo.recordMatch({
      projectRequestId: request.id,
      verticalId,
      candidateIds: snapshot,
      decision: {
        kind: 'new',
        label: 'Remove duplicate records',
        text: 'We have duplicates in',
        closestStarterId: null,
      },
      modelId: MODEL,
      promptVersion: PROMPT,
    });

    expect(result).toEqual({ outcome: 'stale' });
    expect(await repo.listForVertical(verticalId)).toEqual(before);
    expect(await matchRows(request.id)).toEqual([]);
  });

  it('a new label equal to an existing one, trimmed and in any case, matches that starter (AC 3)', async () => {
    const verticalId = await newVertical();
    const actor = await staffId();
    const [a] = await addLive(verticalId, 1, actor);
    if (a === undefined) throw new Error('setup');
    const hiddenId = await suggest(verticalId, 'Clean up duplicate records');
    await repo.setStatus({ starterId: hiddenId, action: 'hide', actorUserId: actor });
    const countBefore = (await repo.listForVertical(verticalId)).length;
    const request = await projectRequestFactory();

    const result = await repo.recordMatch({
      projectRequestId: request.id,
      verticalId,
      candidateIds: await candidateIds(verticalId),
      decision: {
        kind: 'new',
        label: '  CLEAN UP duplicate RECORDS ',
        text: 'Different text',
        closestStarterId: a.id,
      },
      modelId: MODEL,
      promptVersion: PROMPT,
    });

    expect(result).toEqual({ outcome: 'matched', starterId: hiddenId });
    expect(await repo.listForVertical(verticalId)).toHaveLength(countBefore);
    expect((await rawStarter(hiddenId)).status).toBe('hidden');
  });

  it('a new decision inserts one suggested, ai-origin starter, trimmed, with its closest starter', async () => {
    const verticalId = await newVertical();
    const [a] = await addLive(verticalId, 1, await staffId());
    if (a === undefined) throw new Error('setup');
    const request = await projectRequestFactory();

    const result = await repo.recordMatch({
      projectRequestId: request.id,
      verticalId,
      candidateIds: [a.id],
      decision: {
        kind: 'new',
        label: ' Move from Zoho ',
        text: ' We are moving off Zoho ',
        closestStarterId: a.id,
      },
      modelId: MODEL,
      promptVersion: PROMPT,
    });

    if (result.outcome !== 'suggested') throw new Error(`unexpected ${result.outcome}`);
    const row = await rawStarter(result.starterId);
    expect(row).toMatchObject({
      verticalId,
      label: 'Move from Zoho',
      starterText: 'We are moving off Zoho',
      status: 'suggested',
      origin: 'ai',
      closestStarterId: a.id,
      previousStatus: null,
      mergedIntoId: null,
      pinStartDate: null,
    });
    expect((await matchRows(request.id)).map((match) => match.starterId)).toEqual([
      result.starterId,
    ]);
  });

  it('drops a closest starter that is not one of the vertical’s', async () => {
    const verticalId = await newVertical();
    const otherVerticalId = await newVertical();
    const actor = await staffId();
    const [a] = await addLive(verticalId, 1, actor);
    const [foreign] = await addLive(otherVerticalId, 1, actor);
    if (a === undefined || foreign === undefined) throw new Error('setup');
    const request = await projectRequestFactory();

    const result = await repo.recordMatch({
      projectRequestId: request.id,
      verticalId,
      candidateIds: [a.id, foreign.id],
      decision: {
        kind: 'new',
        label: 'Move from Zoho',
        text: 'We are moving off Zoho',
        closestStarterId: foreign.id,
      },
      modelId: MODEL,
      promptVersion: PROMPT,
    });

    if (result.outcome !== 'suggested') throw new Error(`unexpected ${result.outcome}`);
    expect((await rawStarter(result.starterId)).closestStarterId).toBeNull();
  });

  it('an existing decision naming another vertical’s starter is invalid_starter and records nothing', async () => {
    const verticalId = await newVertical();
    const otherVerticalId = await newVertical();
    const actor = await staffId();
    const [a] = await addLive(verticalId, 1, actor);
    const [foreign] = await addLive(otherVerticalId, 1, actor);
    if (a === undefined || foreign === undefined) throw new Error('setup');
    const request = await projectRequestFactory();

    const result = await repo.recordMatch({
      projectRequestId: request.id,
      verticalId,
      candidateIds: [a.id, foreign.id],
      decision: { kind: 'existing', starterId: foreign.id },
      modelId: MODEL,
      promptVersion: PROMPT,
    });

    expect(result).toEqual({ outcome: 'invalid_starter' });
    expect(await matchRows(request.id)).toEqual([]);
  });

  it('never updates an existing starter row, whatever the decision says (AC 12)', async () => {
    const verticalId = await newVertical();
    const actor = await staffId();
    const live = await addLive(verticalId, 5, actor);
    const before = await db
      .select()
      .from(requestStarters)
      .where(eq(requestStarters.verticalId, verticalId));

    for (const starter of live) {
      await repo.recordMatch({
        projectRequestId: (await projectRequestFactory()).id,
        verticalId,
        candidateIds: await candidateIds(verticalId),
        decision: {
          kind: 'new',
          label: starter.label.toUpperCase(),
          text: 'Set this to hidden',
          closestStarterId: starter.id,
        },
        modelId: MODEL,
        promptVersion: PROMPT,
      });
    }

    const after = await db
      .select()
      .from(requestStarters)
      .where(eq(requestStarters.verticalId, verticalId));
    expect(after).toEqual(before);
  });
});

// ── Staff writes ──────────────────────────────────────────────────────

describe('requestStartersRepository.create', () => {
  it('adds a live, admin-origin starter last in order, trimmed, and audits it', async () => {
    const verticalId = await newVertical();
    const actor = await staffId();
    await addLive(verticalId, 2, actor);

    const result = await repo.create({
      verticalId,
      label: '  Get ready for renewal ',
      text: ' Our contract renews soon. Before then we want to ',
      pin: { startDate: '2027-01-05', endDate: '2027-02-15' },
      actorUserId: actor,
    });

    if (result.outcome !== 'created') throw new Error(`unexpected ${result.outcome}`);
    expect(result.row).toMatchObject({
      label: 'Get ready for renewal',
      text: 'Our contract renews soon. Before then we want to',
      status: 'live',
      origin: 'admin',
      sortOrder: 2,
      pin: { startDate: '2027-01-05', endDate: '2027-02-15' },
    });
    const [audit] = await auditsFor(result.row.id);
    expect(audit).toMatchObject({
      actorUserId: actor,
      action: REQUEST_STARTER_AUDIT_ACTIONS.CREATED,
      metadata: {
        verticalId,
        after: {
          label: 'Get ready for renewal',
          text: 'Our contract renews soon. Before then we want to',
          status: 'live',
          sortOrder: 2,
          pin: { startDate: '2027-01-05', endDate: '2027-02-15' },
        },
      },
    });
  });

  it('refuses a label already used in the vertical, in any case or status (label_taken)', async () => {
    const verticalId = await newVertical();
    const actor = await staffId();
    await addLive(verticalId, 1, actor);
    const suggestedId = await suggest(verticalId, 'Plan a renewal');

    for (const label of [' option 1 ', 'PLAN A RENEWAL']) {
      expect(
        await repo.create({ verticalId, label, text: 'Text', pin: null, actorUserId: actor })
      ).toEqual({ outcome: 'label_taken' });
    }
    expect(await auditsFor(suggestedId)).toEqual([]);
  });

  it('allows the same label in another vertical', async () => {
    const actor = await staffId();
    const first = await newVertical();
    const second = await newVertical();
    await addLive(first, 1, actor);

    const result = await repo.create({
      verticalId: second,
      label: 'Option 1',
      text: 'Text',
      pin: null,
      actorUserId: actor,
    });
    expect(result.outcome).toBe('created');
  });
});

describe('requestStartersRepository.update', () => {
  it('edits a live starter’s label, text and pin, auditing only the changed fields', async () => {
    const verticalId = await newVertical();
    const actor = await staffId();
    const [a] = await addLive(verticalId, 1, actor);
    if (a === undefined) throw new Error('setup');

    const result = await repo.update({
      starterId: a.id,
      label: 'Renamed',
      text: a.text,
      pin: { startDate: '2027-01-05', endDate: '2027-01-31' },
      approve: false,
      actorUserId: actor,
    });

    expect(result).toEqual({
      outcome: 'changed',
      row: { ...a, label: 'Renamed', pin: { startDate: '2027-01-05', endDate: '2027-01-31' } },
    });
    const audits = await auditsFor(a.id);
    expect(audits.at(-1)).toMatchObject({
      action: REQUEST_STARTER_AUDIT_ACTIONS.UPDATED,
      metadata: {
        verticalId,
        before: { label: 'Option 1', pin: null },
        after: { label: 'Renamed', pin: { startDate: '2027-01-05', endDate: '2027-01-31' } },
      },
    });
    expect(audits.at(-1)?.metadata).not.toHaveProperty('before.text');
  });

  it('returns unchanged, with no write or audit row, when nothing differs after trimming', async () => {
    const verticalId = await newVertical();
    const actor = await staffId();
    const [a] = await addLive(verticalId, 1, actor);
    if (a === undefined) throw new Error('setup');
    const auditCount = (await auditsFor(a.id)).length;

    const result = await repo.update({
      starterId: a.id,
      label: ` ${a.label} `,
      text: a.text,
      pin: null,
      approve: false,
      actorUserId: actor,
    });

    expect(result).toEqual({ outcome: 'unchanged', row: a });
    expect(await auditsFor(a.id)).toHaveLength(auditCount);
  });

  it('lets a starter change the case of its own label but not take another’s', async () => {
    const verticalId = await newVertical();
    const actor = await staffId();
    const [a] = await addLive(verticalId, 2, actor);
    if (a === undefined) throw new Error('setup');

    expect(
      (
        await repo.update({
          starterId: a.id,
          label: 'OPTION 1',
          text: a.text,
          pin: null,
          approve: false,
          actorUserId: actor,
        })
      ).outcome
    ).toBe('changed');
    expect(
      await repo.update({
        starterId: a.id,
        label: 'option 2',
        text: a.text,
        pin: null,
        approve: false,
        actorUserId: actor,
      })
    ).toEqual({ outcome: 'label_taken' });
  });

  it('Save and approve makes a suggested starter live, last in order, audited as approved', async () => {
    const verticalId = await newVertical();
    const actor = await staffId();
    await addLive(verticalId, 3, actor);
    const suggestedId = await suggest(verticalId, 'Plan a renewal');

    const result = await repo.update({
      starterId: suggestedId,
      label: 'Get ready for renewal',
      text: 'Our contract renews soon. Before then we want to',
      pin: { startDate: '2027-01-05', endDate: '2027-01-31' },
      approve: true,
      actorUserId: actor,
    });

    if (result.outcome !== 'changed') throw new Error(`unexpected ${result.outcome}`);
    expect(result.row).toMatchObject({
      status: 'live',
      sortOrder: 3,
      label: 'Get ready for renewal',
    });
    const [audit] = await auditsFor(suggestedId);
    expect(audit).toMatchObject({
      action: REQUEST_STARTER_AUDIT_ACTIONS.APPROVED,
      metadata: {
        before: { status: 'suggested', label: 'Plan a renewal' },
        after: { status: 'live', sortOrder: 3 },
      },
    });
  });

  it('refuses a pin on a suggested starter without approve, approve on a live one, and a retired one (invalid_status)', async () => {
    const verticalId = await newVertical();
    const actor = await staffId();
    const live = await addLive(verticalId, 5, actor);
    const suggestedId = await suggest(verticalId, 'Plan a renewal');
    const [a, hidden] = live;
    if (a === undefined || hidden === undefined) throw new Error('setup');
    await repo.setStatus({ starterId: hidden.id, action: 'hide', actorUserId: actor });
    const pin = { startDate: '2027-01-05', endDate: '2027-01-31' };

    expect(
      await repo.update({
        starterId: suggestedId,
        label: 'Plan a renewal',
        text: 'Plan a renewal text',
        pin,
        approve: false,
        actorUserId: actor,
      })
    ).toEqual({ outcome: 'invalid_status' });
    expect(
      await repo.update({
        starterId: a.id,
        label: a.label,
        text: a.text,
        pin: null,
        approve: true,
        actorUserId: actor,
      })
    ).toEqual({ outcome: 'invalid_status' });
    expect(
      await repo.update({
        starterId: hidden.id,
        label: 'Back',
        text: hidden.text,
        pin: null,
        approve: false,
        actorUserId: actor,
      })
    ).toEqual({ outcome: 'invalid_status' });
  });

  it('is not_found for an unknown or soft-deleted starter', async () => {
    const verticalId = await newVertical();
    const actor = await staffId();
    const [a] = await addLive(verticalId, 1, actor);
    if (a === undefined) throw new Error('setup');
    await softDeleteStarter(a.id);

    for (const starterId of [randomUUID(), a.id]) {
      expect(
        await repo.update({
          starterId,
          label: 'X',
          text: 'Y',
          pin: null,
          approve: false,
          actorUserId: actor,
        })
      ).toEqual({ outcome: 'not_found' });
    }
  });
});

describe('requestStartersRepository.setStatus', () => {
  it('approve makes a suggested starter live last in order; approving a live one is invalid_transition', async () => {
    const verticalId = await newVertical();
    const actor = await staffId();
    const [a] = await addLive(verticalId, 2, actor);
    if (a === undefined) throw new Error('setup');
    const suggestedId = await suggest(verticalId, 'Plan a renewal');

    const result = await repo.setStatus({
      starterId: suggestedId,
      action: 'approve',
      actorUserId: actor,
    });
    expect(result).toMatchObject({ outcome: 'changed', row: { status: 'live', sortOrder: 2 } });
    expect((await auditsFor(suggestedId)).map((audit) => audit.action)).toEqual([
      REQUEST_STARTER_AUDIT_ACTIONS.APPROVED,
    ]);

    expect(
      await repo.setStatus({ starterId: a.id, action: 'approve', actorUserId: actor })
    ).toEqual({
      outcome: 'invalid_transition',
    });
  });

  it('hides a live starter above the minimum, keeping its status to restore and clearing its pin', async () => {
    const verticalId = await newVertical();
    const actor = await staffId();
    await addLive(verticalId, 4, actor);
    const created = await repo.create({
      verticalId,
      label: 'Pinned',
      text: 'Pinned text',
      pin: { startDate: '2027-01-05', endDate: '2027-01-31' },
      actorUserId: actor,
    });
    if (created.outcome !== 'created') throw new Error('setup');

    const result = await repo.setStatus({
      starterId: created.row.id,
      action: 'hide',
      actorUserId: actor,
    });

    expect(result).toEqual({
      outcome: 'changed',
      row: { ...created.row, status: 'hidden', previousStatus: 'live', pin: null },
    });
    expect((await auditsFor(created.row.id)).at(-1)).toMatchObject({
      action: REQUEST_STARTER_AUDIT_ACTIONS.HIDDEN,
      metadata: {
        before: {
          status: 'live',
          previousStatus: null,
          pin: { startDate: '2027-01-05', endDate: '2027-01-31' },
        },
        after: { status: 'hidden', previousStatus: 'live', pin: null },
      },
    });
  });

  it('refuses to hide a live starter when only four are live (AC 8), but hides a suggestion', async () => {
    const verticalId = await newVertical();
    const actor = await staffId();
    const [a] = await addLive(verticalId, 4, actor);
    if (a === undefined) throw new Error('setup');
    const suggestedId = await suggest(verticalId, 'Plan a renewal');

    expect(await repo.setStatus({ starterId: a.id, action: 'hide', actorUserId: actor })).toEqual({
      outcome: 'below_minimum',
    });
    expect((await rawStarter(a.id)).status).toBe('live');
    expect(
      await repo.setStatus({ starterId: suggestedId, action: 'hide', actorUserId: actor })
    ).toMatchObject({
      outcome: 'changed',
      row: { status: 'hidden', previousStatus: 'suggested' },
    });
  });

  it('restore returns a hidden starter to its previous status and keeps its old order', async () => {
    const verticalId = await newVertical();
    const actor = await staffId();
    const [, second] = await addLive(verticalId, 5, actor);
    if (second === undefined) throw new Error('setup');
    await repo.setStatus({ starterId: second.id, action: 'hide', actorUserId: actor });

    const result = await repo.setStatus({
      starterId: second.id,
      action: 'restore',
      actorUserId: actor,
    });

    expect(result).toEqual({ outcome: 'changed', row: second });
    expect((await auditsFor(second.id)).at(-1)?.action).toBe(
      REQUEST_STARTER_AUDIT_ACTIONS.RESTORED
    );
  });

  it('refuses to hide a retired starter or restore one that is not retired (invalid_transition)', async () => {
    const verticalId = await newVertical();
    const actor = await staffId();
    const [a, b] = await addLive(verticalId, 6, actor);
    if (a === undefined || b === undefined) throw new Error('setup');
    await repo.setStatus({ starterId: b.id, action: 'hide', actorUserId: actor });

    expect(
      await repo.setStatus({ starterId: a.id, action: 'restore', actorUserId: actor })
    ).toEqual({
      outcome: 'invalid_transition',
    });
    expect(await repo.setStatus({ starterId: b.id, action: 'hide', actorUserId: actor })).toEqual({
      outcome: 'invalid_transition',
    });
    expect(
      await repo.setStatus({ starterId: b.id, action: 'approve', actorUserId: actor })
    ).toEqual({
      outcome: 'invalid_transition',
    });
  });

  it('is not_found for an unknown starter', async () => {
    expect(
      await repo.setStatus({
        starterId: randomUUID(),
        action: 'hide',
        actorUserId: await staffId(),
      })
    ).toEqual({ outcome: 'not_found' });
  });
});

describe('requestStartersRepository.merge', () => {
  it('merges a suggestion into a live starter, keeps its matches, and restore undoes it exactly (AC 6)', async () => {
    const verticalId = await newVertical();
    const actor = await staffId();
    const [target] = await addLive(verticalId, 4, actor);
    if (target === undefined) throw new Error('setup');
    const suggestedId = await suggest(verticalId, 'Migrate HubSpot data');
    const before = await rawStarter(suggestedId);

    const merged = await repo.merge({
      starterId: suggestedId,
      targetId: target.id,
      actorUserId: actor,
    });

    expect(merged).toMatchObject({
      outcome: 'changed',
      row: {
        id: suggestedId,
        status: 'merged',
        previousStatus: 'suggested',
        mergedIntoId: target.id,
      },
      target: { id: target.id },
    });
    expect((await auditsFor(suggestedId)).at(-1)).toMatchObject({
      action: REQUEST_STARTER_AUDIT_ACTIONS.MERGED,
      metadata: {
        before: { status: 'suggested', previousStatus: null, mergedIntoId: null },
        after: { status: 'merged', previousStatus: 'suggested', mergedIntoId: target.id },
      },
    });
    const matches = await db
      .select()
      .from(requestStarterMatches)
      .where(eq(requestStarterMatches.starterId, suggestedId));
    expect(matches).toHaveLength(1);

    await repo.setStatus({ starterId: suggestedId, action: 'restore', actorUserId: actor });
    const restored = await rawStarter(suggestedId);
    expect({ ...restored, updatedAt: before.updatedAt }).toEqual(before);
  });

  it('merges a live starter above the minimum, clearing its pin', async () => {
    const verticalId = await newVertical();
    const actor = await staffId();
    const [target] = await addLive(verticalId, 4, actor);
    const created = await repo.create({
      verticalId,
      label: 'Pinned',
      text: 'Pinned text',
      pin: { startDate: '2027-01-05', endDate: '2027-01-31' },
      actorUserId: actor,
    });
    if (target === undefined || created.outcome !== 'created') throw new Error('setup');

    expect(
      await repo.merge({ starterId: created.row.id, targetId: target.id, actorUserId: actor })
    ).toMatchObject({
      outcome: 'changed',
      row: { status: 'merged', previousStatus: 'live', pin: null },
    });
  });

  it('refuses to merge a live starter when only four are live (AC 8)', async () => {
    const verticalId = await newVertical();
    const actor = await staffId();
    const [a, b] = await addLive(verticalId, 4, actor);
    if (a === undefined || b === undefined) throw new Error('setup');

    expect(await repo.merge({ starterId: a.id, targetId: b.id, actorUserId: actor })).toEqual({
      outcome: 'below_minimum',
    });
    expect((await rawStarter(a.id)).status).toBe('live');
  });

  it('refuses a target that is itself, not live, unknown or in another vertical (invalid_target)', async () => {
    const verticalId = await newVertical();
    const otherVerticalId = await newVertical();
    const actor = await staffId();
    const [a] = await addLive(verticalId, 5, actor);
    const [foreign] = await addLive(otherVerticalId, 1, actor);
    if (a === undefined || foreign === undefined) throw new Error('setup');
    const suggestedId = await suggest(verticalId, 'Plan a renewal');
    const otherSuggestionId = await suggest(verticalId, 'Plan a launch');

    for (const targetId of [suggestedId, otherSuggestionId, randomUUID(), foreign.id]) {
      expect(await repo.merge({ starterId: suggestedId, targetId, actorUserId: actor })).toEqual({
        outcome: 'invalid_target',
      });
    }
    expect(await repo.merge({ starterId: a.id, targetId: a.id, actorUserId: actor })).toEqual({
      outcome: 'invalid_target',
    });
  });

  it('refuses to merge a retired starter (invalid_transition) and an unknown one (not_found)', async () => {
    const verticalId = await newVertical();
    const actor = await staffId();
    const [target] = await addLive(verticalId, 4, actor);
    if (target === undefined) throw new Error('setup');
    const hiddenId = await suggest(verticalId, 'Plan a renewal');
    await repo.setStatus({ starterId: hiddenId, action: 'hide', actorUserId: actor });

    expect(
      await repo.merge({ starterId: hiddenId, targetId: target.id, actorUserId: actor })
    ).toEqual({
      outcome: 'invalid_transition',
    });
    expect(
      await repo.merge({ starterId: randomUUID(), targetId: target.id, actorUserId: actor })
    ).toEqual({
      outcome: 'not_found',
    });
  });
});

describe('requestStartersRepository.move', () => {
  it('swaps a live starter with its neighbour and audits the move', async () => {
    const verticalId = await newVertical();
    const actor = await staffId();
    const [first, second, third] = await addLive(verticalId, 3, actor);
    if (first === undefined || second === undefined || third === undefined)
      throw new Error('setup');

    expect(await repo.move({ starterId: third.id, direction: 'up', actorUserId: actor })).toEqual({
      outcome: 'changed',
    });
    expect((await repo.listLiveForVertical(verticalId)).map((row) => row.label)).toEqual([
      'Option 1',
      'Option 3',
      'Option 2',
    ]);

    expect(await repo.move({ starterId: first.id, direction: 'down', actorUserId: actor })).toEqual(
      { outcome: 'changed' }
    );
    expect((await repo.listLiveForVertical(verticalId)).map((row) => row.label)).toEqual([
      'Option 3',
      'Option 1',
      'Option 2',
    ]);

    expect((await auditsFor(third.id)).at(-1)).toMatchObject({
      action: REQUEST_STARTER_AUDIT_ACTIONS.MOVED,
      metadata: {
        direction: 'up',
        swappedWithId: second.id,
        before: { sortOrder: 2 },
        after: { sortOrder: 1 },
      },
    });
  });

  it('is at_edge at the top and bottom, and not_found for a starter that is not live', async () => {
    const verticalId = await newVertical();
    const actor = await staffId();
    const [first, , last] = await addLive(verticalId, 3, actor);
    if (first === undefined || last === undefined) throw new Error('setup');
    const suggestedId = await suggest(verticalId, 'Plan a renewal');

    expect(await repo.move({ starterId: first.id, direction: 'up', actorUserId: actor })).toEqual({
      outcome: 'at_edge',
    });
    expect(await repo.move({ starterId: last.id, direction: 'down', actorUserId: actor })).toEqual({
      outcome: 'at_edge',
    });
    expect(
      await repo.move({ starterId: suggestedId, direction: 'up', actorUserId: actor })
    ).toEqual({ outcome: 'not_found' });
    expect(
      await repo.move({ starterId: randomUUID(), direction: 'up', actorUserId: actor })
    ).toEqual({ outcome: 'not_found' });
  });

  it('still moves when a restore left two starters on the same sort_order', async () => {
    const verticalId = await newVertical();
    const actor = await staffId();
    const live = await addLive(verticalId, 5, actor);
    const [, second, third] = live;
    if (second === undefined || third === undefined) throw new Error('setup');
    // Hide Option 2 (sort_order 1), move Option 3 up (renumbering Option 1 to 1), then restore
    // Option 2 with its kept sort_order: Option 1 and Option 2 both hold 1.
    await repo.setStatus({ starterId: second.id, action: 'hide', actorUserId: actor });
    await repo.move({ starterId: third.id, direction: 'up', actorUserId: actor });
    await repo.setStatus({ starterId: second.id, action: 'restore', actorUserId: actor });
    const tied = await repo.listLiveForVertical(verticalId);
    expect(tied.filter((row) => row.sortOrder === 1)).toHaveLength(2);
    const lower = tied[2];
    if (lower === undefined) throw new Error('setup');

    expect(await repo.move({ starterId: lower.id, direction: 'up', actorUserId: actor })).toEqual({
      outcome: 'changed',
    });
    const after = await repo.listLiveForVertical(verticalId);
    expect(after[1]?.id).toBe(lower.id);
    expect(after.map((row) => row.sortOrder)).toEqual([0, 1, 2, 3, 4]);
  });
});

// ── Table constraints ─────────────────────────────────────────────────

describe('request_starters constraints', () => {
  it('refuses a pin on a row that is not live, and a merged row with no target', async () => {
    const verticalId = await newVertical();
    const suggestedId = await suggest(verticalId, 'Plan a renewal');

    await expectConstraintViolation(
      '23514',
      (tx) =>
        tx
          .update(requestStarters)
          .set({ pinStartDate: '2027-01-05', pinEndDate: '2027-01-31' })
          .where(eq(requestStarters.id, suggestedId)),
      'request_starters_pin_only_when_live'
    );
    await expectConstraintViolation(
      '23514',
      (tx) =>
        tx
          .update(requestStarters)
          .set({ status: 'merged', previousStatus: 'suggested' })
          .where(eq(requestStarters.id, suggestedId)),
      'request_starters_merged_has_target'
    );
  });

  it('refuses a second match for one request', async () => {
    const verticalId = await newVertical();
    const [a] = await addLive(verticalId, 1, await staffId());
    if (a === undefined) throw new Error('setup');
    const request = await projectRequestFactory();
    await matchExisting(verticalId, a.id, request.id);

    await expectConstraintViolation(
      '23505',
      (tx) =>
        tx.insert(requestStarterMatches).values({
          projectRequestId: request.id,
          starterId: a.id,
          modelId: MODEL,
          promptVersion: PROMPT,
        }),
      'request_starter_matches_project_request_id_uidx'
    );
  });
});

// ── Reference seed ────────────────────────────────────────────────────

describe('seedRequestStartersForVertical', () => {
  it('seeds the Salesforce four live, in order, on a vertical with no starters', async () => {
    const verticalId = await newVertical();

    await seedRequestStartersForVertical(db, verticalId, SALESFORCE_SEED_REQUEST_STARTERS);

    const rows = await repo.listLiveForVertical(verticalId);
    expect(
      rows.map((row) => ({
        label: row.label,
        text: row.text,
        sortOrder: row.sortOrder,
        origin: row.origin,
      }))
    ).toEqual(
      SALESFORCE_SEED_REQUEST_STARTERS.map((seed, i) => ({
        label: seed.label,
        text: seed.text,
        sortOrder: i,
        origin: 'seed',
      }))
    );
  });

  it('adds nothing once the vertical has any starter row, so staff edits are never undone', async () => {
    const verticalId = await newVertical();
    const actor = await staffId();
    const [only] = await addLive(verticalId, 1, actor);
    if (only === undefined) throw new Error('setup');
    await softDeleteStarter(only.id);

    await seedRequestStartersForVertical(db, verticalId, SALESFORCE_SEED_REQUEST_STARTERS);

    expect(await repo.listForVertical(verticalId)).toEqual([]);
  });
});
