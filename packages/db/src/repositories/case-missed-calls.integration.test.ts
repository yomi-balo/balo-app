import { describe, it, expect } from 'vitest';
import { randomUUID } from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import { db } from '../client';
import { calendarConnections, companyMembers, expertProfiles, meetings, users } from '../schema';
import {
  agencyFactory,
  caseEngagementFactory,
  companyFactory,
  companyMemberFactory,
  conversationMessageFactory,
  expertDraftFactory,
  meetingFactory,
  meetingRingFactory,
  userFactory,
} from '../test/factories';
import { softDeleteEngagementFixture } from '../test/helpers/soft-delete-engagement';
import { caseMissedCallsRepository } from './case-missed-calls';

const T0 = new Date('2026-12-01T10:00:00.000Z');
const at = (minutes: number): Date => new Date(T0.getTime() + minutes * 60_000);

interface Scenario {
  engagementId: string;
  conversationId: string;
  companyId: string;
  expertProfileId: string;
  expertUserId: string;
  clientUserId: string;
}

async function seedScenario(
  opts: { agencyId?: string; title?: string; expertProfileId?: string } = {}
): Promise<Scenario> {
  const company = await companyFactory({ isPersonal: false, name: 'Northwind' });
  const client = await userFactory({ firstName: 'Jordan', lastName: 'Lee' });
  await companyMemberFactory({ companyId: company.id, userId: client.id });
  const expert =
    opts.expertProfileId === undefined
      ? await expertDraftFactory()
      : { id: opts.expertProfileId, userId: await expertUserIdOf(opts.expertProfileId) };
  const seeded = await caseEngagementFactory({
    companyId: company.id,
    expertProfileId: expert.id,
    values: opts.agencyId === undefined ? {} : { deliveringAgencyId: opts.agencyId },
    caseValues: { title: opts.title ?? 'Flow question' },
  });
  return {
    engagementId: seeded.engagement.id,
    conversationId: seeded.conversationId,
    companyId: company.id,
    expertProfileId: expert.id,
    expertUserId: expert.userId,
    clientUserId: client.id,
  };
}

async function expertUserIdOf(expertProfileId: string): Promise<string> {
  const [row] = await db
    .select({ userId: expertProfiles.userId })
    .from(expertProfiles)
    .where(eq(expertProfiles.id, expertProfileId));
  if (row === undefined) {
    throw new Error('expert profile not found');
  }
  return row.userId;
}

function clientRing(
  sc: Scenario,
  minutes: number,
  status: 'unanswered' | 'declined' | 'connected' = 'unanswered'
): ReturnType<typeof meetingRingFactory> {
  return meetingRingFactory({
    engagementId: sc.engagementId,
    callerUserId: sc.clientUserId,
    calleeUserId: sc.expertUserId,
    callerSide: 'client',
    status,
    createdAt: at(minutes),
  });
}

describe('caseMissedCallsRepository.findOpenForCase (BAL-707)', () => {
  it('opens on an unanswered client ring and projects the caller and company', async () => {
    const sc = await seedScenario();
    const ring = await clientRing(sc, 1);

    const row = await caseMissedCallsRepository.findOpenForCase(sc.engagementId);

    expect(row).toMatchObject({
      engagementId: sc.engagementId,
      ringId: ring.id,
      attemptId: null,
      callerUserId: sc.clientUserId,
      callerFirstName: 'Jordan',
      callerLastName: 'Lee',
      companyName: 'Northwind',
      companyIsPersonal: false,
    });
    expect(row?.ringCreatedAt).toEqual(at(1));
  });

  it('is undefined with no ring, a declined-only ring, or an expert-side unanswered ring', async () => {
    const none = await seedScenario();
    const declined = await seedScenario();
    await clientRing(declined, 1, 'declined');
    const expertCaller = await seedScenario();
    await meetingRingFactory({
      engagementId: expertCaller.engagementId,
      callerUserId: expertCaller.expertUserId,
      calleeUserId: expertCaller.clientUserId,
      callerSide: 'expert',
      createdAt: at(1),
    });

    for (const sc of [none, declined, expertCaller]) {
      await expect(
        caseMissedCallsRepository.findOpenForCase(sc.engagementId)
      ).resolves.toBeUndefined();
    }
  });

  it('is cleared by an expert-side written message after the ring, not by one before it', async () => {
    const sc = await seedScenario();
    await conversationMessageFactory({
      conversationId: sc.conversationId,
      senderUserId: sc.expertUserId,
      createdAt: at(0),
    });
    await clientRing(sc, 1);
    expect(await caseMissedCallsRepository.findOpenForCase(sc.engagementId)).toBeDefined();

    await conversationMessageFactory({
      conversationId: sc.conversationId,
      senderUserId: sc.expertUserId,
      createdAt: at(2),
    });

    await expect(
      caseMissedCallsRepository.findOpenForCase(sc.engagementId)
    ).resolves.toBeUndefined();
  });

  it('stays open for a client message after the ring', async () => {
    const sc = await seedScenario();
    await clientRing(sc, 1);
    await conversationMessageFactory({
      conversationId: sc.conversationId,
      senderUserId: sc.clientUserId,
      createdAt: at(2),
    });

    expect(await caseMissedCallsRepository.findOpenForCase(sc.engagementId)).toBeDefined();
  });

  it('is cleared by a connected ring after the ring', async () => {
    const sc = await seedScenario();
    await clientRing(sc, 1);
    await clientRing(sc, 3, 'connected');

    await expect(
      caseMissedCallsRepository.findOpenForCase(sc.engagementId)
    ).resolves.toBeUndefined();
  });

  it('is cleared by a booked meeting created after the ring, but not by a cancelled one, one created before it, or a Call now meeting', async () => {
    const sc = await seedScenario();
    await meetingFactory({
      contexts: [{ contextType: 'case', contextId: sc.engagementId }],
      values: { createdAt: at(0) },
    });
    await meetingFactory({
      contexts: [{ contextType: 'case', contextId: sc.engagementId }],
      values: { createdAt: at(4), status: 'cancelled' },
    });
    await clientRing(sc, 1);
    // A later Call now: its own meeting carries a new_meeting ring, so it is not a booking.
    await clientRing(sc, 5, 'declined');
    expect(await caseMissedCallsRepository.findOpenForCase(sc.engagementId)).toBeDefined();

    await meetingFactory({
      contexts: [{ contextType: 'case', contextId: sc.engagementId }],
      values: { createdAt: at(6) },
    });

    await expect(
      caseMissedCallsRepository.findOpenForCase(sc.engagementId)
    ).resolves.toBeUndefined();
  });

  it('is cleared by a call held after the ring even when the booking predates it', async () => {
    const sc = await seedScenario();
    const booked = await meetingFactory({
      contexts: [{ contextType: 'case', contextId: sc.engagementId }],
      values: { createdAt: at(0), scheduledStart: at(60), scheduledEnd: at(90) },
    });
    await clientRing(sc, 1);
    expect(await caseMissedCallsRepository.findOpenForCase(sc.engagementId)).toBeDefined();

    await db
      .update(meetings)
      .set({ status: 'ended', outcome: 'completed', startedAt: at(60), endedAt: at(80) })
      .where(eq(meetings.id, booked.meeting.id));

    await expect(
      caseMissedCallsRepository.findOpenForCase(sc.engagementId)
    ).resolves.toBeUndefined();
  });

  it('follows the latest unanswered ring: a newer one reopens after an expert reply to the older', async () => {
    const sc = await seedScenario();
    await clientRing(sc, 1);
    await conversationMessageFactory({
      conversationId: sc.conversationId,
      senderUserId: sc.expertUserId,
      createdAt: at(2),
    });
    expect(await caseMissedCallsRepository.findOpenForCase(sc.engagementId)).toBeUndefined();

    const second = await clientRing(sc, 3);

    const row = await caseMissedCallsRepository.findOpenForCase(sc.engagementId);
    expect(row?.ringId).toBe(second.id);
  });

  it('ignores a soft-deleted ring and a soft-deleted case', async () => {
    const deletedRing = await seedScenario();
    await meetingRingFactory({
      engagementId: deletedRing.engagementId,
      callerUserId: deletedRing.clientUserId,
      calleeUserId: deletedRing.expertUserId,
      createdAt: at(1),
      deletedAt: at(2),
    });
    const deletedCase = await seedScenario();
    await clientRing(deletedCase, 1);
    await softDeleteEngagementFixture(deletedCase.engagementId);

    await expect(
      caseMissedCallsRepository.findOpenForCase(deletedRing.engagementId)
    ).resolves.toBeUndefined();
    await expect(
      caseMissedCallsRepository.findOpenForCase(deletedCase.engagementId)
    ).resolves.toBeUndefined();
  });
});

describe('caseMissedCallsRepository.listOpenForAlerts (BAL-707)', () => {
  it('lists open missed calls oldest ring first, honouring the limit and skipping cleared ones', async () => {
    const newer = await seedScenario({ title: 'Newer' });
    const older = await seedScenario({ title: 'Older' });
    const cleared = await seedScenario({ title: 'Cleared' });
    await clientRing(newer, 10);
    await clientRing(older, 5);
    await clientRing(cleared, 1);
    await clientRing(cleared, 2, 'connected');

    const all = await caseMissedCallsRepository.listOpenForAlerts(500);
    const ours = all.filter((r) =>
      [newer, older, cleared].some((sc) => sc.engagementId === r.engagementId)
    );

    expect(ours.map((r) => r.caseTitle)).toEqual(['Older', 'Newer']);
    const limited = await caseMissedCallsRepository.listOpenForAlerts(1);
    expect(limited).toHaveLength(1);
  });

  it('projects the expert reach facts, the agency and whether the client left a message', async () => {
    const agency = await agencyFactory();
    const sc = await seedScenario({ agencyId: agency.id });
    await clientRing(sc, 1);

    const [before] = (await caseMissedCallsRepository.listOpenForAlerts(500)).filter(
      (r) => r.engagementId === sc.engagementId
    );
    expect(before).toMatchObject({
      agencyName: agency.name,
      expertPhoneVerified: false,
      expertHasActiveCalendar: false,
      clientLeftMessage: false,
      callerFirstName: 'Jordan',
      companyName: 'Northwind',
    });

    await db
      .update(users)
      .set({ phoneVerifiedAt: at(0) })
      .where(eq(users.id, sc.expertUserId));
    await db.insert(calendarConnections).values({
      expertProfileId: sc.expertProfileId,
      endUserAccountId: `acct-${randomUUID()}`,
      provider: 'google',
      credentialStatus: 'ACTIVE',
    });
    await conversationMessageFactory({
      conversationId: sc.conversationId,
      senderUserId: sc.clientUserId,
      createdAt: at(2),
    });

    const [after] = (await caseMissedCallsRepository.listOpenForAlerts(500)).filter(
      (r) => r.engagementId === sc.engagementId
    );
    expect(after).toMatchObject({
      expertPhoneVerified: true,
      expertHasActiveCalendar: true,
      clientLeftMessage: true,
    });
  });
});

describe('caseMissedCallsRepository.listBookableNoticeCandidates (BAL-707)', () => {
  it('names the caller for a missed call and the first client sender for a message-opened case', async () => {
    const missed = await seedScenario({ title: 'Missed' });
    await clientRing(missed, 1);
    const expertProfileId = missed.expertProfileId;
    const opened = await seedScenario({ title: 'Opened', expertProfileId });
    const second = await userFactory();
    await companyMemberFactory({ companyId: opened.companyId, userId: second.id });
    await conversationMessageFactory({
      conversationId: opened.conversationId,
      senderUserId: opened.clientUserId,
      createdAt: at(1),
    });
    await conversationMessageFactory({
      conversationId: opened.conversationId,
      senderUserId: second.id,
      createdAt: at(2),
    });

    const result = await caseMissedCallsRepository.listBookableNoticeCandidates(expertProfileId);

    const byTitle = [...result.candidates].sort((a, b) => a.caseTitle.localeCompare(b.caseTitle));
    expect(byTitle).toEqual([
      {
        engagementId: missed.engagementId,
        caseTitle: 'Missed',
        recipientUserId: missed.clientUserId,
        reason: 'missed_call',
      },
      {
        engagementId: opened.engagementId,
        caseTitle: 'Opened',
        recipientUserId: opened.clientUserId,
        reason: 'opened_by_message',
      },
    ]);
    expect(result.expertFirstName).not.toBeNull();
  });

  it('prefers missed_call when a case has both a ring and a client message', async () => {
    const sc = await seedScenario();
    await conversationMessageFactory({
      conversationId: sc.conversationId,
      senderUserId: sc.clientUserId,
      createdAt: at(0),
    });
    await clientRing(sc, 1);

    const { candidates } = await caseMissedCallsRepository.listBookableNoticeCandidates(
      sc.expertProfileId
    );

    expect(candidates.map((c) => c.reason)).toEqual(['missed_call']);
  });

  it('excludes a booked case but keeps one whose only meeting is a Call now meeting', async () => {
    const booked = await seedScenario({ title: 'Booked' });
    await clientRing(booked, 1);
    await meetingFactory({
      contexts: [{ contextType: 'case', contextId: booked.engagementId }],
      values: { createdAt: at(2) },
    });
    const callNow = await seedScenario({
      title: 'Call now only',
      expertProfileId: booked.expertProfileId,
    });
    await clientRing(callNow, 1);

    const { candidates } = await caseMissedCallsRepository.listBookableNoticeCandidates(
      booked.expertProfileId
    );

    expect(candidates.map((c) => c.caseTitle)).toEqual(['Call now only']);
  });

  it('excludes a case whose last ring connected, a closed case and a departed recipient', async () => {
    const connected = await seedScenario({ title: 'Connected' });
    await clientRing(connected, 1);
    await clientRing(connected, 2, 'connected');
    const closed = await seedScenario({
      title: 'Closed',
      expertProfileId: connected.expertProfileId,
    });
    await clientRing(closed, 1);
    await softDeleteEngagementFixture(closed.engagementId);
    const departed = await seedScenario({
      title: 'Departed',
      expertProfileId: connected.expertProfileId,
    });
    await clientRing(departed, 1);
    await db
      .update(companyMembers)
      .set({ deletedAt: new Date() })
      .where(
        and(
          eq(companyMembers.companyId, departed.companyId),
          eq(companyMembers.userId, departed.clientUserId)
        )
      );

    const { candidates } = await caseMissedCallsRepository.listBookableNoticeCandidates(
      connected.expertProfileId
    );

    expect(candidates).toEqual([]);
  });

  it('excludes a missed_call case with a completed booking after the ring, but keeps one after a plain expert reply', async () => {
    const held = await seedScenario({ title: 'Held' });
    await clientRing(held, 1);
    const booking = await meetingFactory({
      contexts: [{ contextType: 'case', contextId: held.engagementId }],
      values: { createdAt: at(0), scheduledStart: at(60), scheduledEnd: at(90) },
    });
    await db
      .update(meetings)
      .set({ status: 'ended', outcome: 'completed', startedAt: at(60), endedAt: at(80) })
      .where(eq(meetings.id, booking.meeting.id));
    const replied = await seedScenario({
      title: 'Replied',
      expertProfileId: held.expertProfileId,
    });
    await clientRing(replied, 1);
    await conversationMessageFactory({
      conversationId: replied.conversationId,
      senderUserId: replied.expertUserId,
      createdAt: at(2),
    });

    const { candidates } = await caseMissedCallsRepository.listBookableNoticeCandidates(
      held.expertProfileId
    );

    expect(candidates.map((c) => c.caseTitle)).toEqual(['Replied']);
    expect(candidates[0]?.reason).toBe('missed_call');
  });

  it('returns no candidates for an unknown expert profile', async () => {
    await expect(
      caseMissedCallsRepository.listBookableNoticeCandidates(randomUUID())
    ).resolves.toEqual({ expertFirstName: null, candidates: [] });
  });
});

describe('caseMissedCallsRepository.findExpertReachFacts (BAL-707)', () => {
  it('is undefined for an unknown case', async () => {
    await expect(
      caseMissedCallsRepository.findExpertReachFacts(randomUUID())
    ).resolves.toBeUndefined();
  });

  it('reports reach facts, and bookable only for a public profile', async () => {
    const agency = await agencyFactory();
    const sc = await seedScenario({ agencyId: agency.id });

    const before = await caseMissedCallsRepository.findExpertReachFacts(sc.engagementId);
    expect(before).toMatchObject({
      agencyName: agency.name,
      phoneVerified: false,
      hasActiveCalendar: false,
      bookable: false,
    });

    await db
      .update(expertProfiles)
      .set({ bookable: true })
      .where(eq(expertProfiles.id, sc.expertProfileId));
    expect((await caseMissedCallsRepository.findExpertReachFacts(sc.engagementId))?.bookable).toBe(
      false
    );

    await db
      .update(expertProfiles)
      .set({ searchable: true, approvedAt: at(0) })
      .where(eq(expertProfiles.id, sc.expertProfileId));
    await db
      .update(users)
      .set({ phoneVerifiedAt: at(0) })
      .where(eq(users.id, sc.expertUserId));
    expect(await caseMissedCallsRepository.findExpertReachFacts(sc.engagementId)).toMatchObject({
      bookable: true,
      phoneVerified: true,
    });
  });
});

describe('caseMissedCallsRepository.hasMessageFromSenderSince (BAL-707)', () => {
  it('is true only for a live message from that sender strictly after the instant', async () => {
    const sc = await seedScenario();
    await conversationMessageFactory({
      conversationId: sc.conversationId,
      senderUserId: sc.clientUserId,
      createdAt: at(1),
    });
    await conversationMessageFactory({
      conversationId: sc.conversationId,
      senderUserId: sc.clientUserId,
      createdAt: at(5),
      deletedAt: at(6),
    });
    const ask = (since: Date, senderUserId = sc.clientUserId): Promise<boolean> =>
      caseMissedCallsRepository.hasMessageFromSenderSince({
        conversationId: sc.conversationId,
        senderUserId,
        since,
      });

    expect(await ask(at(0))).toBe(true);
    expect(await ask(at(1))).toBe(false);
    expect(await ask(at(2))).toBe(false);
    expect(await ask(at(0), sc.expertUserId)).toBe(false);
  });
});
