import { describe, it, expect } from 'vitest';
import { randomUUID } from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import { db } from '../client';
import {
  auditEvents,
  conversationContexts,
  conversations,
  expertProfiles,
  projectRequests,
  requestExpertRelationships,
  users,
} from '../schema';
import {
  userFactory,
  expertDraftFactory,
  projectRequestFactory,
  requestExpertRelationshipFactory,
} from '../test/factories';
import {
  requestExpertRelationshipsRepository,
  InvalidRelationshipTransitionError,
  RequestClosedError,
} from './request-expert-relationships';
import { projectRequestsRepository } from './project-requests';
import { conversationsRepository } from './conversations';
import { expectConstraintViolation } from '../test/helpers/expect-check-violation';

describe('requestExpertRelationshipsRepository.invite', () => {
  it('creates an invited relationship row', async () => {
    const request = await projectRequestFactory({ status: 'experts_invited' });
    const admin = await userFactory({ platformRole: 'admin' });
    const expertId = request.expertProfileId;
    if (expertId === null) throw new Error('seeded request has no expert');

    const row = await requestExpertRelationshipsRepository.invite({
      projectRequestId: request.id,
      expertProfileId: expertId,
      invitedByUserId: admin.id,
    });

    expect(row).toBeDefined();
    if (row === undefined) throw new Error('expected invite to create a row');
    expect(row.id).toBeDefined();
    expect(row.projectRequestId).toBe(request.id);
    expect(row.expertProfileId).toBe(expertId);
    expect(row.invitedByUserId).toBe(admin.id);
    expect(row.status).toBe('invited'); // default
    expect(row.invitedAt).toBeInstanceOf(Date);
    expect(row.declinedAt).toBeNull();
    expect(row.proposalRequestedAt).toBeNull();
    expect(row.deletedAt).toBeNull();
  });

  it('returns undefined for a duplicate LIVE invite (idempotent skip, not a throw)', async () => {
    const { projectRequestId, expertProfileId, invitedByUserId } =
      await requestExpertRelationshipFactory();

    // The partial unique index is the ON CONFLICT arbiter → DO NOTHING → undefined.
    const dup = await requestExpertRelationshipsRepository.invite({
      projectRequestId,
      expertProfileId,
      invitedByUserId,
    });

    expect(dup).toBeUndefined();
  });

  it('re-invites a previously removed (soft-deleted) expert as a fresh live row', async () => {
    const { relationship, projectRequestId, expertProfileId, invitedByUserId } =
      await requestExpertRelationshipFactory();

    // Remove (soft-delete), then invite the same (request, expert) again.
    await requestExpertRelationshipsRepository.softDelete(relationship.id);

    const reinvited = await requestExpertRelationshipsRepository.invite({
      projectRequestId,
      expertProfileId,
      invitedByUserId,
    });

    // A fresh row, not the removed one — the soft-deleted row is outside the
    // partial unique index, so the insert no longer conflicts.
    expect(reinvited).toBeDefined();
    expect(reinvited?.id).not.toBe(relationship.id);
    expect(reinvited?.status).toBe('invited');
    expect(reinvited?.deletedAt).toBeNull();

    // Exactly one LIVE relationship for the pair (the new one).
    const live = await requestExpertRelationshipsRepository.listByRequest(projectRequestId);
    const liveForExpert = live.filter((r) => r.expertProfileId === expertProfileId);
    expect(liveForExpert).toHaveLength(1);
    expect(liveForExpert[0]?.id).toBe(reinvited?.id);
  });

  it('throws on a non-existent projectRequestId (FK)', async () => {
    const expert = await expertDraftFactory();
    const admin = await userFactory({ platformRole: 'admin' });

    await expect(
      requestExpertRelationshipsRepository.invite({
        projectRequestId: randomUUID(),
        expertProfileId: expert.id,
        invitedByUserId: admin.id,
      })
    ).rejects.toThrow();
  });

  it('throws on a non-existent expertProfileId (FK)', async () => {
    const request = await projectRequestFactory();
    const admin = await userFactory({ platformRole: 'admin' });

    await expect(
      requestExpertRelationshipsRepository.invite({
        projectRequestId: request.id,
        expertProfileId: randomUUID(),
        invitedByUserId: admin.id,
      })
    ).rejects.toThrow();
  });

  it('throws on a non-existent invitedByUserId (FK)', async () => {
    const request = await projectRequestFactory();
    const expertId = request.expertProfileId;
    if (expertId === null) throw new Error('seeded request has no expert');

    await expect(
      requestExpertRelationshipsRepository.invite({
        projectRequestId: request.id,
        expertProfileId: expertId,
        invitedByUserId: randomUUID(),
      })
    ).rejects.toThrow();
  });

  // ── BAL-424 eager conversation provisioning ──────────────────────────

  it('provisions EXACTLY ONE conversation for the new relationship', async () => {
    const request = await projectRequestFactory({ status: 'experts_invited' });
    const admin = await userFactory({ platformRole: 'admin' });
    const expertId = request.expertProfileId;
    if (expertId === null) throw new Error('seeded request has no expert');

    const row = await requestExpertRelationshipsRepository.invite({
      projectRequestId: request.id,
      expertProfileId: expertId,
      invitedByUserId: admin.id,
    });
    if (row === undefined) throw new Error('expected invite to create a row');

    const contexts = await db
      .select()
      .from(conversationContexts)
      .where(eq(conversationContexts.contextId, row.id));
    expect(contexts).toHaveLength(1);
    expect(contexts[0]?.contextType).toBe('relationship');

    const conversation = await conversationsRepository.findByContext({
      contextType: 'relationship',
      contextId: row.id,
    });
    expect(conversation?.id).toBe(contexts[0]?.conversationId);
  });

  it('provisions NOTHING on a conflicting re-invite (the idempotent skip)', async () => {
    const { projectRequestId, expertProfileId, invitedByUserId } =
      await requestExpertRelationshipFactory();

    const before = await db.select({ id: conversations.id }).from(conversations);

    const dup = await requestExpertRelationshipsRepository.invite({
      projectRequestId,
      expertProfileId,
      invitedByUserId,
    });
    expect(dup).toBeUndefined();

    const after = await db.select({ id: conversations.id }).from(conversations);
    expect(after).toHaveLength(before.length);
  });

  it('softDelete leaves the conversation LIVE (history is preserved, Q3)', async () => {
    const { relationship, conversationId } = await requestExpertRelationshipFactory();

    await requestExpertRelationshipsRepository.softDelete(relationship.id);

    const [conversation] = await db
      .select()
      .from(conversations)
      .where(eq(conversations.id, conversationId));
    expect(conversation?.deletedAt).toBeNull();

    const [context] = await db
      .select()
      .from(conversationContexts)
      .where(eq(conversationContexts.contextId, relationship.id));
    expect(context?.deletedAt).toBeNull();
  });
});

describe('requestExpertRelationshipsRepository.inviteToPropose (BAL-720)', () => {
  async function relationshipAudits(
    relationshipId: string
  ): Promise<(typeof auditEvents.$inferSelect)[]> {
    return db
      .select()
      .from(auditEvents)
      .where(
        and(
          eq(auditEvents.entityType, 'request_expert_relationship'),
          eq(auditEvents.entityId, relationshipId)
        )
      );
  }

  it('lands the row at proposal_requested in one write, with both stamps and the request rolled up', async () => {
    const request = await projectRequestFactory({ status: 'requested' });
    const admin = await userFactory({ platformRole: 'admin' });
    const expertId = request.expertProfileId;
    if (expertId === null) throw new Error('seeded request has no expert');

    const row = await requestExpertRelationshipsRepository.inviteToPropose({
      projectRequestId: request.id,
      expertProfileId: expertId,
      invitedByUserId: admin.id,
    });
    if (row === undefined) throw new Error('expected inviteToPropose to create a row');

    expect(row.status).toBe('proposal_requested');
    expect(row.openedAt).toBeInstanceOf(Date);
    expect(row.proposalRequestedAt).toBeInstanceOf(Date);
    expect(row.invitedByUserId).toBe(admin.id);

    const [after] = await db
      .select()
      .from(projectRequests)
      .where(eq(projectRequests.id, request.id));
    expect(after?.status).toBe('proposal_requested');

    const audits = await relationshipAudits(row.id);
    expect(audits.map((a) => a.action)).toEqual(['request_expert_relationship.proposal_requested']);
    expect(audits[0]?.actorUserId).toBe(admin.id);
  });

  it('provisions the relationship conversation like invite does', async () => {
    const request = await projectRequestFactory({ status: 'requested' });
    const admin = await userFactory({ platformRole: 'admin' });
    const expertId = request.expertProfileId;
    if (expertId === null) throw new Error('seeded request has no expert');

    const row = await requestExpertRelationshipsRepository.inviteToPropose({
      projectRequestId: request.id,
      expertProfileId: expertId,
      invitedByUserId: admin.id,
    });
    if (row === undefined) throw new Error('expected inviteToPropose to create a row');

    const conversation = await conversationsRepository.findByContext({
      contextType: 'relationship',
      contextId: row.id,
    });
    expect(conversation).toBeDefined();
  });

  it('returns undefined and writes nothing for a duplicate LIVE row', async () => {
    const { relationship, projectRequestId, expertProfileId, invitedByUserId } =
      await requestExpertRelationshipFactory();
    const auditsBefore = await relationshipAudits(relationship.id);

    const dup = await requestExpertRelationshipsRepository.inviteToPropose({
      projectRequestId,
      expertProfileId,
      invitedByUserId,
    });

    expect(dup).toBeUndefined();
    const [unchanged] = await db
      .select()
      .from(requestExpertRelationships)
      .where(eq(requestExpertRelationships.id, relationship.id));
    expect(unchanged?.status).toBe('invited');
    expect(await relationshipAudits(relationship.id)).toHaveLength(auditsBefore.length);
  });

  it('throws RequestClosedError on a closed request and inserts nothing', async () => {
    const request = await projectRequestFactory({ status: 'closed' });
    const admin = await userFactory({ platformRole: 'admin' });
    const expertId = request.expertProfileId;
    if (expertId === null) throw new Error('seeded request has no expert');

    await expect(
      requestExpertRelationshipsRepository.inviteToPropose({
        projectRequestId: request.id,
        expertProfileId: expertId,
        invitedByUserId: admin.id,
      })
    ).rejects.toBeInstanceOf(RequestClosedError);

    const rows = await db
      .select()
      .from(requestExpertRelationships)
      .where(eq(requestExpertRelationships.projectRequestId, request.id));
    expect(rows).toHaveLength(0);
  });

  it('is never picked up by the invitation reminder sweep', async () => {
    const request = await projectRequestFactory({ status: 'requested' });
    const admin = await userFactory({ platformRole: 'admin' });
    const expertId = request.expertProfileId;
    if (expertId === null) throw new Error('seeded request has no expert');
    const row = await requestExpertRelationshipsRepository.inviteToPropose({
      projectRequestId: request.id,
      expertProfileId: expertId,
      invitedByUserId: admin.id,
    });
    if (row === undefined) throw new Error('expected inviteToPropose to create a row');

    const candidates = await requestExpertRelationshipsRepository.listInvitationReminderCandidates({
      relationshipId: row.id,
    });
    expect(candidates).toEqual([]);
  });
});

describe('requestExpertRelationshipsRepository.findById', () => {
  it('returns a live relationship', async () => {
    const { relationship } = await requestExpertRelationshipFactory();
    const found = await requestExpertRelationshipsRepository.findById(relationship.id);
    expect(found?.id).toBe(relationship.id);
  });

  it('returns undefined for a soft-deleted relationship', async () => {
    const { relationship } = await requestExpertRelationshipFactory({
      values: { deletedAt: new Date() },
    });
    const found = await requestExpertRelationshipsRepository.findById(relationship.id);
    expect(found).toBeUndefined();
  });

  it('returns undefined for an unknown id', async () => {
    const found = await requestExpertRelationshipsRepository.findById(randomUUID());
    expect(found).toBeUndefined();
  });

  it('returns undefined for a handed-over relationship (BAL-702)', async () => {
    const { relationship } = await requestExpertRelationshipFactory({
      values: { handedOverAt: new Date() },
    });
    const found = await requestExpertRelationshipsRepository.findById(relationship.id);
    expect(found).toBeUndefined();
  });
});

describe('requestExpertRelationshipsRepository.findRetainedById (BAL-702)', () => {
  it('returns a live relationship and a handed-over one, telling them apart by handedOverAt', async () => {
    const live = await requestExpertRelationshipFactory();
    const handedOverAt = new Date();
    const handedOver = await requestExpertRelationshipFactory({ values: { handedOverAt } });

    const foundLive = await requestExpertRelationshipsRepository.findRetainedById(
      live.relationship.id
    );
    const foundHandedOver = await requestExpertRelationshipsRepository.findRetainedById(
      handedOver.relationship.id
    );

    expect(foundLive?.handedOverAt).toBeNull();
    expect(foundHandedOver?.id).toBe(handedOver.relationship.id);
    expect(foundHandedOver?.handedOverAt?.getTime()).toBe(handedOverAt.getTime());
  });

  it('returns undefined for a soft-deleted relationship and an unknown id', async () => {
    const { relationship } = await requestExpertRelationshipFactory({
      values: { deletedAt: new Date(), handedOverAt: new Date() },
    });

    expect(
      await requestExpertRelationshipsRepository.findRetainedById(relationship.id)
    ).toBeUndefined();
    expect(await requestExpertRelationshipsRepository.findRetainedById(randomUUID())).toBe(
      undefined
    );
  });
});

describe('requestExpertRelationshipsRepository.listHandedOverByRequest (BAL-702)', () => {
  it('lists only the request’s handed-over tracks, earliest handover first', async () => {
    const request = await projectRequestFactory({ status: 'experts_invited' });
    const now = Date.now();
    const later = await requestExpertRelationshipFactory({
      projectRequestId: request.id,
      values: { handedOverAt: new Date(now - 1000) },
    });
    const earlier = await requestExpertRelationshipFactory({
      projectRequestId: request.id,
      values: { handedOverAt: new Date(now - 5000) },
    });
    await requestExpertRelationshipFactory({ projectRequestId: request.id });
    await requestExpertRelationshipFactory({
      projectRequestId: request.id,
      values: { handedOverAt: new Date(now - 3000), deletedAt: new Date() },
    });
    await requestExpertRelationshipFactory({ values: { handedOverAt: new Date(now - 4000) } });

    const rows = await requestExpertRelationshipsRepository.listHandedOverByRequest(request.id);

    expect(rows.map((row) => row.id)).toEqual([earlier.relationship.id, later.relationship.id]);
  });

  it('keeps a handed-over track out of listByRequest and findByIdWithRelations', async () => {
    const request = await projectRequestFactory({ status: 'experts_invited' });
    const live = await requestExpertRelationshipFactory({ projectRequestId: request.id });
    const handedOver = await requestExpertRelationshipFactory({
      projectRequestId: request.id,
      values: { handedOverAt: new Date() },
    });

    const listed = await requestExpertRelationshipsRepository.listByRequest(request.id);
    const withRelations = await projectRequestsRepository.findByIdWithRelations(request.id);

    expect(listed.map((row) => row.id)).toEqual([live.relationship.id]);
    expect(withRelations?.relationships.map((row) => row.id)).toEqual([live.relationship.id]);
    expect(
      await requestExpertRelationshipsRepository.findRetainedById(handedOver.relationship.id)
    ).toBeDefined();
  });

  it('a handed-over track keeps its slot: re-inviting that expert to the request is a no-op', async () => {
    const request = await projectRequestFactory({ status: 'experts_invited' });
    const admin = await userFactory({ platformRole: 'admin' });
    const handedOver = await requestExpertRelationshipFactory({
      projectRequestId: request.id,
      values: { handedOverAt: new Date() },
    });

    const row = await requestExpertRelationshipsRepository.invite({
      projectRequestId: request.id,
      expertProfileId: handedOver.relationship.expertProfileId,
      invitedByUserId: admin.id,
    });

    expect(row).toBeUndefined();
    const all = await db
      .select({ id: requestExpertRelationships.id })
      .from(requestExpertRelationships)
      .where(eq(requestExpertRelationships.projectRequestId, request.id));
    expect(all.map((r) => r.id)).toEqual([handedOver.relationship.id]);
  });
});

describe('requestExpertRelationshipsRepository.softDelete', () => {
  it('sets deletedAt (and touches updatedAt) on a live relationship and returns the row', async () => {
    const { relationship } = await requestExpertRelationshipFactory();

    const removed = await requestExpertRelationshipsRepository.softDelete(relationship.id);

    expect(removed).toBeDefined();
    expect(removed?.id).toBe(relationship.id);
    expect(removed?.deletedAt).toBeInstanceOf(Date);

    // Persisted on disk (not just returned).
    const [raw] = await db
      .select()
      .from(requestExpertRelationships)
      .where(eq(requestExpertRelationships.id, relationship.id));
    expect(raw?.deletedAt).toBeInstanceOf(Date);
  });

  it('removes the relationship from listByRequest', async () => {
    const request = await projectRequestFactory({ status: 'experts_invited' });
    const live = await requestExpertRelationshipFactory({ projectRequestId: request.id });
    const toRemove = await requestExpertRelationshipFactory({ projectRequestId: request.id });

    await requestExpertRelationshipsRepository.softDelete(toRemove.relationship.id);

    const rows = await requestExpertRelationshipsRepository.listByRequest(request.id);
    const ids = rows.map((r) => r.id);
    expect(ids).toContain(live.relationship.id);
    expect(ids).not.toContain(toRemove.relationship.id);
  });

  it('removes the relationship from findByIdWithRelations', async () => {
    const request = await projectRequestFactory({ status: 'experts_invited' });
    if (request.expertProfileId === null) {
      throw new Error('expected a direct request with a target expert');
    }
    const { relationship } = await requestExpertRelationshipFactory({
      projectRequestId: request.id,
      expertProfileId: request.expertProfileId,
    });

    await requestExpertRelationshipsRepository.softDelete(relationship.id);

    const found = await projectRequestsRepository.findByIdWithRelations(request.id);
    expect(found?.relationships).toHaveLength(0);
  });

  it('is idempotent — re-removing an already-removed row returns undefined', async () => {
    const { relationship } = await requestExpertRelationshipFactory({
      values: { deletedAt: new Date() },
    });

    const removed = await requestExpertRelationshipsRepository.softDelete(relationship.id);

    expect(removed).toBeUndefined();
  });

  it('returns undefined for an unknown id', async () => {
    const removed = await requestExpertRelationshipsRepository.softDelete(randomUUID());

    expect(removed).toBeUndefined();
  });
});

describe('requestExpertRelationshipsRepository.listByRequest', () => {
  it('lists live relationships for a request, newest-invited first, excluding soft-deleted', async () => {
    const request = await projectRequestFactory({ status: 'experts_invited' });

    // Two live experts + one soft-deleted, all under the same request.
    const first = await requestExpertRelationshipFactory({ projectRequestId: request.id });
    const second = await requestExpertRelationshipFactory({ projectRequestId: request.id });
    const deleted = await requestExpertRelationshipFactory({
      projectRequestId: request.id,
      values: { deletedAt: new Date() },
    });

    const rows = await requestExpertRelationshipsRepository.listByRequest(request.id);
    const ids = rows.map((r) => r.id);

    expect(ids).toContain(first.relationship.id);
    expect(ids).toContain(second.relationship.id);
    expect(ids).not.toContain(deleted.relationship.id);
    // Ordering: descending invitedAt — every row's invitedAt >= the next.
    for (let i = 1; i < rows.length; i++) {
      expect(rows[i - 1]!.invitedAt.getTime()).toBeGreaterThanOrEqual(rows[i]!.invitedAt.getTime());
    }
  });
});

describe('requestExpertRelationshipsRepository.stampAvailabilityShared', () => {
  it('first share stamps the column and reports previousSharedAt: null', async () => {
    const { relationship } = await requestExpertRelationshipFactory();
    expect(relationship.availabilitySharedAt).toBeNull(); // every pre-BAL-283 row

    const result = await requestExpertRelationshipsRepository.stampAvailabilityShared(
      relationship.id
    );

    expect(result).toBeDefined();
    // `null` is what the caller turns into `isReshare: false` AND what the notification
    // rule's 24h window reads as "first share, always deliver".
    expect(result?.previousSharedAt).toBeNull();
    expect(result?.sharedAt).toBeInstanceOf(Date);

    // Persisted on disk (not just returned), and equal to the returned instant — the caller
    // puts `sharedAt` in a payload and in the BullMQ correlationId, so a later read of this
    // row must agree with it.
    const reloaded = await requestExpertRelationshipsRepository.findById(relationship.id);
    expect(reloaded?.availabilitySharedAt?.getTime()).toBe(result?.sharedAt.getTime());
  });

  it('re-share returns the PRIOR instant and advances the column', async () => {
    const { relationship } = await requestExpertRelationshipFactory();

    const first = await requestExpertRelationshipsRepository.stampAvailabilityShared(
      relationship.id
    );
    const second = await requestExpertRelationshipsRepository.stampAvailabilityShared(
      relationship.id
    );

    // ⚠ THE WHOLE POINT OF THE METHOD. The previous instant is the ONLY input to the flat 24h
    // re-notify window — the notification engine has no cooldown primitive and no last-sent
    // store, so if this were lost the throttle could not be built at all.
    expect(second?.previousSharedAt?.getTime()).toBe(first?.sharedAt.getTime());
    expect(second?.sharedAt.getTime()).toBeGreaterThanOrEqual(first?.sharedAt.getTime() ?? 0);

    const reloaded = await requestExpertRelationshipsRepository.findById(relationship.id);
    expect(reloaded?.availabilitySharedAt?.getTime()).toBe(second?.sharedAt.getTime());
  });

  it('touches updatedAt but NOT status, declinedAt or proposalRequestedAt', async () => {
    // Sharing availability is not a lifecycle event: the relationship stays exactly where it
    // was, and there is no request-level rollup to re-derive.
    const { relationship } = await requestExpertRelationshipFactory({
      values: { status: 'eoi_submitted' },
    });

    await requestExpertRelationshipsRepository.stampAvailabilityShared(relationship.id);

    const [raw] = await db
      .select()
      .from(requestExpertRelationships)
      .where(eq(requestExpertRelationships.id, relationship.id));
    expect(raw?.status).toBe('eoi_submitted');
    expect(raw?.declinedAt).toBeNull();
    expect(raw?.proposalRequestedAt).toBeNull();
    expect(raw?.updatedAt.getTime()).toBeGreaterThanOrEqual(relationship.updatedAt.getTime());
  });

  it("surfaces on findByIdWithRelations — the render path reads it (BAL-283's widened column)", async () => {
    const request = await projectRequestFactory({ status: 'experts_invited' });
    if (request.expertProfileId === null) {
      throw new Error('expected a direct request with a target expert');
    }
    const { relationship } = await requestExpertRelationshipFactory({
      projectRequestId: request.id,
      expertProfileId: request.expertProfileId,
    });

    const stamped = await requestExpertRelationshipsRepository.stampAvailabilityShared(
      relationship.id
    );

    const found = await projectRequestsRepository.findByIdWithRelations(request.id);
    const [projected] = found?.relationships ?? [];
    expect(projected?.availabilitySharedAt?.getTime()).toBe(stamped?.sharedAt.getTime());
    // ⚠ BAL-540 widened this projection FURTHER, deliberately: `declinedAt` / `declineReason` /
    // `declinedByUserId` now DO surface here too — the closed-request track list
    // (`closed-request-view.ts`'s `deriveClosedTracks`) is a genuine THIRD render-path
    // consumer (picking each frozen track's final chip), unlike BAL-283's own two mutation-only
    // consumers this test originally guarded against. This does NOT reopen
    // `relationshipDeniesHosting`'s guard — that resolver reads its OWN authoritative row
    // inside the engagement-host seam, never this render-path projection; it still needs BOTH
    // `status` and `declinedAt` read together there, not sourced from here.
    // `deletedAt` stays excluded — nothing on the render path needs it.
    expect(projected).not.toHaveProperty('deletedAt');
  });

  it('returns undefined for a soft-deleted (withdrawn) relationship, and writes nothing', async () => {
    const { relationship } = await requestExpertRelationshipFactory({
      values: { deletedAt: new Date() },
    });

    const result = await requestExpertRelationshipsRepository.stampAvailabilityShared(
      relationship.id
    );

    expect(result).toBeUndefined();
    const [raw] = await db
      .select()
      .from(requestExpertRelationships)
      .where(eq(requestExpertRelationships.id, relationship.id));
    expect(raw?.availabilitySharedAt).toBeNull();
  });

  it('returns undefined for an unknown id', async () => {
    const result = await requestExpertRelationshipsRepository.stampAvailabilityShared(randomUUID());

    expect(result).toBeUndefined();
  });
});

/**
 * BAL-540 / ADR-1030 — every relationship advance now carries an ACTOR: `transitionStatus`
 * writes `declined_by_user_id` / `decline_reason` on a decline and appends one
 * `request_expert_relationship.*` audit row, in the same transaction. These cases exercise
 * the STATE MACHINE, so they seed a throwaway actor; the attribution columns and the audit
 * row are asserted in `request-track-decline.integration.test.ts` and
 * `project-request-close.integration.test.ts`.
 */
async function seedActorId(): Promise<string> {
  return (await userFactory()).id;
}

describe('requestExpertRelationshipsRepository.transitionStatus', () => {
  it('advances through a legal transition', async () => {
    const { relationship } = await requestExpertRelationshipFactory();

    const { relationship: updated } = await requestExpertRelationshipsRepository.transitionStatus({
      id: relationship.id,
      to: 'eoi_submitted',
      actorUserId: await seedActorId(),
    });

    expect(updated.status).toBe('eoi_submitted');
    expect(updated.declinedAt).toBeNull();
    expect(updated.proposalRequestedAt).toBeNull();
  });

  it('derives the parent request status on transition (BAL-295)', async () => {
    // Factory seeds the request at `requested` (default) + relationship `invited`.
    // Advancing the relationship to `eoi_submitted` derives the request rollup.
    const { relationship, projectRequestId } = await requestExpertRelationshipFactory();

    const before = await projectRequestsRepository.findById(projectRequestId);
    expect(before?.status).toBe('requested');

    await requestExpertRelationshipsRepository.transitionStatus({
      id: relationship.id,
      to: 'eoi_submitted',
      actorUserId: await seedActorId(),
    });

    const after = await projectRequestsRepository.findById(projectRequestId);
    expect(after?.status).toBe('eoi_submitted');
  });

  it('does NOT regress the request when a relationship declines (BAL-295)', async () => {
    // Seed the request already at `eoi_submitted` + relationship `eoi_submitted`,
    // then decline the relationship. The rollup must not drop the request below
    // its current floor (declined contributes nothing).
    const request = await projectRequestFactory({ status: 'eoi_submitted' });
    const { relationship } = await requestExpertRelationshipFactory({
      projectRequestId: request.id,
      expertProfileId: request.expertProfileId ?? undefined,
      values: { status: 'eoi_submitted' },
    });

    await requestExpertRelationshipsRepository.transitionStatus({
      id: relationship.id,
      to: 'declined',
      actorUserId: await seedActorId(),
      reason: 'client_declined',
    });

    const after = await projectRequestsRepository.findById(request.id);
    expect(after?.status).toBe('eoi_submitted');
  });

  it('sets declinedAt when transitioning to declined', async () => {
    const { relationship } = await requestExpertRelationshipFactory();

    const { relationship: updated } = await requestExpertRelationshipsRepository.transitionStatus({
      id: relationship.id,
      to: 'declined',
      actorUserId: await seedActorId(),
      reason: 'client_declined',
    });

    expect(updated.status).toBe('declined');
    expect(updated.declinedAt).toBeInstanceOf(Date);
    // The decline stamp must not touch the proposal-request stamp.
    expect(updated.proposalRequestedAt).toBeNull();
  });

  // ── `openedAt`: the client-visibility fact ──

  it('stamps openedAt on the first engaged move off invited, and keeps it on later moves', async () => {
    const { relationship } = await requestExpertRelationshipFactory();
    expect(relationship.openedAt).toBeNull();
    const actorUserId = await seedActorId();

    const { relationship: opened } = await requestExpertRelationshipsRepository.transitionStatus({
      id: relationship.id,
      to: 'eoi_submitted',
      actorUserId,
    });
    expect(opened.openedAt).toBeInstanceOf(Date);

    const { relationship: later } = await requestExpertRelationshipsRepository.transitionStatus({
      id: relationship.id,
      to: 'proposal_requested',
      actorUserId,
    });
    expect(later.openedAt?.getTime()).toBe(opened.openedAt?.getTime());

    const { relationship: declined } = await requestExpertRelationshipsRepository.transitionStatus({
      id: relationship.id,
      to: 'declined',
      actorUserId,
      reason: 'client_declined',
    });
    expect(declined.openedAt?.getTime()).toBe(opened.openedAt?.getTime());
  });

  it('stamps openedAt on the BAL-315 bypass (invited → proposal_requested, no EOI)', async () => {
    const { relationship } = await requestExpertRelationshipFactory();

    const { relationship: updated } = await requestExpertRelationshipsRepository.transitionStatus({
      id: relationship.id,
      to: 'proposal_requested',
      actorUserId: await seedActorId(),
    });

    expect(updated.openedAt).toBeInstanceOf(Date);
  });

  /** A track declined before it opened never opened — the client must never see it. */
  it('leaves openedAt NULL on a decline straight from invited', async () => {
    const { relationship } = await requestExpertRelationshipFactory();

    const { relationship: updated } = await requestExpertRelationshipsRepository.transitionStatus({
      id: relationship.id,
      to: 'declined',
      actorUserId: await seedActorId(),
      reason: 'client_declined',
    });

    expect(updated.status).toBe('declined');
    expect(updated.openedAt).toBeNull();
  });

  it('pins openedAt to status with a CHECK', async () => {
    const { relationship } = await requestExpertRelationshipFactory();
    const { relationship: engaged } = await requestExpertRelationshipFactory({
      values: { status: 'eoi_submitted' },
    });

    await expectConstraintViolation(
      '23514',
      (tx) =>
        tx
          .update(requestExpertRelationships)
          .set({ openedAt: new Date() })
          .where(eq(requestExpertRelationships.id, relationship.id)),
      'request_expert_relationship_opened_shape'
    );
    await expectConstraintViolation(
      '23514',
      (tx) =>
        tx
          .update(requestExpertRelationships)
          .set({ openedAt: null })
          .where(eq(requestExpertRelationships.id, engaged.id)),
      'request_expert_relationship_opened_shape'
    );
  });

  it('sets proposalRequestedAt when transitioning to proposal_requested', async () => {
    const { relationship } = await requestExpertRelationshipFactory({
      values: { status: 'eoi_submitted' },
    });

    const { relationship: updated } = await requestExpertRelationshipsRepository.transitionStatus({
      id: relationship.id,
      to: 'proposal_requested',
      expectedFrom: 'eoi_submitted',
      actorUserId: await seedActorId(),
    });

    expect(updated.status).toBe('proposal_requested');
    expect(updated.proposalRequestedAt).toBeInstanceOf(Date);
    expect(updated.declinedAt).toBeNull();

    // Persisted on disk (not just returned).
    const [raw] = await db
      .select()
      .from(requestExpertRelationships)
      .where(eq(requestExpertRelationships.id, relationship.id));
    expect(raw?.proposalRequestedAt).toBeInstanceOf(Date);
  });

  it('advances invited → proposal_requested directly with no expectedFrom (admin full bypass, BAL-315)', async () => {
    // Factory seeds the request at `requested` (default) + relationship `invited`.
    // The admin path passes NO expectedFrom, so the widened transition map permits
    // the direct `invited → proposal_requested` move (no client EOI required).
    const { relationship, projectRequestId } = await requestExpertRelationshipFactory();

    const { relationship: updated } = await requestExpertRelationshipsRepository.transitionStatus({
      id: relationship.id,
      to: 'proposal_requested',
      actorUserId: await seedActorId(),
    });

    expect(updated.status).toBe('proposal_requested');
    expect(updated.proposalRequestedAt).toBeInstanceOf(Date);
    expect(updated.declinedAt).toBeNull();

    // The parent request rolls up directly to `proposal_requested` (deriveRequestStatus
    // writes the max-progress aggregate; it never has to step through eoi_submitted).
    const after = await projectRequestsRepository.findById(projectRequestId);
    expect(after?.status).toBe('proposal_requested');
  });

  it('rejects proposal_requested from a disallowed source state (proposal_submitted) — BAL-315 bypass is bounded', async () => {
    const { relationship } = await requestExpertRelationshipFactory({
      values: { status: 'proposal_submitted' },
    });

    await expect(
      requestExpertRelationshipsRepository.transitionStatus({
        id: relationship.id,
        to: 'proposal_requested',
        actorUserId: await seedActorId(),
      })
    ).rejects.toBeInstanceOf(InvalidRelationshipTransitionError);

    // Status untouched on disk.
    const [raw] = await db
      .select()
      .from(requestExpertRelationships)
      .where(eq(requestExpertRelationships.id, relationship.id));
    expect(raw?.status).toBe('proposal_submitted');
  });

  it('rejects proposal_requested from a terminal declined source — BAL-315 bypass is bounded', async () => {
    const { relationship } = await requestExpertRelationshipFactory({
      values: { status: 'declined' },
    });

    await expect(
      requestExpertRelationshipsRepository.transitionStatus({
        id: relationship.id,
        to: 'proposal_requested',
        actorUserId: await seedActorId(),
      })
    ).rejects.toBeInstanceOf(InvalidRelationshipTransitionError);
  });

  it('rejects a double proposal request (expectedFrom race) without re-stamping', async () => {
    const { relationship } = await requestExpertRelationshipFactory({
      values: { status: 'eoi_submitted' },
    });

    const { relationship: first } = await requestExpertRelationshipsRepository.transitionStatus({
      id: relationship.id,
      to: 'proposal_requested',
      expectedFrom: 'eoi_submitted',
      actorUserId: await seedActorId(),
    });

    // Second request (stale tab / double-click): the expectedFrom guard throws
    // and the original stamp survives untouched.
    await expect(
      requestExpertRelationshipsRepository.transitionStatus({
        id: relationship.id,
        to: 'proposal_requested',
        expectedFrom: 'eoi_submitted',
        actorUserId: await seedActorId(),
      })
    ).rejects.toBeInstanceOf(InvalidRelationshipTransitionError);

    const [raw] = await db
      .select()
      .from(requestExpertRelationships)
      .where(eq(requestExpertRelationships.id, relationship.id));
    expect(raw?.status).toBe('proposal_requested');
    expect(raw?.proposalRequestedAt?.getTime()).toBe(first.proposalRequestedAt?.getTime());
  });

  it('preserves proposalRequestedAt across a later transition (the point of the column)', async () => {
    const { relationship } = await requestExpertRelationshipFactory({
      values: { status: 'eoi_submitted' },
    });

    const { relationship: requested } = await requestExpertRelationshipsRepository.transitionStatus(
      {
        id: relationship.id,
        to: 'proposal_requested',
        expectedFrom: 'eoi_submitted',
        actorUserId: await seedActorId(),
      }
    );
    if (requested.proposalRequestedAt === null) {
      throw new Error('expected proposal_requested transition to stamp proposalRequestedAt');
    }

    // A later transition overwrites `updatedAt` — the stamp must survive.
    const { relationship: declined } = await requestExpertRelationshipsRepository.transitionStatus({
      id: relationship.id,
      to: 'declined',
      actorUserId: await seedActorId(),
      reason: 'client_declined',
    });

    expect(declined.status).toBe('declined');
    expect(declined.declinedAt).toBeInstanceOf(Date);
    expect(declined.proposalRequestedAt?.getTime()).toBe(requested.proposalRequestedAt.getTime());
  });

  it('throws InvalidRelationshipTransitionError on an illegal transition, row unchanged', async () => {
    const { relationship } = await requestExpertRelationshipFactory();

    await expect(
      // invited → accepted is illegal.
      requestExpertRelationshipsRepository.transitionStatus({
        id: relationship.id,
        to: 'accepted',
        actorUserId: await seedActorId(),
      })
    ).rejects.toBeInstanceOf(InvalidRelationshipTransitionError);

    const reloaded = await requestExpertRelationshipsRepository.findById(relationship.id);
    expect(reloaded?.status).toBe('invited');
  });

  it('throws when expectedFrom mismatches', async () => {
    const { relationship } = await requestExpertRelationshipFactory();

    await expect(
      requestExpertRelationshipsRepository.transitionStatus({
        id: relationship.id,
        to: 'eoi_submitted',
        expectedFrom: 'proposal_requested',
        actorUserId: await seedActorId(),
      })
    ).rejects.toBeInstanceOf(InvalidRelationshipTransitionError);
  });

  it('rejects any out-edge from a terminal status', async () => {
    const { relationship } = await requestExpertRelationshipFactory({
      values: { status: 'accepted' },
    });

    await expect(
      requestExpertRelationshipsRepository.transitionStatus({
        id: relationship.id,
        to: 'declined',
        actorUserId: await seedActorId(),
        reason: 'client_declined',
      })
    ).rejects.toBeInstanceOf(InvalidRelationshipTransitionError);
  });

  it('throws for an unknown id', async () => {
    await expect(
      requestExpertRelationshipsRepository.transitionStatus({
        id: randomUUID(),
        to: 'eoi_submitted',
        actorUserId: await seedActorId(),
      })
    ).rejects.toThrow();
  });

  it('throws for a soft-deleted relationship', async () => {
    const { relationship } = await requestExpertRelationshipFactory({
      values: { deletedAt: new Date() },
    });

    await expect(
      requestExpertRelationshipsRepository.transitionStatus({
        id: relationship.id,
        to: 'eoi_submitted',
        actorUserId: await seedActorId(),
      })
    ).rejects.toThrow();

    // Status untouched on disk.
    const [raw] = await db
      .select()
      .from(requestExpertRelationships)
      .where(eq(requestExpertRelationships.id, relationship.id));
    expect(raw?.status).toBe('invited');
  });
});

describe('requestExpertRelationshipsRepository.listInvitationReminderCandidates', () => {
  async function ids(
    input: Parameters<
      typeof requestExpertRelationshipsRepository.listInvitationReminderCandidates
    >[0]
  ): Promise<string[]> {
    const rows = await requestExpertRelationshipsRepository.listInvitationReminderCandidates(input);
    return rows.map((r) => r.relationshipId);
  }

  it('returns an invited row with its request, company and the expert user', async () => {
    const seeded = await requestExpertRelationshipFactory({ values: { status: 'invited' } });
    const [expert] = await db
      .select()
      .from(expertProfiles)
      .where(eq(expertProfiles.id, seeded.expertProfileId));
    const [request] = await db
      .select()
      .from(projectRequests)
      .where(eq(projectRequests.id, seeded.projectRequestId));

    const rows = await requestExpertRelationshipsRepository.listInvitationReminderCandidates({
      relationshipId: seeded.relationship.id,
    });

    expect(rows).toEqual([
      {
        relationshipId: seeded.relationship.id,
        projectRequestId: seeded.projectRequestId,
        companyId: request?.companyId,
        companyName: 'Acme Co',
        title: request?.title,
        expertUserId: expert?.userId,
        requestStatus: request?.status,
        relationshipStatus: 'invited',
        onDirectLeg: true,
        availabilitySharedAt: null,
        invitedAt: seeded.relationship.invitedAt,
      },
    ]);
  });

  it('flags a direct eoi_submitted row as on the direct leg and a match row as not', async () => {
    const direct = await requestExpertRelationshipFactory({ values: { status: 'eoi_submitted' } });
    const matchRequest = await projectRequestFactory({ sendTo: 'match', expertProfileId: null });
    const other = await expertDraftFactory();
    const match = await requestExpertRelationshipFactory({
      projectRequestId: matchRequest.id,
      expertProfileId: other.id,
      values: { status: 'eoi_submitted' },
    });

    const rows = await requestExpertRelationshipsRepository.listInvitationReminderCandidates();
    const byId = new Map(rows.map((r) => [r.relationshipId, r]));

    expect(byId.get(direct.relationship.id)?.onDirectLeg).toBe(true);
    expect(byId.get(match.relationship.id)?.onDirectLeg).toBe(false);
  });

  it('does not treat another expert invited to a direct request as on the direct leg', async () => {
    const direct = await requestExpertRelationshipFactory();
    const other = await expertDraftFactory();
    const alongside = await requestExpertRelationshipFactory({
      projectRequestId: direct.projectRequestId,
      expertProfileId: other.id,
    });

    const rows = await requestExpertRelationshipsRepository.listInvitationReminderCandidates({
      relationshipId: alongside.relationship.id,
    });

    expect(rows.map((r) => r.onDirectLeg)).toEqual([false]);
  });

  it('narrows to the given relationship ids', async () => {
    const a = await requestExpertRelationshipFactory();
    const b = await requestExpertRelationshipFactory();
    await requestExpertRelationshipFactory();

    expect((await ids({ relationshipIds: [a.relationship.id, b.relationship.id] })).sort()).toEqual(
      [a.relationship.id, b.relationship.id].sort()
    );
    expect(await ids({ relationshipIds: [a.relationship.id] })).toEqual([a.relationship.id]);
  });

  it('still applies the candidate filters inside the given ids', async () => {
    const declined = await requestExpertRelationshipFactory({ values: { status: 'declined' } });
    const live = await requestExpertRelationshipFactory();

    expect(
      await ids({ relationshipIds: [declined.relationship.id, live.relationship.id] })
    ).toEqual([live.relationship.id]);
  });

  it('returns nothing for empty or non-uuid relationship ids', async () => {
    await requestExpertRelationshipFactory();

    expect(await ids({ relationshipIds: [] })).toEqual([]);
    expect(await ids({ relationshipIds: ['not-a-uuid'] })).toEqual([]);
  });

  it('excludes declined, proposal_requested and soft-deleted relationships', async () => {
    const declined = await requestExpertRelationshipFactory({ values: { status: 'declined' } });
    const advanced = await requestExpertRelationshipFactory({
      values: { status: 'proposal_requested' },
    });
    const removed = await requestExpertRelationshipFactory({ values: { deletedAt: new Date() } });

    const got = await ids({});

    expect(got).not.toContain(declined.relationship.id);
    expect(got).not.toContain(advanced.relationship.id);
    expect(got).not.toContain(removed.relationship.id);
  });

  it.each(['closed', 'accepted', 'kickoff_approved'] as const)(
    'excludes a row whose request is %s',
    async (status) => {
      const request = await projectRequestFactory({ status });
      const { relationship } = await requestExpertRelationshipFactory({
        projectRequestId: request.id,
        expertProfileId: request.expertProfileId ?? undefined,
      });

      expect(await ids({ relationshipId: relationship.id })).toEqual([]);
    }
  );

  it('excludes a row whose request or expert user is soft-deleted', async () => {
    const deletedRequest = await requestExpertRelationshipFactory();
    await db
      .update(projectRequests)
      .set({ deletedAt: new Date() })
      .where(eq(projectRequests.id, deletedRequest.projectRequestId));

    const deletedUser = await requestExpertRelationshipFactory();
    const [expert] = await db
      .select()
      .from(expertProfiles)
      .where(eq(expertProfiles.id, deletedUser.expertProfileId));
    await db
      .update(users)
      .set({ deletedAt: new Date() })
      .where(eq(users.id, expert?.userId ?? randomUUID()));

    const got = await ids({});

    expect(got).not.toContain(deletedRequest.relationship.id);
    expect(got).not.toContain(deletedUser.relationship.id);
  });

  it.each(['suspended', 'inactive'] as const)(
    'excludes a row whose expert user is %s',
    async (status) => {
      const { relationship, expertProfileId } = await requestExpertRelationshipFactory();
      const [expert] = await db
        .select()
        .from(expertProfiles)
        .where(eq(expertProfiles.id, expertProfileId));
      await db
        .update(users)
        .set({ status })
        .where(eq(users.id, expert?.userId ?? randomUUID()));

      expect(await ids({ relationshipId: relationship.id })).toEqual([]);
    }
  );

  it('filters by invitedSince and narrows by relationshipId', async () => {
    const older = await requestExpertRelationshipFactory({
      values: { invitedAt: new Date('2026-11-01T00:00:00.000Z') },
    });
    const newer = await requestExpertRelationshipFactory({
      values: { invitedAt: new Date('2026-11-10T00:00:00.000Z') },
    });

    const since = await ids({ invitedSince: new Date('2026-11-05T00:00:00.000Z') });
    expect(since).toContain(newer.relationship.id);
    expect(since).not.toContain(older.relationship.id);

    expect(await ids({ relationshipId: older.relationship.id })).toEqual([older.relationship.id]);
  });

  it('orders by invited_at then id', async () => {
    const later = await requestExpertRelationshipFactory({
      values: { invitedAt: new Date('2026-11-12T00:00:00.000Z') },
    });
    const earlier = await requestExpertRelationshipFactory({
      values: { invitedAt: new Date('2026-11-11T00:00:00.000Z') },
    });

    const got = await ids({ invitedSince: new Date('2026-11-11T00:00:00.000Z') });

    expect(got).toEqual([earlier.relationship.id, later.relationship.id]);
  });
});
