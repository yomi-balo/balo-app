import { describe, it, expect } from 'vitest';
import { and, eq } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import { db } from '../client';
import { agencyMembers, expertProfiles } from '../schema';
import {
  agencyFactory,
  agencyMemberFactory,
  caseEngagementFactory,
  companyFactory,
  engagementFactory,
  expertDraftFactory,
  projectRequestFactory,
  proposalFactory,
  requestExpertRelationshipFactory,
  userFactory,
} from '../test/factories';
import { agencyDeparturesRepository } from './agency-departures';
import { agencyWorkRepository, type AgencyWorkRow } from './agency-work';
import { expertsRepository } from './experts';

/**
 * `agencyWorkRepository` against real Postgres: live work splits by whether its expert is still
 * a live member, only active cases and projects count (never proposals), and another agency's
 * work never leaks in.
 *
 * Timestamps are offsets from the host clock (never fixed dates), and `createdAt` is set
 * explicitly wherever ordering against the departure matters, so the container's clock cannot
 * skew the before/after split.
 */

const MINUTE = 60_000;

function minutesFromNow(minutes: number): Date {
  return new Date(Date.now() + minutes * MINUTE);
}

/**
 * A user with a live `expert` membership of `agencyId`, joined two hours ago, and a profile
 * linked to it.
 */
async function seedConsultant(
  agencyId: string,
  name: { firstName: string; lastName: string },
  rateCents: number | null = null
): Promise<{ userId: string; profileId: string }> {
  const user = await userFactory({ ...name, email: `${randomUUID()}@own.dev` });
  await agencyMemberFactory({
    agencyId,
    userId: user.id,
    joinMethod: 'invite',
    joinedAt: minutesFromNow(-120),
  });
  const profile = await expertDraftFactory({ userId: user.id });
  await expertsRepository.linkAgency(profile.id, agencyId);
  await db.update(expertProfiles).set({ rateCents }).where(eq(expertProfiles.id, profile.id));
  return { userId: user.id, profileId: profile.id };
}

/** A current, submitted proposal by `expertProfileId` on a fresh request titled `title`. */
async function seedProposal(expertProfileId: string, title: string): Promise<string> {
  const request = await projectRequestFactory({ title });
  const relationship = await requestExpertRelationshipFactory({
    projectRequestId: request.id,
    expertProfileId,
    values: { status: 'proposal_submitted' },
  });
  const { proposal } = await proposalFactory({ relationship });
  return proposal.id;
}

/** The member leaves `agencyId`; returns the ended membership's id. */
async function leave(agencyId: string, userId: string): Promise<string> {
  const result = await agencyDeparturesRepository.endAgencyMembership({
    agencyId,
    userId,
    actorUserId: userId,
    reason: 'left',
    expectedRole: 'expert',
  });
  if (result.outcome !== 'ended') throw new Error(`expected ended, got ${result.outcome}`);
  return result.membershipId;
}

function ids(rows: readonly AgencyWorkRow[]): string[] {
  return rows.map((row) => row.id);
}

describe('agencyWorkRepository — live versus awaiting', () => {
  it("splits an agency's work by whether its expert is still a live member", async () => {
    const agency = await agencyFactory();
    const client = await companyFactory({ name: 'Northwind' });
    const stays = await seedConsultant(agency.id, { firstName: 'Sam', lastName: 'Lee' }, 18_000);
    const leaves = await seedConsultant(
      agency.id,
      { firstName: 'Dana', lastName: 'Okoro' },
      22_000
    );

    const staysCase = await caseEngagementFactory({
      companyId: client.id,
      expertProfileId: stays.profileId,
      values: { createdAt: minutesFromNow(-50) },
      caseValues: { title: 'Flow debugging' },
    });
    const leavesProject = await engagementFactory({
      companyId: client.id,
      expertProfileId: leaves.profileId,
      values: { createdAt: minutesFromNow(-40) },
    });
    await leave(agency.id, leaves.userId);

    const live = await agencyWorkRepository.listLiveWorkByMember(agency.id);
    const awaiting = await agencyWorkRepository.listAwaitingExpert(agency.id);

    expect(live).toEqual([
      {
        kind: 'case',
        id: staysCase.engagement.id,
        targetId: staysCase.engagement.id,
        title: 'Flow debugging',
        clientName: 'Northwind',
        expertUserId: stays.userId,
        expertFirstName: 'Sam',
        expertLastName: 'Lee',
        expertRateCents: 18_000,
        createdAt: expect.any(Date),
      },
    ]);
    expect(awaiting).toEqual([
      expect.objectContaining({
        kind: 'project',
        id: leavesProject.engagement.id,
        targetId: leavesProject.engagement.id,
        clientName: 'Northwind',
        expertUserId: leaves.userId,
        expertFirstName: 'Dana',
        expertRateCents: 22_000,
      }),
    ]);
  });

  it('reports no rate for an expert who never set one', async () => {
    const agency = await agencyFactory();
    const leaves = await seedConsultant(agency.id, { firstName: 'Dana', lastName: 'Okoro' });
    await caseEngagementFactory({ expertProfileId: leaves.profileId });
    await leave(agency.id, leaves.userId);

    const awaiting = await agencyWorkRepository.listAwaitingExpert(agency.id);

    expect(awaiting).toEqual([expect.objectContaining({ expertRateCents: null })]);
  });

  it('counts only active cases and projects', async () => {
    const agency = await agencyFactory();
    const expert = await seedConsultant(agency.id, { firstName: 'Sam', lastName: 'Lee' });

    const active = await caseEngagementFactory({ expertProfileId: expert.profileId });
    await caseEngagementFactory({
      expertProfileId: expert.profileId,
      values: { status: 'completed' },
    });
    await caseEngagementFactory({
      expertProfileId: expert.profileId,
      values: { status: 'cancelled' },
    });
    await engagementFactory({
      expertProfileId: expert.profileId,
      projectValues: { deliveryStatus: 'completed' },
    });
    await caseEngagementFactory({
      expertProfileId: expert.profileId,
      values: { deletedAt: new Date() },
    });

    const live = await agencyWorkRepository.listLiveWorkByMember(agency.id);

    expect(ids(live)).toEqual([active.engagement.id]);
    await expect(agencyWorkRepository.listAwaitingExpert(agency.id)).resolves.toEqual([]);
  });

  it("never leaks another agency's work, live or awaiting", async () => {
    const mine = await agencyFactory();
    const theirs = await agencyFactory();
    const theirExpert = await seedConsultant(theirs.id, { firstName: 'Ari', lastName: 'Ng' });
    const theirLeaver = await seedConsultant(theirs.id, { firstName: 'Jo', lastName: 'Ray' });
    await caseEngagementFactory({ expertProfileId: theirExpert.profileId });
    await caseEngagementFactory({ expertProfileId: theirLeaver.profileId });
    await leave(theirs.id, theirLeaver.userId);

    await expect(agencyWorkRepository.listLiveWorkByMember(mine.id)).resolves.toEqual([]);
    await expect(agencyWorkRepository.listAwaitingExpert(mine.id)).resolves.toEqual([]);
    expect(await agencyWorkRepository.listLiveWorkByMember(theirs.id)).toHaveLength(1);
    expect(await agencyWorkRepository.listAwaitingExpert(theirs.id)).toHaveLength(1);
  });

  it('never lists open proposals, live or awaiting', async () => {
    const agency = await agencyFactory();
    const stays = await seedConsultant(agency.id, { firstName: 'Sam', lastName: 'Lee' });
    const leaves = await seedConsultant(agency.id, { firstName: 'Dana', lastName: 'Okoro' });
    await seedProposal(stays.profileId, 'CPQ rollout');
    await seedProposal(leaves.profileId, 'Service Cloud audit');
    const leavesCase = await caseEngagementFactory({ expertProfileId: leaves.profileId });

    const membershipId = await leave(agency.id, leaves.userId);

    await expect(agencyWorkRepository.listLiveWorkByMember(agency.id)).resolves.toEqual([]);
    expect(ids(await agencyWorkRepository.listAwaitingExpert(agency.id))).toEqual([
      leavesCase.engagement.id,
    ]);
    await expect(agencyWorkRepository.countAwaitingForMembership(membershipId)).resolves.toBe(1);
  });
});

describe('agencyWorkRepository.countAwaitingForMembership', () => {
  it("counts only the departed person's work, not another departure's", async () => {
    const agency = await agencyFactory();
    const expert = await seedConsultant(agency.id, { firstName: 'Dana', lastName: 'Okoro' });
    const project = await engagementFactory({ expertProfileId: expert.profileId });
    const other = await seedConsultant(agency.id, { firstName: 'Sam', lastName: 'Lee' });
    const othersCase = await caseEngagementFactory({ expertProfileId: other.profileId });
    await leave(agency.id, other.userId);

    const membershipId = await leave(agency.id, expert.userId);

    expect(ids(await agencyWorkRepository.listAwaitingExpert(agency.id)).sort()).toEqual(
      [project.engagement.id, othersCase.engagement.id].sort()
    );
    await expect(agencyWorkRepository.countAwaitingForMembership(membershipId)).resolves.toBe(1);
  });

  it('is 0 for a live membership or an unknown id', async () => {
    const agency = await agencyFactory();
    const expert = await seedConsultant(agency.id, { firstName: 'Sam', lastName: 'Lee' });
    await caseEngagementFactory({ expertProfileId: expert.profileId });
    const [live] = await db
      .select({ id: agencyMembers.id })
      .from(agencyMembers)
      .where(and(eq(agencyMembers.agencyId, agency.id), eq(agencyMembers.userId, expert.userId)));
    if (live === undefined) throw new Error('no live membership');

    await expect(agencyWorkRepository.countAwaitingForMembership(live.id)).resolves.toBe(0);
    await expect(agencyWorkRepository.countAwaitingForMembership(randomUUID())).resolves.toBe(0);
  });
});
