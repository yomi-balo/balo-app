import { describe, it, expect } from 'vitest';
import { randomUUID } from 'node:crypto';
import { and, eq, isNull } from 'drizzle-orm';
import { CAPABILITIES } from '@balo/shared/authz';
import { db } from '../client';
import {
  agencies,
  agencyMembers,
  expertProfiles,
  partyDomains,
  auditEvents,
  users,
  verticals,
} from '../schema';
import {
  userFactory,
  agencyFactory,
  agencyMemberFactory,
  expertDraftFactory,
  expertFactory,
} from '../test/factories';
import { agenciesRepository, AgencyDomainCaptureConflictError } from './agencies';
import { ExpertAgencyAlreadyLinkedError, expertsRepository } from './experts';
import { partyDomainsRepository } from './party-domains';
import { partyMembershipsRepository } from './party-memberships';

/**
 * Integration tests for agenciesRepository (BAL-356 / ADR-1034). Uses the in-harness
 * `db` (per-test transaction, auto-rolled-back). Repo methods self-wrap
 * `db.transaction` → SAVEPOINTs inside the outer test tx, so a `provision`
 * capture-conflict throw rolls back its own savepoint while the outer test tx
 * survives (rollback-isolation assertions rely on this).
 */

async function auditRowsForEntity(entityId: string): Promise<(typeof auditEvents.$inferSelect)[]> {
  return db.select().from(auditEvents).where(eq(auditEvents.entityId, entityId));
}

async function liveOwnerRows(agencyId: string): Promise<(typeof agencyMembers.$inferSelect)[]> {
  return db
    .select()
    .from(agencyMembers)
    .where(
      and(
        eq(agencyMembers.agencyId, agencyId),
        eq(agencyMembers.role, 'owner'),
        isNull(agencyMembers.deletedAt)
      )
    );
}

// ── getSummaryById ──────────────────────────────────────────────────

describe('agenciesRepository.getSummaryById', () => {
  it('returns id/name and counts only LIVE members', async () => {
    const agency = await agencyFactory({ name: 'Acme Consulting' });
    const u1 = await userFactory();
    const u2 = await userFactory();
    const u3 = await userFactory();
    await agencyMemberFactory({ agencyId: agency.id, userId: u1.id, role: 'owner' });
    await agencyMemberFactory({ agencyId: agency.id, userId: u2.id, role: 'expert' });
    // Soft-removed — must NOT be counted.
    await agencyMemberFactory({
      agencyId: agency.id,
      userId: u3.id,
      role: 'expert',
      deletedAt: new Date(),
      deletedByUserId: u1.id,
    });

    const summary = await agenciesRepository.getSummaryById(agency.id);
    expect(summary).toEqual({ id: agency.id, name: 'Acme Consulting', memberCount: 2 });
  });

  it('returns memberCount 0 for an agency with no members', async () => {
    const agency = await agencyFactory();
    const summary = await agenciesRepository.getSummaryById(agency.id);
    expect(summary).toEqual({ id: agency.id, name: agency.name, memberCount: 0 });
  });

  it('returns undefined for an absent agency', async () => {
    await expect(agenciesRepository.getSummaryById(randomUUID())).resolves.toBeUndefined();
  });
});

// ── joinExisting ────────────────────────────────────────────────────

describe('agenciesRepository.joinExisting', () => {
  it('joins fresh: expert membership (role expert, domain_match) + links agencyId + audit', async () => {
    const user = await userFactory();
    const draft = await expertDraftFactory({ userId: user.id });
    const agency = await agencyFactory();

    const result = await agenciesRepository.joinExisting({
      agencyId: agency.id,
      userId: user.id,
      expertProfileId: draft.id,
      actorUserId: user.id,
    });

    expect(result.outcome).toBe('joined');
    expect(result.agencyId).toBe(agency.id);

    const [membership] = await db
      .select()
      .from(agencyMembers)
      .where(and(eq(agencyMembers.agencyId, agency.id), eq(agencyMembers.userId, user.id)));
    if (membership === undefined) throw new Error('expected an agency membership');
    expect(membership.role).toBe('expert');
    expect(membership.joinMethod).toBe('domain_match');
    expect(membership.deletedAt).toBeNull();
    expect(membership.id).toBe(result.membershipId);

    const linked = await expertsRepository.findProfileById(draft.id);
    expect(linked?.agencyId).toBe(agency.id);

    const audits = await auditRowsForEntity(result.membershipId);
    expect(audits.map((a) => a.action)).toContain('party_membership.domain_joined');
  });

  it('is idempotent — already_member when a live membership exists, still links agencyId, no double audit', async () => {
    const user = await userFactory();
    const draft = await expertDraftFactory({ userId: user.id });
    const agency = await agencyFactory();
    const existing = await agencyMemberFactory({
      agencyId: agency.id,
      userId: user.id,
      role: 'expert',
      joinMethod: 'personal_workspace',
    });

    const result = await agenciesRepository.joinExisting({
      agencyId: agency.id,
      userId: user.id,
      expertProfileId: draft.id,
      actorUserId: user.id,
    });

    expect(result.outcome).toBe('already_member');
    expect(result.membershipId).toBe(existing.id);

    const linked = await expertsRepository.findProfileById(draft.id);
    expect(linked?.agencyId).toBe(agency.id);

    // No domain_joined audit was written (the membership already existed).
    const audits = await auditRowsForEntity(existing.id);
    expect(audits).toHaveLength(0);
  });
});

// ── provision ───────────────────────────────────────────────────────

describe('agenciesRepository.provision', () => {
  it('creates an owner agency, captures the domain, links agencyId + audits', async () => {
    const user = await userFactory();
    const draft = await expertDraftFactory({ userId: user.id });

    const result = await agenciesRepository.provision({
      name: 'Provision Corp',
      domain: 'provision-corp.com',
      userId: user.id,
      expertProfileId: draft.id,
      actorUserId: user.id,
    });

    // Owner membership: role owner, joinMethod owner, live.
    const owners = await liveOwnerRows(result.agencyId);
    expect(owners).toHaveLength(1);
    expect(owners[0]?.userId).toBe(user.id);
    expect(owners[0]?.joinMethod).toBe('owner');
    expect(owners[0]?.id).toBe(result.ownerMembershipId);

    // party_domains row: partyType agency, source auto_captured.
    const owner = await partyDomainsRepository.findActiveByDomain('provision-corp.com');
    expect(owner?.partyType).toBe('agency');
    expect(owner?.partyId).toBe(result.agencyId);
    expect(owner?.source).toBe('auto_captured');

    // Expert profile linked.
    const linked = await expertsRepository.findProfileById(draft.id);
    expect(linked?.agencyId).toBe(result.agencyId);

    // Audits: agency.created (entityId = agencyId) + party_domain.captured.
    const agencyAudits = await auditRowsForEntity(result.agencyId);
    expect(agencyAudits.map((a) => a.action)).toContain('agency.created');
    if (owner === undefined) throw new Error('expected a captured domain');
    const domainAudits = await auditRowsForEntity(owner.id);
    expect(domainAudits.map((a) => a.action)).toContain('party_domain.captured');
  });

  it('throws AgencyDomainCaptureConflictError and rolls back the whole tx when the domain is already owned', async () => {
    const provisionUser = await userFactory();
    const draft = await expertDraftFactory({ userId: provisionUser.id });

    // A DIFFERENT agency already owns the contested domain.
    const rivalAgency = await agencyFactory();
    const rivalUser = await userFactory();
    const preCapture = await partyDomainsRepository.capture(
      {
        partyType: 'agency',
        partyId: rivalAgency.id,
        domain: 'contested-domain.com',
        actorUserId: rivalUser.id,
        source: 'auto_captured',
      },
      db
    );
    expect(preCapture.outcome).toBe('captured');

    await expect(
      agenciesRepository.provision({
        name: 'Contested Co',
        domain: 'contested-domain.com',
        userId: provisionUser.id,
        expertProfileId: draft.id,
        actorUserId: provisionUser.id,
      })
    ).rejects.toBeInstanceOf(AgencyDomainCaptureConflictError);

    // Rollback: no owner membership for the provisioning user anywhere.
    const strandedOwner = await db
      .select()
      .from(agencyMembers)
      .where(
        and(
          eq(agencyMembers.userId, provisionUser.id),
          eq(agencyMembers.role, 'owner'),
          isNull(agencyMembers.deletedAt)
        )
      );
    expect(strandedOwner).toHaveLength(0);

    // Rollback: the draft was never linked.
    const profile = await expertsRepository.findProfileById(draft.id);
    expect(profile?.agencyId).toBeNull();

    // The domain is still owned by the rival (no new capture persisted).
    const stillOwner = await partyDomainsRepository.findActiveByDomain('contested-domain.com');
    expect(stillOwner?.partyId).toBe(rivalAgency.id);
  });
});

// ── provisionSolo ───────────────────────────────────────────────────

describe('agenciesRepository.provisionSolo', () => {
  it('creates an owner agency and links agencyId WITHOUT capturing a domain', async () => {
    const user = await userFactory();
    const draft = await expertDraftFactory({ userId: user.id });

    const result = await agenciesRepository.provisionSolo({
      name: 'Independent Expert',
      userId: user.id,
      expertProfileId: draft.id,
      actorUserId: user.id,
    });

    const owners = await liveOwnerRows(result.agencyId);
    expect(owners).toHaveLength(1);
    expect(owners[0]?.userId).toBe(user.id);
    expect(owners[0]?.joinMethod).toBe('owner');

    // NO party_domains row for a solo agency.
    const domainRows = await db
      .select()
      .from(partyDomains)
      .where(eq(partyDomains.partyId, result.agencyId));
    expect(domainRows).toHaveLength(0);

    const linked = await expertsRepository.findProfileById(draft.id);
    expect(linked?.agencyId).toBe(result.agencyId);

    const audits = await auditRowsForEntity(result.agencyId);
    expect(audits.map((a) => a.action)).toContain('agency.created');
  });

  it('refuses a profile that already links another agency and creates nothing', async () => {
    const user = await userFactory();
    const draft = await expertDraftFactory({ userId: user.id });
    const existing = await agencyFactory();
    await expertsRepository.linkAgency(draft.id, existing.id);
    const before = await db.select({ id: agencies.id }).from(agencies);

    await expect(
      agenciesRepository.provisionSolo({
        name: 'Independent Expert',
        userId: user.id,
        expertProfileId: draft.id,
        actorUserId: user.id,
      })
    ).rejects.toBeInstanceOf(ExpertAgencyAlreadyLinkedError);

    expect(await db.select({ id: agencies.id }).from(agencies)).toHaveLength(before.length);
    expect((await expertsRepository.findProfileById(draft.id))?.agencyId).toBe(existing.id);
  });

  it('replacesAgencyId repoints the profile off the replaced agency', async () => {
    const user = await userFactory();
    const draft = await expertDraftFactory({ userId: user.id });
    const left = await agencyFactory();
    await expertsRepository.linkAgency(draft.id, left.id);

    const result = await agenciesRepository.provisionSolo({
      name: 'Independent Expert',
      userId: user.id,
      expertProfileId: draft.id,
      actorUserId: user.id,
      replacesAgencyId: left.id,
    });

    expect(result.agencyId).not.toBe(left.id);
    expect((await expertsRepository.findProfileById(draft.id))?.agencyId).toBe(result.agencyId);
    expect(await liveOwnerRows(result.agencyId)).toHaveLength(1);
  });

  it('replacesAgencyId throws and rolls back when the profile no longer links that agency', async () => {
    const user = await userFactory();
    const draft = await expertDraftFactory({ userId: user.id });
    const linked = await agencyFactory();
    const stale = await agencyFactory();
    await expertsRepository.linkAgency(draft.id, linked.id);
    const before = await db.select({ id: agencies.id }).from(agencies);

    await expect(
      agenciesRepository.provisionSolo({
        name: 'Independent Expert',
        userId: user.id,
        expertProfileId: draft.id,
        actorUserId: user.id,
        replacesAgencyId: stale.id,
      })
    ).rejects.toThrow(/no longer links agency/);

    expect(await db.select({ id: agencies.id }).from(agencies)).toHaveLength(before.length);
    expect((await expertsRepository.findProfileById(draft.id))?.agencyId).toBe(linked.id);
  });

  it("with exec it runs on the caller's transaction and rolls back with it", async () => {
    const user = await userFactory();
    const draft = await expertDraftFactory({ userId: user.id });
    const left = await agencyFactory();
    await expertsRepository.linkAgency(draft.id, left.id);
    let createdId: string | undefined;

    await expect(
      db.transaction(async (tx) => {
        const created = await agenciesRepository.provisionSolo(
          {
            name: 'Independent Expert',
            userId: user.id,
            expertProfileId: draft.id,
            actorUserId: user.id,
            replacesAgencyId: left.id,
          },
          tx
        );
        createdId = created.agencyId;
        throw new Error('force rollback');
      })
    ).rejects.toThrow('force rollback');

    if (createdId === undefined) throw new Error('expected provisionSolo to run');
    expect(await db.select().from(agencies).where(eq(agencies.id, createdId))).toEqual([]);
    expect((await expertsRepository.findProfileById(draft.id))?.agencyId).toBe(left.id);
  });
});

// ── agency_owner_unique_idx ─────────────────────────────────────────

describe('agency_owner_unique_idx', () => {
  it('rejects a second live owner for the same agency', async () => {
    const agency = await agencyFactory();
    const owner1 = await userFactory();
    const owner2 = await userFactory();
    await agencyMemberFactory({
      agencyId: agency.id,
      userId: owner1.id,
      role: 'owner',
      joinMethod: 'owner',
    });

    // Wrapped in a SAVEPOINT (nested tx) so the unique violation rolls back only
    // this insert, leaving the outer test transaction usable.
    await expect(
      db.transaction((tx) =>
        tx.insert(agencyMembers).values({
          agencyId: agency.id,
          userId: owner2.id,
          role: 'owner',
          joinMethod: 'owner',
        })
      )
    ).rejects.toThrow();

    // Still exactly one live owner.
    expect(await liveOwnerRows(agency.id)).toHaveLength(1);
  });
});

// ── transferOwnership ───────────────────────────────────────────────

/** The live role of every member of an agency, keyed by user id. */
async function agencyRolesByUser(agencyId: string): Promise<Map<string, string>> {
  const rows = await db
    .select({ userId: agencyMembers.userId, role: agencyMembers.role })
    .from(agencyMembers)
    .where(and(eq(agencyMembers.agencyId, agencyId), isNull(agencyMembers.deletedAt)));
  return new Map(rows.map((row) => [row.userId, row.role]));
}

async function agencyOwnershipAudits(
  agencyId: string
): Promise<(typeof auditEvents.$inferSelect)[]> {
  return db
    .select()
    .from(auditEvents)
    .where(
      and(
        eq(auditEvents.entityType, 'agency'),
        eq(auditEvents.entityId, agencyId),
        eq(auditEvents.action, 'agency.ownership_transferred')
      )
    );
}

/** An agency with a named owner and one teammate in `teammateRole`; the staff actor is separate. */
async function seedAgencyTeam(teammateRole: 'admin' | 'expert' = 'expert'): Promise<{
  agencyId: string;
  ownerId: string;
  teammateId: string;
  staffId: string;
}> {
  const agency = await agencyFactory();
  const owner = await userFactory({ firstName: 'Olu', lastName: 'Adeyemi' });
  const teammate = await userFactory({ firstName: 'Tess', lastName: 'Ng' });
  const staff = await userFactory();
  await agencyMemberFactory({
    agencyId: agency.id,
    userId: owner.id,
    role: 'owner',
    joinMethod: 'owner',
  });
  await agencyMemberFactory({
    agencyId: agency.id,
    userId: teammate.id,
    role: teammateRole,
    joinMethod: 'domain_match',
  });
  return { agencyId: agency.id, ownerId: owner.id, teammateId: teammate.id, staffId: staff.id };
}

describe('agenciesRepository.transferOwnership (BAL-691)', () => {
  it('swaps the roles, leaves the target as the only MANAGE_ORG holder and writes one audit row', async () => {
    const team = await seedAgencyTeam('expert');

    const result = await agenciesRepository.transferOwnership({
      agencyId: team.agencyId,
      fromUserId: team.ownerId,
      toUserId: team.teammateId,
      actorUserId: team.staffId,
      reason: 'Founder left; the board confirmed by email',
    });

    const audits = await agencyOwnershipAudits(team.agencyId);
    expect(audits).toHaveLength(1);
    const [audit] = audits;
    expect(result).toEqual({
      ok: true,
      auditEventId: audit?.id,
      memberCount: 2,
      targetPreviousRole: 'expert',
      from: { firstName: 'Olu', lastName: 'Adeyemi' },
      to: { firstName: 'Tess', lastName: 'Ng' },
    });
    expect(audit?.actorUserId).toBe(team.staffId);
    expect(audit?.metadata).toEqual({
      fromUserId: team.ownerId,
      toUserId: team.teammateId,
      targetPreviousRole: 'expert',
      reason: 'Founder left; the board confirmed by email',
    });

    const roles = await agencyRolesByUser(team.agencyId);
    expect(roles.get(team.ownerId)).toBe('admin');
    expect(roles.get(team.teammateId)).toBe('owner');
    expect(await liveOwnerRows(team.agencyId)).toHaveLength(1);
    expect(
      await partyMembershipsRepository.listUserIdsWithCapability(
        'agency',
        team.agencyId,
        CAPABILITIES.MANAGE_ORG
      )
    ).toEqual([team.teammateId]);
  });

  it('reports an admin target’s previous role as admin', async () => {
    const team = await seedAgencyTeam('admin');

    const result = await agenciesRepository.transferOwnership({
      agencyId: team.agencyId,
      fromUserId: team.ownerId,
      toUserId: team.teammateId,
      actorUserId: team.staffId,
      reason: 'Owner asked support',
    });

    expect(result).toMatchObject({ ok: true, targetPreviousRole: 'admin' });
    expect((await agencyRolesByUser(team.agencyId)).get(team.teammateId)).toBe('owner');
  });

  it('refuses an agency of one as solo_agency and writes nothing', async () => {
    const agency = await agencyFactory();
    const owner = await userFactory();
    const outsider = await userFactory();
    await agencyMemberFactory({
      agencyId: agency.id,
      userId: owner.id,
      role: 'owner',
      joinMethod: 'owner',
    });

    const result = await agenciesRepository.transferOwnership({
      agencyId: agency.id,
      fromUserId: owner.id,
      toUserId: outsider.id,
      actorUserId: outsider.id,
      reason: 'x',
    });

    expect(result).toEqual({ ok: false, reason: 'solo_agency' });
    expect((await agencyRolesByUser(agency.id)).get(owner.id)).toBe('owner');
    expect(await agencyOwnershipAudits(agency.id)).toHaveLength(0);
  });

  it('counts only live members toward an agency of one', async () => {
    const team = await seedAgencyTeam('expert');
    await db
      .update(agencyMembers)
      .set({ deletedAt: new Date(), deletedByUserId: team.ownerId })
      .where(
        and(eq(agencyMembers.agencyId, team.agencyId), eq(agencyMembers.userId, team.teammateId))
      );

    const result = await agenciesRepository.transferOwnership({
      agencyId: team.agencyId,
      fromUserId: team.ownerId,
      toUserId: team.teammateId,
      actorUserId: team.staffId,
      reason: 'x',
    });

    expect(result).toEqual({ ok: false, reason: 'solo_agency' });
  });

  it('returns stale_owner when the named owner is not the live owner, and on a repeat', async () => {
    const team = await seedAgencyTeam('expert');
    const notOwner = await agenciesRepository.transferOwnership({
      agencyId: team.agencyId,
      fromUserId: team.teammateId,
      toUserId: team.ownerId,
      actorUserId: team.staffId,
      reason: 'x',
    });
    expect(notOwner).toEqual({ ok: false, reason: 'stale_owner' });

    const input = {
      agencyId: team.agencyId,
      fromUserId: team.ownerId,
      toUserId: team.teammateId,
      actorUserId: team.staffId,
      reason: 'Owner asked support',
    };
    expect(await agenciesRepository.transferOwnership(input)).toMatchObject({ ok: true });
    expect(await agenciesRepository.transferOwnership(input)).toEqual({
      ok: false,
      reason: 'stale_owner',
    });
    expect(await agencyOwnershipAudits(team.agencyId)).toHaveLength(1);
  });

  it('returns stale_owner when the owner’s user row is soft-deleted', async () => {
    const team = await seedAgencyTeam('expert');
    const other = await userFactory();
    await agencyMemberFactory({ agencyId: team.agencyId, userId: other.id, role: 'expert' });
    await db.update(users).set({ deletedAt: new Date() }).where(eq(users.id, team.ownerId));

    const result = await agenciesRepository.transferOwnership({
      agencyId: team.agencyId,
      fromUserId: team.ownerId,
      toUserId: team.teammateId,
      actorUserId: team.staffId,
      reason: 'x',
    });

    expect(result).toEqual({ ok: false, reason: 'stale_owner' });
    expect(await agencyOwnershipAudits(team.agencyId)).toHaveLength(0);
  });

  it('returns target_not_member for an outsider and for the owner themself', async () => {
    const team = await seedAgencyTeam('expert');
    const outsider = await userFactory();

    for (const toUserId of [outsider.id, team.ownerId, randomUUID()]) {
      const result = await agenciesRepository.transferOwnership({
        agencyId: team.agencyId,
        fromUserId: team.ownerId,
        toUserId,
        actorUserId: team.staffId,
        reason: 'x',
      });
      expect(result).toEqual({ ok: false, reason: 'target_not_member' });
    }
    expect((await agencyRolesByUser(team.agencyId)).get(team.ownerId)).toBe('owner');
    expect(await agencyOwnershipAudits(team.agencyId)).toHaveLength(0);
  });

  it('refuses a live member of ANOTHER agency as the target, and writes nothing', async () => {
    const team = await seedAgencyTeam('expert');
    const otherTeam = await seedAgencyTeam('expert');

    const result = await agenciesRepository.transferOwnership({
      agencyId: team.agencyId,
      fromUserId: team.ownerId,
      toUserId: otherTeam.teammateId,
      actorUserId: team.staffId,
      reason: 'x',
    });

    expect(result).toEqual({ ok: false, reason: 'target_not_member' });
    expect(await agencyOwnershipAudits(team.agencyId)).toHaveLength(0);
    expect(await agencyOwnershipAudits(otherTeam.agencyId)).toHaveLength(0);
    const roles = await agencyRolesByUser(team.agencyId);
    expect(roles.get(team.ownerId)).toBe('owner');
    expect(roles.get(team.teammateId)).toBe('expert');
    const otherRoles = await agencyRolesByUser(otherTeam.agencyId);
    expect(otherRoles.get(otherTeam.ownerId)).toBe('owner');
    expect(otherRoles.get(otherTeam.teammateId)).toBe('expert');
  });

  it('returns stale_owner when fromUserId is ANOTHER agency’s owner, and writes nothing', async () => {
    const team = await seedAgencyTeam('expert');
    const otherTeam = await seedAgencyTeam('expert');

    const result = await agenciesRepository.transferOwnership({
      agencyId: team.agencyId,
      fromUserId: otherTeam.ownerId,
      toUserId: team.teammateId,
      actorUserId: team.staffId,
      reason: 'x',
    });

    expect(result).toEqual({ ok: false, reason: 'stale_owner' });
    expect(await agencyOwnershipAudits(team.agencyId)).toHaveLength(0);
    expect(await agencyOwnershipAudits(otherTeam.agencyId)).toHaveLength(0);
    expect((await agencyRolesByUser(team.agencyId)).get(team.ownerId)).toBe('owner');
    expect((await agencyRolesByUser(otherTeam.agencyId)).get(otherTeam.ownerId)).toBe('owner');
  });

  it('runs on the caller’s transaction and rolls back with it', async () => {
    const team = await seedAgencyTeam('expert');

    await expect(
      db.transaction(async (tx) => {
        const result = await agenciesRepository.transferOwnership(
          {
            agencyId: team.agencyId,
            fromUserId: team.ownerId,
            toUserId: team.teammateId,
            actorUserId: team.staffId,
            reason: 'x',
          },
          tx
        );
        expect(result).toMatchObject({ ok: true });
        throw new Error('force rollback');
      })
    ).rejects.toThrow('force rollback');

    const roles = await agencyRolesByUser(team.agencyId);
    expect(roles.get(team.ownerId)).toBe('owner');
    expect(roles.get(team.teammateId)).toBe('expert');
    expect(await agencyOwnershipAudits(team.agencyId)).toHaveLength(0);
  });
});

// ── Without an expert profile (BAL-699) ─────────────────────────────

async function expertProfileCount(): Promise<number> {
  return (await db.select({ id: expertProfiles.id }).from(expertProfiles)).length;
}

describe('agenciesRepository without an expert profile', () => {
  it('provision creates the agency, an owner membership and the domain capture, and no profile', async () => {
    const user = await userFactory();
    const profilesBefore = await expertProfileCount();

    const result = await agenciesRepository.provision({
      name: 'Profileless Corp',
      domain: 'profileless-corp.com',
      userId: user.id,
      actorUserId: user.id,
    });

    const owners = await liveOwnerRows(result.agencyId);
    expect(owners).toHaveLength(1);
    expect(owners[0]?.userId).toBe(user.id);
    expect(owners[0]?.joinMethod).toBe('owner');
    const captured = await partyDomainsRepository.findActiveByDomain('profileless-corp.com');
    expect(captured?.partyId).toBe(result.agencyId);
    expect(await expertProfileCount()).toBe(profilesBefore);
  });

  it('provision still rolls back on a capture conflict without a profile', async () => {
    const user = await userFactory();
    const winner = await agencyFactory();
    const actor = await userFactory();
    await partyDomainsRepository.capture(
      {
        partyType: 'agency',
        partyId: winner.id,
        domain: 'profileless-taken.com',
        actorUserId: actor.id,
      },
      db
    );
    const agenciesBefore = (await db.select({ id: agencies.id }).from(agencies)).length;

    await expect(
      agenciesRepository.provision({
        name: 'Loser Corp',
        domain: 'profileless-taken.com',
        userId: user.id,
        actorUserId: user.id,
      })
    ).rejects.toBeInstanceOf(AgencyDomainCaptureConflictError);

    expect((await db.select({ id: agencies.id }).from(agencies)).length).toBe(agenciesBefore);
  });

  it('joinExisting creates the base-role membership via domain_match and no profile', async () => {
    const user = await userFactory();
    const agency = await agencyFactory();
    const profilesBefore = await expertProfileCount();

    const result = await agenciesRepository.joinExisting({
      agencyId: agency.id,
      userId: user.id,
      actorUserId: user.id,
    });

    expect(result.outcome).toBe('joined');
    const [membership] = await db
      .select()
      .from(agencyMembers)
      .where(and(eq(agencyMembers.agencyId, agency.id), eq(agencyMembers.userId, user.id)));
    expect(membership?.role).toBe('expert');
    expect(membership?.joinMethod).toBe('domain_match');
    expect(await expertProfileCount()).toBe(profilesBefore);
  });

  it('joinExisting called twice returns already_member with the same single membership', async () => {
    const user = await userFactory();
    const agency = await agencyFactory();
    const input = { agencyId: agency.id, userId: user.id, actorUserId: user.id };

    const first = await agenciesRepository.joinExisting(input);
    const second = await agenciesRepository.joinExisting(input);

    expect(second.outcome).toBe('already_member');
    expect(second.membershipId).toBe(first.membershipId);
    const rows = await db
      .select()
      .from(agencyMembers)
      .where(and(eq(agencyMembers.agencyId, agency.id), eq(agencyMembers.userId, user.id)));
    expect(rows).toHaveLength(1);
  });
});

// ── getExpertStanding ───────────────────────────────────────────────

/** A member of `agencyId` whose profile links that agency, optionally in a given state. */
async function consultingMember(
  agencyId: string,
  state: { approvedAt?: Date; status?: 'draft' | 'submitted' | 'under_review' | 'rejected' } = {}
): Promise<{ userId: string; profileId: string }> {
  const user = await userFactory();
  await agencyMemberFactory({ agencyId, userId: user.id, role: 'expert' });
  const profile = await expertDraftFactory({ userId: user.id });
  await expertsRepository.linkAgency(profile.id, agencyId);
  const applicationStatus = state.approvedAt === undefined ? state.status : 'approved';
  if (applicationStatus !== undefined) {
    await db
      .update(expertProfiles)
      .set({ applicationStatus, approvedAt: state.approvedAt ?? null })
      .where(eq(expertProfiles.id, profile.id));
  }
  return { userId: user.id, profileId: profile.id };
}

describe('agenciesRepository.getExpertStanding', () => {
  it('returns zeros and no first approved for an agency with no live members', async () => {
    const agency = await agencyFactory();

    expect(await agenciesRepository.getExpertStanding(agency.id)).toEqual({
      liveMemberCount: 0,
      consultingMemberCount: 0,
      approvedCount: 0,
      inReviewCount: 0,
      firstApproved: null,
    });
  });

  it('counts a lone owner without a profile as a member who does not consult', async () => {
    const agency = await agencyFactory();
    const owner = await userFactory();
    await agencyMemberFactory({ agencyId: agency.id, userId: owner.id, role: 'owner' });

    expect(await agenciesRepository.getExpertStanding(agency.id)).toEqual({
      liveMemberCount: 1,
      consultingMemberCount: 0,
      approvedCount: 0,
      inReviewCount: 0,
      firstApproved: null,
    });
  });

  it('splits approved and in-review consultants, and names the earliest approved', async () => {
    const agency = await agencyFactory();
    const owner = await userFactory();
    await agencyMemberFactory({ agencyId: agency.id, userId: owner.id, role: 'owner' });
    const later = await consultingMember(agency.id, {
      approvedAt: new Date('2026-03-01T00:00:00Z'),
    });
    const earliest = await consultingMember(agency.id, {
      approvedAt: new Date('2026-01-01T00:00:00Z'),
    });
    await consultingMember(agency.id, { status: 'submitted' });
    await consultingMember(agency.id, { status: 'under_review' });
    await consultingMember(agency.id, { status: 'rejected' });
    await consultingMember(agency.id);
    await db
      .update(users)
      .set({ firstName: 'Ada', lastName: 'Earliest' })
      .where(eq(users.id, earliest.userId));
    await db
      .update(users)
      .set({ firstName: 'Lena', lastName: 'Later' })
      .where(eq(users.id, later.userId));

    expect(await agenciesRepository.getExpertStanding(agency.id)).toEqual({
      liveMemberCount: 7,
      consultingMemberCount: 6,
      approvedCount: 2,
      inReviewCount: 2,
      firstApproved: { firstName: 'Ada', lastName: 'Earliest' },
    });
  });

  it('excludes a soft-removed member and their linked profile', async () => {
    const agency = await agencyFactory();
    const owner = await userFactory();
    await agencyMemberFactory({ agencyId: agency.id, userId: owner.id, role: 'owner' });
    const removed = await consultingMember(agency.id, { approvedAt: new Date() });
    await db
      .update(agencyMembers)
      .set({ deletedAt: new Date(), deletedByUserId: owner.id })
      .where(and(eq(agencyMembers.agencyId, agency.id), eq(agencyMembers.userId, removed.userId)));

    expect(await agenciesRepository.getExpertStanding(agency.id)).toEqual({
      liveMemberCount: 1,
      consultingMemberCount: 0,
      approvedCount: 0,
      inReviewCount: 0,
      firstApproved: null,
    });
  });

  it('counts a person once when they hold a profile in two verticals', async () => {
    const agency = await agencyFactory();
    const member = await consultingMember(agency.id, {
      approvedAt: new Date('2026-01-01T00:00:00Z'),
    });
    const [second] = await db
      .insert(verticals)
      .values({ name: 'Second Vertical', slug: `second-${randomUUID()}` })
      .returning();
    if (second === undefined) throw new Error('vertical not created');
    const other = await expertDraftFactory({ userId: member.userId, verticalId: second.id });
    await expertsRepository.linkAgency(other.id, agency.id);
    await db
      .update(expertProfiles)
      .set({ applicationStatus: 'submitted' })
      .where(eq(expertProfiles.id, other.id));

    expect(await agenciesRepository.getExpertStanding(agency.id)).toEqual({
      liveMemberCount: 1,
      consultingMemberCount: 1,
      approvedCount: 1,
      inReviewCount: 1,
      firstApproved: { firstName: expect.any(String), lastName: expect.any(String) },
    });
  });

  it('does not count a member whose profile links another agency', async () => {
    const agency = await agencyFactory();
    const elsewhere = await agencyFactory();
    const member = await userFactory();
    await agencyMemberFactory({ agencyId: agency.id, userId: member.id, role: 'expert' });
    const profile = await expertFactory({ userId: member.id });
    await expertsRepository.linkAgency(profile.id, elsewhere.id);

    expect(await agenciesRepository.getExpertStanding(agency.id)).toEqual({
      liveMemberCount: 1,
      consultingMemberCount: 0,
      approvedCount: 0,
      inReviewCount: 0,
      firstApproved: null,
    });
  });
});
