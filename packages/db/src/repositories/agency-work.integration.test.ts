import { describe, it, expect } from 'vitest';
import { and, eq } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import { db } from '../client';
import {
  agencyMembers,
  expertProfiles,
  projectRequests,
  proposals,
  requestExpertRelationships,
  users,
  type NewProposal,
  type NewRequestExpertRelationship,
} from '../schema';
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
 * a live member, only active cases and projects count as live work, and another agency's work
 * never leaks in. A departed expert's open proposals join the awaiting list (BAL-702), and only
 * those made inside the ended membership window by a retired login.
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

  it("never lists a live member's proposals, and lists a departed expert's only as awaiting work", async () => {
    const agency = await agencyFactory();
    const stays = await seedConsultant(agency.id, { firstName: 'Sam', lastName: 'Lee' });
    const leaves = await seedConsultant(agency.id, { firstName: 'Dana', lastName: 'Okoro' });
    await seedWindowProposal(stays.profileId, { title: 'CPQ rollout' });
    const leavesProposal = await seedWindowProposal(leaves.profileId, {
      title: 'Service Cloud audit',
    });
    const leavesCase = await caseEngagementFactory({ expertProfileId: leaves.profileId });

    const membershipId = await leave(agency.id, leaves.userId);
    await retireLogin(leaves.userId);

    await expect(agencyWorkRepository.listLiveWorkByMember(agency.id)).resolves.toEqual([]);
    expect(ids(await agencyWorkRepository.listAwaitingExpert(agency.id)).sort()).toEqual(
      [leavesCase.engagement.id, leavesProposal.proposalId].sort()
    );
    await expect(agencyWorkRepository.countAwaitingForMembership(membershipId)).resolves.toBe(2);
  });
});

/** The departed expert's login is retired, as the retire path of an agency departure does. */
async function retireLogin(userId: string): Promise<void> {
  await db.update(users).set({ status: 'inactive' }).where(eq(users.id, userId));
}

interface SeededProposal {
  proposalId: string;
  requestId: string;
  relationshipId: string;
}

interface ProposalSeed {
  title?: string;
  createdAt?: Date;
  proposal?: Partial<NewProposal>;
  relationship?: Partial<NewRequestExpertRelationship>;
  requestStatus?: typeof projectRequests.$inferInsert.status;
}

/** A current proposal by `expertProfileId`, created at `createdAt` (default: inside the window). */
async function seedWindowProposal(
  expertProfileId: string,
  seed: ProposalSeed = {}
): Promise<SeededProposal> {
  const request = await projectRequestFactory({
    title: seed.title ?? 'Lead routing rebuild',
    ...(seed.requestStatus === undefined ? {} : { status: seed.requestStatus }),
  });
  const relationship = await requestExpertRelationshipFactory({
    projectRequestId: request.id,
    expertProfileId,
    values: { status: 'proposal_submitted', ...seed.relationship },
  });
  const { proposal } = await proposalFactory({
    relationship,
    values: { createdAt: seed.createdAt ?? minutesFromNow(-60), ...seed.proposal },
  });
  return {
    proposalId: proposal.id,
    requestId: request.id,
    relationshipId: relationship.relationship.id,
  };
}

/** A consultant with a proposal who then leaves and has their login retired. */
async function seedRetiredWithProposal(
  seed: ProposalSeed = {}
): Promise<{ agencyId: string; userId: string; membershipId: string } & SeededProposal> {
  const agency = await agencyFactory();
  const expert = await seedConsultant(agency.id, { firstName: 'Dana', lastName: 'Okoro' });
  const seeded = await seedWindowProposal(expert.profileId, seed);
  const membershipId = await leave(agency.id, expert.userId);
  await retireLogin(expert.userId);
  return { agencyId: agency.id, userId: expert.userId, membershipId, ...seeded };
}

describe("agencyWorkRepository — a departed expert's open proposals (BAL-702)", () => {
  it('lists the proposal as a proposal row named for the request, client and departed expert', async () => {
    const seeded = await seedRetiredWithProposal({ title: 'Service Cloud audit' });

    const awaiting = await agencyWorkRepository.listAwaitingExpert(seeded.agencyId);

    expect(awaiting).toEqual([
      {
        kind: 'proposal',
        id: seeded.proposalId,
        targetId: seeded.requestId,
        title: 'Service Cloud audit',
        clientName: 'Acme Co',
        expertUserId: seeded.userId,
        expertFirstName: 'Dana',
        expertLastName: 'Okoro',
        expertRateCents: null,
        createdAt: expect.any(Date),
      },
    ]);
    await expect(
      agencyWorkRepository.countAwaitingForMembership(seeded.membershipId)
    ).resolves.toBe(1);
  });

  it('lists a draft and a changes-requested proposal on a proposal_requested or submitted track', async () => {
    const agency = await agencyFactory();
    const expert = await seedConsultant(agency.id, { firstName: 'Dana', lastName: 'Okoro' });
    const draft = await seedWindowProposal(expert.profileId, {
      proposal: { status: 'draft' },
      relationship: { status: 'proposal_requested' },
    });
    const changes = await seedWindowProposal(expert.profileId, {
      proposal: { status: 'changes_requested' },
    });
    await leave(agency.id, expert.userId);
    await retireLogin(expert.userId);

    const awaiting = await agencyWorkRepository.listAwaitingExpert(agency.id);

    expect(ids(awaiting).sort()).toEqual([draft.proposalId, changes.proposalId].sort());
  });

  it('merges proposals and engagements oldest first', async () => {
    const agency = await agencyFactory();
    const expert = await seedConsultant(agency.id, { firstName: 'Dana', lastName: 'Okoro' });
    const older = await seedWindowProposal(expert.profileId, { createdAt: minutesFromNow(-90) });
    const project = await engagementFactory({
      expertProfileId: expert.profileId,
      values: { createdAt: minutesFromNow(-80) },
    });
    const newer = await seedWindowProposal(expert.profileId, { createdAt: minutesFromNow(-70) });
    await leave(agency.id, expert.userId);
    await retireLogin(expert.userId);

    const awaiting = await agencyWorkRepository.listAwaitingExpert(agency.id);

    expect(ids(awaiting)).toEqual([older.proposalId, project.engagement.id, newer.proposalId]);
  });

  it('excludes a proposal created before the member joined', async () => {
    const seeded = await seedRetiredWithProposal({ createdAt: minutesFromNow(-200) });

    await expect(agencyWorkRepository.listAwaitingExpert(seeded.agencyId)).resolves.toEqual([]);
    await expect(
      agencyWorkRepository.countAwaitingForMembership(seeded.membershipId)
    ).resolves.toBe(0);
  });

  it('excludes a proposal created after the membership ended', async () => {
    const seeded = await seedRetiredWithProposal({ createdAt: minutesFromNow(30) });

    await expect(agencyWorkRepository.listAwaitingExpert(seeded.agencyId)).resolves.toEqual([]);
  });

  it("excludes a departed person's proposal while the login is live (own-email departure)", async () => {
    const agency = await agencyFactory();
    const expert = await seedConsultant(agency.id, { firstName: 'Dana', lastName: 'Okoro' });
    await seedWindowProposal(expert.profileId);
    const membershipId = await leave(agency.id, expert.userId);
    await db.update(users).set({ status: 'active' }).where(eq(users.id, expert.userId));

    await expect(agencyWorkRepository.listAwaitingExpert(agency.id)).resolves.toEqual([]);
    await expect(agencyWorkRepository.countAwaitingForMembership(membershipId)).resolves.toBe(0);
  });

  it('excludes a proposal whose expert is a live member again (put-back)', async () => {
    const seeded = await seedRetiredWithProposal();
    await db.update(users).set({ status: 'active' }).where(eq(users.id, seeded.userId));
    await agencyMemberFactory({
      agencyId: seeded.agencyId,
      userId: seeded.userId,
      joinMethod: 'invite',
      joinedAt: new Date(),
    });

    await expect(agencyWorkRepository.listAwaitingExpert(seeded.agencyId)).resolves.toEqual([]);
  });

  it('excludes a live membership even when the login is still inactive', async () => {
    const seeded = await seedRetiredWithProposal();
    await agencyMemberFactory({
      agencyId: seeded.agencyId,
      userId: seeded.userId,
      joinMethod: 'invite',
      joinedAt: new Date(),
    });

    await expect(agencyWorkRepository.listAwaitingExpert(seeded.agencyId)).resolves.toEqual([]);
  });

  it.each(['closed', 'accepted', 'kickoff_approved'] as const)(
    'excludes a proposal on a %s request',
    async (requestStatus) => {
      const seeded = await seedRetiredWithProposal({ requestStatus });

      await expect(agencyWorkRepository.listAwaitingExpert(seeded.agencyId)).resolves.toEqual([]);
    }
  );

  it('excludes a soft-deleted request, relationship or proposal', async () => {
    const deletedRequest = await seedRetiredWithProposal();
    await db
      .update(projectRequests)
      .set({ deletedAt: new Date() })
      .where(eq(projectRequests.id, deletedRequest.requestId));
    const deletedRelationship = await seedRetiredWithProposal();
    await db
      .update(requestExpertRelationships)
      .set({ deletedAt: new Date() })
      .where(eq(requestExpertRelationships.id, deletedRelationship.relationshipId));
    const deletedProposal = await seedRetiredWithProposal();
    await db
      .update(proposals)
      .set({ deletedAt: new Date() })
      .where(eq(proposals.id, deletedProposal.proposalId));

    for (const seeded of [deletedRequest, deletedRelationship, deletedProposal]) {
      await expect(agencyWorkRepository.listAwaitingExpert(seeded.agencyId)).resolves.toEqual([]);
    }
  });

  it('excludes a declined or not-selected track', async () => {
    const declined = await seedRetiredWithProposal({
      relationship: { declinedAt: new Date() },
    });
    const notSelected = await seedRetiredWithProposal({
      relationship: { notSelectedAt: new Date() },
    });

    await expect(agencyWorkRepository.listAwaitingExpert(declined.agencyId)).resolves.toEqual([]);
    await expect(agencyWorkRepository.listAwaitingExpert(notSelected.agencyId)).resolves.toEqual(
      []
    );
  });

  it('excludes a terminal proposal and a superseded version', async () => {
    const agency = await agencyFactory();
    const expert = await seedConsultant(agency.id, { firstName: 'Dana', lastName: 'Okoro' });
    await seedWindowProposal(expert.profileId, { proposal: { status: 'withdrawn' } });
    await seedWindowProposal(expert.profileId, {
      proposal: { status: 'submitted', isCurrent: false },
    });
    await leave(agency.id, expert.userId);
    await retireLogin(expert.userId);

    await expect(agencyWorkRepository.listAwaitingExpert(agency.id)).resolves.toEqual([]);
  });

  it("never leaks another agency's departed proposals", async () => {
    const mine = await agencyFactory();
    const theirs = await seedRetiredWithProposal();

    await expect(agencyWorkRepository.listAwaitingExpert(mine.id)).resolves.toEqual([]);
    expect(await agencyWorkRepository.listAwaitingExpert(theirs.agencyId)).toHaveLength(1);
  });

  it("counts only the ended membership's own proposals", async () => {
    const agency = await agencyFactory();
    const first = await seedConsultant(agency.id, { firstName: 'Dana', lastName: 'Okoro' });
    const second = await seedConsultant(agency.id, { firstName: 'Sam', lastName: 'Lee' });
    await seedWindowProposal(first.profileId);
    await seedWindowProposal(second.profileId);
    const firstMembership = await leave(agency.id, first.userId);
    await leave(agency.id, second.userId);
    await retireLogin(first.userId);
    await retireLogin(second.userId);

    expect(await agencyWorkRepository.listAwaitingExpert(agency.id)).toHaveLength(2);
    await expect(agencyWorkRepository.countAwaitingForMembership(firstMembership)).resolves.toBe(1);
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
