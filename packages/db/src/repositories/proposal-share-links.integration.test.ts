import { describe, it, expect } from 'vitest';
import { randomBytes, randomUUID } from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import { db } from '../client';
import {
  auditEvents,
  partyInvites,
  projectRequests,
  proposals,
  proposalShareLinks,
  requestExpertRelationships,
} from '../schema';
import type { AuditEvent } from '../schema';
import {
  companyFactory,
  userFactory,
  projectRequestFactory,
  proposalFactory,
  requestExpertRelationshipFactory,
  proposalShareLinkFactory,
} from '../test/factories';
import { expectConstraintViolation } from '../test/helpers/expect-check-violation';
import { insertUnsentCompanyInviteInTx } from './party-invites';
import { proposalShareLinksRepository, revokeLiveForRelationshipTx } from './proposal-share-links';

const tokenHash = (): string => randomBytes(32).toString('hex');

/** All audit rows for one share-link entity id (append-only ledger). */
async function auditRowsFor(entityId: string): Promise<AuditEvent[]> {
  return db
    .select()
    .from(auditEvents)
    .where(
      and(eq(auditEvents.entityType, 'proposal_share_link'), eq(auditEvents.entityId, entityId))
    );
}

describe('proposalShareLinksRepository.create', () => {
  it('inserts a fresh link and records exactly one .created audit row', async () => {
    const rel = await requestExpertRelationshipFactory({
      values: { status: 'proposal_submitted' },
    });
    const sharer = await userFactory();

    const { link, revokedPriorId } = await proposalShareLinksRepository.create({
      relationshipId: rel.relationship.id,
      recipientEmail: 'colleague@example.com',
      tokenHash: tokenHash(),
      note: 'Take a look at this proposal',
      createdByUserId: sharer.id,
    });

    expect(revokedPriorId).toBeNull();
    expect(link.id).toBeDefined();
    expect(link.relationshipId).toBe(rel.relationship.id);
    expect(link.recipientEmail).toBe('colleague@example.com');
    expect(link.note).toBe('Take a look at this proposal');
    expect(link.createdByUserId).toBe(sharer.id);
    expect(link.revokedAt).toBeNull();
    expect(link.revokedByUserId).toBeNull();
    expect(link.accessCount).toBe(0);
    expect(link.lastAccessedAt).toBeNull();
    // DB interval default → ~30 days out.
    expect(link.expiresAt).toBeInstanceOf(Date);
    expect(link.expiresAt.getTime()).toBeGreaterThan(Date.now());

    const audits = await auditRowsFor(link.id);
    expect(audits).toHaveLength(1);
    expect(audits[0]?.action).toBe('proposal_share_link.created');
    expect(audits[0]?.actorUserId).toBe(sharer.id);
  });

  it('honours an explicit expiresAt override', async () => {
    const rel = await requestExpertRelationshipFactory({
      values: { status: 'proposal_submitted' },
    });
    const sharer = await userFactory();
    const expiresAt = new Date(Date.now() + 3 * 24 * 60 * 60 * 1000);

    const { link } = await proposalShareLinksRepository.create({
      relationshipId: rel.relationship.id,
      recipientEmail: 'colleague@example.com',
      tokenHash: tokenHash(),
      note: null,
      createdByUserId: sharer.id,
      expiresAt,
    });

    expect(link.expiresAt.getTime()).toBeCloseTo(expiresAt.getTime(), -3);
  });

  it('reshare: revokes the prior live link and records BOTH .revoked (superseded) + .created in one tx, no partial-unique collision', async () => {
    const rel = await requestExpertRelationshipFactory({
      values: { status: 'proposal_submitted' },
    });
    const sharer = await userFactory();

    const first = await proposalShareLinksRepository.create({
      relationshipId: rel.relationship.id,
      recipientEmail: 'colleague@example.com',
      tokenHash: tokenHash(),
      note: null,
      createdByUserId: sharer.id,
    });

    // Same (relationship, recipient) — mixed case to prove lower() matching.
    const second = await proposalShareLinksRepository.create({
      relationshipId: rel.relationship.id,
      recipientEmail: 'Colleague@Example.com',
      tokenHash: tokenHash(),
      note: null,
      createdByUserId: sharer.id,
    });

    expect(second.revokedPriorId).toBe(first.link.id);
    expect(second.link.id).not.toBe(first.link.id);

    // The prior link is now revoked.
    const [prior] = await db
      .select()
      .from(proposalShareLinks)
      .where(eq(proposalShareLinks.id, first.link.id));
    expect(prior?.revokedAt).toBeInstanceOf(Date);
    expect(prior?.revokedByUserId).toBe(sharer.id);

    // Prior entity has both a .created (from first mint) and a .revoked (superseded).
    const priorAudits = await auditRowsFor(first.link.id);
    const priorActions = priorAudits.map((a) => a.action).sort();
    expect(priorActions).toEqual(['proposal_share_link.created', 'proposal_share_link.revoked']);
    const revokedRow = priorAudits.find((a) => a.action === 'proposal_share_link.revoked');
    expect(revokedRow?.metadata).toMatchObject({ reason: 'superseded_by_reshare' });

    // The new link has just its .created row.
    const newAudits = await auditRowsFor(second.link.id);
    expect(newAudits.map((a) => a.action)).toEqual(['proposal_share_link.created']);

    // Exactly one LIVE link for the relationship (the new one).
    const live = await proposalShareLinksRepository.listActiveByRelationship(rel.relationship.id, {
      includeContactLinks: true,
    });
    expect(live).toHaveLength(1);
    expect(live[0]?.id).toBe(second.link.id);
  });
});

describe('proposalShareLinksRepository.findLiveByTokenHash', () => {
  it('returns a live link', async () => {
    const hash = tokenHash();
    const { link } = await proposalShareLinkFactory({ values: { tokenHash: hash } });

    const found = await proposalShareLinksRepository.findLiveByTokenHash(hash);
    expect(found?.id).toBe(link.id);
  });

  it('returns undefined for a wrong token hash', async () => {
    await proposalShareLinkFactory();
    const found = await proposalShareLinksRepository.findLiveByTokenHash(tokenHash());
    expect(found).toBeUndefined();
  });

  it('returns undefined for an expired link', async () => {
    const hash = tokenHash();
    await proposalShareLinkFactory({
      values: { tokenHash: hash, expiresAt: new Date(Date.now() - 60_000) },
    });
    const found = await proposalShareLinksRepository.findLiveByTokenHash(hash);
    expect(found).toBeUndefined();
  });

  it('returns undefined for a revoked link', async () => {
    const hash = tokenHash();
    await proposalShareLinkFactory({ values: { tokenHash: hash, revokedAt: new Date() } });
    const found = await proposalShareLinksRepository.findLiveByTokenHash(hash);
    expect(found).toBeUndefined();
  });

  it('returns undefined for a soft-deleted link', async () => {
    const hash = tokenHash();
    await proposalShareLinkFactory({ values: { tokenHash: hash, deletedAt: new Date() } });
    const found = await proposalShareLinksRepository.findLiveByTokenHash(hash);
    expect(found).toBeUndefined();
  });
});

describe('proposalShareLinksRepository.recordAccess', () => {
  it('increments access_count and stamps last_accessed_at', async () => {
    const { link } = await proposalShareLinkFactory();
    expect(link.accessCount).toBe(0);
    expect(link.lastAccessedAt).toBeNull();

    await proposalShareLinksRepository.recordAccess(link.id);
    await proposalShareLinksRepository.recordAccess(link.id);

    const [after] = await db
      .select()
      .from(proposalShareLinks)
      .where(eq(proposalShareLinks.id, link.id));
    expect(after?.accessCount).toBe(2);
    expect(after?.lastAccessedAt).toBeInstanceOf(Date);
  });

  it('returns the new access_count — 1 on the first open, then 2', async () => {
    const { link } = await proposalShareLinkFactory({ contact: {} });

    expect(await proposalShareLinksRepository.recordAccess(link.id)).toBe(1);
    expect(await proposalShareLinksRepository.recordAccess(link.id)).toBe(2);
  });

  it('returns undefined for an unknown id', async () => {
    expect(await proposalShareLinksRepository.recordAccess(randomUUID())).toBeUndefined();
  });
});

describe('proposalShareLinksRepository.findLiveContactLink', () => {
  it('returns the live contact link with its contact columns, ignoring colleague links', async () => {
    const rel = await requestExpertRelationshipFactory({
      values: { status: 'proposal_submitted' },
    });
    await proposalShareLinkFactory({ relationship: rel, values: { tokenHash: tokenHash() } });
    const contact = await proposalShareLinkFactory({
      relationship: rel,
      contact: { recipientFirstName: 'Dana', pdfAttached: false, noteHtml: '<p>Hi</p>' },
      values: { recipientEmail: 'dana@northwind.example', tokenHash: tokenHash() },
    });

    const found = await proposalShareLinksRepository.findLiveContactLink(rel.relationship.id);

    expect(found).toMatchObject({
      id: contact.link.id,
      isContactLink: true,
      recipientFirstName: 'Dana',
      pdfAttached: false,
      noteHtml: '<p>Hi</p>',
      note: null,
    });
  });

  it('returns an expired contact link (live means not revoked and not deleted)', async () => {
    const { link, relationshipId } = await proposalShareLinkFactory({
      contact: {},
      values: { expiresAt: new Date(Date.now() - 60_000) },
    });

    expect((await proposalShareLinksRepository.findLiveContactLink(relationshipId))?.id).toBe(
      link.id
    );
  });

  it('is undefined with only a revoked or soft-deleted contact link, or only colleague links', async () => {
    const rel = await requestExpertRelationshipFactory({
      values: { status: 'proposal_submitted' },
    });
    await proposalShareLinkFactory({ relationship: rel, values: { tokenHash: tokenHash() } });
    await proposalShareLinkFactory({
      relationship: rel,
      contact: {},
      values: {
        recipientEmail: 'a@northwind.example',
        tokenHash: tokenHash(),
        revokedAt: new Date(),
      },
    });
    await proposalShareLinkFactory({
      relationship: rel,
      contact: {},
      values: {
        recipientEmail: 'b@northwind.example',
        tokenHash: tokenHash(),
        deletedAt: new Date(),
      },
    });

    expect(
      await proposalShareLinksRepository.findLiveContactLink(rel.relationship.id)
    ).toBeUndefined();
  });
});

describe('proposalShareLinksRepository.findRefreshableContactLink', () => {
  const NOW = new Date();
  const PAST = new Date(NOW.getTime() - 60_000);
  const FUTURE = new Date(NOW.getTime() + 24 * 60 * 60 * 1000);

  it('finds an expired, unrevoked contact link with the facts the refresh needs', async () => {
    const sender = await userFactory({ platformRole: 'admin' });
    const { link, relationshipId } = await proposalShareLinkFactory({
      createdByUserId: sender.id,
      contact: { recipientFirstName: 'Dana', pdfAttached: true },
      values: { recipientEmail: 'dana@northwind.example', expiresAt: PAST },
    });

    const found = await proposalShareLinksRepository.findRefreshableContactLink(
      link.tokenHash,
      NOW
    );

    expect(found).toEqual({
      presentedLinkId: link.id,
      relationshipId,
      recipientEmail: 'dana@northwind.example',
      recipientFirstName: 'Dana',
      createdByUserId: sender.id,
      pdfAttached: true,
    });
  });

  it.each([
    ['handed over to a teammate', { handedOverAt: PAST }],
    ['soft-deleted', { deletedAt: PAST }],
  ] as const)(
    'is undefined for an otherwise refreshable link once its relationship is %s',
    async (_label, retired) => {
      const { link, relationshipId } = await proposalShareLinkFactory({
        contact: {},
        values: { expiresAt: PAST },
      });
      expect(
        (await proposalShareLinksRepository.findRefreshableContactLink(link.tokenHash, NOW))
          ?.presentedLinkId
      ).toBe(link.id);

      await db
        .update(requestExpertRelationships)
        .set(retired)
        .where(eq(requestExpertRelationships.id, relationshipId));

      expect(
        await proposalShareLinksRepository.findRefreshableContactLink(link.tokenHash, NOW)
      ).toBeUndefined();
    }
  );

  it('judges expiry at the injected now, not the database clock', async () => {
    const { link } = await proposalShareLinkFactory({ contact: {}, values: { expiresAt: FUTURE } });
    const later = new Date(FUTURE.getTime() + 1000);

    expect(await proposalShareLinksRepository.findRefreshableContactLink(link.tokenHash, NOW)).toBe(
      undefined
    );
    expect(
      (await proposalShareLinksRepository.findRefreshableContactLink(link.tokenHash, later))
        ?.presentedLinkId
    ).toBe(link.id);
  });

  it('finds a revoked link whose live contact link was refreshed from it', async () => {
    const rel = await requestExpertRelationshipFactory({
      values: { status: 'proposal_submitted' },
    });
    const presented = await proposalShareLinkFactory({
      relationship: rel,
      contact: {},
      values: { tokenHash: tokenHash(), expiresAt: PAST, revokedAt: PAST },
    });
    await proposalShareLinkFactory({
      relationship: rel,
      contact: {},
      values: { tokenHash: tokenHash(), refreshedFromLinkId: presented.link.id },
    });

    const found = await proposalShareLinksRepository.findRefreshableContactLink(
      presented.link.tokenHash,
      NOW
    );

    expect(found?.presentedLinkId).toBe(presented.link.id);
  });

  it('is undefined for a refreshed-from link once its resend window has passed', async () => {
    const rel = await requestExpertRelationshipFactory({
      values: { status: 'proposal_submitted' },
    });
    const revokedAt = new Date(NOW.getTime() - 25 * 60 * 60 * 1000);
    const presented = await proposalShareLinkFactory({
      relationship: rel,
      contact: {},
      values: { tokenHash: tokenHash(), expiresAt: revokedAt, revokedAt },
    });
    await proposalShareLinkFactory({
      relationship: rel,
      contact: {},
      values: { tokenHash: tokenHash(), refreshedFromLinkId: presented.link.id },
    });

    expect(
      await proposalShareLinksRepository.findRefreshableContactLink(presented.link.tokenHash, NOW)
    ).toBeUndefined();
  });

  it('is undefined for a link revoked by a staff resend (its live successor has no refresh link)', async () => {
    const rel = await requestExpertRelationshipFactory({
      values: { status: 'proposal_submitted' },
    });
    const presented = await proposalShareLinkFactory({
      relationship: rel,
      contact: {},
      values: { tokenHash: tokenHash(), revokedAt: PAST },
    });
    await proposalShareLinkFactory({
      relationship: rel,
      contact: {},
      values: { tokenHash: tokenHash() },
    });

    expect(
      await proposalShareLinksRepository.findRefreshableContactLink(presented.link.tokenHash, NOW)
    ).toBeUndefined();
  });

  it('is undefined for a revoked link with no live contact link at all', async () => {
    const { link } = await proposalShareLinkFactory({
      contact: {},
      values: { expiresAt: PAST, revokedAt: PAST },
    });

    expect(
      await proposalShareLinksRepository.findRefreshableContactLink(link.tokenHash, NOW)
    ).toBeUndefined();
  });

  it('is undefined for a live, unexpired contact link', async () => {
    const { link } = await proposalShareLinkFactory({ contact: {}, values: { expiresAt: FUTURE } });

    expect(
      await proposalShareLinksRepository.findRefreshableContactLink(link.tokenHash, NOW)
    ).toBeUndefined();
  });

  it('is undefined for an expired colleague link', async () => {
    const { link } = await proposalShareLinkFactory({ values: { expiresAt: PAST } });

    expect(
      await proposalShareLinksRepository.findRefreshableContactLink(link.tokenHash, NOW)
    ).toBeUndefined();
  });

  it('is undefined for a soft-deleted contact link and for an unknown token', async () => {
    const { link } = await proposalShareLinkFactory({
      contact: {},
      values: { expiresAt: PAST, deletedAt: PAST },
    });

    expect(
      await proposalShareLinksRepository.findRefreshableContactLink(link.tokenHash, NOW)
    ).toBeUndefined();
    expect(
      await proposalShareLinksRepository.findRefreshableContactLink(tokenHash(), NOW)
    ).toBeUndefined();
  });
});

describe('proposal_share_links.refreshed_from_link_id', () => {
  it('is set null when the link it names is deleted', async () => {
    const rel = await requestExpertRelationshipFactory({
      values: { status: 'proposal_submitted' },
    });
    const parent = await proposalShareLinkFactory({
      relationship: rel,
      contact: {},
      values: { tokenHash: tokenHash(), revokedAt: new Date() },
    });
    const child = await proposalShareLinkFactory({
      relationship: rel,
      contact: {},
      values: { tokenHash: tokenHash(), refreshedFromLinkId: parent.link.id },
    });

    await db.delete(proposalShareLinks).where(eq(proposalShareLinks.id, parent.link.id));

    const [row] = await db
      .select({ refreshedFromLinkId: proposalShareLinks.refreshedFromLinkId })
      .from(proposalShareLinks)
      .where(eq(proposalShareLinks.id, child.link.id));
    expect(row?.refreshedFromLinkId).toBeNull();
  });
});

describe('proposal_share_link_contact_live_idx', () => {
  it('rejects a second live contact link on one relationship, even to another address', async () => {
    const rel = await requestExpertRelationshipFactory({
      values: { status: 'proposal_submitted' },
    });
    const first = await proposalShareLinkFactory({ relationship: rel, contact: {} });

    await expectConstraintViolation(
      '23505',
      (tx) =>
        tx.insert(proposalShareLinks).values({
          relationshipId: rel.relationship.id,
          recipientEmail: 'someone-else@northwind.example',
          tokenHash: tokenHash(),
          createdByUserId: first.createdByUserId,
          isContactLink: true,
        }),
      'proposal_share_link_contact_live_idx'
    );
  });

  it('allows a new live contact link once the prior one is revoked, and colleague links alongside', async () => {
    const rel = await requestExpertRelationshipFactory({
      values: { status: 'proposal_submitted' },
    });
    await proposalShareLinkFactory({
      relationship: rel,
      contact: {},
      values: { tokenHash: tokenHash(), revokedAt: new Date() },
    });
    await proposalShareLinkFactory({
      relationship: rel,
      contact: {},
      values: { recipientEmail: 'next@northwind.example', tokenHash: tokenHash() },
    });
    await proposalShareLinkFactory({ relationship: rel, values: { tokenHash: tokenHash() } });

    const live = await proposalShareLinksRepository.listActiveByRelationship(rel.relationship.id, {
      includeContactLinks: true,
    });
    expect(live).toHaveLength(2);
  });
});

describe('proposalShareLinksRepository.listContactUnopenedCandidates', () => {
  /**
   * A live request for a named company with a Balo owner, a relationship carrying a current
   * submitted proposal, and a staged owner invite to `email`.
   */
  async function seedContactWait(email = `dana-${randomUUID().slice(0, 8)}@northwind.example`) {
    const company = await companyFactory({ name: 'Northwind Industrial' });
    const owner = await userFactory({ platformRole: 'admin' });
    const request = await projectRequestFactory({
      companyId: company.id,
      title: 'Quote-to-cash rollout',
      baloOwnerUserId: owner.id,
    });
    const rel = await requestExpertRelationshipFactory({
      projectRequestId: request.id,
      expertProfileId: request.expertProfileId ?? undefined,
      values: { status: 'proposal_submitted' },
    });
    await proposalFactory({ relationship: rel });
    const invite = await insertUnsentCompanyInviteInTx(
      db,
      {
        companyId: company.id,
        email,
        firstName: 'Dana',
        lastName: 'Lee',
        jobTitle: null,
        grantsRole: 'owner',
        invitedByUserId: owner.id,
      },
      new Date()
    );
    return { company, owner, request, rel, email, inviteId: invite.inviteId };
  }

  it('returns a live, unopened, unexpired contact link with its reminder facts', async () => {
    const seeded = await seedContactWait();
    const { link } = await proposalShareLinkFactory({
      relationship: seeded.rel,
      contact: { recipientFirstName: 'Dana', pdfAttached: true },
      values: { recipientEmail: seeded.email },
    });

    const rows = await proposalShareLinksRepository.listContactUnopenedCandidates({
      relationshipIds: [seeded.rel.relationship.id],
    });

    expect(rows).toEqual([
      {
        linkId: link.id,
        relationshipId: seeded.rel.relationship.id,
        projectRequestId: seeded.request.id,
        companyId: seeded.company.id,
        proposalTitle: 'Quote-to-cash rollout',
        contactFirstName: 'Dana',
        pdfAttached: true,
        accessCount: 0,
        expiresAt: link.expiresAt,
        linkCreatedAt: link.createdAt,
        proposalStatus: 'submitted',
        baloOwnerUserId: seeded.owner.id,
        ownerInvitePending: true,
      },
    ]);
  });

  it('reads ownerInvitePending false once the owner invite is accepted, cancelled or to another address', async () => {
    const accepted = await seedContactWait();
    await proposalShareLinkFactory({
      relationship: accepted.rel,
      contact: {},
      values: { recipientEmail: accepted.email },
    });
    await db
      .update(partyInvites)
      .set({ acceptedAt: new Date(), acceptedByUserId: accepted.owner.id })
      .where(eq(partyInvites.id, accepted.inviteId));

    const cancelled = await seedContactWait();
    await proposalShareLinkFactory({
      relationship: cancelled.rel,
      contact: {},
      values: { recipientEmail: cancelled.email },
    });
    await db
      .update(partyInvites)
      .set({ deletedAt: new Date() })
      .where(eq(partyInvites.id, cancelled.inviteId));

    const elsewhere = await seedContactWait();
    await proposalShareLinkFactory({
      relationship: elsewhere.rel,
      contact: {},
      values: { recipientEmail: 'someone-else@northwind.example' },
    });

    const rows = await proposalShareLinksRepository.listContactUnopenedCandidates({
      relationshipIds: [
        accepted.rel.relationship.id,
        cancelled.rel.relationship.id,
        elsewhere.rel.relationship.id,
      ],
    });

    expect(rows).toHaveLength(3);
    expect(rows.every((row) => !row.ownerInvitePending)).toBe(true);
  });

  it('reads ownerInvitePending false for a member (non-owner) invite to the address', async () => {
    const seeded = await seedContactWait();
    await db
      .update(partyInvites)
      .set({ grantsRole: null })
      .where(eq(partyInvites.id, seeded.inviteId));
    await proposalShareLinkFactory({
      relationship: seeded.rel,
      contact: {},
      values: { recipientEmail: seeded.email },
    });

    const [row] = await proposalShareLinksRepository.listContactUnopenedCandidates({
      relationshipIds: [seeded.rel.relationship.id],
    });

    expect(row?.ownerInvitePending).toBe(false);
  });

  it('reports the current proposal status, and null with no live current proposal', async () => {
    const seeded = await seedContactWait();
    await proposalShareLinkFactory({
      relationship: seeded.rel,
      contact: {},
      values: { recipientEmail: seeded.email },
    });
    await db
      .update(proposals)
      .set({ status: 'accepted' })
      .where(eq(proposals.relationshipId, seeded.rel.relationship.id));

    const [accepted] = await proposalShareLinksRepository.listContactUnopenedCandidates({
      relationshipIds: [seeded.rel.relationship.id],
    });
    expect(accepted?.proposalStatus).toBe('accepted');

    await db
      .update(proposals)
      .set({ deletedAt: new Date() })
      .where(eq(proposals.relationshipId, seeded.rel.relationship.id));
    const [none] = await proposalShareLinksRepository.listContactUnopenedCandidates({
      relationshipIds: [seeded.rel.relationship.id],
    });
    expect(none?.proposalStatus).toBeNull();
  });

  it('excludes opened, expired, revoked, soft-deleted and colleague links', async () => {
    const seeded = await seedContactWait();
    const relId = seeded.rel.relationship.id;
    const opened = await proposalShareLinkFactory({
      relationship: seeded.rel,
      contact: {},
      values: { recipientEmail: seeded.email, tokenHash: tokenHash() },
    });
    await proposalShareLinksRepository.recordAccess(opened.link.id);
    await db
      .update(proposalShareLinks)
      .set({ revokedAt: new Date() })
      .where(eq(proposalShareLinks.id, opened.link.id));
    await proposalShareLinkFactory({
      relationship: seeded.rel,
      contact: {},
      values: {
        recipientEmail: seeded.email,
        tokenHash: tokenHash(),
        expiresAt: new Date(Date.now() - 60_000),
        revokedAt: new Date(),
      },
    });
    await proposalShareLinkFactory({
      relationship: seeded.rel,
      contact: {},
      values: { recipientEmail: seeded.email, tokenHash: tokenHash(), deletedAt: new Date() },
    });
    await proposalShareLinkFactory({
      relationship: seeded.rel,
      values: { recipientEmail: seeded.email, tokenHash: tokenHash() },
    });
    expect(
      await proposalShareLinksRepository.listContactUnopenedCandidates({ relationshipIds: [relId] })
    ).toEqual([]);

    // The one live contact link: opened, then expired, each drops it.
    const live = await proposalShareLinkFactory({
      relationship: seeded.rel,
      contact: {},
      values: { recipientEmail: 'other@northwind.example', tokenHash: tokenHash() },
    });
    expect(
      await proposalShareLinksRepository.listContactUnopenedCandidates({ relationshipIds: [relId] })
    ).toHaveLength(1);
    await proposalShareLinksRepository.recordAccess(live.link.id);
    expect(
      await proposalShareLinksRepository.listContactUnopenedCandidates({ relationshipIds: [relId] })
    ).toEqual([]);
    await db
      .update(proposalShareLinks)
      .set({ accessCount: 0, expiresAt: new Date(Date.now() - 60_000) })
      .where(eq(proposalShareLinks.id, live.link.id));
    expect(
      await proposalShareLinksRepository.listContactUnopenedCandidates({ relationshipIds: [relId] })
    ).toEqual([]);
  });

  it('excludes a link whose relationship or request is soft-deleted', async () => {
    const relGone = await seedContactWait();
    await proposalShareLinkFactory({
      relationship: relGone.rel,
      contact: {},
      values: { recipientEmail: relGone.email },
    });
    await db
      .update(requestExpertRelationships)
      .set({ deletedAt: new Date() })
      .where(eq(requestExpertRelationships.id, relGone.rel.relationship.id));

    const requestGone = await seedContactWait();
    await proposalShareLinkFactory({
      relationship: requestGone.rel,
      contact: {},
      values: { recipientEmail: requestGone.email },
    });
    await db
      .update(projectRequests)
      .set({ deletedAt: new Date() })
      .where(eq(projectRequests.id, requestGone.request.id));

    expect(
      await proposalShareLinksRepository.listContactUnopenedCandidates({
        relationshipIds: [relGone.rel.relationship.id, requestGone.rel.relationship.id],
      })
    ).toEqual([]);
  });

  it('lists every candidate unfiltered, oldest link first, and narrows to relationshipIds', async () => {
    const first = await seedContactWait();
    const second = await seedContactWait();
    const older = await proposalShareLinkFactory({
      relationship: first.rel,
      contact: {},
      values: { recipientEmail: first.email, createdAt: new Date(Date.now() - 60_000) },
    });
    const newer = await proposalShareLinkFactory({
      relationship: second.rel,
      contact: {},
      values: { recipientEmail: second.email },
    });

    const all = await proposalShareLinksRepository.listContactUnopenedCandidates();
    const ids = all.map((row) => row.linkId);
    expect(ids.indexOf(older.link.id)).toBeGreaterThanOrEqual(0);
    expect(ids.indexOf(older.link.id)).toBeLessThan(ids.indexOf(newer.link.id));

    const narrowed = await proposalShareLinksRepository.listContactUnopenedCandidates({
      relationshipIds: [second.rel.relationship.id],
    });
    expect(narrowed.map((row) => row.linkId)).toEqual([newer.link.id]);
  });

  it('returns [] for an empty or malformed relationshipIds list', async () => {
    const seeded = await seedContactWait();
    await proposalShareLinkFactory({
      relationship: seeded.rel,
      contact: {},
      values: { recipientEmail: seeded.email },
    });

    expect(
      await proposalShareLinksRepository.listContactUnopenedCandidates({ relationshipIds: [] })
    ).toEqual([]);
    expect(
      await proposalShareLinksRepository.listContactUnopenedCandidates({
        relationshipIds: ['not-a-uuid'],
      })
    ).toEqual([]);
  });
});

describe('proposalShareLinksRepository.listActiveByRelationship', () => {
  it('excludes revoked and soft-deleted links and orders newest first', async () => {
    const rel = await requestExpertRelationshipFactory({
      values: { status: 'proposal_submitted' },
    });

    const older = await proposalShareLinkFactory({
      relationship: rel,
      values: {
        recipientEmail: 'a@example.com',
        tokenHash: tokenHash(),
        createdAt: new Date(Date.now() - 60_000),
      },
    });
    const newer = await proposalShareLinkFactory({
      relationship: rel,
      values: { recipientEmail: 'b@example.com', tokenHash: tokenHash() },
    });
    // Revoked + soft-deleted rows must be excluded.
    await proposalShareLinkFactory({
      relationship: rel,
      values: { recipientEmail: 'c@example.com', tokenHash: tokenHash(), revokedAt: new Date() },
    });
    await proposalShareLinkFactory({
      relationship: rel,
      values: { recipientEmail: 'd@example.com', tokenHash: tokenHash(), deletedAt: new Date() },
    });

    const live = await proposalShareLinksRepository.listActiveByRelationship(rel.relationship.id, {
      includeContactLinks: true,
    });
    expect(live.map((l) => l.id)).toEqual([newer.link.id, older.link.id]);
  });

  it('lists the live contact link only when includeContactLinks is true', async () => {
    const rel = await requestExpertRelationshipFactory({
      values: { status: 'proposal_submitted' },
    });
    const colleague = await proposalShareLinkFactory({
      relationship: rel,
      values: { recipientEmail: 'colleague@example.com', tokenHash: tokenHash() },
    });
    const contact = await proposalShareLinkFactory({
      relationship: rel,
      contact: {},
      values: { recipientEmail: 'dana@northwind.example', tokenHash: tokenHash() },
    });

    const withContact = await proposalShareLinksRepository.listActiveByRelationship(
      rel.relationship.id,
      { includeContactLinks: true }
    );
    expect(withContact.map((l) => l.id).sort()).toEqual(
      [colleague.link.id, contact.link.id].sort()
    );

    const colleaguesOnly = await proposalShareLinksRepository.listActiveByRelationship(
      rel.relationship.id,
      { includeContactLinks: false }
    );
    expect(colleaguesOnly.map((l) => l.id)).toEqual([colleague.link.id]);
  });
});

describe('proposalShareLinksRepository.revoke', () => {
  it('revokes a live link, records one .revoked (manual) audit row, and is idempotent on the second call', async () => {
    const rel = await requestExpertRelationshipFactory({
      values: { status: 'proposal_submitted' },
    });
    const { link } = await proposalShareLinkFactory({ relationship: rel });
    const actor = await userFactory();

    const revoked = await proposalShareLinksRepository.revoke({
      id: link.id,
      actorUserId: actor.id,
    });
    expect(revoked?.id).toBe(link.id);
    expect(revoked?.revokedAt).toBeInstanceOf(Date);
    expect(revoked?.revokedByUserId).toBe(actor.id);

    const audits = await auditRowsFor(link.id);
    expect(audits).toHaveLength(1);
    expect(audits[0]?.action).toBe('proposal_share_link.revoked');
    expect(audits[0]?.actorUserId).toBe(actor.id);
    expect(audits[0]?.metadata).toMatchObject({
      reason: 'manual',
      relationshipId: rel.relationship.id,
    });

    // Second revoke is a no-op → undefined, and adds no further audit row.
    const again = await proposalShareLinksRepository.revoke({ id: link.id, actorUserId: actor.id });
    expect(again).toBeUndefined();
    expect(await auditRowsFor(link.id)).toHaveLength(1);
  });
});

describe('revokeLiveForRelationshipTx (BAL-702)', () => {
  it('revokes every live link of the relationship, contact links included, and attributes them to the actor', async () => {
    const rel = await requestExpertRelationshipFactory({
      values: { status: 'proposal_submitted' },
    });
    const actor = await userFactory();
    const plain = await proposalShareLinkFactory({ relationship: rel });
    const contact = await proposalShareLinkFactory({
      relationship: rel,
      contact: {},
      values: { recipientEmail: 'dana@example.com' },
    });

    const revoked = await db.transaction((tx) =>
      revokeLiveForRelationshipTx(tx, {
        relationshipId: rel.relationship.id,
        revokedByUserId: actor.id,
      })
    );

    expect([...revoked].sort((a, b) => a.linkId.localeCompare(b.linkId))).toEqual(
      [
        {
          linkId: plain.link.id,
          recipientEmail: plain.link.recipientEmail,
          recipientFirstName: null,
          isContactLink: false,
          createdByUserId: plain.createdByUserId,
        },
        {
          linkId: contact.link.id,
          recipientEmail: 'dana@example.com',
          recipientFirstName: 'Dana',
          isContactLink: true,
          createdByUserId: contact.createdByUserId,
        },
      ].sort((a, b) => a.linkId.localeCompare(b.linkId))
    );
    const rows = await db
      .select()
      .from(proposalShareLinks)
      .where(eq(proposalShareLinks.relationshipId, rel.relationship.id));
    expect(rows.map((row) => row.id).sort()).toEqual([plain.link.id, contact.link.id].sort());
    for (const row of rows) {
      expect(row.revokedAt).not.toBeNull();
      expect(row.revokedByUserId).toBe(actor.id);
    }
  });

  it('skips an already revoked link, a soft-deleted one and another relationship', async () => {
    const rel = await requestExpertRelationshipFactory({
      values: { status: 'proposal_submitted' },
    });
    const other = await requestExpertRelationshipFactory({
      values: { status: 'proposal_submitted' },
    });
    const actor = await userFactory();
    const earlierActor = await userFactory();
    const revokedBefore = await proposalShareLinkFactory({
      relationship: rel,
      values: { revokedAt: new Date(Date.now() - 1000), revokedByUserId: earlierActor.id },
    });
    await proposalShareLinkFactory({
      relationship: rel,
      values: { deletedAt: new Date(), recipientEmail: 'gone@example.com' },
    });
    const elsewhere = await proposalShareLinkFactory({ relationship: other });

    const revoked = await db.transaction((tx) =>
      revokeLiveForRelationshipTx(tx, {
        relationshipId: rel.relationship.id,
        revokedByUserId: actor.id,
      })
    );

    expect(revoked).toEqual([]);
    const [kept] = await db
      .select()
      .from(proposalShareLinks)
      .where(eq(proposalShareLinks.id, revokedBefore.link.id));
    expect(kept?.revokedByUserId).toBe(earlierActor.id);
    const [untouched] = await db
      .select()
      .from(proposalShareLinks)
      .where(eq(proposalShareLinks.id, elsewhere.link.id));
    expect(untouched?.revokedAt).toBeNull();
  });
});
