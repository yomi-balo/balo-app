import { describe, it, expect, vi } from 'vitest';
import { randomUUID } from 'node:crypto';
import { and, eq, isNull, sql } from 'drizzle-orm';
import { CAPABILITIES } from '@balo/shared/authz';
import { db } from '../client';
import {
  companies,
  companyBillingDetails,
  companyMembers,
  users,
  auditEvents,
  industries,
  partyDomains,
  partyInvites,
} from '../schema';
import {
  userFactory,
  companyFactory,
  companyMemberFactory,
  agencyFactory,
} from '../test/factories';
import { expectConstraintViolation } from '../test/helpers/expect-check-violation';
import { companiesRepository } from './companies';
import { auditEventsRepository } from './audit-events';
import { partyDomainsRepository } from './party-domains';
import {
  insertUnsentCompanyInviteInTx,
  issueInviteInTx,
  lockPendingOwnerInvitesInTx,
  partyInvitesRepository,
} from './party-invites';
import { partyMembershipsRepository, type AssignCompanyOwnerInput } from './party-memberships';

/** company.join_mode_changed audit rows for a company id (test-local helper). */
async function joinModeAuditsFor(companyId: string): Promise<(typeof auditEvents.$inferSelect)[]> {
  return db
    .select()
    .from(auditEvents)
    .where(
      and(
        eq(auditEvents.entityType, 'company'),
        eq(auditEvents.entityId, companyId),
        eq(auditEvents.action, 'company.join_mode_changed')
      )
    );
}

/** Inserts a bare company row and returns its id. */
async function seedCompany(): Promise<string> {
  const [company] = await db
    .insert(companies)
    .values({ name: 'Acme Co', isPersonal: true })
    .returning();
  if (company === undefined) {
    throw new Error('company insert failed');
  }
  return company.id;
}

// ── companiesRepository.findOwnerByCompanyId ─────────────────────────

describe('companiesRepository.findOwnerByCompanyId', () => {
  it('returns the owner User for a company with an owner membership', async () => {
    const companyId = await seedCompany();
    const owner = await userFactory();
    await db.insert(companyMembers).values({ companyId, userId: owner.id, role: 'owner' });

    const found = await companiesRepository.findOwnerByCompanyId(companyId);

    expect(found.id).toBe(owner.id);
    // Full user shape hydrates (not a bare membership row).
    expect(found.email).toBe(owner.email);
    expect(found.firstName).toBe(owner.firstName);
  });

  it('throws a descriptive error when the company has no members', async () => {
    const companyId = await seedCompany();

    await expect(companiesRepository.findOwnerByCompanyId(companyId)).rejects.toThrow(
      `No owner found for company: ${companyId}`
    );
  });

  it('throws when the company has only a non-owner member (role filter, not any membership)', async () => {
    const companyId = await seedCompany();
    const member = await userFactory();
    await db.insert(companyMembers).values({ companyId, userId: member.id, role: 'member' });

    await expect(companiesRepository.findOwnerByCompanyId(companyId)).rejects.toThrow(
      `No owner found for company: ${companyId}`
    );
  });

  it('returns the owner even when the company also has a non-owner member', async () => {
    const companyId = await seedCompany();
    const owner = await userFactory();
    const member = await userFactory(); // distinct user — one live membership per (company, user)
    await db.insert(companyMembers).values([
      { companyId, userId: owner.id, role: 'owner' },
      { companyId, userId: member.id, role: 'member' },
    ]);

    const found = await companiesRepository.findOwnerByCompanyId(companyId);

    expect(found.id).toBe(owner.id);
  });

  it('excludes a soft-removed owner membership (BAL-345)', async () => {
    const companyId = await seedCompany();
    const owner = await userFactory();
    await companyMemberFactory({
      companyId,
      userId: owner.id,
      role: 'owner',
      deletedAt: new Date(),
      deletedByUserId: owner.id,
    });

    await expect(companiesRepository.findOwnerByCompanyId(companyId)).rejects.toThrow(
      /No owner found for company/
    );
  });

  it('throws for an unknown company id', async () => {
    await expect(companiesRepository.findOwnerByCompanyId(randomUUID())).rejects.toThrow(
      /No owner found for company/
    );
  });
});

// ── companiesRepository.findOwnerUserIdByCompanyId ───────────────────

describe('companiesRepository.findOwnerUserIdByCompanyId', () => {
  it("returns the owner's user id for a company with an owner membership", async () => {
    const companyId = await seedCompany();
    const owner = await userFactory();
    await db.insert(companyMembers).values({ companyId, userId: owner.id, role: 'owner' });

    const found = await companiesRepository.findOwnerUserIdByCompanyId(companyId);

    expect(found).toBe(owner.id);
  });

  it('returns undefined (does NOT throw) for a company with no live owner', async () => {
    const companyId = await seedCompany();

    await expect(
      companiesRepository.findOwnerUserIdByCompanyId(companyId)
    ).resolves.toBeUndefined();
  });

  it('excludes a soft-removed owner membership → undefined (BAL-345)', async () => {
    const companyId = await seedCompany();
    const owner = await userFactory();
    await companyMemberFactory({
      companyId,
      userId: owner.id,
      role: 'owner',
      deletedAt: new Date(),
      deletedByUserId: owner.id,
    });

    await expect(
      companiesRepository.findOwnerUserIdByCompanyId(companyId)
    ).resolves.toBeUndefined();
  });

  it('returns undefined when the only owner is a soft-deleted user', async () => {
    const companyId = await seedCompany();
    const owner = await userFactory({ deletedAt: new Date() });
    await companyMemberFactory({ companyId, userId: owner.id, role: 'owner' });

    await expect(
      companiesRepository.findOwnerUserIdByCompanyId(companyId)
    ).resolves.toBeUndefined();
  });
});

// ── companiesRepository.findByUserId (BAL-345 multi-membership) ──────────

describe('companiesRepository.findByUserId', () => {
  it('returns the personal-workspace owner company deterministically across multiple live memberships', async () => {
    const user = await userFactory();
    const personal = await companyFactory({ isPersonal: true, name: 'Personal WS' });
    const shared = await companyFactory({ isPersonal: false, name: 'Shared Org' });
    // Seed the domain-match member FIRST (earlier joinedAt) to prove role, not
    // insertion order, decides: native pg enum `role` sorts owner before member.
    await companyMemberFactory({
      companyId: shared.id,
      userId: user.id,
      role: 'member',
      joinMethod: 'domain_match',
    });
    await companyMemberFactory({
      companyId: personal.id,
      userId: user.id,
      role: 'owner',
      joinMethod: 'personal_workspace',
    });

    const company = await companiesRepository.findByUserId(user.id);
    expect(company?.id).toBe(personal.id);
  });

  it('excludes a soft-deleted membership', async () => {
    const user = await userFactory();
    const personal = await companyFactory({ isPersonal: true });
    const shared = await companyFactory({ isPersonal: false });
    // The owner membership is soft-removed → only the live member membership remains.
    await companyMemberFactory({
      companyId: personal.id,
      userId: user.id,
      role: 'owner',
      deletedAt: new Date(),
      deletedByUserId: user.id,
    });
    await companyMemberFactory({
      companyId: shared.id,
      userId: user.id,
      role: 'member',
      joinMethod: 'domain_match',
    });

    const company = await companiesRepository.findByUserId(user.id);
    expect(company?.id).toBe(shared.id);
  });

  it('returns undefined for a user with no live membership', async () => {
    const user = await userFactory();
    await expect(companiesRepository.findByUserId(user.id)).resolves.toBeUndefined();
  });
});

// ── companiesRepository.updateNameAndCountry (BAL-350 rename + BAL-712 country) ──
//
// NOTE: the `companies` table has NO `deleted_at` column (only `company_members`
// is soft-deletable — see schema/companies.ts), so there is no soft-delete
// "resurrection" case to assert here: the not-found guard is the only liveness
// check this table admits, and it is covered below.

describe('companiesRepository.updateNameAndCountry', () => {
  it('renames the company, sets its country, bumps updatedAt, and returns the updated row', async () => {
    const company = await companyFactory({
      name: 'Old Name',
      updatedAt: new Date('2020-01-01T00:00:00.000Z'),
    });
    expect(company.countryCode).toBeNull();

    const updated = await companiesRepository.updateNameAndCountry(company.id, {
      name: 'New Name',
      countryCode: 'AU',
    });

    expect(updated.id).toBe(company.id);
    expect(updated.name).toBe('New Name');
    expect(updated.countryCode).toBe('AU');
    // updatedAt is bumped past the seeded value.
    expect(updated.updatedAt.getTime()).toBeGreaterThan(
      new Date('2020-01-01T00:00:00.000Z').getTime()
    );

    // Both columns are persisted, not just reflected in the returned row.
    const reread = await companiesRepository.findById(company.id);
    expect(reread?.name).toBe('New Name');
    expect(reread?.countryCode).toBe('AU');
  });

  it('throws for an unknown company id', async () => {
    await expect(
      companiesRepository.updateNameAndCountry(randomUUID(), {
        name: 'Whatever',
        countryCode: 'AU',
      })
    ).rejects.toThrow(/Company not found/);
  });

  it('scopes the write to the target id and leaves other companies untouched', async () => {
    const target = await companyFactory({ name: 'Target Co' });
    const other = await companyFactory({ name: 'Bystander Co' });

    await companiesRepository.updateNameAndCountry(target.id, {
      name: 'Renamed Co',
      countryCode: 'NZ',
    });

    const otherAfter = await companiesRepository.findById(other.id);
    expect(otherAfter?.name).toBe('Bystander Co');
    expect(otherAfter?.countryCode).toBeNull();
  });

  it.each(['', 'au', 'AUS', ' A'])(
    'refuses the malformed country code %j and writes nothing',
    async (countryCode) => {
      const company = await companyFactory({ name: 'Old Name' });

      await expect(
        companiesRepository.updateNameAndCountry(company.id, { name: 'New Name', countryCode })
      ).rejects.toThrow(/countryCode must be an uppercase ISO 3166-1 alpha-2 code/);

      const reread = await companiesRepository.findById(company.id);
      expect(reread?.name).toBe('Old Name');
      expect(reread?.countryCode).toBeNull();
    }
  );
});

// ── companiesRepository.setDomainJoinMode (BAL-347 join-mode) ────────────

describe('companiesRepository.setDomainJoinMode', () => {
  it('changes the mode, bumps updatedAt, and writes a company.join_mode_changed audit', async () => {
    const admin = await userFactory();
    const company = await companyFactory({ domainJoinMode: 'auto' });

    const result = await companiesRepository.setDomainJoinMode(company.id, 'request', admin.id);

    expect(result).toEqual({ previous: 'auto', next: 'request', changed: true });

    const reread = await companiesRepository.findById(company.id);
    expect(reread?.domainJoinMode).toBe('request');

    const audits = await joinModeAuditsFor(company.id);
    expect(audits).toHaveLength(1);
    expect(audits[0]?.actorUserId).toBe(admin.id);
    expect(audits[0]?.metadata).toEqual({ from: 'auto', to: 'request' });
  });

  it('is a no-op when the mode is unchanged — no write, no audit', async () => {
    const admin = await userFactory();
    const company = await companyFactory({ domainJoinMode: 'request' });

    const result = await companiesRepository.setDomainJoinMode(company.id, 'request', admin.id);

    expect(result).toEqual({ previous: 'request', next: 'request', changed: false });
    await expect(joinModeAuditsFor(company.id)).resolves.toHaveLength(0);
  });

  it('throws for an unknown company id', async () => {
    const admin = await userFactory();
    await expect(
      companiesRepository.setDomainJoinMode(randomUUID(), 'off', admin.id)
    ).rejects.toThrow(/Company not found/);
  });
});

// ── companiesRepository.promoteToOrganization (BAL-369 / ADR-1038) ───────

describe('companiesRepository.promoteToOrganization', () => {
  /** Live party_domains rows owned by a company party. */
  async function liveDomainsForCompany(
    companyId: string
  ): Promise<(typeof partyDomains.$inferSelect)[]> {
    return db
      .select()
      .from(partyDomains)
      .where(
        and(
          eq(partyDomains.partyType, 'company'),
          eq(partyDomains.partyId, companyId),
          isNull(partyDomains.deletedAt)
        )
      );
  }

  /** Audit rows for a given entity + action (test-local helper). */
  async function auditsFor(
    entityType: string,
    entityId: string,
    action: string
  ): Promise<(typeof auditEvents.$inferSelect)[]> {
    return db
      .select()
      .from(auditEvents)
      .where(
        and(
          eq(auditEvents.entityType, entityType),
          eq(auditEvents.entityId, entityId),
          eq(auditEvents.action, action)
        )
      );
  }

  /** Directly seed a competing live party_domains claim (bypasses capture). */
  async function seedClaim(
    partyType: 'company' | 'agency',
    partyId: string,
    domain: string,
    createdByUserId: string
  ): Promise<void> {
    await db
      .insert(partyDomains)
      .values({ partyType, partyId, domain, source: 'auto_captured', createdByUserId });
  }

  it('promotes an unowned corporate domain: flips is_personal, sets name and country, claims the domain, writes both audits', async () => {
    const actor = await userFactory();
    const company = await companyFactory({ isPersonal: true, name: 'Personal WS' });

    const result = await companiesRepository.promoteToOrganization({
      companyId: company.id,
      name: 'Acme',
      domain: 'acme.io',
      countryCode: 'AU',
      actorUserId: actor.id,
    });

    expect(result.outcome).toBe('promoted');
    if (result.outcome !== 'promoted') throw new Error('expected promoted outcome');
    expect(result.company.isPersonal).toBe(false);
    expect(result.company.name).toBe('Acme');
    expect(result.company.countryCode).toBe('AU');

    // Persisted, not just reflected in the returned row.
    const reread = await companiesRepository.findById(company.id);
    expect(reread?.isPersonal).toBe(false);
    expect(reread?.name).toBe('Acme');
    expect(reread?.countryCode).toBe('AU');

    // Exactly one live party_domains row for this company, with the right source.
    const domains = await liveDomainsForCompany(company.id);
    expect(domains).toHaveLength(1);
    const [claim] = domains;
    if (claim === undefined) throw new Error('expected a domain claim');
    expect(claim.domain).toBe('acme.io');
    expect(claim.source).toBe('auto_captured');
    expect(claim.createdByUserId).toBe(actor.id);

    // BOTH audits: the capture audit (keyed on the party_domains row) AND the promote
    // audit (keyed on the company).
    const captureAudits = await auditsFor('party_domain', claim.id, 'party_domain.captured');
    expect(captureAudits).toHaveLength(1);

    const promoteAudits = await auditsFor(
      'company',
      company.id,
      'company.promoted_to_organization'
    );
    expect(promoteAudits).toHaveLength(1);
    const [promoteAudit] = promoteAudits;
    if (promoteAudit === undefined) throw new Error('expected a promote audit');
    expect(promoteAudit.actorUserId).toBe(actor.id);
    expect(promoteAudit.metadata).toEqual({ domain: 'acme.io', name: 'Acme', countryCode: 'AU' });
  });

  it('same-type collision (another company owns the domain) → domain_conflict_same_type, no write', async () => {
    const actor = await userFactory();
    const otherOwner = await userFactory();
    const otherCompany = await companyFactory();
    await seedClaim('company', otherCompany.id, 'acme.io', otherOwner.id);

    const company = await companyFactory({ isPersonal: true, name: 'Personal WS' });

    const result = await companiesRepository.promoteToOrganization({
      companyId: company.id,
      name: 'Acme',
      domain: 'acme.io',
      countryCode: 'AU',
      actorUserId: actor.id,
    });

    expect(result.outcome).toBe('domain_conflict_same_type');

    // The personal company is untouched.
    const reread = await companiesRepository.findById(company.id);
    expect(reread?.isPersonal).toBe(true);
    expect(reread?.name).toBe('Personal WS');
    expect(reread?.countryCode).toBeNull();

    // No claim created for our company; no promote audit.
    await expect(liveDomainsForCompany(company.id)).resolves.toHaveLength(0);
    await expect(
      auditsFor('company', company.id, 'company.promoted_to_organization')
    ).resolves.toHaveLength(0);
  });

  it('other-type collision (an agency owns the domain) → domain_conflict_other_type, no write', async () => {
    const actor = await userFactory();
    const agencyOwner = await userFactory();
    const agency = await agencyFactory();
    await seedClaim('agency', agency.id, 'acme.io', agencyOwner.id);

    const company = await companyFactory({ isPersonal: true, name: 'Personal WS' });

    const result = await companiesRepository.promoteToOrganization({
      companyId: company.id,
      name: 'Acme',
      domain: 'acme.io',
      countryCode: 'AU',
      actorUserId: actor.id,
    });

    expect(result.outcome).toBe('domain_conflict_other_type');

    // The personal company is untouched; no claim; no promote audit.
    const reread = await companiesRepository.findById(company.id);
    expect(reread?.isPersonal).toBe(true);
    expect(reread?.name).toBe('Personal WS');
    expect(reread?.countryCode).toBeNull();
    await expect(liveDomainsForCompany(company.id)).resolves.toHaveLength(0);
    await expect(
      auditsFor('company', company.id, 'company.promoted_to_organization')
    ).resolves.toHaveLength(0);
  });

  it('transient race (owner freed mid-op) → domain_conflict_retryable, no write', async () => {
    const actor = await userFactory();
    const otherOwner = await userFactory();
    const otherCompany = await companyFactory();
    // A live competing claim makes capture() genuinely return skipped:already_claimed.
    await seedClaim('company', otherCompany.id, 'acme.io', otherOwner.id);

    const company = await companyFactory({ isPersonal: true, name: 'Personal WS' });

    // Simulate the cross-tx TOCTOU: the owner-resolution SELECT sees the slot freed by a
    // concurrent soft-delete → findActiveByDomain returns undefined exactly once. Same
    // in-file vi.spyOn pattern the atomicity tests use on auditEventsRepository.record;
    // documented so a future reader does not "fix" the spy — the branch is a real
    // cross-transaction race, not deterministically reproducible by data alone.
    const spy = vi
      .spyOn(partyDomainsRepository, 'findActiveByDomain')
      .mockResolvedValueOnce(undefined);

    const result = await companiesRepository.promoteToOrganization({
      companyId: company.id,
      name: 'Acme',
      domain: 'acme.io',
      countryCode: 'AU',
      actorUserId: actor.id,
    });

    spy.mockRestore();

    expect(result.outcome).toBe('domain_conflict_retryable');

    // Our company is untouched (still personal, original name); nothing was written.
    const reread = await companiesRepository.findById(company.id);
    expect(reread?.isPersonal).toBe(true);
    expect(reread?.name).toBe('Personal WS');
    expect(reread?.countryCode).toBeNull();
    await expect(liveDomainsForCompany(company.id)).resolves.toHaveLength(0);
    await expect(
      auditsFor('company', company.id, 'company.promoted_to_organization')
    ).resolves.toHaveLength(0);
  });

  it('standing release/re-claim: a soft-deleted competing claim frees the slot → promote SUCCEEDS', async () => {
    const actor = await userFactory();
    const otherOwner = await userFactory();
    const otherCompany = await companyFactory();
    // A competing company claims acme.io first, then the claim is RELEASED (a staff
    // removal soft-deletes the mapping — modelled here by stamping deleted_at). The
    // partial-unique index is partial on `deleted_at IS NULL`, so the slot is now free.
    await seedClaim('company', otherCompany.id, 'acme.io', otherOwner.id);
    await db
      .update(partyDomains)
      .set({ deletedAt: new Date(), deletedByUserId: otherOwner.id })
      .where(eq(partyDomains.domain, 'acme.io'));

    const company = await companyFactory({ isPersonal: true, name: 'Personal WS' });

    const result = await companiesRepository.promoteToOrganization({
      companyId: company.id,
      name: 'Acme',
      domain: 'acme.io',
      countryCode: 'AU',
      actorUserId: actor.id,
    });

    // capture()'s onConflictDoNothing arbiter re-claims the freed slot automatically.
    expect(result.outcome).toBe('promoted');
    const reread = await companiesRepository.findById(company.id);
    expect(reread?.isPersonal).toBe(false);
    expect(reread?.name).toBe('Acme');

    // Exactly ONE live claim now, owned by OUR company (the soft-deleted one stays dead).
    const domains = await liveDomainsForCompany(company.id);
    expect(domains).toHaveLength(1);
    const [claim] = domains;
    if (claim === undefined) throw new Error('expected a domain claim');
    expect(claim.domain).toBe('acme.io');
    expect(claim.createdByUserId).toBe(actor.id);

    // The promote audit is written.
    await expect(
      auditsFor('company', company.id, 'company.promoted_to_organization')
    ).resolves.toHaveLength(1);
  });

  it('rolls the whole tx back when the audit insert throws (atomicity)', async () => {
    const actor = await userFactory();
    const company = await companyFactory({ isPersonal: true, name: 'Personal WS' });

    // The first record() call inside the tx is capture's party_domain.captured audit;
    // rejecting it must roll back the claim insert AND leave the company personal.
    const spy = vi
      .spyOn(auditEventsRepository, 'record')
      .mockRejectedValueOnce(new Error('audit boom'));

    await expect(
      companiesRepository.promoteToOrganization({
        companyId: company.id,
        name: 'Acme',
        domain: 'acme.io',
        countryCode: 'AU',
        actorUserId: actor.id,
      })
    ).rejects.toThrow('audit boom');

    spy.mockRestore();

    // Nothing persisted: no claim, company still personal with its original name.
    await expect(liveDomainsForCompany(company.id)).resolves.toHaveLength(0);
    const reread = await companiesRepository.findById(company.id);
    expect(reread?.isPersonal).toBe(true);
    expect(reread?.name).toBe('Personal WS');
    expect(reread?.countryCode).toBeNull();
  });

  it('rolls the company UPDATE back too when the PROMOTE audit (step 4) throws (atomicity)', async () => {
    const actor = await userFactory();
    const company = await companyFactory({ isPersonal: true, name: 'Personal WS' });

    // Let capture's party_domain.captured audit (the 1st record() call) succeed, then
    // reject the promote audit (the 2nd call) — which fires AFTER the is_personal/name
    // UPDATE. This exercises the step-3→step-4 rollback path the first atomicity test
    // cannot reach: it proves the company UPDATE itself rolls back, not just the claim.
    const originalRecord = auditEventsRepository.record;
    const spy = vi
      .spyOn(auditEventsRepository, 'record')
      .mockImplementationOnce(originalRecord)
      .mockRejectedValueOnce(new Error('promote audit boom'));

    await expect(
      companiesRepository.promoteToOrganization({
        companyId: company.id,
        name: 'Acme',
        domain: 'acme.io',
        countryCode: 'AU',
        actorUserId: actor.id,
      })
    ).rejects.toThrow('promote audit boom');

    spy.mockRestore();

    // Whole tx rolled back: company reverted to personal + original name (the UPDATE
    // undone), the claim insert undone, and no promote audit persisted.
    const reread = await companiesRepository.findById(company.id);
    expect(reread?.isPersonal).toBe(true);
    expect(reread?.name).toBe('Personal WS');
    expect(reread?.countryCode).toBeNull();
    await expect(liveDomainsForCompany(company.id)).resolves.toHaveLength(0);
    await expect(
      auditsFor('company', company.id, 'company.promoted_to_organization')
    ).resolves.toHaveLength(0);
  });

  it('is idempotent when the domain is already owned by THIS company → promoted', async () => {
    const actor = await userFactory();
    const company = await companyFactory({ isPersonal: true, name: 'Personal WS' });
    // Pre-seed the claim already owned by THIS company (capture will resolve
    // already_owned, and promote proceeds).
    await seedClaim('company', company.id, 'acme.io', actor.id);

    const result = await companiesRepository.promoteToOrganization({
      companyId: company.id,
      name: 'Acme',
      domain: 'acme.io',
      countryCode: 'AU',
      actorUserId: actor.id,
    });

    expect(result.outcome).toBe('promoted');
    const reread = await companiesRepository.findById(company.id);
    expect(reread?.isPersonal).toBe(false);
    expect(reread?.name).toBe('Acme');

    expect(reread?.countryCode).toBe('AU');

    // Still exactly one live claim (no duplicate insert on the idempotent path).
    await expect(liveDomainsForCompany(company.id)).resolves.toHaveLength(1);
    // The promote audit is written even on the idempotent claim path.
    await expect(
      auditsFor('company', company.id, 'company.promoted_to_organization')
    ).resolves.toHaveLength(1);
  });

  it('refuses a malformed country code before claiming the domain, writing nothing', async () => {
    const actor = await userFactory();
    const company = await companyFactory({ isPersonal: true, name: 'Personal WS' });

    await expect(
      companiesRepository.promoteToOrganization({
        companyId: company.id,
        name: 'Acme',
        domain: 'acme.io',
        countryCode: '',
        actorUserId: actor.id,
      })
    ).rejects.toThrow(/countryCode must be an uppercase ISO 3166-1 alpha-2 code/);

    const reread = await companiesRepository.findById(company.id);
    expect(reread?.isPersonal).toBe(true);
    expect(reread?.countryCode).toBeNull();
    await expect(liveDomainsForCompany(company.id)).resolves.toHaveLength(0);
  });
});

describe('companiesRepository.findNameById — the PROJECTED display read (BAL-388)', () => {
  it('returns exactly id + name, and nothing else from the row', async () => {
    const companyId = await seedCompany();

    const row = await companiesRepository.findNameById(companyId);

    if (row === undefined) throw new Error('expected a display row');
    expect(Object.keys(row).sort()).toEqual(['id', 'name']);
    expect(row.name).toBe('Acme Co');
  });

  it('returns undefined for an unknown id', async () => {
    await expect(companiesRepository.findNameById(randomUUID())).resolves.toBeUndefined();
  });
});

describe('companiesRepository.findSummariesByIds — the PROJECTED batch read (BAL-494)', () => {
  it('returns id + name + isPersonal for the requested subset, and nothing else', async () => {
    const alpha = await companyFactory({ name: 'Alpha Co', isPersonal: false });
    const beta = await companyFactory({ name: 'Beta Co', isPersonal: true });
    const unrequested = await companyFactory({ name: 'Gamma Co' });

    const rows = await companiesRepository.findSummariesByIds([alpha.id, beta.id]);

    expect(rows).toHaveLength(2);
    const byId = new Map(rows.map((r) => [r.id, r]));
    expect(byId.get(alpha.id)).toEqual({ id: alpha.id, name: 'Alpha Co', isPersonal: false });
    expect(byId.get(beta.id)).toEqual({ id: beta.id, name: 'Beta Co', isPersonal: true });
    expect(byId.has(unrequested.id)).toBe(false);

    // The key SET is the invariant — this row is destined for the session cookie, so a
    // widening regression must fail here rather than leak billing columns silently.
    const [firstRow] = rows;
    if (firstRow === undefined) throw new Error('expected a summary row');
    expect(Object.keys(firstRow).sort()).toEqual(['id', 'isPersonal', 'name']);
    // BAL-522: `billingEmail` replaced `stripeCustomerId` / `creditBalance` here when those
    // two were dropped — a negative assertion on a column that no longer exists is
    // vacuously green and pins nothing, so the leak guard is retargeted at the LIVE billing
    // column that a widened `select()` would now carry.
    expect(firstRow).not.toHaveProperty('billingEmail');
    expect(firstRow).not.toHaveProperty('domain');
    expect(firstRow).not.toHaveProperty('logoUrl');
  });

  it('short-circuits empty input to [] without touching the DB (an empty inArray is a SQL error)', async () => {
    await expect(companiesRepository.findSummariesByIds([])).resolves.toEqual([]);
  });

  it('skips unknown ids rather than throwing', async () => {
    const known = await companyFactory({ name: 'Known Co' });

    const rows = await companiesRepository.findSummariesByIds([known.id, randomUUID()]);

    expect(rows.map((r) => r.id)).toEqual([known.id]);
  });

  it('orders name asc, then id asc — deterministic for the workspace list', async () => {
    const zulu = await companyFactory({ name: 'Zulu Co' });
    const alpha = await companyFactory({ name: 'Alpha Co' });
    const mike = await companyFactory({ name: 'Mike Co' });

    // Requested in a deliberately unsorted order.
    const rows = await companiesRepository.findSummariesByIds([zulu.id, mike.id, alpha.id]);

    expect(rows.map((r) => r.name)).toEqual(['Alpha Co', 'Mike Co', 'Zulu Co']);
  });

  it('breaks a name tie on id asc', async () => {
    const first = await companyFactory({ name: 'Tie Co' });
    const second = await companyFactory({ name: 'Tie Co' });
    const expected = [first.id, second.id].sort((a, b) => (a < b ? -1 : 1));

    const rows = await companiesRepository.findSummariesByIds([second.id, first.id]);

    expect(rows.map((r) => r.id)).toEqual(expected);
  });

  it('accepts a readonly array (the derivation passes one straight through)', async () => {
    const company = await companyFactory({ name: 'Readonly Co' });
    const ids: readonly string[] = [company.id];

    await expect(companiesRepository.findSummariesByIds(ids)).resolves.toEqual([
      { id: company.id, name: 'Readonly Co', isPersonal: false },
    ]);
  });
});

// ── BAL-522: the company billing email ──────────────────────────────────

/** audit_events rows for one company + action (test-local helper). */
async function billingAuditsFor(
  companyId: string,
  action: string
): Promise<(typeof auditEvents.$inferSelect)[]> {
  return db
    .select()
    .from(auditEvents)
    .where(
      and(
        eq(auditEvents.entityType, 'company'),
        eq(auditEvents.entityId, companyId),
        eq(auditEvents.action, action)
      )
    );
}

/** The raw billing columns of one company, straight from the row. */
async function billingColumnsOf(companyId: string): Promise<{
  billingEmail: string | null;
  billingEmailSource: 'seeded' | 'set' | null;
  billingEmailSetByUserId: string | null;
  billingEmailSetAt: Date | null;
}> {
  const [row] = await db
    .select({
      billingEmail: companies.billingEmail,
      billingEmailSource: companies.billingEmailSource,
      billingEmailSetByUserId: companies.billingEmailSetByUserId,
      billingEmailSetAt: companies.billingEmailSetAt,
    })
    .from(companies)
    .where(eq(companies.id, companyId))
    .limit(1);
  if (row === undefined) throw new Error('expected a company row');
  return row;
}

/** A company plus one member of `role`, the standard fixture for the gate tests. */
async function companyWithMember(
  role: 'owner' | 'admin' | 'member',
  overrides: Parameters<typeof companyFactory>[0] = {}
): Promise<{ companyId: string; userId: string }> {
  const company = await companyFactory({ name: 'Northwind Industrial', ...overrides });
  const user = await userFactory();
  await companyMemberFactory({ companyId: company.id, userId: user.id, role });
  return { companyId: company.id, userId: user.id };
}

describe('companiesRepository.findBillingIdentityById — the PROJECTED billing read (BAL-522)', () => {
  it('projects exactly the seven billing-identity columns, and nothing else from the row', async () => {
    const company = await companyFactory({ name: 'Northwind Industrial', isPersonal: false });

    const row = await companiesRepository.findBillingIdentityById(company.id);

    if (row === undefined) throw new Error('expected a billing-identity row');
    // The key SET is the invariant: this projection feeds a Stripe Customer payload and the
    // billing-settings read, so a widening regression must fail loudly here.
    expect(Object.keys(row).sort()).toEqual([
      'billingEmail',
      'billingEmailSetAt',
      'billingEmailSetByUserId',
      'billingEmailSource',
      'id',
      'isPersonal',
      'name',
    ]);
    expect(row).not.toHaveProperty('domain');
    expect(row).not.toHaveProperty('domainJoinMode');
    expect(row.name).toBe('Northwind Industrial');
    expect(row.isPersonal).toBe(false);
    // Null until seeded — the seed condition.
    expect(row.billingEmail).toBeNull();
    expect(row.billingEmailSource).toBeNull();
    expect(row.billingEmailSetByUserId).toBeNull();
    expect(row.billingEmailSetAt).toBeNull();
  });

  it('returns the seeded value, source and attribution once set', async () => {
    const { companyId, userId } = await companyWithMember('owner');
    await companiesRepository.seedBillingEmail({
      companyId,
      email: 'dana@northwind.test',
      actorUserId: userId,
    });

    const row = await companiesRepository.findBillingIdentityById(companyId);

    expect(row?.billingEmail).toBe('dana@northwind.test');
    expect(row?.billingEmailSource).toBe('seeded');
    expect(row?.billingEmailSetByUserId).toBe(userId);
    expect(row?.billingEmailSetAt).toBeInstanceOf(Date);
  });

  it('returns undefined for an unknown id', async () => {
    await expect(
      companiesRepository.findBillingIdentityById(randomUUID())
    ).resolves.toBeUndefined();
  });
});

describe('companiesRepository.seedBillingEmail (BAL-522)', () => {
  it('seeds value + source + attribution and writes exactly one audit row, in one transaction', async () => {
    const { companyId, userId } = await companyWithMember('owner');

    const result = await companiesRepository.seedBillingEmail({
      companyId,
      email: 'dana@northwind.test',
      actorUserId: userId,
    });

    expect(result.seeded).toBe(true);
    expect(result.billingEmail).toBe('dana@northwind.test');

    const row = await billingColumnsOf(companyId);
    expect(row.billingEmail).toBe('dana@northwind.test');
    expect(row.billingEmailSource).toBe('seeded');
    expect(row.billingEmailSetByUserId).toBe(userId);
    expect(row.billingEmailSetAt).toBeInstanceOf(Date);

    const audits = await billingAuditsFor(companyId, 'company.billing_email_seeded');
    expect(audits).toHaveLength(1);
    const [audit] = audits;
    expect(audit?.actorUserId).toBe(userId);
    expect(audit?.metadata).toEqual({ email: 'dana@northwind.test', source: 'seeded' });
    // The result's audit id names the row that was actually written (same tx).
    if (!result.seeded) throw new Error('expected a seed');
    expect(result.auditEventId).toBe(audit?.id);
  });

  it('seeds for an admin too — the gate is the capability, not the literal owner role', async () => {
    const { companyId, userId } = await companyWithMember('admin');

    const result = await companiesRepository.seedBillingEmail({
      companyId,
      email: 'admin@northwind.test',
      actorUserId: userId,
    });

    expect(result.seeded).toBe(true);
    await expect(billingColumnsOf(companyId)).resolves.toMatchObject({
      billingEmail: 'admin@northwind.test',
    });
  });

  it('fails closed for a `member`-role actor — no write, no audit', async () => {
    const { companyId, userId } = await companyWithMember('member');

    const result = await companiesRepository.seedBillingEmail({
      companyId,
      email: 'member@northwind.test',
      actorUserId: userId,
    });

    expect(result).toEqual({ seeded: false, reason: 'no_capability', billingEmail: null });
    await expect(billingColumnsOf(companyId)).resolves.toEqual({
      billingEmail: null,
      billingEmailSource: null,
      billingEmailSetByUserId: null,
      billingEmailSetAt: null,
    });
    await expect(billingAuditsFor(companyId, 'company.billing_email_seeded')).resolves.toHaveLength(
      0
    );
  });

  it('fails closed for a SOFT-REMOVED owner membership (getMemberRole filters deleted_at)', async () => {
    const company = await companyFactory({ name: 'Northwind Industrial' });
    const user = await userFactory();
    await companyMemberFactory({
      companyId: company.id,
      userId: user.id,
      role: 'owner',
      deletedAt: new Date(),
    });

    const result = await companiesRepository.seedBillingEmail({
      companyId: company.id,
      email: 'ghost@northwind.test',
      actorUserId: user.id,
    });

    expect(result).toEqual({ seeded: false, reason: 'no_capability', billingEmail: null });
    await expect(billingColumnsOf(company.id)).resolves.toMatchObject({ billingEmail: null });
  });

  it('fails closed for a NON-MEMBER actor — the platform-role case holds no membership', async () => {
    const company = await companyFactory({ name: 'Northwind Industrial' });
    const staffer = await userFactory({ platformRole: 'super_admin' });

    const result = await companiesRepository.seedBillingEmail({
      companyId: company.id,
      email: 'staff@balo.test',
      actorUserId: staffer.id,
    });

    expect(result).toEqual({ seeded: false, reason: 'no_capability', billingEmail: null });
    await expect(billingColumnsOf(company.id)).resolves.toMatchObject({ billingEmail: null });
    await expect(
      billingAuditsFor(company.id, 'company.billing_email_seeded')
    ).resolves.toHaveLength(0);
  });

  it('never overwrites an address that is already set — returns the WINNER value, no audit', async () => {
    const { companyId, userId } = await companyWithMember('owner');
    await companiesRepository.seedBillingEmail({
      companyId,
      email: 'first@northwind.test',
      actorUserId: userId,
    });

    const second = await companiesRepository.seedBillingEmail({
      companyId,
      email: 'second@northwind.test',
      actorUserId: userId,
    });

    // The concurrent-seed loser's path: it gets the winner's address so its Stripe sync
    // still carries one.
    expect(second).toEqual({
      seeded: false,
      reason: 'already_set',
      billingEmail: 'first@northwind.test',
    });
    await expect(billingColumnsOf(companyId)).resolves.toMatchObject({
      billingEmail: 'first@northwind.test',
    });
    // Still exactly the ONE audit row from the winning seed.
    await expect(billingAuditsFor(companyId, 'company.billing_email_seeded')).resolves.toHaveLength(
      1
    );
  });

  it('returns company_not_found for an unknown company id (no throw — the caller is fail-soft)', async () => {
    const user = await userFactory();

    await expect(
      companiesRepository.seedBillingEmail({
        companyId: randomUUID(),
        email: 'nobody@nowhere.test',
        actorUserId: user.id,
      })
    ).resolves.toEqual({ seeded: false, reason: 'company_not_found', billingEmail: null });
  });
});

describe('companiesRepository.setBillingEmail (BAL-522)', () => {
  it('writes value + attribution + audit in ONE transaction and returns the previous state', async () => {
    const { companyId, userId } = await companyWithMember('owner');
    await companiesRepository.seedBillingEmail({
      companyId,
      email: 'seeded@northwind.test',
      actorUserId: userId,
    });
    const seededRow = await billingColumnsOf(companyId);

    const result = await companiesRepository.setBillingEmail({
      companyId,
      billingEmail: 'accounts@northwind.test',
      actorUserId: userId,
    });

    if (result.outcome !== 'changed') throw new Error(`expected changed, got ${result.outcome}`);
    expect(result.billingEmail).toBe('accounts@northwind.test');
    expect(result.previousEmail).toBe('seeded@northwind.test');
    expect(result.previousSource).toBe('seeded');
    expect(result.previousSetAt).toEqual(seededRow.billingEmailSetAt);
    expect(result.company).toEqual({ name: 'Northwind Industrial', isPersonal: false });

    const row = await billingColumnsOf(companyId);
    expect(row.billingEmail).toBe('accounts@northwind.test');
    expect(row.billingEmailSource).toBe('set');
    expect(row.billingEmailSetByUserId).toBe(userId);
    expect(row.billingEmailSetAt).toEqual(result.setAt);

    const audits = await billingAuditsFor(companyId, 'company.billing_email_changed');
    expect(audits).toHaveLength(1);
    const [audit] = audits;
    expect(audit?.actorUserId).toBe(userId);
    expect(audit?.metadata).toEqual({
      previous_email: 'seeded@northwind.test',
      new_email: 'accounts@northwind.test',
      previous_source: 'seeded',
    });
    expect(result.auditEventId).toBe(audit?.id);
  });

  it('sets a NEVER-seeded company, recording a null previous state', async () => {
    const { companyId, userId } = await companyWithMember('admin');

    const result = await companiesRepository.setBillingEmail({
      companyId,
      billingEmail: 'accounts@northwind.test',
      actorUserId: userId,
    });

    if (result.outcome !== 'changed') throw new Error(`expected changed, got ${result.outcome}`);
    expect(result.previousEmail).toBeNull();
    expect(result.previousSource).toBeNull();
    expect(result.previousSetAt).toBeNull();
    await expect(billingColumnsOf(companyId)).resolves.toMatchObject({
      billingEmail: 'accounts@northwind.test',
      billingEmailSource: 'set',
    });
  });

  it('is forbidden for a `member`-role actor — ZERO writes of either kind', async () => {
    const { companyId, userId } = await companyWithMember('member');

    const result = await companiesRepository.setBillingEmail({
      companyId,
      billingEmail: 'member@northwind.test',
      actorUserId: userId,
    });

    // The gate runs BEFORE any write: the row and the audit log are both untouched.
    expect(result).toEqual({ outcome: 'forbidden' });
    await expect(billingColumnsOf(companyId)).resolves.toEqual({
      billingEmail: null,
      billingEmailSource: null,
      billingEmailSetByUserId: null,
      billingEmailSetAt: null,
    });
    await expect(
      billingAuditsFor(companyId, 'company.billing_email_changed')
    ).resolves.toHaveLength(0);
  });

  it('is forbidden for a SOFT-REMOVED owner — the revoked-membership TOCTOU case', async () => {
    const company = await companyFactory({ name: 'Northwind Industrial' });
    const user = await userFactory();
    await companyMemberFactory({
      companyId: company.id,
      userId: user.id,
      role: 'owner',
      deletedAt: new Date(),
    });

    await expect(
      companiesRepository.setBillingEmail({
        companyId: company.id,
        billingEmail: 'ghost@northwind.test',
        actorUserId: user.id,
      })
    ).resolves.toEqual({ outcome: 'forbidden' });
  });

  it('is a no-op when the value is identical — no write, no audit', async () => {
    const { companyId, userId } = await companyWithMember('owner');
    await companiesRepository.seedBillingEmail({
      companyId,
      email: 'accounts@northwind.test',
      actorUserId: userId,
    });
    const before = await billingColumnsOf(companyId);

    const result = await companiesRepository.setBillingEmail({
      companyId,
      billingEmail: 'accounts@northwind.test',
      actorUserId: userId,
    });

    expect(result).toEqual({
      outcome: 'unchanged',
      company: { name: 'Northwind Industrial', isPersonal: false },
      billingEmail: 'accounts@northwind.test',
      setAt: before.billingEmailSetAt,
    });
    // Source stays `seeded` — an unchanged value must not silently re-attribute the row.
    await expect(billingColumnsOf(companyId)).resolves.toEqual(before);
    await expect(
      billingAuditsFor(companyId, 'company.billing_email_changed')
    ).resolves.toHaveLength(0);
  });

  it('returns not_found for an unknown company id', async () => {
    const user = await userFactory();

    await expect(
      companiesRepository.setBillingEmail({
        companyId: randomUUID(),
        billingEmail: 'nobody@nowhere.test',
        actorUserId: user.id,
      })
    ).resolves.toEqual({ outcome: 'not_found' });
  });

  it('throws on a whitespace-only value — the structural "never blankable" backstop', async () => {
    const { companyId, userId } = await companyWithMember('owner');

    await expect(
      companiesRepository.setBillingEmail({
        companyId,
        billingEmail: '   ',
        actorUserId: userId,
      })
    ).rejects.toThrow(/non-empty/);
    // It throws BEFORE the transaction — nothing was written.
    await expect(billingColumnsOf(companyId)).resolves.toMatchObject({ billingEmail: null });
  });
});

describe('migration 0084 — the billing-email columns and the two drops (BAL-522)', () => {
  /** Column metadata for `companies`, keyed by column name. */
  async function companyColumns(): Promise<Map<string, Record<string, unknown>>> {
    const rows = await db.execute(sql`
      SELECT column_name, data_type, udt_name, is_nullable, column_default
      FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = 'companies'
    `);
    return new Map(rows.map((r) => [String(r.column_name), r]));
  }

  it('creates the billing_email_source enum with exactly {seeded, set}', async () => {
    const rows = await db.execute(sql`
      SELECT e.enumlabel
      FROM pg_enum e
      JOIN pg_type t ON t.oid = e.enumtypid
      WHERE t.typname = 'billing_email_source'
      ORDER BY e.enumsortorder
    `);

    expect(rows.map((r) => String(r.enumlabel))).toEqual(['seeded', 'set']);
  });

  it('adds the four billing columns, all nullable and all WITHOUT a default', async () => {
    const columns = await companyColumns();

    expect(columns.get('billing_email')).toMatchObject({
      data_type: 'text',
      is_nullable: 'YES',
      column_default: null,
    });
    // The enum column carries NO default — `reference_enum_default_same_tx_migration_hazard`:
    // a default referencing a just-created enum breaks a from-scratch single-tx migration.
    expect(columns.get('billing_email_source')).toMatchObject({
      data_type: 'USER-DEFINED',
      udt_name: 'billing_email_source',
      is_nullable: 'YES',
      column_default: null,
    });
    expect(columns.get('billing_email_set_by_user_id')).toMatchObject({
      data_type: 'uuid',
      is_nullable: 'YES',
    });
    // TIMESTAMPTZ, never a bare timestamp (CLAUDE.md / drizzle-schema).
    expect(columns.get('billing_email_set_at')).toMatchObject({
      data_type: 'timestamp with time zone',
      is_nullable: 'YES',
    });
  });

  it('DROPS credit_balance and stripe_customer_id from companies', async () => {
    const columns = await companyColumns();

    expect(columns.has('credit_balance')).toBe(false);
    expect(columns.has('stripe_customer_id')).toBe(false);
    // Non-vacuity floor: the read really is looking at the companies table.
    expect(columns.has('is_personal')).toBe(true);
  });

  it('indexes the attribution FK column', async () => {
    const rows = await db.execute(sql`
      SELECT indexname FROM pg_indexes
      WHERE schemaname = 'public' AND tablename = 'companies'
        AND indexname = 'companies_billing_email_set_by_user_id_idx'
    `);

    expect(rows).toHaveLength(1);
  });

  it('degrades the attribution to NULL when the attributed user is hard-deleted (ON DELETE SET NULL)', async () => {
    // SET NULL, not RESTRICT: any MANAGE_BILLING holder may set the address, so a user
    // hard-delete must never be blocked by a billing-email attribution. The ADDRESS
    // survives — only the provenance name degrades (to the date-only form).
    const company = await companyFactory({ name: 'Northwind Industrial' });
    const user = await userFactory();
    await db
      .update(companies)
      .set({
        billingEmail: 'accounts@northwind.test',
        billingEmailSource: 'set',
        billingEmailSetByUserId: user.id,
        billingEmailSetAt: new Date(),
      })
      .where(eq(companies.id, company.id));

    await db.delete(users).where(eq(users.id, user.id));

    const row = await billingColumnsOf(company.id);
    expect(row.billingEmail).toBe('accounts@northwind.test');
    expect(row.billingEmailSource).toBe('set');
    expect(row.billingEmailSetByUserId).toBeNull();
    expect(row.billingEmailSetAt).toBeInstanceOf(Date);
  });
});

// ── BAL-628: review attribution ──────────────────────────────────────

/** An `industries` row (there is no industry factory; `experts.integration.test.ts` precedent). */
async function seedIndustry(name: string, isActive = true): Promise<string> {
  const slug = `${name.toLowerCase().replaceAll(/\W+/g, '-')}-${randomUUID()}`;
  const [industry] = await db.insert(industries).values({ name, slug, isActive }).returning();
  if (industry === undefined) throw new Error('industry insert failed');
  return industry.id;
}

describe('companiesRepository.findReviewAttributionById — the PROJECTED review read (BAL-628)', () => {
  it('projects exactly name, isPersonal, reviewNameHiddenAt and industryName', async () => {
    const company = await companyFactory({
      name: 'Northwind Logistics',
      industryId: await seedIndustry('Logistics'),
      billingEmail: 'accounts@northwind.test',
    });

    const row = await companiesRepository.findReviewAttributionById(company.id);

    if (row === undefined) throw new Error('expected a review-attribution row');
    // The key SET is the invariant: the landing form that reads this is unauthenticated, so a
    // widening (ids, billing columns) must fail here.
    expect(Object.keys(row).sort((a, b) => a.localeCompare(b))).toEqual([
      'industryName',
      'isPersonal',
      'name',
      'reviewNameHiddenAt',
    ]);
    expect(row).toEqual({
      name: 'Northwind Logistics',
      isPersonal: false,
      reviewNameHiddenAt: null,
      industryName: 'Logistics',
    });
    expect(JSON.stringify(row)).not.toContain('northwind.test');
  });

  it('returns the hidden-at stamp and the personal flag as stored', async () => {
    const hiddenAt = new Date('2026-08-01T00:00:00.000Z');
    const hidden = await companyFactory({ reviewNameHiddenAt: hiddenAt });
    const personal = await companyFactory({ isPersonal: true });

    const hiddenRow = await companiesRepository.findReviewAttributionById(hidden.id);
    const personalRow = await companiesRepository.findReviewAttributionById(personal.id);

    expect(hiddenRow?.reviewNameHiddenAt?.toISOString()).toBe(hiddenAt.toISOString());
    expect(personalRow?.isPersonal).toBe(true);
  });

  it('drops an INACTIVE industry to null without dropping the company', async () => {
    const company = await companyFactory({ industryId: await seedIndustry('Retail', false) });

    const row = await companiesRepository.findReviewAttributionById(company.id);

    expect(row).toBeDefined();
    expect(row?.industryName).toBeNull();
  });

  it('returns a null industry when none is set', async () => {
    const company = await companyFactory();
    const row = await companiesRepository.findReviewAttributionById(company.id);
    expect(row?.industryName).toBeNull();
  });

  it('returns undefined for an unknown id', async () => {
    await expect(
      companiesRepository.findReviewAttributionById(randomUUID())
    ).resolves.toBeUndefined();
  });
});

describe('migration 0121 — the review-attribution columns on companies (BAL-628)', () => {
  it('adds industry_id and the hidden-name pair, all nullable with no default', async () => {
    const rows = await db.execute(sql`
      SELECT column_name, data_type, is_nullable, column_default
      FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = 'companies'
        AND column_name IN ('industry_id', 'review_name_hidden_at', 'review_name_hidden_by_user_id')
      ORDER BY column_name
    `);

    expect(rows.map((r) => ({ ...r }))).toEqual([
      { column_name: 'industry_id', data_type: 'uuid', is_nullable: 'YES', column_default: null },
      {
        column_name: 'review_name_hidden_at',
        data_type: 'timestamp with time zone',
        is_nullable: 'YES',
        column_default: null,
      },
      {
        column_name: 'review_name_hidden_by_user_id',
        data_type: 'uuid',
        is_nullable: 'YES',
        column_default: null,
      },
    ]);

    const company = await companyFactory();
    const [row] = await db
      .select({
        industryId: companies.industryId,
        reviewNameHiddenAt: companies.reviewNameHiddenAt,
        reviewNameHiddenByUserId: companies.reviewNameHiddenByUserId,
      })
      .from(companies)
      .where(eq(companies.id, company.id));
    expect(row).toEqual({
      industryId: null,
      reviewNameHiddenAt: null,
      reviewNameHiddenByUserId: null,
    });
  });

  it('indexes both FK columns', async () => {
    const rows = await db.execute(sql`
      SELECT indexname FROM pg_indexes
      WHERE schemaname = 'public' AND tablename = 'companies'
        AND indexname IN ('companies_industry_id_idx', 'companies_review_name_hidden_by_user_id_idx')
      ORDER BY indexname
    `);

    expect(rows.map((r) => String(r.indexname))).toEqual([
      'companies_industry_id_idx',
      'companies_review_name_hidden_by_user_id_idx',
    ]);
  });

  it('nulls the hiding actor when that user is hard-deleted, keeping the stamp (ON DELETE SET NULL)', async () => {
    const user = await userFactory();
    const hiddenAt = new Date('2026-08-01T00:00:00.000Z');
    const company = await companyFactory({
      reviewNameHiddenAt: hiddenAt,
      reviewNameHiddenByUserId: user.id,
    });

    await db.delete(users).where(eq(users.id, user.id));

    const [stored] = await db
      .select({ at: companies.reviewNameHiddenAt, by: companies.reviewNameHiddenByUserId })
      .from(companies)
      .where(eq(companies.id, company.id));
    expect(stored?.at?.toISOString()).toBe(hiddenAt.toISOString());
    expect(stored?.by).toBeNull();
  });

  it('REFUSES to delete an industry a company still references (ON DELETE RESTRICT)', async () => {
    const industryId = await seedIndustry('Logistics');
    await companyFactory({ industryId });

    await expectConstraintViolation(
      '23503',
      (tx) => tx.delete(industries).where(eq(industries.id, industryId)),
      'companies_industry_id_industries_id_fk'
    );
  });
});

// ── BAL-630: staff company details ───────────────────────────────────

/** Audit rows of one action on one company (test-local helper). */
async function companyAuditRows(
  companyId: string,
  action: string
): Promise<(typeof auditEvents.$inferSelect)[]> {
  return db
    .select()
    .from(auditEvents)
    .where(
      and(
        eq(auditEvents.entityType, 'company'),
        eq(auditEvents.entityId, companyId),
        eq(auditEvents.action, action)
      )
    );
}

/** The three columns the staff writers touch, plus `updatedAt`, read raw. */
async function staffColumnsOf(companyId: string): Promise<{
  industryId: string | null;
  reviewNameHiddenAt: Date | null;
  reviewNameHiddenByUserId: string | null;
  updatedAt: Date;
}> {
  const [row] = await db
    .select({
      industryId: companies.industryId,
      reviewNameHiddenAt: companies.reviewNameHiddenAt,
      reviewNameHiddenByUserId: companies.reviewNameHiddenByUserId,
      updatedAt: companies.updatedAt,
    })
    .from(companies)
    .where(eq(companies.id, companyId));
  if (row === undefined) throw new Error(`company ${companyId} not found`);
  return row;
}

/** A fixed past `updatedAt`, so an untouched row is distinguishable from a written one. */
const SEEDED_UPDATED_AT = new Date('2026-01-01T00:00:00.000Z');

describe('companiesRepository.findAdminDetailsById — the STAFF read (BAL-630)', () => {
  it('returns the company with its active industry', async () => {
    const industryId = await seedIndustry('Logistics');
    const company = await companyFactory({
      name: 'Northwind Logistics',
      industryId,
      billingEmail: 'accounts@northwind.test',
    });

    const row = await companiesRepository.findAdminDetailsById(company.id);

    expect(row).toEqual({
      id: company.id,
      name: 'Northwind Logistics',
      isPersonal: false,
      industryId,
      industryName: 'Logistics',
      industryIsActive: true,
      reviewNameHiddenAt: null,
      deliveredToAustralia: false,
      deliveredToAustraliaSetAt: null,
    });
    expect(JSON.stringify(row)).not.toContain('northwind.test');
  });

  it('still returns a RETIRED industry, flagged inactive', async () => {
    const industryId = await seedIndustry('Retail', false);
    const hiddenAt = new Date('2026-08-01T00:00:00.000Z');
    const company = await companyFactory({ industryId, reviewNameHiddenAt: hiddenAt });

    const row = await companiesRepository.findAdminDetailsById(company.id);

    expect(row?.industryId).toBe(industryId);
    expect(row?.industryName).toBe('Retail');
    expect(row?.industryIsActive).toBe(false);
    expect(row?.reviewNameHiddenAt?.toISOString()).toBe(hiddenAt.toISOString());
  });

  it('returns null industry fields when none is set', async () => {
    const company = await companyFactory();
    const row = await companiesRepository.findAdminDetailsById(company.id);
    expect(row).toMatchObject({ industryId: null, industryName: null, industryIsActive: null });
  });

  it('returns undefined for an unknown id', async () => {
    await expect(companiesRepository.findAdminDetailsById(randomUUID())).resolves.toBeUndefined();
  });
});

describe('companiesRepository.setIndustry (BAL-630)', () => {
  it('sets an industry and writes exactly one company.industry_set audit row', async () => {
    const actor = await userFactory();
    const industryId = await seedIndustry('Logistics');
    const company = await companyFactory({ name: 'Northwind', updatedAt: SEEDED_UPDATED_AT });

    const result = await companiesRepository.setIndustry({
      companyId: company.id,
      industryId,
      actorUserId: actor.id,
    });

    expect(result).toEqual({
      outcome: 'changed',
      companyName: 'Northwind',
      from: null,
      to: industryId,
      toName: 'Logistics',
    });
    const stored = await staffColumnsOf(company.id);
    expect(stored.industryId).toBe(industryId);
    expect(stored.updatedAt.getTime()).toBeGreaterThan(SEEDED_UPDATED_AT.getTime());

    const audits = await companyAuditRows(company.id, 'company.industry_set');
    expect(audits).toHaveLength(1);
    expect(audits[0]?.actorUserId).toBe(actor.id);
    expect(audits[0]?.metadata).toEqual({
      from: null,
      to: industryId,
      fromName: null,
      toName: 'Logistics',
    });
  });

  it('records the previous industry by id and name when changing it', async () => {
    const actor = await userFactory();
    const fromId = await seedIndustry('Retail');
    const toId = await seedIndustry('Logistics');
    const company = await companyFactory({ industryId: fromId });

    const result = await companiesRepository.setIndustry({
      companyId: company.id,
      industryId: toId,
      actorUserId: actor.id,
    });

    expect(result).toMatchObject({ outcome: 'changed', from: fromId, to: toId });
    const [audit] = await companyAuditRows(company.id, 'company.industry_set');
    expect(audit?.metadata).toEqual({
      from: fromId,
      to: toId,
      fromName: 'Retail',
      toName: 'Logistics',
    });
  });

  it('is a no-op for the same value: unchanged, no audit, updatedAt untouched', async () => {
    const actor = await userFactory();
    const industryId = await seedIndustry('Logistics');
    const company = await companyFactory({
      name: 'Northwind',
      industryId,
      updatedAt: SEEDED_UPDATED_AT,
    });

    const result = await companiesRepository.setIndustry({
      companyId: company.id,
      industryId,
      actorUserId: actor.id,
    });

    expect(result).toEqual({ outcome: 'unchanged', companyName: 'Northwind' });
    expect((await staffColumnsOf(company.id)).updatedAt.toISOString()).toBe(
      SEEDED_UPDATED_AT.toISOString()
    );
    await expect(companyAuditRows(company.id, 'company.industry_set')).resolves.toHaveLength(0);
  });

  it('clears the industry with null and audits `to: null`', async () => {
    const actor = await userFactory();
    const industryId = await seedIndustry('Logistics');
    const company = await companyFactory({ industryId });

    const result = await companiesRepository.setIndustry({
      companyId: company.id,
      industryId: null,
      actorUserId: actor.id,
    });

    expect(result).toMatchObject({ outcome: 'changed', from: industryId, to: null, toName: null });
    expect((await staffColumnsOf(company.id)).industryId).toBeNull();
    const [audit] = await companyAuditRows(company.id, 'company.industry_set');
    expect(audit?.metadata).toEqual({
      from: industryId,
      to: null,
      fromName: 'Logistics',
      toName: null,
    });
  });

  it('clears a RETIRED current industry', async () => {
    const actor = await userFactory();
    const retiredId = await seedIndustry('Retail', false);
    const company = await companyFactory({ industryId: retiredId });

    const result = await companiesRepository.setIndustry({
      companyId: company.id,
      industryId: null,
      actorUserId: actor.id,
    });

    expect(result.outcome).toBe('changed');
    expect((await staffColumnsOf(company.id)).industryId).toBeNull();
  });

  it.each([
    ['a retired industry', async (): Promise<string> => seedIndustry('Retail', false)],
    ['an unknown industry', async (): Promise<string> => randomUUID()],
  ])('refuses %s → industry_unavailable, nothing written', async (_label, target) => {
    const actor = await userFactory();
    const currentId = await seedIndustry('Logistics');
    const company = await companyFactory({ industryId: currentId, updatedAt: SEEDED_UPDATED_AT });

    const result = await companiesRepository.setIndustry({
      companyId: company.id,
      industryId: await target(),
      actorUserId: actor.id,
    });

    expect(result).toEqual({ outcome: 'industry_unavailable' });
    const stored = await staffColumnsOf(company.id);
    expect(stored.industryId).toBe(currentId);
    expect(stored.updatedAt.toISOString()).toBe(SEEDED_UPDATED_AT.toISOString());
    await expect(companyAuditRows(company.id, 'company.industry_set')).resolves.toHaveLength(0);
  });

  it('returns company_not_found for an unknown company', async () => {
    const actor = await userFactory();
    await expect(
      companiesRepository.setIndustry({
        companyId: randomUUID(),
        industryId: await seedIndustry('Logistics'),
        actorUserId: actor.id,
      })
    ).resolves.toEqual({ outcome: 'company_not_found' });
  });

  it('rolls the column back when the audit insert throws (atomicity)', async () => {
    const actor = await userFactory();
    const industryId = await seedIndustry('Logistics');
    const company = await companyFactory();

    const spy = vi
      .spyOn(auditEventsRepository, 'record')
      .mockRejectedValueOnce(new Error('audit boom'));

    await expect(
      companiesRepository.setIndustry({ companyId: company.id, industryId, actorUserId: actor.id })
    ).rejects.toThrow('audit boom');

    spy.mockRestore();

    expect((await staffColumnsOf(company.id)).industryId).toBeNull();
    await expect(companyAuditRows(company.id, 'company.industry_set')).resolves.toHaveLength(0);
  });
});

describe('companiesRepository.setReviewNameHidden (BAL-630)', () => {
  it('hiding stamps both columns and writes company.review_name_hidden', async () => {
    const actor = await userFactory();
    const company = await companyFactory({ name: 'Northwind' });

    const result = await companiesRepository.setReviewNameHidden({
      companyId: company.id,
      hidden: true,
      actorUserId: actor.id,
    });

    expect(result).toEqual({ outcome: 'changed', companyName: 'Northwind', hidden: true });
    const stored = await staffColumnsOf(company.id);
    expect(stored.reviewNameHiddenAt).toBeInstanceOf(Date);
    expect(stored.reviewNameHiddenByUserId).toBe(actor.id);

    const audits = await companyAuditRows(company.id, 'company.review_name_hidden');
    expect(audits).toHaveLength(1);
    expect(audits[0]?.actorUserId).toBe(actor.id);
    expect(audits[0]?.metadata).toEqual({});
  });

  it('showing nulls both columns and writes company.review_name_shown', async () => {
    const hider = await userFactory();
    const actor = await userFactory();
    const company = await companyFactory({
      reviewNameHiddenAt: new Date('2026-08-01T00:00:00.000Z'),
      reviewNameHiddenByUserId: hider.id,
    });

    const result = await companiesRepository.setReviewNameHidden({
      companyId: company.id,
      hidden: false,
      actorUserId: actor.id,
    });

    expect(result).toMatchObject({ outcome: 'changed', hidden: false });
    const stored = await staffColumnsOf(company.id);
    expect(stored.reviewNameHiddenAt).toBeNull();
    expect(stored.reviewNameHiddenByUserId).toBeNull();
    const audits = await companyAuditRows(company.id, 'company.review_name_shown');
    expect(audits).toHaveLength(1);
    expect(audits[0]?.actorUserId).toBe(actor.id);
  });

  it.each([
    ['hiding an already-hidden company', true, new Date('2026-08-01T00:00:00.000Z')],
    ['showing an already-shown company', false, null],
  ])('%s → unchanged, no write, no audit', async (_label, hidden, reviewNameHiddenAt) => {
    const actor = await userFactory();
    const company = await companyFactory({
      name: 'Northwind',
      reviewNameHiddenAt,
      updatedAt: SEEDED_UPDATED_AT,
    });

    const result = await companiesRepository.setReviewNameHidden({
      companyId: company.id,
      hidden,
      actorUserId: actor.id,
    });

    expect(result).toEqual({ outcome: 'unchanged', companyName: 'Northwind', hidden });
    const stored = await staffColumnsOf(company.id);
    expect(stored.updatedAt.toISOString()).toBe(SEEDED_UPDATED_AT.toISOString());
    expect(stored.reviewNameHiddenAt?.toISOString() ?? null).toBe(
      reviewNameHiddenAt?.toISOString() ?? null
    );
    await expect(companyAuditRows(company.id, 'company.review_name_hidden')).resolves.toHaveLength(
      0
    );
    await expect(companyAuditRows(company.id, 'company.review_name_shown')).resolves.toHaveLength(
      0
    );
  });

  it('refuses a personal workspace → personal_workspace, no write', async () => {
    const actor = await userFactory();
    const company = await companyFactory({
      name: 'Dana Personal',
      isPersonal: true,
      updatedAt: SEEDED_UPDATED_AT,
    });

    const result = await companiesRepository.setReviewNameHidden({
      companyId: company.id,
      hidden: true,
      actorUserId: actor.id,
    });

    expect(result).toEqual({ outcome: 'personal_workspace', companyName: 'Dana Personal' });
    const stored = await staffColumnsOf(company.id);
    expect(stored.reviewNameHiddenAt).toBeNull();
    expect(stored.updatedAt.toISOString()).toBe(SEEDED_UPDATED_AT.toISOString());
    await expect(companyAuditRows(company.id, 'company.review_name_hidden')).resolves.toHaveLength(
      0
    );
  });

  it('returns company_not_found for an unknown company', async () => {
    const actor = await userFactory();
    await expect(
      companiesRepository.setReviewNameHidden({
        companyId: randomUUID(),
        hidden: true,
        actorUserId: actor.id,
      })
    ).resolves.toEqual({ outcome: 'company_not_found' });
  });

  it('rolls the stamp back when the audit insert throws (atomicity)', async () => {
    const actor = await userFactory();
    const company = await companyFactory();

    const spy = vi
      .spyOn(auditEventsRepository, 'record')
      .mockRejectedValueOnce(new Error('audit boom'));

    await expect(
      companiesRepository.setReviewNameHidden({
        companyId: company.id,
        hidden: true,
        actorUserId: actor.id,
      })
    ).rejects.toThrow('audit boom');

    spy.mockRestore();

    const stored = await staffColumnsOf(company.id);
    expect(stored.reviewNameHiddenAt).toBeNull();
    expect(stored.reviewNameHiddenByUserId).toBeNull();
    await expect(companyAuditRows(company.id, 'company.review_name_hidden')).resolves.toHaveLength(
      0
    );
  });
});

// ── BAL-719: company-wide "team in Australia" flag ───────────────────

const TEAM_IN_AUSTRALIA_AUDIT = 'company.delivered_to_australia_set';

async function teamInAustraliaColumnsOf(companyId: string): Promise<{
  deliveredToAustralia: boolean;
  setByUserId: string | null;
  setAt: Date | null;
  updatedAt: Date;
}> {
  const [row] = await db
    .select({
      deliveredToAustralia: companies.deliveredToAustralia,
      setByUserId: companies.deliveredToAustraliaSetByUserId,
      setAt: companies.deliveredToAustraliaSetAt,
      updatedAt: companies.updatedAt,
    })
    .from(companies)
    .where(eq(companies.id, companyId));
  if (row === undefined) throw new Error(`company ${companyId} not found`);
  return row;
}

describe('companiesRepository.setDeliveredToAustralia (BAL-719)', () => {
  it('writes the flag, actor and time with exactly one audit row', async () => {
    const actor = await userFactory();
    const company = await companyFactory({ name: 'Northwind', updatedAt: SEEDED_UPDATED_AT });

    const result = await companiesRepository.setDeliveredToAustralia({
      companyId: company.id,
      deliveredToAustralia: true,
      actorUserId: actor.id,
      reason: 'All work is for the Sydney team',
    });

    expect(result).toEqual({
      outcome: 'changed',
      companyName: 'Northwind',
      deliveredToAustralia: true,
    });
    const stored = await teamInAustraliaColumnsOf(company.id);
    expect(stored.deliveredToAustralia).toBe(true);
    expect(stored.setByUserId).toBe(actor.id);
    expect(stored.setAt).toBeInstanceOf(Date);
    expect(stored.updatedAt.getTime()).toBeGreaterThan(SEEDED_UPDATED_AT.getTime());

    const audits = await companyAuditRows(company.id, TEAM_IN_AUSTRALIA_AUDIT);
    expect(audits).toHaveLength(1);
    expect(audits[0]?.actorUserId).toBe(actor.id);
    expect(audits[0]?.metadata).toEqual({
      from: false,
      to: true,
      reason: 'All work is for the Sydney team',
    });
  });

  it('records the clearing actor and time on a clear', async () => {
    const setter = await userFactory();
    const clearer = await userFactory();
    const company = await companyFactory({
      deliveredToAustralia: true,
      deliveredToAustraliaSetByUserId: setter.id,
      deliveredToAustraliaSetAt: SEEDED_UPDATED_AT,
    });

    await companiesRepository.setDeliveredToAustralia({
      companyId: company.id,
      deliveredToAustralia: false,
      actorUserId: clearer.id,
      reason: 'The team moved',
    });

    const stored = await teamInAustraliaColumnsOf(company.id);
    expect(stored.deliveredToAustralia).toBe(false);
    expect(stored.setByUserId).toBe(clearer.id);
    expect(stored.setAt?.getTime()).toBeGreaterThan(SEEDED_UPDATED_AT.getTime());
    const audits = await companyAuditRows(company.id, TEAM_IN_AUSTRALIA_AUDIT);
    expect(audits[0]?.metadata).toEqual({ from: true, to: false, reason: 'The team moved' });
  });

  it('returns unchanged with no write and no audit row when the value already matches', async () => {
    const actor = await userFactory();
    const company = await companyFactory({ name: 'Northwind', updatedAt: SEEDED_UPDATED_AT });

    const result = await companiesRepository.setDeliveredToAustralia({
      companyId: company.id,
      deliveredToAustralia: false,
      actorUserId: actor.id,
      reason: 'No change',
    });

    expect(result).toEqual({
      outcome: 'unchanged',
      companyName: 'Northwind',
      deliveredToAustralia: false,
    });
    const stored = await teamInAustraliaColumnsOf(company.id);
    expect(stored.setByUserId).toBeNull();
    expect(stored.updatedAt.toISOString()).toBe(SEEDED_UPDATED_AT.toISOString());
    await expect(companyAuditRows(company.id, TEAM_IN_AUSTRALIA_AUDIT)).resolves.toHaveLength(0);
  });

  it('returns company_not_found for an unknown company', async () => {
    const actor = await userFactory();
    await expect(
      companiesRepository.setDeliveredToAustralia({
        companyId: randomUUID(),
        deliveredToAustralia: true,
        actorUserId: actor.id,
        reason: 'x',
      })
    ).resolves.toEqual({ outcome: 'company_not_found' });
  });

  it('rolls the flag back when the audit insert throws (atomicity)', async () => {
    const actor = await userFactory();
    const company = await companyFactory();
    const spy = vi
      .spyOn(auditEventsRepository, 'record')
      .mockRejectedValueOnce(new Error('audit boom'));

    await expect(
      companiesRepository.setDeliveredToAustralia({
        companyId: company.id,
        deliveredToAustralia: true,
        actorUserId: actor.id,
        reason: 'x',
      })
    ).rejects.toThrow('audit boom');
    spy.mockRestore();

    const stored = await teamInAustraliaColumnsOf(company.id);
    expect(stored.deliveredToAustralia).toBe(false);
    expect(stored.setByUserId).toBeNull();
  });
});

// ── company_owner_unique_idx (BAL-691) ───────────────────────────────

describe('company_owner_unique_idx (BAL-691)', () => {
  it('rejects a second live owner for the same company', async () => {
    const company = await companyFactory();
    const owner = await userFactory();
    const second = await userFactory();
    await companyMemberFactory({ companyId: company.id, userId: owner.id, role: 'owner' });

    await expectConstraintViolation(
      '23505',
      (tx) =>
        tx
          .insert(companyMembers)
          .values({ companyId: company.id, userId: second.id, role: 'owner' }),
      'company_owner_unique_idx'
    );
  });

  it('accepts a new live owner beside a soft-removed one, and owners of different companies', async () => {
    const company = await companyFactory();
    const other = await companyFactory();
    const former = await userFactory();
    const current = await userFactory();
    await companyMemberFactory({
      companyId: company.id,
      userId: former.id,
      role: 'owner',
      deletedAt: new Date(),
      deletedByUserId: former.id,
    });

    await companyMemberFactory({ companyId: company.id, userId: current.id, role: 'owner' });
    await companyMemberFactory({ companyId: other.id, userId: former.id, role: 'owner' });

    await expect(companiesRepository.findOwnerUserIdByCompanyId(company.id)).resolves.toBe(
      current.id
    );
    await expect(companiesRepository.findOwnerUserIdByCompanyId(other.id)).resolves.toBe(former.id);
  });
});

// ── companiesRepository.transferOwnership (BAL-691) ──────────────────

/** The live role of every member of a company, keyed by user id. */
async function companyRolesByUser(companyId: string): Promise<Map<string, string>> {
  const rows = await db
    .select({ userId: companyMembers.userId, role: companyMembers.role })
    .from(companyMembers)
    .where(and(eq(companyMembers.companyId, companyId), isNull(companyMembers.deletedAt)));
  return new Map(rows.map((row) => [row.userId, row.role]));
}

const OWNERSHIP_TRANSFERRED = 'company.ownership_transferred';

/** A shared company with a named owner and one teammate in `teammateRole`; staff is separate. */
async function seedCompanyTeam(
  teammateRole: 'admin' | 'member' = 'member',
  overrides: { isPersonal?: boolean } = {}
): Promise<{ companyId: string; ownerId: string; teammateId: string; staffId: string }> {
  const company = await companyFactory(overrides);
  const owner = await userFactory({ firstName: 'Priya', lastName: 'Shah' });
  const teammate = await userFactory({ firstName: 'Sam', lastName: null });
  const staff = await userFactory();
  await companyMemberFactory({ companyId: company.id, userId: owner.id, role: 'owner' });
  await companyMemberFactory({
    companyId: company.id,
    userId: teammate.id,
    role: teammateRole,
    joinMethod: 'invite',
  });
  return { companyId: company.id, ownerId: owner.id, teammateId: teammate.id, staffId: staff.id };
}

describe('companiesRepository.transferOwnership (BAL-691)', () => {
  it('swaps the roles, leaves the target as the only MANAGE_ORG holder and writes one audit row', async () => {
    const team = await seedCompanyTeam('member');
    // Neither counts toward memberCount: a soft-removed member and a member whose user is gone.
    const removed = await userFactory();
    const gone = await userFactory({ deletedAt: new Date() });
    await companyMemberFactory({
      companyId: team.companyId,
      userId: removed.id,
      deletedAt: new Date(),
      deletedByUserId: removed.id,
    });
    await companyMemberFactory({ companyId: team.companyId, userId: gone.id });

    const result = await companiesRepository.transferOwnership({
      companyId: team.companyId,
      fromUserId: team.ownerId,
      toUserId: team.teammateId,
      actorUserId: team.staffId,
      reason: 'Priya asked support from her company email',
    });

    const audits = await companyAuditRows(team.companyId, OWNERSHIP_TRANSFERRED);
    expect(audits).toHaveLength(1);
    const [audit] = audits;
    expect(result).toEqual({
      ok: true,
      auditEventId: audit?.id,
      memberCount: 2,
      targetPreviousRole: 'member',
      from: { firstName: 'Priya', lastName: 'Shah' },
      to: { firstName: 'Sam', lastName: null },
    });
    expect(audit?.actorUserId).toBe(team.staffId);
    expect(audit?.metadata).toEqual({
      fromUserId: team.ownerId,
      toUserId: team.teammateId,
      targetPreviousRole: 'member',
      reason: 'Priya asked support from her company email',
    });

    const roles = await companyRolesByUser(team.companyId);
    expect(roles.get(team.ownerId)).toBe('admin');
    expect(roles.get(team.teammateId)).toBe('owner');
    expect(
      await partyMembershipsRepository.listUserIdsWithCapability(
        'company',
        team.companyId,
        CAPABILITIES.MANAGE_ORG
      )
    ).toEqual([team.teammateId]);
    await expect(companiesRepository.findOwnerUserIdByCompanyId(team.companyId)).resolves.toBe(
      team.teammateId
    );
  });

  it('reports an admin target’s previous role as admin', async () => {
    const team = await seedCompanyTeam('admin');

    const result = await companiesRepository.transferOwnership({
      companyId: team.companyId,
      fromUserId: team.ownerId,
      toUserId: team.teammateId,
      actorUserId: team.staffId,
      reason: 'Owner asked support',
    });

    expect(result).toMatchObject({ ok: true, targetPreviousRole: 'admin' });
    const audits = await companyAuditRows(team.companyId, OWNERSHIP_TRANSFERRED);
    expect(audits[0]?.metadata).toMatchObject({ targetPreviousRole: 'admin' });
  });

  it('refuses a personal workspace even with a second member, and writes nothing', async () => {
    const team = await seedCompanyTeam('member', { isPersonal: true });

    const result = await companiesRepository.transferOwnership({
      companyId: team.companyId,
      fromUserId: team.ownerId,
      toUserId: team.teammateId,
      actorUserId: team.staffId,
      reason: 'x',
    });

    expect(result).toEqual({ ok: false, reason: 'personal_workspace' });
    expect((await companyRolesByUser(team.companyId)).get(team.ownerId)).toBe('owner');
    expect(await companyAuditRows(team.companyId, OWNERSHIP_TRANSFERRED)).toHaveLength(0);
  });

  it('returns stale_owner when the named owner is not the live owner, and on a repeat', async () => {
    const team = await seedCompanyTeam('member');
    const notOwner = await companiesRepository.transferOwnership({
      companyId: team.companyId,
      fromUserId: team.teammateId,
      toUserId: team.ownerId,
      actorUserId: team.staffId,
      reason: 'x',
    });
    expect(notOwner).toEqual({ ok: false, reason: 'stale_owner' });

    const input = {
      companyId: team.companyId,
      fromUserId: team.ownerId,
      toUserId: team.teammateId,
      actorUserId: team.staffId,
      reason: 'Owner asked support',
    };
    expect(await companiesRepository.transferOwnership(input)).toMatchObject({ ok: true });
    expect(await companiesRepository.transferOwnership(input)).toEqual({
      ok: false,
      reason: 'stale_owner',
    });
    expect(await companyAuditRows(team.companyId, OWNERSHIP_TRANSFERRED)).toHaveLength(1);
  });

  it('returns stale_owner for a company with no live owner', async () => {
    const company = await companyFactory();
    const a = await userFactory();
    const b = await userFactory();
    await companyMemberFactory({ companyId: company.id, userId: a.id, role: 'admin' });
    await companyMemberFactory({ companyId: company.id, userId: b.id });

    const result = await companiesRepository.transferOwnership({
      companyId: company.id,
      fromUserId: a.id,
      toUserId: b.id,
      actorUserId: a.id,
      reason: 'x',
    });

    expect(result).toEqual({ ok: false, reason: 'stale_owner' });
    expect(await companyAuditRows(company.id, OWNERSHIP_TRANSFERRED)).toHaveLength(0);
  });

  it('returns target_not_member for an outsider, a removed member, a deleted user and the owner', async () => {
    const team = await seedCompanyTeam('member');
    const outsider = await userFactory();
    const removed = await userFactory();
    const gone = await userFactory({ deletedAt: new Date() });
    await companyMemberFactory({
      companyId: team.companyId,
      userId: removed.id,
      deletedAt: new Date(),
      deletedByUserId: removed.id,
    });
    await companyMemberFactory({ companyId: team.companyId, userId: gone.id });

    for (const toUserId of [outsider.id, removed.id, gone.id, team.ownerId]) {
      const result = await companiesRepository.transferOwnership({
        companyId: team.companyId,
        fromUserId: team.ownerId,
        toUserId,
        actorUserId: team.staffId,
        reason: 'x',
      });
      expect(result).toEqual({ ok: false, reason: 'target_not_member' });
    }
    expect((await companyRolesByUser(team.companyId)).get(team.ownerId)).toBe('owner');
    expect(await companyAuditRows(team.companyId, OWNERSHIP_TRANSFERRED)).toHaveLength(0);
  });

  it('refuses a live member of ANOTHER company as the target, and writes nothing', async () => {
    const team = await seedCompanyTeam('member');
    const otherTeam = await seedCompanyTeam('member');

    const result = await companiesRepository.transferOwnership({
      companyId: team.companyId,
      fromUserId: team.ownerId,
      toUserId: otherTeam.teammateId,
      actorUserId: team.staffId,
      reason: 'x',
    });

    expect(result).toEqual({ ok: false, reason: 'target_not_member' });
    expect(await companyAuditRows(team.companyId, OWNERSHIP_TRANSFERRED)).toHaveLength(0);
    expect(await companyAuditRows(otherTeam.companyId, OWNERSHIP_TRANSFERRED)).toHaveLength(0);
    const roles = await companyRolesByUser(team.companyId);
    expect(roles.get(team.ownerId)).toBe('owner');
    expect(roles.get(team.teammateId)).toBe('member');
    const otherRoles = await companyRolesByUser(otherTeam.companyId);
    expect(otherRoles.get(otherTeam.ownerId)).toBe('owner');
    expect(otherRoles.get(otherTeam.teammateId)).toBe('member');
  });

  it('returns stale_owner when fromUserId is ANOTHER company’s owner, and writes nothing', async () => {
    const team = await seedCompanyTeam('member');
    const otherTeam = await seedCompanyTeam('member');

    const result = await companiesRepository.transferOwnership({
      companyId: team.companyId,
      fromUserId: otherTeam.ownerId,
      toUserId: team.teammateId,
      actorUserId: team.staffId,
      reason: 'x',
    });

    expect(result).toEqual({ ok: false, reason: 'stale_owner' });
    expect(await companyAuditRows(team.companyId, OWNERSHIP_TRANSFERRED)).toHaveLength(0);
    expect(await companyAuditRows(otherTeam.companyId, OWNERSHIP_TRANSFERRED)).toHaveLength(0);
    expect((await companyRolesByUser(team.companyId)).get(team.ownerId)).toBe('owner');
    expect((await companyRolesByUser(otherTeam.companyId)).get(otherTeam.ownerId)).toBe('owner');
  });

  it('rolls the role swap back when the audit insert throws (atomicity)', async () => {
    const team = await seedCompanyTeam('member');
    const spy = vi
      .spyOn(auditEventsRepository, 'record')
      .mockRejectedValueOnce(new Error('audit boom'));

    await expect(
      companiesRepository.transferOwnership({
        companyId: team.companyId,
        fromUserId: team.ownerId,
        toUserId: team.teammateId,
        actorUserId: team.staffId,
        reason: 'x',
      })
    ).rejects.toThrow('audit boom');
    spy.mockRestore();

    const roles = await companyRolesByUser(team.companyId);
    expect(roles.get(team.ownerId)).toBe('owner');
    expect(roles.get(team.teammateId)).toBe('member');
  });

  it('runs on the caller’s transaction and rolls back with it', async () => {
    const team = await seedCompanyTeam('member');

    await expect(
      db.transaction(async (tx) => {
        const result = await companiesRepository.transferOwnership(
          {
            companyId: team.companyId,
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

    expect((await companyRolesByUser(team.companyId)).get(team.ownerId)).toBe('owner');
    expect(await companyAuditRows(team.companyId, OWNERSHIP_TRANSFERRED)).toHaveLength(0);
  });
});

// ── companiesRepository.assignOwner (BAL-703) ────────────────────────

const OWNER_ASSIGNED = 'company.owner_assigned';

interface OwnerlessTeam {
  companyId: string;
  adminId: string;
  memberId: string;
  staffId: string;
}

/** A shared company with no owner: one admin and one member; staff is separate. */
async function seedOwnerlessTeam(overrides: { isPersonal?: boolean } = {}): Promise<OwnerlessTeam> {
  const company = await companyFactory(overrides);
  const admin = await userFactory({ firstName: 'Ana', lastName: 'Ruiz' });
  const member = await userFactory({ firstName: 'Sam', lastName: null });
  const staff = await userFactory();
  await companyMemberFactory({ companyId: company.id, userId: admin.id, role: 'admin' });
  await companyMemberFactory({
    companyId: company.id,
    userId: member.id,
    role: 'member',
    joinMethod: 'invite',
  });
  return { companyId: company.id, adminId: admin.id, memberId: member.id, staffId: staff.id };
}

function assignTo(team: OwnerlessTeam, toUserId: string): AssignCompanyOwnerInput {
  return {
    companyId: team.companyId,
    toUserId,
    actorUserId: team.staffId,
    reason: 'Ana asked support from her company email',
  };
}

/** Stage an owner invite to `companyId` for a fresh address and send it; returns id + address. */
async function sentOwnerInvite(
  companyId: string,
  staffId: string
): Promise<{ inviteId: string; email: string }> {
  const email = `contact-${randomUUID().slice(0, 8)}@northwind.example`;
  const now = new Date();
  const staged = await insertUnsentCompanyInviteInTx(
    db,
    {
      companyId,
      email,
      firstName: 'Dana',
      lastName: 'Lee',
      jobTitle: null,
      grantsRole: 'owner',
      invitedByUserId: staffId,
    },
    now
  );
  await issueInviteInTx(db, { inviteId: staged.inviteId, actorUserId: staffId }, now);
  return { inviteId: staged.inviteId, email };
}

async function grantOf(inviteId: string): Promise<string | null | undefined> {
  const [row] = await db
    .select({ grantsRole: partyInvites.grantsRole })
    .from(partyInvites)
    .where(eq(partyInvites.id, inviteId));
  return row?.grantsRole;
}

describe('companiesRepository.assignOwner (BAL-703)', () => {
  it('makes the member the owner, keeps the admin and writes one audit row', async () => {
    const team = await seedOwnerlessTeam();
    // Neither counts toward memberCount: a soft-removed member and a member whose user is gone.
    const removed = await userFactory();
    const gone = await userFactory({ deletedAt: new Date() });
    await companyMemberFactory({
      companyId: team.companyId,
      userId: removed.id,
      deletedAt: new Date(),
      deletedByUserId: removed.id,
    });
    await companyMemberFactory({ companyId: team.companyId, userId: gone.id });

    const result = await companiesRepository.assignOwner(assignTo(team, team.memberId));

    const audits = await companyAuditRows(team.companyId, OWNER_ASSIGNED);
    expect(audits).toHaveLength(1);
    const [audit] = audits;
    expect(result).toEqual({
      ok: true,
      auditEventId: audit?.id,
      memberCount: 2,
      targetPreviousRole: 'member',
      to: { firstName: 'Sam', lastName: null },
      downgradedOwnerInviteIds: [],
    });
    expect(audit?.actorUserId).toBe(team.staffId);
    expect(audit?.metadata).toEqual({
      toUserId: team.memberId,
      targetPreviousRole: 'member',
      reason: 'Ana asked support from her company email',
      downgradedOwnerInviteIds: [],
    });

    const roles = await companyRolesByUser(team.companyId);
    expect(roles.get(team.memberId)).toBe('owner');
    expect(roles.get(team.adminId)).toBe('admin');
    expect(roles.get(gone.id)).toBe('member');
    await expect(companiesRepository.findOwnerUserIdByCompanyId(team.companyId)).resolves.toBe(
      team.memberId
    );
  });

  it('reports an admin target’s previous role as admin', async () => {
    const team = await seedOwnerlessTeam();

    const result = await companiesRepository.assignOwner(assignTo(team, team.adminId));

    expect(result).toMatchObject({
      ok: true,
      targetPreviousRole: 'admin',
      to: { firstName: 'Ana', lastName: 'Ruiz' },
    });
    const audits = await companyAuditRows(team.companyId, OWNER_ASSIGNED);
    expect(audits[0]?.metadata).toMatchObject({ targetPreviousRole: 'admin' });
    expect((await companyRolesByUser(team.companyId)).get(team.adminId)).toBe('owner');
  });

  it('returns has_owner when a live owner exists, and writes nothing', async () => {
    const team = await seedOwnerlessTeam();
    const owner = await userFactory();
    await companyMemberFactory({ companyId: team.companyId, userId: owner.id, role: 'owner' });

    const result = await companiesRepository.assignOwner(assignTo(team, team.memberId));

    expect(result).toEqual({ ok: false, reason: 'has_owner' });
    const roles = await companyRolesByUser(team.companyId);
    expect(roles.get(owner.id)).toBe('owner');
    expect(roles.get(team.memberId)).toBe('member');
    expect(await companyAuditRows(team.companyId, OWNER_ASSIGNED)).toHaveLength(0);
  });

  it('returns has_owner, not a unique violation, when the live owner’s user is soft-deleted', async () => {
    const team = await seedOwnerlessTeam();
    const goneOwner = await userFactory({ deletedAt: new Date() });
    await companyMemberFactory({ companyId: team.companyId, userId: goneOwner.id, role: 'owner' });

    const result = await companiesRepository.assignOwner(assignTo(team, team.memberId));

    expect(result).toEqual({ ok: false, reason: 'has_owner' });
    expect((await companyRolesByUser(team.companyId)).get(team.memberId)).toBe('member');
    expect(await companyAuditRows(team.companyId, OWNER_ASSIGNED)).toHaveLength(0);
  });

  it('returns target_not_member for a removed member, a deleted user, another company’s member and an unknown id', async () => {
    const team = await seedOwnerlessTeam();
    const otherTeam = await seedOwnerlessTeam();
    const removed = await userFactory();
    const gone = await userFactory({ deletedAt: new Date() });
    await companyMemberFactory({
      companyId: team.companyId,
      userId: removed.id,
      deletedAt: new Date(),
      deletedByUserId: removed.id,
    });
    await companyMemberFactory({ companyId: team.companyId, userId: gone.id });
    const { inviteId } = await sentOwnerInvite(team.companyId, team.staffId);

    for (const toUserId of [removed.id, gone.id, otherTeam.memberId, randomUUID()]) {
      const result = await companiesRepository.assignOwner(assignTo(team, toUserId));
      expect(result).toEqual({ ok: false, reason: 'target_not_member' });
    }

    const roles = await companyRolesByUser(team.companyId);
    expect(roles.get(team.adminId)).toBe('admin');
    expect(roles.get(team.memberId)).toBe('member');
    expect((await companyRolesByUser(otherTeam.companyId)).get(otherTeam.memberId)).toBe('member');
    expect(await grantOf(inviteId)).toBe('owner');
    expect(await companyAuditRows(team.companyId, OWNER_ASSIGNED)).toHaveLength(0);
    expect(await companyAuditRows(otherTeam.companyId, OWNER_ASSIGNED)).toHaveLength(0);
  });

  it('refuses a personal workspace, and writes nothing', async () => {
    const team = await seedOwnerlessTeam({ isPersonal: true });

    const result = await companiesRepository.assignOwner(assignTo(team, team.memberId));

    expect(result).toEqual({ ok: false, reason: 'personal_workspace' });
    expect((await companyRolesByUser(team.companyId)).get(team.memberId)).toBe('member');
    expect(await companyAuditRows(team.companyId, OWNER_ASSIGNED)).toHaveLength(0);
  });

  it('returns has_owner on a repeat, leaving one audit row', async () => {
    const team = await seedOwnerlessTeam();
    const input = assignTo(team, team.memberId);

    expect(await companiesRepository.assignOwner(input)).toMatchObject({ ok: true });
    expect(await companiesRepository.assignOwner(input)).toEqual({
      ok: false,
      reason: 'has_owner',
    });
    expect(await companyAuditRows(team.companyId, OWNER_ASSIGNED)).toHaveLength(1);
  });

  it('turns the pending owner invite into a member invite, so its accept joins as member', async () => {
    const team = await seedOwnerlessTeam();
    const pending = await sentOwnerInvite(team.companyId, team.staffId);
    const accepted = await sentOwnerInvite(team.companyId, team.staffId);
    await db
      .update(partyInvites)
      .set({ acceptedAt: new Date(), acceptedByUserId: team.staffId })
      .where(eq(partyInvites.id, accepted.inviteId));
    const cancelled = await sentOwnerInvite(team.companyId, team.staffId);
    await partyInvitesRepository.cancel({
      inviteId: cancelled.inviteId,
      actorUserId: team.staffId,
    });
    const otherTeam = await seedOwnerlessTeam();
    const elsewhere = await sentOwnerInvite(otherTeam.companyId, otherTeam.staffId);

    const result = await companiesRepository.assignOwner(assignTo(team, team.memberId));

    expect(result).toMatchObject({ ok: true, downgradedOwnerInviteIds: [pending.inviteId] });
    const [audit] = await companyAuditRows(team.companyId, OWNER_ASSIGNED);
    expect(audit?.metadata).toMatchObject({ downgradedOwnerInviteIds: [pending.inviteId] });
    expect(await grantOf(pending.inviteId)).toBeNull();
    expect(await grantOf(accepted.inviteId)).toBe('owner');
    expect(await grantOf(cancelled.inviteId)).toBe('owner');
    expect(await grantOf(elsewhere.inviteId)).toBe('owner');
    await expect(
      partyInvitesRepository.findPendingOwnerInvite(team.companyId)
    ).resolves.toBeUndefined();

    const invitee = await userFactory({ email: pending.email });
    const joined = await partyInvitesRepository.acceptForCompany({
      inviteId: pending.inviteId,
      userId: invitee.id,
      email: invitee.email,
    });

    expect(joined).toMatchObject({ outcome: 'joined' });
    const roles = await companyRolesByUser(team.companyId);
    expect(roles.get(invitee.id)).toBe('member');
    expect(roles.get(team.memberId)).toBe('owner');
  });

  it('locks exactly the company’s pending owner invites, in id order, ahead of the member rows', async () => {
    const team = await seedOwnerlessTeam();
    const first = await sentOwnerInvite(team.companyId, team.staffId);
    const second = await sentOwnerInvite(team.companyId, team.staffId);
    const cancelled = await sentOwnerInvite(team.companyId, team.staffId);
    await partyInvitesRepository.cancel({
      inviteId: cancelled.inviteId,
      actorUserId: team.staffId,
    });
    const otherTeam = await seedOwnerlessTeam();
    await sentOwnerInvite(otherTeam.companyId, otherTeam.staffId);

    const lockedIds = await db.transaction((tx) => lockPendingOwnerInvitesInTx(tx, team.companyId));

    expect(lockedIds).toEqual([first.inviteId, second.inviteId].sort());
  });

  it('rolls the promotion and the invite change back when the audit insert throws (atomicity)', async () => {
    const team = await seedOwnerlessTeam();
    const { inviteId } = await sentOwnerInvite(team.companyId, team.staffId);
    const spy = vi
      .spyOn(auditEventsRepository, 'record')
      .mockRejectedValueOnce(new Error('audit boom'));

    await expect(companiesRepository.assignOwner(assignTo(team, team.memberId))).rejects.toThrow(
      'audit boom'
    );
    spy.mockRestore();

    expect((await companyRolesByUser(team.companyId)).get(team.memberId)).toBe('member');
    expect(await grantOf(inviteId)).toBe('owner');
  });

  it('runs on the caller’s transaction and rolls back with it', async () => {
    const team = await seedOwnerlessTeam();
    const { inviteId } = await sentOwnerInvite(team.companyId, team.staffId);

    await expect(
      db.transaction(async (tx) => {
        const result = await companiesRepository.assignOwner(assignTo(team, team.memberId), tx);
        expect(result).toMatchObject({ ok: true, downgradedOwnerInviteIds: [inviteId] });
        throw new Error('force rollback');
      })
    ).rejects.toThrow('force rollback');

    expect((await companyRolesByUser(team.companyId)).get(team.memberId)).toBe('member');
    expect(await grantOf(inviteId)).toBe('owner');
    expect(await companyAuditRows(team.companyId, OWNER_ASSIGNED)).toHaveLength(0);
  });
});

// ── BAL-712: the company's country ───────────────────────────────────

const COUNTRY_SET = 'company.country_set';

/** `country_code` and `updatedAt` of one company, read raw. */
async function countryColumnsOf(
  companyId: string
): Promise<{ countryCode: string | null; updatedAt: Date }> {
  const [row] = await db
    .select({ countryCode: companies.countryCode, updatedAt: companies.updatedAt })
    .from(companies)
    .where(eq(companies.id, companyId));
  if (row === undefined) throw new Error(`company ${companyId} not found`);
  return row;
}

/** Every audit row about one company, whatever its action. */
async function allCompanyAudits(companyId: string): Promise<(typeof auditEvents.$inferSelect)[]> {
  return db
    .select()
    .from(auditEvents)
    .where(and(eq(auditEvents.entityType, 'company'), eq(auditEvents.entityId, companyId)));
}

/**
 * A billing row written BEFORE BAL-712, when billing capture left the company country alone.
 * Inserted raw on purpose: `companyBillingRepository.upsertByCompanyId` now fills a NULL
 * company country in the same transaction, so it can no longer produce the state the D9
 * backfill exists for.
 */
async function seedPreBal712BillingRow(companyId: string, countryCode: string): Promise<void> {
  const submitter = await userFactory();
  await db.insert(companyBillingDetails).values({
    companyId,
    legalName: 'Legacy Legal Pty Ltd',
    countryCode,
    billingEmail: 'billing@legacy.test',
    submittedByUserId: submitter.id,
  });
}

describe('migration 0147 — companies.country_code (BAL-712)', () => {
  it('adds a nullable char(2) with no default, and a fresh company has no country', async () => {
    const rows = await db.execute(sql`
      SELECT data_type, character_maximum_length, is_nullable, column_default
      FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = 'companies' AND column_name = 'country_code'
    `);

    expect(rows.map((r) => ({ ...r }))).toEqual([
      {
        data_type: 'character',
        character_maximum_length: 2,
        is_nullable: 'YES',
        column_default: null,
      },
    ]);

    const company = await companyFactory();
    expect(company.countryCode).toBeNull();
    expect((await countryColumnsOf(company.id)).countryCode).toBeNull();
  });
});

describe('companiesRepository.setCountry (BAL-712)', () => {
  it('sets a first country and writes exactly one company.country_set audit row', async () => {
    const actor = await userFactory();
    const company = await companyFactory({ updatedAt: SEEDED_UPDATED_AT });

    const result = await companiesRepository.setCountry({
      companyId: company.id,
      countryCode: 'AU',
      actorUserId: actor.id,
    });

    expect(result).toEqual({ outcome: 'changed', from: null, to: 'AU' });
    const stored = await countryColumnsOf(company.id);
    expect(stored.countryCode).toBe('AU');
    expect(stored.updatedAt.getTime()).toBeGreaterThan(SEEDED_UPDATED_AT.getTime());

    const audits = await companyAuditRows(company.id, COUNTRY_SET);
    expect(audits).toHaveLength(1);
    expect(audits[0]?.actorUserId).toBe(actor.id);
    expect(audits[0]?.metadata).toEqual({ from: null, to: 'AU' });
  });

  it('changes an existing country and records the previous one', async () => {
    const actor = await userFactory();
    const company = await companyFactory({ countryCode: 'AU' });

    const result = await companiesRepository.setCountry({
      companyId: company.id,
      countryCode: 'NZ',
      actorUserId: actor.id,
    });

    expect(result).toEqual({ outcome: 'changed', from: 'AU', to: 'NZ' });
    expect((await countryColumnsOf(company.id)).countryCode).toBe('NZ');
    const [audit] = await companyAuditRows(company.id, COUNTRY_SET);
    expect(audit?.metadata).toEqual({ from: 'AU', to: 'NZ' });
  });

  it('records the impersonating staff member in the audit metadata when supplied', async () => {
    const actor = await userFactory();
    const staff = await userFactory();
    const company = await companyFactory();

    await companiesRepository.setCountry({
      companyId: company.id,
      countryCode: 'AU',
      actorUserId: actor.id,
      impersonatorUserId: staff.id,
    });

    const [audit] = await companyAuditRows(company.id, COUNTRY_SET);
    expect(audit?.actorUserId).toBe(actor.id);
    expect(audit?.metadata).toEqual({ from: null, to: 'AU', impersonatorUserId: staff.id });
  });

  it('omits the impersonatorUserId key when none is supplied', async () => {
    const actor = await userFactory();
    const company = await companyFactory();

    await companiesRepository.setCountry({
      companyId: company.id,
      countryCode: 'AU',
      actorUserId: actor.id,
      impersonatorUserId: null,
    });

    const [audit] = await companyAuditRows(company.id, COUNTRY_SET);
    expect(audit?.metadata).not.toHaveProperty('impersonatorUserId');
  });

  it('is a no-op for the same value: unchanged, no audit, updatedAt untouched', async () => {
    const actor = await userFactory();
    const company = await companyFactory({ countryCode: 'AU', updatedAt: SEEDED_UPDATED_AT });

    const result = await companiesRepository.setCountry({
      companyId: company.id,
      countryCode: 'AU',
      actorUserId: actor.id,
    });

    expect(result).toEqual({ outcome: 'unchanged' });
    const stored = await countryColumnsOf(company.id);
    expect(stored.countryCode).toBe('AU');
    expect(stored.updatedAt.toISOString()).toBe(SEEDED_UPDATED_AT.toISOString());
    await expect(companyAuditRows(company.id, COUNTRY_SET)).resolves.toHaveLength(0);
  });

  it('returns company_not_found for an unknown company', async () => {
    const actor = await userFactory();
    await expect(
      companiesRepository.setCountry({
        companyId: randomUUID(),
        countryCode: 'AU',
        actorUserId: actor.id,
      })
    ).resolves.toEqual({ outcome: 'company_not_found' });
  });

  it('rolls the column back when the audit insert throws (atomicity)', async () => {
    const actor = await userFactory();
    const company = await companyFactory();

    const spy = vi
      .spyOn(auditEventsRepository, 'record')
      .mockRejectedValueOnce(new Error('audit boom'));

    await expect(
      companiesRepository.setCountry({
        companyId: company.id,
        countryCode: 'AU',
        actorUserId: actor.id,
      })
    ).rejects.toThrow('audit boom');

    spy.mockRestore();

    expect((await countryColumnsOf(company.id)).countryCode).toBeNull();
    await expect(companyAuditRows(company.id, COUNTRY_SET)).resolves.toHaveLength(0);
  });

  it('refuses a malformed code and writes nothing', async () => {
    const actor = await userFactory();
    const company = await companyFactory({ countryCode: 'AU' });

    await expect(
      companiesRepository.setCountry({
        companyId: company.id,
        countryCode: 'nz',
        actorUserId: actor.id,
      })
    ).rejects.toThrow(/countryCode must be an uppercase ISO 3166-1 alpha-2 code/);

    expect((await countryColumnsOf(company.id)).countryCode).toBe('AU');
    await expect(companyAuditRows(company.id, COUNTRY_SET)).resolves.toHaveLength(0);
  });
});

describe('companiesRepository.fillCountryIfNull (BAL-712)', () => {
  it('fills a NULL country, returns true, and writes no audit row', async () => {
    const company = await companyFactory({ updatedAt: SEEDED_UPDATED_AT });

    await expect(companiesRepository.fillCountryIfNull(company.id, 'AU')).resolves.toBe(true);

    const stored = await countryColumnsOf(company.id);
    expect(stored.countryCode).toBe('AU');
    expect(stored.updatedAt.getTime()).toBeGreaterThan(SEEDED_UPDATED_AT.getTime());
    await expect(allCompanyAudits(company.id)).resolves.toHaveLength(0);
  });

  it('never overwrites a set country: returns false and leaves the row untouched', async () => {
    const company = await companyFactory({ countryCode: 'AU', updatedAt: SEEDED_UPDATED_AT });

    await expect(companiesRepository.fillCountryIfNull(company.id, 'NZ')).resolves.toBe(false);

    const stored = await countryColumnsOf(company.id);
    expect(stored.countryCode).toBe('AU');
    expect(stored.updatedAt.toISOString()).toBe(SEEDED_UPDATED_AT.toISOString());
  });

  it('returns false for an unknown company', async () => {
    await expect(companiesRepository.fillCountryIfNull(randomUUID(), 'AU')).resolves.toBe(false);
  });

  it('runs on the caller’s transaction and rolls back with it', async () => {
    const company = await companyFactory();

    await expect(
      db.transaction(async (tx) => {
        await expect(companiesRepository.fillCountryIfNull(company.id, 'AU', tx)).resolves.toBe(
          true
        );
        throw new Error('force rollback');
      })
    ).rejects.toThrow('force rollback');

    expect((await countryColumnsOf(company.id)).countryCode).toBeNull();
  });

  it('refuses a malformed code and writes nothing', async () => {
    const company = await companyFactory();

    await expect(companiesRepository.fillCountryIfNull(company.id, '')).rejects.toThrow(
      /countryCode must be an uppercase ISO 3166-1 alpha-2 code/
    );
    expect((await countryColumnsOf(company.id)).countryCode).toBeNull();
  });
});

describe('companiesRepository.listCountryBackfillCandidates (BAL-712, D9)', () => {
  it('lists exactly the companies with no country AND a billing row, with the billing country', async () => {
    const candidateA = await companyFactory();
    const candidateB = await companyFactory();
    const alreadySet = await companyFactory({ countryCode: 'AU' });
    const noBilling = await companyFactory();
    await seedPreBal712BillingRow(candidateA.id, 'NZ');
    await seedPreBal712BillingRow(candidateB.id, 'GB');
    await seedPreBal712BillingRow(alreadySet.id, 'NZ');

    const mine = new Set([candidateA.id, candidateB.id, alreadySet.id, noBilling.id]);
    const rows = (await companiesRepository.listCountryBackfillCandidates()).filter((row) =>
      mine.has(row.companyId)
    );

    const expected = [
      { companyId: candidateA.id, billingCountryCode: 'NZ' },
      { companyId: candidateB.id, billingCountryCode: 'GB' },
    ].sort((a, b) => (a.companyId < b.companyId ? -1 : 1));
    // Ordered by company id (uuid byte order = lowercase hex order), so a run report is stable.
    expect(rows).toEqual(expected);
  });

  it('drops a company once its country is filled', async () => {
    const company = await companyFactory();
    await seedPreBal712BillingRow(company.id, 'NZ');

    await companiesRepository.fillCountryIfNull(company.id, 'NZ');

    const rows = await companiesRepository.listCountryBackfillCandidates();
    expect(rows.map((row) => row.companyId)).not.toContain(company.id);
  });
});
