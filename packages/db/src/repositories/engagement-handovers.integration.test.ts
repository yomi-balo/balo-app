import { describe, expect, it } from 'vitest';
import { and, eq } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import { db } from '../client';
import {
  agencyMembers,
  auditEvents,
  consultations,
  creditSessions,
  engagements,
  expertProfiles,
  meetingContexts,
  projectRequests,
  reviews,
  users,
} from '../schema';
import {
  agencyFactory,
  agencyMemberFactory,
  caseEngagementFactory,
  creditWalletFactory,
  engagementFactory,
  expertDraftFactory,
  expertFactory,
  meetingFactory,
  projectRequestFactory,
  requestExpertRelationshipFactory,
  reviewFactory,
  userFactory,
} from '../test/factories';
import {
  engagementHandoversRepository,
  type HandoverRefusal,
  type ReassignDeliveringExpertResult,
} from './engagement-handovers';
import { findProjectionDrift } from './_shared/consultation-projection';
import { expertsRepository } from './experts';
import { meetingContextsRepository } from './meeting-contexts';

/**
 * `engagementHandoversRepository.reassignDeliveringExpert` against real Postgres: the move and
 * its consultation re-projection, the one-audit-row guarantee, every refusal (each leaving the
 * engagement and the audit trail untouched) and the records that keep the former expert.
 */

const HOUR_MS = 3_600_000;
const HANDOVER_ACTION = 'engagement.expert_reassigned';
const NEW_EXPERT_RATE_CENTS = 20_000;

interface Seeded {
  agencyId: string;
  adminUserId: string;
  companyId: string;
  engagementId: string;
  fromProfileId: string;
  fromUserId: string;
  toProfileId: string;
  toUserId: string;
  departedAt: Date;
  /** The won relationship of a project seeded with `wonThread`. */
  wonRelationshipId?: string;
}

/**
 * A user with a live membership of the agency and an approved profile linked to it, priced at
 * `rateCents` (null for a profile that never set a rate).
 */
async function seedTeammate(
  agencyId: string,
  role: 'owner' | 'admin' | 'expert' = 'expert',
  rateCents: number | null = NEW_EXPERT_RATE_CENTS
): Promise<{ userId: string; profileId: string }> {
  const user = await userFactory();
  await agencyMemberFactory({ agencyId, userId: user.id, role });
  const profile = await expertFactory({ userId: user.id });
  await expertsRepository.linkAgency(profile.id, agencyId);
  await db.update(expertProfiles).set({ rateCents }).where(eq(expertProfiles.id, profile.id));
  return { userId: user.id, profileId: profile.id };
}

/**
 * An agency whose delivering expert has left: an admin (the actor), a departed expert who still
 * delivers one engagement pinned to the agency, and a live teammate who can take it over.
 */
async function seedHandover(
  kind: 'case' | 'project' = 'case',
  options: { toRateCents?: number | null; projectRequestId?: string; wonThread?: boolean } = {}
): Promise<Seeded> {
  const agency = await agencyFactory();
  const admin = await userFactory();
  await agencyMemberFactory({ agencyId: agency.id, userId: admin.id, role: 'admin' });
  const from = await seedTeammate(agency.id);
  const to = await seedTeammate(agency.id, 'expert', options.toRateCents);

  let wonThread: { projectRequestId: string; relationshipId: string } | undefined;
  if (options.wonThread === true) {
    const request = await projectRequestFactory({ expertProfileId: from.profileId });
    const { relationship } = await requestExpertRelationshipFactory({
      projectRequestId: request.id,
      expertProfileId: from.profileId,
      values: { status: 'accepted' },
    });
    wonThread = { projectRequestId: request.id, relationshipId: relationship.id };
  }

  const seeded =
    kind === 'case'
      ? await caseEngagementFactory({ expertProfileId: from.profileId })
      : await engagementFactory({
          expertProfileId: from.profileId,
          projectValues: {
            projectRequestId: wonThread?.projectRequestId ?? options.projectRequestId,
            relationshipId: wonThread?.relationshipId,
          },
        });
  const engagementId = seeded.engagement.id;

  const departedAt = new Date(Date.now() - 3 * HOUR_MS);
  await db
    .update(agencyMembers)
    .set({ deletedAt: departedAt, deletedByUserId: admin.id })
    .where(and(eq(agencyMembers.agencyId, agency.id), eq(agencyMembers.userId, from.userId)));

  return {
    agencyId: agency.id,
    adminUserId: admin.id,
    companyId: seeded.companyId,
    engagementId,
    fromProfileId: from.profileId,
    fromUserId: from.userId,
    toProfileId: to.profileId,
    toUserId: to.userId,
    departedAt,
    wonRelationshipId: wonThread?.relationshipId,
  };
}

function reassign(
  seed: Seeded,
  overrides: Partial<{
    expectedFromExpertProfileId: string;
    toUserId: string;
    actorUserId: string;
    engagementId: string;
  }> = {}
): Promise<ReassignDeliveringExpertResult> {
  return engagementHandoversRepository.reassignDeliveringExpert({
    engagementId: seed.engagementId,
    expectedFromExpertProfileId: seed.fromProfileId,
    toUserId: seed.toUserId,
    actorUserId: seed.adminUserId,
    ...overrides,
  });
}

async function readEngagement(
  engagementId: string
): Promise<{ expertProfileId: string; deliveringAgencyId: string | null }> {
  const [row] = await db
    .select({
      expertProfileId: engagements.expertProfileId,
      deliveringAgencyId: engagements.deliveringAgencyId,
    })
    .from(engagements)
    .where(eq(engagements.id, engagementId));
  if (row === undefined) throw new Error('engagement vanished');
  return row;
}

async function handoverAuditRows(
  engagementId: string
): Promise<(typeof auditEvents.$inferSelect)[]> {
  return db
    .select()
    .from(auditEvents)
    .where(and(eq(auditEvents.entityId, engagementId), eq(auditEvents.action, HANDOVER_ACTION)));
}

/** The refusal is typed, and nothing was written: same expert, no audit row. */
async function expectRefused(
  seed: Seeded,
  result: ReassignDeliveringExpertResult,
  outcome: HandoverRefusal
): Promise<void> {
  expect(result).toEqual({ outcome });
  expect((await readEngagement(seed.engagementId)).expertProfileId).toBe(seed.fromProfileId);
  expect(await handoverAuditRows(seed.engagementId)).toHaveLength(0);
}

async function seedConsultation(
  meetingId: string,
  expertProfileId: string,
  startAt: Date,
  status: 'confirmed' | 'cancelled' = 'confirmed'
): Promise<void> {
  await db.insert(consultations).values({
    meetingId,
    expertProfileId,
    startAt,
    endAt: new Date(startAt.getTime() + HOUR_MS),
    status,
  });
}

async function consultationExpertOf(meetingId: string): Promise<string | undefined> {
  const [row] = await db
    .select({ expertProfileId: consultations.expertProfileId })
    .from(consultations)
    .where(eq(consultations.meetingId, meetingId));
  return row?.expertProfileId;
}

async function seedCreditSession(seed: Seeded, status: 'active' | 'ended'): Promise<string> {
  const { wallet } = await creditWalletFactory({ companyId: seed.companyId });
  const [session] = await db
    .insert(creditSessions)
    .values({
      walletId: wallet.id,
      companyId: seed.companyId,
      expertProfileId: seed.fromProfileId,
      engagementId: seed.engagementId,
      initiatingMemberId: seed.adminUserId,
      status,
      estimatedMinutes: 10,
      expertRateMinorPerHour: 12_000,
      clientRateMinorPerMinute: 250,
      expertRateMinorPerMinute: 200,
      effectiveCeilingMinor: 15_000,
    })
    .returning({ id: creditSessions.id });
  if (session === undefined) throw new Error('credit session seed failed');
  return session.id;
}

describe('engagementHandoversRepository.reassignDeliveringExpert', () => {
  describe('the handover', () => {
    it('moves a case to the new expert, keeps the pin and writes one audit row', async () => {
      const seed = await seedHandover();

      const result = await reassign(seed);

      expect(result).toMatchObject({
        outcome: 'reassigned',
        engagementType: 'case',
        companyId: seed.companyId,
        deliveringAgencyId: seed.agencyId,
        title: 'Salesforce flow debugging',
        fromExpertProfileId: seed.fromProfileId,
        toExpertProfileId: seed.toProfileId,
        toExpertRateCents: NEW_EXPERT_RATE_CENTS,
        requesterUserId: null,
        latestMeetingId: null,
        upcomingMeetings: [],
      });
      if (result.outcome !== 'reassigned') throw new Error('expected reassigned');
      expect(result.departedAt?.getTime()).toBe(seed.departedAt.getTime());

      expect(await readEngagement(seed.engagementId)).toEqual({
        expertProfileId: seed.toProfileId,
        deliveringAgencyId: seed.agencyId,
      });
      const audit = await handoverAuditRows(seed.engagementId);
      expect(audit).toHaveLength(1);
      expect(audit[0]).toMatchObject({
        id: result.auditEventId,
        actorUserId: seed.adminUserId,
        entityType: 'engagement',
        metadata: {
          fromExpertProfileId: seed.fromProfileId,
          toExpertProfileId: seed.toProfileId,
          deliveringAgencyId: seed.agencyId,
          reprojectedMeetingCount: 0,
        },
      });
    });

    it('moves a project, which has no request title yet', async () => {
      const seed = await seedHandover('project');

      const result = await reassign(seed);

      expect(result).toMatchObject({
        outcome: 'reassigned',
        engagementType: 'project',
        title: null,
      });
      expect((await readEngagement(seed.engagementId)).expertProfileId).toBe(seed.toProfileId);
    });

    it('hands a project to a teammate with no rate, and reports no rate', async () => {
      const seed = await seedHandover('project', { toRateCents: null });

      const result = await reassign(seed);

      expect(result).toMatchObject({
        outcome: 'reassigned',
        engagementType: 'project',
        toExpertProfileId: seed.toProfileId,
        toExpertRateCents: null,
      });
      expect((await readEngagement(seed.engagementId)).expertProfileId).toBe(seed.toProfileId);
    });

    it('lets the actor hand the work to themselves', async () => {
      const seed = await seedHandover();
      const self = await seedTeammate(seed.agencyId, 'admin');

      const result = await reassign(seed, { toUserId: self.userId, actorUserId: self.userId });

      expect(result).toMatchObject({ outcome: 'reassigned', toExpertProfileId: self.profileId });
    });

    it('re-projects upcoming consultations and leaves ended ones with the former expert', async () => {
      const seed = await seedHandover();
      const context = [{ contextType: 'case' as const, contextId: seed.engagementId }];
      const later = new Date(Date.now() + 5 * HOUR_MS);
      const sooner = new Date(Date.now() + 2 * HOUR_MS);
      const laterMeeting = await meetingFactory({
        contexts: context,
        values: { scheduledStart: later, scheduledEnd: new Date(later.getTime() + HOUR_MS) },
      });
      const soonerMeeting = await meetingFactory({
        contexts: context,
        values: { scheduledStart: sooner, scheduledEnd: new Date(sooner.getTime() + HOUR_MS) },
      });
      const pastStart = new Date(Date.now() - 24 * HOUR_MS);
      const pastMeeting = await meetingFactory({
        contexts: context,
        values: {
          status: 'ended',
          outcome: 'completed',
          scheduledStart: pastStart,
          scheduledEnd: new Date(pastStart.getTime() + HOUR_MS),
        },
      });
      await seedConsultation(laterMeeting.meeting.id, seed.fromProfileId, later);
      await seedConsultation(soonerMeeting.meeting.id, seed.fromProfileId, sooner);
      await seedConsultation(pastMeeting.meeting.id, seed.fromProfileId, pastStart);

      const result = await reassign(seed);

      if (result.outcome !== 'reassigned') throw new Error('expected reassigned');
      expect(result.upcomingMeetings.map((m) => m.meetingId)).toEqual([
        soonerMeeting.meeting.id,
        laterMeeting.meeting.id,
      ]);
      expect(result.upcomingMeetings[0]?.scheduledStart.getTime()).toBe(sooner.getTime());
      expect(result.upcomingMeetings[0]?.scheduledEnd.getTime()).toBe(sooner.getTime() + HOUR_MS);
      expect(result.upcomingMeetings[1]?.scheduledEnd.getTime()).toBe(later.getTime() + HOUR_MS);
      expect(await consultationExpertOf(laterMeeting.meeting.id)).toBe(seed.toProfileId);
      expect(await consultationExpertOf(soonerMeeting.meeting.id)).toBe(seed.toProfileId);
      expect(await consultationExpertOf(pastMeeting.meeting.id)).toBe(seed.fromProfileId);
      const [audit] = await handoverAuditRows(seed.engagementId);
      expect(audit?.metadata).toMatchObject({ reprojectedMeetingCount: 2 });
    });

    it('leaves a cancelled consultation on the former expert and out of the upcoming list', async () => {
      const seed = await seedHandover();
      const start = new Date(Date.now() + 3 * HOUR_MS);
      const { meeting } = await meetingFactory({
        contexts: [{ contextType: 'case', contextId: seed.engagementId }],
        values: { scheduledStart: start, scheduledEnd: new Date(start.getTime() + HOUR_MS) },
      });
      await seedConsultation(meeting.id, seed.fromProfileId, start, 'cancelled');

      const result = await reassign(seed);

      expect(result).toMatchObject({ outcome: 'reassigned', upcomingMeetings: [] });
      expect(await consultationExpertOf(meeting.id)).toBe(seed.fromProfileId);
    });

    it('leaves earlier records on the former expert', async () => {
      const seed = await seedHandover();
      const sessionId = await seedCreditSession(seed, 'ended');

      await reassign(seed);

      const [session] = await db
        .select({ expertProfileId: creditSessions.expertProfileId })
        .from(creditSessions)
        .where(eq(creditSessions.id, sessionId));
      expect(session?.expertProfileId).toBe(seed.fromProfileId);
    });
  });

  describe('the requester', () => {
    it("is a project's request creator", async () => {
      const request = await projectRequestFactory();
      const seed = await seedHandover('project', { projectRequestId: request.id });

      const result = await reassign(seed);

      expect(result).toMatchObject({
        outcome: 'reassigned',
        requesterUserId: request.createdByUserId,
      });
    });

    it('is null when the project request was soft-deleted', async () => {
      const request = await projectRequestFactory();
      await db
        .update(projectRequests)
        .set({ deletedAt: new Date() })
        .where(eq(projectRequests.id, request.id));
      const seed = await seedHandover('project', { projectRequestId: request.id });

      const result = await reassign(seed);

      expect(result).toMatchObject({ outcome: 'reassigned', requesterUserId: null });
    });

    it('is null for a project that came from no request', async () => {
      const seed = await seedHandover('project');

      const result = await reassign(seed);

      expect(result).toMatchObject({ outcome: 'reassigned', requesterUserId: null });
    });

    it("is a case's most recent meeting, left for the caller to resolve the booker", async () => {
      const seed = await seedHandover();
      const context = [{ contextType: 'case' as const, contextId: seed.engagementId }];
      const earlierStart = new Date(Date.now() - 48 * HOUR_MS);
      const laterStart = new Date(Date.now() + 5 * HOUR_MS);
      await meetingFactory({
        contexts: context,
        values: {
          status: 'ended',
          outcome: 'completed',
          scheduledStart: earlierStart,
          scheduledEnd: new Date(earlierStart.getTime() + HOUR_MS),
        },
      });
      const later = await meetingFactory({
        contexts: context,
        values: {
          scheduledStart: laterStart,
          scheduledEnd: new Date(laterStart.getTime() + HOUR_MS),
        },
      });

      const result = await reassign(seed);

      expect(result).toMatchObject({
        outcome: 'reassigned',
        requesterUserId: null,
        latestMeetingId: later.meeting.id,
      });
    });

    it('names no meeting for a project', async () => {
      const seed = await seedHandover('project');
      await meetingFactory({
        contexts: [{ contextType: 'project_call', contextId: seed.engagementId }],
      });

      const result = await reassign(seed);

      expect(result).toMatchObject({ outcome: 'reassigned', latestMeetingId: null });
    });
  });

  describe('a repeat', () => {
    it('returns already_assigned and writes no second audit row', async () => {
      const seed = await seedHandover();
      await reassign(seed);

      const repeat = await reassign(seed);

      expect(repeat).toEqual({ outcome: 'already_assigned' });
      expect(await handoverAuditRows(seed.engagementId)).toHaveLength(1);
    });

    it('returns stale when someone else holds the work, and writes nothing', async () => {
      const seed = await seedHandover();
      const other = await seedTeammate(seed.agencyId);
      await reassign(seed, { toUserId: other.userId });

      const result = await reassign(seed);

      expect(result).toEqual({ outcome: 'stale' });
      expect((await readEngagement(seed.engagementId)).expertProfileId).toBe(other.profileId);
      expect(await handoverAuditRows(seed.engagementId)).toHaveLength(1);
    });

    it('returns stale when the caller expected an expert the engagement never had', async () => {
      const seed = await seedHandover();

      const result = await reassign(seed, {
        expectedFromExpertProfileId: (await expertDraftFactory()).id,
      });

      await expectRefused(seed, result, 'stale');
    });
  });

  describe('refusals', () => {
    it('not_found for an unknown engagement', async () => {
      const seed = await seedHandover();

      const result = await reassign(seed, { engagementId: randomUUID() });

      expect(result).toEqual({ outcome: 'not_found' });
    });

    it('not_found for work that is not pinned to an agency', async () => {
      const seed = await seedHandover();
      await db
        .update(engagements)
        .set({ deliveringAgencyId: null })
        .where(eq(engagements.id, seed.engagementId));

      await expectRefused(seed, await reassign(seed), 'not_found');
    });

    it('not_found for a soft-deleted engagement', async () => {
      const seed = await seedHandover();
      await db
        .update(engagements)
        .set({ deletedAt: new Date() })
        .where(eq(engagements.id, seed.engagementId));

      await expectRefused(seed, await reassign(seed), 'not_found');
    });

    it('not_live once the engagement is no longer active', async () => {
      const seed = await seedHandover();
      await db
        .update(engagements)
        .set({ status: 'cancelled' })
        .where(eq(engagements.id, seed.engagementId));

      await expectRefused(seed, await reassign(seed), 'not_live');
    });

    it('no_permission, not not_live, for a non-admin on a completed engagement', async () => {
      const seed = await seedHandover();
      const peer = await seedTeammate(seed.agencyId, 'expert');
      await db
        .update(engagements)
        .set({ status: 'completed' })
        .where(eq(engagements.id, seed.engagementId));

      await expectRefused(
        seed,
        await reassign(seed, { actorUserId: peer.userId }),
        'no_permission'
      );
    });

    it('no_permission for an agency member without MANAGE_MEMBERS', async () => {
      const seed = await seedHandover();
      const peer = await seedTeammate(seed.agencyId, 'expert');

      await expectRefused(
        seed,
        await reassign(seed, { actorUserId: peer.userId }),
        'no_permission'
      );
    });

    it('no_permission for an actor who is not a member of the agency', async () => {
      const seed = await seedHandover();
      const stranger = await userFactory();

      await expectRefused(
        seed,
        await reassign(seed, { actorUserId: stranger.id }),
        'no_permission'
      );
    });

    it('no_permission once the actor’s own membership has ended', async () => {
      const seed = await seedHandover();
      await db
        .update(agencyMembers)
        .set({ deletedAt: new Date() })
        .where(
          and(eq(agencyMembers.agencyId, seed.agencyId), eq(agencyMembers.userId, seed.adminUserId))
        );

      await expectRefused(seed, await reassign(seed), 'no_permission');
    });

    it('expert_still_on_team while the current expert holds a live membership', async () => {
      const seed = await seedHandover();
      await agencyMemberFactory({ agencyId: seed.agencyId, userId: seed.fromUserId });

      await expectRefused(seed, await reassign(seed), 'expert_still_on_team');
    });

    it('ineligible_expert for someone who is not a member of the agency', async () => {
      const seed = await seedHandover();
      const outsider = await userFactory();
      const profile = await expertFactory({ userId: outsider.id });
      await expertsRepository.linkAgency(profile.id, seed.agencyId);

      await expectRefused(
        seed,
        await reassign(seed, { toUserId: outsider.id }),
        'ineligible_expert'
      );
    });

    it('ineligible_expert for a member whose profile is linked to another agency', async () => {
      const seed = await seedHandover();
      const member = await userFactory();
      await agencyMemberFactory({ agencyId: seed.agencyId, userId: member.id });
      const profile = await expertFactory({ userId: member.id });
      await expertsRepository.linkAgency(profile.id, (await agencyFactory()).id);

      await expectRefused(seed, await reassign(seed, { toUserId: member.id }), 'ineligible_expert');
    });

    it('ineligible_expert for a member with no expert profile', async () => {
      const seed = await seedHandover();
      const member = await userFactory();
      await agencyMemberFactory({ agencyId: seed.agencyId, userId: member.id });

      await expectRefused(seed, await reassign(seed, { toUserId: member.id }), 'ineligible_expert');
    });

    it('ineligible_expert for a profile that is not approved', async () => {
      const seed = await seedHandover();
      const member = await userFactory();
      await agencyMemberFactory({ agencyId: seed.agencyId, userId: member.id });
      const draft = await expertDraftFactory({ userId: member.id });
      await expertsRepository.linkAgency(draft.id, seed.agencyId);

      await expectRefused(seed, await reassign(seed, { toUserId: member.id }), 'ineligible_expert');
    });

    it('ineligible_expert for a retired login', async () => {
      const seed = await seedHandover();
      await db.update(users).set({ status: 'inactive' }).where(eq(users.id, seed.toUserId));

      await expectRefused(seed, await reassign(seed), 'ineligible_expert');
    });

    it('ineligible_expert when the new expert is the departed expert', async () => {
      const seed = await seedHandover();

      await expectRefused(
        seed,
        await reassign(seed, { toUserId: seed.fromUserId }),
        'ineligible_expert'
      );
    });

    it('ineligible_expert on a case for a teammate with no rate, and writes nothing', async () => {
      const seed = await seedHandover('case', { toRateCents: null });

      await expectRefused(seed, await reassign(seed), 'ineligible_expert');
    });

    it('ineligible_expert on a case for a teammate with a zero rate, and writes nothing', async () => {
      const seed = await seedHandover('case', { toRateCents: 0 });

      await expectRefused(seed, await reassign(seed), 'ineligible_expert');
    });

    it('has_reviews for a reviewed engagement, and writes nothing', async () => {
      const seed = await seedHandover('project');
      const engagement = await engagementFactory({
        expertProfileId: seed.fromProfileId,
        companyId: seed.companyId,
      });
      await reviewFactory({ engagement });
      const reviewed: Seeded = { ...seed, engagementId: engagement.engagement.id };

      await expectRefused(reviewed, await reassign(reviewed), 'has_reviews');
    });

    it('has_reviews for a soft-deleted review too', async () => {
      const seed = await seedHandover('project');
      const engagement = await engagementFactory({
        expertProfileId: seed.fromProfileId,
        companyId: seed.companyId,
      });
      const { review } = await reviewFactory({
        engagement,
        values: { deletedAt: new Date() },
      });
      const reviewed: Seeded = { ...seed, engagementId: engagement.engagement.id };

      await expectRefused(reviewed, await reassign(reviewed), 'has_reviews');
      const [row] = await db
        .select({ id: reviews.id })
        .from(reviews)
        .where(eq(reviews.id, review.id));
      expect(row?.id).toBe(review.id);
    });

    it('call_in_progress while a credit session is open on the engagement', async () => {
      const seed = await seedHandover();
      await seedCreditSession(seed, 'active');

      await expectRefused(seed, await reassign(seed), 'call_in_progress');
    });

    it.each(['waiting_for_participants', 'in_progress'] as const)(
      'call_in_progress while a meeting is %s',
      async (status) => {
        const seed = await seedHandover();
        await meetingFactory({
          contexts: [{ contextType: 'case', contextId: seed.engagementId }],
          values: { status },
        });

        await expectRefused(seed, await reassign(seed), 'call_in_progress');
      }
    );

    it('call_in_progress for a project with a meeting in progress and no credit session', async () => {
      const seed = await seedHandover('project');
      await meetingFactory({
        contexts: [{ contextType: 'project_call', contextId: seed.engagementId }],
        values: { status: 'in_progress' },
      });

      await expectRefused(seed, await reassign(seed), 'call_in_progress');
    });

    it('is not blocked by an ended credit session or a call on another engagement', async () => {
      const seed = await seedHandover();
      await seedCreditSession(seed, 'ended');
      await meetingFactory({ values: { status: 'in_progress' } });

      const result = await reassign(seed);

      expect(result.outcome).toBe('reassigned');
    });
  });
});

describe('engagementHandoversRepository.reassignDeliveringExpert — the won thread (BAL-702)', () => {
  /**
   * A kicked-off project whose won relationship W names the departed expert. Each call carries
   * `project_call(E)` beside `request_interaction(W)`, and a confirmed consultation.
   */
  async function seedWonThread(
    callCount = 1
  ): Promise<{ seed: Seeded; relationshipId: string; meetingIds: string[] }> {
    const seed = await seedHandover('project', { wonThread: true });
    const relationshipId = seed.wonRelationshipId;
    if (relationshipId === undefined) throw new Error('fixture: a won relationship');
    const meetingIds: string[] = [];
    for (let index = 0; index < callCount; index += 1) {
      const start = new Date(Date.now() + (index + 2) * HOUR_MS);
      const { meeting } = await meetingFactory({
        contexts: [
          { contextType: 'request_interaction', contextId: relationshipId },
          { contextType: 'project_call', contextId: seed.engagementId },
        ],
        values: { scheduledStart: start, scheduledEnd: new Date(start.getTime() + HOUR_MS) },
      });
      await seedConsultation(meeting.id, seed.fromProfileId, start);
      meetingIds.push(meeting.id);
    }
    return { seed, relationshipId, meetingIds };
  }

  it('detaches the won relationship from each upcoming call and reports the count', async () => {
    const { seed, relationshipId, meetingIds } = await seedWonThread(2);

    const result = await reassign(seed);

    expect(result.outcome).toBe('reassigned');
    for (const meetingId of meetingIds) {
      const rows = await meetingContextsRepository.listByMeeting(meetingId);
      expect(rows.map((row) => [row.contextType, row.contextId])).toEqual([
        ['project_call', seed.engagementId],
      ]);
      expect(await consultationExpertOf(meetingId)).toBe(seed.toProfileId);
    }
    expect(await findProjectionDrift({ meetingIds })).toEqual([]);
    const [audit] = await handoverAuditRows(seed.engagementId);
    expect(audit?.metadata).toMatchObject({ detachedRequestInteractionCount: 2 });
    const [rel] = await db
      .select({ deletedAt: meetingContexts.deletedAt })
      .from(meetingContexts)
      .where(
        and(
          eq(meetingContexts.contextId, relationshipId),
          eq(meetingContexts.contextType, 'request_interaction')
        )
      );
    expect(rel?.deletedAt).not.toBeNull();
  });

  it('lets a later attach of the engagement context through', async () => {
    const { seed, meetingIds } = await seedWonThread();
    await reassign(seed);
    const [meetingId] = meetingIds;
    if (meetingId === undefined) throw new Error('fixture: one call');

    await expect(
      meetingContextsRepository.attach({
        meetingId,
        contextType: 'project_call',
        contextId: seed.engagementId,
      })
    ).resolves.not.toThrow();
  });

  it('keeps both contexts on an ended call', async () => {
    const { seed, relationshipId } = await seedWonThread(0);
    const past = new Date(Date.now() - 24 * HOUR_MS);
    const { meeting } = await meetingFactory({
      contexts: [
        { contextType: 'request_interaction', contextId: relationshipId },
        { contextType: 'project_call', contextId: seed.engagementId },
      ],
      values: {
        status: 'ended',
        outcome: 'completed',
        scheduledStart: past,
        scheduledEnd: new Date(past.getTime() + HOUR_MS),
      },
    });

    await reassign(seed);

    const rows = await meetingContextsRepository.listByMeeting(meeting.id);
    expect(rows).toHaveLength(2);
    const [audit] = await handoverAuditRows(seed.engagementId);
    expect(audit?.metadata).toMatchObject({ detachedRequestInteractionCount: 0 });
  });

  it('passes over an upcoming kickoff call that carries no won-thread context', async () => {
    const { seed, meetingIds } = await seedWonThread();
    const start = new Date(Date.now() + 5 * HOUR_MS);
    const { meeting: kickoff } = await meetingFactory({
      contexts: [{ contextType: 'project_kickoff', contextId: seed.engagementId }],
      values: { scheduledStart: start, scheduledEnd: new Date(start.getTime() + HOUR_MS) },
    });
    await seedConsultation(kickoff.id, seed.fromProfileId, start);

    const result = await reassign(seed);

    expect(result.outcome).toBe('reassigned');
    const kickoffRows = await meetingContextsRepository.listByMeeting(kickoff.id);
    expect(kickoffRows.map((row) => [row.contextType, row.contextId])).toEqual([
      ['project_kickoff', seed.engagementId],
    ]);
    expect(await consultationExpertOf(kickoff.id)).toBe(seed.toProfileId);
    const [audit] = await handoverAuditRows(seed.engagementId);
    expect(audit?.metadata).toMatchObject({ detachedRequestInteractionCount: meetingIds.length });
  });

  it('detaches nothing for a case', async () => {
    const seed = await seedHandover();
    const start = new Date(Date.now() + 2 * HOUR_MS);
    const { meeting } = await meetingFactory({
      contexts: [{ contextType: 'case', contextId: seed.engagementId }],
      values: { scheduledStart: start, scheduledEnd: new Date(start.getTime() + HOUR_MS) },
    });
    await seedConsultation(meeting.id, seed.fromProfileId, start);

    await reassign(seed);

    expect(await meetingContextsRepository.listByMeeting(meeting.id)).toHaveLength(1);
    const [audit] = await handoverAuditRows(seed.engagementId);
    expect(audit?.metadata).toMatchObject({ detachedRequestInteractionCount: 0 });
  });
});
