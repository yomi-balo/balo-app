import { afterEach, describe, it, expect, vi } from 'vitest';
import { randomUUID } from 'crypto';
import { and, eq, isNull, or, sql } from 'drizzle-orm';
import {
  PLATFORM_CAPABILITIES,
  classifyAccountRefusal,
  resolvePlatformCapabilities,
} from '@balo/shared/authz';
import { db } from '../client';
import {
  partyDomains,
  auditEvents,
  users,
  companies,
  companyMembers,
  partyInvites,
  type NewUser,
} from '../schema';
import {
  userFactory,
  companyFactory,
  companyMemberFactory,
  expertFactory,
  expertDraftFactory,
} from '../test/factories';
import {
  expectCheckViolation,
  expectConstraintViolation,
} from '../test/helpers/expect-check-violation';
import { auditEventsRepository } from './audit-events';
import {
  insertUnsentCompanyInviteInTx,
  issueInviteInTx,
  partyInvitesRepository,
} from './party-invites';
import { insertPersonalWorkspaceInTx, usersRepository } from './users';

describe('usersRepository.setPhoneVerified', () => {
  it('writes phone and phoneVerifiedAt atomically', async () => {
    const user = await userFactory();
    const phone = '+61412345678';
    const verifiedAt = new Date('2026-01-15T10:00:00Z');

    const result = await usersRepository.setPhoneVerified(user.id, phone, verifiedAt);

    expect(result.id).toBe(user.id);
    expect(result.phone).toBe(phone);
    expect(result.phoneVerifiedAt).toEqual(verifiedAt);
  });

  it('bumps updatedAt', async () => {
    const user = await userFactory();
    const before = user.updatedAt;

    const result = await usersRepository.setPhoneVerified(user.id, '+61400000000', new Date());

    expect(result.updatedAt!.getTime()).toBeGreaterThanOrEqual(before!.getTime());
  });

  it('returns undefined for a non-existent userId', async () => {
    const nonExistentId = randomUUID();

    const result = await usersRepository.setPhoneVerified(
      nonExistentId,
      '+61412345678',
      new Date()
    );

    expect(result).toBeUndefined();
  });
});

describe('usersRepository.update', () => {
  it('updates country and countryCode fields', async () => {
    const user = await userFactory({ country: 'Australia', countryCode: 'AU' });

    const updated = await usersRepository.update(user.id, {
      country: 'United States',
      countryCode: 'US',
    });

    expect(updated.id).toBe(user.id);
    expect(updated.country).toBe('United States');
    expect(updated.countryCode).toBe('US');
  });

  it('sets countryCode to null when explicitly passed', async () => {
    const user = await userFactory({ country: 'Australia', countryCode: 'AU' });
    expect(user.countryCode).toBe('AU');

    const updated = await usersRepository.update(user.id, { countryCode: null });

    expect(updated.countryCode).toBeNull();
  });

  it('does not affect unrelated fields when not passed', async () => {
    const user = await userFactory({
      firstName: 'Alice',
      lastName: 'Smith',
      country: 'Australia',
      countryCode: 'AU',
    });

    const updated = await usersRepository.update(user.id, { country: 'Germany' });

    expect(updated.country).toBe('Germany');
    // Unrelated fields should remain unchanged
    expect(updated.email).toBe(user.email);
    expect(updated.firstName).toBe('Alice');
    expect(updated.lastName).toBe('Smith');
    expect(updated.countryCode).toBe('AU');
  });

  it('returns undefined (cast as User) for a non-existent userId', async () => {
    const nonExistentId = randomUUID();

    // The repository does `return user!` which is a TS-only assertion.
    // At runtime, destructuring an empty array gives undefined.
    const result = await usersRepository.update(nonExistentId, { country: 'Germany' });

    expect(result).toBeUndefined();
  });
});

describe('usersRepository.updateTimezone (BAL-234)', () => {
  it('sets the timezone and does NOT overwrite the explicitly-chosen country', async () => {
    // An AU expert authoring hours in New York keeps their AU country: the zone must
    // never clobber the country the user picked by hand (saveCountryAction), even
    // though America/New_York IS in the country mapping.
    const user = await userFactory({
      timezone: 'Australia/Melbourne',
      country: 'Australia',
      countryCode: 'AU',
    });

    await usersRepository.updateTimezone(user.id, 'America/New_York');

    const updated = await usersRepository.findById(user.id);
    expect(updated?.timezone).toBe('America/New_York');
    expect(updated?.country).toBe('Australia');
    expect(updated?.countryCode).toBe('AU');
  });

  it('leaves a null country null (never infers one from the zone)', async () => {
    const user = await userFactory({ timezone: 'UTC', country: null, countryCode: null });

    await usersRepository.updateTimezone(user.id, 'Australia/Melbourne');

    const updated = await usersRepository.findById(user.id);
    expect(updated?.timezone).toBe('Australia/Melbourne');
    expect(updated?.country).toBeNull();
    expect(updated?.countryCode).toBeNull();
  });

  it('composes under a parent transaction via the executor param', async () => {
    const user = await userFactory({ timezone: 'UTC' });

    await db.transaction(async (tx) => {
      await usersRepository.updateTimezone(user.id, 'America/New_York', tx);
    });

    expect((await usersRepository.findById(user.id))?.timezone).toBe('America/New_York');
  });

  it('rolls back with the enclosing transaction', async () => {
    const user = await userFactory({ timezone: 'Australia/Melbourne' });

    await expect(
      db.transaction(async (tx) => {
        await usersRepository.updateTimezone(user.id, 'America/New_York', tx);
        throw new Error('boom');
      })
    ).rejects.toThrow('boom');

    expect((await usersRepository.findById(user.id))?.timezone).toBe('Australia/Melbourne');
  });
});

describe('usersRepository.findIdsByPlatformRoles', () => {
  it('returns ids for users whose platformRole matches', async () => {
    const admin = await userFactory({ platformRole: 'admin' });
    const superAdmin = await userFactory({ platformRole: 'super_admin' });
    // Plain user (default role) must be excluded.
    await userFactory({ platformRole: 'user' });

    const ids = await usersRepository.findIdsByPlatformRoles(['admin', 'super_admin']);

    expect(ids.sort((a, b) => a.localeCompare(b))).toEqual(
      [admin.id, superAdmin.id].sort((a, b) => a.localeCompare(b))
    );
  });

  it('excludes soft-deleted users', async () => {
    const liveAdmin = await userFactory({ platformRole: 'admin' });
    const deletedAdmin = await userFactory({ platformRole: 'admin' });
    await usersRepository.softDelete(deletedAdmin.id);

    const ids = await usersRepository.findIdsByPlatformRoles(['admin']);

    expect(ids).toEqual([liveAdmin.id]);
    expect(ids).not.toContain(deletedAdmin.id);
  });

  it('returns [] when no user matches the requested roles', async () => {
    await userFactory({ platformRole: 'user' });

    const ids = await usersRepository.findIdsByPlatformRoles(['super_admin']);

    expect(ids).toEqual([]);
  });

  it('returns [] for an empty roles array (empty-input guard)', async () => {
    // An admin exists, but an empty roles filter must short-circuit to [].
    await userFactory({ platformRole: 'admin' });

    const ids = await usersRepository.findIdsByPlatformRoles([]);

    expect(ids).toEqual([]);
  });
});

describe('usersRepository.listPlatformStaff (BAL-541)', () => {
  it('returns both staff roles (admin and super_admin)', async () => {
    const admin = await userFactory({ platformRole: 'admin' });
    const superAdmin = await userFactory({ platformRole: 'super_admin' });

    const staff = await usersRepository.listPlatformStaff();
    const ids = staff.map((s) => s.id);

    expect(ids).toContain(admin.id);
    expect(ids).toContain(superAdmin.id);
  });

  it('excludes an ordinary user role', async () => {
    const plainUser = await userFactory({ platformRole: 'user' });

    const staff = await usersRepository.listPlatformStaff();

    expect(staff.map((s) => s.id)).not.toContain(plainUser.id);
  });

  it('excludes soft-deleted staff', async () => {
    const liveAdmin = await userFactory({ platformRole: 'admin' });
    const deletedAdmin = await userFactory({ platformRole: 'admin' });
    await usersRepository.softDelete(deletedAdmin.id);

    const staff = await usersRepository.listPlatformStaff();
    const ids = staff.map((s) => s.id);

    expect(ids).toContain(liveAdmin.id);
    expect(ids).not.toContain(deletedAdmin.id);
  });

  it('projects exactly { id, firstName, lastName } — no PII columns leak', async () => {
    await userFactory({ platformRole: 'admin', firstName: 'Adeeb', lastName: 'Khan' });

    const [firstRow] = await usersRepository.listPlatformStaff();

    if (firstRow === undefined) throw new Error('expected a row');
    expect(Object.keys(firstRow).sort((a, b) => a.localeCompare(b))).toEqual([
      'firstName',
      'id',
      'lastName',
    ]);
  });

  it('orders by firstName ascending, then lastName ascending', async () => {
    const zoe = await userFactory({ platformRole: 'admin', firstName: 'Zoe', lastName: 'Adams' });
    const adaLovelace = await userFactory({
      platformRole: 'super_admin',
      firstName: 'Ada',
      lastName: 'Lovelace',
    });
    const adaAdams = await userFactory({
      platformRole: 'admin',
      firstName: 'Ada',
      lastName: 'Adams',
    });

    const staff = await usersRepository.listPlatformStaff();
    const ids = staff.map((s) => s.id);

    // Ada Adams, then Ada Lovelace (same firstName, lastName tiebreak), then Zoe Adams.
    expect(ids.indexOf(adaAdams.id)).toBeLessThan(ids.indexOf(adaLovelace.id));
    expect(ids.indexOf(adaLovelace.id)).toBeLessThan(ids.indexOf(zoe.id));
  });
});

describe('usersRepository.findWithCompany (BAL-345 deterministic session read)', () => {
  it('orders companyMemberships owner-first and excludes soft-deleted', async () => {
    const user = await userFactory();
    const personal = await companyFactory({ isPersonal: true });
    const shared = await companyFactory({ isPersonal: false });
    const removed = await companyFactory({ isPersonal: false });

    // Domain-match member seeded first; personal-workspace owner second; a
    // soft-removed owner third. Deterministic read must surface personal first.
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
    await companyMemberFactory({
      companyId: removed.id,
      userId: user.id,
      role: 'owner',
      deletedAt: new Date(),
      deletedByUserId: user.id,
    });

    const result = await usersRepository.findWithCompany(user.id);
    const memberships = result?.companyMemberships ?? [];

    // Soft-deleted membership excluded → exactly the two live rows.
    expect(memberships).toHaveLength(2);
    // The personal-workspace owner row is [0] — the session lands here.
    expect(memberships[0]?.companyId).toBe(personal.id);
    expect(memberships[0]?.role).toBe('owner');
    expect(memberships.map((m) => m.companyId)).not.toContain(removed.id);
  });
});

describe('usersRepository.createWithWorkspace domain capture removed (BAL-369)', () => {
  /** Live party_domains rows for a company party. */
  async function liveDomainsForCompany(companyId: string): Promise<string[]> {
    const rows = await db
      .select()
      .from(partyDomains)
      .where(and(eq(partyDomains.partyId, companyId), isNull(partyDomains.deletedAt)));
    return rows.map((r) => r.domain);
  }

  it('writes NO party_domains row for a verified corporate email and returns no domainCapture field', async () => {
    // BAL-369 / ADR-1038: the domain claim moved from signup to the onboarding Intent
    // step (companiesRepository.promoteToOrganization). Even a VERIFIED corporate email
    // — which under BAL-344 would have auto-captured — now claims nothing at signup.
    const suffix = randomUUID().slice(0, 8);
    const result = await usersRepository.createWithWorkspace({
      workosId: `wos-${suffix}`,
      email: `founder@corp-${suffix}.com`,
      firstName: 'Founder',
      lastName: 'One',
      emailVerified: true,
      activeMode: 'client',
    });

    // No party_domains row exists for the freshly-created workspace.
    await expect(liveDomainsForCompany(result.company.id)).resolves.toEqual([]);

    // The return shape no longer carries a `domainCapture` field — exactly the three
    // workspace-creation rows.
    expect(Object.keys(result).sort((a, b) => a.localeCompare(b))).toEqual([
      'company',
      'membership',
      'user',
    ]);
  });
});

describe('usersRepository.createWithWorkspace accepted User T&Cs version (BAL-681)', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  function signupInput(suffix: string): {
    workosId: string;
    email: string;
    firstName: string;
    emailVerified: boolean;
    activeMode: 'client';
  } {
    return {
      workosId: `wos-terms-${suffix}`,
      email: `terms-${suffix}@example.com`,
      firstName: 'Terms',
      emailVerified: true,
      activeMode: 'client',
    };
  }

  async function termsAuditsFor(userId: string): Promise<(typeof auditEvents.$inferSelect)[]> {
    return db
      .select()
      .from(auditEvents)
      .where(
        and(
          eq(auditEvents.action, 'user.terms_accepted'),
          eq(auditEvents.entityType, 'user'),
          eq(auditEvents.entityId, userId)
        )
      );
  }

  it('stores the version on the row and records exactly one user.terms_accepted audit row', async () => {
    const recordSpy = vi.spyOn(auditEventsRepository, 'record');
    const { user } = await usersRepository.createWithWorkspace({
      ...signupInput(randomUUID().slice(0, 8)),
      acceptedUserTermsVersion: '2025-07-23',
    });

    expect(user.acceptedUserTermsVersion).toBe('2025-07-23');
    const [stored] = await db
      .select({ version: users.acceptedUserTermsVersion })
      .from(users)
      .where(eq(users.id, user.id));
    expect(stored?.version).toBe('2025-07-23');

    const audits = await termsAuditsFor(user.id);
    expect(audits).toHaveLength(1);
    expect(audits[0]?.actorUserId).toBe(user.id);
    expect(audits[0]?.metadata).toEqual({ document: 'user-terms', version: '2025-07-23' });
    expect(recordSpy).toHaveBeenCalledTimes(1);
    expect(recordSpy.mock.calls[0]?.[1]).toBeDefined();
    expect(recordSpy.mock.calls[0]?.[1]).not.toBe(db);
  });

  it('leaves the column NULL and records no audit row when no version is passed', async () => {
    const { user } = await usersRepository.createWithWorkspace(
      signupInput(randomUUID().slice(0, 8))
    );

    expect(user.acceptedUserTermsVersion).toBeNull();
    await expect(termsAuditsFor(user.id)).resolves.toHaveLength(0);
  });

  it('stores NULL and records no audit row when the version is an empty string', async () => {
    const { user } = await usersRepository.createWithWorkspace({
      ...signupInput(randomUUID().slice(0, 8)),
      acceptedUserTermsVersion: '',
    });

    expect(user.acceptedUserTermsVersion).toBeNull();
    await expect(termsAuditsFor(user.id)).resolves.toHaveLength(0);
  });

  it('leaves no users row when the audit write rejects', async () => {
    const input = signupInput(randomUUID().slice(0, 8));
    vi.spyOn(auditEventsRepository, 'record').mockRejectedValueOnce(new Error('audit down'));

    await expect(
      usersRepository.createWithWorkspace({ ...input, acceptedUserTermsVersion: '2025-07-23' })
    ).rejects.toThrow('audit down');

    await expect(
      db.select({ id: users.id }).from(users).where(eq(users.email, input.email))
    ).resolves.toHaveLength(0);
  });
});

describe('usersRepository.createWithClaimedOwnerInvite (BAL-695)', () => {
  const CLAIM_NOW = new Date('2030-01-10T00:00:00.000Z');
  const DAY_MS = 24 * 60 * 60 * 1000;

  afterEach(() => {
    vi.restoreAllMocks();
  });

  interface StagedOwner {
    companyId: string;
    staffId: string;
    inviteId: string;
    email: string;
  }

  /**
   * A company nobody has joined, set up by staff for a contact on a personal address (so the
   * company holds no domain), with the owner invite staged and — unless `sent: false` — issued.
   */
  async function stageOwnerInvite(options: { sent?: boolean } = {}): Promise<StagedOwner> {
    const company = await companyFactory({ name: 'Northwind Industrial' });
    const staff = await userFactory({ platformRole: 'admin' });
    const email = `dana-${randomUUID().slice(0, 8)}@gmail.example`;
    const staged = await insertUnsentCompanyInviteInTx(
      db,
      {
        companyId: company.id,
        email,
        firstName: 'Dana',
        lastName: 'Lee',
        jobTitle: null,
        grantsRole: 'owner',
        invitedByUserId: staff.id,
      },
      CLAIM_NOW
    );
    if (options.sent !== false) {
      await issueInviteInTx(db, { inviteId: staged.inviteId, actorUserId: staff.id }, CLAIM_NOW);
    }
    return { companyId: company.id, staffId: staff.id, inviteId: staged.inviteId, email };
  }

  function claimInput(email: string, overrides: Partial<NewUser> = {}): NewUser {
    return {
      workosId: `wos-claim-${randomUUID().slice(0, 8)}`,
      email,
      firstName: null,
      lastName: null,
      emailVerified: true,
      timezone: null,
      acceptedUserTermsVersion: '2025-07-23',
      ...overrides,
    };
  }

  async function usersWithEmail(email: string): Promise<{ id: string }[]> {
    return db.select({ id: users.id }).from(users).where(eq(users.email, email));
  }

  it('creates the owner of the company with no personal workspace, the invite accepted and terms audited', async () => {
    const staged = await stageOwnerInvite();

    const result = await usersRepository.createWithClaimedOwnerInvite(
      claimInput(staged.email),
      staged.inviteId,
      CLAIM_NOW
    );

    if (result.outcome !== 'claimed') throw new Error(`expected claimed, got ${result.outcome}`);
    expect(result.companyId).toBe(staged.companyId);
    expect(result.user).toMatchObject({
      email: staged.email,
      firstName: 'Dana',
      lastName: 'Lee',
      onboardingCompleted: true,
      activeMode: 'client',
      activeCompanyId: staged.companyId,
      acceptedUserTermsVersion: '2025-07-23',
      timezone: null,
    });
    expect(result.membership).toMatchObject({
      companyId: staged.companyId,
      userId: result.user.id,
      role: 'owner',
      joinMethod: 'invite',
      invitedById: staged.staffId,
    });
    expect(result.invite).toMatchObject({
      id: staged.inviteId,
      acceptedAt: CLAIM_NOW,
      acceptedByUserId: result.user.id,
    });

    const memberships = await db
      .select({ companyId: companyMembers.companyId, isPersonal: companies.isPersonal })
      .from(companyMembers)
      .innerJoin(companies, eq(companies.id, companyMembers.companyId))
      .where(eq(companyMembers.userId, result.user.id));
    expect(memberships).toEqual([{ companyId: staged.companyId, isPersonal: false }]);

    const userAudits = await db
      .select()
      .from(auditEvents)
      .where(eq(auditEvents.actorUserId, result.user.id));
    expect(userAudits.map((a) => a.action).sort((a, b) => a.localeCompare(b))).toEqual([
      'party_membership.invite_joined',
      'user.terms_accepted',
    ]);
    expect(userAudits.find((a) => a.action === 'user.terms_accepted')?.metadata).toEqual({
      document: 'user-terms',
      version: '2025-07-23',
    });
    expect(userAudits.find((a) => a.action === 'party_membership.invite_joined')?.id).toBe(
      result.auditEventId
    );
  });

  it('keeps the names the identity provider gave', async () => {
    const staged = await stageOwnerInvite();

    const result = await usersRepository.createWithClaimedOwnerInvite(
      claimInput(staged.email, { firstName: 'Danielle', lastName: 'Lee-Park' }),
      staged.inviteId,
      CLAIM_NOW
    );

    if (result.outcome !== 'claimed') throw new Error(`expected claimed, got ${result.outcome}`);
    expect(result.user).toMatchObject({ firstName: 'Danielle', lastName: 'Lee-Park' });
  });

  it('falls back to the invite name for a blank given name', async () => {
    const staged = await stageOwnerInvite();

    const result = await usersRepository.createWithClaimedOwnerInvite(
      claimInput(staged.email, { firstName: '  ', lastName: 'Lee-Park' }),
      staged.inviteId,
      CLAIM_NOW
    );

    if (result.outcome !== 'claimed') throw new Error(`expected claimed, got ${result.outcome}`);
    expect(result.user).toMatchObject({ firstName: 'Dana', lastName: 'Lee-Park' });
  });

  it('matches the invite address case-insensitively', async () => {
    const staged = await stageOwnerInvite();

    const result = await usersRepository.createWithClaimedOwnerInvite(
      claimInput(staged.email.toUpperCase()),
      staged.inviteId,
      CLAIM_NOW
    );

    expect(result.outcome).toBe('claimed');
  });

  it('is unclaimable for a staged (never sent) invite, with nothing written', async () => {
    const staged = await stageOwnerInvite({ sent: false });

    const result = await usersRepository.createWithClaimedOwnerInvite(
      claimInput(staged.email),
      staged.inviteId,
      CLAIM_NOW
    );

    expect(result).toEqual({ outcome: 'unclaimable' });
    await expect(usersWithEmail(staged.email)).resolves.toHaveLength(0);
    const [invite] = await db
      .select({ acceptedAt: partyInvites.acceptedAt })
      .from(partyInvites)
      .where(eq(partyInvites.id, staged.inviteId));
    expect(invite?.acceptedAt).toBeNull();
  });

  it('is unclaimable for an expired invite, with nothing written', async () => {
    const staged = await stageOwnerInvite();

    const result = await usersRepository.createWithClaimedOwnerInvite(
      claimInput(staged.email),
      staged.inviteId,
      new Date(CLAIM_NOW.getTime() + 31 * DAY_MS)
    );

    expect(result).toEqual({ outcome: 'unclaimable' });
    await expect(usersWithEmail(staged.email)).resolves.toHaveLength(0);
  });

  it('is unclaimable for an unverified address, a different address, a cancelled or malformed invite', async () => {
    const staged = await stageOwnerInvite();
    const cancelled = await stageOwnerInvite();
    await partyInvitesRepository.cancel(
      { inviteId: cancelled.inviteId, actorUserId: cancelled.staffId },
      CLAIM_NOW
    );
    const other = `someone-${randomUUID().slice(0, 8)}@gmail.example`;

    const cases: [NewUser, string][] = [
      [claimInput(staged.email, { emailVerified: false }), staged.inviteId],
      [claimInput(other), staged.inviteId],
      [claimInput(cancelled.email), cancelled.inviteId],
      [claimInput(staged.email), randomUUID()],
      [claimInput(staged.email), 'nope'],
    ];
    for (const [data, inviteId] of cases) {
      await expect(
        usersRepository.createWithClaimedOwnerInvite(data, inviteId, CLAIM_NOW)
      ).resolves.toEqual({ outcome: 'unclaimable' });
    }
    await expect(usersWithEmail(staged.email)).resolves.toHaveLength(0);
    await expect(usersWithEmail(other)).resolves.toHaveLength(0);
  });

  it('is unclaimable for a sent invite that does not grant owner', async () => {
    const company = await companyFactory();
    const staff = await userFactory();
    const email = `member-${randomUUID().slice(0, 8)}@northwind.example`;
    const sent = await partyInvitesRepository.createMany(
      { partyType: 'company', partyId: company.id, emails: [email], invitedByUserId: staff.id },
      CLAIM_NOW
    );
    if (sent.outcome !== 'created') throw new Error('expected created');
    const [invite] = sent.invites;
    if (invite === undefined) throw new Error('expected one invite');

    await expect(
      usersRepository.createWithClaimedOwnerInvite(claimInput(email), invite.id, CLAIM_NOW)
    ).resolves.toEqual({ outcome: 'unclaimable' });
    await expect(usersWithEmail(email)).resolves.toHaveLength(0);
  });

  it('leaves no users row and the invite unaccepted when the join audit rejects', async () => {
    const staged = await stageOwnerInvite();
    const real = auditEventsRepository.record.bind(auditEventsRepository);
    vi.spyOn(auditEventsRepository, 'record').mockImplementation((event, tx) =>
      event.action === 'party_membership.invite_joined'
        ? Promise.reject(new Error('audit down'))
        : real(event, tx)
    );

    await expect(
      usersRepository.createWithClaimedOwnerInvite(
        claimInput(staged.email),
        staged.inviteId,
        CLAIM_NOW
      )
    ).rejects.toThrow('audit down');

    await expect(usersWithEmail(staged.email)).resolves.toHaveLength(0);
    const [invite] = await db
      .select({ acceptedAt: partyInvites.acceptedAt })
      .from(partyInvites)
      .where(eq(partyInvites.id, staged.inviteId));
    expect(invite?.acceptedAt).toBeNull();
  });
});

describe('usersRepository.findNamesByIds', () => {
  it('projects id/firstName/lastName only for the requested subset', async () => {
    const ada = await userFactory({ firstName: 'Ada', lastName: 'Lovelace' });
    const grace = await userFactory({ firstName: 'Grace', lastName: 'Hopper' });
    const unrequested = await userFactory({ firstName: 'Not', lastName: 'Wanted' });

    const rows = await usersRepository.findNamesByIds([ada.id, grace.id]);

    expect(rows).toHaveLength(2);
    const byId = new Map(rows.map((r) => [r.id, r]));
    expect(byId.get(ada.id)).toEqual({ id: ada.id, firstName: 'Ada', lastName: 'Lovelace' });
    expect(byId.get(grace.id)).toEqual({ id: grace.id, firstName: 'Grace', lastName: 'Hopper' });
    expect(byId.has(unrequested.id)).toBe(false);

    // The projection carries NO PII columns (email / workosId).
    const [firstRow] = rows;
    if (firstRow === undefined) throw new Error('expected a row');
    expect(Object.keys(firstRow).sort((a, b) => a.localeCompare(b))).toEqual([
      'firstName',
      'id',
      'lastName',
    ]);
  });

  it('excludes soft-deleted users', async () => {
    const live = await userFactory();
    const deleted = await userFactory();
    await usersRepository.softDelete(deleted.id);

    const rows = await usersRepository.findNamesByIds([live.id, deleted.id]);
    expect(rows.map((r) => r.id)).toEqual([live.id]);
  });

  it('returns an empty array for empty input (no query)', async () => {
    await expect(usersRepository.findNamesByIds([])).resolves.toEqual([]);
  });
});

describe('usersRepository.findIncompleteOnboardingCreatedBetween (BAL-374)', () => {
  // A one-hour half-open band `(after, until]`, mirroring one sweep tick.
  const AFTER = new Date('2026-03-10T11:00:00Z');
  const UNTIL = new Date('2026-03-10T12:00:00Z');
  const IN_WINDOW = new Date('2026-03-10T11:30:00Z');

  it('returns an incomplete, non-deleted, in-window user projecting exactly { id, email }', async () => {
    const user = await userFactory({
      onboardingCompleted: false,
      createdAt: IN_WINDOW,
    });

    const rows = await usersRepository.findIncompleteOnboardingCreatedBetween(AFTER, UNTIL);

    expect(rows).toHaveLength(1);
    const [row] = rows;
    if (row === undefined) throw new Error('expected a row');
    expect(row.id).toBe(user.id);
    expect(row.email).toBe(user.email);
    // Projection carries ONLY id + email — no PII/other columns leak.
    expect(Object.keys(row).sort((a, b) => a.localeCompare(b))).toEqual(['email', 'id']);
  });

  it('excludes a user who has completed onboarding', async () => {
    await userFactory({ onboardingCompleted: true, createdAt: IN_WINDOW });

    const rows = await usersRepository.findIncompleteOnboardingCreatedBetween(AFTER, UNTIL);

    expect(rows).toEqual([]);
  });

  it('excludes a soft-deleted user even when in-window and incomplete', async () => {
    const user = await userFactory({ onboardingCompleted: false, createdAt: IN_WINDOW });
    await usersRepository.softDelete(user.id);

    const rows = await usersRepository.findIncompleteOnboardingCreatedBetween(AFTER, UNTIL);

    expect(rows).toEqual([]);
  });

  it('INCLUDES created_at === until (closed upper bound) and EXCLUDES created_at === after (open lower bound)', async () => {
    const atUntil = await userFactory({ onboardingCompleted: false, createdAt: UNTIL });
    await userFactory({ onboardingCompleted: false, createdAt: AFTER });

    const rows = await usersRepository.findIncompleteOnboardingCreatedBetween(AFTER, UNTIL);

    // Only the `created_at === until` row is returned; the `=== after` row is excluded.
    expect(rows.map((r) => r.id)).toEqual([atUntil.id]);
  });

  it('excludes users created before or after the window', async () => {
    await userFactory({
      onboardingCompleted: false,
      createdAt: new Date('2026-03-10T10:00:00Z'), // before `after`
    });
    await userFactory({
      onboardingCompleted: false,
      createdAt: new Date('2026-03-10T13:00:00Z'), // after `until`
    });

    const rows = await usersRepository.findIncompleteOnboardingCreatedBetween(AFTER, UNTIL);

    expect(rows).toEqual([]);
  });

  it('returns [] when no user falls in the window', async () => {
    await userFactory({
      onboardingCompleted: false,
      createdAt: new Date('2026-01-01T00:00:00Z'),
    });

    const rows = await usersRepository.findIncompleteOnboardingCreatedBetween(AFTER, UNTIL);

    expect(rows).toEqual([]);
  });
});

describe('usersRepository.relinkWorkosId (BAL-360)', () => {
  /** Live audit rows recording a workos re-link for a given user id. */
  async function relinkAuditRows(userId: string) {
    return db
      .select()
      .from(auditEvents)
      .where(
        and(
          eq(auditEvents.entityType, 'user'),
          eq(auditEvents.entityId, userId),
          eq(auditEvents.action, 'user.workos_relinked')
        )
      );
  }

  it('re-links the workosId and writes the audit row atomically', async () => {
    // BAL-362: the existing row must be verified for the in-tx existing-row guard to
    // pass (the factory default is emailVerified: false).
    const user = await userFactory({ workosId: 'W1', emailVerified: true });

    const relinked = await usersRepository.relinkWorkosId(user.id, 'W2', {
      actorUserId: user.id,
      oldWorkosId: 'W1',
      email: user.email,
      emailVerified: true,
    });

    // The returned row carries the NEW identity.
    expect(relinked.id).toBe(user.id);
    expect(relinked.workosId).toBe('W2');

    // The live lookup follows the new identity; the old one no longer resolves.
    await expect(usersRepository.findByWorkosId('W2')).resolves.toMatchObject({ id: user.id });
    await expect(usersRepository.findByWorkosId('W1')).resolves.toBeUndefined();

    // Exactly one audit row, committed in the SAME unit as the update.
    const rows = await relinkAuditRows(user.id);
    expect(rows).toHaveLength(1);
    const [auditRow] = rows;
    if (auditRow === undefined) throw new Error('expected an audit row');
    expect(auditRow.actorUserId).toBe(user.id);
    expect(auditRow.action).toBe('user.workos_relinked');
    expect(auditRow.entityType).toBe('user');
    expect(auditRow.entityId).toBe(user.id);
    expect(auditRow.metadata).toMatchObject({
      oldWorkosId: 'W1',
      newWorkosId: 'W2',
      email: user.email,
    });
  });

  it('throws and writes NO audit row when the target is soft-deleted', async () => {
    const user = await userFactory({ workosId: 'W1' });
    await usersRepository.softDelete(user.id);

    await expect(
      usersRepository.relinkWorkosId(user.id, 'W2', {
        actorUserId: user.id,
        oldWorkosId: 'W1',
        email: user.email,
        emailVerified: true,
      })
    ).rejects.toThrow('relinkWorkosId: user row not found');

    // The guard fires before the audit write, and the failed tx rolls back —
    // nothing was recorded for this entity.
    await expect(relinkAuditRows(user.id)).resolves.toHaveLength(0);
  });

  it('throws for an unknown userId', async () => {
    await expect(
      usersRepository.relinkWorkosId(randomUUID(), 'W2', {
        actorUserId: randomUUID(),
        oldWorkosId: 'W1',
        email: 'nobody@test.com',
        emailVerified: true,
      })
    ).rejects.toThrow('relinkWorkosId: user row not found');
  });

  it('throws and writes NO audit row when the INCOMING emailVerified is not true', async () => {
    const user = await userFactory({ workosId: 'W1', emailVerified: true });

    await expect(
      usersRepository.relinkWorkosId(user.id, 'W2', {
        actorUserId: user.id,
        oldWorkosId: 'W1',
        email: user.email,
        emailVerified: false,
      })
    ).rejects.toThrow(/refusing to re-link an unverified identity/);

    // Fail closed: the guard fires before the tx opens, so the identity is
    // UNCHANGED (still resolves under the old workosId) and NOTHING is written.
    await expect(usersRepository.findByWorkosId('W1')).resolves.toMatchObject({ id: user.id });
    await expect(usersRepository.findByWorkosId('W2')).resolves.toBeUndefined();
    await expect(relinkAuditRows(user.id)).resolves.toHaveLength(0);
  });

  it('throws and writes NO audit row when the EXISTING row is unverified (BAL-362)', async () => {
    // Incoming identity IS verified (pre-tx guard passes), but the existing row is
    // NOT (factory default emailVerified: false) — the in-tx existing-row guard must
    // fire and roll the whole tx back.
    const user = await userFactory({ workosId: 'W1' });

    await expect(
      usersRepository.relinkWorkosId(user.id, 'W2', {
        actorUserId: user.id,
        oldWorkosId: 'W1',
        email: user.email,
        emailVerified: true,
      })
    ).rejects.toThrow(/refusing to re-link onto an unverified existing row/);

    // Fail closed: the guard throws AFTER the update loads the row but BEFORE the
    // audit write, so the tx rolls back — the workosId is UNCHANGED (still resolves
    // under the old identity) and NO audit row is written.
    await expect(usersRepository.findByWorkosId('W1')).resolves.toMatchObject({ id: user.id });
    await expect(usersRepository.findByWorkosId('W2')).resolves.toBeUndefined();
    await expect(relinkAuditRows(user.id)).resolves.toHaveLength(0);
  });
});

describe('users partial unique indexes (BAL-360)', () => {
  it('reuses an email freed by a soft-deleted user', async () => {
    const email = `reuse-${randomUUID()}@test.com`;
    const first = await usersRepository.create({
      workosId: `wos-${randomUUID()}`,
      email,
      firstName: 'First',
      lastName: 'Owner',
    });
    await usersRepository.softDelete(first.id);

    // The email slot is freed because the unique index is partial on
    // deleted_at IS NULL — a fresh live row may reuse it.
    const second = await usersRepository.create({
      workosId: `wos-${randomUUID()}`,
      email,
      firstName: 'Second',
      lastName: 'Owner',
    });

    expect(second.id).not.toBe(first.id);
    expect(second.email).toBe(email);
    expect(second.deletedAt).toBeNull();
  });

  it('reuses a workosId freed by a soft-deleted user', async () => {
    const workosId = `wos-${randomUUID()}`;
    const first = await usersRepository.create({
      workosId,
      email: `first-${randomUUID()}@test.com`,
      firstName: 'First',
      lastName: 'Identity',
    });
    await usersRepository.softDelete(first.id);

    const second = await usersRepository.create({
      workosId,
      email: `second-${randomUUID()}@test.com`,
      firstName: 'Second',
      lastName: 'Identity',
    });

    expect(second.id).not.toBe(first.id);
    expect(second.workosId).toBe(workosId);
    expect(second.deletedAt).toBeNull();
  });

  it('still rejects a duplicate email among LIVE users', async () => {
    const email = `live-${randomUUID()}@test.com`;
    await usersRepository.create({
      workosId: `wos-${randomUUID()}`,
      email,
      firstName: 'Live',
      lastName: 'One',
    });

    // Both rows live → the partial unique index still enforces uniqueness.
    await expect(
      usersRepository.create({
        workosId: `wos-${randomUUID()}`,
        email,
        firstName: 'Live',
        lastName: 'Two',
      })
    ).rejects.toThrow();
  });

  it('still rejects a duplicate workosId among LIVE users', async () => {
    const workosId = `wos-${randomUUID()}`;
    await usersRepository.create({
      workosId,
      email: `livea-${randomUUID()}@test.com`,
      firstName: 'Live',
      lastName: 'Alpha',
    });

    await expect(
      usersRepository.create({
        workosId,
        email: `liveb-${randomUUID()}@test.com`,
        firstName: 'Live',
        lastName: 'Beta',
      })
    ).rejects.toThrow();
  });
});

describe('usersRepository.findDisplayById — the PROJECTED counterparty read (BAL-388)', () => {
  it('returns exactly four display columns and NOT email / workosId / phone', async () => {
    const user = await userFactory();

    const row = await usersRepository.findDisplayById(user.id);

    if (row === undefined) throw new Error('expected a display row');
    // The key SET is the invariant, not just the values: a future `select()` regression would
    // add keys here and fail loudly rather than leaking silently into a client-bound view.
    expect(Object.keys(row).sort((a, b) => a.localeCompare(b))).toEqual([
      'avatarUrl',
      'firstName',
      'id',
      'lastName',
    ]);
    expect(row).not.toHaveProperty('email');
    expect(row).not.toHaveProperty('workosId');
    expect(row).not.toHaveProperty('phone');
  });

  it('excludes a soft-deleted user', async () => {
    const user = await userFactory();
    await db.update(users).set({ deletedAt: new Date() }).where(eq(users.id, user.id));

    await expect(usersRepository.findDisplayById(user.id)).resolves.toBeUndefined();
  });

  it('returns undefined for an unknown id', async () => {
    await expect(usersRepository.findDisplayById(randomUUID())).resolves.toBeUndefined();
  });
});

describe('usersRepository.findReviewerIdentityById — the PROJECTED reviewer read (BAL-628)', () => {
  it('returns exactly first name, surname INITIAL and job title — never the surname or email', async () => {
    const user = await userFactory({
      firstName: 'Dana',
      lastName: 'okafor',
      jobTitle: 'RevOps Lead',
      phone: '+61412345678',
    });

    const row = await usersRepository.findReviewerIdentityById(user.id);

    if (row === undefined) throw new Error('expected a reviewer identity');
    // The key SET is the invariant: this feeds an UNAUTHENTICATED landing page, so a widened
    // projection must fail here rather than ship the surname or an address to a browser.
    expect(Object.keys(row).sort((a, b) => a.localeCompare(b))).toEqual([
      'firstName',
      'jobTitle',
      'lastInitial',
    ]);
    expect(row).toEqual({ firstName: 'Dana', lastInitial: 'O', jobTitle: 'RevOps Lead' });
    const serialised = JSON.stringify(row);
    expect(serialised).not.toContain('okafor');
    expect(serialised).not.toContain(user.email);
    expect(serialised).not.toContain(user.id);
  });

  it('returns null for each field the user has not set', async () => {
    const user = await userFactory({ firstName: null, lastName: '   ' });

    await expect(usersRepository.findReviewerIdentityById(user.id)).resolves.toEqual({
      firstName: null,
      lastInitial: null,
      jobTitle: null,
    });
  });

  it('excludes a soft-deleted user', async () => {
    const user = await userFactory();
    await db.update(users).set({ deletedAt: new Date() }).where(eq(users.id, user.id));

    await expect(usersRepository.findReviewerIdentityById(user.id)).resolves.toBeUndefined();
  });

  it('returns undefined for an unknown id', async () => {
    await expect(usersRepository.findReviewerIdentityById(randomUUID())).resolves.toBeUndefined();
  });
});

describe('usersRepository.setJobTitle (BAL-628)', () => {
  async function jobTitleOf(userId: string): Promise<string | null | undefined> {
    const [row] = await db
      .select({ jobTitle: users.jobTitle })
      .from(users)
      .where(eq(users.id, userId));
    return row?.jobTitle;
  }

  it('starts NULL on a new user (migration 0121 adds the column with no default)', async () => {
    const user = await userFactory();
    await expect(jobTitleOf(user.id)).resolves.toBeNull();
  });

  it('writes the title, replaces it on a later save, and leaves other users alone', async () => {
    const user = await userFactory();
    const other = await userFactory();

    await usersRepository.setJobTitle(user.id, 'RevOps Lead');
    await expect(jobTitleOf(user.id)).resolves.toBe('RevOps Lead');

    await usersRepository.setJobTitle(user.id, 'Head of Sales Ops');
    await expect(jobTitleOf(user.id)).resolves.toBe('Head of Sales Ops');
    await expect(jobTitleOf(other.id)).resolves.toBeNull();
  });

  it('skips a soft-deleted user — the row is never touched', async () => {
    const user = await userFactory();
    await db.update(users).set({ deletedAt: new Date() }).where(eq(users.id, user.id));

    await usersRepository.setJobTitle(user.id, 'RevOps Lead');

    await expect(jobTitleOf(user.id)).resolves.toBeNull();
  });

  it('is a silent no-op for an unknown id', async () => {
    await expect(usersRepository.setJobTitle(randomUUID(), 'RevOps Lead')).resolves.toBeUndefined();
  });
});

describe('usersRepository.findEmailById — the PROJECTED actor-address read (BAL-522)', () => {
  it('returns exactly id + email, and NOT workosId / phone / firstName', async () => {
    const user = await userFactory({ phone: '+61412345678' });

    const row = await usersRepository.findEmailById(user.id);

    if (row === undefined) throw new Error('expected an email row');
    // The key SET is the invariant: this value crosses into a Stripe Customer payload, so a
    // widened projection must fail here rather than carry `workosId` off-platform.
    expect(Object.keys(row).sort((a, b) => a.localeCompare(b))).toEqual(['email', 'id']);
    expect(row.email).toBe(user.email);
    expect(row).not.toHaveProperty('workosId');
    expect(row).not.toHaveProperty('phone');
    expect(row).not.toHaveProperty('firstName');
  });

  it('excludes a soft-deleted user — the seed is skipped rather than seeded with a dead address', async () => {
    const user = await userFactory();
    await db.update(users).set({ deletedAt: new Date() }).where(eq(users.id, user.id));

    await expect(usersRepository.findEmailById(user.id)).resolves.toBeUndefined();
  });

  it('returns undefined for an unknown id', async () => {
    await expect(usersRepository.findEmailById(randomUUID())).resolves.toBeUndefined();
  });
});

describe('usersRepository.findSignInCandidateByEmail (BAL-705)', () => {
  it('matches the address case-insensitively and returns exactly id + email', async () => {
    const email = `Dana.${randomUUID()}@Example.com`;
    const user = await userFactory({ email });

    const row = await usersRepository.findSignInCandidateByEmail(email.toLowerCase());

    if (row === undefined) throw new Error('expected a candidate row');
    expect(row).toEqual({ id: user.id, email });
    expect(Object.keys(row).sort((a, b) => a.localeCompare(b))).toEqual(['email', 'id']);
  });

  it('returns undefined for an unknown address', async () => {
    await expect(
      usersRepository.findSignInCandidateByEmail(`nobody.${randomUUID()}@example.com`)
    ).resolves.toBeUndefined();
  });

  it('excludes a soft-deleted account', async () => {
    const user = await userFactory();
    await db.update(users).set({ deletedAt: new Date() }).where(eq(users.id, user.id));

    await expect(usersRepository.findSignInCandidateByEmail(user.email)).resolves.toBeUndefined();
  });

  it.each(['suspended', 'inactive'] as const)('excludes a %s account', async (status) => {
    const user = await userFactory();
    await db.update(users).set({ status }).where(eq(users.id, user.id));

    await expect(usersRepository.findSignInCandidateByEmail(user.email)).resolves.toBeUndefined();
  });
});

// ── BAL-494: the workspace column + the widened session-sync projection ───────

describe('usersRepository.findForSessionSync — widened projection (BAL-494 / BAL-553 / BAL-560)', () => {
  // ⚠ BAL-560 DELIBERATELY WIDENED THIS FROM NINE COLUMNS TO TEN, and retitled the test with
  // it. `platformCapabilities` is in the projection for the same reason `platformRole` is: the
  // session SEALS it, so `checkSessionDrift` must be able to notice a revoked or changed
  // override. Without it an override would go stale for the full 7-day cookie lifetime while
  // the role stayed in sync — worse than syncing neither.
  it('returns exactly the ten session-sync columns and NO PII (email / workosId / phone)', async () => {
    const user = await userFactory();

    const row = await usersRepository.findForSessionSync(user.id);

    if (row === null) throw new Error('expected a session-sync row');
    // The key SET is the invariant: this row feeds the session cookie, so a future
    // `select()` regression must fail loudly here rather than leak silently.
    expect(Object.keys(row).sort((a, b) => a.localeCompare(b))).toEqual([
      'activeCompanyId',
      'activeMode',
      'deletedAt',
      'expertApprovedAt',
      'expertProfileId',
      'onboardingCompleted',
      'platformCapabilities',
      'platformRole',
      'status',
      'verticalId',
    ]);
    expect(row).not.toHaveProperty('email');
    expect(row).not.toHaveProperty('workosId');
    expect(row).not.toHaveProperty('phone');
  });

  it('returns nulls for the widened columns on a plain user with no expert profile', async () => {
    const user = await userFactory();

    const row = await usersRepository.findForSessionSync(user.id);

    expect(row?.activeCompanyId).toBeNull();
    expect(row?.expertProfileId).toBeNull();
    expect(row?.expertApprovedAt).toBeNull();
    expect(row?.verticalId).toBeNull();
    // The pre-BAL-494 columns are unaffected by the widening.
    expect(row?.activeMode).toBe('client');
    expect(row?.status).toBe('active');
  });

  // BAL-553 — `buildImpersonatedSessionUser` seals the impersonation TARGET's own verticalId
  // from this same left-joined row, in one round trip.
  it('returns the expert profile verticalId from the SAME left-joined row as expertProfileId', async () => {
    const user = await userFactory();
    const profile = await expertFactory({ userId: user.id });

    const row = await usersRepository.findForSessionSync(user.id);

    expect(row?.expertProfileId).toBe(profile.id);
    expect(row?.verticalId).toBe(profile.verticalId);
  });

  it('returns the stored activeCompanyId once a workspace choice is persisted', async () => {
    const user = await userFactory();
    const company = await companyFactory({ name: 'Chosen Co' });
    await companyMemberFactory({ companyId: company.id, userId: user.id, role: 'member' });

    await usersRepository.update(user.id, { activeCompanyId: company.id });

    const row = await usersRepository.findForSessionSync(user.id);
    expect(row?.activeCompanyId).toBe(company.id);
  });

  it('carries approvedAt from the SAME expert_profiles row as expertProfileId', async () => {
    const user = await userFactory();
    const profile = await expertFactory({ userId: user.id });

    const row = await usersRepository.findForSessionSync(user.id);

    expect(row?.expertProfileId).toBe(profile.id);
    // Approved → the derived expert workspace is legitimate.
    expect(row?.expertApprovedAt).toBeInstanceOf(Date);
  });

  it('reports a DRAFT (unapproved) applicant as expertProfileId set but expertApprovedAt null', async () => {
    // The load-bearing distinction: expert status is existence AND approvedAt, so an
    // applicant awaiting review must not derive an expert workspace.
    const user = await userFactory();
    const draft = await expertDraftFactory({ userId: user.id });

    const row = await usersRepository.findForSessionSync(user.id);

    expect(row?.expertProfileId).toBe(draft.id);
    expect(row?.expertApprovedAt).toBeNull();
  });

  it('still does NOT filter soft-deleted users (the sync route must detect them)', async () => {
    const user = await userFactory();
    await usersRepository.softDelete(user.id);

    const row = await usersRepository.findForSessionSync(user.id);
    expect(row?.deletedAt).toBeInstanceOf(Date);
  });

  it('returns null for an unknown id', async () => {
    await expect(usersRepository.findForSessionSync(randomUUID())).resolves.toBeNull();
  });
});

describe('users.active_company_id (BAL-494 schema)', () => {
  it('round-trips through usersRepository.update and can be cleared back to null', async () => {
    const user = await userFactory();
    const company = await companyFactory({ name: 'Round Trip Co' });
    expect(user.activeCompanyId).toBeNull();

    const set = await usersRepository.update(user.id, { activeCompanyId: company.id });
    expect(set.activeCompanyId).toBe(company.id);

    // Persisted, not just reflected in the returned row.
    const reread = await usersRepository.findById(user.id);
    expect(reread?.activeCompanyId).toBe(company.id);

    const cleared = await usersRepository.update(user.id, { activeCompanyId: null });
    expect(cleared.activeCompanyId).toBeNull();
  });

  it('is NULLED by the FK ON DELETE SET NULL when the company is hard-deleted (the user survives)', async () => {
    // `companies` has no `deleted_at`, so a hard delete is the only removal path.
    // SET NULL (not cascade — that would delete the USER; not restrict — that would
    // fail the company delete with 23503) degrades to "no stored choice" → fallback.
    const user = await userFactory();
    const company = await companyFactory({ name: 'Doomed Co' });
    await usersRepository.update(user.id, { activeCompanyId: company.id });

    await db.delete(companies).where(eq(companies.id, company.id));

    const reread = await usersRepository.findById(user.id);
    expect(reread).toBeDefined();
    expect(reread?.id).toBe(user.id);
    expect(reread?.activeCompanyId).toBeNull();
  });
});

// ── BAL-560: the per-user platform-capability override column + its table CHECK ───────

/**
 * The FULL platform capability axis, taken from the one source of truth rather than
 * retyped. 17 after BAL-560, 19 after BAL-558; the EXACT count is pinned in
 * `packages/shared/src/authz/platform-capability-seal.test.ts` and in
 * `apps/web/src/lib/auth/session-cookie-size.test.ts` (where it is the cookie budget's
 * worst case). Here it only has to be a realistically large array that round-trips.
 */
const FULL_AXIS = Object.values(PLATFORM_CAPABILITIES);

/** The one constraint every probe below must name — never merely "something threw 23514". */
const STAFF_ARRAY_CHECK = 'users_platform_capabilities_staff_array';

describe('users.platform_capabilities — the column (BAL-560)', () => {
  it('defaults to NULL on a fresh row — the migration is a no-op for every existing user', async () => {
    const user = await userFactory();

    // NULL on the row itself…
    expect(user.platformCapabilities).toBeNull();
    // …and NULL through the session-sync projection, which is what seals the cookie.
    const row = await usersRepository.findForSessionSync(user.id);
    expect(row?.platformCapabilities).toBeNull();
  });

  it('accepts and round-trips an EMPTY array on a staff row — "holds nothing", NOT the same as NULL', async () => {
    // ⚠ THE DELIBERATE INVERSION OF THE `representations` PRECEDENT
    // (`representation_capabilities_nonempty` REQUIRES non-empty). Here `[]` is a real,
    // meaningful state and the CHECK must let it through, or the three-state encoding
    // (NULL = inherit / [] = nothing / [...] = verbatim) collapses to two.
    const user = await userFactory({ platformRole: 'admin' });

    await db.update(users).set({ platformCapabilities: [] }).where(eq(users.id, user.id));

    const row = await usersRepository.findForSessionSync(user.id);
    expect(row?.platformCapabilities).toEqual([]);
    // …and it is distinguishable from NULL, which is the entire point.
    expect(row?.platformCapabilities).not.toBeNull();
  });

  it('round-trips the FULL axis on a super_admin row, in order and element-identical', async () => {
    // Non-vacuity: an empty or one-element FULL_AXIS would make the toEqual below trivial.
    expect(FULL_AXIS.length).toBeGreaterThanOrEqual(16);
    const user = await userFactory({ platformRole: 'super_admin' });

    await db
      .update(users)
      .set({ platformCapabilities: [...FULL_AXIS] })
      .where(eq(users.id, user.id));

    const row = await usersRepository.findForSessionSync(user.id);
    // jsonb preserves ARRAY order (unlike object key order), so this is an ordered pin.
    expect(row?.platformCapabilities).toEqual([...FULL_AXIS]);
    expect(row?.platformCapabilities).toHaveLength(FULL_AXIS.length);
  });

  it('stores an UNKNOWN token VERBATIM — the database does not filter elements, the read path does', async () => {
    // ⚠ THIS IS THE POINT OF THE READ-PATH FILTER. `$type<PlatformCapability[]>()` is a
    // compile-time claim Postgres does not enforce, and the CHECK pins only the SHAPE — so a
    // hand edit, a script, or a token retired after the row was written all land here intact.
    // `resolvePlatformCapabilities` (`@balo/shared/authz`) is what DENIES the unknown token
    // and resolves the rest (the `representations.ts:130-137` rule); that half is pinned in
    // the shared package, because narrowing the axis must take effect without a backfill.
    const user = await userFactory({ platformRole: 'admin' });

    await db.execute(sql`
      UPDATE users
      SET platform_capabilities = '["view_platform_admin","a_token_that_no_longer_exists"]'::jsonb
      WHERE id = ${user.id}::uuid
    `);

    const row = await usersRepository.findForSessionSync(user.id);
    expect(row?.platformCapabilities).toEqual([
      'view_platform_admin',
      'a_token_that_no_longer_exists',
    ]);

    // BAL-560 — the OTHER half, asserted here so the DB → resolver seam is covered end to end
    // rather than each side being green in isolation: the read path DENIES the unknown token
    // and resolves the rest, and does NOT throw on it.
    expect(() => resolvePlatformCapabilities('admin', row?.platformCapabilities)).not.toThrow();
    const resolved = resolvePlatformCapabilities('admin', row?.platformCapabilities);
    expect(resolved).toEqual([PLATFORM_CAPABILITIES.VIEW_PLATFORM_ADMIN]);
    expect(resolved).toHaveLength(1);
  });

  it('can be cleared back to NULL on a staff row', async () => {
    // ⚠ `super_admin`, not `admin`: `FULL_AXIS` contains `manage_staff_capabilities`, which the
    // CHECK's escalation arm (fix round 3, R2) permits ONLY on a super_admin row. The role is
    // incidental to what this test is about — the clear-back-to-NULL path.
    const user = await userFactory({ platformRole: 'super_admin' });
    await db
      .update(users)
      .set({ platformCapabilities: [...FULL_AXIS] })
      .where(eq(users.id, user.id));
    expect(
      (await usersRepository.findForSessionSync(user.id))?.platformCapabilities
    ).not.toBeNull();

    await db.update(users).set({ platformCapabilities: null }).where(eq(users.id, user.id));

    expect((await usersRepository.findForSessionSync(user.id))?.platformCapabilities).toBeNull();
  });
});

describe(`users.platform_capabilities — the CHECK (${STAFF_ARRAY_CHECK}) (BAL-560 / D1 + D7)`, () => {
  // ⚠ EVERY probe below runs inside its OWN SAVEPOINT via the shared helpers. A raw
  // constraint violation ABORTS the surrounding transaction (memory
  // `reference_caught_23505_aborts_test_transaction` — same mechanism for any constraint
  // class), and the integration harness holds every test inside ONE outer transaction.
  // ⚠ Every probe also asserts the CONSTRAINT NAME, not merely `23514`: a typo'd column or a
  // NOT NULL would otherwise satisfy a code-only assertion and the probe would keep passing
  // after the constraint it means to pin is dropped.

  it('PAIRING, on INSERT: a platform_role=user row carrying an override is rejected', async () => {
    // D1 — a capability-only staff account must not exist. `platformRoleIsStaff` reads the
    // ROLE ONLY and is a live gate in `assignOwner`, in the impersonation staff-target
    // refusal, and in the session-sync promoted-target kill; a `user` row with an override
    // would make those three seams disagree with the capability seam about one person.
    await expectCheckViolation(
      sql`
        INSERT INTO users (workos_id, email, platform_role, platform_capabilities)
        VALUES ('bal560-insert-probe', 'bal560-insert-probe@test.com', 'user', '["view_platform_admin"]'::jsonb)
      `,
      STAFF_ARRAY_CHECK
    );
  });

  it('PAIRING, on INSERT: an EMPTY override on a platform_role=user row is rejected too', async () => {
    // `[]` is allowed on a STAFF row and forbidden here — the pairing arm is about the
    // column being non-NULL at all, not about it being non-empty.
    await expectCheckViolation(
      sql`
        INSERT INTO users (workos_id, email, platform_role, platform_capabilities)
        VALUES ('bal560-insert-empty', 'bal560-insert-empty@test.com', 'user', '[]'::jsonb)
      `,
      STAFF_ARRAY_CHECK
    );
  });

  it('PAIRING, on UPDATE: writing an override onto an existing platform_role=user row is rejected', async () => {
    const user = await userFactory();
    expect(user.platformRole).toBe('user');

    await expectConstraintViolation(
      '23514',
      (tx) =>
        tx
          .update(users)
          .set({ platformCapabilities: [PLATFORM_CAPABILITIES.VIEW_PLATFORM_ADMIN] })
          .where(eq(users.id, user.id)),
      STAFF_ARRAY_CHECK
    );
  });

  it('DOWNGRADE: demoting a staff row that ALREADY carries an override is rejected — this is what proves it is a TABLE check', async () => {
    // ⚠ THE LOAD-BEARING TEST FOR D1's "table CHECK, not a column CHECK". A column check
    // over `platform_capabilities` alone would see nothing wrong with this UPDATE and would
    // silently orphan the override on a non-staff row.
    const user = await userFactory({ platformRole: 'admin' });
    await db
      .update(users)
      .set({ platformCapabilities: [PLATFORM_CAPABILITIES.VIEW_PLATFORM_ADMIN] })
      .where(eq(users.id, user.id));

    await expectConstraintViolation(
      '23514',
      (tx) => tx.update(users).set({ platformRole: 'user' }).where(eq(users.id, user.id)),
      STAFF_ARRAY_CHECK
    );
  });

  it('DOWNGRADE is ALLOWED when the override is NULL — the CHECK does not over-reject', async () => {
    // The counterpart to the test above: without this, a CHECK that rejected every downgrade
    // would pass the suite and break a real, legitimate operation.
    const user = await userFactory({ platformRole: 'admin' });

    await db.update(users).set({ platformRole: 'user' }).where(eq(users.id, user.id));

    const row = await usersRepository.findForSessionSync(user.id);
    expect(row?.platformRole).toBe('user');
    expect(row?.platformCapabilities).toBeNull();
  });

  // SHAPE (D7) — `jsonb_typeof(...) = 'array'`. A bare jsonb column happily stores any of
  // these, and each one would make the three-state encoding ambiguous.
  // ⚠ `jsonb_typeof` is used rather than `jsonb_array_length` precisely so these fail 23514
  // instead of erroring 22023 — SQL does not guarantee AND short-circuits.
  it.each([
    ['JSON null (NOT the same as SQL NULL)', `'null'::jsonb`],
    ['a number', `'42'::jsonb`],
    ['a string', `'"view_platform_admin"'::jsonb`],
    ['a boolean', `'true'::jsonb`],
    ['an object', `'{"view_platform_admin":true}'::jsonb`],
  ])('SHAPE: %s on a staff row is rejected', async (_label, literal) => {
    const user = await userFactory({ platformRole: 'admin' });

    await expectCheckViolation(
      sql`UPDATE users SET platform_capabilities = ${sql.raw(literal)} WHERE id = ${user.id}::uuid`,
      STAFF_ARRAY_CHECK
    );
  });

  it('SHAPE: a real jsonb ARRAY on a staff row is ACCEPTED — the shape arm does not over-reject', async () => {
    const user = await userFactory({ platformRole: 'admin' });

    await db.execute(
      sql`UPDATE users SET platform_capabilities = '["view_platform_admin"]'::jsonb WHERE id = ${user.id}::uuid`
    );

    const row = await usersRepository.findForSessionSync(user.id);
    expect(row?.platformCapabilities).toEqual(['view_platform_admin']);
  });

  // ── LENGTH (fix round 1, security F1) ────────────────────────────────────────────────────
  //
  // ⚠ THE COOKIE LOCKOUT THIS ARM CLOSES. `SessionUser.platformCapabilities` is SEALED into
  // `balo_session`, and a browser SILENTLY DISCARDS a `Set-Cookie` over 4096 bytes — no error,
  // no recovery, the user just bounces to /login forever. Nothing bounded this column before:
  // the axis has only a small fixed set of distinct tokens, but jsonb happily stores the same
  // one 40 times, and a measured 26-entry raw-STRING override seals to 4097 bytes — one byte
  // past the cliff (BAL-558's INDEX encoding raises this considerably). The figure is computed
  // in `apps/web/src/lib/auth/session-cookie-size.test.ts`, the test titled "PROOF OF THE
  // REASON (F1): a DUPLICATE-heavy override blows the cliff RAW, and is bounded by the encoder";
  // everywhere else quotes it.
  // The seal path de-duplicates and filters
  // (`apps/web/src/lib/auth/session-platform-capabilities.ts`); this is the database half of the
  // same bound, so a row cannot even hold a value that would overrun.

  it('LENGTH: a 65-entry array on a staff row is rejected — one past the bound', async () => {
    const user = await userFactory({ platformRole: 'admin' });
    const sixtyFive = JSON.stringify(Array.from({ length: 65 }, () => 'view_platform_admin'));
    expect(JSON.parse(sixtyFive)).toHaveLength(65);

    await expectCheckViolation(
      sql`UPDATE users SET platform_capabilities = ${sixtyFive}::jsonb WHERE id = ${user.id}::uuid`,
      STAFF_ARRAY_CHECK
    );
  });

  it('LENGTH: a 400-entry DUPLICATE-ONLY array is rejected — the realistic lockout shape', async () => {
    // Duplicates are what made the lockout reachable: every entry here is a VALID token, so
    // neither the shape arm nor the read-path filter would have stopped it.
    // ⚠ RE-AIMED FROM 40 IN FIX ROUND 3 (R8). 40 is now UNDER the bound and would be stored — not
    // a regression, because seal-time de-duplication is what bounds the cookie and it collapses
    // this to one entry. The probe therefore has to sit past the new bound to test anything.
    const user = await userFactory({ platformRole: 'admin' });
    const duplicated = JSON.stringify(Array.from({ length: 400 }, () => 'view_platform_admin'));
    expect(JSON.parse(duplicated)).toHaveLength(400);

    await expectCheckViolation(
      sql`UPDATE users SET platform_capabilities = ${duplicated}::jsonb WHERE id = ${user.id}::uuid`,
      STAFF_ARRAY_CHECK
    );
  });

  it('LENGTH: exactly 64 — AT the bound — is ACCEPTED (the CHECK does not over-reject)', async () => {
    // ⚠ THE PAIRED NON-OVER-REJECTION TEST. Without it, a CHECK bounded at (say) 63 would pass
    // every rejection probe above while refusing a legal value.
    const user = await userFactory({ platformRole: 'admin' });
    const sixtyFour = JSON.stringify(Array.from({ length: 64 }, () => 'view_platform_admin'));
    expect(JSON.parse(sixtyFour)).toHaveLength(64);

    await db.execute(
      sql`UPDATE users SET platform_capabilities = ${sixtyFour}::jsonb WHERE id = ${user.id}::uuid`
    );

    const stored = (await usersRepository.findForSessionSync(user.id))?.platformCapabilities;
    expect(stored).toHaveLength(64);
  });

  it('LENGTH: the full axis is ACCEPTED — the bound has real slack above it', async () => {
    // ⚠ 29 is `Object.keys(PLATFORM_CAPABILITIES).length` after home featuring and the CHECK does NOT
    // track it. Until fix round 3 (R8) the bound WAS 17 (the count at the time), so an 18th
    // platform token would have made this exact write fail with a mystifying 23514 — a silent
    // migration obligation on every new token. 64 is deliberate slack so that stops being true.
    // If the axis ever exceeds 64, the fix is a MIGRATION bumping the bound, not a smaller
    // fixture here.
    const user = await userFactory({ platformRole: 'super_admin' });
    expect(FULL_AXIS).toHaveLength(29);

    await db
      .update(users)
      .set({ platformCapabilities: [...FULL_AXIS] })
      .where(eq(users.id, user.id));

    expect(await usersRepository.findForSessionSync(user.id)).toMatchObject({
      platformCapabilities: [...FULL_AXIS],
    });
  });

  it('LENGTH: the guard is a CASE, so a non-array still fails 23514 and never errors 22023', async () => {
    // ⚠ THE EVALUATION-ORDER PROBE. `jsonb_array_length` on a scalar raises 22023 — a CRASH, not
    // a clean constraint violation — so the length call must never reach one. SQL does not
    // guarantee `AND` short-circuits left-to-right and Postgres may reorder the arms by cost, so
    // the bare `jsonb_typeof(...) = 'array' AND jsonb_array_length(...) <= 64` form is a HAZARD.
    // ⚠ It is NOT a reproducible failure: on PG16 the bare form also short-circuited and raised a
    // clean 23514 (fix round 2, V2). That is one planner's choice on one query, not a guarantee —
    // so this test pins the OUTCOME the `CASE` makes unconditional, and must not be read as
    // evidence that the bare form fails. Asserting the CONSTRAINT NAME rather than "it threw" is
    // what distinguishes a clean 23514 from a 22023 crash: `expectCheckViolation` requires 23514.
    const user = await userFactory({ platformRole: 'admin' });

    await expectCheckViolation(
      sql`UPDATE users SET platform_capabilities = '42'::jsonb WHERE id = ${user.id}::uuid`,
      STAFF_ARRAY_CHECK
    );
  });

  // ── ESCALATION (fix round 3, R2) ─────────────────────────────────────────────────────────
  //
  // ⚠ THE ONE-ROW PRIVILEGE ESCALATION THIS ARM CLOSES. An override REPLACES the role bundle and
  // is deliberately unclamped, so `platform_capabilities = ['manage_staff_capabilities']` on a
  // `platform_role='admin'` row resolves to exactly that token — a plain admin who can then write
  // any token onto any staff row, including onto themselves. The resolver must NOT special-case
  // it (that would reintroduce clamping, which makes "an admin, minus promo codes"
  // inexpressible), so the storage rule is where it is refused.
  //
  // ⚠ THE RULE IS "ONLY ON A `super_admin` ROW", NOT "never in an override" — BAL-561 pre-fills a
  // Custom override from the current role bundle, which for a super_admin INCLUDES this token,
  // and its floor rule 3 requires a sole super_admin to keep it. The accepted arm below is what
  // stops the rule being silently re-broadened into the blanket form.

  it('ESCALATION: manage_staff_capabilities in an override on an ADMIN row is rejected', async () => {
    const user = await userFactory({ platformRole: 'admin' });

    await expectCheckViolation(
      sql`UPDATE users SET platform_capabilities = '["manage_staff_capabilities"]'::jsonb WHERE id = ${user.id}::uuid`,
      STAFF_ARRAY_CHECK
    );
  });

  it('ESCALATION: it is rejected even when BURIED among legitimate tokens on an admin row', async () => {
    // A one-element probe alone would also pass against a naive `= '["manage_staff_capabilities"]'`
    // equality arm. `@>` is CONTAINMENT, and this is the probe that pins that.
    const user = await userFactory({ platformRole: 'admin' });

    await expectCheckViolation(
      sql`UPDATE users SET platform_capabilities = '["view_platform_admin","manage_staff_capabilities","redrive_job"]'::jsonb WHERE id = ${user.id}::uuid`,
      STAFF_ARRAY_CHECK
    );
  });

  it('ESCALATION: the SAME override on a super_admin row is ACCEPTED — the arm does not over-reject', async () => {
    // ⚠ THE PAIRED NON-OVER-REJECTION TEST, and it is load-bearing rather than decorative:
    // without it, tightening the arm to the blanket "never in any override" form would pass every
    // rejection probe above while making BAL-561's Custom pre-fill impossible for a sole
    // super_admin — the exact incompatibility R2 exists to correct.
    const user = await userFactory({ platformRole: 'super_admin' });

    await db.execute(
      sql`UPDATE users SET platform_capabilities = '["view_platform_admin","manage_staff_capabilities"]'::jsonb WHERE id = ${user.id}::uuid`
    );

    const row = await usersRepository.findForSessionSync(user.id);
    expect(row?.platformCapabilities).toEqual(['view_platform_admin', 'manage_staff_capabilities']);
    expect(row?.platformCapabilities).toHaveLength(2);
  });

  it('ESCALATION: a super_admin → admin DEMOTION carrying the token is rejected — the table check holds on the ROLE side too', async () => {
    // ⚠ The obligation this places on BAL-561: an override must be cleared or re-stated on ANY
    // role change, not only on a demotion to `user`. Because an override REPLACES the role's set,
    // a super_admin → admin demotion would otherwise leave every super_admin-only token in place.
    const user = await userFactory({ platformRole: 'super_admin' });
    await db.execute(
      sql`UPDATE users SET platform_capabilities = '["manage_staff_capabilities"]'::jsonb WHERE id = ${user.id}::uuid`
    );

    await expectConstraintViolation(
      '23514',
      (tx) => tx.update(users).set({ platformRole: 'admin' }).where(eq(users.id, user.id)),
      STAFF_ARRAY_CHECK
    );
  });

  it('ESCALATION: the same demotion IS allowed once the token is dropped from the override', async () => {
    // The counterpart: the arm must reject the demotion for the TOKEN, not for being a demotion.
    const user = await userFactory({ platformRole: 'super_admin' });
    await db.execute(
      sql`UPDATE users SET platform_capabilities = '["manage_staff_capabilities"]'::jsonb WHERE id = ${user.id}::uuid`
    );

    await db
      .update(users)
      .set({ platformRole: 'admin', platformCapabilities: [PLATFORM_CAPABILITIES.REDRIVE_JOB] })
      .where(eq(users.id, user.id));

    const row = await usersRepository.findForSessionSync(user.id);
    expect(row?.platformRole).toBe('admin');
    expect(row?.platformCapabilities).toEqual(['redrive_job']);
  });
});

/**
 * BAL-568 — **LIVENESS IS READ LIVE, NOT CACHED.**
 *
 * ⚠⚠ THE ACCEPTANCE CASE IS ONLY EXPRESSIBLE AS A DIRECT ROW UPDATE, AND THAT IS THE RIGHT TEST,
 * NOT A WORKAROUND. No application code path anywhere writes `status = 'suspended' | 'inactive'`
 * — there is no admin surface to suspend an account today, only a direct database edit. So
 * "suspended between render and submit" cannot be driven through a Server Action or an API route;
 * it is driven here, against a real Postgres, exactly as an operator would cause it.
 */
describe('BAL-568 — liveness is read live, not cached', () => {
  it('⚠ a row read as LIVE one moment refuses the next, after a direct status flip', async () => {
    const user = await userFactory();

    // ── the "render": the account is live and every seam lets it act.
    const before = await usersRepository.findForSessionSync(user.id);
    expect(before).not.toBeNull();
    expect(classifyAccountRefusal(before)).toBeNull();

    // ── the suspension, between render and submit.
    await db.update(users).set({ status: 'suspended' }).where(eq(users.id, user.id));

    // ── the "submit": the SAME read now refuses. Nothing was cached across the flip.
    const after = await usersRepository.findForSessionSync(user.id);
    expect(classifyAccountRefusal(after)).toBe('account_suspended');
  });

  it('the soft-delete arm refuses as account_deleted', async () => {
    const user = await userFactory();
    expect(classifyAccountRefusal(await usersRepository.findForSessionSync(user.id))).toBeNull();

    await usersRepository.softDelete(user.id);

    expect(classifyAccountRefusal(await usersRepository.findForSessionSync(user.id))).toBe(
      'account_deleted'
    );
  });

  it("'inactive' — a retired login — refuses as account_inactive", async () => {
    const user = await userFactory();
    await db.update(users).set({ status: 'inactive' }).where(eq(users.id, user.id));

    expect(classifyAccountRefusal(await usersRepository.findForSessionSync(user.id))).toBe(
      'account_inactive'
    );
  });

  /**
   * ⚠ PRECEDENCE, AGAINST A REAL ROW. The one case where the two conditions disagree:
   * `account_deleted` wins, because that is the order the shipped session-sync route branches in
   * and BAL-197's copy was written against it.
   */
  it('⚠ suspended AND soft-deleted reads account_deleted, not account_suspended', async () => {
    const user = await userFactory();
    await db
      .update(users)
      .set({ status: 'suspended', deletedAt: new Date() })
      .where(eq(users.id, user.id));

    expect(classifyAccountRefusal(await usersRepository.findForSessionSync(user.id))).toBe(
      'account_deleted'
    );
  });
});

describe('usersRepository.updateName', () => {
  async function nameAudits(userId: string) {
    return db
      .select()
      .from(auditEvents)
      .where(and(eq(auditEvents.entityId, userId), eq(auditEvents.action, 'user.name_changed')));
  }

  it('updates the name and records one user.name_changed row, from → to', async () => {
    const user = await userFactory({ firstName: 'Ada', lastName: 'Lovelace' });

    expect(
      await usersRepository.updateName({ userId: user.id, firstName: 'Augusta', lastName: 'King' })
    ).toEqual({ changed: true });

    const [row] = await db
      .select({ firstName: users.firstName, lastName: users.lastName })
      .from(users)
      .where(eq(users.id, user.id));
    expect(row).toEqual({ firstName: 'Augusta', lastName: 'King' });

    const audits = await nameAudits(user.id);
    expect(audits).toHaveLength(1);
    expect(audits[0]).toMatchObject({
      actorUserId: user.id,
      entityType: 'user',
      metadata: {
        from: { firstName: 'Ada', lastName: 'Lovelace' },
        to: { firstName: 'Augusta', lastName: 'King' },
      },
    });
    expect(audits[0]?.metadata).not.toHaveProperty('actorImpersonating');
  });

  it('writes nothing and records nothing when the name is unchanged', async () => {
    const user = await userFactory({ firstName: 'Ada', lastName: 'Lovelace' });

    expect(
      await usersRepository.updateName({ userId: user.id, firstName: 'Ada', lastName: 'Lovelace' })
    ).toEqual({ changed: false });
    expect(await nameAudits(user.id)).toHaveLength(0);
  });

  it('records a first-time name (from null), e.g. at onboarding', async () => {
    const user = await userFactory({ firstName: null, lastName: null });

    await usersRepository.updateName({ userId: user.id, firstName: 'Ada', lastName: 'Lovelace' });

    const [audit] = await nameAudits(user.id);
    expect(audit?.metadata).toMatchObject({ from: { firstName: null, lastName: null } });
  });

  it('marks a change made under staff impersonation, naming the staff member', async () => {
    const user = await userFactory({ firstName: 'Ada', lastName: 'Lovelace' });
    const staff = await userFactory();

    await usersRepository.updateName({
      userId: user.id,
      firstName: 'Augusta',
      lastName: 'Lovelace',
      actorImpersonatorUserId: staff.id,
    });

    const [audit] = await nameAudits(user.id);
    expect(audit).toMatchObject({
      actorUserId: user.id,
      metadata: { actorImpersonating: true, actorImpersonatorUserId: staff.id },
    });
  });

  it('throws for a missing user and records nothing', async () => {
    const missing = randomUUID();
    await expect(
      usersRepository.updateName({ userId: missing, firstName: 'Ada', lastName: 'Lovelace' })
    ).rejects.toThrow('updateName: user row not found');
    expect(await nameAudits(missing)).toHaveLength(0);
  });
});

describe('usersRepository notifications seen cursor (BAL-619)', () => {
  const T1 = new Date('2026-01-01T00:00:00.000Z');
  const T2 = new Date('2026-01-02T00:00:00.000Z');

  it('findNotificationsLastSeenAt returns null for a fresh user', async () => {
    const user = await userFactory();
    expect(await usersRepository.findNotificationsLastSeenAt(user.id)).toBeNull();
  });

  it('advance sets the cursor from null and returns the stored value', async () => {
    const user = await userFactory();

    const stored = await usersRepository.advanceNotificationsSeenThrough(user.id, T1);

    expect(stored?.toISOString()).toBe(T1.toISOString());
    const read = await usersRepository.findNotificationsLastSeenAt(user.id);
    expect(read?.toISOString()).toBe(T1.toISOString());
  });

  it('is monotonic: an older through never moves the cursor back', async () => {
    const user = await userFactory();

    await usersRepository.advanceNotificationsSeenThrough(user.id, T2);
    const stored = await usersRepository.advanceNotificationsSeenThrough(user.id, T1);

    expect(stored?.toISOString()).toBe(T2.toISOString());
    const read = await usersRepository.findNotificationsLastSeenAt(user.id);
    expect(read?.toISOString()).toBe(T2.toISOString());
  });

  it('clamps a future through to NOW() (the transaction clock)', async () => {
    const user = await userFactory();
    const future = new Date(Date.now() + 24 * 60 * 60 * 1000);

    const stored = await usersRepository.advanceNotificationsSeenThrough(user.id, future);

    const rows = await db.execute<{ now: Date }>(sql`SELECT now() AS now`);
    const dbNow = rows[0]?.now;
    expect(dbNow).toBeDefined();
    expect(stored?.getTime()).toBe(new Date(dbNow as Date).getTime());
    expect(stored?.getTime()).toBeLessThan(future.getTime());
  });

  it('returns null and writes nothing for a soft-deleted user', async () => {
    const user = await userFactory();
    await db.update(users).set({ deletedAt: new Date() }).where(eq(users.id, user.id));

    expect(await usersRepository.advanceNotificationsSeenThrough(user.id, T1)).toBeNull();
    expect(await usersRepository.findNotificationsLastSeenAt(user.id)).toBeNull();
    const [row] = await db
      .select({ seen: users.notificationsLastSeenAt })
      .from(users)
      .where(eq(users.id, user.id));
    expect(row?.seen).toBeNull();
  });

  it("does not touch another user's cursor", async () => {
    const user = await userFactory();
    const other = await userFactory();

    await usersRepository.advanceNotificationsSeenThrough(user.id, T1);

    expect(await usersRepository.findNotificationsLastSeenAt(other.id)).toBeNull();
  });
});

describe('usersRepository client SMS consent (BAL-655)', () => {
  const PHONE = '+61412345678';
  const VERIFIED_AT = new Date('2026-03-01T09:00:00.000Z');

  async function verifiedUser() {
    return userFactory({ phone: PHONE, phoneVerifiedAt: VERIFIED_AT });
  }

  async function consentAudits(userId: string) {
    return db
      .select()
      .from(auditEvents)
      .where(
        and(
          eq(auditEvents.entityId, userId),
          or(
            eq(auditEvents.action, 'user.client_sms_opted_in'),
            eq(auditEvents.action, 'user.client_sms_opted_out')
          )
        )
      );
  }

  async function storedRow(userId: string) {
    const [row] = await db
      .select({
        phone: users.phone,
        phoneVerifiedAt: users.phoneVerifiedAt,
        clientSmsOptedInAt: users.clientSmsOptedInAt,
      })
      .from(users)
      .where(eq(users.id, userId));
    if (row === undefined) throw new Error('expected a users row');
    return row;
  }

  describe('findClientSmsConsent', () => {
    it('returns exactly phone, phoneVerifiedAt and clientSmsOptedInAt', async () => {
      const user = await verifiedUser();
      await usersRepository.setClientSmsConsent({ userId: user.id, optedIn: true });

      const row = await usersRepository.findClientSmsConsent(user.id);

      if (row === undefined) throw new Error('expected a consent row');
      expect(Object.keys(row).sort((a, b) => a.localeCompare(b))).toEqual([
        'clientSmsOptedInAt',
        'phone',
        'phoneVerifiedAt',
      ]);
      expect(row.phone).toBe(PHONE);
      expect(row.phoneVerifiedAt).toEqual(VERIFIED_AT);
      expect(row.clientSmsOptedInAt).toBeInstanceOf(Date);
    });

    it('returns null columns for a user with no phone and no consent', async () => {
      const user = await userFactory();

      await expect(usersRepository.findClientSmsConsent(user.id)).resolves.toEqual({
        phone: null,
        phoneVerifiedAt: null,
        clientSmsOptedInAt: null,
      });
    });

    it('excludes a soft-deleted user', async () => {
      const user = await verifiedUser();
      await db.update(users).set({ deletedAt: new Date() }).where(eq(users.id, user.id));

      await expect(usersRepository.findClientSmsConsent(user.id)).resolves.toBeUndefined();
    });

    it('returns undefined for an unknown id', async () => {
      await expect(usersRepository.findClientSmsConsent(randomUUID())).resolves.toBeUndefined();
    });
  });

  describe('setClientSmsConsent', () => {
    it('opts a verified user in: changed, sets the column, records one opted_in row', async () => {
      const user = await verifiedUser();

      await expect(
        usersRepository.setClientSmsConsent({ userId: user.id, optedIn: true })
      ).resolves.toEqual({ outcome: 'changed' });

      const row = await storedRow(user.id);
      expect(row.clientSmsOptedInAt).toBeInstanceOf(Date);

      const audits = await consentAudits(user.id);
      expect(audits).toHaveLength(1);
      expect(audits[0]).toMatchObject({
        actorUserId: user.id,
        action: 'user.client_sms_opted_in',
        entityType: 'user',
        entityId: user.id,
      });
      // No phone number in the audit trail.
      expect(audits[0]?.metadata).toEqual({});
    });

    it('a repeat opt-in is unchanged, keeps the original timestamp and records nothing more', async () => {
      const user = await verifiedUser();
      await usersRepository.setClientSmsConsent({ userId: user.id, optedIn: true });
      const first = (await storedRow(user.id)).clientSmsOptedInAt;
      if (first === null) throw new Error('expected consent to be set');

      await expect(
        usersRepository.setClientSmsConsent({ userId: user.id, optedIn: true })
      ).resolves.toEqual({ outcome: 'unchanged' });

      expect((await storedRow(user.id)).clientSmsOptedInAt?.getTime()).toBe(first.getTime());
      expect(await consentAudits(user.id)).toHaveLength(1);
    });

    it('refuses to opt in a user without a verified phone and writes nothing', async () => {
      const user = await userFactory({ phone: PHONE, phoneVerifiedAt: null });

      await expect(
        usersRepository.setClientSmsConsent({ userId: user.id, optedIn: true })
      ).resolves.toEqual({ outcome: 'phone_not_verified' });

      expect((await storedRow(user.id)).clientSmsOptedInAt).toBeNull();
      expect(await consentAudits(user.id)).toHaveLength(0);
    });

    it('opts out by clearing ONLY the consent column and records one opted_out row', async () => {
      const user = await verifiedUser();
      await usersRepository.setClientSmsConsent({ userId: user.id, optedIn: true });

      await expect(
        usersRepository.setClientSmsConsent({ userId: user.id, optedIn: false })
      ).resolves.toEqual({ outcome: 'changed' });

      expect(await storedRow(user.id)).toEqual({
        phone: PHONE,
        phoneVerifiedAt: VERIFIED_AT,
        clientSmsOptedInAt: null,
      });
      const optedOut = (await consentAudits(user.id)).filter(
        (a) => a.action === 'user.client_sms_opted_out'
      );
      expect(optedOut).toHaveLength(1);
      expect(optedOut[0]).toMatchObject({ actorUserId: user.id, entityType: 'user' });
      expect(optedOut[0]?.metadata).toEqual({});
    });

    it('an opt-out with no consent on file is unchanged and records nothing', async () => {
      const user = await verifiedUser();

      await expect(
        usersRepository.setClientSmsConsent({ userId: user.id, optedIn: false })
      ).resolves.toEqual({ outcome: 'unchanged' });

      expect(await consentAudits(user.id)).toHaveLength(0);
    });

    it('throws for a missing user and records nothing', async () => {
      const missing = randomUUID();

      await expect(
        usersRepository.setClientSmsConsent({ userId: missing, optedIn: true })
      ).rejects.toThrow('setClientSmsConsent: user row not found');
      expect(await consentAudits(missing)).toHaveLength(0);
    });

    it('throws for a soft-deleted user and writes nothing', async () => {
      const user = await verifiedUser();
      await db.update(users).set({ deletedAt: new Date() }).where(eq(users.id, user.id));

      await expect(
        usersRepository.setClientSmsConsent({ userId: user.id, optedIn: true })
      ).rejects.toThrow('setClientSmsConsent: user row not found');
      expect((await storedRow(user.id)).clientSmsOptedInAt).toBeNull();
      expect(await consentAudits(user.id)).toHaveLength(0);
    });

    it('does not touch another user', async () => {
      const user = await verifiedUser();
      const other = await verifiedUser();

      await usersRepository.setClientSmsConsent({ userId: user.id, optedIn: true });

      expect((await storedRow(other.id)).clientSmsOptedInAt).toBeNull();
    });
  });

  it('setPhoneVerified with a new number keeps the consent timestamp', async () => {
    const user = await verifiedUser();
    await usersRepository.setClientSmsConsent({ userId: user.id, optedIn: true });
    const consentedAt = (await storedRow(user.id)).clientSmsOptedInAt;
    if (consentedAt === null) throw new Error('expected consent to be set');

    const newVerifiedAt = new Date('2026-04-01T09:00:00.000Z');
    await usersRepository.setPhoneVerified(user.id, '+61498765432', newVerifiedAt);

    expect(await storedRow(user.id)).toEqual({
      phone: '+61498765432',
      phoneVerifiedAt: newVerifiedAt,
      clientSmsOptedInAt: consentedAt,
    });
  });
});

describe('insertPersonalWorkspaceInTx (BAL-690)', () => {
  it.each([
    ['Dana', "Dana's Workspace"],
    [null, 'My Workspace'],
  ])('creates a personal workspace and owner row for first name %s', async (firstName, name) => {
    const user = await userFactory();

    const { company, membership } = await insertPersonalWorkspaceInTx(db, {
      userId: user.id,
      firstName,
    });

    expect(company).toMatchObject({ name, isPersonal: true });
    expect(membership).toMatchObject({
      companyId: company.id,
      userId: user.id,
      role: 'owner',
      joinMethod: 'personal_workspace',
      deletedAt: null,
    });
  });

  it('never writes users.active_company_id', async () => {
    const user = await userFactory();

    await insertPersonalWorkspaceInTx(db, { userId: user.id, firstName: 'Dana' });

    const [after] = await db.select().from(users).where(eq(users.id, user.id));
    expect(after?.activeCompanyId).toBeNull();
  });
});
