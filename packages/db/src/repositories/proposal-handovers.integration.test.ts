import { describe, expect, it } from 'vitest';
import { and, asc, eq, inArray, isNull } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import { selectPrimaryMeetingContext } from '@balo/shared/meetings';
import { db } from '../client';
import {
  agencyMembers,
  auditEvents,
  consultations,
  conversationContexts,
  expertProfiles,
  expressionsOfInterest,
  meetingContexts,
  meetings,
  projectRequests,
  proposalChangeRequests,
  proposalClauses,
  proposalMilestones,
  proposalPaymentInstallments,
  proposalShareLinks,
  proposals,
  requestExpertRelationships,
  requestFileGrants,
  requestSharedFiles,
  users,
} from '../schema';
import {
  agencyFactory,
  agencyMemberFactory,
  expertFactory,
  meetingFactory,
  projectRequestFactory,
  proposalFactory,
  proposalShareLinkFactory,
  requestExpertRelationshipFactory,
  userFactory,
} from '../test/factories';
import { findProjectionDrift } from './_shared/consultation-projection';
import { resolveMeetingContextOwner } from './_shared/meeting-context-owner';
import { expertsRepository } from './experts';
import { meetingContextsRepository } from './meeting-contexts';
import { projectRequestsRepository } from './project-requests';
import { proposalShareLinksRepository } from './proposal-share-links';
import { proposalsRepository } from './proposals';
import {
  proposalHandoversRepository,
  type HandOverOpenProposalResult,
  type ProposalHandoverRefusal,
} from './proposal-handovers';
import { requestExpertRelationshipsRepository } from './request-expert-relationships';

/**
 * `proposalHandoversRepository.handOverOpenProposal` against real Postgres: the new rows, the
 * retired ones, the single audit row, the carried-over grants and children, the cancelled calls
 * and every refusal (each leaving the old track untouched).
 */

const HOUR_MS = 3_600_000;
const HANDOVER_ACTION = 'proposal.expert_reassigned';

interface Seeded {
  agencyId: string;
  adminUserId: string;
  clientUserId: string;
  requestId: string;
  relationshipId: string;
  proposalId: string;
  fromProfileId: string;
  fromUserId: string;
  toProfileId: string;
  toUserId: string;
  departedAt: Date;
}

interface SeedOptions {
  sendTo?: 'direct' | 'match';
  relationshipStatus?: 'proposal_requested' | 'proposal_submitted';
  proposalStatus?: 'draft' | 'submitted' | 'changes_requested';
  version?: number;
  requestStatus?: 'proposal_requested' | 'proposal_submitted' | 'closed';
}

/** A user with a live membership of the agency and an approved profile linked to it. */
async function seedTeammate(
  agencyId: string,
  role: 'owner' | 'admin' | 'expert' = 'expert'
): Promise<{ userId: string; profileId: string }> {
  const user = await userFactory();
  await agencyMemberFactory({ agencyId, userId: user.id, role });
  const profile = await expertFactory({ userId: user.id });
  await expertsRepository.linkAgency(profile.id, agencyId);
  return { userId: user.id, profileId: profile.id };
}

/**
 * An agency whose expert left (the login is retired) with one open proposal made during their
 * membership, plus an admin actor and a live teammate.
 */
async function seedHandover(options: SeedOptions = {}): Promise<Seeded> {
  const sendTo = options.sendTo ?? 'direct';
  const relationshipStatus = options.relationshipStatus ?? 'proposal_submitted';
  const agency = await agencyFactory();
  const admin = await userFactory();
  await agencyMemberFactory({ agencyId: agency.id, userId: admin.id, role: 'admin' });
  const to = await seedTeammate(agency.id);

  const fromUser = await userFactory();
  const now = Date.now();
  const departedAt = new Date(now - 3 * HOUR_MS);
  await agencyMemberFactory({
    agencyId: agency.id,
    userId: fromUser.id,
    joinedAt: new Date(now - 10 * HOUR_MS),
  });
  const fromProfile = await expertFactory({ userId: fromUser.id });
  await expertsRepository.linkAgency(fromProfile.id, agency.id);
  await db
    .update(agencyMembers)
    .set({
      deletedAt: departedAt,
      deletedByUserId: admin.id,
      departedExpertProfileId: fromProfile.id,
    })
    .where(and(eq(agencyMembers.agencyId, agency.id), eq(agencyMembers.userId, fromUser.id)));
  await db.update(users).set({ status: 'inactive' }).where(eq(users.id, fromUser.id));

  const request = await projectRequestFactory({
    sendTo,
    expertProfileId: sendTo === 'direct' ? fromProfile.id : null,
    status: options.requestStatus ?? relationshipStatus,
  });
  const relationship = await requestExpertRelationshipFactory({
    projectRequestId: request.id,
    expertProfileId: fromProfile.id,
    values: { status: relationshipStatus },
  });
  await db.insert(expressionsOfInterest).values({
    relationshipId: relationship.relationship.id,
    projectRequestId: request.id,
    expertProfileId: fromProfile.id,
    message: 'We would love to help.',
  });
  const created = await proposalFactory({
    relationship,
    values: {
      status: options.proposalStatus ?? 'submitted',
      version: options.version ?? 1,
      createdAt: new Date(now - 5 * HOUR_MS),
      baloFeeBps: 2000,
    },
  });

  return {
    agencyId: agency.id,
    adminUserId: admin.id,
    clientUserId: request.createdByUserId,
    requestId: request.id,
    relationshipId: relationship.relationship.id,
    proposalId: created.proposal.id,
    fromProfileId: fromProfile.id,
    fromUserId: fromUser.id,
    toProfileId: to.profileId,
    toUserId: to.userId,
    departedAt,
  };
}

function handOver(
  seed: Seeded,
  overrides: Partial<{
    proposalId: string;
    agencyId: string;
    toUserId: string;
    actorUserId: string;
  }> = {}
): Promise<HandOverOpenProposalResult> {
  return proposalHandoversRepository.handOverOpenProposal({
    proposalId: seed.proposalId,
    agencyId: seed.agencyId,
    toUserId: seed.toUserId,
    actorUserId: seed.adminUserId,
    ...overrides,
  });
}

async function auditRows(proposalId: string): Promise<(typeof auditEvents.$inferSelect)[]> {
  return db
    .select()
    .from(auditEvents)
    .where(and(eq(auditEvents.entityId, proposalId), eq(auditEvents.action, HANDOVER_ACTION)));
}

/** The request's live relationships: neither soft-deleted nor handed over. */
async function liveRelationships(
  requestId: string
): Promise<(typeof requestExpertRelationships.$inferSelect)[]> {
  return db
    .select()
    .from(requestExpertRelationships)
    .where(
      and(
        eq(requestExpertRelationships.projectRequestId, requestId),
        isNull(requestExpertRelationships.deletedAt),
        isNull(requestExpertRelationships.handedOverAt)
      )
    );
}

/** The refusal is typed, and the old track and the audit trail are untouched. */
async function expectRefused(
  seed: Seeded,
  result: HandOverOpenProposalResult,
  outcome: ProposalHandoverRefusal
): Promise<void> {
  expect(result).toEqual({ outcome });
  const [proposal] = await db.select().from(proposals).where(eq(proposals.id, seed.proposalId));
  expect(proposal?.deletedAt).toBeNull();
  const live = await liveRelationships(seed.requestId);
  expect(live.map((row) => row.id)).toEqual([seed.relationshipId]);
  expect(await auditRows(seed.proposalId)).toHaveLength(0);
}

function expectHandedOver(
  result: HandOverOpenProposalResult
): Extract<HandOverOpenProposalResult, { outcome: 'handed_over' }> {
  if (result.outcome !== 'handed_over') {
    throw new Error(`expected handed_over, got ${result.outcome}`);
  }
  return result;
}

async function seedChildren(seed: Seeded): Promise<void> {
  await db.insert(proposalMilestones).values([
    { proposalId: seed.proposalId, sortOrder: 0, title: 'Discovery', valueCents: 100_000 },
    { proposalId: seed.proposalId, sortOrder: 1, title: 'Build', valueCents: 400_000 },
  ]);
  await db.insert(proposalClauses).values([
    { proposalId: seed.proposalId, kind: 'assumption', sortOrder: 0, body: 'Sandbox is ready' },
    { proposalId: seed.proposalId, kind: 'exclusion', sortOrder: 0, body: 'No data migration' },
  ]);
  await db.insert(proposalPaymentInstallments).values([
    { proposalId: seed.proposalId, sortOrder: 0, label: 'Upfront', pct: 40 },
    { proposalId: seed.proposalId, sortOrder: 1, label: 'Delivery', pct: 60 },
  ]);
  await db.insert(proposalChangeRequests).values({
    proposalId: seed.proposalId,
    requestedByUserId: seed.clientUserId,
    section: 'pricing',
    note: 'Can the price come down?',
    proposalVersion: 2,
  });
}

describe('proposalHandoversRepository.handOverOpenProposal', () => {
  describe('a submitted proposal', () => {
    it('creates new rows, retires the old ones and writes one audit row naming both experts', async () => {
      const seed = await seedHandover({ version: 2 });
      await db.insert(proposals).values({
        relationshipId: seed.relationshipId,
        projectRequestId: seed.requestId,
        expertProfileId: seed.fromProfileId,
        status: 'resubmitted',
        version: 1,
        isCurrent: false,
        overview: 'An earlier version',
        priceCents: 400_000,
      });
      await seedChildren(seed);

      const result = expectHandedOver(await handOver(seed));

      expect(result).toMatchObject({
        projectRequestId: seed.requestId,
        fromExpertProfileId: seed.fromProfileId,
        toExpertProfileId: seed.toProfileId,
        fromProposalId: seed.proposalId,
        proposalStatus: 'submitted',
        repointedDirectRequest: true,
        revokedShareLinkCount: 0,
        revokedContactLinks: [],
        pinnedDiscoveryContextCount: 0,
        baloOwnerUserId: null,
        copiedGrantCount: 0,
        cancelledMeetings: [],
      });
      expect(result.departedAt.getTime()).toBe(seed.departedAt.getTime());

      const live = await liveRelationships(seed.requestId);
      expect(live).toHaveLength(1);
      const [rel] = live;
      expect(rel).toMatchObject({
        id: result.toRelationshipId,
        expertProfileId: seed.toProfileId,
        status: 'proposal_submitted',
        invitedByUserId: seed.adminUserId,
        declinedAt: null,
      });
      expect(rel?.openedAt).not.toBeNull();
      expect(rel?.proposalRequestedAt).not.toBeNull();
      expect(rel?.availabilitySharedAt).toBeNull();

      const [added] = await db
        .select()
        .from(proposals)
        .where(eq(proposals.id, result.toProposalId));
      const [original] = await db.select().from(proposals).where(eq(proposals.id, seed.proposalId));
      expect(added).toMatchObject({
        relationshipId: result.toRelationshipId,
        expertProfileId: seed.toProfileId,
        status: 'submitted',
        version: 2,
        isCurrent: true,
        baloFeeBps: 2000,
        priceCents: original?.priceCents,
        overview: original?.overview,
        deletedAt: null,
      });
      expect(added?.submittedAt.getTime()).toBe(original?.submittedAt.getTime());

      const milestones = await db
        .select()
        .from(proposalMilestones)
        .where(eq(proposalMilestones.proposalId, result.toProposalId))
        .orderBy(asc(proposalMilestones.sortOrder));
      expect(milestones.map((m) => [m.title, m.valueCents])).toEqual([
        ['Discovery', 100_000],
        ['Build', 400_000],
      ]);
      const clauses = await db
        .select()
        .from(proposalClauses)
        .where(eq(proposalClauses.proposalId, result.toProposalId))
        .orderBy(asc(proposalClauses.kind));
      expect(clauses.map((c) => [c.kind, c.body])).toEqual([
        ['assumption', 'Sandbox is ready'],
        ['exclusion', 'No data migration'],
      ]);
      const installments = await db
        .select()
        .from(proposalPaymentInstallments)
        .where(eq(proposalPaymentInstallments.proposalId, result.toProposalId))
        .orderBy(asc(proposalPaymentInstallments.sortOrder));
      expect(installments.map((i) => [i.label, i.pct])).toEqual([
        ['Upfront', 40],
        ['Delivery', 60],
      ]);
      const changes = await db
        .select()
        .from(proposalChangeRequests)
        .where(eq(proposalChangeRequests.proposalId, result.toProposalId));
      expect(changes).toHaveLength(1);
      expect(changes[0]).toMatchObject({
        note: 'Can the price come down?',
        section: 'pricing',
        proposalVersion: 2,
        requestedByUserId: seed.clientUserId,
      });

      const oldProposals = await db
        .select()
        .from(proposals)
        .where(eq(proposals.relationshipId, seed.relationshipId));
      expect(oldProposals).toHaveLength(2);
      expect(oldProposals.every((row) => row.deletedAt !== null)).toBe(true);
      const [oldEoi] = await db
        .select()
        .from(expressionsOfInterest)
        .where(eq(expressionsOfInterest.relationshipId, seed.relationshipId));
      expect(oldEoi?.deletedAt).not.toBeNull();
      const [oldRel] = await db
        .select()
        .from(requestExpertRelationships)
        .where(eq(requestExpertRelationships.id, seed.relationshipId));
      // Marked, not deleted, and not declined: the status and decline columns are untouched.
      expect(oldRel?.deletedAt).toBeNull();
      expect(oldRel?.handedOverAt).not.toBeNull();
      expect(oldRel?.status).toBe('proposal_submitted');
      expect(oldRel?.declinedAt).toBeNull();
      // One instant for the whole retirement.
      const retiredAt = oldRel?.handedOverAt?.getTime();
      expect(oldProposals.map((row) => row.deletedAt?.getTime())).toEqual([retiredAt, retiredAt]);
      expect(oldEoi?.deletedAt?.getTime()).toBe(retiredAt);

      const audit = await auditRows(seed.proposalId);
      expect(audit).toHaveLength(1);
      expect(audit[0]).toMatchObject({
        id: result.auditEventId,
        actorUserId: seed.adminUserId,
        entityType: 'proposal',
        metadata: {
          toProposalId: result.toProposalId,
          fromRelationshipId: seed.relationshipId,
          toRelationshipId: result.toRelationshipId,
          fromExpertProfileId: seed.fromProfileId,
          toExpertProfileId: seed.toProfileId,
          agencyId: seed.agencyId,
          projectRequestId: seed.requestId,
          cancelledMeetingCount: 0,
          revokedShareLinkCount: 0,
          revokedContactLinkIds: [],
          copiedGrantCount: 0,
          copiedChangeRequestCount: 1,
          repointedDirectRequest: true,
          pinnedDiscoveryContextCount: 0,
        },
      });
    });

    it('gives the new relationship its own empty thread and leaves the old one alone', async () => {
      const seed = await seedHandover();

      const result = expectHandedOver(await handOver(seed));

      const contexts = await db
        .select()
        .from(conversationContexts)
        .where(eq(conversationContexts.contextType, 'relationship'));
      const ids = contexts.map((row) => row.contextId);
      expect(ids).toContain(result.toRelationshipId);
      expect(ids).toContain(seed.relationshipId);
      const newThread = contexts.find((row) => row.contextId === result.toRelationshipId);
      const oldThread = contexts.find((row) => row.contextId === seed.relationshipId);
      expect(newThread?.conversationId).not.toBe(oldThread?.conversationId);
      expect(oldThread?.deletedAt).toBeNull();
    });
  });

  describe('a draft', () => {
    it('lands on a proposal_requested relationship as a draft at version 1', async () => {
      const seed = await seedHandover({
        relationshipStatus: 'proposal_requested',
        proposalStatus: 'draft',
      });

      const result = expectHandedOver(await handOver(seed));

      expect(result.proposalStatus).toBe('draft');
      const [rel] = await liveRelationships(seed.requestId);
      expect(rel).toMatchObject({ id: result.toRelationshipId, status: 'proposal_requested' });
      expect(rel?.openedAt).not.toBeNull();
      const [added] = await db
        .select()
        .from(proposals)
        .where(eq(proposals.id, result.toProposalId));
      expect(added).toMatchObject({ status: 'draft', version: 1, isCurrent: true });
    });

    it('carries a changes_requested proposal as it is', async () => {
      const seed = await seedHandover({ proposalStatus: 'changes_requested' });

      const result = expectHandedOver(await handOver(seed));

      expect(result.proposalStatus).toBe('changes_requested');
    });
  });

  describe('the request', () => {
    it('repoints a direct request to the teammate', async () => {
      const seed = await seedHandover();

      const result = expectHandedOver(await handOver(seed));

      expect(result.repointedDirectRequest).toBe(true);
      const [request] = await db
        .select({ expertProfileId: projectRequests.expertProfileId })
        .from(projectRequests)
        .where(eq(projectRequests.id, seed.requestId));
      expect(request?.expertProfileId).toBe(seed.toProfileId);
    });

    it('leaves a match request untouched', async () => {
      const seed = await seedHandover({ sendTo: 'match' });

      const result = expectHandedOver(await handOver(seed));

      expect(result.repointedDirectRequest).toBe(false);
      const [request] = await db
        .select({
          expertProfileId: projectRequests.expertProfileId,
          sendTo: projectRequests.sendTo,
        })
        .from(projectRequests)
        .where(eq(projectRequests.id, seed.requestId));
      expect(request).toEqual({ expertProfileId: null, sendTo: 'match' });
    });
  });

  describe('what the client carries over', () => {
    it("copies live grants, skips a deleted file's, and revokes live share links", async () => {
      const seed = await seedHandover();
      const staff = await userFactory({ platformRole: 'admin' });
      await db
        .update(projectRequests)
        .set({ baloOwnerUserId: staff.id })
        .where(eq(projectRequests.id, seed.requestId));
      const insertFile = async (deleted: boolean): Promise<string> => {
        const [file] = await db
          .insert(requestSharedFiles)
          .values({
            projectRequestId: seed.requestId,
            uploadedByUserId: seed.clientUserId,
            side: 'client',
            audience: 'grants',
            r2Key: `request-files/${randomUUID()}`,
            fileName: 'brief.pdf',
            contentType: 'application/pdf',
            sizeBytes: 10,
            ...(deleted ? { deletedAt: new Date(), deletedByUserId: seed.clientUserId } : {}),
          })
          .returning({ id: requestSharedFiles.id });
        if (file === undefined) throw new Error('file seed failed');
        return file.id;
      };
      const liveFileId = await insertFile(false);
      const deletedFileId = await insertFile(true);
      await db.insert(requestFileGrants).values(
        [liveFileId, deletedFileId].map((fileId) => ({
          fileId,
          relationshipId: seed.relationshipId,
          projectRequestId: seed.requestId,
          grantedByUserId: seed.clientUserId,
        }))
      );
      const [{ link }, { link: contact }] = await Promise.all([
        proposalShareLinkFactory({
          relationship: {
            relationship: await relationshipRow(seed.relationshipId),
            projectRequestId: seed.requestId,
            expertProfileId: seed.fromProfileId,
            invitedByUserId: seed.adminUserId,
            conversationId: randomUUID(),
          },
          createdByUserId: seed.fromUserId,
        }),
        proposalShareLinkFactory({
          relationship: {
            relationship: await relationshipRow(seed.relationshipId),
            projectRequestId: seed.requestId,
            expertProfileId: seed.fromProfileId,
            invitedByUserId: seed.adminUserId,
            conversationId: randomUUID(),
          },
          createdByUserId: staff.id,
          contact: {},
          values: { recipientEmail: 'dana@example.com', recipientFirstName: 'Dana' },
        }),
      ]);

      const result = expectHandedOver(await handOver(seed));

      expect(result.copiedGrantCount).toBe(1);
      expect(result.revokedShareLinkCount).toBe(2);
      // Only the staff-sent contact link is reported, with what the owner notice needs.
      expect(result.revokedContactLinks).toEqual([
        {
          linkId: contact.id,
          recipientEmail: 'dana@example.com',
          recipientFirstName: 'Dana',
          sentByUserId: staff.id,
        },
      ]);
      expect(result.baloOwnerUserId).toBe(staff.id);
      const [audit] = await auditRows(seed.proposalId);
      expect(audit?.metadata).toMatchObject({ revokedContactLinkIds: [contact.id] });
      const grants = await db
        .select()
        .from(requestFileGrants)
        .where(
          and(
            eq(requestFileGrants.relationshipId, result.toRelationshipId),
            isNull(requestFileGrants.deletedAt)
          )
        );
      expect(grants).toHaveLength(1);
      expect(grants[0]).toMatchObject({
        fileId: liveFileId,
        projectRequestId: seed.requestId,
        grantedByUserId: seed.clientUserId,
      });
      const links = await db
        .select()
        .from(proposalShareLinks)
        .where(eq(proposalShareLinks.relationshipId, seed.relationshipId));
      expect(links.map((row) => row.id).sort()).toEqual([link.id, contact.id].sort());
      expect(links.every((row) => row.revokedAt !== null)).toBe(true);
      expect(links.every((row) => row.revokedByUserId === seed.adminUserId)).toBe(true);
    });
  });

  describe('calls', () => {
    it('cancels a scheduled request_interaction call and lists it', async () => {
      const seed = await seedHandover();
      const { meeting } = await meetingFactory({
        contexts: [{ contextType: 'request_interaction', contextId: seed.relationshipId }],
      });

      const result = expectHandedOver(await handOver(seed));

      expect(result.cancelledMeetings).toHaveLength(1);
      expect(result.cancelledMeetings[0]).toMatchObject({ meetingId: meeting.id });
      expect(result.cancelledMeetings[0]?.scheduledStart.getTime()).toBe(
        meeting.scheduledStart.getTime()
      );
      const [row] = await db.select().from(meetings).where(eq(meetings.id, meeting.id));
      expect(row?.status).toBe('cancelled');
      const [audit] = await auditRows(seed.proposalId);
      expect(audit?.metadata).toMatchObject({ cancelledMeetingCount: 1 });
    });

    it('cancels a scheduled discovery call on a direct request but not on a match request', async () => {
      const direct = await seedHandover();
      const discovery = await meetingFactory({
        contexts: [{ contextType: 'project_discovery', contextId: direct.requestId }],
      });
      const match = await seedHandover({ sendTo: 'match' });
      const matchDiscovery = await meetingFactory({
        contexts: [{ contextType: 'project_discovery', contextId: match.requestId }],
      });

      const directResult = expectHandedOver(await handOver(direct));
      const matchResult = expectHandedOver(await handOver(match));

      expect(directResult.cancelledMeetings.map((m) => m.meetingId)).toEqual([
        discovery.meeting.id,
      ]);
      expect(matchResult.cancelledMeetings).toEqual([]);
      const [kept] = await db
        .select({ status: meetings.status })
        .from(meetings)
        .where(eq(meetings.id, matchDiscovery.meeting.id));
      expect(kept?.status).toBe('scheduled');
    });

    it("leaves the target's discovery call alone when a direct request names another expert", async () => {
      const seed = await seedHandover();
      const target = await expertFactory();
      await db
        .update(projectRequests)
        .set({ expertProfileId: target.id })
        .where(eq(projectRequests.id, seed.requestId));
      const scheduled = await meetingFactory({
        contexts: [{ contextType: 'project_discovery', contextId: seed.requestId }],
      });
      const running = await meetingFactory({
        contexts: [{ contextType: 'project_discovery', contextId: seed.requestId }],
        values: { status: 'in_progress' },
      });

      const result = expectHandedOver(await handOver(seed));

      expect(result.cancelledMeetings).toEqual([]);
      expect(result.repointedDirectRequest).toBe(false);
      const statuses = await db
        .select({ id: meetings.id, status: meetings.status })
        .from(meetings)
        .where(inArray(meetings.id, [scheduled.meeting.id, running.meeting.id]));
      expect(Object.fromEntries(statuses.map((row) => [row.id, row.status]))).toEqual({
        [scheduled.meeting.id]: 'scheduled',
        [running.meeting.id]: 'in_progress',
      });
      const [request] = await db
        .select({ expertProfileId: projectRequests.expertProfileId })
        .from(projectRequests)
        .where(eq(projectRequests.id, seed.requestId));
      expect(request?.expertProfileId).toBe(target.id);
      const [audit] = await auditRows(seed.proposalId);
      expect(audit?.metadata).toMatchObject({ cancelledMeetingCount: 0 });
    });

    it('leaves an ended call untouched', async () => {
      const seed = await seedHandover();
      const { meeting } = await meetingFactory({
        contexts: [{ contextType: 'request_interaction', contextId: seed.relationshipId }],
        values: { status: 'ended' },
      });

      const result = expectHandedOver(await handOver(seed));

      expect(result.cancelledMeetings).toEqual([]);
      const [row] = await db.select().from(meetings).where(eq(meetings.id, meeting.id));
      expect(row?.status).toBe('ended');
    });

    it('refuses while a call is running, writing nothing', async () => {
      const seed = await seedHandover();
      await meetingFactory({
        contexts: [{ contextType: 'request_interaction', contextId: seed.relationshipId }],
        values: { status: 'in_progress' },
      });

      await expectRefused(seed, await handOver(seed), 'call_in_progress');
    });
  });

  describe('history after the handover', () => {
    async function ownerOf(meetingId: string): Promise<{
      companyId: string;
      expertProfileId: string | null;
    }> {
      const primary = selectPrimaryMeetingContext(
        await meetingContextsRepository.listByMeeting(meetingId)
      );
      if (!primary.ok) throw new Error(`no primary context: ${primary.reason}`);
      const owner = await resolveMeetingContextOwner(primary.context);
      if (owner === undefined) throw new Error('owner not resolved');
      return { companyId: owner.companyId, expertProfileId: owner.expertProfileId };
    }

    async function companyOf(requestId: string): Promise<string | undefined> {
      const [row] = await db
        .select({ companyId: projectRequests.companyId })
        .from(projectRequests)
        .where(eq(projectRequests.id, requestId));
      return row?.companyId;
    }

    /** An ended call with the projection row its booking wrote. */
    async function seedEndedCall(
      context: { contextType: 'request_interaction' | 'project_discovery'; contextId: string },
      expertProfileId: string
    ): Promise<string> {
      const start = new Date(Date.now() - 48 * HOUR_MS);
      const end = new Date(start.getTime() + HOUR_MS);
      const { meeting } = await meetingFactory({
        contexts: [context],
        values: { status: 'ended', scheduledStart: start, scheduledEnd: end },
      });
      await db
        .insert(consultations)
        .values({ meetingId: meeting.id, expertProfileId, startAt: start, endAt: end });
      return meeting.id;
    }

    it('keeps the old track readable through the retained reads and out of every live one', async () => {
      const seed = await seedHandover();

      const result = expectHandedOver(await handOver(seed));

      expect(
        await requestExpertRelationshipsRepository.findById(seed.relationshipId)
      ).toBeUndefined();
      const retained = await requestExpertRelationshipsRepository.findRetainedById(
        seed.relationshipId
      );
      expect(retained).toMatchObject({
        id: seed.relationshipId,
        expertProfileId: seed.fromProfileId,
        deletedAt: null,
      });
      expect(retained?.handedOverAt).not.toBeNull();
      const handedOver = await requestExpertRelationshipsRepository.listHandedOverByRequest(
        seed.requestId
      );
      expect(handedOver.map((row) => row.id)).toEqual([seed.relationshipId]);
      const listed = await requestExpertRelationshipsRepository.listByRequest(seed.requestId);
      expect(listed.map((row) => row.id)).toEqual([result.toRelationshipId]);
      const request = await projectRequestsRepository.findByIdWithRelations(seed.requestId);
      expect(request?.relationships.map((row) => row.id)).toEqual([result.toRelationshipId]);
      const [oldThread] = await db
        .select()
        .from(conversationContexts)
        .where(
          and(
            eq(conversationContexts.contextType, 'relationship'),
            eq(conversationContexts.contextId, seed.relationshipId)
          )
        );
      expect(oldThread?.deletedAt).toBeNull();
    });

    it('lists the versions the old track held at handover, oldest first, and nothing else', async () => {
      const seed = await seedHandover({ version: 2 });
      const earlierVersion = {
        relationshipId: seed.relationshipId,
        projectRequestId: seed.requestId,
        expertProfileId: seed.fromProfileId,
        status: 'resubmitted' as const,
        version: 1,
        isCurrent: false,
        overview: 'An earlier version',
        priceCents: 400_000,
      };
      const [earlier] = await db
        .insert(proposals)
        .values(earlierVersion)
        .returning({ id: proposals.id });
      await db
        .insert(proposals)
        .values({ ...earlierVersion, deletedAt: new Date(Date.now() - HOUR_MS) });
      expect(await proposalsRepository.listHandedOverVersions(seed.relationshipId)).toEqual([]);

      const result = expectHandedOver(await handOver(seed));

      const versions = await proposalsRepository.listHandedOverVersions(seed.relationshipId);
      expect(versions.map((row) => row.id)).toEqual([earlier?.id, seed.proposalId]);
      expect(await proposalsRepository.listHandedOverVersions(result.toRelationshipId)).toEqual([]);
    });

    it("resolves a past request_interaction call's owner to the client and the former expert", async () => {
      const seed = await seedHandover();
      const meetingId = await seedEndedCall(
        { contextType: 'request_interaction', contextId: seed.relationshipId },
        seed.fromProfileId
      );

      expectHandedOver(await handOver(seed));

      expect(await ownerOf(meetingId)).toEqual({
        companyId: await companyOf(seed.requestId),
        expertProfileId: seed.fromProfileId,
      });
      expect(await findProjectionDrift({ meetingIds: [meetingId] })).toEqual([]);
    });

    it('pins a past discovery call to the former expert, while a later one resolves to the teammate', async () => {
      const seed = await seedHandover();
      const pastId = await seedEndedCall(
        { contextType: 'project_discovery', contextId: seed.requestId },
        seed.fromProfileId
      );

      const result = expectHandedOver(await handOver(seed));

      expect(result.repointedDirectRequest).toBe(true);
      expect(result.pinnedDiscoveryContextCount).toBe(1);
      const [pastContext] = await db
        .select()
        .from(meetingContexts)
        .where(eq(meetingContexts.meetingId, pastId));
      expect(pastContext?.pinnedExpertProfileId).toBe(seed.fromProfileId);
      expect(await ownerOf(pastId)).toEqual({
        companyId: await companyOf(seed.requestId),
        expertProfileId: seed.fromProfileId,
      });
      expect(await findProjectionDrift({ meetingIds: [pastId] })).toEqual([]);

      const later = await meetingFactory({
        contexts: [{ contextType: 'project_discovery', contextId: seed.requestId }],
      });
      expect(await ownerOf(later.meeting.id)).toMatchObject({
        expertProfileId: seed.toProfileId,
      });
      const [audit] = await auditRows(seed.proposalId);
      expect(audit?.metadata).toMatchObject({ pinnedDiscoveryContextCount: 1 });
    });

    it('leaves a context pinned by an earlier handover on the expert it names', async () => {
      const seed = await seedHandover();
      const earlier = await expertFactory();
      const pastId = await seedEndedCall(
        { contextType: 'project_discovery', contextId: seed.requestId },
        earlier.id
      );
      await db
        .update(meetingContexts)
        .set({ pinnedExpertProfileId: earlier.id })
        .where(eq(meetingContexts.meetingId, pastId));

      const result = expectHandedOver(await handOver(seed));

      expect(result.pinnedDiscoveryContextCount).toBe(0);
      expect(await ownerOf(pastId)).toMatchObject({ expertProfileId: earlier.id });
    });

    it('pins nothing on a match request, whose discovery calls name no expert', async () => {
      const seed = await seedHandover({ sendTo: 'match' });
      const { meeting } = await meetingFactory({
        contexts: [{ contextType: 'project_discovery', contextId: seed.requestId }],
        values: { status: 'ended' },
      });

      const result = expectHandedOver(await handOver(seed));

      expect(result.pinnedDiscoveryContextCount).toBe(0);
      const [context] = await db
        .select()
        .from(meetingContexts)
        .where(eq(meetingContexts.meetingId, meeting.id));
      expect(context?.pinnedExpertProfileId).toBeNull();
    });

    it('never offers a refresh of a contact link the handover revoked', async () => {
      const seed = await seedHandover();
      const staff = await userFactory({ platformRole: 'admin' });
      const { link } = await proposalShareLinkFactory({
        relationship: {
          relationship: await relationshipRow(seed.relationshipId),
          projectRequestId: seed.requestId,
          expertProfileId: seed.fromProfileId,
          invitedByUserId: seed.adminUserId,
          conversationId: randomUUID(),
        },
        createdByUserId: staff.id,
        contact: {},
        values: { recipientEmail: 'dana@example.com', expiresAt: new Date(Date.now() - 1000) },
      });

      expectHandedOver(await handOver(seed));

      expect(
        await proposalShareLinksRepository.findRefreshableContactLink(link.tokenHash)
      ).toBeUndefined();
    });
  });

  describe('a repeat', () => {
    it('returns already_handed_over and writes no second audit row', async () => {
      const seed = await seedHandover();
      expectHandedOver(await handOver(seed));

      const second = await handOver(seed);

      expect(second).toEqual({ outcome: 'already_handed_over' });
      expect(await auditRows(seed.proposalId)).toHaveLength(1);
      expect(await liveRelationships(seed.requestId)).toHaveLength(1);
    });

    it('returns stale when the proposal was retired for someone other than this teammate', async () => {
      const seed = await seedHandover();
      expectHandedOver(await handOver(seed));
      const other = await seedTeammate(seed.agencyId);

      const second = await handOver(seed, { toUserId: other.userId });

      expect(second).toEqual({ outcome: 'stale' });
    });
  });

  describe('refusals', () => {
    it('not_found for an unknown proposal', async () => {
      const seed = await seedHandover();

      const result = await handOver(seed, { proposalId: randomUUID() });

      await expectRefused(seed, result, 'not_found');
    });

    it("not_found for another agency's id", async () => {
      const seed = await seedHandover();
      const other = await agencyFactory();
      const otherAdmin = await userFactory();
      await agencyMemberFactory({ agencyId: other.id, userId: otherAdmin.id, role: 'admin' });
      const mate = await seedTeammate(other.id);

      await expectRefused(
        seed,
        await handOver(seed, {
          agencyId: other.id,
          actorUserId: otherAdmin.id,
          toUserId: mate.userId,
        }),
        'not_found'
      );
    });

    describe("another agency's admin probing a proposal id", () => {
      async function seedOutsider(): Promise<{
        agencyId: string;
        actorUserId: string;
        toUserId: string;
      }> {
        const other = await agencyFactory();
        const otherAdmin = await userFactory();
        await agencyMemberFactory({ agencyId: other.id, userId: otherAdmin.id, role: 'admin' });
        const mate = await seedTeammate(other.id);
        return { agencyId: other.id, actorUserId: otherAdmin.id, toUserId: mate.userId };
      }

      it('gets the unknown-id refusal for a retired proposal', async () => {
        const seed = await seedHandover();
        expectHandedOver(await handOver(seed));
        const outsider = await seedOutsider();

        const probed = await handOver(seed, outsider);
        const unknown = await handOver(seed, { ...outsider, proposalId: randomUUID() });

        expect(probed).toEqual({ outcome: 'not_found' });
        expect(probed).toEqual(unknown);
      });

      it('gets the unknown-id refusal for a superseded proposal', async () => {
        const seed = await seedHandover();
        await db
          .update(proposals)
          .set({ isCurrent: false })
          .where(eq(proposals.id, seed.proposalId));
        const outsider = await seedOutsider();

        expect(await handOver(seed, outsider)).toEqual({ outcome: 'not_found' });
      });

      it('gets no_permission for an existing and an unknown id alike when not an admin', async () => {
        const seed = await seedHandover();
        const stranger = await userFactory();

        const probed = await handOver(seed, { actorUserId: stranger.id });
        const unknown = await handOver(seed, {
          actorUserId: stranger.id,
          proposalId: randomUUID(),
        });

        expect(probed).toEqual({ outcome: 'no_permission' });
        expect(unknown).toEqual(probed);
      });
    });

    it('not_found for a proposal made before the membership began', async () => {
      const seed = await seedHandover();
      await db
        .update(proposals)
        .set({ createdAt: new Date(Date.now() - 20 * HOUR_MS) })
        .where(eq(proposals.id, seed.proposalId));

      await expectRefused(seed, await handOver(seed), 'not_found');
    });

    it('not_found for a proposal made after the membership ended', async () => {
      const seed = await seedHandover();
      await db
        .update(proposals)
        .set({ createdAt: new Date(Date.now() - HOUR_MS) })
        .where(eq(proposals.id, seed.proposalId));

      await expectRefused(seed, await handOver(seed), 'not_found');
    });

    it('no_permission for an agency member without MANAGE_MEMBERS', async () => {
      const seed = await seedHandover();
      const member = await seedTeammate(seed.agencyId, 'expert');

      await expectRefused(
        seed,
        await handOver(seed, { actorUserId: member.userId }),
        'no_permission'
      );
    });

    it('no_permission for an actor outside the agency', async () => {
      const seed = await seedHandover();
      const stranger = await userFactory();

      await expectRefused(
        seed,
        await handOver(seed, { actorUserId: stranger.id }),
        'no_permission'
      );
    });

    it('stale for a superseded version', async () => {
      const seed = await seedHandover();
      await db.update(proposals).set({ isCurrent: false }).where(eq(proposals.id, seed.proposalId));

      await expectRefused(seed, await handOver(seed), 'stale');
    });

    it('not_live for a closed request', async () => {
      const seed = await seedHandover();
      await db
        .update(projectRequests)
        .set({ status: 'closed' })
        .where(eq(projectRequests.id, seed.requestId));

      await expectRefused(seed, await handOver(seed), 'not_live');
    });

    it('not_live for an accepted proposal', async () => {
      const seed = await seedHandover();
      await db
        .update(proposals)
        .set({ status: 'accepted' })
        .where(eq(proposals.id, seed.proposalId));

      await expectRefused(seed, await handOver(seed), 'not_live');
    });

    it('not_live for a declined track', async () => {
      const seed = await seedHandover();
      await db
        .update(requestExpertRelationships)
        .set({ declinedAt: new Date() })
        .where(eq(requestExpertRelationships.id, seed.relationshipId));

      await expectRefused(seed, await handOver(seed), 'not_live');
    });

    it('expert_still_on_team while the expert login is live (an own-email departure)', async () => {
      const seed = await seedHandover();
      await db.update(users).set({ status: 'active' }).where(eq(users.id, seed.fromUserId));

      await expectRefused(seed, await handOver(seed), 'expert_still_on_team');
    });

    it('expert_still_on_team once the expert is a live member again', async () => {
      const seed = await seedHandover();
      await agencyMemberFactory({ agencyId: seed.agencyId, userId: seed.fromUserId });

      await expectRefused(seed, await handOver(seed), 'expert_still_on_team');
    });

    it('ineligible_expert for a teammate whose profile is not approved', async () => {
      const seed = await seedHandover();
      await db
        .update(expertProfiles)
        .set({ applicationStatus: 'draft' })
        .where(eq(expertProfiles.id, seed.toProfileId));

      await expectRefused(seed, await handOver(seed), 'ineligible_expert');
    });

    it('ineligible_expert for someone who is not a member of the agency', async () => {
      const seed = await seedHandover();
      const outsider = await userFactory();

      await expectRefused(
        seed,
        await handOver(seed, { toUserId: outsider.id }),
        'ineligible_expert'
      );
    });

    it('teammate_already_on_request when the teammate was invited separately', async () => {
      const seed = await seedHandover();
      await requestExpertRelationshipFactory({
        projectRequestId: seed.requestId,
        expertProfileId: seed.toProfileId,
      });

      const result = await handOver(seed);

      expect(result).toEqual({ outcome: 'teammate_already_on_request' });
      expect(await auditRows(seed.proposalId)).toHaveLength(0);
      const [proposal] = await db.select().from(proposals).where(eq(proposals.id, seed.proposalId));
      expect(proposal?.deletedAt).toBeNull();
    });
  });
});

async function relationshipRow(
  id: string
): Promise<typeof requestExpertRelationships.$inferSelect> {
  const [row] = await db
    .select()
    .from(requestExpertRelationships)
    .where(eq(requestExpertRelationships.id, id));
  if (row === undefined) throw new Error('relationship seed vanished');
  return row;
}
