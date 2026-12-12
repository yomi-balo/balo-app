import { describe, it, expect } from 'vitest';
import { randomBytes, randomUUID } from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import { partyInviteExpiresAt } from '@balo/shared/parties';
import { db } from '../client';
import { auditEvents, companyMembers, partyInvites, proposalShareLinks } from '../schema';
import {
  companyFactory,
  projectRequestFactory,
  proposalShareLinkFactory,
  requestExpertRelationshipFactory,
  userFactory,
  type RequestExpertRelationshipFactoryResult,
} from '../test/factories';
import { insertUnsentCompanyInviteInTx, partyInvitesRepository } from './party-invites';
import {
  proposalContactSendsRepository,
  type SendProposalToContactInput,
} from './proposal-contact-sends';
import { proposalShareLinksRepository } from './proposal-share-links';

/**
 * Integration tests for proposal-contact-sends (BAL-694). Real PG16, per-test transaction
 * rollback; the repository's own `db.transaction` runs as a SAVEPOINT inside it, so a rolled-back
 * `address_taken` leaves the outer test transaction usable.
 */

const DAY_MS = 24 * 60 * 60 * 1000;
const NOW = new Date('2030-01-10T00:00:00.000Z');

const tokenHash = (): string => randomBytes(32).toString('hex');

/** A unique address on the company's domain. */
function address(local: string): string {
  return `${local}-${randomUUID().slice(0, 8)}@northwind.example`;
}

interface Seeded {
  companyId: string;
  staffId: string;
  rel: RequestExpertRelationshipFactoryResult;
  relationshipId: string;
  inviteId: string;
  email: string;
}

/**
 * A company nobody has joined, a request for it with a submitted relationship, and the staged
 * owner invite staff client setup leaves behind.
 */
async function seed(stagedAt: Date = NOW): Promise<Seeded> {
  const company = await companyFactory({ name: 'Northwind Industrial' });
  const staff = await userFactory({ platformRole: 'admin' });
  const request = await projectRequestFactory({
    companyId: company.id,
    baloOwnerUserId: staff.id,
  });
  const rel = await requestExpertRelationshipFactory({
    projectRequestId: request.id,
    expertProfileId: request.expertProfileId ?? undefined,
    values: { status: 'proposal_submitted' },
  });
  const email = address('dana');
  const staged = await insertUnsentCompanyInviteInTx(
    db,
    {
      companyId: company.id,
      email,
      firstName: 'Dana',
      lastName: 'Lee',
      jobTitle: 'Head of Ops',
      grantsRole: 'owner',
      invitedByUserId: staff.id,
    },
    stagedAt
  );
  return {
    companyId: company.id,
    staffId: staff.id,
    rel,
    relationshipId: rel.relationship.id,
    inviteId: staged.inviteId,
    email,
  };
}

function sendInput(
  seeded: Seeded,
  overrides: Partial<SendProposalToContactInput> = {}
): SendProposalToContactInput {
  return {
    relationshipId: seeded.relationshipId,
    companyId: seeded.companyId,
    pendingInviteId: seeded.inviteId,
    contact: { email: seeded.email, firstName: 'Dana', lastName: 'Lee' },
    tokenHash: tokenHash(),
    noteHtml: '<p>Hi <strong>Dana</strong></p>',
    pdfAttached: true,
    actorUserId: seeded.staffId,
    ...overrides,
  };
}

async function inviteRow(inviteId: string): Promise<typeof partyInvites.$inferSelect | undefined> {
  const [row] = await db.select().from(partyInvites).where(eq(partyInvites.id, inviteId));
  return row;
}

async function linkRow(
  linkId: string
): Promise<typeof proposalShareLinks.$inferSelect | undefined> {
  const [row] = await db.select().from(proposalShareLinks).where(eq(proposalShareLinks.id, linkId));
  return row;
}

async function auditsFor(entityId: string): Promise<(typeof auditEvents.$inferSelect)[]> {
  return db.select().from(auditEvents).where(eq(auditEvents.entityId, entityId));
}

async function liveLinks(
  relationshipId: string
): Promise<(typeof proposalShareLinks.$inferSelect)[]> {
  return proposalShareLinksRepository.listActiveByRelationship(relationshipId, {
    includeContactLinks: true,
  });
}

describe('proposalContactSendsRepository.sendToContact — first send', () => {
  it('issues the staged owner invite and mints the contact link, auditing both', async () => {
    const seeded = await seed();
    const input = sendInput(seeded);

    const result = await proposalContactSendsRepository.sendToContact(input, NOW);

    if (result.outcome !== 'sent') throw new Error(`expected sent, got ${result.outcome}`);
    expect(result.inviteId).toBe(seeded.inviteId);
    expect(result.isResend).toBe(false);
    expect(result.link).toMatchObject({
      relationshipId: seeded.relationshipId,
      recipientEmail: seeded.email,
      tokenHash: input.tokenHash,
      isContactLink: true,
      recipientFirstName: 'Dana',
      noteHtml: '<p>Hi <strong>Dana</strong></p>',
      note: null,
      pdfAttached: true,
      createdByUserId: seeded.staffId,
      revokedAt: null,
      accessCount: 0,
    });

    expect(await inviteRow(seeded.inviteId)).toMatchObject({
      sendCount: 1,
      lastSentAt: NOW,
      expiresAt: partyInviteExpiresAt(NOW),
      grantsRole: 'owner',
      deletedAt: null,
    });
    const inviteAudits = await auditsFor(seeded.inviteId);
    expect(inviteAudits.map((a) => a.action).sort()).toEqual([
      'party_invite.created',
      'party_invite.sent',
    ]);
    expect(inviteAudits.find((a) => a.action === 'party_invite.sent')?.metadata).toMatchObject({
      via: 'proposal_to_contact',
    });

    const linkAudits = await auditsFor(result.link.id);
    expect(linkAudits).toHaveLength(1);
    expect(linkAudits[0]).toMatchObject({
      action: 'proposal_share_link.created',
      actorUserId: seeded.staffId,
      metadata: {
        relationshipId: seeded.relationshipId,
        recipientEmail: seeded.email,
        contactLink: true,
      },
    });
  });

  it('lowercases the contact address on the link and matches the invite case-insensitively', async () => {
    const seeded = await seed();

    const result = await proposalContactSendsRepository.sendToContact(
      sendInput(seeded, {
        contact: { email: `  ${seeded.email.toUpperCase()} `, firstName: 'Dana', lastName: 'Lee' },
      }),
      NOW
    );

    if (result.outcome !== 'sent') throw new Error(`expected sent, got ${result.outcome}`);
    expect(result.inviteId).toBe(seeded.inviteId);
    expect(result.link.recipientEmail).toBe(seeded.email);
  });

  it('stores a null note and pdfAttached false when sent that way', async () => {
    const seeded = await seed();

    const result = await proposalContactSendsRepository.sendToContact(
      sendInput(seeded, { noteHtml: null, pdfAttached: false }),
      NOW
    );

    if (result.outcome !== 'sent') throw new Error(`expected sent, got ${result.outcome}`);
    expect(result.link).toMatchObject({ noteHtml: null, note: null, pdfAttached: false });
  });

  it('revives an expired staged invite', async () => {
    const seeded = await seed(new Date(NOW.getTime() - 60 * DAY_MS));

    await proposalContactSendsRepository.sendToContact(sendInput(seeded), NOW);

    const row = await inviteRow(seeded.inviteId);
    expect(row?.expiresAt).toEqual(partyInviteExpiresAt(NOW));
    expect(row?.sendCount).toBe(1);
  });

  it('updates the invite names when staff change them for the same address', async () => {
    const seeded = await seed();

    const result = await proposalContactSendsRepository.sendToContact(
      sendInput(seeded, {
        contact: { email: seeded.email, firstName: 'Danielle', lastName: 'Ng' },
      }),
      NOW
    );

    if (result.outcome !== 'sent') throw new Error(`expected sent, got ${result.outcome}`);
    expect(await inviteRow(seeded.inviteId)).toMatchObject({
      firstName: 'Danielle',
      lastName: 'Ng',
      jobTitle: 'Head of Ops',
    });
    expect(result.link.recipientFirstName).toBe('Danielle');

    const updated = (await auditsFor(seeded.inviteId)).filter(
      (a) => a.action === 'party_invite.updated'
    );
    expect(updated).toHaveLength(1);
    expect(updated[0]).toMatchObject({
      actorUserId: seeded.staffId,
      metadata: { partyId: seeded.companyId, fieldsChanged: ['firstName', 'lastName'] },
    });
    expect(JSON.stringify(updated[0]?.metadata)).not.toContain(seeded.email);
  });

  it('writes no party_invite.updated audit when the names did not change', async () => {
    const seeded = await seed();

    await proposalContactSendsRepository.sendToContact(sendInput(seeded), NOW);

    const updated = (await auditsFor(seeded.inviteId)).filter(
      (a) => a.action === 'party_invite.updated'
    );
    expect(updated).toHaveLength(0);
  });

  it('supersedes a live colleague link to the same address, and leaves other colleague links alone', async () => {
    const seeded = await seed();
    const sameAddress = await proposalShareLinkFactory({
      relationship: seeded.rel,
      values: { recipientEmail: seeded.email, tokenHash: tokenHash() },
    });
    const otherAddress = await proposalShareLinkFactory({
      relationship: seeded.rel,
      values: { recipientEmail: 'colleague@northwind.example', tokenHash: tokenHash() },
    });

    const result = await proposalContactSendsRepository.sendToContact(sendInput(seeded), NOW);

    if (result.outcome !== 'sent') throw new Error(`expected sent, got ${result.outcome}`);
    // A colleague link is not a contact link, so this is still the first send.
    expect(result.isResend).toBe(false);
    expect((await linkRow(sameAddress.link.id))?.revokedByUserId).toBe(seeded.staffId);
    expect((await linkRow(otherAddress.link.id))?.revokedAt).toBeNull();
    const revokedAudit = (await auditsFor(sameAddress.link.id)).find(
      (a) => a.action === 'proposal_share_link.revoked'
    );
    expect(revokedAudit?.metadata).toMatchObject({
      relationshipId: seeded.relationshipId,
      reason: 'superseded_by_reshare',
    });
    expect((await liveLinks(seeded.relationshipId)).map((l) => l.id).sort()).toEqual(
      [otherAddress.link.id, result.link.id].sort()
    );
  });
});

describe('proposalContactSendsRepository.sendToContact — resend', () => {
  it('resends to the same address: send_count 2, party_invite.resent, the old contact link superseded', async () => {
    const seeded = await seed();
    const first = await proposalContactSendsRepository.sendToContact(sendInput(seeded), NOW);
    if (first.outcome !== 'sent') throw new Error('expected sent');
    const later = new Date(NOW.getTime() + DAY_MS);

    const second = await proposalContactSendsRepository.sendToContact(sendInput(seeded), later);

    if (second.outcome !== 'sent') throw new Error(`expected sent, got ${second.outcome}`);
    expect(second.isResend).toBe(true);
    expect(second.inviteId).toBe(seeded.inviteId);
    expect(second.link.id).not.toBe(first.link.id);
    expect(await inviteRow(seeded.inviteId)).toMatchObject({
      sendCount: 2,
      lastSentAt: later,
      expiresAt: partyInviteExpiresAt(later),
    });
    expect((await auditsFor(seeded.inviteId)).map((a) => a.action)).toContain(
      'party_invite.resent'
    );

    expect((await linkRow(first.link.id))?.revokedAt).toBeInstanceOf(Date);
    const revoked = (await auditsFor(first.link.id)).find(
      (a) => a.action === 'proposal_share_link.revoked'
    );
    expect(revoked).toMatchObject({
      actorUserId: seeded.staffId,
      metadata: { relationshipId: seeded.relationshipId, reason: 'superseded_by_reshare' },
    });
    expect(
      (await proposalShareLinksRepository.findLiveContactLink(seeded.relationshipId))?.id
    ).toBe(second.link.id);
  });

  it('a changed email cancels the old invite, issues a new owner invite and revokes the old contact link', async () => {
    const seeded = await seed();
    const first = await proposalContactSendsRepository.sendToContact(sendInput(seeded), NOW);
    if (first.outcome !== 'sent') throw new Error('expected sent');
    const newEmail = address('dana.lee');

    const second = await proposalContactSendsRepository.sendToContact(
      sendInput(seeded, { contact: { email: newEmail, firstName: 'Dana', lastName: 'Lee' } }),
      NOW
    );

    if (second.outcome !== 'sent') throw new Error(`expected sent, got ${second.outcome}`);
    expect(second.isResend).toBe(true);
    expect(second.inviteId).not.toBe(seeded.inviteId);
    expect(second.link.recipientEmail).toBe(newEmail);

    expect((await inviteRow(seeded.inviteId))?.deletedAt).toEqual(NOW);
    const cancelAudit = (await auditsFor(seeded.inviteId)).find(
      (a) => a.action === 'party_invite.cancelled'
    );
    expect(cancelAudit?.metadata).toMatchObject({ reason: 'contact_changed' });

    expect(await inviteRow(second.inviteId)).toMatchObject({
      email: newEmail,
      grantsRole: 'owner',
      sendCount: 1,
      firstName: 'Dana',
      lastName: 'Lee',
      jobTitle: 'Head of Ops',
      invitedByUserId: seeded.staffId,
      deletedAt: null,
    });
    expect((await auditsFor(second.inviteId)).map((a) => a.action).sort()).toEqual([
      'party_invite.created',
      'party_invite.sent',
    ]);
    expect((await partyInvitesRepository.findPendingOwnerInvite(seeded.companyId))?.inviteId).toBe(
      second.inviteId
    );

    const revoked = (await auditsFor(first.link.id)).find(
      (a) => a.action === 'proposal_share_link.revoked'
    );
    expect(revoked?.metadata).toMatchObject({ reason: 'contact_changed' });
    expect((await liveLinks(seeded.relationshipId)).map((l) => l.id)).toEqual([second.link.id]);
  });

  it('a changed email revokes live links to the old address on every relationship of the company, and no other', async () => {
    const seeded = await seed();
    const first = await proposalContactSendsRepository.sendToContact(sendInput(seeded), NOW);
    if (first.outcome !== 'sent') throw new Error('expected sent');

    const request = await projectRequestFactory({
      companyId: seeded.companyId,
      baloOwnerUserId: seeded.staffId,
    });
    const otherRel = await requestExpertRelationshipFactory({
      projectRequestId: request.id,
      expertProfileId: request.expertProfileId ?? undefined,
      values: { status: 'proposal_submitted' },
    });
    const sentToTypo = await proposalShareLinkFactory({
      relationship: otherRel,
      createdByUserId: seeded.staffId,
      contact: {},
      values: { recipientEmail: seeded.email.toUpperCase(), tokenHash: tokenHash() },
    });
    const elsewhere = await proposalShareLinkFactory({
      values: { recipientEmail: seeded.email, tokenHash: tokenHash() },
    });
    const unrelated = await proposalShareLinkFactory({
      relationship: otherRel,
      values: { recipientEmail: 'colleague@northwind.example', tokenHash: tokenHash() },
    });
    const newEmail = address('dana.lee');

    const second = await proposalContactSendsRepository.sendToContact(
      sendInput(seeded, { contact: { email: newEmail, firstName: 'Dana', lastName: 'Lee' } }),
      NOW
    );

    if (second.outcome !== 'sent') throw new Error(`expected sent, got ${second.outcome}`);
    const revokedRow = await linkRow(sentToTypo.link.id);
    expect(revokedRow?.revokedAt).not.toBeNull();
    expect(revokedRow?.revokedByUserId).toBe(seeded.staffId);
    const audit = (await auditsFor(sentToTypo.link.id)).find(
      (a) => a.action === 'proposal_share_link.revoked'
    );
    expect(audit?.metadata).toMatchObject({
      relationshipId: otherRel.relationship.id,
      reason: 'contact_changed',
    });
    expect((await linkRow(first.link.id))?.revokedAt).not.toBeNull();
    expect((await linkRow(elsewhere.link.id))?.revokedAt).toBeNull();
    expect((await linkRow(unrelated.link.id))?.revokedAt).toBeNull();
  });

  it('reuses a live owner invite already on the new address', async () => {
    const seeded = await seed();
    const newEmail = address('owner-two');
    const existing = await insertUnsentCompanyInviteInTx(
      db,
      {
        companyId: seeded.companyId,
        email: newEmail,
        firstName: 'Sam',
        lastName: 'Ray',
        jobTitle: null,
        grantsRole: 'owner',
        invitedByUserId: seeded.staffId,
      },
      NOW
    );

    const result = await proposalContactSendsRepository.sendToContact(
      sendInput(seeded, { contact: { email: newEmail, firstName: 'Sam', lastName: 'Ray' } }),
      NOW
    );

    if (result.outcome !== 'sent') throw new Error(`expected sent, got ${result.outcome}`);
    expect(result.inviteId).toBe(existing.inviteId);
    expect((await inviteRow(existing.inviteId))?.sendCount).toBe(1);
  });
});

describe('proposalContactSendsRepository.sendToContact — refusals', () => {
  it('is address_taken when the new address holds a live member invite, and rolls everything back', async () => {
    const seeded = await seed();
    const takenEmail = address('member');
    const memberInvite = await partyInvitesRepository.createMany({
      partyType: 'company',
      partyId: seeded.companyId,
      emails: [takenEmail],
      invitedByUserId: seeded.staffId,
    });
    if (memberInvite.outcome !== 'created') throw new Error('expected created');

    const result = await proposalContactSendsRepository.sendToContact(
      sendInput(seeded, { contact: { email: takenEmail, firstName: 'Dana', lastName: 'Lee' } }),
      NOW
    );

    expect(result).toEqual({ outcome: 'address_taken' });
    expect(await inviteRow(seeded.inviteId)).toMatchObject({ deletedAt: null, sendCount: 0 });
    expect((await auditsFor(seeded.inviteId)).map((a) => a.action)).toEqual([
      'party_invite.created',
    ]);
    expect(await liveLinks(seeded.relationshipId)).toEqual([]);
  });

  it('is invite_gone for a cancelled, accepted, member, other-company, unknown or malformed invite — nothing written', async () => {
    const cancelled = await seed();
    await partyInvitesRepository.cancel({
      inviteId: cancelled.inviteId,
      actorUserId: cancelled.staffId,
    });

    const accepted = await seed();
    await db
      .update(partyInvites)
      .set({ acceptedAt: NOW, acceptedByUserId: accepted.staffId })
      .where(eq(partyInvites.id, accepted.inviteId));

    const member = await seed();
    await db
      .update(partyInvites)
      .set({ grantsRole: null })
      .where(eq(partyInvites.id, member.inviteId));

    const otherCompany = await seed();
    const elsewhere = await companyFactory();

    const cases: SendProposalToContactInput[] = [
      sendInput(cancelled),
      sendInput(accepted),
      sendInput(member),
      sendInput(otherCompany, { companyId: elsewhere.id }),
      sendInput(otherCompany, { pendingInviteId: randomUUID() }),
      sendInput(otherCompany, { pendingInviteId: 'nope' }),
    ];
    for (const input of cases) {
      expect(await proposalContactSendsRepository.sendToContact(input, NOW)).toEqual({
        outcome: 'invite_gone',
      });
      expect(await liveLinks(input.relationshipId)).toEqual([]);
    }
    expect((await inviteRow(otherCompany.inviteId))?.sendCount).toBe(0);
  });
});

describe('proposalContactSendsRepository.sendToContact — the contact joins', () => {
  it('the issued invite is acceptable and makes the contact the company owner', async () => {
    const seeded = await seed();
    const sent = await proposalContactSendsRepository.sendToContact(sendInput(seeded), NOW);
    if (sent.outcome !== 'sent') throw new Error('expected sent');
    const contact = await userFactory({ email: seeded.email });

    const joined = await partyInvitesRepository.acceptForCompany(
      { inviteId: sent.inviteId, userId: contact.id, email: seeded.email },
      new Date(NOW.getTime() + DAY_MS)
    );

    if (joined.outcome !== 'joined') throw new Error(`expected joined, got ${joined.outcome}`);
    const [membership] = await db
      .select()
      .from(companyMembers)
      .where(
        and(eq(companyMembers.companyId, seeded.companyId), eq(companyMembers.userId, contact.id))
      );
    expect(membership?.role).toBe('owner');
  });
});
