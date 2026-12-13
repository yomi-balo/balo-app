import { describe, it, expect } from 'vitest';
import { randomUUID } from 'node:crypto';
import { and, eq, sql } from 'drizzle-orm';
import { partyInviteExpiresAt } from '@balo/shared/parties';
import { db } from '../client';
import {
  agencyMembers,
  auditEvents,
  companyMembers,
  partyInvites,
  partyJoinRequests,
  users,
} from '../schema';
import {
  agencyFactory,
  agencyMemberFactory,
  companyFactory,
  companyMemberFactory,
  expertDraftFactory,
  userFactory,
} from '../test/factories';
import { agenciesRepository } from './agencies';
import {
  acceptCompanyInviteInTx,
  cancelInviteInTx,
  cancelLiveInvitesForEmailInTx,
  insertUnsentCompanyInviteInTx,
  issueInviteInTx,
  lockClaimableOwnerInviteInTx,
  partyInvitesRepository,
} from './party-invites';
import { partyJoinRequestsRepository } from './party-join-requests';

/**
 * Integration tests for party-invites (BAL-689). Real PG16, per-test transaction rollback;
 * the repository's own `db.transaction` runs as a SAVEPOINT inside it, so a rolled-back send
 * leaves the outer test transaction usable. Every date is relative to the test's `now`.
 */

const DAY_MS = 24 * 60 * 60 * 1000;

function daysFrom(base: Date, days: number): Date {
  return new Date(base.getTime() + days * DAY_MS);
}

/** A unique address on `domain` (the users table is case-insensitively unique on email). */
function address(local: string, domain = 'northwind.example'): string {
  return `${local}-${randomUUID().slice(0, 8)}@${domain}`;
}

async function seedCompany(
  overrides: Parameters<typeof companyFactory>[0] = {}
): Promise<{ companyId: string; inviterId: string }> {
  const company = await companyFactory(overrides);
  const inviter = await userFactory({ firstName: 'Ines', lastName: 'Inviter' });
  await companyMemberFactory({
    companyId: company.id,
    userId: inviter.id,
    role: 'owner',
    joinMethod: 'owner',
  });
  return { companyId: company.id, inviterId: inviter.id };
}

async function inviteRowsForParty(partyId: string): Promise<(typeof partyInvites.$inferSelect)[]> {
  return db.select().from(partyInvites).where(eq(partyInvites.partyId, partyId));
}

async function auditCount(action: string, metadataKey: string, value: string): Promise<number> {
  const rows = await db
    .select({ id: auditEvents.id })
    .from(auditEvents)
    .where(
      and(eq(auditEvents.action, action), sql`${auditEvents.metadata}->>${metadataKey} = ${value}`)
    );
  return rows.length;
}

async function auditActionsForEntity(entityId: string): Promise<string[]> {
  const rows = await db
    .select({ action: auditEvents.action })
    .from(auditEvents)
    .where(eq(auditEvents.entityId, entityId));
  return rows.map((row) => row.action);
}

async function liveCompanyMembership(
  companyId: string,
  userId: string
): Promise<(typeof companyMembers.$inferSelect)[]> {
  return db
    .select()
    .from(companyMembers)
    .where(and(eq(companyMembers.companyId, companyId), eq(companyMembers.userId, userId)));
}

async function sendOne(input: {
  partyType?: 'company' | 'agency';
  partyId: string;
  email: string;
  invitedByUserId: string;
  now?: Date;
}): Promise<string> {
  const result = await partyInvitesRepository.createMany(
    {
      partyType: input.partyType ?? 'company',
      partyId: input.partyId,
      emails: [input.email],
      invitedByUserId: input.invitedByUserId,
    },
    input.now
  );
  if (result.outcome !== 'created') throw new Error(`expected created, got ${result.outcome}`);
  const [invite] = result.invites;
  if (invite === undefined) throw new Error('expected one invite');
  return invite.id;
}

// ── createMany ──────────────────────────────────────────────────────────

describe('partyInvitesRepository.createMany', () => {
  it('creates one row and one party_invite.sent audit per address, in input order', async () => {
    const { companyId, inviterId } = await seedCompany();
    const now = new Date();
    const first = address('dana');
    const second = address('eli');

    const result = await partyInvitesRepository.createMany(
      {
        partyType: 'company',
        partyId: companyId,
        emails: [first.toUpperCase(), second, first],
        invitedByUserId: inviterId,
      },
      now
    );

    if (result.outcome !== 'created') throw new Error('expected created');
    expect(result.invites.map((invite) => invite.email)).toEqual([first, second]);
    for (const invite of result.invites) {
      expect(invite.expiresAt).toEqual(partyInviteExpiresAt(now));
      expect(await auditActionsForEntity(invite.id)).toEqual(['party_invite.sent']);
      const [audit] = await db
        .select()
        .from(auditEvents)
        .where(eq(auditEvents.id, invite.auditEventId));
      expect(audit).toMatchObject({
        actorUserId: inviterId,
        entityType: 'party_invite',
        entityId: invite.id,
        metadata: { partyType: 'company', partyId: companyId, email: invite.email },
      });
    }

    const rows = await inviteRowsForParty(companyId);
    expect(rows).toHaveLength(2);
    for (const row of rows) {
      expect(row).toMatchObject({
        partyType: 'company',
        invitedByUserId: inviterId,
        sendCount: 1,
        lastSentAt: now,
        acceptedAt: null,
        deletedAt: null,
      });
    }
  });

  it('writes nothing for an empty address list', async () => {
    const { companyId, inviterId } = await seedCompany();
    const result = await partyInvitesRepository.createMany({
      partyType: 'company',
      partyId: companyId,
      emails: ['  '],
      invitedByUserId: inviterId,
    });
    expect(result).toEqual({ outcome: 'created', invites: [] });
    expect(await inviteRowsForParty(companyId)).toHaveLength(0);
  });

  it('refuses the WHOLE batch as already_invited when one address has a live invite — 0 rows, 0 audits', async () => {
    const { companyId, inviterId } = await seedCompany();
    const waiting = address('dana');
    await sendOne({ partyId: companyId, email: waiting, invitedByUserId: inviterId });
    const fresh = address('eli');

    const result = await partyInvitesRepository.createMany({
      partyType: 'company',
      partyId: companyId,
      emails: [fresh, waiting],
      invitedByUserId: inviterId,
    });

    expect(result).toEqual({ outcome: 'already_invited', email: waiting });
    const rows = await inviteRowsForParty(companyId);
    expect(rows.map((row) => row.email)).toEqual([waiting]);
    expect(rows[0]?.sendCount).toBe(1);
    expect(await auditCount('party_invite.sent', 'partyId', companyId)).toBe(1);
  });

  it('revives an EXPIRED invite in place: same id, send_count 2, a later expiry, the new inviter', async () => {
    const { companyId, inviterId } = await seedCompany();
    const secondAdmin = await userFactory();
    const now = new Date();
    const email = address('dana');
    const firstId = await sendOne({
      partyId: companyId,
      email,
      invitedByUserId: inviterId,
      now: daysFrom(now, -40),
    });

    const result = await partyInvitesRepository.createMany(
      {
        partyType: 'company',
        partyId: companyId,
        emails: [email],
        invitedByUserId: secondAdmin.id,
      },
      now
    );

    if (result.outcome !== 'created') throw new Error('expected created');
    expect(result.invites[0]?.id).toBe(firstId);
    const [row] = await inviteRowsForParty(companyId);
    expect(row).toMatchObject({
      id: firstId,
      sendCount: 2,
      invitedByUserId: secondAdmin.id,
      lastSentAt: now,
      expiresAt: partyInviteExpiresAt(now),
    });
    expect(await auditActionsForEntity(firstId)).toEqual([
      'party_invite.sent',
      'party_invite.sent',
    ]);
  });

  it('never re-issues a staged owner grant when it revives an expired invite', async () => {
    const { companyId, inviterId } = await seedCompany();
    const email = address('dana');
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
        invitedByUserId: inviterId,
      },
      daysFrom(now, -40)
    );

    const result = await partyInvitesRepository.createMany(
      { partyType: 'company', partyId: companyId, emails: [email], invitedByUserId: inviterId },
      now
    );

    if (result.outcome !== 'created') throw new Error('expected created');
    expect(result.invites[0]?.id).toBe(staged.inviteId);
    const [row] = await inviteRowsForParty(companyId);
    expect(row).toMatchObject({ id: staged.inviteId, grantsRole: null, sendCount: 1 });
  });

  it('inserts a fresh row once the earlier invite was cancelled (outside the partial unique index)', async () => {
    const { companyId, inviterId } = await seedCompany();
    const email = address('dana');
    const firstId = await sendOne({ partyId: companyId, email, invitedByUserId: inviterId });
    await partyInvitesRepository.cancel({ inviteId: firstId, actorUserId: inviterId });

    const secondId = await sendOne({ partyId: companyId, email, invitedByUserId: inviterId });

    expect(secondId).not.toBe(firstId);
    expect(await inviteRowsForParty(companyId)).toHaveLength(2);
  });

  it('keeps the same address on two different parties independent', async () => {
    const a = await seedCompany();
    const b = await seedCompany();
    const email = address('dana');
    await sendOne({ partyId: a.companyId, email, invitedByUserId: a.inviterId });
    await sendOne({ partyId: b.companyId, email, invitedByUserId: b.inviterId });
    expect(await inviteRowsForParty(a.companyId)).toHaveLength(1);
    expect(await inviteRowsForParty(b.companyId)).toHaveLength(1);
  });
});

// ── listWaitingForParty ─────────────────────────────────────────────────

describe('partyInvitesRepository.listWaitingForParty', () => {
  it('lists live, unaccepted, unexpired invites oldest first, with the inviter name', async () => {
    const { companyId, inviterId } = await seedCompany();
    const now = new Date();
    const older = await sendOne({
      partyId: companyId,
      email: address('a'),
      invitedByUserId: inviterId,
    });
    const newer = await sendOne({
      partyId: companyId,
      email: address('b'),
      invitedByUserId: inviterId,
    });
    await db
      .update(partyInvites)
      .set({ createdAt: daysFrom(now, -2) })
      .where(eq(partyInvites.id, older));
    await db
      .update(partyInvites)
      .set({ createdAt: daysFrom(now, -1) })
      .where(eq(partyInvites.id, newer));

    const rows = await partyInvitesRepository.listWaitingForParty('company', companyId, now);

    expect(rows.map((row) => row.id)).toEqual([older, newer]);
    expect(rows[0]).toMatchObject({
      invitedByUserId: inviterId,
      inviterFirstName: 'Ines',
      inviterLastName: 'Inviter',
    });
    expect(Object.keys(rows[0] ?? {}).sort((x, y) => x.localeCompare(y))).toEqual([
      'createdAt',
      'email',
      'expiresAt',
      'id',
      'invitedByUserId',
      'inviterFirstName',
      'inviterLastName',
      'lastSentAt',
    ]);
  });

  it('excludes expired, cancelled and accepted invites, and an address that is already a live member', async () => {
    const { companyId, inviterId } = await seedCompany();
    const now = new Date();
    const waiting = await sendOne({
      partyId: companyId,
      email: address('waiting'),
      invitedByUserId: inviterId,
    });
    await sendOne({
      partyId: companyId,
      email: address('expired'),
      invitedByUserId: inviterId,
      now: daysFrom(now, -31),
    });
    const cancelled = await sendOne({
      partyId: companyId,
      email: address('cancelled'),
      invitedByUserId: inviterId,
    });
    await partyInvitesRepository.cancel({ inviteId: cancelled, actorUserId: inviterId });
    const acceptedEmail = address('accepted');
    const acceptedId = await sendOne({
      partyId: companyId,
      email: acceptedEmail,
      invitedByUserId: inviterId,
    });
    const acceptor = await userFactory({ email: acceptedEmail });
    await partyInvitesRepository.acceptForCompany({
      inviteId: acceptedId,
      userId: acceptor.id,
      email: acceptor.email,
    });
    // Joined by another route (auto-join), with a case-variant address on the user row.
    const memberEmail = address('member');
    await sendOne({ partyId: companyId, email: memberEmail, invitedByUserId: inviterId });
    const member = await userFactory({ email: memberEmail.toUpperCase() });
    await companyMemberFactory({ companyId, userId: member.id, joinMethod: 'domain_match' });

    const rows = await partyInvitesRepository.listWaitingForParty('company', companyId, now);

    expect(rows.map((row) => row.id)).toEqual([waiting]);
  });

  it('keeps an invite waiting when the matching membership is soft-removed or the user is soft-deleted', async () => {
    const { companyId, inviterId } = await seedCompany();
    const removedEmail = address('removed');
    const deletedEmail = address('deleted');
    await sendOne({ partyId: companyId, email: removedEmail, invitedByUserId: inviterId });
    await sendOne({ partyId: companyId, email: deletedEmail, invitedByUserId: inviterId });
    const removed = await userFactory({ email: removedEmail });
    await companyMemberFactory({
      companyId,
      userId: removed.id,
      deletedAt: new Date(),
      deletedByUserId: removed.id,
    });
    const deleted = await userFactory({ email: deletedEmail });
    await companyMemberFactory({ companyId, userId: deleted.id });
    await db.update(users).set({ deletedAt: new Date() }).where(eq(users.id, deleted.id));

    const rows = await partyInvitesRepository.listWaitingForParty('company', companyId);

    expect(rows.map((row) => row.email).sort((x, y) => x.localeCompare(y))).toEqual(
      [removedEmail, deletedEmail].sort((x, y) => x.localeCompare(y))
    );
  });

  it('agency: sending creates no membership, and joining by applying clears the invite by derivation', async () => {
    const agency = await agencyFactory();
    const owner = await userFactory();
    await agencyMemberFactory({ agencyId: agency.id, userId: owner.id, role: 'owner' });
    const email = address('applicant', 'cloudpeak.example');
    await sendOne({ partyType: 'agency', partyId: agency.id, email, invitedByUserId: owner.id });
    const applicant = await userFactory({ email });

    const membershipsAfterSend = await db
      .select()
      .from(agencyMembers)
      .where(and(eq(agencyMembers.agencyId, agency.id), eq(agencyMembers.userId, applicant.id)));
    expect(membershipsAfterSend).toHaveLength(0);
    expect(await partyInvitesRepository.listWaitingForParty('agency', agency.id)).toHaveLength(1);

    const draft = await expertDraftFactory({ userId: applicant.id });
    await agenciesRepository.joinExisting({
      agencyId: agency.id,
      userId: applicant.id,
      expertProfileId: draft.id,
      actorUserId: applicant.id,
    });

    expect(await partyInvitesRepository.listWaitingForParty('agency', agency.id)).toHaveLength(0);
  });

  it('only lists the requested party', async () => {
    const a = await seedCompany();
    const b = await seedCompany();
    await sendOne({ partyId: a.companyId, email: address('a'), invitedByUserId: a.inviterId });
    expect(await partyInvitesRepository.listWaitingForParty('company', b.companyId)).toEqual([]);
    expect(await partyInvitesRepository.listWaitingForParty('agency', a.companyId)).toEqual([]);
  });
});

// ── findLiveMemberEmails / findAccountsByEmails ─────────────────────────

describe('partyInvitesRepository.findLiveMemberEmails', () => {
  it('returns live members whose address matches case-insensitively, lowercased', async () => {
    const { companyId } = await seedCompany();
    const otherCompany = await companyFactory();
    const memberEmail = address('Dana');
    const member = await userFactory({ email: memberEmail, firstName: 'Dana', lastName: 'Reyes' });
    await companyMemberFactory({ companyId, userId: member.id });
    const removed = await userFactory({ email: address('removed') });
    await companyMemberFactory({
      companyId,
      userId: removed.id,
      deletedAt: new Date(),
      deletedByUserId: removed.id,
    });
    const elsewhere = await userFactory({ email: address('elsewhere') });
    await companyMemberFactory({ companyId: otherCompany.id, userId: elsewhere.id });
    const stranger = address('stranger');

    const rows = await partyInvitesRepository.findLiveMemberEmails('company', companyId, [
      memberEmail.toUpperCase(),
      removed.email,
      elsewhere.email,
      stranger,
    ]);

    expect(rows).toEqual([
      { email: memberEmail.toLowerCase(), firstName: 'Dana', lastName: 'Reyes' },
    ]);
  });

  it('reads agency members for an agency', async () => {
    const agency = await agencyFactory();
    const expert = await userFactory({ email: address('expert', 'cloudpeak.example') });
    await agencyMemberFactory({ agencyId: agency.id, userId: expert.id });
    const rows = await partyInvitesRepository.findLiveMemberEmails('agency', agency.id, [
      expert.email,
    ]);
    expect(rows.map((row) => row.email)).toEqual([expert.email.toLowerCase()]);
  });

  it('returns [] for no addresses', async () => {
    const { companyId } = await seedCompany();
    expect(await partyInvitesRepository.findLiveMemberEmails('company', companyId, [])).toEqual([]);
  });

  it('reads through a caller-supplied executor', async () => {
    const { companyId } = await seedCompany();
    const email = address('fresh');
    const user = await userFactory({ email });

    const rows = await db.transaction(async (tx) => {
      await tx.insert(companyMembers).values({ companyId, userId: user.id, role: 'member' });
      return partyInvitesRepository.findLiveMemberEmails('company', companyId, [email], tx);
    });

    expect(rows.map((row) => row.email)).toEqual([email.toLowerCase()]);
  });
});

describe('partyInvitesRepository.findAccountsByEmails', () => {
  it('returns live verified accounts matched case-insensitively, and skips soft-deleted ones', async () => {
    const live = await userFactory({ email: address('Live'), emailVerified: true });
    const gone = await userFactory({ email: address('gone'), emailVerified: true });
    await db.update(users).set({ deletedAt: new Date() }).where(eq(users.id, gone.id));

    const rows = await partyInvitesRepository.findAccountsByEmails([
      live.email.toLowerCase(),
      gone.email,
      address('nobody'),
    ]);

    expect(rows).toEqual([{ userId: live.id, email: live.email.toLowerCase() }]);
  });

  it('skips an account whose address is not verified', async () => {
    const unverified = await userFactory({ email: address('squatter'), emailVerified: false });
    const verified = await userFactory({ email: address('owner'), emailVerified: true });

    const rows = await partyInvitesRepository.findAccountsByEmails([
      unverified.email,
      verified.email,
    ]);

    expect(rows).toEqual([{ userId: verified.id, email: verified.email.toLowerCase() }]);
  });

  it('returns [] for no addresses', async () => {
    expect(await partyInvitesRepository.findAccountsByEmails([])).toEqual([]);
  });
});

// ── findById / listWaitingCompanyInvitesForEmail ────────────────────────

describe('partyInvitesRepository.findById', () => {
  it('returns a live invite with its inviter name, in any accepted state', async () => {
    const { companyId, inviterId } = await seedCompany();
    const email = address('dana');
    const inviteId = await sendOne({ partyId: companyId, email, invitedByUserId: inviterId });

    expect(await partyInvitesRepository.findById(inviteId)).toMatchObject({
      id: inviteId,
      email,
      partyType: 'company',
      partyId: companyId,
      inviterFirstName: 'Ines',
      inviterLastName: 'Inviter',
    });

    const joiner = await userFactory({ email });
    await partyInvitesRepository.acceptForCompany({ inviteId, userId: joiner.id, email });
    const accepted = await partyInvitesRepository.findById(inviteId);
    expect(accepted?.acceptedByUserId).toBe(joiner.id);
  });

  it('returns null inviter names when the inviter is soft-deleted', async () => {
    const { companyId, inviterId } = await seedCompany();
    const inviteId = await sendOne({
      partyId: companyId,
      email: address('dana'),
      invitedByUserId: inviterId,
    });
    await db.update(users).set({ deletedAt: new Date() }).where(eq(users.id, inviterId));
    expect(await partyInvitesRepository.findById(inviteId)).toMatchObject({
      id: inviteId,
      inviterFirstName: null,
      inviterLastName: null,
    });
  });

  it('is undefined for a cancelled invite, an unknown id and a malformed id', async () => {
    const { companyId, inviterId } = await seedCompany();
    const inviteId = await sendOne({
      partyId: companyId,
      email: address('dana'),
      invitedByUserId: inviterId,
    });
    await partyInvitesRepository.cancel({ inviteId, actorUserId: inviterId });

    expect(await partyInvitesRepository.findById(inviteId)).toBeUndefined();
    expect(await partyInvitesRepository.findById(randomUUID())).toBeUndefined();
    expect(await partyInvitesRepository.findById('not-a-uuid')).toBeUndefined();
  });
});

describe('partyInvitesRepository.listWaitingCompanyInvitesForEmail', () => {
  it('returns every waiting company invite for the address, newest first', async () => {
    const a = await seedCompany();
    const b = await seedCompany();
    const now = new Date();
    const email = address('dana');
    const older = await sendOne({
      partyId: a.companyId,
      email,
      invitedByUserId: a.inviterId,
      now: daysFrom(now, -2),
    });
    const newest = await sendOne({
      partyId: b.companyId,
      email,
      invitedByUserId: b.inviterId,
      now: daysFrom(now, -1),
    });

    const found = await partyInvitesRepository.listWaitingCompanyInvitesForEmail(
      email.toUpperCase(),
      now
    );

    expect(found.map((invite) => invite.id)).toEqual([newest, older]);
    expect(found[0]).toMatchObject({ partyId: b.companyId, inviterFirstName: 'Ines' });
  });

  it('ignores agency, expired, accepted and cancelled invites', async () => {
    const now = new Date();
    const email = address('dana');
    const agency = await agencyFactory();
    const agencyOwner = await userFactory();
    await sendOne({
      partyType: 'agency',
      partyId: agency.id,
      email,
      invitedByUserId: agencyOwner.id,
    });
    const expired = await seedCompany();
    await sendOne({
      partyId: expired.companyId,
      email,
      invitedByUserId: expired.inviterId,
      now: daysFrom(now, -31),
    });
    const cancelled = await seedCompany();
    const cancelledId = await sendOne({
      partyId: cancelled.companyId,
      email,
      invitedByUserId: cancelled.inviterId,
    });
    await partyInvitesRepository.cancel({
      inviteId: cancelledId,
      actorUserId: cancelled.inviterId,
    });
    const accepted = await seedCompany();
    const acceptedId = await sendOne({
      partyId: accepted.companyId,
      email,
      invitedByUserId: accepted.inviterId,
    });
    const joiner = await userFactory({ email });
    await partyInvitesRepository.acceptForCompany({
      inviteId: acceptedId,
      userId: joiner.id,
      email,
    });

    expect(await partyInvitesRepository.listWaitingCompanyInvitesForEmail(email, now)).toEqual([]);
  });
});

// ── resend / cancel ─────────────────────────────────────────────────────

describe('partyInvitesRepository.resend', () => {
  it('restarts the clock, bumps send_count, keeps the inviter and audits party_invite.resent', async () => {
    const { companyId, inviterId } = await seedCompany();
    const otherAdmin = await userFactory();
    const now = new Date();
    const sentAt = daysFrom(now, -10);
    const inviteId = await sendOne({
      partyId: companyId,
      email: address('dana'),
      invitedByUserId: inviterId,
      now: sentAt,
    });

    const result = await partyInvitesRepository.resend(
      { inviteId, actorUserId: otherAdmin.id },
      now
    );

    if (result.outcome !== 'resent') throw new Error('expected resent');
    expect(result.previousSentAt).toEqual(sentAt);
    expect(result.invite).toMatchObject({
      id: inviteId,
      lastSentAt: now,
      sendCount: 2,
      expiresAt: partyInviteExpiresAt(now),
      invitedByUserId: inviterId,
    });
    const [audit] = await db
      .select()
      .from(auditEvents)
      .where(eq(auditEvents.id, result.auditEventId));
    expect(audit).toMatchObject({
      action: 'party_invite.resent',
      actorUserId: otherAdmin.id,
      entityType: 'party_invite',
      entityId: inviteId,
    });
  });

  it('is not_found for a cancelled, an accepted, an unknown and a malformed invite', async () => {
    const { companyId, inviterId } = await seedCompany();
    const cancelledId = await sendOne({
      partyId: companyId,
      email: address('cancelled'),
      invitedByUserId: inviterId,
    });
    await partyInvitesRepository.cancel({ inviteId: cancelledId, actorUserId: inviterId });
    const acceptedEmail = address('accepted');
    const acceptedId = await sendOne({
      partyId: companyId,
      email: acceptedEmail,
      invitedByUserId: inviterId,
    });
    const joiner = await userFactory({ email: acceptedEmail });
    await partyInvitesRepository.acceptForCompany({
      inviteId: acceptedId,
      userId: joiner.id,
      email: acceptedEmail,
    });

    for (const inviteId of [cancelledId, acceptedId, randomUUID(), 'nope']) {
      expect(await partyInvitesRepository.resend({ inviteId, actorUserId: inviterId })).toEqual({
        outcome: 'not_found',
      });
    }
    expect(await auditCount('party_invite.resent', 'partyId', companyId)).toBe(0);
  });
});

describe('partyInvitesRepository.cancel', () => {
  it('soft-deletes the invite, audits party_invite.cancelled and returns the row as it was', async () => {
    const { companyId, inviterId } = await seedCompany();
    const now = new Date();
    const inviteId = await sendOne({
      partyId: companyId,
      email: address('dana'),
      invitedByUserId: inviterId,
    });

    const result = await partyInvitesRepository.cancel({ inviteId, actorUserId: inviterId }, now);

    if (result.outcome !== 'cancelled') throw new Error('expected cancelled');
    expect(result.invite).toMatchObject({ id: inviteId, deletedAt: null });
    const [row] = await inviteRowsForParty(companyId);
    expect(row?.deletedAt).toEqual(now);
    expect(await auditActionsForEntity(inviteId)).toEqual([
      'party_invite.sent',
      'party_invite.cancelled',
    ]);
  });

  it('is not_found for an already-cancelled, an accepted and a malformed invite', async () => {
    const { companyId, inviterId } = await seedCompany();
    const inviteId = await sendOne({
      partyId: companyId,
      email: address('dana'),
      invitedByUserId: inviterId,
    });
    await partyInvitesRepository.cancel({ inviteId, actorUserId: inviterId });
    const acceptedEmail = address('accepted');
    const acceptedId = await sendOne({
      partyId: companyId,
      email: acceptedEmail,
      invitedByUserId: inviterId,
    });
    const joiner = await userFactory({ email: acceptedEmail });
    await partyInvitesRepository.acceptForCompany({
      inviteId: acceptedId,
      userId: joiner.id,
      email: acceptedEmail,
    });

    for (const id of [inviteId, acceptedId, 'nope']) {
      expect(await partyInvitesRepository.cancel({ inviteId: id, actorUserId: inviterId })).toEqual(
        { outcome: 'not_found' }
      );
    }
    expect(await auditCount('party_invite.cancelled', 'partyId', companyId)).toBe(1);
  });
});

// ── acceptForCompany ────────────────────────────────────────────────────

describe('partyInvitesRepository.acceptForCompany', () => {
  it.each(['auto', 'request', 'off'] as const)(
    'joins by invite when the join mode is %s',
    async (domainJoinMode) => {
      const { companyId, inviterId } = await seedCompany({ domainJoinMode });
      const now = new Date();
      const email = address('dana');
      const inviteId = await sendOne({ partyId: companyId, email, invitedByUserId: inviterId });
      const joiner = await userFactory({ email });

      const result = await partyInvitesRepository.acceptForCompany(
        { inviteId, userId: joiner.id, email },
        now
      );

      if (result.outcome !== 'joined') throw new Error(`expected joined, got ${result.outcome}`);
      expect(result.resolvedJoinRequestId).toBeNull();
      expect(result.invite).toMatchObject({
        id: inviteId,
        acceptedAt: now,
        acceptedByUserId: joiner.id,
      });
      const memberships = await liveCompanyMembership(companyId, joiner.id);
      expect(memberships).toHaveLength(1);
      expect(memberships[0]).toMatchObject({
        id: result.membershipId,
        role: 'member',
        joinMethod: 'invite',
        invitedById: inviterId,
        deletedAt: null,
      });
      const [audit] = await db
        .select()
        .from(auditEvents)
        .where(eq(auditEvents.id, result.auditEventId));
      expect(audit).toMatchObject({
        action: 'party_membership.invite_joined',
        actorUserId: joiner.id,
        entityType: 'company_member',
        entityId: result.membershipId,
        metadata: {
          partyType: 'company',
          partyId: companyId,
          userId: joiner.id,
          inviteId,
          invitedByUserId: inviterId,
          joinMethod: 'invite',
          role: 'member',
        },
      });
      expect(await partyInvitesRepository.listWaitingForParty('company', companyId)).toEqual([]);
    }
  );

  it('resolves a pending join request as approved by the inviter — never via domain_match', async () => {
    const { companyId, inviterId } = await seedCompany({ domainJoinMode: 'request' });
    const now = new Date();
    const email = address('dana');
    const joiner = await userFactory({ email });
    const pending = await partyJoinRequestsRepository.findOrCreatePending({
      partyType: 'company',
      partyId: companyId,
      userId: joiner.id,
    });
    const inviteId = await sendOne({ partyId: companyId, email, invitedByUserId: inviterId });

    const result = await partyInvitesRepository.acceptForCompany(
      { inviteId, userId: joiner.id, email },
      now
    );

    if (result.outcome !== 'joined') throw new Error('expected joined');
    expect(result.resolvedJoinRequestId).toBe(pending.request.id);
    const [request] = await db
      .select()
      .from(partyJoinRequests)
      .where(eq(partyJoinRequests.id, pending.request.id));
    expect(request).toMatchObject({
      status: 'approved',
      resolvedByUserId: inviterId,
      resolvedAt: now,
    });
    expect(await partyJoinRequestsRepository.listPendingByParty('company', companyId)).toEqual([]);

    const memberships = await liveCompanyMembership(companyId, joiner.id);
    expect(memberships.map((m) => m.joinMethod)).toEqual(['invite']);
    expect(await auditCount('party_membership.domain_joined', 'userId', joiner.id)).toBe(0);

    const [approvalAudit] = await db
      .select()
      .from(auditEvents)
      .where(
        and(
          eq(auditEvents.entityId, pending.request.id),
          eq(auditEvents.action, 'party_join_request.approved')
        )
      );
    expect(approvalAudit).toMatchObject({
      actorUserId: joiner.id,
      metadata: {
        partyType: 'company',
        partyId: companyId,
        userId: joiner.id,
        from: 'pending',
        to: 'approved',
        via: 'invite',
        inviteId,
        membershipId: result.membershipId,
        invitedByUserId: inviterId,
      },
    });
  });

  it('a second accept is already_member and writes no new audit', async () => {
    const { companyId, inviterId } = await seedCompany();
    const email = address('dana');
    const inviteId = await sendOne({ partyId: companyId, email, invitedByUserId: inviterId });
    const joiner = await userFactory({ email });
    const first = await partyInvitesRepository.acceptForCompany({
      inviteId,
      userId: joiner.id,
      email,
    });
    if (first.outcome !== 'joined') throw new Error('expected joined');

    const second = await partyInvitesRepository.acceptForCompany({
      inviteId,
      userId: joiner.id,
      email,
    });

    expect(second).toEqual({ outcome: 'already_member' });
    expect(await auditActionsForEntity(first.membershipId)).toEqual([
      'party_membership.invite_joined',
    ]);
    expect(await liveCompanyMembership(companyId, joiner.id)).toHaveLength(1);
  });

  it('is already_member for someone who joined by another route, and leaves the invite open', async () => {
    const { companyId, inviterId } = await seedCompany();
    const email = address('dana');
    const inviteId = await sendOne({ partyId: companyId, email, invitedByUserId: inviterId });
    const joiner = await userFactory({ email });
    await companyMemberFactory({ companyId, userId: joiner.id, joinMethod: 'domain_match' });

    const result = await partyInvitesRepository.acceptForCompany({
      inviteId,
      userId: joiner.id,
      email,
    });

    expect(result).toEqual({ outcome: 'already_member' });
    expect((await partyInvitesRepository.findById(inviteId))?.acceptedAt).toBeNull();
  });

  it('matches the address case-insensitively', async () => {
    const { companyId, inviterId } = await seedCompany();
    const email = address('dana');
    const inviteId = await sendOne({ partyId: companyId, email, invitedByUserId: inviterId });
    const joiner = await userFactory({ email: email.toUpperCase() });

    const result = await partyInvitesRepository.acceptForCompany({
      inviteId,
      userId: joiner.id,
      email: joiner.email,
    });

    expect(result.outcome).toBe('joined');
  });

  it('refuses a different address as email_mismatch and writes nothing', async () => {
    const { companyId, inviterId } = await seedCompany();
    const inviteId = await sendOne({
      partyId: companyId,
      email: address('dana'),
      invitedByUserId: inviterId,
    });
    const other = await userFactory({ email: address('someone-else') });

    const result = await partyInvitesRepository.acceptForCompany({
      inviteId,
      userId: other.id,
      email: other.email,
    });

    expect(result).toEqual({ outcome: 'email_mismatch' });
    expect(await liveCompanyMembership(companyId, other.id)).toHaveLength(0);
    expect((await partyInvitesRepository.findById(inviteId))?.acceptedAt).toBeNull();
  });

  it('refuses an expired invite as expired and writes nothing', async () => {
    const { companyId, inviterId } = await seedCompany();
    const now = new Date();
    const email = address('dana');
    const inviteId = await sendOne({
      partyId: companyId,
      email,
      invitedByUserId: inviterId,
      now: daysFrom(now, -31),
    });
    const joiner = await userFactory({ email });

    const result = await partyInvitesRepository.acceptForCompany(
      { inviteId, userId: joiner.id, email },
      now
    );

    expect(result).toEqual({ outcome: 'expired' });
    expect(await liveCompanyMembership(companyId, joiner.id)).toHaveLength(0);
  });

  it('is not_found for an agency invite, and creates no agency membership', async () => {
    const agency = await agencyFactory();
    const owner = await userFactory();
    const email = address('applicant', 'cloudpeak.example');
    const inviteId = await sendOne({
      partyType: 'agency',
      partyId: agency.id,
      email,
      invitedByUserId: owner.id,
    });
    const joiner = await userFactory({ email });

    const result = await partyInvitesRepository.acceptForCompany({
      inviteId,
      userId: joiner.id,
      email,
    });

    expect(result).toEqual({ outcome: 'not_found' });
    const rows = await db.select().from(agencyMembers).where(eq(agencyMembers.userId, joiner.id));
    expect(rows).toHaveLength(0);
  });

  it('is not_found once accepted and the member was later removed', async () => {
    const { companyId, inviterId } = await seedCompany();
    const email = address('dana');
    const inviteId = await sendOne({ partyId: companyId, email, invitedByUserId: inviterId });
    const joiner = await userFactory({ email });
    const joined = await partyInvitesRepository.acceptForCompany({
      inviteId,
      userId: joiner.id,
      email,
    });
    if (joined.outcome !== 'joined') throw new Error('expected joined');
    await db
      .update(companyMembers)
      .set({ deletedAt: new Date(), deletedByUserId: inviterId })
      .where(eq(companyMembers.id, joined.membershipId));

    const again = await partyInvitesRepository.acceptForCompany({
      inviteId,
      userId: joiner.id,
      email,
    });

    expect(again).toEqual({ outcome: 'not_found' });
  });

  it('is not_found for a cancelled, an unknown and a malformed invite', async () => {
    const { companyId, inviterId } = await seedCompany();
    const email = address('dana');
    const inviteId = await sendOne({ partyId: companyId, email, invitedByUserId: inviterId });
    await partyInvitesRepository.cancel({ inviteId, actorUserId: inviterId });
    const joiner = await userFactory({ email });

    for (const id of [inviteId, randomUUID(), 'nope']) {
      expect(
        await partyInvitesRepository.acceptForCompany({ inviteId: id, userId: joiner.id, email })
      ).toEqual({ outcome: 'not_found' });
    }
  });
});

describe('insertUnsentCompanyInviteInTx (BAL-693)', () => {
  const now = new Date('2030-01-10T00:00:00.000Z');

  function unsent(
    companyId: string,
    invitedByUserId: string,
    email: string,
    grantsRole: 'owner' | null = 'owner'
  ): Parameters<typeof insertUnsentCompanyInviteInTx>[1] {
    return {
      companyId,
      email,
      firstName: 'Dana',
      lastName: 'Lee',
      jobTitle: 'Head of Ops',
      grantsRole,
      invitedByUserId,
    };
  }

  it('stages a never-sent invite and audits party_invite.created, not party_invite.sent', async () => {
    const { companyId, inviterId } = await seedCompany();
    const email = address('Dana');

    const result = await insertUnsentCompanyInviteInTx(
      db,
      unsent(companyId, inviterId, email),
      now
    );

    expect(result.created).toBe(true);
    const [row] = await inviteRowsForParty(companyId);
    expect(row).toMatchObject({
      id: result.inviteId,
      email: email.toLowerCase(),
      sendCount: 0,
      firstName: 'Dana',
      lastName: 'Lee',
      jobTitle: 'Head of Ops',
      grantsRole: 'owner',
      invitedByUserId: inviterId,
    });
    expect(row?.lastSentAt).toEqual(now);
    expect(row?.expiresAt).toEqual(partyInviteExpiresAt(now));
    expect(await auditActionsForEntity(result.inviteId)).toEqual(['party_invite.created']);
  });

  it('reuses the live row for the same address: created false, no second row, no second audit', async () => {
    const { companyId, inviterId } = await seedCompany();
    const email = address('dana');
    const first = await insertUnsentCompanyInviteInTx(db, unsent(companyId, inviterId, email), now);

    const again = await insertUnsentCompanyInviteInTx(
      db,
      unsent(companyId, inviterId, email.toUpperCase(), null),
      now
    );

    expect(again).toEqual({ inviteId: first.inviteId, created: false, grantsRole: 'owner' });
    expect(await inviteRowsForParty(companyId)).toHaveLength(1);
    expect(await auditActionsForEntity(first.inviteId)).toEqual(['party_invite.created']);
  });

  it('refreshes the contact details of a still-staged row from the new setup', async () => {
    const { companyId, inviterId } = await seedCompany();
    const email = address('dana');
    const first = await insertUnsentCompanyInviteInTx(db, unsent(companyId, inviterId, email), now);

    await insertUnsentCompanyInviteInTx(
      db,
      {
        ...unsent(companyId, inviterId, email, null),
        firstName: 'Danielle',
        lastName: 'Ng',
        jobTitle: null,
      },
      now
    );

    const [row] = await inviteRowsForParty(companyId);
    expect(row).toMatchObject({
      id: first.inviteId,
      firstName: 'Danielle',
      lastName: 'Ng',
      jobTitle: null,
      grantsRole: 'owner',
      sendCount: 0,
    });
  });

  it('does not touch the contact details of an invite that has already been sent', async () => {
    const { companyId, inviterId } = await seedCompany();
    const email = address('dana');
    const first = await insertUnsentCompanyInviteInTx(db, unsent(companyId, inviterId, email), now);
    await db.update(partyInvites).set({ sendCount: 1 }).where(eq(partyInvites.id, first.inviteId));

    await insertUnsentCompanyInviteInTx(
      db,
      { ...unsent(companyId, inviterId, email, null), firstName: 'Danielle', lastName: 'Ng' },
      now
    );

    const [row] = await inviteRowsForParty(companyId);
    expect(row).toMatchObject({ firstName: 'Dana', lastName: 'Lee', jobTitle: 'Head of Ops' });
  });

  it('leaves an expired live row alone rather than reviving it', async () => {
    const { companyId, inviterId } = await seedCompany();
    const email = address('dana');
    const first = await insertUnsentCompanyInviteInTx(db, unsent(companyId, inviterId, email), now);
    const later = daysFrom(now, 60);

    const again = await insertUnsentCompanyInviteInTx(
      db,
      unsent(companyId, inviterId, email),
      later
    );

    expect(again).toEqual({ inviteId: first.inviteId, created: false, grantsRole: 'owner' });
    const [row] = await inviteRowsForParty(companyId);
    expect(row?.sendCount).toBe(0);
    expect(row?.expiresAt).toEqual(partyInviteExpiresAt(now));
  });

  it('inserts a fresh row once the earlier invite was cancelled', async () => {
    const { companyId, inviterId } = await seedCompany();
    const email = address('dana');
    const first = await insertUnsentCompanyInviteInTx(db, unsent(companyId, inviterId, email), now);
    await partyInvitesRepository.cancel({ inviteId: first.inviteId, actorUserId: inviterId });

    const second = await insertUnsentCompanyInviteInTx(
      db,
      unsent(companyId, inviterId, email),
      now
    );

    expect(second.created).toBe(true);
    expect(second.inviteId).not.toBe(first.inviteId);
  });
});

describe('findPendingOwnerInvite (BAL-693)', () => {
  const now = new Date('2030-01-10T00:00:00.000Z');

  async function stage(
    companyId: string,
    invitedByUserId: string,
    email: string,
    grantsRole: 'owner' | null,
    at: Date = now
  ): Promise<string> {
    const result = await insertUnsentCompanyInviteInTx(
      db,
      {
        companyId,
        email,
        firstName: 'Dana',
        lastName: 'Lee',
        jobTitle: null,
        grantsRole,
        invitedByUserId,
      },
      at
    );
    return result.inviteId;
  }

  it('returns undefined when the company has only member invites', async () => {
    const { companyId, inviterId } = await seedCompany();
    await stage(companyId, inviterId, address('member'), null);

    expect(await partyInvitesRepository.findPendingOwnerInvite(companyId)).toBeUndefined();
  });

  it('returns the oldest owner invite, ignoring expiry', async () => {
    const { companyId, inviterId } = await seedCompany();
    const firstEmail = address('first');
    const firstId = await stage(companyId, inviterId, firstEmail, 'owner');
    await db
      .update(partyInvites)
      .set({ createdAt: new Date('2020-01-01T00:00:00.000Z'), expiresAt: new Date('2020-01-02') })
      .where(eq(partyInvites.id, firstId));
    await stage(companyId, inviterId, address('second'), 'owner');

    const pending = await partyInvitesRepository.findPendingOwnerInvite(companyId);

    expect(pending).toMatchObject({
      inviteId: firstId,
      email: firstEmail.toLowerCase(),
      firstName: 'Dana',
      lastName: 'Lee',
    });
  });

  it('ignores a cancelled owner invite', async () => {
    const { companyId, inviterId } = await seedCompany();
    const inviteId = await stage(companyId, inviterId, address('owner'), 'owner');
    await partyInvitesRepository.cancel({ inviteId, actorUserId: inviterId });

    expect(await partyInvitesRepository.findPendingOwnerInvite(companyId)).toBeUndefined();
  });

  it('ignores an accepted owner invite', async () => {
    const { companyId, inviterId } = await seedCompany();
    const inviteId = await stage(companyId, inviterId, address('owner'), 'owner');
    await db
      .update(partyInvites)
      .set({ acceptedAt: now, acceptedByUserId: inviterId })
      .where(eq(partyInvites.id, inviteId));

    expect(await partyInvitesRepository.findPendingOwnerInvite(companyId)).toBeUndefined();
  });
});

describe('a staged (never-sent) invite is not issued (BAL-693)', () => {
  async function stageFor(companyId: string, inviterId: string, email: string): Promise<string> {
    const staged = await insertUnsentCompanyInviteInTx(
      db,
      {
        companyId,
        email,
        firstName: 'Dana',
        lastName: 'Lee',
        jobTitle: null,
        grantsRole: null,
        invitedByUserId: inviterId,
      },
      new Date()
    );
    return staged.inviteId;
  }

  /** What BAL-694's send does to the row. */
  async function markSent(inviteId: string): Promise<void> {
    await db.update(partyInvites).set({ sendCount: 1 }).where(eq(partyInvites.id, inviteId));
  }

  it('is not offered by the onboarding lookup until it is sent', async () => {
    const { companyId, inviterId } = await seedCompany();
    const email = address('dana');
    const inviteId = await stageFor(companyId, inviterId, email);

    expect(await partyInvitesRepository.listWaitingCompanyInvitesForEmail(email)).toEqual([]);

    await markSent(inviteId);
    const found = await partyInvitesRepository.listWaitingCompanyInvitesForEmail(email);
    expect(found.map((invite) => invite.id)).toEqual([inviteId]);
  });

  it('is not on the party waiting list until it is sent', async () => {
    const { companyId, inviterId } = await seedCompany();
    const inviteId = await stageFor(companyId, inviterId, address('dana'));

    expect(await partyInvitesRepository.listWaitingForParty('company', companyId)).toEqual([]);

    await markSent(inviteId);
    const rows = await partyInvitesRepository.listWaitingForParty('company', companyId);
    expect(rows.map((row) => row.id)).toEqual([inviteId]);
  });

  it('cannot be accepted: not_found, nothing written; acceptable once sent', async () => {
    const { companyId, inviterId } = await seedCompany();
    const email = address('dana');
    const inviteId = await stageFor(companyId, inviterId, email);
    const joiner = await userFactory({ email });

    const refused = await partyInvitesRepository.acceptForCompany({
      inviteId,
      userId: joiner.id,
      email,
    });

    expect(refused).toEqual({ outcome: 'not_found' });
    expect(await liveCompanyMembership(companyId, joiner.id)).toEqual([]);
    const [row] = await inviteRowsForParty(companyId).then((rows) =>
      rows.filter((invite) => invite.id === inviteId)
    );
    expect(row).toMatchObject({ acceptedAt: null, acceptedByUserId: null, sendCount: 0 });
    expect(await auditActionsForEntity(inviteId)).toEqual(['party_invite.created']);

    await markSent(inviteId);
    const accepted = await partyInvitesRepository.acceptForCompany({
      inviteId,
      userId: joiner.id,
      email,
    });
    expect(accepted.outcome).toBe('joined');
  });

  it('cannot be resent: not_found, send_count untouched; resendable once sent', async () => {
    const { companyId, inviterId } = await seedCompany();
    const inviteId = await stageFor(companyId, inviterId, address('dana'));

    const refused = await partyInvitesRepository.resend({ inviteId, actorUserId: inviterId });

    expect(refused).toEqual({ outcome: 'not_found' });
    const [row] = await inviteRowsForParty(companyId).then((rows) =>
      rows.filter((invite) => invite.id === inviteId)
    );
    expect(row?.sendCount).toBe(0);
    expect(await auditActionsForEntity(inviteId)).toEqual(['party_invite.created']);

    await markSent(inviteId);
    const resent = await partyInvitesRepository.resend({ inviteId, actorUserId: inviterId });
    expect(resent.outcome).toBe('resent');
  });
});

// ── BAL-694: issue, cancel-in-tx, owner grant on accept ─────────────────

async function stageOwnerInvite(
  companyId: string,
  inviterId: string,
  email: string,
  at: Date
): Promise<string> {
  const staged = await insertUnsentCompanyInviteInTx(
    db,
    {
      companyId,
      email,
      firstName: 'Dana',
      lastName: 'Lee',
      jobTitle: 'Head of Ops',
      grantsRole: 'owner',
      invitedByUserId: inviterId,
    },
    at
  );
  return staged.inviteId;
}

async function auditFor(
  entityId: string,
  action: string
): Promise<typeof auditEvents.$inferSelect | undefined> {
  const [row] = await db
    .select()
    .from(auditEvents)
    .where(and(eq(auditEvents.entityId, entityId), eq(auditEvents.action, action)));
  return row;
}

describe('issueInviteInTx (BAL-694)', () => {
  const now = new Date('2030-01-10T00:00:00.000Z');

  it('sends a staged invite for the first time: send_count 1, fresh clock, party_invite.sent via proposal_to_contact', async () => {
    const { companyId, inviterId } = await seedCompany();
    const staff = await userFactory({ platformRole: 'admin' });
    const inviteId = await stageOwnerInvite(companyId, inviterId, address('dana'), now);
    const later = daysFrom(now, 2);

    const result = await issueInviteInTx(db, { inviteId, actorUserId: staff.id }, later);

    if (result.outcome !== 'issued') throw new Error('expected issued');
    expect(result.firstSend).toBe(true);
    expect(result.invite).toMatchObject({
      id: inviteId,
      sendCount: 1,
      lastSentAt: later,
      expiresAt: partyInviteExpiresAt(later),
      invitedByUserId: inviterId,
      grantsRole: 'owner',
    });
    const audit = await auditFor(inviteId, 'party_invite.sent');
    expect(audit).toMatchObject({
      id: result.auditEventId,
      actorUserId: staff.id,
      metadata: { partyType: 'company', partyId: companyId, via: 'proposal_to_contact' },
    });
    // Issued ⇒ now offered by the onboarding lookup.
    const offered = await partyInvitesRepository.listWaitingCompanyInvitesForEmail(
      result.invite.email,
      later
    );
    expect(offered.map((invite) => invite.id)).toEqual([inviteId]);
  });

  it('sends an issued invite again: send_count 2 and party_invite.resent', async () => {
    const { companyId, inviterId } = await seedCompany();
    const inviteId = await stageOwnerInvite(companyId, inviterId, address('dana'), now);
    await issueInviteInTx(db, { inviteId, actorUserId: inviterId }, now);

    const again = await issueInviteInTx(db, { inviteId, actorUserId: inviterId }, daysFrom(now, 1));

    if (again.outcome !== 'issued') throw new Error('expected issued');
    expect(again.firstSend).toBe(false);
    expect(again.invite.sendCount).toBe(2);
    expect(await auditActionsForEntity(inviteId)).toEqual([
      'party_invite.created',
      'party_invite.sent',
      'party_invite.resent',
    ]);
    expect((await auditFor(inviteId, 'party_invite.resent'))?.metadata).toMatchObject({
      via: 'proposal_to_contact',
    });
  });

  it('revives an expired staged invite with a fresh expiry', async () => {
    const { companyId, inviterId } = await seedCompany();
    const inviteId = await stageOwnerInvite(companyId, inviterId, address('dana'), now);
    const muchLater = daysFrom(now, 90);

    const result = await issueInviteInTx(db, { inviteId, actorUserId: inviterId }, muchLater);

    if (result.outcome !== 'issued') throw new Error('expected issued');
    expect(result.invite.expiresAt).toEqual(partyInviteExpiresAt(muchLater));
    expect(result.invite.expiresAt.getTime()).toBeGreaterThan(muchLater.getTime());
  });

  it('is not_found for a cancelled, an accepted, an unknown and a malformed invite — nothing written', async () => {
    const { companyId, inviterId } = await seedCompany();
    const cancelledId = await stageOwnerInvite(companyId, inviterId, address('cancelled'), now);
    await partyInvitesRepository.cancel({ inviteId: cancelledId, actorUserId: inviterId });
    const acceptedId = await stageOwnerInvite(companyId, inviterId, address('accepted'), now);
    await db
      .update(partyInvites)
      .set({ acceptedAt: now, acceptedByUserId: inviterId })
      .where(eq(partyInvites.id, acceptedId));

    for (const id of [cancelledId, acceptedId, randomUUID(), 'nope']) {
      expect(await issueInviteInTx(db, { inviteId: id, actorUserId: inviterId }, now)).toEqual({
        outcome: 'not_found',
      });
    }
    expect(await auditCount('party_invite.sent', 'partyId', companyId)).toBe(0);
    const rows = await inviteRowsForParty(companyId);
    expect(rows.every((row) => row.sendCount === 0)).toBe(true);
  });
});

describe('cancelInviteInTx (BAL-694)', () => {
  it('soft-deletes the invite and records the reason on party_invite.cancelled', async () => {
    const { companyId, inviterId } = await seedCompany();
    const now = new Date();
    const inviteId = await stageOwnerInvite(companyId, inviterId, address('dana'), now);

    const cancelled = await cancelInviteInTx(
      db,
      { inviteId, actorUserId: inviterId, reason: 'contact_changed' },
      now
    );

    expect(cancelled).toMatchObject({ id: inviteId, deletedAt: null });
    const [row] = await inviteRowsForParty(companyId);
    expect(row?.deletedAt).toEqual(now);
    expect((await auditFor(inviteId, 'party_invite.cancelled'))?.metadata).toMatchObject({
      reason: 'contact_changed',
    });
  });

  it('records no reason for the admin cancel, and is undefined for an already-cancelled invite', async () => {
    const { companyId, inviterId } = await seedCompany();
    const inviteId = await sendOne({
      partyId: companyId,
      email: address('dana'),
      invitedByUserId: inviterId,
    });
    await partyInvitesRepository.cancel({ inviteId, actorUserId: inviterId });

    expect((await auditFor(inviteId, 'party_invite.cancelled'))?.metadata).not.toHaveProperty(
      'reason'
    );
    expect(
      await cancelInviteInTx(db, { inviteId, actorUserId: inviterId }, new Date())
    ).toBeUndefined();
  });
});

describe('acceptForCompany honours grants_role (BAL-694)', () => {
  it('joins as owner from an issued owner invite, and audits role owner', async () => {
    // An owner invite is only staged for an unclaimed company (no live members), so the
    // inviter here is staff with no membership — a seeded owner would trip company_owner_unique_idx.
    const companyId = (await companyFactory()).id;
    const inviterId = (await userFactory({ firstName: 'Ines', lastName: 'Inviter' })).id;
    const now = new Date();
    const email = address('dana');
    const inviteId = await stageOwnerInvite(companyId, inviterId, email, now);
    await issueInviteInTx(db, { inviteId, actorUserId: inviterId }, now);
    const joiner = await userFactory({ email });

    const result = await partyInvitesRepository.acceptForCompany(
      { inviteId, userId: joiner.id, email },
      now
    );

    if (result.outcome !== 'joined') throw new Error(`expected joined, got ${result.outcome}`);
    const memberships = await liveCompanyMembership(companyId, joiner.id);
    expect(memberships).toHaveLength(1);
    expect(memberships[0]).toMatchObject({ role: 'owner', joinMethod: 'invite' });
    expect(
      (await auditFor(result.membershipId, 'party_membership.invite_joined'))?.metadata
    ).toMatchObject({ role: 'owner' });
  });

  it('joins an ordinary invite as member', async () => {
    const { companyId, inviterId } = await seedCompany();
    const email = address('eli');
    const inviteId = await sendOne({ partyId: companyId, email, invitedByUserId: inviterId });
    const joiner = await userFactory({ email });

    const result = await partyInvitesRepository.acceptForCompany({
      inviteId,
      userId: joiner.id,
      email,
    });

    if (result.outcome !== 'joined') throw new Error(`expected joined, got ${result.outcome}`);
    const [membership] = await liveCompanyMembership(companyId, joiner.id);
    expect(membership?.role).toBe('member');
  });
});

describe('a colleague joining first does not block the contact owner invite (BAL-696)', () => {
  it('lets the contact claim the issued owner invite and become owner after a domain_match membership', async () => {
    // An owner invite is only staged for an unclaimed company, so the inviter is staff with no
    // membership — a seeded owner would trip company_owner_unique_idx.
    const companyId = (await companyFactory()).id;
    const inviterId = (await userFactory({ firstName: 'Ines', lastName: 'Inviter' })).id;
    const now = new Date();
    const contactEmail = address('dana', 'gmail.example');
    const inviteId = await stageOwnerInvite(companyId, inviterId, contactEmail, now);
    await issueInviteInTx(db, { inviteId, actorUserId: inviterId }, now);
    const colleague = await userFactory({ email: address('sam') });
    await companyMemberFactory({
      companyId,
      userId: colleague.id,
      role: 'member',
      joinMethod: 'domain_match',
    });
    const contact = await userFactory({ email: contactEmail });

    const result = await partyInvitesRepository.acceptForCompany(
      { inviteId, userId: contact.id, email: contactEmail },
      now
    );

    if (result.outcome !== 'joined') throw new Error(`expected joined, got ${result.outcome}`);
    const [contactMembership] = await liveCompanyMembership(companyId, contact.id);
    expect(contactMembership).toMatchObject({ role: 'owner', joinMethod: 'invite' });
    const [colleagueMembership] = await liveCompanyMembership(companyId, colleague.id);
    expect(colleagueMembership).toMatchObject({ role: 'member', joinMethod: 'domain_match' });
  });
});

describe('acceptCompanyInviteInTx (BAL-695)', () => {
  it("joins inside the caller's transaction, and rolls back with it", async () => {
    const { companyId, inviterId } = await seedCompany();
    const email = address('fern');
    const inviteId = await sendOne({ partyId: companyId, email, invitedByUserId: inviterId });
    const joiner = await userFactory({ email });

    await expect(
      db.transaction(async (tx) => {
        const result = await acceptCompanyInviteInTx(
          tx,
          { inviteId, userId: joiner.id, email },
          new Date()
        );
        expect(result.outcome).toBe('joined');
        throw new Error('caller rolls back');
      })
    ).rejects.toThrow('caller rolls back');

    expect(await liveCompanyMembership(companyId, joiner.id)).toEqual([]);
    const [invite] = await inviteRowsForParty(companyId);
    expect(invite?.acceptedAt).toBeNull();
  });

  it('is not_found for a malformed id without reaching Postgres', async () => {
    const joiner = await userFactory();

    await expect(
      acceptCompanyInviteInTx(
        db,
        { inviteId: 'nope', userId: joiner.id, email: joiner.email },
        new Date()
      )
    ).resolves.toEqual({ outcome: 'not_found' });
  });
});

describe('lockClaimableOwnerInviteInTx (BAL-695)', () => {
  const now = new Date('2030-01-10T00:00:00.000Z');

  /** A company holding no domain rows: the contact uses a personal address. */
  async function issuedOwnerInvite(
    email: string
  ): Promise<{ companyId: string; inviteId: string }> {
    const company = await companyFactory();
    const staff = await userFactory({ platformRole: 'admin' });
    const inviteId = await stageOwnerInvite(company.id, staff.id, email, now);
    await issueInviteInTx(db, { inviteId, actorUserId: staff.id }, now);
    return { companyId: company.id, inviteId };
  }

  it('returns a sent, unexpired owner invite for the address, on a company with no domain', async () => {
    const email = address('dana', 'gmail.example');
    const { companyId, inviteId } = await issuedOwnerInvite(email);

    const locked = await lockClaimableOwnerInviteInTx(
      db,
      { inviteId, email: email.toUpperCase() },
      now
    );

    expect(locked).toMatchObject({
      id: inviteId,
      partyId: companyId,
      sendCount: 1,
      acceptedAt: null,
    });
  });

  it('is undefined for a staged invite, an expired one, another address, or a malformed id', async () => {
    const email = address('dana', 'gmail.example');
    const { inviteId } = await issuedOwnerInvite(email);
    const company = await companyFactory();
    const staff = await userFactory();
    const stagedEmail = address('staged', 'gmail.example');
    const stagedId = await stageOwnerInvite(company.id, staff.id, stagedEmail, now);

    expect(
      await lockClaimableOwnerInviteInTx(db, { inviteId: stagedId, email: stagedEmail }, now)
    ).toBeUndefined();
    expect(
      await lockClaimableOwnerInviteInTx(db, { inviteId, email }, daysFrom(now, 31))
    ).toBeUndefined();
    expect(
      await lockClaimableOwnerInviteInTx(
        db,
        { inviteId, email: address('other', 'gmail.example') },
        now
      )
    ).toBeUndefined();
    expect(
      await lockClaimableOwnerInviteInTx(db, { inviteId: 'nope', email }, now)
    ).toBeUndefined();
    expect(
      await lockClaimableOwnerInviteInTx(db, { inviteId: randomUUID(), email }, now)
    ).toBeUndefined();
  });

  it('is undefined for a sent member invite, a cancelled owner invite and an accepted one', async () => {
    const { companyId, inviterId } = await seedCompany();
    const memberEmail = address('member');
    const memberInviteId = await sendOne({
      partyId: companyId,
      email: memberEmail,
      invitedByUserId: inviterId,
      now,
    });
    const cancelledEmail = address('cancelled', 'gmail.example');
    const cancelled = await issuedOwnerInvite(cancelledEmail);
    await cancelInviteInTx(db, { inviteId: cancelled.inviteId, actorUserId: inviterId }, now);
    const acceptedEmail = address('accepted', 'gmail.example');
    const accepted = await issuedOwnerInvite(acceptedEmail);
    const joiner = await userFactory({ email: acceptedEmail });
    await partyInvitesRepository.acceptForCompany(
      { inviteId: accepted.inviteId, userId: joiner.id, email: acceptedEmail },
      now
    );

    for (const [inviteId, email] of [
      [memberInviteId, memberEmail],
      [cancelled.inviteId, cancelledEmail],
      [accepted.inviteId, acceptedEmail],
    ] as const) {
      expect(await lockClaimableOwnerInviteInTx(db, { inviteId, email }, now)).toBeUndefined();
    }
  });
});

describe('partyInvitesRepository.joinRoleOf (BAL-695)', () => {
  it('reads owner for an owner grant and member for every other invite', () => {
    expect(partyInvitesRepository.joinRoleOf({ grantsRole: 'owner' })).toBe('owner');
    expect(partyInvitesRepository.joinRoleOf({ grantsRole: null })).toBe('member');
  });
});

describe('cancelLiveInvitesForEmailInTx (BAL-690)', () => {
  const now = new Date('2030-02-01T00:00:00.000Z');

  function cancelFor(
    partyId: string,
    email: string,
    actorUserId: string,
    partyType: 'company' | 'agency' = 'company'
  ): Promise<{ id: string }[]> {
    return cancelLiveInvitesForEmailInTx(
      db,
      { partyType, partyId, email, actorUserId, reason: 'member_removed' },
      now
    );
  }

  it('cancels a sent invite, matching a mixed-case address, with a member_removed audit', async () => {
    const { companyId, inviterId } = await seedCompany();
    const email = address('dana');
    const inviteId = await sendOne({ partyId: companyId, email, invitedByUserId: inviterId });

    const cancelled = await cancelFor(companyId, `  ${email.toUpperCase()} `, inviterId);

    expect(cancelled.map((invite) => invite.id)).toEqual([inviteId]);
    const [row] = await inviteRowsForParty(companyId);
    expect(row?.deletedAt).toEqual(now);
    const [audit] = await db
      .select()
      .from(auditEvents)
      .where(
        and(eq(auditEvents.entityId, inviteId), eq(auditEvents.action, 'party_invite.cancelled'))
      );
    expect(audit).toMatchObject({ actorUserId: inviterId, metadata: { reason: 'member_removed' } });
  });

  it('cancels a staged (send_count 0) invite too', async () => {
    const { companyId, inviterId } = await seedCompany();
    const email = address('staged');
    const staged = await insertUnsentCompanyInviteInTx(
      db,
      {
        companyId,
        email,
        firstName: 'Sam',
        lastName: 'Staged',
        jobTitle: null,
        grantsRole: null,
        invitedByUserId: inviterId,
      },
      now
    );

    const cancelled = await cancelFor(companyId, email, inviterId);

    expect(cancelled.map((invite) => invite.id)).toEqual([staged.inviteId]);
    const [row] = await inviteRowsForParty(companyId);
    expect(row).toMatchObject({ sendCount: 0, deletedAt: now });
  });

  it("leaves another party's invite and an accepted invite untouched", async () => {
    const { companyId, inviterId } = await seedCompany();
    const other = await seedCompany();
    const email = address('dana');
    const otherId = await sendOne({
      partyId: other.companyId,
      email,
      invitedByUserId: other.inviterId,
    });
    const acceptedEmail = address('accepted');
    const acceptedId = await sendOne({
      partyId: companyId,
      email: acceptedEmail,
      invitedByUserId: inviterId,
    });
    const joiner = await userFactory({ email: acceptedEmail });
    await partyInvitesRepository.acceptForCompany({
      inviteId: acceptedId,
      userId: joiner.id,
      email: acceptedEmail,
    });

    await expect(cancelFor(companyId, email, inviterId)).resolves.toEqual([]);
    await expect(cancelFor(companyId, acceptedEmail, inviterId)).resolves.toEqual([]);

    const [otherRow] = await inviteRowsForParty(other.companyId);
    expect(otherRow).toMatchObject({ id: otherId, deletedAt: null });
    const [acceptedRow] = await inviteRowsForParty(companyId);
    expect(acceptedRow).toMatchObject({ id: acceptedId, deletedAt: null });
  });
});
