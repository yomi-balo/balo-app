import { describe, it, expect } from 'vitest';
import { and, eq } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import { db } from '../client';
import { agencyMembers, expertProfiles, type NewProposal } from '../schema';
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
 * a live member, only active cases and projects and open current proposals count, a proposal
 * made after the expert left stays theirs, and another agency's work never leaks in.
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
  name: { firstName: string; lastName: string }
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
  return { userId: user.id, profileId: profile.id };
}

/** A current proposal by `expertProfileId` on a fresh request titled `title`. */
async function seedProposal(
  expertProfileId: string,
  title: string,
  values: Partial<NewProposal> = {}
): Promise<{ proposalId: string; projectRequestId: string }> {
  const request = await projectRequestFactory({ title });
  const relationship = await requestExpertRelationshipFactory({
    projectRequestId: request.id,
    expertProfileId,
    values: { status: 'proposal_submitted' },
  });
  const { proposal } = await proposalFactory({ relationship, values });
  return { proposalId: proposal.id, projectRequestId: request.id };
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
    const stays = await seedConsultant(agency.id, { firstName: 'Sam', lastName: 'Lee' });
    const leaves = await seedConsultant(agency.id, { firstName: 'Dana', lastName: 'Okoro' });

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
    const staysProposal = await seedProposal(stays.profileId, 'CPQ rollout', {
      createdAt: minutesFromNow(-30),
    });
    const leavesProposal = await seedProposal(leaves.profileId, 'Service Cloud audit', {
      createdAt: minutesFromNow(-20),
    });

    await leave(agency.id, leaves.userId);
    // Made after Dana left (now on their own agency-of-one): never this agency's work.
    await seedProposal(leaves.profileId, 'Solo work', { createdAt: minutesFromNow(5) });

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
        createdAt: expect.any(Date),
      },
      {
        kind: 'proposal',
        id: staysProposal.proposalId,
        targetId: staysProposal.projectRequestId,
        title: 'CPQ rollout',
        clientName: 'Acme Co',
        expertUserId: stays.userId,
        expertFirstName: 'Sam',
        expertLastName: 'Lee',
        createdAt: expect.any(Date),
      },
    ]);
    expect(ids(awaiting)).toEqual([leavesProject.engagement.id, leavesProposal.proposalId]);
    const [project, proposal] = awaiting;
    expect(project).toMatchObject({
      kind: 'project',
      targetId: leavesProject.engagement.id,
      clientName: 'Northwind',
      expertUserId: leaves.userId,
      expertFirstName: 'Dana',
    });
    expect(proposal).toMatchObject({
      kind: 'proposal',
      targetId: leavesProposal.projectRequestId,
      title: 'Service Cloud audit',
    });
  });

  it('counts only active cases and projects, and only open, current proposals', async () => {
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
    const open = await seedProposal(expert.profileId, 'Open');
    await seedProposal(expert.profileId, 'Withdrawn', { status: 'withdrawn' });
    await seedProposal(expert.profileId, 'Accepted', { status: 'accepted' });
    await seedProposal(expert.profileId, 'Superseded', { isCurrent: false });
    await seedProposal(expert.profileId, 'Deleted', { deletedAt: new Date() });

    const live = await agencyWorkRepository.listLiveWorkByMember(agency.id);

    expect(ids(live).sort()).toEqual([active.engagement.id, open.proposalId].sort());
    await expect(agencyWorkRepository.listAwaitingExpert(agency.id)).resolves.toEqual([]);
  });

  it("never leaks another agency's work, live or awaiting", async () => {
    const mine = await agencyFactory();
    const theirs = await agencyFactory();
    const theirExpert = await seedConsultant(theirs.id, { firstName: 'Ari', lastName: 'Ng' });
    const theirLeaver = await seedConsultant(theirs.id, { firstName: 'Jo', lastName: 'Ray' });
    await caseEngagementFactory({ expertProfileId: theirExpert.profileId });
    await caseEngagementFactory({ expertProfileId: theirLeaver.profileId });
    await seedProposal(theirExpert.profileId, 'Theirs', { createdAt: minutesFromNow(-10) });
    await seedProposal(theirLeaver.profileId, 'Theirs too', { createdAt: minutesFromNow(-10) });
    await leave(theirs.id, theirLeaver.userId);

    await expect(agencyWorkRepository.listLiveWorkByMember(mine.id)).resolves.toEqual([]);
    await expect(agencyWorkRepository.listAwaitingExpert(mine.id)).resolves.toEqual([]);
    expect(await agencyWorkRepository.listLiveWorkByMember(theirs.id)).toHaveLength(2);
    expect(await agencyWorkRepository.listAwaitingExpert(theirs.id)).toHaveLength(2);
  });

  it('keeps a proposal out of the live list when its expert is a member but the profile links elsewhere', async () => {
    const agency = await agencyFactory();
    const elsewhere = await agencyFactory();
    const user = await userFactory();
    await agencyMemberFactory({ agencyId: agency.id, userId: user.id });
    const profile = await expertDraftFactory({ userId: user.id });
    await expertsRepository.linkAgency(profile.id, elsewhere.id);
    await seedProposal(profile.id, 'For the other agency');

    await expect(agencyWorkRepository.listLiveWorkByMember(agency.id)).resolves.toEqual([]);
  });
});

describe('agencyWorkRepository — which departed proposals are the agency’s', () => {
  it("keeps a departed member's proposals out of the band when their profile linked another agency", async () => {
    const agency = await agencyFactory();
    const elsewhere = await agencyFactory();
    const user = await userFactory({ email: `${randomUUID()}@own.dev` });
    await agencyMemberFactory({
      agencyId: agency.id,
      userId: user.id,
      joinMethod: 'invite',
      joinedAt: minutesFromNow(-120),
    });
    const profile = await expertDraftFactory({ userId: user.id });
    await expertsRepository.linkAgency(profile.id, elsewhere.id);
    await seedProposal(profile.id, 'For the other agency', { createdAt: minutesFromNow(-30) });

    await leave(agency.id, user.id);

    await expect(agencyWorkRepository.listAwaitingExpert(agency.id)).resolves.toEqual([]);
  });

  it('keeps a proposal made before the expert joined out of the band', async () => {
    const agency = await agencyFactory();
    const user = await userFactory({ email: `${randomUUID()}@own.dev` });
    const profile = await expertDraftFactory({ userId: user.id });
    await seedProposal(profile.id, 'Before joining', { createdAt: minutesFromNow(-90) });
    await agencyMemberFactory({
      agencyId: agency.id,
      userId: user.id,
      joinMethod: 'invite',
      joinedAt: minutesFromNow(-60),
    });
    await expertsRepository.linkAgency(profile.id, agency.id);
    const during = await seedProposal(profile.id, 'While a member', {
      createdAt: minutesFromNow(-30),
    });

    await leave(agency.id, user.id);

    expect(ids(await agencyWorkRepository.listAwaitingExpert(agency.id))).toEqual([
      during.proposalId,
    ]);
  });
});

describe('agencyWorkRepository.countAwaitingForMembership', () => {
  it('counts only the work the given departure left, not an earlier departure’s', async () => {
    const agency = await agencyFactory();
    const expert = await seedConsultant(agency.id, { firstName: 'Dana', lastName: 'Okoro' });
    const project = await engagementFactory({ expertProfileId: expert.profileId });
    const first = await seedProposal(expert.profileId, 'First stint', {
      createdAt: minutesFromNow(-100),
    });
    // Another member's departure: their work is in the band but never in Dana's count.
    const other = await seedConsultant(agency.id, { firstName: 'Sam', lastName: 'Lee' });
    const othersCase = await caseEngagementFactory({ expertProfileId: other.profileId });
    await leave(agency.id, other.userId);

    // First stint: joined 120 minutes ago, leaves now; then the end is backdated so a second
    // stint fits between it and now.
    const firstMembershipId = await leave(agency.id, expert.userId);
    await expect(agencyWorkRepository.countAwaitingForMembership(firstMembershipId)).resolves.toBe(
      2
    );
    await db
      .update(agencyMembers)
      .set({ deletedAt: minutesFromNow(-80) })
      .where(eq(agencyMembers.id, firstMembershipId));

    // Second stint: rejoins 60 minutes ago with the profile linked back, proposes, leaves now.
    await agencyMemberFactory({
      agencyId: agency.id,
      userId: expert.userId,
      joinMethod: 'invite',
      joinedAt: minutesFromNow(-60),
    });
    await db
      .update(expertProfiles)
      .set({ agencyId: agency.id })
      .where(eq(expertProfiles.id, expert.profileId));
    const second = await seedProposal(expert.profileId, 'Second stint', {
      createdAt: minutesFromNow(-40),
    });
    const secondMembershipId = await leave(agency.id, expert.userId);

    // The band shows both stints' work and Sam's; this departure moved Dana's engagement and
    // the second stint's proposal.
    expect(ids(await agencyWorkRepository.listAwaitingExpert(agency.id)).sort()).toEqual(
      [project.engagement.id, othersCase.engagement.id, first.proposalId, second.proposalId].sort()
    );
    await expect(agencyWorkRepository.countAwaitingForMembership(secondMembershipId)).resolves.toBe(
      2
    );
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
