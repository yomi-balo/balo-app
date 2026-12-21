import { describe, it, expect, vi } from 'vitest';
import { randomUUID } from 'node:crypto';
import { and, eq, getTableName, inArray, isNull } from 'drizzle-orm';
import { CAPABILITIES, rolesWithCapability } from '@balo/shared/authz';
import { db } from '../client';
import {
  companies,
  companyMembers,
  agencyMembers,
  auditEvents,
  expertProfiles,
  meetings,
  partyInvites,
  partyJoinRequests,
  projectRequests,
  users,
} from '../schema';
import {
  userFactory,
  companyFactory,
  companyMemberFactory,
  agencyFactory,
  agencyMemberFactory,
  expertFactory,
  meetingFactory,
  projectRequestFactory,
} from '../test/factories';
import { partyInvitesRepository } from './party-invites';
import { partyMembershipsRepository } from './party-memberships';

/**
 * Integration tests for party-memberships (BAL-345). Uses the in-harness `db`
 * (per-test transaction, auto-rolled-back). Repo methods self-wrap `db.transaction`
 * → SAVEPOINTs inside the outer test tx.
 */

async function auditRowsForEntity(entityId: string): Promise<(typeof auditEvents.$inferSelect)[]> {
  return db.select().from(auditEvents).where(eq(auditEvents.entityId, entityId));
}

describe('partyMembershipsRepository.getPartyJoinSettings', () => {
  it('returns settings + isPersonal for a company', async () => {
    const company = await companyFactory({
      isPersonal: true,
      domainJoinMode: 'request',
      membershipAuthority: 'directory',
    });
    const settings = await partyMembershipsRepository.getPartyJoinSettings('company', company.id);
    expect(settings).toEqual({
      domainJoinMode: 'request',
      membershipAuthority: 'directory',
      isPersonal: true,
    });
  });

  it('returns isPersonal:false for an agency and reads its mode', async () => {
    const agency = await agencyFactory({ domainJoinMode: 'off' });
    const settings = await partyMembershipsRepository.getPartyJoinSettings('agency', agency.id);
    expect(settings).toEqual({
      domainJoinMode: 'off',
      membershipAuthority: 'balo',
      isPersonal: false,
    });
  });

  it('returns undefined for an absent party (engine must treat as no_match)', async () => {
    await expect(
      partyMembershipsRepository.getPartyJoinSettings('company', randomUUID())
    ).resolves.toBeUndefined();
  });
});

describe('partyMembershipsRepository.findOrCreateDomainMembership', () => {
  it('joins a company as a base member (role member, joinMethod domain_match) + audit', async () => {
    const user = await userFactory();
    const company = await companyFactory();

    const result = await partyMembershipsRepository.findOrCreateDomainMembership({
      partyType: 'company',
      partyId: company.id,
      userId: user.id,
      actorUserId: user.id,
    });
    expect(result.outcome).toBe('joined');

    const [row] = await db
      .select()
      .from(companyMembers)
      .where(and(eq(companyMembers.companyId, company.id), eq(companyMembers.userId, user.id)));
    if (row === undefined) throw new Error('expected a company membership');
    expect(row.role).toBe('member');
    expect(row.joinMethod).toBe('domain_match');
    expect(row.deletedAt).toBeNull();

    const audits = await auditRowsForEntity(result.membershipId);
    expect(audits).toHaveLength(1);
    expect(audits[0]?.action).toBe('party_membership.domain_joined');
    expect(audits[0]?.entityType).toBe('company_member');
    expect(audits[0]?.metadata).toMatchObject({ joinMethod: 'domain_match', userId: user.id });
  });

  it('is idempotent — a repeat returns already_member with no double audit', async () => {
    const user = await userFactory();
    const company = await companyFactory();
    const input = {
      partyType: 'company' as const,
      partyId: company.id,
      userId: user.id,
      actorUserId: user.id,
    };

    const first = await partyMembershipsRepository.findOrCreateDomainMembership(input);
    const second = await partyMembershipsRepository.findOrCreateDomainMembership(input);
    expect(second).toEqual({ outcome: 'already_member', membershipId: first.membershipId });

    const audits = await auditRowsForEntity(first.membershipId);
    expect(audits).toHaveLength(1); // no double audit
  });

  it('returns already_member when a personal_workspace membership already exists (any join_method)', async () => {
    const user = await userFactory();
    const company = await companyFactory();
    const existing = await companyMemberFactory({
      companyId: company.id,
      userId: user.id,
      role: 'owner',
      joinMethod: 'personal_workspace',
    });

    const result = await partyMembershipsRepository.findOrCreateDomainMembership({
      partyType: 'company',
      partyId: company.id,
      userId: user.id,
      actorUserId: user.id,
    });
    expect(result).toEqual({ outcome: 'already_member', membershipId: existing.id });
    // No domain_joined audit was written (the row already existed).
    const audits = await auditRowsForEntity(existing.id);
    expect(audits).toHaveLength(0);
  });

  it('joins an agency as an expert (base role expert)', async () => {
    const user = await userFactory();
    const agency = await agencyFactory();

    const result = await partyMembershipsRepository.findOrCreateDomainMembership({
      partyType: 'agency',
      partyId: agency.id,
      userId: user.id,
      actorUserId: user.id,
    });
    expect(result.outcome).toBe('joined');

    const [row] = await db
      .select()
      .from(agencyMembers)
      .where(and(eq(agencyMembers.agencyId, agency.id), eq(agencyMembers.userId, user.id)));
    expect(row?.role).toBe('expert');
    expect(row?.joinMethod).toBe('domain_match');
    const audits = await auditRowsForEntity(result.membershipId);
    expect(audits[0]?.entityType).toBe('agency_member');
  });
});

describe('partyMembershipsRepository.softRemoveDomainMembership', () => {
  it('removes only a domain_match membership + audit', async () => {
    const user = await userFactory();
    const company = await companyFactory();
    const joined = await partyMembershipsRepository.findOrCreateDomainMembership({
      partyType: 'company',
      partyId: company.id,
      userId: user.id,
      actorUserId: user.id,
    });

    const removed = await partyMembershipsRepository.softRemoveDomainMembership({
      partyType: 'company',
      partyId: company.id,
      userId: user.id,
      actorUserId: user.id,
    });
    expect(removed).toEqual({ outcome: 'removed' });

    const [row] = await db
      .select()
      .from(companyMembers)
      .where(eq(companyMembers.id, joined.membershipId));
    expect(row?.deletedAt).not.toBeNull();
    expect(row?.deletedByUserId).toBe(user.id);

    const audits = await auditRowsForEntity(joined.membershipId);
    const actions = audits.map((a) => a.action);
    expect(actions).toContain('party_membership.domain_removed');
  });

  it('never removes a personal_workspace membership → not_found, row stays live', async () => {
    const user = await userFactory();
    const company = await companyFactory();
    const personal = await companyMemberFactory({
      companyId: company.id,
      userId: user.id,
      role: 'owner',
      joinMethod: 'personal_workspace',
    });

    const result = await partyMembershipsRepository.softRemoveDomainMembership({
      partyType: 'company',
      partyId: company.id,
      userId: user.id,
      actorUserId: user.id,
    });
    expect(result).toEqual({ outcome: 'not_found' });

    const [row] = await db.select().from(companyMembers).where(eq(companyMembers.id, personal.id));
    expect(row?.deletedAt).toBeNull(); // untouched
  });
});

describe('partyMembershipsRepository.getMemberRole', () => {
  it('returns the live role, and undefined once the membership is soft-removed', async () => {
    const user = await userFactory();
    const company = await companyFactory();
    const admin = await companyMemberFactory({
      companyId: company.id,
      userId: user.id,
      role: 'admin',
      joinMethod: 'invite',
    });

    await expect(
      partyMembershipsRepository.getMemberRole('company', company.id, user.id)
    ).resolves.toBe('admin');

    // Soft-remove → the seam must deny (undefined), never return 'admin'.
    await db
      .update(companyMembers)
      .set({ deletedAt: new Date(), deletedByUserId: user.id })
      .where(eq(companyMembers.id, admin.id));

    await expect(
      partyMembershipsRepository.getMemberRole('company', company.id, user.id)
    ).resolves.toBeUndefined();
  });

  it('returns undefined for a non-member', async () => {
    const company = await companyFactory();
    await expect(
      partyMembershipsRepository.getMemberRole('company', company.id, randomUUID())
    ).resolves.toBeUndefined();
  });
});

describe('partyMembershipsRepository.listAdminUserIds', () => {
  it('returns only owner/admin (MANAGE_MEMBERS) live members, excluding member + soft-deleted', async () => {
    const company = await companyFactory();
    const owner = await userFactory();
    const adminUser = await userFactory();
    const memberUser = await userFactory();
    const removedAdmin = await userFactory();

    await companyMemberFactory({ companyId: company.id, userId: owner.id, role: 'owner' });
    await companyMemberFactory({ companyId: company.id, userId: adminUser.id, role: 'admin' });
    await companyMemberFactory({
      companyId: company.id,
      userId: memberUser.id,
      role: 'member',
      joinMethod: 'domain_match',
    });
    await companyMemberFactory({
      companyId: company.id,
      userId: removedAdmin.id,
      role: 'admin',
      deletedAt: new Date(),
      deletedByUserId: owner.id,
    });

    const adminIds = await partyMembershipsRepository.listAdminUserIds('company', company.id);
    expect(adminIds.slice().sort()).toEqual([owner.id, adminUser.id].sort());
    expect(adminIds).not.toContain(memberUser.id);
    expect(adminIds).not.toContain(removedAdmin.id);
  });

  it('resolves agency admins (owner/admin), excluding the base expert role', async () => {
    const agency = await agencyFactory();
    const owner = await userFactory();
    const expertUser = await userFactory();
    await agencyMemberFactory({ agencyId: agency.id, userId: owner.id, role: 'owner' });
    await agencyMemberFactory({ agencyId: agency.id, userId: expertUser.id, role: 'expert' });

    const adminIds = await partyMembershipsRepository.listAdminUserIds('agency', agency.id);
    expect(adminIds).toEqual([owner.id]);
  });
});

describe('partyMembershipsRepository.listBillingUserIds (BAL-380 — MANAGE_BILLING fan-out)', () => {
  it('returns only owner/admin (MANAGE_BILLING) live company members, excluding member + soft-removed', async () => {
    const company = await companyFactory();
    const owner = await userFactory();
    const adminUser = await userFactory();
    const memberUser = await userFactory();
    const removedAdmin = await userFactory();

    await companyMemberFactory({ companyId: company.id, userId: owner.id, role: 'owner' });
    await companyMemberFactory({ companyId: company.id, userId: adminUser.id, role: 'admin' });
    await companyMemberFactory({
      companyId: company.id,
      userId: memberUser.id,
      role: 'member',
      joinMethod: 'domain_match',
    });
    await companyMemberFactory({
      companyId: company.id,
      userId: removedAdmin.id,
      role: 'admin',
      deletedAt: new Date(),
      deletedByUserId: owner.id,
    });

    const billingIds = await partyMembershipsRepository.listBillingUserIds(company.id);
    expect(billingIds.slice().sort()).toEqual([owner.id, adminUser.id].sort());
    expect(billingIds).not.toContain(memberUser.id);
    expect(billingIds).not.toContain(removedAdmin.id);
  });

  it('returns [] for a company whose only member holds the base (member) role', async () => {
    const company = await companyFactory();
    const memberUser = await userFactory();
    await companyMemberFactory({
      companyId: company.id,
      userId: memberUser.id,
      role: 'member',
      joinMethod: 'domain_match',
    });

    await expect(partyMembershipsRepository.listBillingUserIds(company.id)).resolves.toEqual([]);
  });

  it('returns [] for an empty company (no members at all → dispatcher skips the fan-out)', async () => {
    const company = await companyFactory();
    await expect(partyMembershipsRepository.listBillingUserIds(company.id)).resolves.toEqual([]);
  });
});

describe('partyMembershipsRepository.listCapabilityEligibleCompanies (BAL-400 D1a)', () => {
  it('returns every LIVE company membership holding CONSUME_CREDITS (owner/admin/member)', async () => {
    const user = await userFactory();
    const owned = await companyFactory({ name: 'Aardvark Pty' });
    const administered = await companyFactory({ name: 'Borealis Ltd' });
    const joined = await companyFactory({ name: 'Cygnet Co' });
    await companyMemberFactory({ companyId: owned.id, userId: user.id, role: 'owner' });
    await companyMemberFactory({ companyId: administered.id, userId: user.id, role: 'admin' });
    await companyMemberFactory({
      companyId: joined.id,
      userId: user.id,
      role: 'member',
      joinMethod: 'domain_match',
    });

    const eligible = await partyMembershipsRepository.listCapabilityEligibleCompanies(
      user.id,
      CAPABILITIES.CONSUME_CREDITS
    );

    // CONSUME_CREDITS is a BASE member capability — the wallet is drawn down by every
    // company member, not only by billing admins.
    expect(eligible.map((c) => c.id)).toEqual([owned.id, administered.id, joined.id]);
  });

  it('projects NAMES ONLY — no billingEmail, no isPersonal, no other company column', async () => {
    const user = await userFactory();
    const company = await companyFactory({ name: 'Narrow Co', logoUrl: 'https://cdn/x.png' });
    await companyMemberFactory({ companyId: company.id, userId: user.id, role: 'owner' });

    const [eligible] = await partyMembershipsRepository.listCapabilityEligibleCompanies(
      user.id,
      CAPABILITIES.CONSUME_CREDITS
    );

    // The `EligibleCompany` shape, exactly. A widened projection is how company internals
    // reach a client-bound picker.
    expect(eligible).toEqual({
      id: company.id,
      name: 'Narrow Co',
      logoUrl: 'https://cdn/x.png',
    });
  });

  it('EXCLUDES a soft-removed membership', async () => {
    const user = await userFactory();
    const owner = await userFactory();
    const live = await companyFactory({ name: 'Live Co' });
    const removed = await companyFactory({ name: 'Removed Co' });
    await companyMemberFactory({ companyId: live.id, userId: user.id, role: 'member' });
    await companyMemberFactory({
      companyId: removed.id,
      userId: user.id,
      role: 'owner',
      deletedAt: new Date(),
      deletedByUserId: owner.id,
    });

    const eligible = await partyMembershipsRepository.listCapabilityEligibleCompanies(
      user.id,
      CAPABILITIES.CONSUME_CREDITS
    );
    expect(eligible.map((c) => c.id)).toEqual([live.id]);
  });

  it('EXCLUDES agency memberships entirely — a wallet is company-scoped', async () => {
    // ⚠ `rolesWithCapability(CONSUME_CREDITS)` genuinely contains the AGENCY-only label
    // `expert` (it shares the base-member bundle). If the intersection with
    // `companyRoleEnum.enumValues` were dropped, this call would raise
    // `22P02 invalid input value for enum company_role` at the database — not return [].
    expect(rolesWithCapability(CAPABILITIES.CONSUME_CREDITS)).toContain('expert');

    const user = await userFactory();
    const agency = await agencyFactory();
    await agencyMemberFactory({ agencyId: agency.id, userId: user.id, role: 'owner' });

    await expect(
      partyMembershipsRepository.listCapabilityEligibleCompanies(
        user.id,
        CAPABILITIES.CONSUME_CREDITS
      )
    ).resolves.toEqual([]);
  });

  it('honours a NARROWER capability — MANAGE_BILLING drops the base member', async () => {
    const user = await userFactory();
    const owned = await companyFactory({ name: 'Owned Co' });
    const joined = await companyFactory({ name: 'Joined Co' });
    await companyMemberFactory({ companyId: owned.id, userId: user.id, role: 'owner' });
    await companyMemberFactory({ companyId: joined.id, userId: user.id, role: 'member' });

    const consume = await partyMembershipsRepository.listCapabilityEligibleCompanies(
      user.id,
      CAPABILITIES.CONSUME_CREDITS
    );
    const billing = await partyMembershipsRepository.listCapabilityEligibleCompanies(
      user.id,
      CAPABILITIES.MANAGE_BILLING
    );

    // The role set is DERIVED from `@balo/shared/authz`, never a hardcoded role literal —
    // so a capability change moves this read without editing it.
    expect(consume.map((c) => c.id).sort()).toEqual([owned.id, joined.id].sort());
    expect(billing.map((c) => c.id)).toEqual([owned.id]);
  });

  it('returns [] for a user with no company memberships at all', async () => {
    const user = await userFactory();
    await expect(
      partyMembershipsRepository.listCapabilityEligibleCompanies(
        user.id,
        CAPABILITIES.CONSUME_CREDITS
      )
    ).resolves.toEqual([]);
  });

  it('is DETERMINISTIC — ordered by name, then id, and stable across calls', async () => {
    const user = await userFactory();
    const a = await companyFactory({ name: 'Same Name' });
    const b = await companyFactory({ name: 'Same Name' });
    const z = await companyFactory({ name: 'Zebra Co' });
    for (const company of [a, b, z]) {
      await companyMemberFactory({ companyId: company.id, userId: user.id, role: 'member' });
    }

    const tiedIds = [a.id, b.id].sort((x, y) => (x < y ? -1 : 1));
    const expected = [...tiedIds, z.id];

    const first = await partyMembershipsRepository.listCapabilityEligibleCompanies(
      user.id,
      CAPABILITIES.CONSUME_CREDITS
    );
    const second = await partyMembershipsRepository.listCapabilityEligibleCompanies(
      user.id,
      CAPABILITIES.CONSUME_CREDITS
    );
    expect(first.map((c) => c.id)).toEqual(expected);
    expect(second.map((c) => c.id)).toEqual(expected);
  });
});

describe('partyMembershipsRepository.listCapabilityEligibleAgencies (BAL-631)', () => {
  it('returns agencies where the role grants MANAGE_MEMBERS, ordered by name', async () => {
    const user = await userFactory();
    const owner = await userFactory();
    const zed = await agencyFactory({ name: 'Zed Agency' });
    const alpha = await agencyFactory({ name: 'Alpha Agency' });
    const asExpert = await agencyFactory({ name: 'Expert Agency' });
    const removed = await agencyFactory({ name: 'Removed Agency' });
    await agencyMemberFactory({ agencyId: zed.id, userId: user.id, role: 'owner' });
    await agencyMemberFactory({ agencyId: alpha.id, userId: user.id, role: 'admin' });
    await agencyMemberFactory({ agencyId: asExpert.id, userId: user.id, role: 'expert' });
    await agencyMemberFactory({
      agencyId: removed.id,
      userId: user.id,
      role: 'admin',
      deletedAt: new Date(),
      deletedByUserId: owner.id,
    });

    const eligible = await partyMembershipsRepository.listCapabilityEligibleAgencies(
      user.id,
      CAPABILITIES.MANAGE_MEMBERS
    );
    expect(eligible).toEqual([
      { id: alpha.id, name: 'Alpha Agency' },
      { id: zed.id, name: 'Zed Agency' },
    ]);
  });

  it('ignores company memberships and returns [] for a user with none', async () => {
    const user = await userFactory();
    const company = await companyFactory();
    await companyMemberFactory({ companyId: company.id, userId: user.id, role: 'owner' });
    await expect(
      partyMembershipsRepository.listCapabilityEligibleAgencies(
        user.id,
        CAPABILITIES.MANAGE_MEMBERS
      )
    ).resolves.toEqual([]);
  });
});

describe('partyMembershipsRepository.listMemberUserIds (BAL-631)', () => {
  it('returns live agency members of any role, dropping soft-deleted rows', async () => {
    const agency = await agencyFactory();
    const owner = await userFactory();
    const expertUser = await userFactory();
    const gone = await userFactory();
    await agencyMemberFactory({ agencyId: agency.id, userId: owner.id, role: 'owner' });
    await agencyMemberFactory({ agencyId: agency.id, userId: expertUser.id, role: 'expert' });
    await agencyMemberFactory({
      agencyId: agency.id,
      userId: gone.id,
      deletedAt: new Date(),
      deletedByUserId: owner.id,
    });

    const ids = await partyMembershipsRepository.listMemberUserIds('agency', agency.id);
    expect(ids.slice().sort()).toEqual([owner.id, expertUser.id].sort());
  });

  it('resolves company members and drops soft-deleted rows', async () => {
    const company = await companyFactory();
    const owner = await userFactory();
    const gone = await userFactory();
    await companyMemberFactory({ companyId: company.id, userId: owner.id, role: 'owner' });
    await companyMemberFactory({
      companyId: company.id,
      userId: gone.id,
      role: 'member',
      deletedAt: new Date(),
      deletedByUserId: owner.id,
    });

    await expect(
      partyMembershipsRepository.listMemberUserIds('company', company.id)
    ).resolves.toEqual([owner.id]);
  });
});

describe('partyMembershipsRepository.listUserIdsWithCapability (BAL-684)', () => {
  it('returns only owners for MANAGE_ORG and owners + admins for MANAGE_MEMBERS (company)', async () => {
    const company = await companyFactory();
    const owner = await userFactory();
    const admin = await userFactory();
    const member = await userFactory();
    await companyMemberFactory({ companyId: company.id, userId: owner.id, role: 'owner' });
    await companyMemberFactory({ companyId: company.id, userId: admin.id, role: 'admin' });
    await companyMemberFactory({ companyId: company.id, userId: member.id, role: 'member' });

    await expect(
      partyMembershipsRepository.listUserIdsWithCapability(
        'company',
        company.id,
        CAPABILITIES.MANAGE_ORG
      )
    ).resolves.toEqual([owner.id]);
    const managers = await partyMembershipsRepository.listUserIdsWithCapability(
      'company',
      company.id,
      CAPABILITIES.MANAGE_MEMBERS
    );
    expect(managers.slice().sort()).toEqual([owner.id, admin.id].sort());
  });

  it('returns only owners for MANAGE_ORG (agency), excluding a soft-removed owner', async () => {
    const agency = await agencyFactory();
    const owner = await userFactory();
    const gone = await userFactory();
    await agencyMemberFactory({ agencyId: agency.id, userId: owner.id, role: 'owner' });
    await agencyMemberFactory({
      agencyId: agency.id,
      userId: gone.id,
      role: 'owner',
      deletedAt: new Date(),
      deletedByUserId: owner.id,
    });

    await expect(
      partyMembershipsRepository.listUserIdsWithCapability(
        'agency',
        agency.id,
        CAPABILITIES.MANAGE_ORG
      )
    ).resolves.toEqual([owner.id]);
  });
});

const SETTINGS_KEYS = [
  'approval',
  'avatarUrl',
  'email',
  'expert',
  'firstName',
  'hasExpertProfile',
  'invitedBy',
  'joinedAt',
  'joinMethod',
  'lastName',
  'membershipId',
  'role',
  'userId',
];

describe('partyMembershipsRepository.listForSettings (BAL-684)', () => {
  it('projects exactly the expected keys and excludes soft-deleted members and users (company)', async () => {
    const company = await companyFactory();
    const owner = await userFactory({ firstName: 'Olive', lastName: 'Owner' });
    const removed = await userFactory();
    const deletedUser = await userFactory();
    await companyMemberFactory({
      companyId: company.id,
      userId: owner.id,
      role: 'owner',
      joinMethod: 'owner',
    });
    await companyMemberFactory({
      companyId: company.id,
      userId: removed.id,
      deletedAt: new Date(),
      deletedByUserId: owner.id,
    });
    await companyMemberFactory({ companyId: company.id, userId: deletedUser.id });
    await db.update(users).set({ deletedAt: new Date() }).where(eq(users.id, deletedUser.id));

    const rows = await partyMembershipsRepository.listForSettings('company', company.id);

    expect(rows).toHaveLength(1);
    const [row] = rows;
    if (row === undefined) throw new Error('expected one member');
    expect(Object.keys(row).sort((a, b) => a.localeCompare(b))).toEqual(SETTINGS_KEYS);
    expect(row).toMatchObject({
      userId: owner.id,
      firstName: 'Olive',
      lastName: 'Owner',
      email: owner.email,
      role: 'owner',
      joinMethod: 'owner',
      approval: null,
      invitedBy: null,
      expert: null,
      hasExpertProfile: null,
    });
  });

  it('sets "invited by" for an invite member only — null for another join method or a gone inviter (BAL-689)', async () => {
    const company = await companyFactory();
    const inviter = await userFactory({ firstName: 'Ines', lastName: 'Inviter' });
    const goneInviter = await userFactory();
    const invited = await userFactory();
    const matched = await userFactory();
    const orphaned = await userFactory();
    await companyMemberFactory({ companyId: company.id, userId: inviter.id, role: 'admin' });
    const invitedRow = await companyMemberFactory({
      companyId: company.id,
      userId: invited.id,
      joinMethod: 'invite',
    });
    const matchedRow = await companyMemberFactory({
      companyId: company.id,
      userId: matched.id,
      joinMethod: 'domain_match',
    });
    const orphanedRow = await companyMemberFactory({
      companyId: company.id,
      userId: orphaned.id,
      joinMethod: 'invite',
    });
    await db
      .update(companyMembers)
      .set({ invitedById: inviter.id })
      .where(inArray(companyMembers.id, [invitedRow.id, matchedRow.id]));
    await db
      .update(companyMembers)
      .set({ invitedById: goneInviter.id })
      .where(eq(companyMembers.id, orphanedRow.id));
    await db.update(users).set({ deletedAt: new Date() }).where(eq(users.id, goneInviter.id));

    const rows = await partyMembershipsRepository.listForSettings('company', company.id);
    const byUser = new Map(rows.map((r) => [r.userId, r]));

    expect(byUser.get(invited.id)?.invitedBy).toEqual({ firstName: 'Ines', lastName: 'Inviter' });
    expect(byUser.get(matched.id)?.invitedBy).toBeNull();
    expect(byUser.get(orphaned.id)?.invitedBy).toBeNull();
    expect(byUser.get(inviter.id)?.invitedBy).toBeNull();
    expect(rows.every((r) => !('invitedById' in r))).toBe(true);
  });

  it('sets "invited by" for an agency invite member (BAL-689)', async () => {
    const agency = await agencyFactory();
    const inviter = await userFactory({ firstName: 'Ola', lastName: 'Owner' });
    const invited = await userFactory();
    await agencyMemberFactory({ agencyId: agency.id, userId: inviter.id, role: 'owner' });
    const invitedRow = await agencyMemberFactory({
      agencyId: agency.id,
      userId: invited.id,
      joinMethod: 'invite',
    });
    await db
      .update(agencyMembers)
      .set({ invitedById: inviter.id })
      .where(eq(agencyMembers.id, invitedRow.id));

    const rows = await partyMembershipsRepository.listForSettings('agency', agency.id);

    expect(rows.find((r) => r.userId === invited.id)?.invitedBy).toEqual({
      firstName: 'Ola',
      lastName: 'Owner',
    });
  });

  it('sets "approved by" for an approved request and null for an auto-join', async () => {
    const company = await companyFactory();
    const approver = await userFactory({ firstName: 'Ada', lastName: 'Admin' });
    const approved = await userFactory();
    const auto = await userFactory();
    await companyMemberFactory({ companyId: company.id, userId: approver.id, role: 'admin' });
    const approvedAt = new Date();
    await companyMemberFactory({
      companyId: company.id,
      userId: approved.id,
      joinMethod: 'domain_match',
      joinedAt: approvedAt,
    });
    await companyMemberFactory({
      companyId: company.id,
      userId: auto.id,
      joinMethod: 'domain_match',
    });
    await db.insert(partyJoinRequests).values({
      partyType: 'company',
      partyId: company.id,
      userId: approved.id,
      status: 'approved',
      resolvedByUserId: approver.id,
      resolvedAt: approvedAt,
    });

    const rows = await partyMembershipsRepository.listForSettings('company', company.id);
    const byUser = new Map(rows.map((r) => [r.userId, r]));

    expect(byUser.get(approved.id)?.approval).toEqual({
      approvedAt,
      approverFirstName: 'Ada',
      approverLastName: 'Admin',
    });
    expect(byUser.get(auto.id)?.approval).toBeNull();
    expect(byUser.get(approver.id)?.approval).toBeNull();
  });

  it('ignores a stale approval from before a re-join', async () => {
    const company = await companyFactory();
    const approver = await userFactory();
    const rejoiner = await userFactory();
    await companyMemberFactory({ companyId: company.id, userId: approver.id, role: 'admin' });
    await db.insert(partyJoinRequests).values({
      partyType: 'company',
      partyId: company.id,
      userId: rejoiner.id,
      status: 'approved',
      resolvedByUserId: approver.id,
      resolvedAt: new Date(Date.now() - 24 * 60 * 60 * 1000),
    });
    await companyMemberFactory({
      companyId: company.id,
      userId: rejoiner.id,
      joinMethod: 'domain_match',
      joinedAt: new Date(),
    });

    const rows = await partyMembershipsRepository.listForSettings('company', company.id);

    expect(rows.find((r) => r.userId === rejoiner.id)?.approval).toBeNull();
  });

  it('keeps an approval with a deleted approver as an approval with null names', async () => {
    const company = await companyFactory();
    const joined = await userFactory();
    const owner = await userFactory();
    await companyMemberFactory({ companyId: company.id, userId: owner.id, role: 'owner' });
    const when = new Date();
    await companyMemberFactory({
      companyId: company.id,
      userId: joined.id,
      joinMethod: 'domain_match',
      joinedAt: when,
    });
    await db.insert(partyJoinRequests).values({
      partyType: 'company',
      partyId: company.id,
      userId: joined.id,
      status: 'approved',
      resolvedByUserId: null,
      resolvedAt: when,
    });

    const rows = await partyMembershipsRepository.listForSettings('company', company.id);

    expect(rows.find((r) => r.userId === joined.id)?.approval).toEqual({
      approvedAt: when,
      approverFirstName: null,
      approverLastName: null,
    });
  });

  it('drops the approver name when the approver user is soft-deleted', async () => {
    const company = await companyFactory();
    const approver = await userFactory({ firstName: 'Gone', lastName: 'Admin' });
    const joined = await userFactory();
    await companyMemberFactory({ companyId: company.id, userId: approver.id, role: 'admin' });
    const when = new Date();
    await companyMemberFactory({
      companyId: company.id,
      userId: joined.id,
      joinMethod: 'domain_match',
      joinedAt: when,
    });
    await db.insert(partyJoinRequests).values({
      partyType: 'company',
      partyId: company.id,
      userId: joined.id,
      status: 'approved',
      resolvedByUserId: approver.id,
      resolvedAt: when,
    });
    await db.update(users).set({ deletedAt: new Date() }).where(eq(users.id, approver.id));

    const rows = await partyMembershipsRepository.listForSettings('company', company.id);

    expect(rows.find((r) => r.userId === joined.id)?.approval).toEqual({
      approvedAt: when,
      approverFirstName: null,
      approverLastName: null,
    });
  });

  it('projects agency expert facts: rated, unrated-approved, in review, declined and no profile', async () => {
    const agency = await agencyFactory();
    const owner = await userFactory();
    const rated = await userFactory();
    const unrated = await userFactory();
    const applying = await userFactory();
    const declined = await userFactory();
    const noProfile = await userFactory();
    await agencyMemberFactory({ agencyId: agency.id, userId: owner.id, role: 'owner' });
    for (const u of [rated, unrated, applying, declined, noProfile]) {
      await agencyMemberFactory({ agencyId: agency.id, userId: u.id, role: 'expert' });
    }
    const ratedProfile = await expertFactory({ userId: rated.id });
    const unratedProfile = await expertFactory({ userId: unrated.id });
    const applyingProfile = await expertFactory({ userId: applying.id });
    const declinedProfile = await expertFactory({ userId: declined.id });
    await db
      .update(expertProfiles)
      .set({ agencyId: agency.id, ratingAverage: '4.6', ratingCount: 12, rateCents: 15_000 })
      .where(eq(expertProfiles.id, ratedProfile.id));
    await db
      .update(expertProfiles)
      .set({ agencyId: agency.id })
      .where(eq(expertProfiles.id, unratedProfile.id));
    await db
      .update(expertProfiles)
      .set({ agencyId: agency.id, applicationStatus: 'under_review', approvedAt: null })
      .where(eq(expertProfiles.id, applyingProfile.id));
    await db
      .update(expertProfiles)
      .set({ agencyId: agency.id, applicationStatus: 'rejected', approvedAt: null })
      .where(eq(expertProfiles.id, declinedProfile.id));

    const rows = await partyMembershipsRepository.listForSettings('agency', agency.id);
    const byUser = new Map(rows.map((r) => [r.userId, r.expert]));

    expect(byUser.get(rated.id)).toEqual({
      ratingAverage: '4.6',
      ratingCount: 12,
      applicationStatus: 'approved',
      rateCents: 15_000,
    });
    expect(byUser.get(unrated.id)).toEqual({
      ratingAverage: null,
      ratingCount: 0,
      applicationStatus: 'approved',
      rateCents: null,
    });
    expect(byUser.get(applying.id)).toEqual({
      ratingAverage: null,
      ratingCount: 0,
      applicationStatus: 'under_review',
      rateCents: null,
    });
    expect(byUser.get(declined.id)).toEqual({
      ratingAverage: null,
      ratingCount: 0,
      applicationStatus: 'rejected',
      rateCents: null,
    });
    expect(byUser.get(noProfile.id)).toBeNull();
    expect(byUser.get(owner.id)).toBeNull();
  });

  it("does not attribute another agency's expert profile to a member", async () => {
    const agency = await agencyFactory();
    const other = await agencyFactory();
    const member = await userFactory();
    await agencyMemberFactory({ agencyId: agency.id, userId: member.id, role: 'expert' });
    const profile = await expertFactory({ userId: member.id });
    await db
      .update(expertProfiles)
      .set({ agencyId: other.id })
      .where(eq(expertProfiles.id, profile.id));

    const rows = await partyMembershipsRepository.listForSettings('agency', agency.id);

    expect(rows.find((r) => r.userId === member.id)?.expert).toBeNull();
    // The profile exists, so the member does consult somewhere: only `expert` hides it.
    expect(rows.find((r) => r.userId === member.id)?.hasExpertProfile).toBe(true);
  });

  it('flags whether an agency member has ANY expert profile, and is null for a company (BAL-699)', async () => {
    const agency = await agencyFactory();
    const other = await agencyFactory();
    const owner = await userFactory();
    const consults = await userFactory();
    const elsewhere = await userFactory();
    await agencyMemberFactory({ agencyId: agency.id, userId: owner.id, role: 'owner' });
    await agencyMemberFactory({ agencyId: agency.id, userId: consults.id, role: 'expert' });
    await agencyMemberFactory({ agencyId: agency.id, userId: elsewhere.id, role: 'expert' });
    const mine = await expertFactory({ userId: consults.id });
    const theirs = await expertFactory({ userId: elsewhere.id });
    await db
      .update(expertProfiles)
      .set({ agencyId: agency.id })
      .where(eq(expertProfiles.id, mine.id));
    await db
      .update(expertProfiles)
      .set({ agencyId: other.id, applicationStatus: 'rejected', approvedAt: null })
      .where(eq(expertProfiles.id, theirs.id));

    const rows = await partyMembershipsRepository.listForSettings('agency', agency.id);
    const flags = new Map(rows.map((r) => [r.userId, r.hasExpertProfile]));

    expect(flags.get(owner.id)).toBe(false);
    expect(flags.get(consults.id)).toBe(true);
    expect(flags.get(elsewhere.id)).toBe(true);

    const company = await companyFactory();
    await companyMemberFactory({ companyId: company.id, userId: consults.id, role: 'owner' });
    const companyRows = await partyMembershipsRepository.listForSettings('company', company.id);
    expect(companyRows.map((r) => r.hasExpertProfile)).toEqual([null]);
  });
});

describe('partyMembershipsRepository.listLiveAgencyIds (BAL-699)', () => {
  it('returns the live agency ids oldest membership first, ties broken by id', async () => {
    const user = await userFactory();
    const [older, middle, newest, removed] = await Promise.all([
      agencyFactory(),
      agencyFactory(),
      agencyFactory(),
      agencyFactory(),
    ]);
    const rows = [];
    for (const agency of [newest, older, middle, removed]) {
      rows.push(await agencyMemberFactory({ agencyId: agency.id, userId: user.id, role: 'admin' }));
    }
    const joinedAtByAgency = new Map([
      [older.id, new Date('2026-01-01T00:00:00Z')],
      [middle.id, new Date('2026-02-01T00:00:00Z')],
      [newest.id, new Date('2026-03-01T00:00:00Z')],
      [removed.id, new Date('2025-12-01T00:00:00Z')],
    ]);
    for (const row of rows) {
      await db
        .update(agencyMembers)
        .set({
          joinedAt: joinedAtByAgency.get(row.agencyId),
          ...(row.agencyId === removed.id
            ? { deletedAt: new Date(), deletedByUserId: user.id }
            : {}),
        })
        .where(eq(agencyMembers.id, row.id));
    }

    expect(await partyMembershipsRepository.listLiveAgencyIds(user.id)).toEqual([
      older.id,
      middle.id,
      newest.id,
    ]);
  });

  it('returns an empty list for a user who belongs to no agency', async () => {
    const user = await userFactory();

    expect(await partyMembershipsRepository.listLiveAgencyIds(user.id)).toEqual([]);
  });

  it("does not return another user's agencies", async () => {
    const agency = await agencyFactory();
    const member = await userFactory();
    const stranger = await userFactory();
    await agencyMemberFactory({ agencyId: agency.id, userId: member.id, role: 'owner' });

    expect(await partyMembershipsRepository.listLiveAgencyIds(stranger.id)).toEqual([]);
  });
});

describe.each([
  { partyType: 'company', baseRole: 'member' },
  { partyType: 'agency', baseRole: 'expert' },
] as const)(
  'partyMembershipsRepository.changeRole ($partyType, BAL-684)',
  ({ partyType, baseRole }) => {
    async function seed(
      role: string
    ): Promise<{ partyId: string; actorId: string; targetId: string }> {
      const actor = await userFactory();
      const target = await userFactory();
      if (partyType === 'company') {
        const company = await companyFactory();
        await companyMemberFactory({ companyId: company.id, userId: actor.id, role: 'owner' });
        await companyMemberFactory({
          companyId: company.id,
          userId: target.id,
          role: role as 'admin' | 'member',
        });
        return { partyId: company.id, actorId: actor.id, targetId: target.id };
      }
      const agency = await agencyFactory();
      await agencyMemberFactory({ agencyId: agency.id, userId: actor.id, role: 'owner' });
      await agencyMemberFactory({
        agencyId: agency.id,
        userId: target.id,
        role: role as 'admin' | 'expert',
      });
      return { partyId: agency.id, actorId: actor.id, targetId: target.id };
    }

    const input = (
      ctx: { partyId: string; actorId: string; targetId: string },
      fromRole: string,
      toRole: string
    ): Parameters<typeof partyMembershipsRepository.changeRole>[0] => ({
      partyType,
      partyId: ctx.partyId,
      userId: ctx.targetId,
      fromRole,
      toRole,
      actorUserId: ctx.actorId,
    });

    const liveRole = (ctx: { partyId: string; targetId: string }): Promise<string | undefined> =>
      partyMembershipsRepository.getMemberRole(partyType, ctx.partyId, ctx.targetId);

    it('changes the role and writes exactly one audit row with actor, from and to', async () => {
      const ctx = await seed(baseRole);

      const result = await partyMembershipsRepository.changeRole(input(ctx, baseRole, 'admin'));

      if (result.outcome !== 'changed') throw new Error(`expected changed, got ${result.outcome}`);
      await expect(liveRole(ctx)).resolves.toBe('admin');
      const audits = (await auditRowsForEntity(result.membershipId)).filter(
        (a) => a.action === 'party_membership.role_changed'
      );
      expect(audits).toHaveLength(1);
      expect(audits[0]?.id).toBe(result.auditEventId);
      expect(audits[0]?.actorUserId).toBe(ctx.actorId);
      expect(audits[0]?.entityType).toBe(`${partyType}_member`);
      expect(audits[0]?.metadata).toEqual({
        partyType,
        partyId: ctx.partyId,
        userId: ctx.targetId,
        fromRole: baseRole,
        toRole: 'admin',
      });
    });

    it('demotes an admin back to the base role', async () => {
      const ctx = await seed('admin');

      const result = await partyMembershipsRepository.changeRole(input(ctx, 'admin', baseRole));

      expect(result.outcome).toBe('changed');
      await expect(liveRole(ctx)).resolves.toBe(baseRole);
    });

    it('is unchanged on a repeat and writes no second audit row', async () => {
      const ctx = await seed(baseRole);
      const first = await partyMembershipsRepository.changeRole(input(ctx, baseRole, 'admin'));
      if (first.outcome !== 'changed') throw new Error('expected changed');

      const second = await partyMembershipsRepository.changeRole(input(ctx, baseRole, 'admin'));

      expect(second).toEqual({ outcome: 'unchanged' });
      const audits = (await auditRowsForEntity(first.membershipId)).filter(
        (a) => a.action === 'party_membership.role_changed'
      );
      expect(audits).toHaveLength(1);
    });

    it('is stale when the role moved to something else concurrently, leaving it untouched', async () => {
      const ctx = await seed('admin');

      // The caller believed the target was the base role; they are already an admin, and the
      // requested role is the base role — neither the expected nor the requested role is live.
      const result = await partyMembershipsRepository.changeRole(input(ctx, baseRole, baseRole));

      expect(result).toEqual({ outcome: 'stale' });
      await expect(liveRole(ctx)).resolves.toBe('admin');
    });

    it('is stale for a soft-removed target', async () => {
      const ctx = await seed(baseRole);
      if (partyType === 'company') {
        await db
          .update(companyMembers)
          .set({ deletedAt: new Date(), deletedByUserId: ctx.actorId })
          .where(eq(companyMembers.userId, ctx.targetId));
      } else {
        await db
          .update(agencyMembers)
          .set({ deletedAt: new Date(), deletedByUserId: ctx.actorId })
          .where(eq(agencyMembers.userId, ctx.targetId));
      }

      const result = await partyMembershipsRepository.changeRole(input(ctx, baseRole, 'admin'));

      expect(result).toEqual({ outcome: 'stale' });
    });

    it('refuses the owner role on either side, leaving the role unchanged', async () => {
      const ctx = await seed(baseRole);

      await expect(
        partyMembershipsRepository.changeRole(input(ctx, baseRole, 'owner'))
      ).resolves.toEqual({ outcome: 'refused_owner' });
      await expect(liveRole(ctx)).resolves.toBe(baseRole);

      await expect(
        partyMembershipsRepository.changeRole({
          ...input(ctx, 'owner', baseRole),
          userId: ctx.actorId,
        })
      ).resolves.toEqual({ outcome: 'refused_owner' });
      await expect(
        partyMembershipsRepository.getMemberRole(partyType, ctx.partyId, ctx.actorId)
      ).resolves.toBe('owner');
    });

    it('throws on a role the party does not have', async () => {
      const ctx = await seed(baseRole);
      const wrongRole = partyType === 'company' ? 'expert' : 'member';

      await expect(
        partyMembershipsRepository.changeRole(input(ctx, baseRole, wrongRole))
      ).rejects.toThrow(/not an? (company|agency) role change/);
    });
  }
);

describe('partyMembershipsRepository.endCompanyMembership (BAL-690)', () => {
  interface RemovalCtx {
    companyId: string;
    actorId: string;
    targetId: string;
    targetEmail: string;
    membershipId: string;
  }

  async function seedRemoval(
    role: 'admin' | 'member' = 'member',
    joinMethod: 'invite' | 'domain_match' | 'owner' = 'invite'
  ): Promise<RemovalCtx> {
    const company = await companyFactory();
    const actor = await userFactory();
    await companyMemberFactory({
      companyId: company.id,
      userId: actor.id,
      role: 'owner',
      joinMethod: 'owner',
    });
    const targetEmail = `Dana-${randomUUID().slice(0, 8)}@Northwind.example`;
    const target = await userFactory({ email: targetEmail, firstName: 'Dana' });
    const membership = await companyMemberFactory({
      companyId: company.id,
      userId: target.id,
      role,
      joinMethod,
    });
    return {
      companyId: company.id,
      actorId: actor.id,
      targetId: target.id,
      targetEmail,
      membershipId: membership.id,
    };
  }

  function endInput(
    ctx: RemovalCtx,
    expectedRole = 'member'
  ): Parameters<typeof partyMembershipsRepository.endCompanyMembership>[0] {
    return {
      companyId: ctx.companyId,
      userId: ctx.targetId,
      actorUserId: ctx.actorId,
      expectedRole,
    };
  }

  async function removedAudits(membershipId: string): Promise<(typeof auditEvents.$inferSelect)[]> {
    return db
      .select()
      .from(auditEvents)
      .where(
        and(
          eq(auditEvents.entityId, membershipId),
          eq(auditEvents.action, 'party_membership.removed')
        )
      );
  }

  async function liveMembershipCount(userId: string): Promise<number> {
    const rows = await db
      .select({ id: companyMembers.id })
      .from(companyMembers)
      .where(and(eq(companyMembers.userId, userId), isNull(companyMembers.deletedAt)));
    return rows.length;
  }

  it.each(['invite', 'domain_match'] as const)(
    'removes a %s member: soft-deletes the row, audits once, capabilities fail afterwards',
    async (joinMethod) => {
      const ctx = await seedRemoval('member', joinMethod);

      const result = await partyMembershipsRepository.endCompanyMembership(endInput(ctx));

      if (result.outcome !== 'removed') throw new Error(`expected removed, got ${result.outcome}`);
      expect(result).toMatchObject({
        membershipId: ctx.membershipId,
        removedRole: 'member',
        joinMethod,
      });
      const [row] = await db
        .select()
        .from(companyMembers)
        .where(eq(companyMembers.id, ctx.membershipId));
      expect(row?.deletedAt).not.toBeNull();
      expect(row?.deletedByUserId).toBe(ctx.actorId);
      await expect(
        partyMembershipsRepository.getMemberRole('company', ctx.companyId, ctx.targetId)
      ).resolves.toBeUndefined();

      const audits = await removedAudits(ctx.membershipId);
      expect(audits).toHaveLength(1);
      expect(audits[0]).toMatchObject({
        id: result.auditEventId,
        actorUserId: ctx.actorId,
        entityType: 'company_member',
        metadata: {
          partyType: 'company',
          partyId: ctx.companyId,
          userId: ctx.targetId,
          removedRole: 'member',
          joinMethod,
        },
      });
    }
  );

  it('removes an admin when the caller expects the admin role', async () => {
    const ctx = await seedRemoval('admin');

    const result = await partyMembershipsRepository.endCompanyMembership(endInput(ctx, 'admin'));

    expect(result).toMatchObject({ outcome: 'removed', removedRole: 'admin' });
  });

  it('a repeat call is not_found and writes no second audit row', async () => {
    const ctx = await seedRemoval();
    await partyMembershipsRepository.endCompanyMembership(endInput(ctx));

    await expect(partyMembershipsRepository.endCompanyMembership(endInput(ctx))).resolves.toEqual({
      outcome: 'not_found',
    });
    expect(await removedAudits(ctx.membershipId)).toHaveLength(1);
  });

  it('refuses the owner and writes nothing', async () => {
    const ctx = await seedRemoval();
    const [owner] = await db
      .select()
      .from(companyMembers)
      .where(
        and(eq(companyMembers.companyId, ctx.companyId), eq(companyMembers.userId, ctx.actorId))
      );

    const result = await partyMembershipsRepository.endCompanyMembership({
      ...endInput(ctx),
      userId: ctx.actorId,
      expectedRole: 'owner',
    });

    expect(result).toEqual({ outcome: 'refused_owner' });
    expect(owner?.deletedAt).toBeNull();
    await expect(
      partyMembershipsRepository.getMemberRole('company', ctx.companyId, ctx.actorId)
    ).resolves.toBe('owner');
    expect(await removedAudits(owner?.id ?? randomUUID())).toHaveLength(0);
  });

  it('is stale when the role changed since the caller gated on it, and writes nothing', async () => {
    const ctx = await seedRemoval('admin');
    const invited = await partyInvitesRepository.createMany({
      partyType: 'company',
      partyId: ctx.companyId,
      emails: [ctx.targetEmail],
      invitedByUserId: ctx.actorId,
    });

    const result = await partyMembershipsRepository.endCompanyMembership(endInput(ctx, 'member'));

    expect(result).toEqual({ outcome: 'stale' });
    expect(invited.outcome).toBe('created');
    await expect(
      partyMembershipsRepository.getMemberRole('company', ctx.companyId, ctx.targetId)
    ).resolves.toBe('admin');
    expect(await removedAudits(ctx.membershipId)).toHaveLength(0);
    const liveInvites = await db
      .select({ id: partyInvites.id })
      .from(partyInvites)
      .where(and(eq(partyInvites.partyId, ctx.companyId), isNull(partyInvites.deletedAt)));
    expect(liveInvites).toHaveLength(1);
  });

  it('is not_found for a user who was never a member', async () => {
    const ctx = await seedRemoval();
    const stranger = await userFactory();

    await expect(
      partyMembershipsRepository.endCompanyMembership({ ...endInput(ctx), userId: stranger.id })
    ).resolves.toEqual({ outcome: 'not_found' });
  });

  it('keeps the account, and gives a person with no other company a personal workspace', async () => {
    const ctx = await seedRemoval();
    await db
      .update(users)
      .set({ activeCompanyId: ctx.companyId })
      .where(eq(users.id, ctx.targetId));
    const [before] = await db.select().from(users).where(eq(users.id, ctx.targetId));

    const result = await partyMembershipsRepository.endCompanyMembership(endInput(ctx));

    if (result.outcome !== 'removed') throw new Error('expected removed');
    const [after] = await db.select().from(users).where(eq(users.id, ctx.targetId));
    expect(after).toMatchObject({
      deletedAt: null,
      email: before?.email,
      activeCompanyId: null,
    });
    expect(result.personalWorkspaceId).not.toBeNull();
    const [workspace] = await db
      .select()
      .from(companies)
      .where(eq(companies.id, result.personalWorkspaceId ?? randomUUID()));
    expect(workspace).toMatchObject({ isPersonal: true, name: "Dana's Workspace" });
    const [ownerRow] = await db
      .select()
      .from(companyMembers)
      .where(
        and(
          eq(companyMembers.companyId, result.personalWorkspaceId ?? randomUUID()),
          eq(companyMembers.userId, ctx.targetId)
        )
      );
    expect(ownerRow).toMatchObject({
      role: 'owner',
      joinMethod: 'personal_workspace',
      deletedAt: null,
    });
    expect(await liveMembershipCount(ctx.targetId)).toBe(1);
  });

  it('creates no workspace when another live membership remains', async () => {
    const ctx = await seedRemoval();
    const other = await companyFactory();
    await companyMemberFactory({ companyId: other.id, userId: ctx.targetId, role: 'member' });

    const result = await partyMembershipsRepository.endCompanyMembership(endInput(ctx));

    if (result.outcome !== 'removed') throw new Error('expected removed');
    expect(result.personalWorkspaceId).toBeNull();
    expect(await liveMembershipCount(ctx.targetId)).toBe(1);
  });

  it('leaves active_company_id alone when it names a different company', async () => {
    const ctx = await seedRemoval();
    const other = await companyFactory();
    await companyMemberFactory({ companyId: other.id, userId: ctx.targetId, role: 'member' });
    await db.update(users).set({ activeCompanyId: other.id }).where(eq(users.id, ctx.targetId));

    await partyMembershipsRepository.endCompanyMembership(endInput(ctx));

    const [after] = await db.select().from(users).where(eq(users.id, ctx.targetId));
    expect(after?.activeCompanyId).toBe(other.id);
  });

  it("cancels the person's sent and staged invites to this company, and only those", async () => {
    const ctx = await seedRemoval();
    const otherCompany = await companyFactory();
    const otherInviter = await userFactory();
    const sent = await partyInvitesRepository.createMany({
      partyType: 'company',
      partyId: ctx.companyId,
      emails: [ctx.targetEmail],
      invitedByUserId: ctx.actorId,
    });
    const elsewhere = await partyInvitesRepository.createMany({
      partyType: 'company',
      partyId: otherCompany.id,
      emails: [ctx.targetEmail],
      invitedByUserId: otherInviter.id,
    });
    if (sent.outcome !== 'created' || elsewhere.outcome !== 'created') {
      throw new Error('expected created');
    }

    const result = await partyMembershipsRepository.endCompanyMembership(endInput(ctx));

    if (result.outcome !== 'removed') throw new Error('expected removed');
    expect(result.cancelledInviteIds).toEqual(sent.invites.map((invite) => invite.id));
    const rows = await db.select().from(partyInvites);
    const byParty = (partyId: string): (typeof partyInvites.$inferSelect)[] =>
      rows.filter((row) => row.partyId === partyId);
    expect(byParty(ctx.companyId).every((row) => row.deletedAt !== null)).toBe(true);
    expect(byParty(otherCompany.id).every((row) => row.deletedAt === null)).toBe(true);
    const cancelAudits = await db
      .select()
      .from(auditEvents)
      .where(eq(auditEvents.action, 'party_invite.cancelled'));
    expect(cancelAudits).toHaveLength(1);
    expect(cancelAudits[0]).toMatchObject({
      actorUserId: ctx.actorId,
      metadata: { reason: 'member_removed', partyId: ctx.companyId },
    });
  });

  it("leaves the person's requests and booked meetings byte-identical", async () => {
    const ctx = await seedRemoval();
    const request = await projectRequestFactory({
      companyId: ctx.companyId,
      createdByUserId: ctx.targetId,
    });
    const { meeting } = await meetingFactory();
    const requestBefore = await db
      .select()
      .from(projectRequests)
      .where(eq(projectRequests.id, request.id));
    const meetingBefore = await db.select().from(meetings).where(eq(meetings.id, meeting.id));

    await partyMembershipsRepository.endCompanyMembership(endInput(ctx));

    expect(
      await db.select().from(projectRequests).where(eq(projectRequests.id, request.id))
    ).toEqual(requestBefore);
    expect(await db.select().from(meetings).where(eq(meetings.id, meeting.id))).toEqual(
      meetingBefore
    );
  });

  /**
   * The harness runs on ONE connection, so a genuine two-session race cannot be staged here.
   * What can be proven is the lock itself: wrap the transaction handle the repository opens,
   * record each `select` as `<table>:lock|read` (lock = `.for('update')`), and assert the
   * person's `users` row is locked BEFORE the other-live-membership read that decides on a
   * personal workspace. That ordering is what serialises two concurrent removals.
   */
  function recordSelects(events: string[]): () => void {
    const original = db.transaction.bind(db) as (
      run: (tx: unknown) => Promise<unknown>
    ) => Promise<unknown>;
    const spy = vi.spyOn(db, 'transaction').mockImplementation(((
      run: (tx: unknown) => Promise<unknown>
    ) =>
      original((tx) =>
        run(
          new Proxy(tx as object, {
            get(target, prop) {
              const value = Reflect.get(target, prop, target) as unknown;
              if (prop !== 'select' || typeof value !== 'function') return value;
              return (...args: unknown[]): unknown =>
                traceSelect(
                  (value as (...a: unknown[]) => unknown).apply(target, args),
                  { table: '', locked: false },
                  events
                );
            },
          })
        )
      )) as unknown as typeof db.transaction);
    return () => spy.mockRestore();
  }

  function traceSelect(
    builder: unknown,
    state: { table: string; locked: boolean },
    events: string[]
  ): unknown {
    if (typeof builder !== 'object' || builder === null) return builder;
    return new Proxy(builder, {
      get(target, prop) {
        const value = Reflect.get(target, prop, target) as unknown;
        if (prop === 'then' && typeof value === 'function') {
          return (...args: unknown[]): unknown => {
            events.push(`${state.table}:${state.locked ? 'lock' : 'read'}`);
            return (value as (...a: unknown[]) => unknown).apply(target, args);
          };
        }
        if (typeof value !== 'function') return value;
        return (...args: unknown[]): unknown => {
          if (prop === 'from')
            state.table = getTableName(args[0] as Parameters<typeof getTableName>[0]);
          if (prop === 'for') state.locked = true;
          return traceSelect(
            (value as (...a: unknown[]) => unknown).apply(target, args),
            state,
            events
          );
        };
      },
    });
  }

  it("locks the removed person's users row before reading their other memberships", async () => {
    const ctx = await seedRemoval();
    const events: string[] = [];
    const restore = recordSelects(events);
    try {
      await partyMembershipsRepository.endCompanyMembership(endInput(ctx));
    } finally {
      restore();
    }

    expect(events.filter((event) => event === 'users:lock')).toHaveLength(1);
    const lockAt = events.indexOf('users:lock');
    const otherMembershipReadAt = events.lastIndexOf('company_members:read');
    expect(lockAt).toBeGreaterThanOrEqual(0);
    expect(otherMembershipReadAt).toBeGreaterThan(lockAt);
  });

  it('two removals of one person across companies leave exactly one personal workspace', async () => {
    const first = await seedRemoval();
    const secondCompany = await companyFactory();
    const secondActor = await userFactory();
    await companyMemberFactory({
      companyId: secondCompany.id,
      userId: secondActor.id,
      role: 'owner',
      joinMethod: 'owner',
    });
    await companyMemberFactory({
      companyId: secondCompany.id,
      userId: first.targetId,
      role: 'member',
    });

    const a = await partyMembershipsRepository.endCompanyMembership(endInput(first));
    const b = await partyMembershipsRepository.endCompanyMembership({
      companyId: secondCompany.id,
      userId: first.targetId,
      actorUserId: secondActor.id,
      expectedRole: 'member',
    });

    if (a.outcome !== 'removed' || b.outcome !== 'removed') throw new Error('expected removed');
    expect([a.personalWorkspaceId, b.personalWorkspaceId].filter((id) => id !== null)).toHaveLength(
      1
    );
    expect(await liveMembershipCount(first.targetId)).toBe(1);
  });
});

describe('partyMembershipsRepository.hasEverBeenCompanyMember (BAL-720)', () => {
  it('is true for a live member', async () => {
    const user = await userFactory();
    const company = await companyFactory();
    await companyMemberFactory({
      companyId: company.id,
      userId: user.id,
      role: 'member',
      joinMethod: 'invite',
    });

    await expect(
      partyMembershipsRepository.hasEverBeenCompanyMember(company.id, user.id)
    ).resolves.toBe(true);
  });

  it('is still true once the membership is soft-deleted', async () => {
    const user = await userFactory();
    const company = await companyFactory();
    const member = await companyMemberFactory({
      companyId: company.id,
      userId: user.id,
      role: 'member',
      joinMethod: 'invite',
    });
    await db
      .update(companyMembers)
      .set({ deletedAt: new Date(), deletedByUserId: user.id })
      .where(eq(companyMembers.id, member.id));

    await expect(
      partyMembershipsRepository.hasEverBeenCompanyMember(company.id, user.id)
    ).resolves.toBe(true);
  });

  it('is false for a user who never joined the company', async () => {
    const user = await userFactory();
    const company = await companyFactory();

    await expect(
      partyMembershipsRepository.hasEverBeenCompanyMember(company.id, user.id)
    ).resolves.toBe(false);
  });

  it('is false when the membership belongs to another company', async () => {
    const user = await userFactory();
    const company = await companyFactory();
    const otherCompany = await companyFactory();
    await companyMemberFactory({
      companyId: otherCompany.id,
      userId: user.id,
      role: 'member',
      joinMethod: 'invite',
    });

    await expect(
      partyMembershipsRepository.hasEverBeenCompanyMember(company.id, user.id)
    ).resolves.toBe(false);
  });
});
