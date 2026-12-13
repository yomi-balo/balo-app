import { describe, it, expect, vi, afterEach } from 'vitest';
import { randomUUID } from 'node:crypto';
import { and, count, eq } from 'drizzle-orm';
import { suggestCompanyNameFromEmail } from '@balo/shared/domains';
import { db } from '../client';
import {
  agencyMembers,
  auditEvents,
  calendarConnections,
  certifications,
  creditSessions,
  expertCertifications,
  expertCompetency,
  expertPayoutDetails,
  expertPayoutRecords,
  expertProfiles,
  products,
  projectRequests,
  requestExpertRelationships,
  reviews,
  supportTypes,
  users,
} from '../schema';
import {
  agencyFactory,
  agencyMemberFactory,
  caseEngagementFactory,
  companyFactory,
  creditWalletFactory,
  engagementFactory,
  expertDraftFactory,
  expertFactory,
  projectRequestFactory,
  proposalFactory,
  requestExpertRelationshipFactory,
  reviewFactory,
  userFactory,
} from '../test/factories';
import { seedApirocConnection } from '../test/helpers/seed-apiroc-connection';
import { agencyDeparturesRepository } from './agency-departures';
import { casesIndexRepository } from './cases-index';
import { expertAgencyLinkRepository } from './expert-agency-link';
import { expertApplicationDecisionsRepository } from './expert-application-decisions';
import {
  EXPERT_PROFILE_REATTACHED_ACTION,
  expertIdentityRepository,
  type AgencyLanding,
  type FindCarryTargetResult,
  type LinkedAgencyLanding,
  type ReattachProfileResult,
} from './expert-identity';
import { expressionsOfInterestRepository } from './expressions-of-interest';
import { expertsRepository } from './experts';
import { partyDomainsRepository } from './party-domains';
import { projectEngagementsRepository } from './project-engagements';
import { referenceDataRepository } from './reference-data';

/**
 * `expertIdentityRepository` against real Postgres (BAL-692): the staff snapshot, the one
 * open-proposal predicate, the Find account preview and step 1 of Carry over, including every
 * refusal and what the new account can and cannot see afterwards.
 */

afterEach(() => {
  vi.restoreAllMocks();
});

// ── Fixtures ──────────────────────────────────────────────────────

interface Dormant {
  agencyId: string;
  agencyName: string;
  domain: string;
  adminUserId: string;
  oldUserId: string;
  oldEmail: string;
  profileId: string;
  membershipId: string;
}

async function captureDomain(
  partyType: 'agency' | 'company',
  partyId: string,
  domain: string
): Promise<void> {
  const actor = await userFactory();
  const captured = await partyDomainsRepository.capture(
    { partyType, partyId, domain, actorUserId: actor.id },
    db
  );
  if (captured.outcome !== 'captured') throw new Error(`could not capture ${domain}`);
}

function uniqueDomain(prefix: string): string {
  return `${prefix}-${randomUUID().slice(0, 8)}.io`;
}

/**
 * An expert removed from an agency on the retire path (their email is on its domain), so the
 * profile is dormant and the login inactive. `beforeDeparture` runs while the profile is still
 * linked, so anything it seeds is pinned to the agency.
 */
async function seedDormant(
  opts: {
    approved?: boolean;
    beforeDeparture?: (profileId: string, agencyId: string) => Promise<void>;
  } = {}
): Promise<Dormant> {
  const agencyName = `CloudPeak ${randomUUID().slice(0, 6)}`;
  const agency = await agencyFactory({ name: agencyName });
  const admin = await userFactory({ firstName: 'Avery', lastName: 'Lim' });
  await agencyMemberFactory({ agencyId: agency.id, userId: admin.id, role: 'admin' });
  const domain = uniqueDomain('cloudpeak');
  await captureDomain('agency', agency.id, domain);

  const oldEmail = `dana-${randomUUID().slice(0, 8)}@${domain}`;
  const old = await userFactory({
    email: oldEmail,
    emailVerified: true,
    firstName: 'Dana',
    lastName: 'Okoro',
  });
  await agencyMemberFactory({
    agencyId: agency.id,
    userId: old.id,
    role: 'expert',
    joinMethod: 'domain_match',
  });
  const profile =
    opts.approved === false
      ? await expertDraftFactory({ userId: old.id })
      : await expertFactory({ userId: old.id });
  await expertsRepository.linkAgency(profile.id, agency.id);
  await db
    .update(expertProfiles)
    .set({ searchable: true, ratingAverage: '4.8', ratingCount: 3 })
    .where(eq(expertProfiles.id, profile.id));
  await opts.beforeDeparture?.(profile.id, agency.id);

  const ended = await agencyDeparturesRepository.endAgencyMembership({
    agencyId: agency.id,
    userId: old.id,
    actorUserId: admin.id,
    reason: 'removed',
    expectedRole: 'expert',
    actorExpectedRole: 'admin',
  });
  if (ended.outcome !== 'ended' || !ended.loginRetired) {
    throw new Error(`seedDormant: expected a retiring departure, got ${ended.outcome}`);
  }
  return {
    agencyId: agency.id,
    agencyName,
    domain,
    adminUserId: admin.id,
    oldUserId: old.id,
    oldEmail,
    profileId: profile.id,
    membershipId: ended.membershipId,
  };
}

/** A live, verified account on a personal (freemail) address unless told otherwise. */
async function seedTarget(
  opts: {
    email?: string;
    emailVerified?: boolean;
    status?: 'active' | 'inactive' | 'suspended';
  } = {}
): Promise<{ userId: string; email: string }> {
  const email = opts.email ?? `sam-${randomUUID().slice(0, 8)}@gmail.com`;
  const user = await userFactory({
    email,
    emailVerified: opts.emailVerified ?? true,
    status: opts.status ?? 'active',
    firstName: 'Sam',
    lastName: 'Rivera',
  });
  return { userId: user.id, email };
}

function reattach(dormant: Dormant, toUserId: string): Promise<ReattachProfileResult> {
  return expertIdentityRepository.reattachProfile({
    expertProfileId: dormant.profileId,
    toUserId,
    actorUserId: dormant.adminUserId,
    reason: 'Dana asked to move to their own account',
  });
}

function expectReattached(
  result: ReattachProfileResult
): Extract<ReattachProfileResult, { ok: true }> {
  if (!result.ok) throw new Error(`expected ok, got ${result.reason}`);
  return result;
}

function expectFound(
  result: FindCarryTargetResult
): Extract<FindCarryTargetResult, { outcome: 'found' }> {
  if (result.outcome !== 'found') throw new Error(`expected found, got ${result.outcome}`);
  return result;
}

async function readProfile(profileId: string) {
  const [row] = await db
    .select({
      userId: expertProfiles.userId,
      username: expertProfiles.username,
      agencyId: expertProfiles.agencyId,
      agencyDepartedAt: expertProfiles.agencyDepartedAt,
      searchable: expertProfiles.searchable,
      applicationStatus: expertProfiles.applicationStatus,
      approvedAt: expertProfiles.approvedAt,
      ratingAverage: expertProfiles.ratingAverage,
      ratingCount: expertProfiles.ratingCount,
    })
    .from(expertProfiles)
    .where(eq(expertProfiles.id, profileId));
  if (row === undefined) throw new Error(`no expert_profiles row for ${profileId}`);
  return row;
}

async function profileExists(profileId: string): Promise<boolean> {
  const rows = await db
    .select({ id: expertProfiles.id })
    .from(expertProfiles)
    .where(eq(expertProfiles.id, profileId));
  return rows.length > 0;
}

async function readUserStatus(userId: string): Promise<string> {
  const [row] = await db.select({ status: users.status }).from(users).where(eq(users.id, userId));
  if (row === undefined) throw new Error(`no users row for ${userId}`);
  return row.status;
}

async function reattachAudits(profileId: string) {
  return db
    .select({ actorUserId: auditEvents.actorUserId, metadata: auditEvents.metadata })
    .from(auditEvents)
    .where(
      and(
        eq(auditEvents.entityType, 'expert_profile'),
        eq(auditEvents.entityId, profileId),
        eq(auditEvents.action, EXPERT_PROFILE_REATTACHED_ACTION)
      )
    );
}

/** A relationship naming `expertProfileId` on a fresh request with `requestValues`. */
async function relationshipFor(
  expertProfileId: string,
  opts: {
    request?: Partial<typeof projectRequests.$inferInsert>;
    relationship?: Partial<typeof requestExpertRelationships.$inferInsert>;
  } = {}
) {
  const request = await projectRequestFactory(opts.request);
  return requestExpertRelationshipFactory({
    projectRequestId: request.id,
    expertProfileId,
    values: opts.relationship,
  });
}

/** Seeds a product, support type and certification, and saves them on the draft. */
async function seedExpertise(draftProfileId: string): Promise<void> {
  const vertical = await referenceDataRepository.getSalesforceVertical();
  const suffix = randomUUID().slice(0, 8);
  const [product] = await db
    .insert(products)
    .values({ verticalId: vertical.id, name: `Sales Cloud ${suffix}`, slug: `sales-${suffix}` })
    .returning({ id: products.id });
  const [support] = await db
    .insert(supportTypes)
    .values({ verticalId: vertical.id, name: `Build ${suffix}`, slug: `build-${suffix}` })
    .returning({ id: supportTypes.id });
  const [cert] = await db
    .insert(certifications)
    .values({ verticalId: vertical.id, name: `Admin ${suffix}`, slug: `admin-${suffix}` })
    .returning({ id: certifications.id });
  if (product === undefined || support === undefined || cert === undefined) {
    throw new Error('seedExpertise: reference insert failed');
  }
  await expertsRepository.syncProducts(draftProfileId, [product.id], [support.id]);
  await expertsRepository.syncCertifications(draftProfileId, [
    { certificationId: cert.id, earnedAt: '', expiresAt: '', credentialUrl: '' },
  ]);
}

/**
 * A credit session naming the profile (`POST /sessions` makes them with no engagement). With
 * `unstampedPayout`, a payout record with no payee is written for it too.
 */
async function seedCreditSession(
  expertProfileId: string,
  opts: { engagementId?: string; deleted?: boolean; unstampedPayout?: boolean } = {}
): Promise<void> {
  const { wallet, companyId } = await creditWalletFactory();
  const member = await userFactory();
  const [session] = await db
    .insert(creditSessions)
    .values({
      walletId: wallet.id,
      companyId,
      expertProfileId,
      initiatingMemberId: member.id,
      estimatedMinutes: 10,
      expertRateMinorPerHour: 12_000,
      clientRateMinorPerMinute: 250,
      expertRateMinorPerMinute: 200,
      effectiveCeilingMinor: 15_000,
      engagementId: opts.engagementId ?? null,
      deletedAt: opts.deleted === true ? new Date() : null,
    })
    .returning({ id: creditSessions.id });
  if (session === undefined) throw new Error('seedCreditSession: insert returned no row');
  if (opts.unstampedPayout !== true) return;
  await db.insert(expertPayoutRecords).values({
    sessionId: session.id,
    expertProfileId,
    companyId,
    amountMinor: 2000,
    durationMinutes: 10,
    finalizationPath: 'live_capture',
    idempotencyKey: `payout:${session.id}`,
  });
}

/**
 * The money history `unpinned_history` covers beyond engagements and payout details: a live
 * credit session with no engagement, and (on a soft-deleted session, so only the record counts)
 * an unstamped payout record.
 */
async function seedUnpinnedMoney(): Promise<Dormant[]> {
  const liveSession = await seedDormant();
  await seedCreditSession(liveSession.profileId);
  const unstampedRecord = await seedDormant();
  await seedCreditSession(unstampedRecord.profileId, { deleted: true, unstampedPayout: true });
  return [liveSession, unstampedRecord];
}

async function rowCount(
  table: typeof expertCompetency | typeof expertCertifications,
  expertProfileId: string
): Promise<number> {
  const [row] = await db
    .select({ total: count() })
    .from(table)
    .where(eq(table.expertProfileId, expertProfileId));
  return row?.total ?? 0;
}

// ── getForStaff ───────────────────────────────────────────────────

describe('expertIdentityRepository.getForStaff', () => {
  it('returns undefined for an unknown profile and for one whose owner is soft-deleted', async () => {
    expect(await expertIdentityRepository.getForStaff(randomUUID())).toBeUndefined();

    const dormant = await seedDormant();
    await db.update(users).set({ deletedAt: new Date() }).where(eq(users.id, dormant.oldUserId));
    expect(await expertIdentityRepository.getForStaff(dormant.profileId)).toBeUndefined();
  });

  it('describes a dormant profile: its departure, its live work still pinned to the agency, and no carry-over yet', async () => {
    const dormant = await seedDormant({
      beforeDeparture: async (profileId) => {
        await caseEngagementFactory({ expertProfileId: profileId });
        await engagementFactory({ expertProfileId: profileId });
        await engagementFactory({
          expertProfileId: profileId,
          projectValues: { deliveryStatus: 'completed' },
        });
      },
    });

    const snapshot = await expertIdentityRepository.getForStaff(dormant.profileId);

    expect(snapshot?.profile).toMatchObject({
      id: dormant.profileId,
      applicationStatus: 'approved',
      agencyId: null,
      agencyName: null,
      ratingAverage: 4.8,
      ratingCount: 3,
    });
    expect(snapshot?.profile.agencyDepartedAt).toBeInstanceOf(Date);
    expect(snapshot?.profile.approvedAt).toBeInstanceOf(Date);
    expect(snapshot?.owner).toMatchObject({
      userId: dormant.oldUserId,
      email: dormant.oldEmail,
      firstName: 'Dana',
      status: 'inactive',
    });
    expect(snapshot?.departure).toMatchObject({
      membershipId: dormant.membershipId,
      agencyId: dormant.agencyId,
      agencyName: dormant.agencyName,
      userId: dormant.oldUserId,
      joinMethod: 'domain_match',
      how: 'removed',
      actorUserId: dormant.adminUserId,
      actorFirstName: 'Avery',
      actorLastName: 'Lim',
      loginRetired: true,
    });
    expect(snapshot?.departure?.endedAt).toBeInstanceOf(Date);
    expect(snapshot?.liveWork).toEqual({ cases: 1, projects: 1 });
    expect(snapshot?.openProposal).toBe(false);
    expect(snapshot?.lastReattach).toBeNull();
  });

  it('reads a departure with no audit row as not retiring the login, taking how from the deleter', async () => {
    const agency = await agencyFactory();
    const member = await userFactory();
    const profile = await expertFactory({ userId: member.id });
    const left = await agencyMemberFactory({
      agencyId: agency.id,
      userId: member.id,
      deletedAt: new Date(),
      deletedByUserId: member.id,
    });
    await db
      .update(agencyMembers)
      .set({ departedExpertProfileId: profile.id })
      .where(eq(agencyMembers.id, left.id));

    const snapshot = await expertIdentityRepository.getForStaff(profile.id);

    expect(snapshot?.departure).toMatchObject({
      membershipId: left.id,
      how: 'left',
      actorUserId: member.id,
      loginRetired: false,
    });
  });

  it('reports no departure and no live work for a profile that never departed', async () => {
    const profile = await expertFactory();

    const snapshot = await expertIdentityRepository.getForStaff(profile.id);

    expect(snapshot?.departure).toBeNull();
    expect(snapshot?.liveWork).toEqual({ cases: 0, projects: 0 });
    expect(snapshot?.lastReattach).toBeNull();
  });

  it('after step 1 reads approved, agency-less and no longer departed, owned by the live target, with the carry-over recorded', async () => {
    const dormant = await seedDormant();
    const target = await seedTarget();
    const result = expectReattached(await reattach(dormant, target.userId));

    const snapshot = await expertIdentityRepository.getForStaff(dormant.profileId);

    expect(snapshot?.profile).toMatchObject({
      applicationStatus: 'approved',
      agencyId: null,
      agencyDepartedAt: null,
    });
    expect(snapshot?.owner).toMatchObject({ userId: target.userId, status: 'active' });
    expect(snapshot?.lastReattach).toMatchObject({
      fromUserId: dormant.oldUserId,
      fromEmail: dormant.oldEmail,
      toUserId: target.userId,
    });
    expect(snapshot?.lastReattach?.departureAgencyId).toEqual(expect.any(String));
    expect(snapshot?.lastReattach?.at).toBeInstanceOf(Date);
    expect(snapshot?.lastReattach?.departedAt?.toISOString()).toBe(result.departedAt.toISOString());
  });
});

// ── hasOpenProposal ───────────────────────────────────────────────

describe('expertIdentityRepository.hasOpenProposal (D4)', () => {
  it('an open expression of interest blocks', async () => {
    const profile = await expertFactory();
    const { relationship } = await relationshipFor(profile.id);
    await expressionsOfInterestRepository.submit({
      relationshipId: relationship.id,
      actorUserId: (await userFactory()).id,
      message: '<p>I have built this flow before.</p>',
    });

    expect(await expertIdentityRepository.hasOpenProposal(profile.id)).toBe(true);
  });

  it('an open proposal blocks', async () => {
    const profile = await expertFactory();
    const relationship = await relationshipFor(profile.id, {
      relationship: { status: 'proposal_submitted' },
    });
    await proposalFactory({ relationship });

    expect(await expertIdentityRepository.hasOpenProposal(profile.id)).toBe(true);
  });

  it('an invited relationship on an open request blocks, on a caller transaction too', async () => {
    const profile = await expertFactory();
    await relationshipFor(profile.id);

    expect(await expertIdentityRepository.hasOpenProposal(profile.id, db)).toBe(true);
  });

  it('a declined relationship does not block, by its status or by its timestamp alone', async () => {
    const byStatus = await expertFactory();
    await relationshipFor(byStatus.id, {
      relationship: { status: 'declined', declinedAt: new Date() },
    });
    const byTimestamp = await expertFactory();
    await relationshipFor(byTimestamp.id, {
      relationship: { status: 'eoi_submitted', declinedAt: new Date() },
    });

    expect(await expertIdentityRepository.hasOpenProposal(byStatus.id)).toBe(false);
    expect(await expertIdentityRepository.hasOpenProposal(byTimestamp.id)).toBe(false);
  });

  it('a closed request does not block', async () => {
    const profile = await expertFactory();
    await relationshipFor(profile.id, {
      request: { status: 'closed' },
      relationship: { status: 'eoi_submitted' },
    });

    expect(await expertIdentityRepository.hasOpenProposal(profile.id)).toBe(false);
  });

  it('a request at kickoff does not block, even before its engagement exists', async () => {
    const profile = await expertFactory();
    await relationshipFor(profile.id, {
      request: { status: 'kickoff_approved' },
      relationship: { status: 'accepted' },
    });

    expect(await expertIdentityRepository.hasOpenProposal(profile.id)).toBe(false);
  });

  it('a won project does not block: kickoff approved, with a project engagement from the relationship', async () => {
    const profile = await expertFactory();
    const { relationship, projectRequestId } = await relationshipFor(profile.id, {
      request: { status: 'kickoff_approved' },
      relationship: { status: 'accepted' },
    });
    await engagementFactory({
      expertProfileId: profile.id,
      projectValues: { relationshipId: relationship.id, projectRequestId },
    });

    expect(await expertIdentityRepository.hasOpenProposal(profile.id)).toBe(false);
  });

  it('a relationship a project engagement came from does not block, whatever the request status', async () => {
    const profile = await expertFactory();
    const { relationship, projectRequestId } = await relationshipFor(profile.id, {
      request: { status: 'accepted' },
      relationship: { status: 'accepted' },
    });
    await engagementFactory({
      expertProfileId: profile.id,
      projectValues: { relationshipId: relationship.id, projectRequestId },
    });

    expect(await expertIdentityRepository.hasOpenProposal(profile.id)).toBe(false);
  });

  it('a withdrawn (soft-deleted) relationship does not block, nor one on a soft-deleted request', async () => {
    const withdrawn = await expertFactory();
    await relationshipFor(withdrawn.id, {
      relationship: { status: 'eoi_submitted', deletedAt: new Date() },
    });
    const requestGone = await expertFactory();
    await relationshipFor(requestGone.id, {
      request: { deletedAt: new Date() },
      relationship: { status: 'eoi_submitted' },
    });

    expect(await expertIdentityRepository.hasOpenProposal(withdrawn.id)).toBe(false);
    expect(await expertIdentityRepository.hasOpenProposal(requestGone.id)).toBe(false);
  });
});

// ── findCarryTarget ───────────────────────────────────────────────

describe('expertIdentityRepository.findCarryTarget — refusals', () => {
  it('reports not_found for an unknown profile', async () => {
    expect(
      await expertIdentityRepository.findCarryTarget({
        expertProfileId: randomUUID(),
        email: 'sam@gmail.com',
      })
    ).toEqual({ outcome: 'not_found' });
  });

  it('refuses a profile that is not dormant or was never approved', async () => {
    const linked = await expertFactory();
    await expertsRepository.linkAgency(linked.id, (await agencyFactory()).id);
    const unapproved = await seedDormant({ approved: false });
    const target = await seedTarget();

    expect(
      await expertIdentityRepository.findCarryTarget({
        expertProfileId: linked.id,
        email: target.email,
      })
    ).toEqual({ outcome: 'profile_refused', reason: 'not_dormant' });
    expect(
      await expertIdentityRepository.findCarryTarget({
        expertProfileId: unapproved.profileId,
        email: target.email,
      })
    ).toEqual({ outcome: 'profile_refused', reason: 'not_approved' });
  });

  it('refuses a profile an open proposal still names', async () => {
    const dormant = await seedDormant();
    await relationshipFor(dormant.profileId, { relationship: { status: 'eoi_submitted' } });
    const target = await seedTarget();

    expect(
      await expertIdentityRepository.findCarryTarget({
        expertProfileId: dormant.profileId,
        email: target.email,
      })
    ).toEqual({ outcome: 'profile_refused', reason: 'open_proposal' });
  });

  it('refuses unpinned history: an engagement with no pinned agency, or a legacy payout details row', async () => {
    const unpinned = await seedDormant();
    await engagementFactory({
      expertProfileId: unpinned.profileId,
      values: { deliveringAgencyId: null },
    });
    const legacyPayout = await seedDormant();
    await db.insert(expertPayoutDetails).values({
      expertProfileId: legacyPayout.profileId,
      countryCode: 'AU',
      currency: 'AUD',
      formValues: { account_name: 'Legacy' },
    });
    const target = await seedTarget();

    for (const dormant of [unpinned, legacyPayout]) {
      expect(
        await expertIdentityRepository.findCarryTarget({
          expertProfileId: dormant.profileId,
          email: target.email,
        })
      ).toEqual({ outcome: 'profile_refused', reason: 'unpinned_history' });
    }
  });

  it('refuses unpinned money history: a live credit session with no engagement, or an unstamped payout record', async () => {
    const target = await seedTarget();

    for (const dormant of await seedUnpinnedMoney()) {
      expect(
        await expertIdentityRepository.findCarryTarget({
          expertProfileId: dormant.profileId,
          email: target.email,
        })
      ).toEqual({ outcome: 'profile_refused', reason: 'unpinned_history' });
    }
  });

  it('carries past pinned money history: a session on a pinned case, or a soft-deleted session with no record', async () => {
    const dormant = await seedDormant({
      beforeDeparture: async (profileId) => {
        const { engagement } = await caseEngagementFactory({ expertProfileId: profileId });
        await seedCreditSession(profileId, { engagementId: engagement.id, unstampedPayout: true });
      },
    });
    await seedCreditSession(dormant.profileId, { deleted: true });
    const target = await seedTarget();

    expectFound(
      await expertIdentityRepository.findCarryTarget({
        expertProfileId: dormant.profileId,
        email: target.email,
      })
    );
  });

  it('refuses a profile whose owner is suspended', async () => {
    const dormant = await seedDormant();
    await db.update(users).set({ status: 'suspended' }).where(eq(users.id, dormant.oldUserId));
    const target = await seedTarget();

    expect(
      await expertIdentityRepository.findCarryTarget({
        expertProfileId: dormant.profileId,
        email: target.email,
      })
    ).toEqual({ outcome: 'profile_refused', reason: 'owner_suspended' });
  });

  it('refuses an unknown address, the retired login itself, and a live account that is not live or not verified', async () => {
    const dormant = await seedDormant();
    const inactive = await seedTarget({ status: 'inactive' });
    const unverified = await seedTarget({ emailVerified: false });
    const find = (email: string): Promise<FindCarryTargetResult> =>
      expertIdentityRepository.findCarryTarget({ expertProfileId: dormant.profileId, email });

    expect(await find(`nobody-${randomUUID().slice(0, 8)}@gmail.com`)).toEqual({
      outcome: 'target_refused',
      reason: 'no_account',
    });
    expect(await find(dormant.oldEmail.toUpperCase())).toEqual({
      outcome: 'target_refused',
      reason: 'retired_login',
    });
    expect(await find(inactive.email)).toEqual({ outcome: 'target_refused', reason: 'not_live' });
    expect(await find(unverified.email)).toEqual({
      outcome: 'target_refused',
      reason: 'unverified',
    });
  });

  it('refuses an account that has applied, or whose draft holds a decision or a calendar connection', async () => {
    const dormant = await seedDormant();
    const submitted = await seedTarget();
    const submittedDraft = await expertDraftFactory({ userId: submitted.userId });
    await db
      .update(expertProfiles)
      .set({ applicationStatus: 'submitted', submittedAt: new Date() })
      .where(eq(expertProfiles.id, submittedDraft.id));
    const reopened = await seedTarget();
    const reopenedDraft = await expertDraftFactory({ userId: reopened.userId });
    await expertApplicationDecisionsRepository.archiveTx(db, {
      expertProfileId: reopenedDraft.id,
      decision: 'declined',
    });
    const calendared = await seedTarget();
    const calendaredDraft = await expertDraftFactory({ userId: calendared.userId });
    await seedApirocConnection({
      expertProfileId: calendaredDraft.id,
      provider: 'google',
      endUserAccountId: `eua_${calendaredDraft.id}`,
    });

    for (const target of [submitted, reopened, calendared]) {
      expect(
        await expertIdentityRepository.findCarryTarget({
          expertProfileId: dormant.profileId,
          email: target.email,
        })
      ).toEqual({ outcome: 'target_refused', reason: 'applied' });
    }
  });

  it('refuses an account that would land back in the departed agency, by domain or by membership', async () => {
    const dormant = await seedDormant();
    const onDomain = await seedTarget({
      email: `sam-${randomUUID().slice(0, 8)}@${dormant.domain}`,
    });
    const member = await seedTarget();
    await agencyMemberFactory({ agencyId: dormant.agencyId, userId: member.userId });

    for (const target of [onDomain, member]) {
      expect(
        await expertIdentityRepository.findCarryTarget({
          expertProfileId: dormant.profileId,
          email: target.email,
        })
      ).toEqual({ outcome: 'target_refused', reason: 'same_agency' });
    }
  });
});

describe('expertIdentityRepository.findCarryTarget — where step 2 would land', () => {
  it('finds the account case-insensitively and lands a personal address solo, writing nothing', async () => {
    const dormant = await seedDormant();
    const target = await seedTarget();
    const draft = await expertDraftFactory({ userId: target.userId });

    const found = expectFound(
      await expertIdentityRepository.findCarryTarget({
        expertProfileId: dormant.profileId,
        email: target.email.toUpperCase(),
      })
    );

    expect(found.target).toMatchObject({
      userId: target.userId,
      email: target.email,
      firstName: 'Sam',
      lastName: 'Rivera',
    });
    expect(found.target.signedUpAt).toBeInstanceOf(Date);
    expect(found.draftWillBeDiscarded).toBe(true);
    expect(found.landing).toEqual({ kind: 'solo', why: 'personal' });
    expect(await profileExists(draft.id)).toBe(true);
    expect((await readProfile(dormant.profileId)).userId).toBe(dormant.oldUserId);
  });

  it("lands an address on a client company's domain solo, as company_domain", async () => {
    const dormant = await seedDormant();
    const domain = uniqueDomain('northwind');
    await captureDomain('company', (await companyFactory()).id, domain);
    const target = await seedTarget({ email: `sam@${domain}` });

    const found = expectFound(
      await expertIdentityRepository.findCarryTarget({
        expertProfileId: dormant.profileId,
        email: target.email,
      })
    );

    expect(found.draftWillBeDiscarded).toBe(false);
    expect(found.landing).toEqual({ kind: 'solo', why: 'company_domain' });
  });

  it("joins another agency that owns the address's domain", async () => {
    const dormant = await seedDormant();
    const other = await agencyFactory({ name: 'Summit Partners' });
    const domain = uniqueDomain('summit');
    await captureDomain('agency', other.id, domain);
    const target = await seedTarget({ email: `sam@${domain}` });

    const found = expectFound(
      await expertIdentityRepository.findCarryTarget({
        expertProfileId: dormant.profileId,
        email: target.email,
      })
    );

    expect(found.landing).toEqual({
      kind: 'join',
      agencyName: 'Summit Partners',
      existingMembership: false,
    });
  });

  it('provisions an agency for an unowned corporate domain, naming the domain', async () => {
    const dormant = await seedDormant();
    const domain = uniqueDomain('fresh-consulting');
    const target = await seedTarget({ email: `sam@${domain}` });

    const found = expectFound(
      await expertIdentityRepository.findCarryTarget({
        expertProfileId: dormant.profileId,
        email: target.email,
      })
    );

    expect(found.landing).toEqual({
      kind: 'provision',
      agencyName: suggestCompanyNameFromEmail(target.email),
      domain,
    });
  });

  it("lands in the account's existing agency: solo when it is the only member, else as a join", async () => {
    const dormant = await seedDormant();
    const soloTarget = await seedTarget();
    const ownAgency = await agencyFactory();
    await agencyMemberFactory({ agencyId: ownAgency.id, userId: soloTarget.userId, role: 'owner' });
    const teamTarget = await seedTarget();
    const team = await agencyFactory({ name: 'Harbour Digital' });
    await agencyMemberFactory({ agencyId: team.id, userId: teamTarget.userId });
    await agencyMemberFactory({
      agencyId: team.id,
      userId: (await userFactory()).id,
      role: 'owner',
    });
    const find = async (email: string) =>
      expectFound(
        await expertIdentityRepository.findCarryTarget({
          expertProfileId: dormant.profileId,
          email,
        })
      ).landing;

    expect(await find(soloTarget.email)).toEqual({ kind: 'solo', why: 'existing' });
    expect(await find(teamTarget.email)).toEqual({
      kind: 'join',
      agencyName: 'Harbour Digital',
      existingMembership: true,
    });
  });
});

// ── reattachProfile ───────────────────────────────────────────────

describe('expertIdentityRepository.reattachProfile — the move', () => {
  it('moves the profile with its username, approval, ratings and reviews; not searchable; the old login stays retired, also after step 2', async () => {
    let reviewId = '';
    const dormant = await seedDormant({
      beforeDeparture: async (profileId) => {
        const { review } = await reviewFactory({
          engagement: await engagementFactory({ expertProfileId: profileId }),
        });
        reviewId = review.id;
      },
    });
    const before = await readProfile(dormant.profileId);
    const target = await seedTarget();

    const result = expectReattached(await reattach(dormant, target.userId));

    expect(result.fromUserId).toBe(dormant.oldUserId);
    expect(result.departedAt.toISOString()).toBe(before.agencyDepartedAt?.toISOString());
    expect(result.target).toEqual({
      email: target.email,
      emailVerified: true,
      firstName: 'Sam',
      lastName: 'Rivera',
    });
    const after = await readProfile(dormant.profileId);
    expect(after).toMatchObject({
      userId: target.userId,
      username: before.username,
      applicationStatus: 'approved',
      ratingAverage: before.ratingAverage,
      ratingCount: before.ratingCount,
      searchable: false,
      agencyId: null,
      agencyDepartedAt: null,
    });
    expect(after.approvedAt?.toISOString()).toBe(before.approvedAt?.toISOString());
    const [review] = await db
      .select({ expertProfileId: reviews.expertProfileId })
      .from(reviews)
      .where(eq(reviews.id, reviewId));
    expect(review?.expertProfileId).toBe(dormant.profileId);
    expect(await readUserStatus(dormant.oldUserId)).toBe('inactive');

    const linked = await expertAgencyLinkRepository.link({
      userId: target.userId,
      email: target.email,
      emailVerified: true,
      firstName: 'Sam',
      lastName: 'Rivera',
      expertProfileId: dormant.profileId,
    });
    expect(linked.outcome).toBe('solo');
    expect((await readProfile(dormant.profileId)).agencyId).toBe(linked.agencyId);
    expect(await readUserStatus(dormant.oldUserId)).toBe('inactive');
  });

  it('records exactly one audit row naming the actor, the reason and both accounts; step 2 adds none', async () => {
    const dormant = await seedDormant();
    const target = await seedTarget();

    const result = expectReattached(await reattach(dormant, target.userId));
    await expertAgencyLinkRepository.link({
      userId: target.userId,
      email: target.email,
      emailVerified: true,
      firstName: 'Sam',
      lastName: 'Rivera',
      expertProfileId: dormant.profileId,
    });

    const audits = await reattachAudits(dormant.profileId);
    expect(audits).toHaveLength(1);
    expect(audits[0]?.actorUserId).toBe(dormant.adminUserId);
    expect(audits[0]?.metadata).toEqual({
      fromUserId: dormant.oldUserId,
      toUserId: target.userId,
      reason: 'Dana asked to move to their own account',
      departedAt: result.departedAt.toISOString(),
      departureAgencyId: dormant.agencyId,
      discardedDraftProfileId: null,
    });
  });

  it("leaves the old agency's cases and projects out of the new account's lists", async () => {
    const openCaseIds = async (expertProfileId: string, viewerUserId: string): Promise<string[]> =>
      (
        await casesIndexRepository.listOpenCases(
          { side: 'expert', expertProfileId, viewerUserId },
          { limit: 24 }
        )
      ).rows.map((row) => row.engagementId);
    const projectIds = async (expertProfileId: string): Promise<string[]> =>
      (await projectEngagementsRepository.listPortfolio({ expertProfileId })).map((row) => row.id);
    let caseId = '';
    let projectId = '';
    const dormant = await seedDormant({
      beforeDeparture: async (profileId, agencyId) => {
        caseId = (await caseEngagementFactory({ expertProfileId: profileId })).engagement.id;
        const project = await engagementFactory({ expertProfileId: profileId });
        projectId = project.engagement.id;
        expect(project.engagement.deliveringAgencyId).toBe(agencyId);
        // While the expert stands in the agency, both lists show the pinned work.
        const owner = await expertsRepository.findUserIdByProfileId(profileId);
        expect(await openCaseIds(profileId, owner?.user.id ?? '')).toContain(caseId);
        expect(await projectIds(profileId)).toContain(projectId);
      },
    });
    const target = await seedTarget();

    expectReattached(await reattach(dormant, target.userId));
    await expertAgencyLinkRepository.link({
      userId: target.userId,
      email: target.email,
      emailVerified: true,
      firstName: 'Sam',
      lastName: 'Rivera',
      expertProfileId: dormant.profileId,
    });

    expect(await openCaseIds(dormant.profileId, target.userId)).not.toContain(caseId);
    expect(await projectIds(dormant.profileId)).not.toContain(projectId);
  });

  it("discards the account's plain draft, its expertise and certifications included, then moves", async () => {
    const dormant = await seedDormant();
    const target = await seedTarget();
    const draft = await expertDraftFactory({ userId: target.userId });
    await seedExpertise(draft.id);
    expect(await rowCount(expertCompetency, draft.id)).toBe(1);
    expect(await rowCount(expertCertifications, draft.id)).toBe(1);

    expectReattached(await reattach(dormant, target.userId));

    expect(await profileExists(draft.id)).toBe(false);
    expect(await rowCount(expertCompetency, draft.id)).toBe(0);
    expect(await rowCount(expertCertifications, draft.id)).toBe(0);
    expect((await readProfile(dormant.profileId)).userId).toBe(target.userId);
    const [audit] = await reattachAudits(dormant.profileId);
    expect(audit?.metadata).toMatchObject({ discardedDraftProfileId: draft.id });
  });
});

describe('expertIdentityRepository.reattachProfile — refusals write nothing', () => {
  async function expectUnmoved(dormant: Dormant): Promise<void> {
    const profile = await readProfile(dormant.profileId);
    expect(profile.userId).toBe(dormant.oldUserId);
    expect(profile.agencyDepartedAt).toBeInstanceOf(Date);
    expect(await reattachAudits(dormant.profileId)).toHaveLength(0);
  }

  it('refuses a target that has applied, or whose draft holds a decision or a calendar connection', async () => {
    const dormant = await seedDormant();
    const submitted = await seedTarget();
    const submittedDraft = await expertDraftFactory({ userId: submitted.userId });
    await db
      .update(expertProfiles)
      .set({ applicationStatus: 'submitted', submittedAt: new Date() })
      .where(eq(expertProfiles.id, submittedDraft.id));
    const reopened = await seedTarget();
    const reopenedDraft = await expertDraftFactory({ userId: reopened.userId });
    await expertApplicationDecisionsRepository.archiveTx(db, {
      expertProfileId: reopenedDraft.id,
      decision: 'declined',
    });
    const calendared = await seedTarget();
    const calendaredDraft = await expertDraftFactory({ userId: calendared.userId });
    await seedApirocConnection({
      expertProfileId: calendaredDraft.id,
      provider: 'google',
      endUserAccountId: `eua_${calendaredDraft.id}`,
    });

    for (const target of [submitted, reopened, calendared]) {
      expect(await reattach(dormant, target.userId)).toEqual({ ok: false, reason: 'applied' });
    }
    for (const draftId of [submittedDraft.id, reopenedDraft.id, calendaredDraft.id]) {
      expect(await profileExists(draftId)).toBe(true);
    }
    await expectUnmoved(dormant);
  });

  it('refuses a never-approved profile', async () => {
    const dormant = await seedDormant({ approved: false });
    const target = await seedTarget();

    expect(await reattach(dormant, target.userId)).toEqual({ ok: false, reason: 'not_approved' });
    await expectUnmoved(dormant);
  });

  it('refuses while an open expression of interest names the profile', async () => {
    const dormant = await seedDormant();
    const { relationship } = await relationshipFor(dormant.profileId);
    await expressionsOfInterestRepository.submit({
      relationshipId: relationship.id,
      actorUserId: dormant.adminUserId,
      message: '<p>Interested.</p>',
    });
    const target = await seedTarget();

    expect(await reattach(dormant, target.userId)).toEqual({ ok: false, reason: 'open_proposal' });
    await expectUnmoved(dormant);
  });

  it('refuses unpinned history: an engagement with no pinned agency, or a legacy payout details row', async () => {
    const unpinned = await seedDormant();
    await caseEngagementFactory({
      expertProfileId: unpinned.profileId,
      values: { deliveringAgencyId: null },
    });
    const legacyPayout = await seedDormant();
    await db.insert(expertPayoutDetails).values({
      expertProfileId: legacyPayout.profileId,
      countryCode: 'AU',
      currency: 'AUD',
      formValues: { account_name: 'Legacy' },
    });
    const target = await seedTarget();

    for (const dormant of [unpinned, legacyPayout]) {
      expect(await reattach(dormant, target.userId)).toEqual({
        ok: false,
        reason: 'unpinned_history',
      });
      await expectUnmoved(dormant);
    }
  });

  it('refuses unpinned money history: a live credit session with no engagement, or an unstamped payout record', async () => {
    const target = await seedTarget();

    for (const dormant of await seedUnpinnedMoney()) {
      expect(await reattach(dormant, target.userId)).toEqual({
        ok: false,
        reason: 'unpinned_history',
      });
      await expectUnmoved(dormant);
    }
  });

  it('refuses a profile whose owner is suspended, and leaves the suspension alone', async () => {
    const dormant = await seedDormant();
    await db.update(users).set({ status: 'suspended' }).where(eq(users.id, dormant.oldUserId));
    const target = await seedTarget();

    expect(await reattach(dormant, target.userId)).toEqual({
      ok: false,
      reason: 'owner_suspended',
    });
    await expectUnmoved(dormant);
    expect(await readUserStatus(dormant.oldUserId)).toBe('suspended');
  });

  it('refuses a target that joined the departed agency after Find account, decided after the lock', async () => {
    const dormant = await seedDormant();
    const target = await seedTarget();
    expect(
      expectFound(
        await expertIdentityRepository.findCarryTarget({
          expertProfileId: dormant.profileId,
          email: target.email,
        })
      ).landing
    ).toEqual({ kind: 'solo', why: 'personal' });
    // The membership commits after every read taken before the write's transaction began.
    const transaction = db.transaction.bind(db);
    vi.spyOn(db, 'transaction').mockImplementationOnce(async (run, config) => {
      await agencyMemberFactory({ agencyId: dormant.agencyId, userId: target.userId });
      return transaction(run, config);
    });

    expect(await reattach(dormant, target.userId)).toEqual({ ok: false, reason: 'same_agency' });
    await expectUnmoved(dormant);
  });

  it('refuses while a calendar connection is still on the profile, and moves once it is gone', async () => {
    const dormant = await seedDormant();
    const connection = await seedApirocConnection({
      expertProfileId: dormant.profileId,
      provider: 'google',
      endUserAccountId: `eua_${dormant.profileId}`,
    });
    const target = await seedTarget();

    expect(await reattach(dormant, target.userId)).toEqual({
      ok: false,
      reason: 'calendar_connected',
    });
    await expectUnmoved(dormant);

    await db
      .update(calendarConnections)
      .set({ deletedAt: new Date() })
      .where(eq(calendarConnections.id, connection.id));
    expectReattached(await reattach(dormant, target.userId));
  });

  it('refuses a target that would rejoin the departed agency', async () => {
    const dormant = await seedDormant();
    const target = await seedTarget({ email: `sam-${randomUUID().slice(0, 8)}@${dormant.domain}` });

    expect(await reattach(dormant, target.userId)).toEqual({ ok: false, reason: 'same_agency' });
    await expectUnmoved(dormant);
  });

  it('refuses an unknown, retired, not-live or unverified target, and an unknown profile', async () => {
    const dormant = await seedDormant();
    const inactive = await seedTarget({ status: 'inactive' });
    const unverified = await seedTarget({ emailVerified: false });
    const live = await seedTarget();

    expect(await reattach(dormant, randomUUID())).toEqual({ ok: false, reason: 'no_account' });
    expect(await reattach(dormant, dormant.oldUserId)).toEqual({
      ok: false,
      reason: 'retired_login',
    });
    expect(await reattach(dormant, inactive.userId)).toEqual({ ok: false, reason: 'not_live' });
    expect(await reattach(dormant, unverified.userId)).toEqual({
      ok: false,
      reason: 'unverified',
    });
    expect(
      await expertIdentityRepository.reattachProfile({
        expertProfileId: randomUUID(),
        toUserId: live.userId,
        actorUserId: dormant.adminUserId,
        reason: 'test',
      })
    ).toEqual({ ok: false, reason: 'not_found' });
    await expectUnmoved(dormant);
  });

  it('refuses a second carry-over of the same profile as not dormant', async () => {
    const dormant = await seedDormant();
    const first = await seedTarget();
    const second = await seedTarget();

    expectReattached(await reattach(dormant, first.userId));

    expect(await reattach(dormant, second.userId)).toEqual({ ok: false, reason: 'not_dormant' });
    expect((await readProfile(dormant.profileId)).userId).toBe(first.userId);
    expect(await reattachAudits(dormant.profileId)).toHaveLength(1);
  });
});

// ── landingFromLinkResult ─────────────────────────────────────────

describe('expertIdentityRepository.landingFromLinkResult agrees with the Find account preview', () => {
  /** Find account, step 1, step 2, then the post-link landing, for one fresh dormant profile. */
  async function previewThenCarry(target: {
    userId: string;
    email: string;
  }): Promise<{ previewed: AgencyLanding; linked: LinkedAgencyLanding }> {
    const dormant = await seedDormant();
    const previewed = expectFound(
      await expertIdentityRepository.findCarryTarget({
        expertProfileId: dormant.profileId,
        email: target.email,
      })
    ).landing;
    expectReattached(await reattach(dormant, target.userId));
    const owner = { email: target.email, emailVerified: true };
    const result = await expertAgencyLinkRepository.link({
      userId: target.userId,
      ...owner,
      firstName: 'Sam',
      lastName: 'Rivera',
      expertProfileId: dormant.profileId,
    });
    return {
      previewed,
      linked: await expertIdentityRepository.landingFromLinkResult(result, owner),
    };
  }

  it("an existing agency of one: solo 'existing' both times, though link reports a join", async () => {
    const target = await seedTarget();
    const own = await agencyFactory();
    await agencyMemberFactory({ agencyId: own.id, userId: target.userId, role: 'owner' });

    const { previewed, linked } = await previewThenCarry(target);

    expect(previewed).toEqual({ kind: 'solo', why: 'existing' });
    expect(linked).toEqual({ landing: previewed, kind: 'solo' });
  });

  it('an existing team membership: a join of that team both times', async () => {
    const target = await seedTarget();
    const team = await agencyFactory({ name: 'Harbour Digital' });
    await agencyMemberFactory({ agencyId: team.id, userId: target.userId });
    await agencyMemberFactory({ agencyId: team.id, userId: (await userFactory()).id });

    const { previewed, linked } = await previewThenCarry(target);

    expect(previewed).toEqual({
      kind: 'join',
      agencyName: 'Harbour Digital',
      existingMembership: true,
    });
    expect(linked).toEqual({ landing: previewed, kind: 'joined' });
  });

  it("a real join of the agency that owns the address's domain, even as its first member", async () => {
    const other = await agencyFactory({ name: 'Summit Partners' });
    const domain = uniqueDomain('summit');
    await captureDomain('agency', other.id, domain);

    const { previewed, linked } = await previewThenCarry(
      await seedTarget({ email: `sam@${domain}` })
    );

    expect(previewed).toEqual({
      kind: 'join',
      agencyName: 'Summit Partners',
      existingMembership: false,
    });
    expect(linked).toEqual({ landing: previewed, kind: 'joined' });
  });

  it('a provision for an unowned corporate domain', async () => {
    const domain = uniqueDomain('fresh-consulting');

    const { previewed, linked } = await previewThenCarry(
      await seedTarget({ email: `sam@${domain}` })
    );

    expect(previewed).toMatchObject({ kind: 'provision', domain });
    expect(linked).toEqual({ landing: previewed, kind: 'provisioned' });
  });

  it("solo for a personal address and for a client company's domain, each with its reason", async () => {
    const domain = uniqueDomain('northwind');
    await captureDomain('company', (await companyFactory()).id, domain);

    const personal = await previewThenCarry(await seedTarget());
    const company = await previewThenCarry(await seedTarget({ email: `sam@${domain}` }));

    expect(personal.linked).toEqual({ landing: { kind: 'solo', why: 'personal' }, kind: 'solo' });
    expect(personal.linked.landing).toEqual(personal.previewed);
    expect(company.linked).toEqual({
      landing: { kind: 'solo', why: 'company_domain' },
      kind: 'solo',
    });
    expect(company.linked.landing).toEqual(company.previewed);
  });

  it('a repeat of the step reads the linked agency as it stands', async () => {
    const soloAgency = await agencyFactory();
    await agencyMemberFactory({
      agencyId: soloAgency.id,
      userId: (await userFactory()).id,
      role: 'owner',
    });
    const team = await agencyFactory({ name: 'Harbour Digital' });
    await agencyMemberFactory({ agencyId: team.id, userId: (await userFactory()).id });
    await agencyMemberFactory({ agencyId: team.id, userId: (await userFactory()).id });
    const owner = { email: 'sam@gmail.com', emailVerified: true };
    const repeat = (agencyId: string): Promise<LinkedAgencyLanding> =>
      expertIdentityRepository.landingFromLinkResult(
        { outcome: 'already_linked', agencyId, fresh: false },
        owner
      );

    expect(await repeat(soloAgency.id)).toEqual({
      landing: { kind: 'solo', why: 'existing' },
      kind: 'solo',
    });
    expect(await repeat(team.id)).toEqual({
      landing: { kind: 'join', agencyName: 'Harbour Digital', existingMembership: true },
      kind: 'joined',
    });
    await expect(repeat(randomUUID())).rejects.toThrow('missing agency');
  });
});
