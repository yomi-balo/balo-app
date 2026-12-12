import { describe, it, expect, vi } from 'vitest';
import { randomUUID } from 'node:crypto';
import { and, asc, eq, isNull, sql } from 'drizzle-orm';
import { db } from '../client';
import {
  proposals,
  proposalChangeRequests,
  projectRequests,
  expertProfiles,
  requestExpertRelationships,
  auditEvents,
  users,
  type AuditEvent,
} from '../schema';
import {
  proposalFactory,
  projectRequestFactory,
  requestExpertRelationshipFactory,
  userFactory,
  agencyFactory,
} from '../test/factories';
import {
  proposalsRepository,
  InvalidProposalTransitionError,
  ProposalNotDraftError,
  ProposalTrackNotOpenError,
  ProposalAcceptanceRequiresActorError,
  PROPOSAL_STATUS_TRANSITIONS,
  isAllowedProposalTransition,
  reviewCandidatesQuery,
} from './proposals';
import { ProposalCoherenceError } from './proposal-coherence';
import {
  InvalidRelationshipTransitionError,
  requestExpertRelationshipsRepository,
} from './request-expert-relationships';
import {
  insertMilestonesTx,
  proposalMilestonesRepository,
  type ProposalMilestoneInput,
} from './proposal-milestones';
import {
  insertInstallmentsTx,
  proposalPaymentInstallmentsRepository,
  type ProposalPaymentInstallmentInput,
} from './proposal-payment-installments';
import { insertClausesTx, proposalClausesRepository } from './proposal-clauses';
import { auditEventsRepository } from './audit-events';
import { ExpertNoLongerAvailableError } from './_shared/expert-owner-live';

/** A Balo Projects MSA version; a local literal, never imported from apps/web. */
const TERMS_VERSION = '2025-07-23';

/**
 * Audit rows for one entity (BAL-344 generic table), copied verbatim from
 * `meetings.integration.test.ts`'s helper — including its BAL-426 ordering (`created_at` then
 * `seq`, both ASCENDING, NEVER `id`). `invariants/audit-trail-ordering.test.ts` scans every
 * audit `.orderBy(` across `packages/db/src` and fails a pair that is not `createdAt` + `seq` in
 * the same direction, so this helper must not diverge from that shape.
 */
async function auditEventsForEntity(entityId: string): Promise<AuditEvent[]> {
  return db
    .select()
    .from(auditEvents)
    .where(eq(auditEvents.entityId, entityId))
    .orderBy(asc(auditEvents.createdAt), asc(auditEvents.seq));
}

/**
 * BAL-540 / ADR-1030 — every relationship advance now carries an ACTOR (attribution columns +
 * one `request_expert_relationship.*` audit row, written in the same transaction). These
 * suites exercise the PROPOSAL state machine, not attribution, so they seed a throwaway user
 * per call. Attribution itself is asserted in `request-track-decline.integration.test.ts` and
 * `project-request-close.integration.test.ts`.
 */
async function seedActorId(): Promise<string> {
  return (await userFactory()).id;
}

/**
 * Seed children straight onto a NON-draft proposal. `setForProposal` refuses anything but a
 * live draft, and the accept-path suites deliberately build submitted proposals (some of them
 * incoherent) that no draft→submit path could produce.
 */
async function seedChildrenOnSubmitted(
  proposalId: string,
  children: {
    milestones?: ProposalMilestoneInput[];
    installments?: ProposalPaymentInstallmentInput[];
  }
): Promise<void> {
  await db.transaction(async (tx) => {
    await insertMilestonesTx(tx, proposalId, children.milestones ?? []);
    await insertInstallmentsTx(tx, proposalId, children.installments ?? []);
  });
}

describe('proposalsRepository.submit', () => {
  it('inserts the proposal (v1, current, submitted) and advances the relationship proposal_requested→proposal_submitted', async () => {
    const { relationship, projectRequestId, expertProfileId } =
      await requestExpertRelationshipFactory({ values: { status: 'proposal_requested' } });

    // BAL-293: the legacy header-only submit() now requires coherent terms. The
    // header-only coherent form is `tm` (rate + cadence). BAL-294: a tm header with
    // NO milestones derives a total of 0, so the coherent priceCents is 0
    // (tm_total_mismatch otherwise). The active fixed path is draft→promoteToSubmit
    // (which re-reads installments/milestones).
    const proposal = await proposalsRepository.submit({
      relationshipId: relationship.id,
      actorUserId: await seedActorId(),
      overview: '<p>Two-week discovery + build.</p>',
      pricingMethod: 'tm',
      priceCents: 0,
      depositCents: 25000,
      rateCents: 18000,
      cadence: 'monthly',
    });

    expect(proposal.relationshipId).toBe(relationship.id);
    expect(proposal.projectRequestId).toBe(projectRequestId);
    expect(proposal.expertProfileId).toBe(expertProfileId);
    expect(proposal.status).toBe('submitted');
    expect(proposal.version).toBe(1);
    expect(proposal.isCurrent).toBe(true);
    expect(proposal.pricingMethod).toBe('tm');
    expect(proposal.overview).toBe('<p>Two-week discovery + build.</p>');
    expect(proposal.priceCents).toBe(0);
    expect(proposal.currency).toBe('aud'); // default
    expect(proposal.acceptedAt).toBeNull();

    const reloaded = await requestExpertRelationshipsRepository.findById(relationship.id);
    expect(reloaded?.status).toBe('proposal_submitted');
  });

  it('honors an explicit currency and the T&M header fields', async () => {
    const { relationship } = await requestExpertRelationshipFactory({
      values: { status: 'proposal_requested' },
    });

    const proposal = await proposalsRepository.submit({
      relationshipId: relationship.id,
      actorUserId: await seedActorId(),
      overview: '<p>Scope.</p>',
      pricingMethod: 'tm',
      priceCents: 0,
      currency: 'usd',
      timeframeWeeks: 10,
      depositCents: 25000,
      rateCents: 18000,
      cadence: 'monthly',
    });

    expect(proposal.currency).toBe('usd');
    expect(proposal.pricingMethod).toBe('tm');
    expect(proposal.timeframeWeeks).toBe(10);
    expect(proposal.depositCents).toBe(25000);
    expect(proposal.rateCents).toBe(18000);
    expect(proposal.cadence).toBe('monthly');
  });

  it('rolls back (no orphan proposal) when the relationship is not in proposal_requested', async () => {
    const { relationship } = await requestExpertRelationshipFactory();

    await expect(
      proposalsRepository.submit({
        relationshipId: relationship.id,
        actorUserId: await seedActorId(),
        overview: '<p>Should fail — relationship still invited.</p>',
        pricingMethod: 'tm',
        priceCents: 0,
        depositCents: 25000,
        rateCents: 18000,
        cadence: 'monthly',
      })
    ).rejects.toThrow();

    const rows = await db
      .select()
      .from(proposals)
      .where(eq(proposals.relationshipId, relationship.id));
    expect(rows).toHaveLength(0);
  });

  it('rejects a negative price_cents (check constraint) and rolls back', async () => {
    const { relationship } = await requestExpertRelationshipFactory({
      values: { status: 'proposal_requested' },
    });

    await expect(
      proposalsRepository.submit({
        relationshipId: relationship.id,
        actorUserId: await seedActorId(),
        overview: '<p>Negative price.</p>',
        pricingMethod: 'tm',
        priceCents: -1,
      })
    ).rejects.toThrow();

    const rows = await db
      .select()
      .from(proposals)
      .where(eq(proposals.relationshipId, relationship.id));
    expect(rows).toHaveLength(0);

    // The relationship advance also rolled back.
    const reloaded = await requestExpertRelationshipsRepository.findById(relationship.id);
    expect(reloaded?.status).toBe('proposal_requested');
  });

  it('throws for an unknown relationship id', async () => {
    await expect(
      proposalsRepository.submit({
        relationshipId: randomUUID(),
        actorUserId: await seedActorId(),
        overview: '<p>No relationship.</p>',
        pricingMethod: 'tm',
        priceCents: 0,
        depositCents: 25000,
        rateCents: 18000,
        cadence: 'monthly',
      })
    ).rejects.toThrow();
  });
});

/** ADR-1062 — retire the login that owns `expertProfileId`, as an agency departure does. */
async function retireExpertLogin(expertProfileId: string): Promise<void> {
  const [profile] = await db
    .select({ userId: expertProfiles.userId })
    .from(expertProfiles)
    .where(eq(expertProfiles.id, expertProfileId));
  if (profile === undefined) throw new Error('no expert profile');
  await db.update(users).set({ status: 'inactive' }).where(eq(users.id, profile.userId));
}

describe('proposalsRepository.accept', () => {
  it('accepts the proposal + relationship, sets acceptedAt, and creates no other rows', async () => {
    const { relationship } = await requestExpertRelationshipFactory({
      values: { status: 'proposal_requested' },
    });
    const proposal = await proposalsRepository.submit({
      relationshipId: relationship.id,
      actorUserId: await seedActorId(),
      overview: '<p>Scope.</p>',
      pricingMethod: 'tm',
      priceCents: 0,
      depositCents: 25000,
      rateCents: 18000,
      cadence: 'monthly',
    });

    const accepted = await proposalsRepository.accept({
      id: proposal.id,
      actorUserId: await seedActorId(),
      termsVersion: TERMS_VERSION,
    });

    expect(accepted.status).toBe('accepted');
    expect(accepted.acceptedAt).toBeInstanceOf(Date);

    const reloaded = await requestExpertRelationshipsRepository.findById(relationship.id);
    expect(reloaded?.status).toBe('accepted');

    // Boundary: accept touches exactly the one proposal row and the relationship.
    // No second proposal row materialised.
    const proposalRows = await db
      .select()
      .from(proposals)
      .where(eq(proposals.relationshipId, relationship.id));
    expect(proposalRows).toHaveLength(1);
  });

  it('ADR-1062 — refuses when the expert login is retired, and leaves both rows untouched', async () => {
    const { relationship } = await requestExpertRelationshipFactory({
      values: { status: 'proposal_requested' },
    });
    const proposal = await proposalsRepository.submit({
      relationshipId: relationship.id,
      actorUserId: await seedActorId(),
      overview: '<p>Scope.</p>',
      pricingMethod: 'tm',
      priceCents: 0,
      depositCents: 25000,
      rateCents: 18000,
      cadence: 'monthly',
    });
    await retireExpertLogin(relationship.expertProfileId);

    await expect(
      proposalsRepository.accept({
        id: proposal.id,
        actorUserId: await seedActorId(),
        termsVersion: TERMS_VERSION,
      })
    ).rejects.toBeInstanceOf(ExpertNoLongerAvailableError);

    const [stored] = await db.select().from(proposals).where(eq(proposals.id, proposal.id));
    expect(stored?.status).toBe('submitted');
    const reloaded = await requestExpertRelationshipsRepository.findById(relationship.id);
    expect(reloaded?.status).toBe('proposal_submitted');
  });

  it('throws for an unknown proposal id', async () => {
    await expect(
      proposalsRepository.accept({
        id: randomUUID(),
        actorUserId: await seedActorId(),
        termsVersion: TERMS_VERSION,
      })
    ).rejects.toThrow();
  });

  it('rejects accept from a non-submitted proposal (changes_requested) with InvalidProposalTransitionError', async () => {
    const { relationship } = await requestExpertRelationshipFactory({
      values: { status: 'proposal_requested' },
    });
    const proposal = await proposalsRepository.submit({
      relationshipId: relationship.id,
      actorUserId: await seedActorId(),
      overview: '<p>Scope.</p>',
      pricingMethod: 'tm',
      priceCents: 0,
      depositCents: 25000,
      rateCents: 18000,
      cadence: 'monthly',
    });
    // Move to changes_requested (a valid out-edge of submitted).
    await proposalsRepository.transitionStatus({
      id: proposal.id,
      to: 'changes_requested',
      expectedFrom: 'submitted',
    });

    await expect(
      proposalsRepository.accept({
        id: proposal.id,
        actorUserId: await seedActorId(),
        termsVersion: TERMS_VERSION,
      })
    ).rejects.toBeInstanceOf(InvalidProposalTransitionError);

    // Status untouched on disk.
    const [raw] = await db.select().from(proposals).where(eq(proposals.id, proposal.id));
    expect(raw?.status).toBe('changes_requested');
    expect(raw?.acceptedAt).toBeNull();
  });

  it('rolls back when the relationship is not in proposal_submitted', async () => {
    // Build a proposal but leave the relationship at proposal_requested by
    // inserting the proposal row directly (bypassing submit's advance).
    const { relationship, projectRequestId, expertProfileId } =
      await requestExpertRelationshipFactory({ values: { status: 'proposal_requested' } });
    const [proposal] = await db
      .insert(proposals)
      .values({
        relationshipId: relationship.id,
        projectRequestId,
        expertProfileId,
        status: 'submitted',
        pricingMethod: 'fixed',
        overview: '<p>Detached proposal.</p>',
        priceCents: 1000,
      })
      .returning();
    if (proposal === undefined) throw new Error('proposal insert failed');

    await expect(
      proposalsRepository.accept({
        id: proposal.id,
        actorUserId: await seedActorId(),
        termsVersion: TERMS_VERSION,
      })
    ).rejects.toThrow();

    // Proposal status unchanged.
    const [raw] = await db.select().from(proposals).where(eq(proposals.id, proposal.id));
    expect(raw?.status).toBe('submitted');
    expect(raw?.acceptedAt).toBeNull();
  });
});

describe('proposalsRepository.accept — BAL-432 / ADR-1030 attribution + audit row', () => {
  it('ROLLS BACK THE WHOLE ACCEPTANCE when the proposal.accepted audit insert fails', async () => {
    // ⚠ D9 — do NOT use the orphan-actor-id trick `meetings.integration.test.ts` uses for its
    // own rollback proof. Copied here it would be VACUOUS: `advanceRelationshipStatus` (accept's
    // step BEFORE the proposal flip) writes BAL-540's `request_expert_relationship.accepted`
    // audit row with the SAME actor, so an orphan actor would fail the transaction AT THAT
    // EARLIER STEP — before `advanceProposalStatus`, before the stamp, before the
    // `proposal.accepted` row this test exists to prove rolls back. The test would then pass
    // even with all of BAL-432 reverted. `audit_events` also has no unique constraint (only
    // plain indexes), so there is no 23505 route either.
    //
    // Inject the failure at exactly the seam under test instead: an action-conditional spy that
    // throws ONLY for `proposal.accepted`, passing every other action (including BAL-540's
    // relationship row) through to the real implementation.
    const { relationship } = await requestExpertRelationshipFactory({
      values: { status: 'proposal_requested' },
    });
    const proposal = await proposalsRepository.submit({
      relationshipId: relationship.id,
      actorUserId: await seedActorId(),
      overview: '<p>Scope.</p>',
      pricingMethod: 'tm',
      priceCents: 0,
      depositCents: 25000,
      rateCents: 18000,
      cadence: 'monthly',
    });
    const acceptActorId = await seedActorId(); // DISTINCT from submit's actor.

    // ⚠ Captured OUTSIDE the mock's closure and read AFTER `mockRestore()`, deliberately —
    // `spy.mockRestore()` clears `spy.mock.calls` (it does everything `mockReset()` does), so the
    // non-vacuity anchor below must read this array, not the spy's own call history.
    const capturedActions: string[] = [];
    const realRecord = auditEventsRepository.record;
    const spy = vi
      .spyOn(auditEventsRepository, 'record')
      .mockImplementation(async (input, exec) => {
        capturedActions.push(input.action);
        if (input.action === 'proposal.accepted') {
          throw new Error('audit insert failed');
        }
        return realRecord(input, exec);
      });

    try {
      await expect(
        proposalsRepository.accept({
          id: proposal.id,
          actorUserId: acceptActorId,
          termsVersion: TERMS_VERSION,
        })
      ).rejects.toThrow('audit insert failed');
    } finally {
      spy.mockRestore();
    }

    // ⚠ NON-VACUITY ANCHOR — we really got as far as the proposal audit row, in the right order:
    // BAL-540's relationship row first, then OURS (the one that threw).
    expect(capturedActions).toEqual(['request_expert_relationship.accepted', 'proposal.accepted']);

    // …and the whole acceptance is undone.
    const [raw] = await db.select().from(proposals).where(eq(proposals.id, proposal.id));
    expect(raw?.status).toBe('submitted');
    expect(raw?.acceptedAt).toBeNull();
    expect(raw?.acceptedByUserId).toBeNull();
    // Qodo #1 (lighter form): the read above is deliberately UNFILTERED — this is a
    // "the row is untouched" check, so it must see the row even if something soft-deleted it.
    // Assert liveness explicitly rather than filtering it out and silently matching nothing.
    expect(raw?.deletedAt).toBeNull();

    const rel = await requestExpertRelationshipsRepository.findById(relationship.id);
    expect(rel?.status).toBe('proposal_submitted');

    // Not even the relationship audit row survived — one transaction, one fate.
    const surviving = await db
      .select()
      .from(auditEvents)
      .where(eq(auditEvents.actorUserId, acceptActorId));
    expect(surviving).toEqual([]);
  });

  it('names the SAME user in accepted_by_user_id, the proposal.accepted row, and the relationship.accepted row', async () => {
    const { relationship } = await requestExpertRelationshipFactory({
      values: { status: 'proposal_requested' },
    });
    const proposal = await proposalsRepository.submit({
      relationshipId: relationship.id,
      actorUserId: await seedActorId(),
      overview: '<p>Scope.</p>',
      pricingMethod: 'tm',
      priceCents: 0,
      depositCents: 25000,
      rateCents: 18000,
      cadence: 'monthly',
    });
    const acceptor = await seedActorId();
    const accepted = await proposalsRepository.accept({
      id: proposal.id,
      actorUserId: acceptor,
      termsVersion: TERMS_VERSION,
    });

    // (1) the floor column — on the RETURNED row (this is D6's proof) …
    expect(accepted.acceptedByUserId).toBe(acceptor);
    // … and on disk
    const [raw] = await db.select().from(proposals).where(eq(proposals.id, proposal.id));
    expect(raw?.acceptedByUserId).toBe(acceptor);

    // (2) the proposal-grain audit row
    const proposalRows = (await auditEventsForEntity(proposal.id)).filter(
      (r) => r.action === 'proposal.accepted'
    );
    expect(proposalRows).toHaveLength(1); // ⚠ NON-VACUITY ANCHOR
    expect(proposalRows[0]?.entityType).toBe('proposal');
    expect(proposalRows[0]?.actorUserId).toBe(acceptor);

    // (3) BAL-540's relationship-grain audit row
    const relRows = (await auditEventsForEntity(relationship.id)).filter(
      (r) => r.action === 'request_expert_relationship.accepted'
    );
    expect(relRows).toHaveLength(1); // ⚠ NON-VACUITY ANCHOR
    expect(relRows[0]?.actorUserId).toBe(acceptor);

    // the three-way claim, as one assertion
    expect(
      new Set([raw?.acceptedByUserId, proposalRows[0]?.actorUserId, relRows[0]?.actorUserId])
    ).toEqual(new Set([acceptor]));
  });

  it('the proposal.accepted metadata carries ids, proposal version and terms version ONLY — no money fields', async () => {
    const { relationship, projectRequestId, expertProfileId } =
      await requestExpertRelationshipFactory({ values: { status: 'proposal_requested' } });
    const proposal = await proposalsRepository.submit({
      relationshipId: relationship.id,
      actorUserId: await seedActorId(),
      overview: '<p>Scope.</p>',
      pricingMethod: 'tm',
      priceCents: 0,
      depositCents: 25000,
      rateCents: 18000,
      cadence: 'monthly',
    });
    await proposalsRepository.accept({
      id: proposal.id,
      actorUserId: await seedActorId(),
      termsVersion: TERMS_VERSION,
    });

    const [row] = (await auditEventsForEntity(proposal.id)).filter(
      (r) => r.action === 'proposal.accepted'
    );
    expect(row).toBeDefined(); // ⚠ NON-VACUITY ANCHOR
    const metadata = row?.metadata as Record<string, unknown>;
    expect(Object.keys(metadata)).toHaveLength(5); // ⚠ NON-VACUITY ANCHOR
    expect(Object.keys(metadata).sort((a, b) => a.localeCompare(b))).toEqual([
      'expertProfileId',
      'projectRequestId',
      'proposalVersion',
      'relationshipId',
      'termsVersion',
    ]);
    expect(metadata).toEqual({
      relationshipId: relationship.id,
      projectRequestId,
      expertProfileId,
      proposalVersion: 1,
      termsVersion: TERMS_VERSION,
    });
  });

  it('BAL-662 — stamps accepted_terms_version on the returned row and on disk; a submitted proposal has none', async () => {
    const { relationship } = await requestExpertRelationshipFactory({
      values: { status: 'proposal_requested' },
    });
    const proposal = await proposalsRepository.submit({
      relationshipId: relationship.id,
      actorUserId: await seedActorId(),
      overview: '<p>Scope.</p>',
      pricingMethod: 'tm',
      priceCents: 0,
      depositCents: 25000,
      rateCents: 18000,
      cadence: 'monthly',
    });
    expect(proposal.acceptedTermsVersion).toBeNull();

    const accepted = await proposalsRepository.accept({
      id: proposal.id,
      actorUserId: await seedActorId(),
      termsVersion: TERMS_VERSION,
    });

    expect(accepted.acceptedTermsVersion).toBe(TERMS_VERSION);
    const [raw] = await db.select().from(proposals).where(eq(proposals.id, proposal.id));
    expect(raw?.acceptedTermsVersion).toBe(TERMS_VERSION);
  });

  it('BAL-662 — a failed accept leaves accepted_terms_version NULL', async () => {
    const { relationship } = await requestExpertRelationshipFactory({
      values: { status: 'proposal_requested' },
    });
    const proposal = await proposalsRepository.submit({
      relationshipId: relationship.id,
      actorUserId: await seedActorId(),
      overview: '<p>Scope.</p>',
      pricingMethod: 'tm',
      priceCents: 0,
      depositCents: 25000,
      rateCents: 18000,
      cadence: 'monthly',
    });
    await proposalsRepository.transitionStatus({
      id: proposal.id,
      to: 'changes_requested',
      expectedFrom: 'submitted',
    });

    await expect(
      proposalsRepository.accept({
        id: proposal.id,
        actorUserId: await seedActorId(),
        termsVersion: TERMS_VERSION,
      })
    ).rejects.toBeInstanceOf(InvalidProposalTransitionError);

    const [raw] = await db.select().from(proposals).where(eq(proposals.id, proposal.id));
    expect(raw?.acceptedTermsVersion).toBeNull();
  });
});

describe('proposal status transition map', () => {
  it('encodes the lifecycle (submitted out-edges, terminal states)', () => {
    expect(isAllowedProposalTransition('draft', 'submitted')).toBe(true);
    expect(isAllowedProposalTransition('submitted', 'accepted')).toBe(true);
    expect(isAllowedProposalTransition('submitted', 'changes_requested')).toBe(true);
    expect(isAllowedProposalTransition('submitted', 'withdrawn')).toBe(true);
    expect(isAllowedProposalTransition('changes_requested', 'resubmitted')).toBe(true);
    // Terminal — no out-edges.
    expect(PROPOSAL_STATUS_TRANSITIONS.accepted).toHaveLength(0);
    expect(PROPOSAL_STATUS_TRANSITIONS.withdrawn).toHaveLength(0);
    expect(PROPOSAL_STATUS_TRANSITIONS.resubmitted).toHaveLength(0);
    // An illegal jump.
    //
    // ⚠ BAL-432 — KEEP. transitionStatus can no longer reach `accepted` at all, so this is the
    // map's own coverage of the illegal edge. Do not delete it as "already covered by
    // transitionStatus"; it no longer is.
    expect(isAllowedProposalTransition('draft', 'accepted')).toBe(false);
  });
});

describe('proposalsRepository.transitionStatus', () => {
  it('performs a legal submitted→changes_requested move', async () => {
    const { relationship } = await requestExpertRelationshipFactory({
      values: { status: 'proposal_requested' },
    });
    const proposal = await proposalsRepository.submit({
      relationshipId: relationship.id,
      actorUserId: await seedActorId(),
      overview: '<p>Scope.</p>',
      pricingMethod: 'tm',
      priceCents: 0,
      depositCents: 25000,
      rateCents: 18000,
      cadence: 'monthly',
    });

    const moved = await proposalsRepository.transitionStatus({
      id: proposal.id,
      to: 'changes_requested',
    });
    expect(moved.status).toBe('changes_requested');
  });

  it('refuses ANY → accepted move through transitionStatus, and leaves the row untouched', async () => {
    const { relationship, projectRequestId, expertProfileId } =
      await requestExpertRelationshipFactory({ values: { status: 'proposal_submitted' } });
    const [draft] = await db
      .insert(proposals)
      .values({
        relationshipId: relationship.id,
        projectRequestId,
        expertProfileId,
        status: 'draft',
        pricingMethod: 'fixed',
        overview: '<p>Draft.</p>',
        priceCents: 1000,
      })
      .returning();
    if (draft === undefined) throw new Error('draft insert failed');

    await expect(
      // @ts-expect-error — BAL-432 narrows `to` to Exclude<ProposalStatus,'accepted'>. This
      // suppression IS the type-level assertion: if the Exclude is ever dropped, the directive
      // becomes unused and tsc reports TS2578 here. The runtime assertion below proves the
      // guard is real rather than erased.
      proposalsRepository.transitionStatus({ id: draft.id, to: 'accepted' })
    ).rejects.toBeInstanceOf(ProposalAcceptanceRequiresActorError);

    const [raw] = await db.select().from(proposals).where(eq(proposals.id, draft.id));
    expect(raw?.status).toBe('draft');
    expect(raw?.acceptedAt).toBeNull();
    expect(raw?.acceptedByUserId).toBeNull();
    // Qodo #1 (lighter form): the read above is deliberately UNFILTERED — this is a
    // "the row is untouched" check, so it must see the row even if something soft-deleted it.
    // Assert liveness explicitly rather than filtering it out and silently matching nothing.
    expect(raw?.deletedAt).toBeNull();
  });

  it('rejects an expectedFrom mismatch', async () => {
    const { relationship } = await requestExpertRelationshipFactory({
      values: { status: 'proposal_requested' },
    });
    const proposal = await proposalsRepository.submit({
      relationshipId: relationship.id,
      actorUserId: await seedActorId(),
      overview: '<p>Scope.</p>',
      pricingMethod: 'tm',
      priceCents: 0,
      depositCents: 25000,
      rateCents: 18000,
      cadence: 'monthly',
    });

    await expect(
      proposalsRepository.transitionStatus({
        id: proposal.id,
        to: 'changes_requested',
        expectedFrom: 'draft', // it is actually `submitted`
      })
    ).rejects.toBeInstanceOf(InvalidProposalTransitionError);
  });

  it('rejects all out-edges from a terminal accepted row', async () => {
    const { relationship } = await requestExpertRelationshipFactory({
      values: { status: 'proposal_requested' },
    });
    const proposal = await proposalsRepository.submit({
      relationshipId: relationship.id,
      actorUserId: await seedActorId(),
      overview: '<p>Scope.</p>',
      pricingMethod: 'tm',
      priceCents: 0,
      depositCents: 25000,
      rateCents: 18000,
      cadence: 'monthly',
    });
    await proposalsRepository.accept({
      id: proposal.id,
      actorUserId: await seedActorId(),
      termsVersion: TERMS_VERSION,
    });

    await expect(
      proposalsRepository.transitionStatus({ id: proposal.id, to: 'withdrawn' })
    ).rejects.toBeInstanceOf(InvalidProposalTransitionError);
  });

  it('throws for an unknown id', async () => {
    await expect(
      proposalsRepository.transitionStatus({ id: randomUUID(), to: 'changes_requested' })
    ).rejects.toThrow(/Proposal not found/);
  });

  it('throws for a soft-deleted row and leaves its status untouched', async () => {
    const { relationship } = await requestExpertRelationshipFactory({
      values: { status: 'proposal_requested' },
    });
    const proposal = await proposalsRepository.submit({
      relationshipId: relationship.id,
      actorUserId: await seedActorId(),
      overview: '<p>Scope.</p>',
      pricingMethod: 'tm',
      priceCents: 0,
      depositCents: 25000,
      rateCents: 18000,
      cadence: 'monthly',
    });
    await db.update(proposals).set({ deletedAt: new Date() }).where(eq(proposals.id, proposal.id));

    await expect(
      proposalsRepository.transitionStatus({ id: proposal.id, to: 'changes_requested' })
    ).rejects.toThrow();

    const [raw] = await db.select().from(proposals).where(eq(proposals.id, proposal.id));
    expect(raw?.status).toBe('submitted');
  });
});

describe('proposalsRepository.requestChanges', () => {
  it('flips submitted→changes_requested AND writes a change request with proposalVersion = the proposal version', async () => {
    const { relationship } = await requestExpertRelationshipFactory({
      values: { status: 'proposal_requested' },
    });
    const proposal = await proposalsRepository.submit({
      relationshipId: relationship.id,
      actorUserId: await seedActorId(),
      overview: '<p>Scope.</p>',
      pricingMethod: 'tm',
      priceCents: 0,
      depositCents: 25000,
      rateCents: 18000,
      cadence: 'monthly',
    });
    const client = await userFactory();

    const cr = await proposalsRepository.requestChanges({
      proposalId: proposal.id,
      requestedByUserId: client.id,
      section: 'pricing',
      note: 'Please reduce the upfront installment.',
    });

    expect(cr.proposalId).toBe(proposal.id);
    expect(cr.requestedByUserId).toBe(client.id);
    expect(cr.section).toBe('pricing');
    expect(cr.proposalVersion).toBe(proposal.version);

    const [raw] = await db.select().from(proposals).where(eq(proposals.id, proposal.id));
    expect(raw?.status).toBe('changes_requested');

    const crRows = await db
      .select()
      .from(proposalChangeRequests)
      .where(eq(proposalChangeRequests.proposalId, proposal.id));
    expect(crRows).toHaveLength(1);
  });

  it('rejects when the proposal is not submitted (and writes no change request)', async () => {
    const { relationship } = await requestExpertRelationshipFactory({
      values: { status: 'proposal_requested' },
    });
    const proposal = await proposalsRepository.submit({
      relationshipId: relationship.id,
      actorUserId: await seedActorId(),
      overview: '<p>Scope.</p>',
      pricingMethod: 'tm',
      priceCents: 0,
      depositCents: 25000,
      rateCents: 18000,
      cadence: 'monthly',
    });
    await proposalsRepository.accept({
      id: proposal.id,
      actorUserId: await seedActorId(),
      termsVersion: TERMS_VERSION,
    });
    const client = await userFactory();

    await expect(
      proposalsRepository.requestChanges({
        proposalId: proposal.id,
        requestedByUserId: client.id,
        note: 'Too late.',
      })
    ).rejects.toBeInstanceOf(InvalidProposalTransitionError);

    const crRows = await db
      .select()
      .from(proposalChangeRequests)
      .where(eq(proposalChangeRequests.proposalId, proposal.id));
    expect(crRows).toHaveLength(0);
  });
});

describe('proposalsRepository.resubmit', () => {
  it('increments the version, supersedes the old row, and keeps exactly one current', async () => {
    const { relationship } = await requestExpertRelationshipFactory({
      values: { status: 'proposal_requested' },
    });
    const v1 = await proposalsRepository.submit({
      relationshipId: relationship.id,
      actorUserId: await seedActorId(),
      overview: '<p>v1.</p>',
      pricingMethod: 'tm',
      priceCents: 0,
      depositCents: 25000,
      rateCents: 18000,
      cadence: 'monthly',
    });
    const client = await userFactory();
    await proposalsRepository.requestChanges({
      proposalId: v1.id,
      requestedByUserId: client.id,
      note: 'Revise pricing.',
    });

    const v2 = await proposalsRepository.resubmit({
      relationshipId: relationship.id,
      overview: '<p>v2.</p>',
      pricingMethod: 'fixed',
      priceCents: 2000,
      milestones: [{ title: 'Build', valueCents: 2000 }],
      installments: [{ label: 'Upfront', pct: 100 }],
      clauses: [],
    });

    expect(v2.version).toBe(2);
    expect(v2.isCurrent).toBe(true);
    expect(v2.status).toBe('submitted');

    // The old row is superseded.
    const [oldRaw] = await db.select().from(proposals).where(eq(proposals.id, v1.id));
    expect(oldRaw?.version).toBe(1);
    expect(oldRaw?.isCurrent).toBe(false);
    expect(oldRaw?.status).toBe('resubmitted');

    // Exactly one current live row for the relationship — and it's v2 (the
    // partial-unique index did NOT trip: flip-before-insert).
    const current = await db
      .select()
      .from(proposals)
      .where(
        and(
          eq(proposals.relationshipId, relationship.id),
          eq(proposals.isCurrent, true),
          isNull(proposals.deletedAt)
        )
      );
    expect(current).toHaveLength(1);
    expect(current[0]?.id).toBe(v2.id);

    // Full two-row history is intact.
    const all = await db
      .select()
      .from(proposals)
      .where(eq(proposals.relationshipId, relationship.id));
    expect(all).toHaveLength(2);
  });

  it('throws when the current proposal is not changes_requested', async () => {
    const { relationship } = await requestExpertRelationshipFactory({
      values: { status: 'proposal_requested' },
    });
    await proposalsRepository.submit({
      relationshipId: relationship.id,
      actorUserId: await seedActorId(),
      overview: '<p>v1.</p>',
      pricingMethod: 'tm',
      priceCents: 0,
      depositCents: 25000,
      rateCents: 18000,
      cadence: 'monthly',
    });

    // Current is `submitted`, not `changes_requested`. The payload is COHERENT so
    // it reaches (and is rejected by) the transition guard, not the coherence guard.
    await expect(
      proposalsRepository.resubmit({
        relationshipId: relationship.id,
        overview: '<p>v2.</p>',
        pricingMethod: 'fixed',
        priceCents: 2000,
        milestones: [{ title: 'Build', valueCents: 2000 }],
        installments: [{ label: 'Upfront', pct: 100 }],
        clauses: [],
      })
    ).rejects.toBeInstanceOf(InvalidProposalTransitionError);
  });

  it('writes the supplied milestones + installments onto v2 atomically with the header', async () => {
    const { relationship } = await requestExpertRelationshipFactory({
      values: { status: 'proposal_requested' },
    });
    const v1 = await proposalsRepository.submit({
      relationshipId: relationship.id,
      actorUserId: await seedActorId(),
      overview: '<p>v1.</p>',
      pricingMethod: 'tm',
      priceCents: 0,
      depositCents: 25000,
      rateCents: 18000,
      cadence: 'monthly',
    });
    const client = await userFactory();
    await proposalsRepository.requestChanges({
      proposalId: v1.id,
      requestedByUserId: client.id,
      note: 'Revise milestones + payment schedule.',
    });

    const v2 = await proposalsRepository.resubmit({
      relationshipId: relationship.id,
      overview: '<p>v2.</p>',
      pricingMethod: 'fixed',
      priceCents: 3000,
      milestones: [
        { title: 'Discovery', valueCents: 1000 },
        { title: 'Build', descriptionHtml: '<p>impl</p>', valueCents: 2000 },
      ],
      installments: [
        { label: 'Upfront', pct: 50 },
        { label: 'On completion', pct: 50 },
      ],
      clauses: [],
    });

    expect(v2.version).toBe(2);
    expect(v2.status).toBe('submitted');
    expect(v2.isCurrent).toBe(true);

    // The children were written onto v2 in the SAME transaction as the header — a
    // current/submitted v2 never exists with zero milestones/installments.
    const milestones = await proposalMilestonesRepository.listByProposal(v2.id);
    expect(milestones.map((m) => m.title)).toEqual(['Discovery', 'Build']);
    expect(milestones.map((m) => m.sortOrder)).toEqual([0, 1]);
    expect(milestones.map((m) => m.valueCents)).toEqual([1000, 2000]);

    const installments = await proposalPaymentInstallmentsRepository.listByProposal(v2.id);
    expect(installments.map((i) => i.label)).toEqual(['Upfront', 'On completion']);
    expect(installments.map((i) => i.sortOrder)).toEqual([0, 1]);
    expect(installments.map((i) => i.pct)).toEqual([50, 50]);

    // v1 keeps no children (they were re-authored on v2, not copied from v1).
    expect(await proposalMilestonesRepository.listByProposal(v1.id)).toHaveLength(0);
    expect(await proposalPaymentInstallmentsRepository.listByProposal(v1.id)).toHaveLength(0);
  });

  it("stamps v2 with the request's CURRENT baloFeeBps, not the prior proposal's", async () => {
    // Seed a request at 3000 bps; hang a relationship off it.
    const request = await projectRequestFactory({ baloFeeBps: 3000 });
    if (request.expertProfileId === null) {
      throw new Error('seeded direct request must have an expert');
    }
    const { relationship } = await requestExpertRelationshipFactory({
      projectRequestId: request.id,
      expertProfileId: request.expertProfileId,
      values: { status: 'proposal_requested' },
    });
    const v1 = await proposalsRepository.submit({
      relationshipId: relationship.id,
      actorUserId: await seedActorId(),
      overview: '<p>v1.</p>',
      pricingMethod: 'tm',
      priceCents: 0,
      depositCents: 25000,
      rateCents: 18000,
      cadence: 'monthly',
    });
    expect(v1.baloFeeBps).toBe(3000);

    const client = await userFactory();
    await proposalsRepository.requestChanges({
      proposalId: v1.id,
      requestedByUserId: client.id,
      note: 'Revise pricing.',
    });

    // The request fee changes AFTER v1 — resubmit must pick up the request's
    // CURRENT value (4000), NOT copy v1's stamped 3000.
    await db
      .update(projectRequests)
      .set({ baloFeeBps: 4000 })
      .where(eq(projectRequests.id, request.id));

    const v2 = await proposalsRepository.resubmit({
      relationshipId: relationship.id,
      overview: '<p>v2.</p>',
      pricingMethod: 'fixed',
      priceCents: 2000,
      milestones: [{ title: 'Build', valueCents: 2000 }],
      installments: [{ label: 'Upfront', pct: 100 }],
      clauses: [],
    });

    expect(v2.baloFeeBps).toBe(4000);

    // v1's stamped fee is untouched by the resubmit.
    const [oldRaw] = await db.select().from(proposals).where(eq(proposals.id, v1.id));
    expect(oldRaw?.baloFeeBps).toBe(3000);
  });

  /** `seedChangesRequestedV1`, with two clauses on v1. */
  async function seedChangesRequestedWithClauses(): Promise<{
    relationshipId: string;
    v1Id: string;
  }> {
    const seeded = await seedChangesRequestedV1();
    await db.transaction((tx) =>
      insertClausesTx(tx, seeded.v1Id, [
        { kind: 'assumption', body: 'v1 assumption.' },
        { kind: 'exclusion', body: 'v1 exclusion.' },
      ])
    );
    return seeded;
  }

  const fixedV2 = {
    overview: '<p>v2.</p>',
    pricingMethod: 'fixed' as const,
    priceCents: 2000,
    milestones: [{ title: 'Build', valueCents: 2000 }],
    installments: [{ label: 'Upfront', pct: 100 }],
  };

  it("writes v2's clauses in the same transaction and leaves v1's as they were", async () => {
    const { relationshipId, v1Id } = await seedChangesRequestedWithClauses();

    const v2 = await proposalsRepository.resubmit({
      relationshipId,
      ...fixedV2,
      clauses: [
        { kind: 'exclusion', body: 'Data migration.' },
        { kind: 'additional_term', body: 'Invoices are due in 14 days.' },
        { kind: 'exclusion', body: 'Training.' },
      ],
    });

    const v2Clauses = await proposalClausesRepository.listByProposal(v2.id);
    expect(v2Clauses.map((c) => [c.kind, c.sortOrder, c.body])).toEqual([
      ['exclusion', 0, 'Data migration.'],
      ['exclusion', 1, 'Training.'],
      ['additional_term', 0, 'Invoices are due in 14 days.'],
    ]);
    const v1Clauses = await proposalClausesRepository.listByProposal(v1Id);
    expect(v1Clauses.map((c) => c.body)).toEqual(['v1 assumption.', 'v1 exclusion.']);
  });

  it('a blank clause body rolls the whole resubmit back (23514), leaving v1 current', async () => {
    const { relationshipId, v1Id } = await seedChangesRequestedWithClauses();

    await expect(
      proposalsRepository.resubmit({
        relationshipId,
        ...fixedV2,
        clauses: [{ kind: 'assumption', body: '   ' }],
      })
    ).rejects.toMatchObject({ code: '23514', constraint_name: 'proposal_clause_body_not_blank' });

    const all = await db
      .select()
      .from(proposals)
      .where(eq(proposals.relationshipId, relationshipId));
    expect(all).toHaveLength(1);
    expect(all[0]?.id).toBe(v1Id);
    expect(all[0]?.isCurrent).toBe(true);
    expect(all[0]?.status).toBe('changes_requested');
  });
});

describe('proposalsRepository list / find', () => {
  it('findById returns a live proposal and excludes soft-deleted', async () => {
    const { relationship } = await requestExpertRelationshipFactory({
      values: { status: 'proposal_requested' },
    });
    const proposal = await proposalsRepository.submit({
      relationshipId: relationship.id,
      actorUserId: await seedActorId(),
      overview: '<p>Scope.</p>',
      pricingMethod: 'tm',
      priceCents: 0,
      depositCents: 25000,
      rateCents: 18000,
      cadence: 'monthly',
    });

    expect((await proposalsRepository.findById(proposal.id))?.id).toBe(proposal.id);

    await db.update(proposals).set({ deletedAt: new Date() }).where(eq(proposals.id, proposal.id));
    expect(await proposalsRepository.findById(proposal.id)).toBeUndefined();
  });

  it('listByRequest and listByRelationship return the proposal', async () => {
    const { relationship, projectRequestId } = await requestExpertRelationshipFactory({
      values: { status: 'proposal_requested' },
    });
    const proposal = await proposalsRepository.submit({
      relationshipId: relationship.id,
      actorUserId: await seedActorId(),
      overview: '<p>Scope.</p>',
      pricingMethod: 'tm',
      priceCents: 0,
      depositCents: 25000,
      rateCents: 18000,
      cadence: 'monthly',
    });

    const byRequest = await proposalsRepository.listByRequest(projectRequestId);
    const byRelationship = await proposalsRepository.listByRelationship(relationship.id);

    expect(byRequest.map((p) => p.id)).toContain(proposal.id);
    expect(byRelationship.map((p) => p.id)).toContain(proposal.id);
  });

  it('findCurrentByRelationship returns the is_current row and undefined once soft-deleted', async () => {
    const { relationship } = await requestExpertRelationshipFactory({
      values: { status: 'proposal_requested' },
    });
    const proposal = await proposalsRepository.submit({
      relationshipId: relationship.id,
      actorUserId: await seedActorId(),
      overview: '<p>Scope.</p>',
      pricingMethod: 'tm',
      priceCents: 0,
      depositCents: 25000,
      rateCents: 18000,
      cadence: 'monthly',
    });

    const current = await proposalsRepository.findCurrentByRelationship(relationship.id);
    expect(current?.id).toBe(proposal.id);

    await db.update(proposals).set({ deletedAt: new Date() }).where(eq(proposals.id, proposal.id));
    expect(await proposalsRepository.findCurrentByRelationship(relationship.id)).toBeUndefined();
  });
});

describe('proposals composite-FK backstop', () => {
  it('rejects a proposal whose denormalised project_request_id diverges from the relationship', async () => {
    const { relationship, expertProfileId } = await requestExpertRelationshipFactory({
      values: { status: 'proposal_requested' },
    });
    // A different, valid project request that is NOT this relationship's.
    const { projectRequestId: otherRequestId } = await requestExpertRelationshipFactory();

    // The single-column FK accepts otherRequestId (a real project_requests row), but the
    // composite FK pins (relationship_id, project_request_id) to the relationship's own
    // pair — so a divergent raw insert is rejected. Last DB action (it aborts the tx).
    await expect(
      db.insert(proposals).values({
        relationshipId: relationship.id,
        projectRequestId: otherRequestId,
        expertProfileId,
        status: 'submitted',
        pricingMethod: 'fixed',
        overview: '<p>Divergent.</p>',
        priceCents: 1000,
      })
    ).rejects.toThrow();
  });
});

describe('proposals balo_fee_bps CHECK constraint (proposal_balo_fee_bps_range)', () => {
  it('rejects a fee below the range (-1) with a 23514', async () => {
    await expect(proposalFactory({ values: { baloFeeBps: -1 } })).rejects.toMatchObject({
      code: '23514',
    });
  });

  it('rejects a fee above the range (10001) with a 23514', async () => {
    await expect(proposalFactory({ values: { baloFeeBps: 10_001 } })).rejects.toMatchObject({
      code: '23514',
    });
  });

  it('accepts the lower bound (0)', async () => {
    const { proposal } = await proposalFactory({ values: { baloFeeBps: 0 } });
    expect(proposal.baloFeeBps).toBe(0);
  });

  it('accepts the upper bound (10000)', async () => {
    const { proposal } = await proposalFactory({ values: { baloFeeBps: 10_000 } });
    expect(proposal.baloFeeBps).toBe(10_000);
  });
});

describe('proposalsRepository.createDraft', () => {
  it('inserts the FIRST draft (draft, v1, current) WITHOUT advancing the relationship', async () => {
    const { relationship, projectRequestId, expertProfileId } =
      await requestExpertRelationshipFactory({ values: { status: 'proposal_requested' } });

    const draft = await proposalsRepository.createDraft({
      relationshipId: relationship.id,
      overview: '<p>Working draft…</p>',
      pricingMethod: 'fixed',
      priceCents: 0,
    });

    // Denormalised ids read from the locked relationship row (not caller-supplied).
    expect(draft.relationshipId).toBe(relationship.id);
    expect(draft.projectRequestId).toBe(projectRequestId);
    expect(draft.expertProfileId).toBe(expertProfileId);
    expect(draft.status).toBe('draft');
    expect(draft.version).toBe(1);
    expect(draft.isCurrent).toBe(true);
    expect(draft.priceCents).toBe(0);
    expect(draft.currency).toBe('aud'); // default
    expect(draft.submittedAt).toBeInstanceOf(Date); // creation-time stamp (re-stamped on submit)

    // The relationship is NOT advanced — drafts are private.
    const reloaded = await requestExpertRelationshipsRepository.findById(relationship.id);
    expect(reloaded?.status).toBe('proposal_requested');
  });

  it('honours an explicit currency + the T&M header fields on a draft', async () => {
    const { relationship } = await requestExpertRelationshipFactory({
      values: { status: 'proposal_requested' },
    });

    const draft = await proposalsRepository.createDraft({
      relationshipId: relationship.id,
      overview: '<p>T&M draft.</p>',
      pricingMethod: 'tm',
      priceCents: 0,
      currency: 'usd',
      timeframeWeeks: 8,
      depositCents: 50000,
      rateCents: 20000,
      cadence: 'fortnightly',
    });

    expect(draft.status).toBe('draft');
    expect(draft.pricingMethod).toBe('tm');
    expect(draft.currency).toBe('usd');
    expect(draft.timeframeWeeks).toBe(8);
    expect(draft.depositCents).toBe(50000);
    expect(draft.rateCents).toBe(20000);
    expect(draft.cadence).toBe('fortnightly');
  });

  it('snapshots the request baloFeeBps onto the draft (default 2500)', async () => {
    const { relationship } = await requestExpertRelationshipFactory({
      values: { status: 'proposal_requested' },
    });

    const draft = await proposalsRepository.createDraft({
      relationshipId: relationship.id,
      overview: '<p>Default-fee draft.</p>',
      pricingMethod: 'fixed',
      priceCents: 0,
    });

    expect(draft.baloFeeBps).toBe(2500);
  });

  it('snapshots a NON-default request baloFeeBps onto the draft (proves it reads the request)', async () => {
    // Seed a request carrying a non-default fee, then hang a relationship off it.
    const request = await projectRequestFactory({ baloFeeBps: 3000 });
    if (request.expertProfileId === null) {
      throw new Error('seeded direct request must have an expert');
    }
    const { relationship } = await requestExpertRelationshipFactory({
      projectRequestId: request.id,
      expertProfileId: request.expertProfileId,
      values: { status: 'proposal_requested' },
    });

    const draft = await proposalsRepository.createDraft({
      relationshipId: relationship.id,
      overview: '<p>Non-default-fee draft.</p>',
      pricingMethod: 'fixed',
      priceCents: 0,
    });

    expect(draft.baloFeeBps).toBe(3000);
  });

  it('throws a 23505 (one-current) when a current proposal already exists for the relationship', async () => {
    // Seed an existing current proposal directly on the relationship.
    const { relationshipId } = await proposalFactory({ values: { status: 'draft' } });

    // A second current draft for the same relationship trips
    // `proposal_current_per_relationship_idx`.
    await expect(
      proposalsRepository.createDraft({
        relationshipId,
        overview: '<p>Second draft — should collide.</p>',
        pricingMethod: 'fixed',
        priceCents: 0,
      })
    ).rejects.toThrow();

    // Still exactly one current live row.
    const current = await db
      .select()
      .from(proposals)
      .where(
        and(
          eq(proposals.relationshipId, relationshipId),
          eq(proposals.isCurrent, true),
          isNull(proposals.deletedAt)
        )
      );
    expect(current).toHaveLength(1);
  });

  it('throws for an unknown relationship id', async () => {
    await expect(
      proposalsRepository.createDraft({
        relationshipId: randomUUID(),
        overview: '<p>No relationship.</p>',
        pricingMethod: 'fixed',
        priceCents: 0,
      })
    ).rejects.toThrow();
  });

  // ── The track must still be OPEN (BAL-540 fix round / Qodo #10) ────────────────────
  // Before this guard, an in-flight composer autosave landing AFTER a close or a track
  // decline had COMMITTED inserted a fresh `draft` onto a terminal track — an open
  // proposal on a request nothing will ever look at again. NOTE the honest scope: this
  // closes the POST-COMMIT half only. The race half (autosave holding the relationship
  // lock while `close()` sits between its proposal snapshot and its relationship lock)
  // is still open by design and is documented on `createDraft` and on `close()`.

  it('REFUSES a draft on a declined relationship (post-commit half of the decline race)', async () => {
    const { relationship } = await requestExpertRelationshipFactory({
      values: { status: 'proposal_requested' },
    });

    // The real path: the client declines the track, the transaction commits, and the
    // expert's debounced autosave lands afterwards.
    await requestExpertRelationshipsRepository.declineTrack({
      relationshipId: relationship.id,
      actorUserId: await seedActorId(),
      reason: 'client_declined',
    });

    await expect(
      proposalsRepository.createDraft({
        relationshipId: relationship.id,
        overview: '<p>Stale autosave after the decline.</p>',
        pricingMethod: 'fixed',
        priceCents: 0,
      })
    ).rejects.toBeInstanceOf(ProposalTrackNotOpenError);

    // NOTHING was written — the guard runs before the insert.
    const rows = await db
      .select()
      .from(proposals)
      .where(and(eq(proposals.relationshipId, relationship.id), isNull(proposals.deletedAt)));
    expect(rows).toHaveLength(0);
  });

  it('carries reason `relationship_declined` on the declined-track refusal', async () => {
    const { relationship } = await requestExpertRelationshipFactory({
      values: { status: 'proposal_requested' },
    });
    await requestExpertRelationshipsRepository.declineTrack({
      relationshipId: relationship.id,
      actorUserId: await seedActorId(),
      reason: 'balo_declined',
    });

    await expect(
      proposalsRepository.createDraft({
        relationshipId: relationship.id,
        overview: '<p>Stale.</p>',
        pricingMethod: 'fixed',
        priceCents: 0,
      })
    ).rejects.toMatchObject({
      name: 'ProposalTrackNotOpenError',
      reason: 'relationship_declined',
      relationshipId: relationship.id,
    });
  });

  it('REFUSES on the `declinedAt` STAMP alone, even with a stale live status', async () => {
    // ⚠ EVIDENCE, NOT ABSENCE. Today the label and the stamp are written in ONE `.set()`, so
    // this row is not producible through the repository — it is forced directly, exactly
    // because the guard must not depend on those two halves never drifting. A track somebody
    // ended is ended whichever witness survived.
    const { relationship } = await requestExpertRelationshipFactory({
      values: { status: 'proposal_requested' },
    });
    await db
      .update(requestExpertRelationships)
      .set({ declinedAt: new Date() })
      .where(eq(requestExpertRelationships.id, relationship.id));

    await expect(
      proposalsRepository.createDraft({
        relationshipId: relationship.id,
        overview: '<p>Stale autosave onto an inconsistent row.</p>',
        pricingMethod: 'fixed',
        priceCents: 0,
      })
    ).rejects.toMatchObject({
      name: 'ProposalTrackNotOpenError',
      reason: 'relationship_declined',
      relationshipId: relationship.id,
    });

    const rows = await db
      .select()
      .from(proposals)
      .where(and(eq(proposals.relationshipId, relationship.id), isNull(proposals.deletedAt)));
    expect(rows).toHaveLength(0);
  });

  it('REFUSES a draft on a LIVE relationship whose parent request is closed', async () => {
    const { relationship, projectRequestId } = await requestExpertRelationshipFactory({
      values: { status: 'proposal_requested' },
    });

    // ⚠ The request is flipped DIRECTLY, deliberately: `close()` declines every live track
    // on its way past, so going through it would trip the FIRST arm and leave the
    // request-status arm unexercised. A live relationship on a `closed` request is not a
    // contrived state — it is exactly `close()`'s own documented KNOWN RESIDUAL (a
    // relationship inserted between the cascade's snapshot and its commit).
    await db
      .update(projectRequests)
      .set({ status: 'closed' })
      .where(eq(projectRequests.id, projectRequestId));

    await expect(
      proposalsRepository.createDraft({
        relationshipId: relationship.id,
        overview: '<p>Stale autosave after the close.</p>',
        pricingMethod: 'fixed',
        priceCents: 0,
      })
    ).rejects.toMatchObject({
      name: 'ProposalTrackNotOpenError',
      reason: 'request_closed',
      relationshipId: relationship.id,
    });

    const rows = await db
      .select()
      .from(proposals)
      .where(and(eq(proposals.relationshipId, relationship.id), isNull(proposals.deletedAt)));
    expect(rows).toHaveLength(0);
  });

  it('still allows a draft on every NON-terminal relationship status (the guard is narrow)', async () => {
    for (const status of ['invited', 'eoi_submitted', 'proposal_requested'] as const) {
      const { relationship } = await requestExpertRelationshipFactory({ values: { status } });
      const draft = await proposalsRepository.createDraft({
        relationshipId: relationship.id,
        overview: `<p>Draft from ${status}.</p>`,
        pricingMethod: 'fixed',
        priceCents: 0,
      });
      expect(draft.status).toBe('draft');
    }
  });
});

describe('proposalsRepository.updateDraft', () => {
  it('updates the header fields of a current draft, keeping it a draft', async () => {
    const { relationship } = await requestExpertRelationshipFactory({
      values: { status: 'proposal_requested' },
    });
    const draft = await proposalsRepository.createDraft({
      relationshipId: relationship.id,
      overview: '<p>v0.</p>',
      pricingMethod: 'fixed',
      priceCents: 0,
    });
    const before = draft.updatedAt;

    const updated = await proposalsRepository.updateDraft({
      proposalId: draft.id,
      overview: '<p>Revised overview.</p>',
      pricingMethod: 'tm',
      priceCents: 750000,
      currency: 'usd',
      timeframeWeeks: 12,
      depositCents: 100000,
      rateCents: 25000,
      cadence: 'monthly',
    });

    expect(updated.id).toBe(draft.id);
    expect(updated.status).toBe('draft'); // still a draft
    expect(updated.overview).toBe('<p>Revised overview.</p>');
    expect(updated.pricingMethod).toBe('tm');
    expect(updated.priceCents).toBe(750000);
    expect(updated.currency).toBe('usd');
    expect(updated.timeframeWeeks).toBe(12);
    expect(updated.depositCents).toBe(100000);
    expect(updated.rateCents).toBe(25000);
    expect(updated.cadence).toBe('monthly');
    expect(updated.updatedAt.getTime()).toBeGreaterThanOrEqual(before.getTime());
  });

  it('clears every optional header column when it is sent as null', async () => {
    const { relationship } = await requestExpertRelationshipFactory({
      values: { status: 'proposal_requested' },
    });
    const draft = await proposalsRepository.createDraft({
      relationshipId: relationship.id,
      overview: '<p>T&amp;M draft.</p>',
      pricingMethod: 'tm',
      priceCents: 500000,
      timeframeWeeks: 6,
      depositCents: 100000,
      rateCents: 25000,
      cadence: 'fortnightly',
    });
    expect(draft.timeframeWeeks).toBe(6);
    expect(draft.depositCents).toBe(100000);
    expect(draft.rateCents).toBe(25000);
    expect(draft.cadence).toBe('fortnightly');

    await proposalsRepository.updateDraft({
      proposalId: draft.id,
      overview: '<p>Switched to Fixed.</p>',
      pricingMethod: 'fixed',
      priceCents: 500000,
      timeframeWeeks: null,
      depositCents: null,
      rateCents: null,
      cadence: null,
    });

    const [raw] = await db.select().from(proposals).where(eq(proposals.id, draft.id));
    expect(raw?.pricingMethod).toBe('fixed');
    expect(raw?.timeframeWeeks).toBeNull();
    expect(raw?.depositCents).toBeNull();
    expect(raw?.rateCents).toBeNull();
    expect(raw?.cadence).toBeNull();
  });

  it('leaves an optional header column unchanged when it is omitted', async () => {
    const { relationship } = await requestExpertRelationshipFactory({
      values: { status: 'proposal_requested' },
    });
    const draft = await proposalsRepository.createDraft({
      relationshipId: relationship.id,
      overview: '<p>v0.</p>',
      pricingMethod: 'fixed',
      priceCents: 0,
      timeframeWeeks: 3,
    });

    await proposalsRepository.updateDraft({
      proposalId: draft.id,
      overview: '<p>v1.</p>',
      pricingMethod: 'fixed',
      priceCents: 1000,
    });

    const [raw] = await db.select().from(proposals).where(eq(proposals.id, draft.id));
    expect(raw?.timeframeWeeks).toBe(3);
  });

  it('leaves baloFeeBps unchanged (fee is immutable within a version)', async () => {
    // Seed a request with a non-default fee so the snapshot is observable.
    const request = await projectRequestFactory({ baloFeeBps: 3000 });
    if (request.expertProfileId === null) {
      throw new Error('seeded direct request must have an expert');
    }
    const { relationship } = await requestExpertRelationshipFactory({
      projectRequestId: request.id,
      expertProfileId: request.expertProfileId,
      values: { status: 'proposal_requested' },
    });
    const draft = await proposalsRepository.createDraft({
      relationshipId: relationship.id,
      overview: '<p>v0.</p>',
      pricingMethod: 'fixed',
      priceCents: 0,
    });
    expect(draft.baloFeeBps).toBe(3000);

    // Mutate the request's fee AFTER the draft snapshot — updateDraft must NOT
    // re-read or change the proposal's stamped fee.
    await db
      .update(projectRequests)
      .set({ baloFeeBps: 4000 })
      .where(eq(projectRequests.id, request.id));

    const updated = await proposalsRepository.updateDraft({
      proposalId: draft.id,
      overview: '<p>Revised.</p>',
      pricingMethod: 'fixed',
      priceCents: 5000,
    });

    expect(updated.baloFeeBps).toBe(3000);
  });

  it('rejects (ProposalNotDraftError) a non-draft (submitted) row and leaves it untouched', async () => {
    const { proposal } = await proposalFactory({ values: { status: 'submitted' } });

    await expect(
      proposalsRepository.updateDraft({
        proposalId: proposal.id,
        overview: '<p>Stale autosave that must NOT land.</p>',
        pricingMethod: 'fixed',
        priceCents: 999999,
      })
    ).rejects.toBeInstanceOf(ProposalNotDraftError);

    // The submitted proposal is unchanged on disk.
    const [raw] = await db.select().from(proposals).where(eq(proposals.id, proposal.id));
    expect(raw?.status).toBe('submitted');
    expect(raw?.overview).toBe(proposal.overview);
    expect(raw?.priceCents).toBe(proposal.priceCents);
  });

  it('rejects (ProposalNotDraftError) a soft-deleted draft', async () => {
    const { relationship } = await requestExpertRelationshipFactory({
      values: { status: 'proposal_requested' },
    });
    const draft = await proposalsRepository.createDraft({
      relationshipId: relationship.id,
      overview: '<p>To be soft-deleted.</p>',
      pricingMethod: 'fixed',
      priceCents: 0,
    });
    await db.update(proposals).set({ deletedAt: new Date() }).where(eq(proposals.id, draft.id));

    await expect(
      proposalsRepository.updateDraft({
        proposalId: draft.id,
        overview: '<p>Should not apply.</p>',
        pricingMethod: 'fixed',
        priceCents: 1000,
      })
    ).rejects.toBeInstanceOf(ProposalNotDraftError);
  });

  it('throws ProposalNotDraftError for an unknown id', async () => {
    await expect(
      proposalsRepository.updateDraft({
        proposalId: randomUUID(),
        overview: '<p>No such proposal.</p>',
        pricingMethod: 'fixed',
        priceCents: 0,
      })
    ).rejects.toBeInstanceOf(ProposalNotDraftError);
  });
});

describe('proposalsRepository.promoteToSubmit', () => {
  it('promotes draft→submitted, advances the relationship, and re-stamps submittedAt to ~now', async () => {
    const { relationship } = await requestExpertRelationshipFactory({
      values: { status: 'proposal_requested' },
    });
    // BAL-293: promoteToSubmit re-reads children + asserts coherence. A coherent
    // header-only draft is `tm` (rate + cadence, no installments) — keeps this
    // test focused on the status/submittedAt/relationship-advance behaviour.
    const draft = await proposalsRepository.createDraft({
      relationshipId: relationship.id,
      overview: '<p>Ready to submit.</p>',
      pricingMethod: 'tm',
      priceCents: 0,
      depositCents: 25000,
      rateCents: 18000,
      cadence: 'monthly',
    });
    const draftSubmittedAt = draft.submittedAt; // creation-time stamp

    // Backdate the draft's submittedAt so the re-stamp is observably newer.
    const past = new Date(Date.now() - 60_000);
    await db.update(proposals).set({ submittedAt: past }).where(eq(proposals.id, draft.id));

    const before = Date.now();
    const submitted = await proposalsRepository.promoteToSubmit({
      proposalId: draft.id,
      relationshipId: relationship.id,
      actorUserId: await seedActorId(),
    });
    const after = Date.now();

    expect(submitted.id).toBe(draft.id); // same row — no new version
    expect(submitted.status).toBe('submitted');
    expect(submitted.isCurrent).toBe(true); // unchanged (no flip)
    expect(submitted.version).toBe(1);

    // submittedAt re-stamped to ~now (newer than both the backdated value and the
    // original creation-time stamp).
    expect(submitted.submittedAt.getTime()).toBeGreaterThan(past.getTime());
    expect(submitted.submittedAt.getTime()).toBeGreaterThanOrEqual(
      draftSubmittedAt.getTime() - 1000
    );
    expect(submitted.submittedAt.getTime()).toBeGreaterThanOrEqual(before - 1000);
    expect(submitted.submittedAt.getTime()).toBeLessThanOrEqual(after + 1000);

    // The relationship spine advanced.
    const reloaded = await requestExpertRelationshipsRepository.findById(relationship.id);
    expect(reloaded?.status).toBe('proposal_submitted');

    // Exactly one current live row, and it is the same proposal.
    const current = await db
      .select()
      .from(proposals)
      .where(
        and(
          eq(proposals.relationshipId, relationship.id),
          eq(proposals.isCurrent, true),
          isNull(proposals.deletedAt)
        )
      );
    expect(current).toHaveLength(1);
    expect(current[0]?.id).toBe(draft.id);
  });

  it('rejects (InvalidProposalTransitionError) when the proposal is not a draft', async () => {
    // A non-draft (submitted) proposal whose relationship is still
    // proposal_requested: the relationship spine advances first, then the proposal
    // flip is rejected because expectedFrom:'draft' mismatches → whole tx rolls back.
    const { relationship, projectRequestId, expertProfileId } =
      await requestExpertRelationshipFactory({ values: { status: 'proposal_requested' } });
    // Coherent `tm` header (rate + cadence) so promoteToSubmit's coherence guard
    // passes and the test reaches the transition guard it is exercising.
    const [proposal] = await db
      .insert(proposals)
      .values({
        relationshipId: relationship.id,
        projectRequestId,
        expertProfileId,
        status: 'submitted',
        pricingMethod: 'tm',
        overview: '<p>Already submitted — cannot promote a non-draft.</p>',
        // BAL-294: tm + no milestones derives a total of 0, so priceCents must be 0
        // for the coherence guard to pass and let the transition guard fire.
        priceCents: 0,
        rateCents: 18000,
        cadence: 'monthly',
      })
      .returning();
    if (proposal === undefined) throw new Error('proposal insert failed');

    await expect(
      proposalsRepository.promoteToSubmit({
        proposalId: proposal.id,
        relationshipId: relationship.id,
        actorUserId: await seedActorId(),
      })
    ).rejects.toBeInstanceOf(InvalidProposalTransitionError);

    // Nothing moved: proposal still submitted, relationship rolled back to requested.
    const [raw] = await db.select().from(proposals).where(eq(proposals.id, proposal.id));
    expect(raw?.status).toBe('submitted');
    const reloaded = await requestExpertRelationshipsRepository.findById(relationship.id);
    expect(reloaded?.status).toBe('proposal_requested');
  });

  it('rejects (InvalidRelationshipTransitionError) and rolls back when the relationship is not at proposal_requested', async () => {
    // Relationship already at proposal_submitted; a fresh draft sitting under it.
    const { relationship, projectRequestId, expertProfileId } =
      await requestExpertRelationshipFactory({ values: { status: 'proposal_submitted' } });
    const [draft] = await db
      .insert(proposals)
      .values({
        relationshipId: relationship.id,
        projectRequestId,
        expertProfileId,
        status: 'draft',
        pricingMethod: 'fixed',
        overview: '<p>Draft under an already-advanced relationship.</p>',
        priceCents: 1000,
      })
      .returning();
    if (draft === undefined) throw new Error('draft insert failed');

    await expect(
      proposalsRepository.promoteToSubmit({
        proposalId: draft.id,
        relationshipId: relationship.id,
        actorUserId: await seedActorId(),
      })
    ).rejects.toBeInstanceOf(InvalidRelationshipTransitionError);

    // The proposal status did NOT flip (relationship advance failed first → rollback).
    const [raw] = await db.select().from(proposals).where(eq(proposals.id, draft.id));
    expect(raw?.status).toBe('draft');
  });

  it('throws for an unknown proposal id (relationship advanced, proposal missing → rollback)', async () => {
    const { relationship } = await requestExpertRelationshipFactory({
      values: { status: 'proposal_requested' },
    });

    await expect(
      proposalsRepository.promoteToSubmit({
        proposalId: randomUUID(),
        relationshipId: relationship.id,
        actorUserId: await seedActorId(),
      })
    ).rejects.toThrow();

    // The relationship advance rolled back with the failed proposal flip.
    const reloaded = await requestExpertRelationshipsRepository.findById(relationship.id);
    expect(reloaded?.status).toBe('proposal_requested');
  });
});

// ── BAL-293: transition-time coherence guard (rollback proofs) ───────────────

/**
 * Seed a live `draft` proposal sitting under a relationship at `proposal_requested`
 * — the state `promoteToSubmit` consumes. Inserts the proposal directly (bypassing
 * createDraft) so the pricing fields can be set freely. Returns ids for child
 * seeding + assertions.
 */
async function seedPromotableDraft(values: {
  pricingMethod: 'fixed' | 'tm';
  priceCents?: number;
  depositCents?: number | null;
  rateCents?: number | null;
  cadence?: 'monthly' | 'fortnightly' | null;
}): Promise<{ proposalId: string; relationshipId: string }> {
  const { relationship, projectRequestId, expertProfileId } =
    await requestExpertRelationshipFactory({ values: { status: 'proposal_requested' } });
  const [draft] = await db
    .insert(proposals)
    .values({
      relationshipId: relationship.id,
      projectRequestId,
      expertProfileId,
      status: 'draft',
      pricingMethod: values.pricingMethod,
      overview: '<p>Draft to be promoted.</p>',
      priceCents: values.priceCents ?? 100_000,
      depositCents: values.depositCents ?? undefined,
      rateCents: values.rateCents ?? undefined,
      cadence: values.cadence ?? undefined,
    })
    .returning();
  if (draft === undefined) throw new Error('draft insert failed');
  return { proposalId: draft.id, relationshipId: relationship.id };
}

describe('proposalsRepository.promoteToSubmit — coherence guard (BAL-293)', () => {
  it('rejects a fixed draft whose installments sum to 90 (installments_not_100), leaving it a draft', async () => {
    const { proposalId, relationshipId } = await seedPromotableDraft({ pricingMethod: 'fixed' });
    await proposalMilestonesRepository.setForProposal({
      proposalId,
      milestones: [{ title: 'Build', valueCents: 50_000 }],
    });
    await proposalPaymentInstallmentsRepository.setForProposal({
      proposalId,
      installments: [
        { label: 'Upfront', pct: 60 },
        { label: 'End', pct: 30 },
      ],
    });

    await expect(
      proposalsRepository.promoteToSubmit({
        proposalId,
        relationshipId,
        actorUserId: await seedActorId(),
      })
    ).rejects.toBeInstanceOf(ProposalCoherenceError);

    const [raw] = await db.select().from(proposals).where(eq(proposals.id, proposalId));
    expect(raw?.status).toBe('draft');
    const rel = await requestExpertRelationshipsRepository.findById(relationshipId);
    expect(rel?.status).toBe('proposal_requested');
  });

  it('rejects a fixed draft with no installments (fixed_requires_installments)', async () => {
    const { proposalId, relationshipId } = await seedPromotableDraft({ pricingMethod: 'fixed' });
    await proposalMilestonesRepository.setForProposal({
      proposalId,
      milestones: [{ title: 'Build', valueCents: 50_000 }],
    });

    const err = await proposalsRepository
      .promoteToSubmit({ proposalId, relationshipId, actorUserId: await seedActorId() })
      .catch((error: unknown) => error);
    expect(err).toBeInstanceOf(ProposalCoherenceError);
    expect((err as ProposalCoherenceError).rule).toBe('fixed_requires_installments');

    const [raw] = await db.select().from(proposals).where(eq(proposals.id, proposalId));
    expect(raw?.status).toBe('draft');
  });

  it('rejects a tm draft that carries installments (tm_has_installments)', async () => {
    const { proposalId, relationshipId } = await seedPromotableDraft({
      pricingMethod: 'tm',
      depositCents: 25_000,
      rateCents: 18_000,
      cadence: 'monthly',
    });
    await proposalPaymentInstallmentsRepository.setForProposal({
      proposalId,
      installments: [{ label: 'Upfront', pct: 100 }],
    });

    const err = await proposalsRepository
      .promoteToSubmit({ proposalId, relationshipId, actorUserId: await seedActorId() })
      .catch((error: unknown) => error);
    expect(err).toBeInstanceOf(ProposalCoherenceError);
    expect((err as ProposalCoherenceError).rule).toBe('tm_has_installments');

    const [raw] = await db.select().from(proposals).where(eq(proposals.id, proposalId));
    expect(raw?.status).toBe('draft');
  });

  it('rejects a tm draft missing a rate (tm_missing_rate)', async () => {
    const { proposalId, relationshipId } = await seedPromotableDraft({
      pricingMethod: 'tm',
      depositCents: 25_000,
      rateCents: null,
      cadence: 'monthly',
    });

    const err = await proposalsRepository
      .promoteToSubmit({ proposalId, relationshipId, actorUserId: await seedActorId() })
      .catch((error: unknown) => error);
    expect(err).toBeInstanceOf(ProposalCoherenceError);
    expect((err as ProposalCoherenceError).rule).toBe('tm_missing_rate');

    const [raw] = await db.select().from(proposals).where(eq(proposals.id, proposalId));
    expect(raw?.status).toBe('draft');
  });

  it('rejects a fixed draft whose milestone values exceed the price (fixed_milestone_values_exceed_price)', async () => {
    const { proposalId, relationshipId } = await seedPromotableDraft({
      pricingMethod: 'fixed',
      priceCents: 100_000,
    });
    await proposalMilestonesRepository.setForProposal({
      proposalId,
      milestones: [{ title: 'Build', valueCents: 100_001 }],
    });
    await proposalPaymentInstallmentsRepository.setForProposal({
      proposalId,
      installments: [{ label: 'Upfront', pct: 100 }],
    });

    const err = await proposalsRepository
      .promoteToSubmit({ proposalId, relationshipId, actorUserId: await seedActorId() })
      .catch((error: unknown) => error);
    expect(err).toBeInstanceOf(ProposalCoherenceError);
    expect((err as ProposalCoherenceError).rule).toBe('fixed_milestone_values_exceed_price');

    const [raw] = await db.select().from(proposals).where(eq(proposals.id, proposalId));
    expect(raw?.status).toBe('draft');
    const rel = await requestExpertRelationshipsRepository.findById(relationshipId);
    expect(rel?.status).toBe('proposal_requested');
  });

  it('PROMOTES a coherent fixed draft (installments=100, milestone values sum to the price)', async () => {
    const { proposalId, relationshipId } = await seedPromotableDraft({
      pricingMethod: 'fixed',
      priceCents: 100_000,
    });
    await proposalMilestonesRepository.setForProposal({
      proposalId,
      milestones: [
        { title: 'Discovery', valueCents: 60_000 },
        { title: 'Build', valueCents: 40_000 },
      ],
    });
    await proposalPaymentInstallmentsRepository.setForProposal({
      proposalId,
      installments: [
        { label: 'Upfront', pct: 50 },
        { label: 'End', pct: 50 },
      ],
    });

    const submitted = await proposalsRepository.promoteToSubmit({
      proposalId,
      relationshipId,
      actorUserId: await seedActorId(),
    });
    expect(submitted.status).toBe('submitted');
    const rel = await requestExpertRelationshipsRepository.findById(relationshipId);
    expect(rel?.status).toBe('proposal_submitted');
  });
});

describe('proposalsRepository.submit — coherence guard (BAL-293)', () => {
  it('rejects a legacy header-only fixed submit (fixed_requires_installments) and rolls back', async () => {
    const { relationship } = await requestExpertRelationshipFactory({
      values: { status: 'proposal_requested' },
    });

    const err = await proposalsRepository
      .submit({
        relationshipId: relationship.id,
        actorUserId: await seedActorId(),
        overview: '<p>Header-only fixed — no installments.</p>',
        pricingMethod: 'fixed',
        priceCents: 100_000,
      })
      .catch((error: unknown) => error);
    expect(err).toBeInstanceOf(ProposalCoherenceError);
    expect((err as ProposalCoherenceError).rule).toBe('fixed_requires_installments');

    // Nothing persisted; relationship un-advanced.
    const rows = await db
      .select()
      .from(proposals)
      .where(eq(proposals.relationshipId, relationship.id));
    expect(rows).toHaveLength(0);
    const rel = await requestExpertRelationshipsRepository.findById(relationship.id);
    expect(rel?.status).toBe('proposal_requested');
  });

  it('ACCEPTS a coherent tm header submit (rate + cadence, no installments)', async () => {
    const { relationship } = await requestExpertRelationshipFactory({
      values: { status: 'proposal_requested' },
    });

    const proposal = await proposalsRepository.submit({
      relationshipId: relationship.id,
      actorUserId: await seedActorId(),
      overview: '<p>T&M scope.</p>',
      pricingMethod: 'tm',
      priceCents: 0,
      depositCents: 25_000,
      rateCents: 18_000,
      cadence: 'monthly',
    });
    expect(proposal.status).toBe('submitted');
    expect(proposal.pricingMethod).toBe('tm');
  });
});

describe('proposalsRepository.accept — coherence guard (BAL-293)', () => {
  it('rejects accepting an incoherent submitted fixed proposal (installments sum 90), leaving it submitted', async () => {
    const { relationship } = await requestExpertRelationshipFactory({
      values: { status: 'proposal_requested' },
    });
    // A coherent tm submit gets us a submitted/current proposal with a clean spine,
    // then we mutate it into an incoherent FIXED proposal on disk + seed bad children.
    const proposal = await proposalsRepository.submit({
      relationshipId: relationship.id,
      actorUserId: await seedActorId(),
      overview: '<p>Scope.</p>',
      pricingMethod: 'tm',
      priceCents: 0,
      depositCents: 25_000,
      rateCents: 18_000,
      cadence: 'monthly',
    });
    await db.update(proposals).set({ pricingMethod: 'fixed' }).where(eq(proposals.id, proposal.id));
    await seedChildrenOnSubmitted(proposal.id, {
      installments: [
        { label: 'Upfront', pct: 60 },
        { label: 'End', pct: 30 },
      ],
    });

    const err = await proposalsRepository
      .accept({ id: proposal.id, actorUserId: await seedActorId(), termsVersion: TERMS_VERSION })
      .catch((error: unknown) => error);
    expect(err).toBeInstanceOf(ProposalCoherenceError);
    expect((err as ProposalCoherenceError).rule).toBe('installments_not_100');

    // Proposal stays submitted, relationship stays proposal_submitted.
    const [raw] = await db.select().from(proposals).where(eq(proposals.id, proposal.id));
    expect(raw?.status).toBe('submitted');
    expect(raw?.acceptedAt).toBeNull();
    const rel = await requestExpertRelationshipsRepository.findById(relationship.id);
    expect(rel?.status).toBe('proposal_submitted');
  });

  it('ACCEPTS a coherent submitted fixed proposal (installments=100, milestone values ≤ price)', async () => {
    const { relationship } = await requestExpertRelationshipFactory({
      values: { status: 'proposal_requested' },
    });
    const proposal = await proposalsRepository.submit({
      relationshipId: relationship.id,
      actorUserId: await seedActorId(),
      overview: '<p>Scope.</p>',
      pricingMethod: 'tm',
      priceCents: 0,
      depositCents: 25_000,
      rateCents: 18_000,
      cadence: 'monthly',
    });
    // Turn it into a coherent FIXED proposal with valid children. The submit above
    // was a tm header (price 0, no milestones — BAL-294); a Fixed total is an
    // expert-typed figure, so set priceCents to the Fixed total on disk too.
    await db
      .update(proposals)
      .set({ pricingMethod: 'fixed', priceCents: 100_000 })
      .where(eq(proposals.id, proposal.id));
    await seedChildrenOnSubmitted(proposal.id, {
      milestones: [{ title: 'Build', valueCents: 100_000 }],
      installments: [{ label: 'Upfront', pct: 100 }],
    });

    const accepted = await proposalsRepository.accept({
      id: proposal.id,
      actorUserId: await seedActorId(),
      termsVersion: TERMS_VERSION,
    });
    expect(accepted.status).toBe('accepted');
    expect(accepted.acceptedAt).toBeInstanceOf(Date);
  });
});

describe('proposalsRepository.resubmit — coherence guard (BAL-293)', () => {
  it('rejects an incoherent resubmit payload (installments sum 90): v1 stays current, no v2 row or children', async () => {
    const { relationship } = await requestExpertRelationshipFactory({
      values: { status: 'proposal_requested' },
    });
    const v1 = await proposalsRepository.submit({
      relationshipId: relationship.id,
      actorUserId: await seedActorId(),
      overview: '<p>v1.</p>',
      pricingMethod: 'tm',
      priceCents: 0,
      depositCents: 0,
      rateCents: 18_000,
      cadence: 'monthly',
    });
    const client = await userFactory();
    await proposalsRepository.requestChanges({
      proposalId: v1.id,
      requestedByUserId: client.id,
      note: 'Revise pricing.',
    });

    const err = await proposalsRepository
      .resubmit({
        relationshipId: relationship.id,
        overview: '<p>v2.</p>',
        pricingMethod: 'fixed',
        priceCents: 100_000,
        milestones: [{ title: 'Build', valueCents: 50_000 }],
        installments: [
          { label: 'Upfront', pct: 60 },
          { label: 'End', pct: 30 },
        ],
        clauses: [],
      })
      .catch((error: unknown) => error);
    expect(err).toBeInstanceOf(ProposalCoherenceError);
    expect((err as ProposalCoherenceError).rule).toBe('installments_not_100');

    // v1 still current + changes_requested; no v2 row.
    const all = await db
      .select()
      .from(proposals)
      .where(eq(proposals.relationshipId, relationship.id));
    expect(all).toHaveLength(1);
    const [raw] = all;
    expect(raw?.id).toBe(v1.id);
    expect(raw?.isCurrent).toBe(true);
    expect(raw?.status).toBe('changes_requested');
  });

  it('SUCCEEDS with a coherent resubmit payload (sum 100)', async () => {
    const { relationship } = await requestExpertRelationshipFactory({
      values: { status: 'proposal_requested' },
    });
    const v1 = await proposalsRepository.submit({
      relationshipId: relationship.id,
      actorUserId: await seedActorId(),
      overview: '<p>v1.</p>',
      pricingMethod: 'tm',
      priceCents: 0,
      depositCents: 0,
      rateCents: 18_000,
      cadence: 'monthly',
    });
    const client = await userFactory();
    await proposalsRepository.requestChanges({
      proposalId: v1.id,
      requestedByUserId: client.id,
      note: 'Revise.',
    });

    const v2 = await proposalsRepository.resubmit({
      relationshipId: relationship.id,
      overview: '<p>v2.</p>',
      pricingMethod: 'fixed',
      priceCents: 100_000,
      milestones: [{ title: 'Build', valueCents: 100_000 }],
      installments: [
        { label: 'Upfront', pct: 50 },
        { label: 'End', pct: 50 },
      ],
      clauses: [],
    });
    expect(v2.version).toBe(2);
    expect(v2.status).toBe('submitted');
    expect(v2.isCurrent).toBe(true);
  });
});

describe('proposalsRepository drafts stay free of the coherence guard (BAL-293)', () => {
  it('createDraft saves an incomplete fixed draft (price 0, no installments) without throwing', async () => {
    const { relationship } = await requestExpertRelationshipFactory({
      values: { status: 'proposal_requested' },
    });

    const draft = await proposalsRepository.createDraft({
      relationshipId: relationship.id,
      overview: '<p>Incomplete draft.</p>',
      pricingMethod: 'fixed',
      priceCents: 0,
    });
    expect(draft.status).toBe('draft');
    expect(draft.priceCents).toBe(0);
  });

  it('updateDraft saves an incomplete fixed draft (no installments / no values) without throwing', async () => {
    const { relationship } = await requestExpertRelationshipFactory({
      values: { status: 'proposal_requested' },
    });
    const draft = await proposalsRepository.createDraft({
      relationshipId: relationship.id,
      overview: '<p>v0.</p>',
      pricingMethod: 'fixed',
      priceCents: 0,
    });

    const updated = await proposalsRepository.updateDraft({
      proposalId: draft.id,
      overview: '<p>Still incomplete.</p>',
      pricingMethod: 'fixed',
      priceCents: 0,
    });
    expect(updated.status).toBe('draft');
  });
});

// ── Fixed pricing completeness at submit time (price > 0; values all-or-none = price) ──

/** The promote was refused: the proposal is still a draft and the spine did not move. */
async function expectStillDraft(proposalId: string, relationshipId: string): Promise<void> {
  const [raw] = await db.select().from(proposals).where(eq(proposals.id, proposalId));
  expect(raw?.status).toBe('draft');
  const rel = await requestExpertRelationshipsRepository.findById(relationshipId);
  expect(rel?.status).toBe('proposal_requested');
}

/** A fixed draft created through `createDraft`, with one 100% installment and the given milestones. */
async function createFixedDraft(
  priceCents: number,
  milestones: { title: string; valueCents?: number | null }[]
): Promise<{ proposalId: string; relationshipId: string }> {
  const { relationship } = await requestExpertRelationshipFactory({
    values: { status: 'proposal_requested' },
  });
  const draft = await proposalsRepository.createDraft({
    relationshipId: relationship.id,
    overview: '<p>Fixed draft.</p>',
    pricingMethod: 'fixed',
    priceCents,
  });
  await proposalMilestonesRepository.setForProposal({ proposalId: draft.id, milestones });
  await proposalPaymentInstallmentsRepository.setForProposal({
    proposalId: draft.id,
    installments: [{ label: 'On completion', pct: 100 }],
  });
  return { proposalId: draft.id, relationshipId: relationship.id };
}

async function promoteError(ids: { proposalId: string; relationshipId: string }): Promise<unknown> {
  return proposalsRepository
    .promoteToSubmit({ ...ids, actorUserId: await seedActorId() })
    .catch((error: unknown) => error);
}

describe('proposalsRepository.promoteToSubmit — Fixed pricing completeness', () => {
  it('rejects an A$0 fixed draft (fixed_price_not_positive), leaving it a draft', async () => {
    const ids = await createFixedDraft(0, [{ title: 'Build' }]);

    const err = await promoteError(ids);
    expect(err).toBeInstanceOf(ProposalCoherenceError);
    expect((err as ProposalCoherenceError).rule).toBe('fixed_price_not_positive');
    await expectStillDraft(ids.proposalId, ids.relationshipId);
  });

  it('rejects a partially priced fixed draft (fixed_milestone_values_partial_or_mismatch)', async () => {
    const ids = await createFixedDraft(100_000, [
      { title: 'Discovery', valueCents: 60_000 },
      { title: 'Build' },
    ]);

    const err = await promoteError(ids);
    expect(err).toBeInstanceOf(ProposalCoherenceError);
    expect((err as ProposalCoherenceError).rule).toBe('fixed_milestone_values_partial_or_mismatch');
    await expectStillDraft(ids.proposalId, ids.relationshipId);
  });

  it('rejects a fixed draft whose milestone values sum to less than the price', async () => {
    const ids = await createFixedDraft(100_000, [
      { title: 'Discovery', valueCents: 60_000 },
      { title: 'Build', valueCents: 30_000 },
    ]);

    const err = await promoteError(ids);
    expect(err).toBeInstanceOf(ProposalCoherenceError);
    expect((err as ProposalCoherenceError).rule).toBe('fixed_milestone_values_partial_or_mismatch');
    await expectStillDraft(ids.proposalId, ids.relationshipId);
  });

  it('PROMOTES a fixed draft whose milestones are all unvalued, at a positive price', async () => {
    const ids = await createFixedDraft(100_000, [{ title: 'Discovery' }, { title: 'Build' }]);

    const submitted = await proposalsRepository.promoteToSubmit({
      ...ids,
      actorUserId: await seedActorId(),
    });
    expect(submitted.status).toBe('submitted');
  });

  it('an autosave that zeroes the price still saves, and the promote that follows refuses it', async () => {
    const ids = await createFixedDraft(100_000, [{ title: 'Build' }]);

    const autosaved = await proposalsRepository.updateDraft({
      proposalId: ids.proposalId,
      overview: '<p>Fixed draft.</p>',
      pricingMethod: 'fixed',
      priceCents: 0,
    });
    expect(autosaved.status).toBe('draft');
    expect(autosaved.priceCents).toBe(0);

    const err = await promoteError(ids);
    expect(err).toBeInstanceOf(ProposalCoherenceError);
    expect((err as ProposalCoherenceError).rule).toBe('fixed_price_not_positive');
    await expectStillDraft(ids.proposalId, ids.relationshipId);
  });

  it('an autosave that leaves one milestone unpriced still saves, and the promote that follows refuses it', async () => {
    const ids = await createFixedDraft(100_000, [
      { title: 'Discovery', valueCents: 60_000 },
      { title: 'Build', valueCents: 40_000 },
    ]);

    const autosaved = await proposalMilestonesRepository.setForProposal({
      proposalId: ids.proposalId,
      milestones: [
        { title: 'Discovery', valueCents: 60_000 },
        { title: 'Build', valueCents: null },
      ],
    });
    expect(autosaved.map((m) => m.valueCents)).toEqual([60_000, null]);

    const err = await promoteError(ids);
    expect(err).toBeInstanceOf(ProposalCoherenceError);
    expect((err as ProposalCoherenceError).rule).toBe('fixed_milestone_values_partial_or_mismatch');
    await expectStillDraft(ids.proposalId, ids.relationshipId);
  });
});

describe('proposalsRepository.promoteToSubmit — a late autosave cannot rewrite the children', () => {
  it('refuses child writes that land after the promote, keeping the children the submit checked', async () => {
    const ids = await createFixedDraft(100_000, [{ title: 'Build', valueCents: 100_000 }]);
    await proposalsRepository.promoteToSubmit({ ...ids, actorUserId: await seedActorId() });

    const milestoneErr = await proposalMilestonesRepository
      .setForProposal({
        proposalId: ids.proposalId,
        milestones: [{ title: 'Build', valueCents: null }],
      })
      .catch((error: unknown) => error);
    const installmentErr = await proposalPaymentInstallmentsRepository
      .setForProposal({
        proposalId: ids.proposalId,
        installments: [{ label: 'Upfront', pct: 40 }],
      })
      .catch((error: unknown) => error);

    expect(milestoneErr).toBeInstanceOf(ProposalNotDraftError);
    expect((milestoneErr as ProposalNotDraftError).status).toBe('submitted');
    expect(installmentErr).toBeInstanceOf(ProposalNotDraftError);
    const milestones = await proposalMilestonesRepository.listByProposal(ids.proposalId);
    expect(milestones.map((m) => m.valueCents)).toEqual([100_000]);
    const installments = await proposalPaymentInstallmentsRepository.listByProposal(ids.proposalId);
    expect(installments.map((i) => i.pct)).toEqual([100]);
  });
});

/** A relationship whose v1 (tm, coherent) sits at `changes_requested` — `resubmit`'s input. */
async function seedChangesRequestedV1(): Promise<{ relationshipId: string; v1Id: string }> {
  const { relationship } = await requestExpertRelationshipFactory({
    values: { status: 'proposal_requested' },
  });
  const v1 = await proposalsRepository.submit({
    relationshipId: relationship.id,
    actorUserId: await seedActorId(),
    overview: '<p>v1.</p>',
    pricingMethod: 'tm',
    priceCents: 0,
    depositCents: 0,
    rateCents: 18_000,
    cadence: 'monthly',
  });
  const client = await userFactory();
  await proposalsRepository.requestChanges({
    proposalId: v1.id,
    requestedByUserId: client.id,
    note: 'Revise pricing.',
  });
  return { relationshipId: relationship.id, v1Id: v1.id };
}

describe('proposalsRepository.resubmit — Fixed pricing completeness', () => {
  it.each([
    {
      rule: 'fixed_price_not_positive',
      priceCents: 0,
      milestones: [{ title: 'Build', valueCents: null }],
    },
    {
      rule: 'fixed_milestone_values_partial_or_mismatch',
      priceCents: 100_000,
      milestones: [
        { title: 'Discovery', valueCents: 60_000 },
        { title: 'Build', valueCents: null },
      ],
    },
  ])(
    'rejects a $rule payload: v1 stays current, no v2 row',
    async ({ rule, priceCents, milestones }) => {
      const { relationshipId, v1Id } = await seedChangesRequestedV1();

      const err = await proposalsRepository
        .resubmit({
          relationshipId,
          overview: '<p>v2.</p>',
          pricingMethod: 'fixed',
          priceCents,
          milestones,
          installments: [{ label: 'On completion', pct: 100 }],
          clauses: [],
        })
        .catch((error: unknown) => error);
      expect(err).toBeInstanceOf(ProposalCoherenceError);
      expect((err as ProposalCoherenceError).rule).toBe(rule);

      const all = await db
        .select()
        .from(proposals)
        .where(eq(proposals.relationshipId, relationshipId));
      expect(all).toHaveLength(1);
      const [raw] = all;
      expect(raw?.id).toBe(v1Id);
      expect(raw?.isCurrent).toBe(true);
      expect(raw?.status).toBe('changes_requested');
    }
  );
});

describe('proposalsRepository.accept — Fixed pricing completeness is not re-checked', () => {
  it('ACCEPTS a submitted fixed proposal with only some milestones priced', async () => {
    const { relationship } = await requestExpertRelationshipFactory({
      values: { status: 'proposal_requested' },
    });
    const proposal = await proposalsRepository.submit({
      relationshipId: relationship.id,
      actorUserId: await seedActorId(),
      overview: '<p>Scope.</p>',
      pricingMethod: 'tm',
      priceCents: 0,
      depositCents: 25_000,
      rateCents: 18_000,
      cadence: 'monthly',
    });
    await db
      .update(proposals)
      .set({ pricingMethod: 'fixed', priceCents: 100_000 })
      .where(eq(proposals.id, proposal.id));
    await seedChildrenOnSubmitted(proposal.id, {
      milestones: [
        { title: 'Discovery', valueCents: 60_000 },
        { title: 'Build', valueCents: null },
      ],
      installments: [{ label: 'Upfront', pct: 100 }],
    });

    const accepted = await proposalsRepository.accept({
      id: proposal.id,
      actorUserId: await seedActorId(),
      termsVersion: TERMS_VERSION,
    });
    expect(accepted.status).toBe('accepted');
  });
});

// ── BAL-294: T&M estimated-effort + derived-total coherence (rollback proofs) ──

describe('proposalsRepository.promoteToSubmit — T&M effort/total coherence (BAL-294)', () => {
  it('PROMOTES a coherent tm draft (effort on all milestones, price == derived total)', async () => {
    // 90 + 210 = 300 min (5h) at 18_000c/hr → 90_000c.
    const { proposalId, relationshipId } = await seedPromotableDraft({
      pricingMethod: 'tm',
      priceCents: 90_000,
      depositCents: 25_000,
      rateCents: 18_000,
      cadence: 'monthly',
    });
    await proposalMilestonesRepository.setForProposal({
      proposalId,
      milestones: [
        { title: 'Discovery', estimatedMinutes: 90 },
        { title: 'Build', estimatedMinutes: 210 },
      ],
    });

    const submitted = await proposalsRepository.promoteToSubmit({
      proposalId,
      relationshipId,
      actorUserId: await seedActorId(),
    });
    expect(submitted.status).toBe('submitted');
    const rel = await requestExpertRelationshipsRepository.findById(relationshipId);
    expect(rel?.status).toBe('proposal_submitted');
  });

  it('rejects a tm draft with a milestone missing effort (tm_missing_effort) — whole tx rolls back', async () => {
    const { proposalId, relationshipId } = await seedPromotableDraft({
      pricingMethod: 'tm',
      priceCents: 0,
      depositCents: 25_000,
      rateCents: 18_000,
      cadence: 'monthly',
    });
    await proposalMilestonesRepository.setForProposal({
      proposalId,
      milestones: [
        { title: 'Has effort', estimatedMinutes: 90 },
        { title: 'Missing effort', estimatedMinutes: null },
      ],
    });

    const err = await proposalsRepository
      .promoteToSubmit({ proposalId, relationshipId, actorUserId: await seedActorId() })
      .catch((error: unknown) => error);
    expect(err).toBeInstanceOf(ProposalCoherenceError);
    expect((err as ProposalCoherenceError).rule).toBe('tm_missing_effort');

    // Proposal stays draft, relationship reverts.
    const [raw] = await db.select().from(proposals).where(eq(proposals.id, proposalId));
    expect(raw?.status).toBe('draft');
    const rel = await requestExpertRelationshipsRepository.findById(relationshipId);
    expect(rel?.status).toBe('proposal_requested');
  });

  it('rejects a tm draft whose price diverges from the derived total (tm_total_mismatch)', async () => {
    // 300 min × 18_000 = 90_000c derived, but priceCents is 50_000 (off by >> N).
    const { proposalId, relationshipId } = await seedPromotableDraft({
      pricingMethod: 'tm',
      priceCents: 50_000,
      depositCents: 25_000,
      rateCents: 18_000,
      cadence: 'monthly',
    });
    await proposalMilestonesRepository.setForProposal({
      proposalId,
      milestones: [{ title: 'Build', estimatedMinutes: 300 }],
    });

    const err = await proposalsRepository
      .promoteToSubmit({ proposalId, relationshipId, actorUserId: await seedActorId() })
      .catch((error: unknown) => error);
    expect(err).toBeInstanceOf(ProposalCoherenceError);
    expect((err as ProposalCoherenceError).rule).toBe('tm_total_mismatch');

    const [raw] = await db.select().from(proposals).where(eq(proposals.id, proposalId));
    expect(raw?.status).toBe('draft');
  });
});

describe('proposalsRepository.accept — T&M effort/total coherence (BAL-294)', () => {
  it('ACCEPTS a coherent tm proposal (effort on all milestones, price == derived)', async () => {
    const { relationship } = await requestExpertRelationshipFactory({
      values: { status: 'proposal_requested' },
    });
    // Submit a coherent header-only tm (price 0, no milestones), then attach
    // coherent effort children + align priceCents to the derived total on disk.
    const proposal = await proposalsRepository.submit({
      relationshipId: relationship.id,
      actorUserId: await seedActorId(),
      overview: '<p>Scope.</p>',
      pricingMethod: 'tm',
      priceCents: 0,
      depositCents: 25_000,
      rateCents: 18_000,
      cadence: 'monthly',
    });
    await seedChildrenOnSubmitted(proposal.id, {
      milestones: [{ title: 'Build', estimatedMinutes: 300 }], // 5h × 18_000 = 90_000
    });
    await db.update(proposals).set({ priceCents: 90_000 }).where(eq(proposals.id, proposal.id));

    const accepted = await proposalsRepository.accept({
      id: proposal.id,
      actorUserId: await seedActorId(),
      termsVersion: TERMS_VERSION,
    });
    expect(accepted.status).toBe('accepted');
    expect(accepted.acceptedAt).toBeInstanceOf(Date);
  });

  it('rejects accepting a tm proposal whose milestone is missing effort (tm_missing_effort), leaving it submitted', async () => {
    const { relationship } = await requestExpertRelationshipFactory({
      values: { status: 'proposal_requested' },
    });
    const proposal = await proposalsRepository.submit({
      relationshipId: relationship.id,
      actorUserId: await seedActorId(),
      overview: '<p>Scope.</p>',
      pricingMethod: 'tm',
      priceCents: 0,
      depositCents: 25_000,
      rateCents: 18_000,
      cadence: 'monthly',
    });
    // Attach a milestone with NO effort → the accept coherence guard rejects it.
    await seedChildrenOnSubmitted(proposal.id, {
      milestones: [{ title: 'No effort', estimatedMinutes: null }],
    });

    const err = await proposalsRepository
      .accept({ id: proposal.id, actorUserId: await seedActorId(), termsVersion: TERMS_VERSION })
      .catch((error: unknown) => error);
    expect(err).toBeInstanceOf(ProposalCoherenceError);
    expect((err as ProposalCoherenceError).rule).toBe('tm_missing_effort');

    const [raw] = await db.select().from(proposals).where(eq(proposals.id, proposal.id));
    expect(raw?.status).toBe('submitted');
    expect(raw?.acceptedAt).toBeNull();
    const rel = await requestExpertRelationshipsRepository.findById(relationship.id);
    expect(rel?.status).toBe('proposal_submitted');
  });
});

describe('proposalsRepository.resubmit — T&M effort/total coherence (BAL-294)', () => {
  it('SUCCEEDS with a coherent tm resubmit payload (effort on all milestones, price == derived)', async () => {
    const { relationship } = await requestExpertRelationshipFactory({
      values: { status: 'proposal_requested' },
    });
    const v1 = await proposalsRepository.submit({
      relationshipId: relationship.id,
      actorUserId: await seedActorId(),
      overview: '<p>v1.</p>',
      pricingMethod: 'tm',
      priceCents: 0,
      depositCents: 0,
      rateCents: 18_000,
      cadence: 'monthly',
    });
    const client = await userFactory();
    await proposalsRepository.requestChanges({
      proposalId: v1.id,
      requestedByUserId: client.id,
      note: 'Add effort.',
    });

    // 120 + 180 = 300 min (5h) × 18_000 = 90_000c.
    const v2 = await proposalsRepository.resubmit({
      relationshipId: relationship.id,
      overview: '<p>v2.</p>',
      pricingMethod: 'tm',
      priceCents: 90_000,
      depositCents: 0,
      rateCents: 18_000,
      cadence: 'monthly',
      milestones: [
        { title: 'Discovery', estimatedMinutes: 120 },
        { title: 'Build', estimatedMinutes: 180 },
      ],
      installments: [],
      clauses: [],
    });
    expect(v2.version).toBe(2);
    expect(v2.status).toBe('submitted');
    expect(v2.isCurrent).toBe(true);

    // The effort round-tripped onto v2's children.
    const milestones = await proposalMilestonesRepository.listByProposal(v2.id);
    expect(milestones.map((m) => m.estimatedMinutes)).toEqual([120, 180]);
  });

  it('rejects a tm resubmit payload with a milestone missing effort (tm_missing_effort): v1 stays current', async () => {
    const { relationship } = await requestExpertRelationshipFactory({
      values: { status: 'proposal_requested' },
    });
    const v1 = await proposalsRepository.submit({
      relationshipId: relationship.id,
      actorUserId: await seedActorId(),
      overview: '<p>v1.</p>',
      pricingMethod: 'tm',
      priceCents: 0,
      depositCents: 0,
      rateCents: 18_000,
      cadence: 'monthly',
    });
    const client = await userFactory();
    await proposalsRepository.requestChanges({
      proposalId: v1.id,
      requestedByUserId: client.id,
      note: 'Add effort.',
    });

    const err = await proposalsRepository
      .resubmit({
        relationshipId: relationship.id,
        overview: '<p>v2.</p>',
        pricingMethod: 'tm',
        priceCents: 0,
        depositCents: 0,
        rateCents: 18_000,
        cadence: 'monthly',
        milestones: [{ title: 'No effort', estimatedMinutes: null }],
        installments: [],
        clauses: [],
      })
      .catch((error: unknown) => error);
    expect(err).toBeInstanceOf(ProposalCoherenceError);
    expect((err as ProposalCoherenceError).rule).toBe('tm_missing_effort');

    // v1 still current + changes_requested; no v2 row.
    const all = await db
      .select()
      .from(proposals)
      .where(eq(proposals.relationshipId, relationship.id));
    expect(all).toHaveLength(1);
    const [raw] = all;
    expect(raw?.id).toBe(v1.id);
    expect(raw?.isCurrent).toBe(true);
    expect(raw?.status).toBe('changes_requested');
  });
});

describe('proposalsRepository.findExpertOrgName', () => {
  it("returns the expert's agency name when the author belongs to an agency", async () => {
    const { proposal, expertProfileId } = await proposalFactory();
    const agency = await agencyFactory({ name: 'CloudPeak Consulting' });
    await db
      .update(expertProfiles)
      .set({ agencyId: agency.id })
      .where(eq(expertProfiles.id, expertProfileId));

    const orgName = await proposalsRepository.findExpertOrgName(proposal.id);
    expect(orgName).toBe('CloudPeak Consulting');
  });

  it('returns null when the author is an independent expert (no agency)', async () => {
    const { proposal } = await proposalFactory();
    const orgName = await proposalsRepository.findExpertOrgName(proposal.id);
    expect(orgName).toBeNull();
  });

  it('returns null for a missing / soft-deleted proposal', async () => {
    const { proposal } = await proposalFactory();
    await db.update(proposals).set({ deletedAt: new Date() }).where(eq(proposals.id, proposal.id));

    expect(await proposalsRepository.findExpertOrgName(proposal.id)).toBeNull();
    expect(await proposalsRepository.findExpertOrgName(randomUUID())).toBeNull();
  });
});

async function setRequestStatus(
  projectRequestId: string,
  status: (typeof projectRequests.$inferInsert)['status']
): Promise<void> {
  await db
    .update(projectRequests)
    .set({ status, ...(status === 'closed' ? { closedAt: new Date() } : {}) })
    .where(eq(projectRequests.id, projectRequestId));
}

describe('proposalsRepository.listReviewCandidates', () => {
  it('returns a live proposal_submitted relationship with its current proposal and request', async () => {
    const { proposal, relationshipId, projectRequestId } = await proposalFactory({
      values: { submittedAt: new Date('2026-11-01T00:00:00.000Z') },
    });
    await setRequestStatus(projectRequestId, 'proposal_submitted');
    const [request] = await db
      .select()
      .from(projectRequests)
      .where(eq(projectRequests.id, projectRequestId));

    const rows = await proposalsRepository.listReviewCandidates({ projectRequestId });

    expect(rows).toEqual([
      {
        projectRequestId,
        companyId: request?.companyId,
        createdByUserId: request?.createdByUserId,
        title: request?.title,
        relationshipId,
        relationshipStatus: 'proposal_submitted',
        proposalStatus: proposal.status,
        submittedAt: new Date('2026-11-01T00:00:00.000Z'),
      },
    ]);
  });

  it('excludes relationships that are not proposal_submitted or are soft-deleted', async () => {
    const { projectRequestId } = await requestExpertRelationshipFactory({
      values: { status: 'proposal_requested' },
    });
    await setRequestStatus(projectRequestId, 'proposal_submitted');
    const { relationship } = await requestExpertRelationshipFactory({
      values: { status: 'proposal_submitted' },
    });
    await setRequestStatus(relationship.projectRequestId, 'proposal_submitted');
    await db
      .update(requestExpertRelationships)
      .set({ deletedAt: new Date() })
      .where(eq(requestExpertRelationships.id, relationship.id));

    expect(
      await proposalsRepository.listReviewCandidates({
        projectRequestId: relationship.projectRequestId,
      })
    ).toEqual([]);
    expect(await proposalsRepository.listReviewCandidates({ projectRequestId })).toEqual([]);
  });

  it('uses only the current proposal version, not a superseded one', async () => {
    const first = await proposalFactory({
      values: {
        status: 'resubmitted',
        isCurrent: false,
        version: 1,
        submittedAt: new Date('2026-10-01T00:00:00.000Z'),
      },
    });
    await setRequestStatus(first.projectRequestId, 'proposal_submitted');
    await db.insert(proposals).values({
      relationshipId: first.relationshipId,
      projectRequestId: first.projectRequestId,
      expertProfileId: first.expertProfileId,
      status: 'submitted',
      pricingMethod: 'fixed',
      version: 2,
      isCurrent: true,
      overview: '<p>v2</p>',
      priceCents: 500_000,
      submittedAt: new Date('2026-11-02T00:00:00.000Z'),
    });

    const rows = await proposalsRepository.listReviewCandidates({
      projectRequestId: first.projectRequestId,
    });

    expect(rows).toHaveLength(1);
    expect(rows[0]?.proposalStatus).toBe('submitted');
    expect(rows[0]?.submittedAt).toEqual(new Date('2026-11-02T00:00:00.000Z'));
  });

  it('returns a null proposal status and submittedAt when the relationship has no proposal row', async () => {
    const { relationship, projectRequestId } = await requestExpertRelationshipFactory({
      values: { status: 'proposal_submitted' },
    });
    await setRequestStatus(projectRequestId, 'proposal_submitted');

    const rows = await proposalsRepository.listReviewCandidates({ projectRequestId });

    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      relationshipId: relationship.id,
      proposalStatus: null,
      submittedAt: null,
    });
  });

  it.each([
    'draft',
    'requested',
    'exploratory_meeting_requested',
    'experts_invited',
    'eoi_submitted',
    'proposal_requested',
    'accepted',
    'kickoff_approved',
    'closed',
  ] as const)('excludes a request whose own status is %s', async (status) => {
    const { projectRequestId } = await proposalFactory();
    await setRequestStatus(projectRequestId, status);

    expect(await proposalsRepository.listReviewCandidates({ projectRequestId })).toEqual([]);
  });

  it('excludes the losing proposals of an accepted request, whose relationships stay proposal_submitted', async () => {
    const winner = await proposalFactory();
    const loser = await requestExpertRelationshipFactory({
      projectRequestId: winner.projectRequestId,
      values: { status: 'proposal_submitted' },
    });
    await proposalFactory({ relationship: loser });
    await setRequestStatus(winner.projectRequestId, 'accepted');

    expect(
      await proposalsRepository.listReviewCandidates({ projectRequestId: winner.projectRequestId })
    ).toEqual([]);
  });

  it('excludes a soft-deleted request', async () => {
    const deleted = await proposalFactory();
    await setRequestStatus(deleted.projectRequestId, 'proposal_submitted');
    await db
      .update(projectRequests)
      .set({ deletedAt: new Date() })
      .where(eq(projectRequests.id, deleted.projectRequestId));

    expect(
      await proposalsRepository.listReviewCandidates({ projectRequestId: deleted.projectRequestId })
    ).toEqual([]);
  });

  it('filters by projectRequestId and returns every request when unfiltered', async () => {
    const a = await proposalFactory();
    const b = await proposalFactory();
    await setRequestStatus(a.projectRequestId, 'proposal_submitted');
    await setRequestStatus(b.projectRequestId, 'proposal_submitted');

    const only = await proposalsRepository.listReviewCandidates({
      projectRequestId: a.projectRequestId,
    });
    const all = await proposalsRepository.listReviewCandidates();

    expect(only.map((r) => r.relationshipId)).toEqual([a.relationshipId]);
    expect(all.map((r) => r.relationshipId)).toEqual(
      expect.arrayContaining([a.relationshipId, b.relationshipId])
    );
  });

  it('filters by projectRequestIds to exactly the named requests', async () => {
    const a = await proposalFactory();
    const b = await proposalFactory();
    const c = await proposalFactory();
    await setRequestStatus(a.projectRequestId, 'proposal_submitted');
    await setRequestStatus(b.projectRequestId, 'proposal_submitted');
    await setRequestStatus(c.projectRequestId, 'proposal_submitted');

    const rows = await proposalsRepository.listReviewCandidates({
      projectRequestIds: [a.projectRequestId, c.projectRequestId],
    });

    expect(rows.map((r) => r.relationshipId).sort()).toEqual(
      [a.relationshipId, c.relationshipId].sort()
    );
  });

  it('returns nothing for an empty projectRequestIds without widening to every request', async () => {
    const a = await proposalFactory();
    await setRequestStatus(a.projectRequestId, 'proposal_submitted');

    expect(await proposalsRepository.listReviewCandidates({ projectRequestIds: [] })).toEqual([]);
  });

  it('still applies the review gate to a named request', async () => {
    const a = await proposalFactory();
    await setRequestStatus(a.projectRequestId, 'accepted');

    expect(
      await proposalsRepository.listReviewCandidates({ projectRequestIds: [a.projectRequestId] })
    ).toEqual([]);
  });

  it('requires both filters to match when projectRequestId and projectRequestIds are given', async () => {
    const a = await proposalFactory();
    const b = await proposalFactory();
    await setRequestStatus(a.projectRequestId, 'proposal_submitted');
    await setRequestStatus(b.projectRequestId, 'proposal_submitted');

    const rows = await proposalsRepository.listReviewCandidates({
      projectRequestId: a.projectRequestId,
      projectRequestIds: [b.projectRequestId],
    });

    expect(rows).toEqual([]);
  });

  it('EXPLAIN — a status-only relationship filter rides request_expert_relationship_live_status_idx', async () => {
    await proposalFactory();
    await db.execute(sql`SET LOCAL enable_seqscan = off`);

    const rows = await db.execute<Record<string, string>>(
      sql`EXPLAIN SELECT id FROM request_expert_relationships WHERE status = 'proposal_submitted' AND deleted_at IS NULL`
    );
    const plan = Array.from(rows, (row) => row['QUERY PLAN']).join('\n');

    expect(plan).toContain('request_expert_relationship_live_status_idx');
  });
});
