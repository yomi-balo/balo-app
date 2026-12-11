import { describe, it, expect, vi, afterEach } from 'vitest';
import { randomUUID } from 'node:crypto';
import { and, eq, isNull } from 'drizzle-orm';
import { suggestCompanyNameFromEmail } from '@balo/shared/domains';
import { db } from '../client';
import { agencies, agencyMembers, expertProfiles } from '../schema';
import {
  agencyFactory,
  agencyMemberFactory,
  companyFactory,
  expertDraftFactory,
  expertFactory,
  userFactory,
} from '../test/factories';
import { expertsRepository } from './experts';
import { partyDomainsRepository } from './party-domains';
import { usersRepository } from './users';
import { expertAgencyLinkRepository, type ExpertAgencyLinkInput } from './expert-agency-link';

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
    });
  });

  it('resolves a freemail address to solo', async () => {
    expect(await expertAgencyLinkRepository.resolve('dana@gmail.com', true)).toEqual({
      kind: 'solo',
    });
  });

  it('resolves an address with no usable domain to solo', async () => {
    expect(await expertAgencyLinkRepository.resolve('not-an-email', true)).toEqual({
      kind: 'solo',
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
      { kind: 'solo' }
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

describe('expertAgencyLinkRepository.listProfilesMissingAgency', () => {
  it('lists unlinked profiles in the given statuses with their user, oldest first', async () => {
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

    expect(rows.map((row) => row.expertProfileId)).toEqual([submitted.id, approved.id]);
    expect(rows[1]).toEqual({
      expertProfileId: approved.id,
      applicationStatus: 'approved',
      userId: approvedUser.id,
      email: 'approved@missing-agency.com',
      emailVerified: approvedUser.emailVerified,
      firstName: 'Ada',
      lastName: 'Lovelace',
    });
  });

  it('returns nothing for an empty status list', async () => {
    await expertFactory();
    expect(await expertAgencyLinkRepository.listProfilesMissingAgency([])).toEqual([]);
  });
});
