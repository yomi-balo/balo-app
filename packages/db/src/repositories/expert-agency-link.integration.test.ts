import { describe, it, expect, vi, afterEach } from 'vitest';
import { randomUUID } from 'node:crypto';
import { and, eq, isNull } from 'drizzle-orm';
import { suggestCompanyNameFromEmail } from '@balo/shared/domains';
import { db } from '../client';
import {
  agencies,
  agencyMembers,
  partyDomains,
  creditSessions,
  expertPayoutDetails,
  expertPayoutRecords,
  expertProfiles,
  type ApplicationStatus,
} from '../schema';
import {
  agencyFactory,
  agencyMemberFactory,
  companyFactory,
  creditWalletFactory,
  engagementFactory,
  expertDraftFactory,
  expertFactory,
  userFactory,
} from '../test/factories';
import { AgencyDomainCaptureConflictError } from './agencies';
import { expertsRepository } from './experts';
import { partyDomainsRepository } from './party-domains';
import { usersRepository } from './users';
import {
  expertAgencyLinkRepository,
  type AgencySetUpInput,
  type ExpertAgencyLinkInput,
} from './expert-agency-link';

/**
 * Integration tests for `expertAgencyLinkRepository` (BAL-688): the agency step's decision tree
 * against real party-domain ownership, the link writes it leads to, the already-linked no-op
 * (including the concurrent-link race), and the backfill script's profile finder.
 */

afterEach(() => {
  vi.restoreAllMocks();
});

async function ownDomain(
  partyType: 'agency' | 'company',
  partyId: string,
  domain: string
): Promise<void> {
  const actor = await userFactory();
  const result = await partyDomainsRepository.capture(
    { partyType, partyId, domain, actorUserId: actor.id },
    db
  );
  if (result.outcome !== 'captured') throw new Error(`could not capture ${domain}`);
}

/** A draft expert whose user has `email`, with the link input the wizard would send. */
async function applicant(
  email: string,
  opts: { emailVerified?: boolean; firstName?: string | null; lastName?: string | null } = {}
): Promise<ExpertAgencyLinkInput> {
  const user = await userFactory({ email });
  const draft = await expertDraftFactory({ userId: user.id });
  return {
    userId: user.id,
    email,
    emailVerified: opts.emailVerified ?? true,
    firstName: opts.firstName === undefined ? 'Dana' : opts.firstName,
    lastName: opts.lastName === undefined ? 'Okoro' : opts.lastName,
    expertProfileId: draft.id,
  };
}

async function profileAgencyId(expertProfileId: string): Promise<string | null> {
  const profile = await expertsRepository.findProfileById(expertProfileId);
  if (profile === undefined) throw new Error(`no profile ${expertProfileId}`);
  return profile.agencyId;
}

async function agencyName(agencyId: string): Promise<string | undefined> {
  const [row] = await db
    .select({ name: agencies.name })
    .from(agencies)
    .where(eq(agencies.id, agencyId));
  return row?.name;
}

async function liveMembershipsOf(userId: string) {
  return db
    .select()
    .from(agencyMembers)
    .where(and(eq(agencyMembers.userId, userId), isNull(agencyMembers.deletedAt)));
}

describe('expertAgencyLinkRepository.resolve', () => {
  it('resolves an unverified email to solo, even when an agency owns its domain', async () => {
    const agency = await agencyFactory();
    await ownDomain('agency', agency.id, 'unverified-agency.com');

    expect(await expertAgencyLinkRepository.resolve('dana@unverified-agency.com', false)).toEqual({
      kind: 'solo',
      reason: 'unverified',
    });
  });

  it('resolves a freemail address to solo', async () => {
    expect(await expertAgencyLinkRepository.resolve('dana@gmail.com', true)).toEqual({
      kind: 'solo',
      reason: 'personal_domain',
    });
  });

  it('resolves an address with no usable domain to solo', async () => {
    expect(await expertAgencyLinkRepository.resolve('not-an-email', true)).toEqual({
      kind: 'solo',
      reason: 'personal_domain',
    });
  });

  it('resolves an unowned corporate domain to provision, with the suggested name', async () => {
    const email = 'dana@unowned-consulting.com';
    expect(await expertAgencyLinkRepository.resolve(email, true)).toEqual({
      kind: 'provision',
      name: suggestCompanyNameFromEmail(email),
    });
  });

  it("resolves an agency's domain to join that agency, with its live member count", async () => {
    const agency = await agencyFactory({ name: 'CloudPeak' });
    const member = await userFactory();
    await agencyMemberFactory({ agencyId: agency.id, userId: member.id, role: 'owner' });
    await ownDomain('agency', agency.id, 'cloudpeak.com');

    expect(await expertAgencyLinkRepository.resolve('dana@cloudpeak.com', true)).toEqual({
      kind: 'join',
      agency: { id: agency.id, name: 'CloudPeak', memberCount: 1 },
    });
  });

  it("resolves a company's domain to solo", async () => {
    const company = await companyFactory();
    await ownDomain('company', company.id, 'northwind-industrial.com');

    expect(await expertAgencyLinkRepository.resolve('dana@northwind-industrial.com', true)).toEqual(
      { kind: 'solo', reason: 'company_domain' }
    );
  });

  it('resolves an agency domain whose agency row is gone to provision', async () => {
    await ownDomain('agency', randomUUID(), 'dangling-owner.com');
    const email = 'dana@dangling-owner.com';

    expect(await expertAgencyLinkRepository.resolve(email, true)).toEqual({
      kind: 'provision',
      name: suggestCompanyNameFromEmail(email),
    });
  });
});

describe('expertAgencyLinkRepository.link', () => {
  it('links an unverified applicant to a fresh solo agency named after them, as its owner', async () => {
    const input = await applicant('dana@unverified-link.com', { emailVerified: false });

    const result = await expertAgencyLinkRepository.link(input);

    expect(result.outcome).toBe('solo');
    expect(result.fresh).toBe(true);
    expect(await profileAgencyId(input.expertProfileId)).toBe(result.agencyId);
    expect(await agencyName(result.agencyId)).toBe('Dana Okoro');
    const memberships = await liveMembershipsOf(input.userId);
    expect(memberships.map((m) => [m.agencyId, m.role])).toEqual([[result.agencyId, 'owner']]);
    expect(await partyDomainsRepository.findActiveByDomain('unverified-link.com')).toBeUndefined();
  });

  it("names a nameless solo applicant's agency with the neutral fallback", async () => {
    const input = await applicant('anon@gmail.com', { firstName: null, lastName: null });

    const result = await expertAgencyLinkRepository.link(input);

    expect(result.outcome).toBe('solo');
    expect(await agencyName(result.agencyId)).toBe('Independent Expert');
  });

  it("links a company-domain applicant to a solo agency, leaving the company's domain alone", async () => {
    const company = await companyFactory();
    await ownDomain('company', company.id, 'company-owned.com');
    const input = await applicant('dana@company-owned.com');

    const result = await expertAgencyLinkRepository.link(input);

    expect(result.outcome).toBe('solo');
    expect((await partyDomainsRepository.findActiveByDomain('company-owned.com'))?.partyId).toBe(
      company.id
    );
  });

  it('provisions an agency for an unowned domain and captures the domain', async () => {
    const email = 'dana@fresh-consultancy.com';
    const input = await applicant(email);

    const result = await expertAgencyLinkRepository.link(input);

    expect(result.outcome).toBe('provision');
    expect(result.fresh).toBe(true);
    expect(await profileAgencyId(input.expertProfileId)).toBe(result.agencyId);
    expect(await agencyName(result.agencyId)).toBe(suggestCompanyNameFromEmail(email));
    const owner = await partyDomainsRepository.findActiveByDomain('fresh-consultancy.com');
    expect(owner?.partyType).toBe('agency');
    expect(owner?.partyId).toBe(result.agencyId);
  });

  it("joins the agency that owns the applicant's domain", async () => {
    const agency = await agencyFactory();
    await ownDomain('agency', agency.id, 'joinable-agency.com');
    const input = await applicant('dana@joinable-agency.com');

    const result = await expertAgencyLinkRepository.link(input);

    expect(result.outcome).toBe('join');
    expect(result.agencyId).toBe(agency.id);
    expect(result.fresh).toBe(true);
    expect(result.membershipId).toBeDefined();
    expect(await profileAgencyId(input.expertProfileId)).toBe(agency.id);
    const memberships = await liveMembershipsOf(input.userId);
    expect(memberships.map((m) => m.id)).toEqual([result.membershipId]);
  });

  it('is a no-op for a profile that already has an agency', async () => {
    const agency = await agencyFactory();
    const input = await applicant('dana@already-linked.com');
    await expertsRepository.linkAgency(input.expertProfileId, agency.id);

    const result = await expertAgencyLinkRepository.link(input);

    expect(result).toEqual({ outcome: 'already_linked', agencyId: agency.id, fresh: false });
    expect(await liveMembershipsOf(input.userId)).toEqual([]);
    expect(await partyDomainsRepository.findActiveByDomain('already-linked.com')).toBeUndefined();
  });

  it('reports already_linked, and rolls its own writes back, when a concurrent link won the race', async () => {
    const winner = await agencyFactory();
    const input = await applicant('dana@gmail.com');
    const unlinked = await expertsRepository.findProfileById(input.expertProfileId);
    // The profile is read as unlinked, then a concurrent request links it before this one writes.
    vi.spyOn(expertsRepository, 'findProfileById').mockResolvedValueOnce(unlinked);
    await expertsRepository.linkAgency(input.expertProfileId, winner.id);

    const result = await expertAgencyLinkRepository.link(input);

    expect(result).toEqual({ outcome: 'already_linked', agencyId: winner.id, fresh: false });
    expect(await profileAgencyId(input.expertProfileId)).toBe(winner.id);
    expect(await liveMembershipsOf(input.userId)).toEqual([]);
  });
});

describe('expertAgencyLinkRepository.link, membership first (BAL-699)', () => {
  it('links a new profile to the agency the user already belongs to, keeping the role and adding no membership', async () => {
    const agency = await agencyFactory();
    const input = await applicant('dana@membership-first.com');
    const membership = await agencyMemberFactory({
      agencyId: agency.id,
      userId: input.userId,
      role: 'owner',
      joinMethod: 'owner',
    });

    const result = await expertAgencyLinkRepository.link(input);

    expect(result).toEqual({ outcome: 'join', agencyId: agency.id, fresh: false });
    expect(await profileAgencyId(input.expertProfileId)).toBe(agency.id);
    const memberships = await liveMembershipsOf(input.userId);
    expect(memberships.map((m) => [m.id, m.role])).toEqual([[membership.id, 'owner']]);
    expect(await partyDomainsRepository.findActiveByDomain('membership-first.com')).toBeUndefined();
  });

  it("prefers the membership over the agency that owns the email's domain", async () => {
    const own = await agencyFactory();
    const other = await agencyFactory();
    await ownDomain('agency', other.id, 'other-agency.com');
    const input = await applicant('dana@other-agency.com');
    await agencyMemberFactory({ agencyId: own.id, userId: input.userId, role: 'admin' });

    const result = await expertAgencyLinkRepository.link(input);

    expect(result.agencyId).toBe(own.id);
    expect(result.fresh).toBe(false);
    expect(await profileAgencyId(input.expertProfileId)).toBe(own.id);
    const memberships = await liveMembershipsOf(input.userId);
    expect(memberships.map((m) => [m.agencyId, m.role])).toEqual([[own.id, 'admin']]);
  });

  it('ignores a soft-removed membership and resolves by email as before', async () => {
    const stale = await agencyFactory();
    const input = await applicant('dana@gmail.com');
    await agencyMemberFactory({
      agencyId: stale.id,
      userId: input.userId,
      role: 'expert',
      deletedAt: new Date(),
      deletedByUserId: input.userId,
    });

    const result = await expertAgencyLinkRepository.link(input);

    expect(result.outcome).toBe('solo');
    expect(result.agencyId).not.toBe(stale.id);
  });
});

describe('expertAgencyLinkRepository.previewLink agrees with link (BAL-692)', () => {
  /** Preview first, then link the same input: the preview must name what the link does. */
  async function previewThenLink(input: ExpertAgencyLinkInput) {
    const preview = await expertAgencyLinkRepository.previewLink(input);
    const linked = await expertAgencyLinkRepository.link(input);
    return { preview, linked };
  }

  it('a personal address previews solo personal_domain and writes nothing; link goes solo', async () => {
    const input = await applicant('dana.preview@gmail.com');

    const preview = await expertAgencyLinkRepository.previewLink(input);
    expect(preview).toEqual({ kind: 'solo', reason: 'personal_domain' });
    expect(await liveMembershipsOf(input.userId)).toEqual([]);
    expect(await profileAgencyId(input.expertProfileId)).toBeNull();

    expect((await expertAgencyLinkRepository.link(input)).outcome).toBe('solo');
  });

  it("a client company's domain previews solo company_domain; link goes solo", async () => {
    const company = await companyFactory();
    await ownDomain('company', company.id, 'preview-northwind.com');

    const { preview, linked } = await previewThenLink(
      await applicant('dana@preview-northwind.com')
    );

    expect(preview).toEqual({ kind: 'solo', reason: 'company_domain' });
    expect(linked.outcome).toBe('solo');
  });

  it("an agency's domain previews join with its summary; link joins that agency", async () => {
    const agency = await agencyFactory({ name: 'Preview Peak' });
    await ownDomain('agency', agency.id, 'preview-peak.com');

    const { preview, linked } = await previewThenLink(await applicant('dana@preview-peak.com'));

    expect(preview).toEqual({
      kind: 'join',
      agency: { id: agency.id, name: 'Preview Peak', memberCount: 0 },
    });
    expect(linked).toMatchObject({ outcome: 'join', agencyId: agency.id });
  });

  it('an unowned corporate domain previews provision with the suggested name; link provisions', async () => {
    const email = 'dana@preview-unowned.com';

    const { preview, linked } = await previewThenLink(await applicant(email));

    expect(preview).toEqual({ kind: 'provision', name: suggestCompanyNameFromEmail(email) });
    expect(linked.outcome).toBe('provision');
  });

  it("an existing membership previews first, whatever the email's domain; link links that agency", async () => {
    const owned = await agencyFactory({ name: 'Domain Owner' });
    await ownDomain('agency', owned.id, 'preview-owned.com');
    const input = await applicant('dana@preview-owned.com');
    const member = await agencyFactory({ name: 'Own Agency' });
    await agencyMemberFactory({ agencyId: member.id, userId: input.userId, role: 'owner' });

    const { preview, linked } = await previewThenLink(input);

    expect(preview).toEqual({
      kind: 'existing_membership',
      agency: { id: member.id, name: 'Own Agency', memberCount: 1 },
    });
    expect(linked).toMatchObject({ outcome: 'join', agencyId: member.id });
  });
});

describe('expertAgencyLinkRepository.setUpMembership (BAL-699)', () => {
  async function profileCount(): Promise<number> {
    return (await db.select({ id: expertProfiles.id }).from(expertProfiles)).length;
  }

  async function rowCounts(): Promise<{ agencies: number; members: number; domains: number }> {
    const [agencyRows, memberRows, domainRows] = await Promise.all([
      db.select({ id: agencies.id }).from(agencies),
      db.select({ id: agencyMembers.id }).from(agencyMembers),
      db.select({ id: partyDomains.id }).from(partyDomains),
    ]);
    return { agencies: agencyRows.length, members: memberRows.length, domains: domainRows.length };
  }

  async function setUpInput(
    email: string,
    opts: { emailVerified?: boolean } = {}
  ): Promise<AgencySetUpInput> {
    const user = await userFactory({ email });
    return {
      userId: user.id,
      email,
      emailVerified: opts.emailVerified ?? true,
      firstName: 'Dana',
      lastName: 'Okoro',
    };
  }

  it('provisions an agency for an unowned domain: the user is owner, the domain is captured, no profile', async () => {
    const email = 'dana@setup-provision.com';
    const input = await setUpInput(email);
    const profilesBefore = await profileCount();

    const result = await expertAgencyLinkRepository.setUpMembership(input);

    if (result.outcome !== 'provision')
      throw new Error(`expected provision, got ${result.outcome}`);
    expect(result.fresh).toBe(true);
    expect(await agencyName(result.agencyId)).toBe(suggestCompanyNameFromEmail(email));
    const memberships = await liveMembershipsOf(input.userId);
    expect(memberships.map((m) => [m.id, m.agencyId, m.role, m.joinMethod])).toEqual([
      [result.membershipId, result.agencyId, 'owner', 'owner'],
    ]);
    const owner = await partyDomainsRepository.findActiveByDomain('setup-provision.com');
    expect(owner?.partyType).toBe('agency');
    expect(owner?.partyId).toBe(result.agencyId);
    expect(await profileCount()).toBe(profilesBefore);
  });

  it('joins the agency that owns the domain with the base role, no profile', async () => {
    const agency = await agencyFactory();
    await ownDomain('agency', agency.id, 'setup-join.com');
    const input = await setUpInput('dana@setup-join.com');
    const profilesBefore = await profileCount();

    const result = await expertAgencyLinkRepository.setUpMembership(input);

    expect(result).toMatchObject({ outcome: 'join', agencyId: agency.id, fresh: true });
    const memberships = await liveMembershipsOf(input.userId);
    expect(memberships.map((m) => [m.agencyId, m.role, m.joinMethod])).toEqual([
      [agency.id, 'expert', 'domain_match'],
    ]);
    expect(await profileCount()).toBe(profilesBefore);
  });

  it('is idempotent: a re-call returns already_member and writes nothing', async () => {
    const input = await setUpInput('dana@setup-twice.com');
    const first = await expertAgencyLinkRepository.setUpMembership(input);
    const before = await rowCounts();

    const second = await expertAgencyLinkRepository.setUpMembership(input);

    expect(second).toEqual({ outcome: 'already_member', agencyId: first.agencyId, fresh: false });
    expect(await rowCounts()).toEqual(before);
  });

  it('returns already_member for a user whose membership has no domain at all', async () => {
    const agency = await agencyFactory();
    const input = await setUpInput('dana@gmail.com');
    await agencyMemberFactory({ agencyId: agency.id, userId: input.userId, role: 'admin' });

    expect(await expertAgencyLinkRepository.setUpMembership(input)).toEqual({
      outcome: 'already_member',
      agencyId: agency.id,
      fresh: false,
    });
  });

  it('joins the owning agency when the domain is already owned at resolve time', async () => {
    const owningAgency = await agencyFactory();
    await ownDomain('agency', owningAgency.id, 'setup-owned.com');
    const input = await setUpInput('dana@setup-owned.com');

    const result = await expertAgencyLinkRepository.setUpMembership(input);

    expect(result.outcome).toBe('join');
    expect(result.agencyId).toBe(owningAgency.id);
  });

  it('rolls the provision back when another agency captures the domain between resolve and write, and the retry joins', async () => {
    const owningAgency = await agencyFactory();
    await ownDomain('agency', owningAgency.id, 'setup-raced.com');
    const input = await setUpInput('dana@setup-raced.com');
    const before = await rowCounts();
    // `resolve` read the domain as unowned; the capture below happened after that read.
    vi.spyOn(expertAgencyLinkRepository, 'resolve').mockResolvedValueOnce({
      kind: 'provision',
      name: 'Raced Agency',
    });

    await expect(expertAgencyLinkRepository.setUpMembership(input)).rejects.toBeInstanceOf(
      AgencyDomainCaptureConflictError
    );

    expect(await rowCounts()).toEqual(before);
    expect(await liveMembershipsOf(input.userId)).toEqual([]);

    const retry = await expertAgencyLinkRepository.setUpMembership(input);
    expect(retry).toMatchObject({ outcome: 'join', agencyId: owningAgency.id, fresh: true });
  });

  it.each([
    { reason: 'unverified', email: 'dana@refused-unverified.com', verified: false },
    { reason: 'personal_domain', email: 'dana@gmail.com', verified: true },
    { reason: 'company_domain', email: 'dana@refused-company.com', verified: true },
  ] as const)('refuses a $reason email and writes nothing', async ({ reason, email, verified }) => {
    if (reason === 'company_domain') {
      const company = await companyFactory();
      await ownDomain('company', company.id, 'refused-company.com');
    }
    const input = await setUpInput(email, { emailVerified: verified });
    const before = await rowCounts();

    const result = await expertAgencyLinkRepository.setUpMembership(input);

    expect(result).toEqual({ outcome: 'refused', reason });
    expect(await rowCounts()).toEqual(before);
  });
});

describe('expertAgencyLinkRepository.listProfilesMissingAgency', () => {
  it('lists unlinked profiles in the given statuses with their user, approved first', async () => {
    const approvedUser = await userFactory({
      email: 'approved@missing-agency.com',
      firstName: 'Ada',
      lastName: 'Lovelace',
    });
    const approved = await expertFactory({ userId: approvedUser.id });
    const submitted = await expertDraftFactory();
    await db
      .update(expertProfiles)
      .set({ applicationStatus: 'submitted', createdAt: new Date('2020-01-01T00:00:00Z') })
      .where(eq(expertProfiles.id, submitted.id));
    const draft = await expertDraftFactory();
    const linked = await expertFactory();
    await expertsRepository.linkAgency(linked.id, (await agencyFactory()).id);
    const deletedUser = await userFactory();
    const ofDeletedUser = await expertFactory({ userId: deletedUser.id });
    await usersRepository.softDelete(deletedUser.id);

    const seeded = new Set([approved.id, submitted.id, draft.id, linked.id, ofDeletedUser.id]);
    const rows = (
      await expertAgencyLinkRepository.listProfilesMissingAgency(['submitted', 'approved'])
    ).filter((row) => seeded.has(row.expertProfileId));

    expect(rows.map((row) => row.expertProfileId)).toEqual([approved.id, submitted.id]);
    expect(rows[0]).toEqual({
      expertProfileId: approved.id,
      applicationStatus: 'approved',
      userId: approvedUser.id,
      email: 'approved@missing-agency.com',
      emailVerified: approvedUser.emailVerified,
      firstName: 'Ada',
      lastName: 'Lovelace',
    });
  });

  it('orders approved, then under review, then submitted, then oldest first within a status', async () => {
    async function profileWith(status: ApplicationStatus, createdAt: string): Promise<string> {
      const draft = await expertDraftFactory();
      await db
        .update(expertProfiles)
        .set({ applicationStatus: status, createdAt: new Date(createdAt) })
        .where(eq(expertProfiles.id, draft.id));
      return draft.id;
    }
    const submittedOldest = await profileWith('submitted', '2019-01-01T00:00:00Z');
    const reviewOld = await profileWith('under_review', '2020-01-01T00:00:00Z');
    const approvedNew = await profileWith('approved', '2024-01-01T00:00:00Z');
    const approvedOld = await profileWith('approved', '2021-01-01T00:00:00Z');
    const reviewNew = await profileWith('under_review', '2023-01-01T00:00:00Z');

    const seeded = new Set([submittedOldest, reviewOld, approvedNew, approvedOld, reviewNew]);
    const rows = (
      await expertAgencyLinkRepository.listProfilesMissingAgency([
        'submitted',
        'under_review',
        'approved',
      ])
    ).filter((row) => seeded.has(row.expertProfileId));

    expect(rows.map((row) => row.expertProfileId)).toEqual([
      approvedOld,
      approvedNew,
      reviewOld,
      reviewNew,
      submittedOldest,
    ]);
  });

  it('returns nothing for an empty status list', async () => {
    await expertFactory();
    expect(await expertAgencyLinkRepository.listProfilesMissingAgency([])).toEqual([]);
  });
});

/** A payout record with no payee on a fresh credit session, optionally backed by an engagement. */
async function unstampedRecord(expertProfileId: string, engagementId: string | null = null) {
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
      engagementId,
    })
    .returning();
  if (session === undefined) throw new Error('credit session seed failed');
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

/** A pre-BAL-688 details row keyed by the profile, `agency_id` NULL unless `agencyId` is given. */
async function profileDetailsRow(
  expertProfileId: string,
  values: { agencyId?: string; deletedAt?: Date } = {}
): Promise<void> {
  await db.insert(expertPayoutDetails).values({
    expertProfileId,
    countryCode: 'AU',
    currency: 'AUD',
    formValues: { account_name: 'Legacy' },
    ...values,
  });
}

async function linkedExpert(createdAt: string) {
  const agency = await agencyFactory();
  const expert = await expertFactory();
  await expertsRepository.linkAgency(expert.id, agency.id);
  await db
    .update(expertProfiles)
    .set({ createdAt: new Date(createdAt) })
    .where(eq(expertProfiles.id, expert.id));
  return { expert, agency };
}

describe('expertAgencyLinkRepository.listLinkedProfilesWithUnadoptedPayouts', () => {
  it('lists linked profiles with unadopted details or engagement-less unstamped records, oldest first', async () => {
    const withDetails = await linkedExpert('2021-01-01T00:00:00Z');
    await profileDetailsRow(withDetails.expert.id);

    const withRecord = await linkedExpert('2020-01-01T00:00:00Z');
    await unstampedRecord(withRecord.expert.id);

    const done = await linkedExpert('2019-01-01T00:00:00Z');
    await profileDetailsRow(done.expert.id, { agencyId: done.agency.id });

    const deadDetails = await linkedExpert('2019-02-01T00:00:00Z');
    await profileDetailsRow(deadDetails.expert.id, { deletedAt: new Date() });

    const pinnedOnly = await linkedExpert('2019-03-01T00:00:00Z');
    const { engagement } = await engagementFactory({ expertProfileId: pinnedOnly.expert.id });
    await unstampedRecord(pinnedOnly.expert.id, engagement.id);

    const unlinked = await expertDraftFactory();
    await profileDetailsRow(unlinked.id);

    const seeded = new Set(
      [withDetails, withRecord, done, deadDetails, pinnedOnly]
        .map((seed) => seed.expert.id)
        .concat(unlinked.id)
    );
    const rows = (await expertAgencyLinkRepository.listLinkedProfilesWithUnadoptedPayouts()).filter(
      (row) => seeded.has(row.expertProfileId)
    );

    expect(rows).toEqual([
      {
        expertProfileId: withRecord.expert.id,
        applicationStatus: 'approved',
        userId: withRecord.expert.userId,
        agencyId: withRecord.agency.id,
        hasUnadoptedPayoutDetails: false,
        hasUnstampedPayoutRecords: true,
      },
      {
        expertProfileId: withDetails.expert.id,
        applicationStatus: 'approved',
        userId: withDetails.expert.userId,
        agencyId: withDetails.agency.id,
        hasUnadoptedPayoutDetails: true,
        hasUnstampedPayoutRecords: false,
      },
    ]);
  });
});
