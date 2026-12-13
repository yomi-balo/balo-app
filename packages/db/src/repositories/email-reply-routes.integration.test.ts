import { describe, it, expect } from 'vitest';
import { randomBytes } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { db } from '../client';
import { emailReplyRoutes, projectRequests, proposalShareLinks, users } from '../schema';
import {
  projectRequestFactory,
  proposalShareLinkFactory,
  requestExpertRelationshipFactory,
  userFactory,
} from '../test/factories';
import { expectConstraintViolation } from '../test/helpers/expect-check-violation';
import { emailReplyRoutesRepository } from './email-reply-routes';

/**
 * BAL-697 — `email_reply_routes`, the per-send Reply-To route of a contact proposal email.
 *
 * What this suite holds beyond the happy paths: a route resolves whatever state its contact
 * link is in (routes outlive links), and stops resolving only when the route itself or its
 * request is deleted.
 */

const CONTACT_EMAIL = 'dana@northwind.example';

function tokenHash(): string {
  return randomBytes(32).toString('hex');
}

/** A request with a Balo owner, a relationship and a live contact link on it. */
async function seedContactLink(options: { withOwner?: boolean } = {}) {
  const owner = await userFactory({ platformRole: 'admin' });
  const request = await projectRequestFactory({
    title: 'Service Cloud rollout',
    baloOwnerUserId: options.withOwner === false ? null : owner.id,
  });
  const relationship = await requestExpertRelationshipFactory({
    projectRequestId: request.id,
    values: { status: 'proposal_submitted' },
  });
  const { link } = await proposalShareLinkFactory({
    relationship,
    createdByUserId: owner.id,
    contact: {},
    values: { recipientEmail: CONTACT_EMAIL },
  });
  return { owner, request, link };
}

async function rawRoute(id: string) {
  const [row] = await db.select().from(emailReplyRoutes).where(eq(emailReplyRoutes.id, id));
  return row;
}

describe('emailReplyRoutesRepository.create', () => {
  it('inserts a route carrying the request, the link, the sender and the hash', async () => {
    const { owner, request, link } = await seedContactLink();
    const hash = tokenHash();

    const { id } = await emailReplyRoutesRepository.create({
      projectRequestId: request.id,
      proposalShareLinkId: link.id,
      createdByUserId: owner.id,
      tokenHash: hash,
    });

    const row = await rawRoute(id);
    expect(row).toMatchObject({
      projectRequestId: request.id,
      proposalShareLinkId: link.id,
      createdByUserId: owner.id,
      tokenHash: hash,
      deletedAt: null,
    });
  });

  it('accepts a null sender (the contact refresh path has no staff session)', async () => {
    const { request, link } = await seedContactLink();

    const { id } = await emailReplyRoutesRepository.create({
      projectRequestId: request.id,
      proposalShareLinkId: link.id,
      createdByUserId: null,
      tokenHash: tokenHash(),
    });

    expect((await rawRoute(id))?.createdByUserId).toBeNull();
  });

  it('mints a separate route per send for the same link', async () => {
    const { owner, request, link } = await seedContactLink();
    const base = {
      projectRequestId: request.id,
      proposalShareLinkId: link.id,
      createdByUserId: owner.id,
    };

    const first = await emailReplyRoutesRepository.create({ ...base, tokenHash: tokenHash() });
    const second = await emailReplyRoutesRepository.create({ ...base, tokenHash: tokenHash() });

    expect(first.id).not.toBe(second.id);
  });

  it('rejects a second route with the same token hash (23505 on the non-partial unique index)', async () => {
    const { owner, request, link } = await seedContactLink();
    const hash = tokenHash();
    await emailReplyRoutesRepository.create({
      projectRequestId: request.id,
      proposalShareLinkId: link.id,
      createdByUserId: owner.id,
      tokenHash: hash,
    });

    await expectConstraintViolation(
      '23505',
      (tx) =>
        tx.insert(emailReplyRoutes).values({
          projectRequestId: request.id,
          proposalShareLinkId: link.id,
          createdByUserId: null,
          tokenHash: hash,
        }),
      'email_reply_routes_token_hash_idx'
    );
  });

  it('clears the sender when that user is deleted (ON DELETE SET NULL)', async () => {
    const { request, link } = await seedContactLink();
    const sender = await userFactory({ platformRole: 'admin' });
    const { id } = await emailReplyRoutesRepository.create({
      projectRequestId: request.id,
      proposalShareLinkId: link.id,
      createdByUserId: sender.id,
      tokenHash: tokenHash(),
    });

    await db.delete(users).where(eq(users.id, sender.id));

    expect((await rawRoute(id))?.createdByUserId).toBeNull();
  });
});

describe('emailReplyRoutesRepository.resolveByTokenHash', () => {
  it('resolves a live route to its request, company, owner, title and contact address', async () => {
    const { owner, request, link } = await seedContactLink();
    const hash = tokenHash();
    const { id } = await emailReplyRoutesRepository.create({
      projectRequestId: request.id,
      proposalShareLinkId: link.id,
      createdByUserId: owner.id,
      tokenHash: hash,
    });

    await expect(emailReplyRoutesRepository.resolveByTokenHash(hash)).resolves.toEqual({
      routeId: id,
      projectRequestId: request.id,
      companyId: request.companyId,
      baloOwner: { userId: owner.id, platformRole: 'admin', platformCapabilities: null },
      requestTitle: 'Service Cloud rollout',
      contactEmail: CONTACT_EMAIL,
    });
  });

  it('answers a null owner for an unassigned request', async () => {
    const { request, link } = await seedContactLink({ withOwner: false });
    const hash = tokenHash();
    await emailReplyRoutesRepository.create({
      projectRequestId: request.id,
      proposalShareLinkId: link.id,
      createdByUserId: null,
      tokenHash: hash,
    });

    const resolved = await emailReplyRoutesRepository.resolveByTokenHash(hash);
    expect(resolved?.baloOwner).toBeNull();
  });

  it('answers a null owner when the owner is soft-deleted', async () => {
    const { owner, request, link } = await seedContactLink();
    const hash = tokenHash();
    await emailReplyRoutesRepository.create({
      projectRequestId: request.id,
      proposalShareLinkId: link.id,
      createdByUserId: owner.id,
      tokenHash: hash,
    });
    await db.update(users).set({ deletedAt: new Date() }).where(eq(users.id, owner.id));

    const resolved = await emailReplyRoutesRepository.resolveByTokenHash(hash);
    expect(resolved?.routeId).toBeDefined();
    expect(resolved?.baloOwner).toBeNull();
  });

  it('returns the live owner role and capability override without interpreting them', async () => {
    const { owner, request, link } = await seedContactLink();
    const hash = tokenHash();
    await emailReplyRoutesRepository.create({
      projectRequestId: request.id,
      proposalShareLinkId: link.id,
      createdByUserId: owner.id,
      tokenHash: hash,
    });
    await db
      .update(users)
      .set({ platformRole: 'super_admin', platformCapabilities: ['send_proposal_to_client'] })
      .where(eq(users.id, owner.id));

    const resolved = await emailReplyRoutesRepository.resolveByTokenHash(hash);
    expect(resolved?.baloOwner).toEqual({
      userId: owner.id,
      platformRole: 'super_admin',
      platformCapabilities: ['send_proposal_to_client'],
    });
  });

  it('returns a demoted owner with the role it now holds, leaving the decision to the caller', async () => {
    const { owner, request, link } = await seedContactLink();
    const hash = tokenHash();
    await emailReplyRoutesRepository.create({
      projectRequestId: request.id,
      proposalShareLinkId: link.id,
      createdByUserId: owner.id,
      tokenHash: hash,
    });
    await db.update(users).set({ platformRole: 'user' }).where(eq(users.id, owner.id));

    const resolved = await emailReplyRoutesRepository.resolveByTokenHash(hash);
    expect(resolved?.baloOwner).toEqual({
      userId: owner.id,
      platformRole: 'user',
      platformCapabilities: null,
    });
  });

  it('returns undefined for an unknown hash', async () => {
    await expect(emailReplyRoutesRepository.resolveByTokenHash(tokenHash())).resolves.toBe(
      undefined
    );
  });

  it('still resolves after the link is revoked, expired and soft-deleted (routes outlive links)', async () => {
    const { owner, request, link } = await seedContactLink();
    const hash = tokenHash();
    const { id } = await emailReplyRoutesRepository.create({
      projectRequestId: request.id,
      proposalShareLinkId: link.id,
      createdByUserId: owner.id,
      tokenHash: hash,
    });
    const past = new Date('2026-01-01T00:00:00Z');
    await db
      .update(proposalShareLinks)
      .set({ revokedAt: past, revokedByUserId: owner.id, expiresAt: past, deletedAt: past })
      .where(eq(proposalShareLinks.id, link.id));

    const resolved = await emailReplyRoutesRepository.resolveByTokenHash(hash);
    expect(resolved?.routeId).toBe(id);
    expect(resolved?.contactEmail).toBe(CONTACT_EMAIL);
  });

  it('still resolves on a closed request', async () => {
    const { owner, request, link } = await seedContactLink();
    const hash = tokenHash();
    await emailReplyRoutesRepository.create({
      projectRequestId: request.id,
      proposalShareLinkId: link.id,
      createdByUserId: owner.id,
      tokenHash: hash,
    });
    await db
      .update(projectRequests)
      .set({ closedAt: new Date(), closedByUserId: owner.id, closeReason: 'withdrawn' })
      .where(eq(projectRequests.id, request.id));

    await expect(emailReplyRoutesRepository.resolveByTokenHash(hash)).resolves.toMatchObject({
      projectRequestId: request.id,
    });
  });

  it('returns undefined for a soft-deleted route', async () => {
    const { owner, request, link } = await seedContactLink();
    const hash = tokenHash();
    const { id } = await emailReplyRoutesRepository.create({
      projectRequestId: request.id,
      proposalShareLinkId: link.id,
      createdByUserId: owner.id,
      tokenHash: hash,
    });
    await db
      .update(emailReplyRoutes)
      .set({ deletedAt: new Date() })
      .where(eq(emailReplyRoutes.id, id));

    await expect(emailReplyRoutesRepository.resolveByTokenHash(hash)).resolves.toBe(undefined);
  });

  it('returns undefined when the request is soft-deleted', async () => {
    const { owner, request, link } = await seedContactLink();
    const hash = tokenHash();
    await emailReplyRoutesRepository.create({
      projectRequestId: request.id,
      proposalShareLinkId: link.id,
      createdByUserId: owner.id,
      tokenHash: hash,
    });
    await db
      .update(projectRequests)
      .set({ deletedAt: new Date() })
      .where(eq(projectRequests.id, request.id));

    await expect(emailReplyRoutesRepository.resolveByTokenHash(hash)).resolves.toBe(undefined);
  });
});
