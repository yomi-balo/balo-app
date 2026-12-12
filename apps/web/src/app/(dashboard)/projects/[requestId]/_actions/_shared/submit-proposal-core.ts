import 'server-only';

import { z } from 'zod';
import { revalidatePath } from 'next/cache';
import {
  proposalsRepository,
  proposalMilestonesRepository,
  proposalPaymentInstallmentsRepository,
  proposalClausesRepository,
  projectRequestsRepository,
  proposalDraftGenerationsRepository,
  clientPartyRecipientsRepository,
  InvalidProposalTransitionError,
  InvalidRelationshipTransitionError,
  ProposalNotDraftError,
  ProposalCoherenceError,
  type Proposal,
  type ProposalMilestone,
  type ProposalPaymentInstallment,
  type ProposalMilestoneInput,
  type ProposalPaymentInstallmentInput,
} from '@balo/db';
import { applyBaloFee, sumEstimatedMinutes } from '@balo/shared/pricing';
import { groupClauseBodies } from '@balo/shared/project-requests';
import type { SessionUser } from '@/lib/auth/session';
import { resolveConversationAccess } from '@/lib/project-request/resolve-conversation-access';
import { plainTextLength } from '@/components/balo/rich-text/plain-text';
import { sanitizeProjectHtml, sanitizeProposalOverviewHtml } from '@/lib/sanitize/project-html';
import { log } from '@/lib/logging';
import { trackServerAndFlush, PROJECT_SERVER_EVENTS } from '@/lib/analytics/server';
import { publishNotificationEvent } from '@/lib/notifications/publish';
import { validateProposalReadiness } from '../proposal-readiness';
import { lockContentionFailure } from './deadlock';

/**
 * Whether the request creator still holds a live `participate` seat on the company. The proposal
 * is already committed by the time this runs, so a failed read must not fail the submit: it logs
 * a warning and answers true (publish). FAIL OPEN on purpose: the worst case is a staff creator
 * receiving a notice, while failing closed could make a real client miss one.
 */
async function creatorStillParticipates(companyId: string, userId: string): Promise<boolean> {
  try {
    return await clientPartyRecipientsRepository.bookerStillParticipatesInCompany(
      companyId,
      userId
    );
  } catch (error) {
    log.warn('Proposal notice recipient check failed — publishing the notice', {
      companyId,
      userId,
      error: error instanceof Error ? error.message : String(error),
      stack: error instanceof Error ? error.stack : undefined,
    });
    return true;
  }
}

const inputSchema = z.object({
  requestId: z.uuid(),
  // A CLAIM — validated by the access guard.
  relationshipId: z.uuid(),
  // The draft to submit — validated to belong to the relationship + be a live draft.
  proposalId: z.uuid(),
});

export type SubmitProposalInput = z.infer<typeof inputSchema>;

/**
 * Structured payload attached to a FAILURE result when the `@balo/db` coherence
 * guard (`ProposalCoherenceError`) rejected the commit. The island fires
 * `PROPOSAL_COHERENCE_REJECTED` from it — the raw `rule` is analytics-only and is
 * NEVER rendered in the UI (the generic `error` copy is shown instead).
 */
export interface ProposalCoherenceFailure {
  rule: string;
  pricingMethod: 'fixed' | 'tm';
  proposalId: string;
  relationshipId: string;
}

export type SubmitProposalResult =
  | {
      success: true;
      proposalId: string;
      expertProfileId: string;
      /** Whether the REQUEST aggregate advanced `proposal_requested → proposal_submitted`. */
      transitioned: boolean;
      /** Server-computed — the island attaches these to the OTHER client events it
       *  still fires (e.g. `MILESTONE_EFFORT_ESTIMATED`). `PROJECT_PROPOSAL_SUBMITTED`
       *  itself is now emitted server-side (BAL-357), so the fee + client price are
       *  NOT included here — they must never reach the browser. `totalEstimatedMinutes`
       *  sums the persisted milestones' effort (0 for Fixed, where effort is
       *  force-nulled); `pricingMethod` is the submitted method. */
      analytics: {
        priceCents: number;
        currency: string;
        totalEstimatedMinutes: number;
        pricingMethod: 'fixed' | 'tm';
        milestoneCount: number;
      };
    }
  | { success: false; error: string; coherence?: ProposalCoherenceFailure };

export const NOT_SIGNED_IN = 'You are not signed in.';
const INVALID_REQUEST = 'Invalid request.';
const ONLY_EXPERT = 'Only the expert can submit a proposal.';
const STALE_PROPOSAL = 'This proposal can no longer be submitted.';
const GENERIC_FAILURE = 'Could not submit your proposal. Please try again.';
// The repo coherence guard firing means the inline readiness check and the
// persisted state drifted — generic "refresh and re-check" copy; the raw rule is
// analytics-only, never shown.
const COHERENCE_COPY =
  "This proposal's pricing is incomplete or inconsistent. Refresh and re-check the pricing details before submitting.";

/** Display name for the submitting expert (notification body). */
function displayName(user: { firstName: string | null; lastName: string | null }): string {
  return [user.firstName, user.lastName].filter(Boolean).join(' ').trim() || 'Your expert';
}

/**
 * Promote the draft → submitted + advance the relationship spine (one tx). Maps the
 * typed stale-transition errors (a concurrent / double-submit) to `'stale'` and the
 * `@balo/db` coherence guard (`ProposalCoherenceError`, defence-in-depth behind the
 * inline readiness check) to a `{ coherence }` outcome so the caller surfaces
 * friendly copy + the analytics payload; rethrows anything unexpected.
 */
async function promoteToSubmitWithStaleGuard(params: {
  proposalId: string;
  relationshipId: string;
  /** BAL-540 / ADR-1030 — the submitting expert; attributes the relationship's audit row. */
  actorUserId: string;
}): Promise<'ok' | 'stale' | { coherence: ProposalCoherenceError }> {
  try {
    await proposalsRepository.promoteToSubmit(params);
    return 'ok';
  } catch (error) {
    if (error instanceof ProposalCoherenceError) {
      return { coherence: error };
    }
    if (
      error instanceof InvalidProposalTransitionError ||
      error instanceof InvalidRelationshipTransitionError
    ) {
      return 'stale';
    }
    throw error;
  }
}

/**
 * Map a `@balo/db` coherence rejection (defence-in-depth behind the inline
 * readiness check) to the FAILURE result: friendly generic copy plus the
 * analytics-only `coherence` payload (the raw `rule` is never rendered). Also
 * emits the `log.warn`. Kept out of the action body so its branch logic doesn't
 * inflate the action's cognitive complexity.
 */
function coherenceFailure(
  coherence: ProposalCoherenceError,
  params: { pricingMethod: 'fixed' | 'tm'; proposalId: string; relationshipId: string }
): SubmitProposalResult {
  log.warn('Proposal coherence rejected', { rule: coherence.rule, ...params });
  return {
    success: false,
    error: COHERENCE_COPY,
    coherence: { rule: coherence.rule, ...params },
  };
}

/**
 * Step 5 — load + verify the draft is live, still a `draft`, the current version,
 * and belongs to THIS relationship. Returns the row or `undefined` (stale) so the
 * multi-clause guard doesn't inflate the action's cognitive complexity.
 */
async function loadSubmittableDraft(
  proposalId: string,
  relationshipId: string
): Promise<Proposal | undefined> {
  const draft = await proposalsRepository.findById(proposalId);
  const submittable =
    draft?.status === 'draft' && draft.relationshipId === relationshipId && draft.isCurrent;
  return submittable ? draft : undefined;
}

type PersistResult = { ok: true } | { ok: false; error: string };

/**
 * Step 8 — re-sanitise every rich-text field and re-persist the draft so
 * "what's submitted equals what's stored". A concurrent submit can flip the row
 * out of `draft` between the initial `findById` and these writes; the repository
 * surfaces that as `ProposalNotDraftError` (TOCTOU) from the header write AND from
 * both child `setForProposal` writes, which maps to the friendly stale-UI copy
 * rather than the generic failure.
 */
async function sanitiseAndPersistDraft(
  draft: Proposal,
  milestones: ProposalMilestone[],
  installments: ProposalPaymentInstallment[]
): Promise<PersistResult> {
  const sanitisedOverview = sanitizeProposalOverviewHtml(draft.overview);
  // The overview can be emptied by the sanitiser (e.g. pasted-only-scripts) —
  // re-check after sanitising.
  if (plainTextLength(sanitisedOverview) === 0) {
    return { ok: false, error: 'Add an overview before submitting.' };
  }

  const sanitisedMilestones: ProposalMilestoneInput[] = milestones.map((m) => ({
    title: m.title,
    descriptionHtml: m.descriptionHtml === null ? null : sanitizeProjectHtml(m.descriptionHtml),
    acceptanceCriteria: m.acceptanceCriteria,
    valueCents: m.valueCents,
    estimatedMinutes: m.estimatedMinutes,
  }));

  const persistedInstallments: ProposalPaymentInstallmentInput[] = installments.map((i) => ({
    label: i.label,
    pct: i.pct,
  }));

  try {
    await proposalsRepository.updateDraft({
      proposalId: draft.id,
      overview: sanitisedOverview,
      pricingMethod: draft.pricingMethod,
      priceCents: draft.priceCents,
      currency: draft.currency,
      timeframeWeeks: draft.timeframeWeeks,
      depositCents: draft.depositCents,
      rateCents: draft.rateCents,
      cadence: draft.cadence,
    });
    await proposalMilestonesRepository.setForProposal({
      proposalId: draft.id,
      milestones: sanitisedMilestones,
    });
    await proposalPaymentInstallmentsRepository.setForProposal({
      proposalId: draft.id,
      installments: persistedInstallments,
    });
  } catch (error) {
    if (error instanceof ProposalNotDraftError) {
      log.warn('Proposal submit persist rejected (no longer a draft)', {
        proposalId: draft.id,
        relationshipId: draft.relationshipId,
        status: error.status,
      });
      return { ok: false, error: STALE_PROPOSAL };
    }
    throw error;
  }

  return { ok: true };
}

/**
 * Re-source the `transitioned` analytics flag from the now-coherent stored column
 * (ADR-1025 / BAL-295). The request rollup `proposal_requested → proposal_submitted`
 * advances ATOMICALLY inside `promoteToSubmit`; this compares the pre-op floor
 * against a fresh `findById` re-read (race-tolerant snapshot — a concurrent
 * first-submit that already advanced the aggregate is reflected truthfully).
 */
async function didRequestAdvance(requestId: string, beforeStatus: string): Promise<boolean> {
  const after = await projectRequestsRepository.findById(requestId);
  return after !== undefined && after.status !== beforeStatus;
}

/**
 * Whether the relationship has a `succeeded` AI draft generation, for the submit event's
 * `ai_draft_generated`. The submit has already been promoted by the time this runs, so a lookup
 * failure must never fail it: it warns and reads as `false`.
 */
async function hasGeneratedAiDraft(relationshipId: string): Promise<boolean> {
  try {
    return await proposalDraftGenerationsRepository.hasSucceededForRelationship(relationshipId);
  } catch (error) {
    log.warn('Proposal draft lookup failed at submit — recording ai_draft_generated as false', {
      relationshipId,
      error: error instanceof Error ? error.message : String(error),
    });
    return false;
  }
}

export async function runSubmitProposal(
  user: SessionUser,
  input: SubmitProposalInput
): Promise<SubmitProposalResult> {
  const parsed = inputSchema.safeParse(input);
  if (!parsed.success) {
    return { success: false, error: INVALID_REQUEST };
  }
  const { requestId, relationshipId, proposalId } = parsed.data;

  try {
    return await runSubmit(user, parsed.data);
  } catch (error) {
    // ⚠ fix round R1 — `proposalsRepository.promoteToSubmit` is one of the twelve writers
    // serialised on the per-request advisory lock (`_shared/request-lock.ts`); a 55P03 here
    // means the submit never wrote anything and a retry queues again. WARN + retryable copy,
    // checked BEFORE the generic fallback below — never `log.error` for an expected-rare,
    // self-healing event.
    const lockContention = lockContentionFailure(
      error,
      'Proposal submit aborted by lock contention — retryable',
      { requestId, relationshipId, proposalId, userId: user.id }
    );
    if (lockContention !== null) return lockContention;
    log.error('Failed to submit proposal', {
      requestId,
      relationshipId,
      proposalId,
      userId: user.id,
      error: error instanceof Error ? error.message : String(error),
      stack: error instanceof Error ? error.stack : undefined,
    });
    return { success: false, error: GENERIC_FAILURE };
  }
}

/**
 * Steps 4-14 of the submit pipeline (access → load → readiness → sanitise →
 * persist → promote → advance → notify → revalidate). Split out of
 * {@link runSubmitProposal} so that function stays a thin auth/parse/try-catch
 * shell and each function's cognitive complexity stays under the gate. Throws on
 * unexpected errors — the caller's catch maps them to the generic failure copy.
 */
async function runSubmit(
  user: SessionUser,
  { requestId, relationshipId, proposalId }: SubmitProposalInput
): Promise<SubmitProposalResult> {
  const access = await resolveConversationAccess(user, requestId, relationshipId);
  if (!access.ok) {
    return { success: false, error: access.error };
  }
  if (access.ctx.lens !== 'expert') {
    return { success: false, error: ONLY_EXPERT };
  }

  // 5. Load + verify the draft (live, draft, belongs to this relationship, current).
  const draft = await loadSubmittableDraft(proposalId, relationshipId);
  if (draft === undefined) {
    return { success: false, error: STALE_PROPOSAL };
  }

  // 6. Re-read the persisted children — the action trusts the stored draft.
  const [milestones, installments, clauses] = await Promise.all([
    proposalMilestonesRepository.listByProposal(proposalId),
    proposalPaymentInstallmentsRepository.listByProposal(proposalId),
    proposalClausesRepository.listByProposal(proposalId),
  ]);

  // 7. Server-side readiness re-validation (never trust the client).
  const readiness = validateProposalReadiness({
    overview: draft.overview,
    pricingMethod: draft.pricingMethod,
    milestones,
    installments,
    depositCents: draft.depositCents,
    rateCents: draft.rateCents,
    priceCents: draft.priceCents,
  });
  if (!readiness.ready) {
    return { success: false, error: readiness.error };
  }

  // 8. Sanitise → persist (canonical "what's submitted equals what's stored").
  //    A concurrent submit can flip the row out of `draft` here (TOCTOU) →
  //    friendly stale copy via `ProposalNotDraftError`.
  const persisted = await sanitiseAndPersistDraft(draft, milestones, installments);
  if (!persisted.ok) {
    return { success: false, error: persisted.error };
  }

  // 9. Promote + advance the relationship spine (ONE tx). A stale double-submit
  //    trips the typed transition errors → friendly stale copy; the repo coherence
  //    guard (defence-in-depth) → generic copy + an analytics `coherence` payload.
  const promotion = await promoteToSubmitWithStaleGuard({
    proposalId,
    relationshipId,
    actorUserId: user.id,
  });
  if (promotion === 'stale') {
    return { success: false, error: STALE_PROPOSAL };
  }
  if (typeof promotion === 'object') {
    return coherenceFailure(promotion.coherence, {
      pricingMethod: draft.pricingMethod,
      proposalId,
      relationshipId,
    });
  }

  // 10. Re-source `transitioned` from the stored column — the request rollup
  //     advanced atomically inside promoteToSubmit (ADR-1025 / BAL-295).
  const transitioned = await didRequestAdvance(requestId, access.request.status);

  const totalEstimatedMinutes = sumEstimatedMinutes(milestones);
  const clientPriceCents = applyBaloFee(draft.priceCents, draft.baloFeeBps);
  const { assumptions, exclusions, additionalTerms } = groupClauseBodies(clauses);

  // 12. Key business event (after promotion).
  log.info('Proposal submitted', {
    requestId,
    relationshipId,
    proposalId,
    userId: user.id,
    transitioned,
  });

  // True iff the relationship has a `succeeded` AI generation: a draft was generated, not that
  // the expert kept it. Adoption subtracts PROPOSAL_DRAFT_CLEARED and PROPOSAL_DRAFT_DISCARDED.
  const aiDraftGenerated = await hasGeneratedAiDraft(relationshipId);

  // BAL-357: emit PROJECT_PROPOSAL_SUBMITTED SERVER-SIDE (audience boundary). The
  // Balo fee + client-charged price are derived here and NEVER returned to the
  // expert's browser, so a client can't back out the expert's payout. `distinct_id`
  // is the acting expert.
  trackServerAndFlush(PROJECT_SERVER_EVENTS.PROJECT_PROPOSAL_SUBMITTED, {
    request_id: requestId,
    relationship_id: relationshipId,
    expert_id: access.relationship.expertProfileId,
    price_cents: draft.priceCents,
    currency: draft.currency,
    total_estimated_minutes: totalEstimatedMinutes,
    pricing_method: draft.pricingMethod,
    balo_fee_bps: draft.baloFeeBps,
    client_price_cents: clientPriceCents,
    ai_draft_generated: aiDraftGenerated,
    assumption_count: assumptions.length,
    exclusion_count: exclusions.length,
    additional_term_count: additionalTerms.length,
    distinct_id: user.id,
  });

  // 11. Notify the CLIENT (fire-and-forget). `recipient` for the expert lens is
  //     `{ role:'client', userId }` with the request's resolved client contact.
  const recipientId = access.recipient.role === 'client' ? access.recipient.userId : undefined;
  if (recipientId !== undefined) {
    // BAL-693 — a staff-raised request's creator is Balo staff, not a company member. The
    // notice is the client's to read, so it is skipped when the creator holds no live
    // `participate` seat on the company (the same predicate the proposal-review reminder uses).
    const creatorParticipates = await creatorStillParticipates(
      access.request.companyId,
      recipientId
    );
    if (creatorParticipates) {
      publishNotificationEvent('project.proposal_submitted', {
        correlationId: proposalId,
        projectRequestId: requestId,
        relationshipId,
        recipientId,
        expertName: displayName(user),
        title: access.request.title,
      }).catch(() => {
        // publishNotificationEvent logs internally.
      });
    } else {
      log.info('Proposal notice skipped — request creator is not a company member', {
        requestId,
        recipientUserId: recipientId,
      });
    }
  }

  // 13. Revalidate the request-detail page.
  revalidatePath(`/projects/${requestId}`);

  // 14. Return success + analytics for the OTHER client events the island still
  //     fires. `totalEstimatedMinutes` sums the persisted milestones' effort (Fixed
  //     force-nulls effort, so it is 0). The fee + client price are intentionally
  //     absent — PROJECT_PROPOSAL_SUBMITTED is emitted server-side (BAL-357).
  return {
    success: true,
    proposalId,
    expertProfileId: access.relationship.expertProfileId,
    transitioned,
    analytics: {
      priceCents: draft.priceCents,
      currency: draft.currency,
      totalEstimatedMinutes,
      pricingMethod: draft.pricingMethod,
      milestoneCount: milestones.length,
    },
  };
}
