'use server';

import 'server-only';

import { z } from 'zod';
import { mapWithConcurrency } from '@balo/shared/async';
import { revalidatePath } from 'next/cache';
import {
  proposalsRepository,
  proposalDocumentsRepository,
  proposalClausesRepository,
  InvalidProposalTransitionError,
  InvalidRelationshipTransitionError,
  ProposalCoherenceError,
  type Proposal,
  type ProposalClauseInput,
  type ProposalMilestoneInput,
  type ProposalPaymentInstallmentInput,
} from '@balo/db';
import { groupClauseBodies } from '@balo/shared/project-requests';
import { requireOnboardedUser, type SessionUser } from '@/lib/auth/session';
import { resolveConversationAccess } from '@/lib/project-request/resolve-conversation-access';
import { resolveRequestClientRecipientId } from '@/lib/project-request/request-client-recipient';
import { holdsRelationshipDelivery } from '@/lib/project-request/relationship-delivery';
import { personWithOrgLabel } from '@balo/shared/parties';
import {
  FALLBACK_EXPERT_PARTY_LABEL,
  resolveBookingExpertDisplay,
} from '@/lib/booking/load-booking-context';
import { sanitizeProjectHtml, sanitizeProposalOverviewHtml } from '@/lib/sanitize/project-html';
import {
  copyProposalDocumentObject,
  generateProposalDocumentKey,
} from '@/lib/storage/proposal-document';
import { log } from '@/lib/logging';
import { publishNotificationEvent } from '@/lib/notifications/publish';
import { validateProposalReadiness } from './proposal-readiness';
import { proposalDraftBaseFields, toClauseInputs } from './proposal-schema';
import { lockContentionFailure } from './_shared/deadlock';
import { proposalSubmitterLabel } from './_shared/proposal-submitter-label';

// The composer payload — same shape as `save-proposal-draft.ts` (shared via
// `proposal-schema.ts` so revise mode sends the EXACT same body), PLUS the
// `fromProposalId` routing id: the current `changes_requested` (v1) proposal,
// re-verified server-side and used for document carryover.
const inputSchema = z.object({ ...proposalDraftBaseFields, fromProposalId: z.uuid() });

export type ResubmitProposalInput = z.infer<typeof inputSchema>;

/**
 * Structured payload attached to a FAILURE result when the `@balo/db` coherence
 * guard (`ProposalCoherenceError`) rejected the resubmit. The island fires
 * `PROPOSAL_COHERENCE_REJECTED` from it — the raw `rule` is analytics-only and is
 * NEVER rendered in the UI (the generic `error` copy is shown instead).
 */
export interface ProposalCoherenceFailure {
  rule: string;
  pricingMethod: 'fixed' | 'tm';
  proposalId: string;
  relationshipId: string;
}

export type ResubmitProposalResult =
  | {
      success: true;
      proposalId: string;
      version: number;
      /**
       * The relationship's expert profile id — the analytics `expert_id` dimension,
       * kept consistent with `PROJECT_PROPOSAL_SUBMITTED`/`ACCEPTED` (a real expert
       * profile id, never a relationship id).
       */
      expertProfileId: string;
      /** Server-computed — the island attaches these to `PROJECT_PROPOSAL_RESUBMITTED`. */
      analytics: {
        priceCents: number;
        currency: string;
        assumptionCount: number;
        exclusionCount: number;
        additionalTermCount: number;
      };
    }
  | { success: false; error: string; coherence?: ProposalCoherenceFailure };

const NOT_SIGNED_IN = 'You are not signed in.';
const INVALID_REQUEST = 'Invalid request.';
const ONLY_EXPERT = 'Only the expert can resubmit a proposal.';
const STALE_PROPOSAL = 'This proposal has already been resubmitted. Refresh to continue.';
const GENERIC_FAILURE = 'Could not resubmit your proposal. Please try again.';
// The repo coherence guard firing means the inline readiness check and the
// submitted payload drifted — generic "re-check" copy; the raw rule is
// analytics-only, never shown.
const COHERENCE_COPY =
  "This proposal's pricing is incomplete or inconsistent. Refresh and re-check the pricing details before resubmitting.";

/** Display name for the resubmitting expert (notification body). */
function displayName(user: { firstName: string | null; lastName: string | null }): string {
  return [user.firstName, user.lastName].filter(Boolean).join(' ').trim() || 'Your expert';
}

/**
 * The name the client's notification attributes the resubmission to: "{person} @ {party}"
 * (CLAUDE.md retrospective attribution) for every actor, the party being the expert's agency or
 * the independent expert's own name. `personWithOrgLabel` collapses the pair when they match,
 * and an unreadable expert (the fallback party label) leaves the person alone.
 */
async function resubmittingExpertName(
  user: { firstName: string | null; lastName: string | null },
  relationship: { expertProfileId: string }
): Promise<string> {
  const { partyLabel } = await resolveBookingExpertDisplay(relationship.expertProfileId, {
    from: 'expert_profile',
  });
  if (partyLabel === FALLBACK_EXPERT_PARTY_LABEL) return displayName(user);
  return personWithOrgLabel(displayName(user), partyLabel);
}

/** The discriminated outcome of the atomic version bump. */
type ResubmitOutcome =
  | { kind: 'ok'; proposal: Proposal }
  | { kind: 'stale' }
  | { kind: 'coherence'; error: ProposalCoherenceError };

/**
 * The atomic version bump — flips v1 → `resubmitted`, inserts v2 (fresh UUID,
 * version+1, is_current). Maps the typed stale-transition errors (a concurrent
 * accept / double-resubmit) to `'stale'` and the `@balo/db` coherence guard
 * (`ProposalCoherenceError`, defence-in-depth behind the inline readiness check) to
 * a `'coherence'` outcome so the caller surfaces friendly copy + the analytics
 * payload; rethrows anything unexpected.
 */
async function resubmitWithStaleGuard(
  params: Parameters<typeof proposalsRepository.resubmit>[0]
): Promise<ResubmitOutcome> {
  try {
    return { kind: 'ok', proposal: await proposalsRepository.resubmit(params) };
  } catch (error) {
    if (error instanceof ProposalCoherenceError) {
      return { kind: 'coherence', error };
    }
    if (
      error instanceof InvalidProposalTransitionError ||
      error instanceof InvalidRelationshipTransitionError
    ) {
      return { kind: 'stale' };
    }
    throw error;
  }
}

/**
 * Re-load + verify the relationship's CURRENT proposal — never trust the client's
 * claim. Returns it ONLY when it is the claimed `fromProposalId`, live, current, and
 * `changes_requested` (the only state a resubmit is legal from); otherwise
 * `undefined` (the action maps that to stale copy).
 */
async function loadCurrentChangesRequestedProposal(
  fromProposalId: string,
  relationshipId: string
): Promise<Proposal | undefined> {
  const proposal = await proposalsRepository.findCurrentByRelationship(relationshipId);
  if (
    proposal?.id !== fromProposalId ||
    proposal.status !== 'changes_requested' ||
    !proposal.isCurrent
  ) {
    return undefined;
  }
  return proposal;
}

/** The sanitised header + milestone/installment payload for the v2 write. */
interface SanitisedContent {
  overview: string;
  milestones: ProposalMilestoneInput[];
  installments: ProposalPaymentInstallmentInput[];
}

/**
 * Server-side sanitise (NEVER trust the client) of the rich-text fields, mirroring
 * `submit-proposal.ts`'s sanitise step: the overview via `sanitizeProposalOverviewHtml`
 * and each milestone description via `sanitizeProjectHtml`. Clauses are plain text,
 * normalised by `toClauseInputs`, so they need no sanitising.
 */
function sanitiseContent(input: ResubmitProposalInput): SanitisedContent {
  return {
    overview: sanitizeProposalOverviewHtml(input.overview),
    milestones: input.milestones.map((m) => ({
      title: m.title,
      descriptionHtml:
        m.descriptionHtml === undefined || m.descriptionHtml === null
          ? null
          : sanitizeProjectHtml(m.descriptionHtml),
      acceptanceCriteria: m.acceptanceCriteria ?? null,
      valueCents: m.valueCents ?? null,
      estimatedMinutes: m.estimatedMinutes ?? null,
    })),
    installments: input.installments.map((i) => ({ label: i.label, pct: i.pct })),
  };
}

/** Readiness re-validation over the sanitised payload (a sanitiser can empty the overview). */
function validateResubmitReadiness(
  data: ResubmitProposalInput,
  sanitised: SanitisedContent
): ReturnType<typeof validateProposalReadiness> {
  return validateProposalReadiness({
    overview: sanitised.overview,
    pricingMethod: data.pricingMethod,
    milestones: sanitised.milestones.map((m) => ({
      title: m.title,
      valueCents: m.valueCents ?? null,
      estimatedMinutes: m.estimatedMinutes ?? null,
    })),
    installments: sanitised.installments,
    depositCents: data.depositCents ?? null,
    rateCents: data.rateCents ?? null,
    priceCents: data.priceCents,
  });
}

/**
 * v2's clause set. The payload's `clauses` win when present; an `undefined` field (a tab that
 * predates the lists) carries v1's live clauses over instead, so a resubmit never drops them.
 */
async function resolveResubmitClauses(
  data: ResubmitProposalInput,
  fromProposalId: string
): Promise<ProposalClauseInput[]> {
  if (data.clauses !== undefined) {
    return toClauseInputs(data.clauses);
  }
  return toClauseInputs(await proposalClausesRepository.listByProposal(fromProposalId));
}

/** The failure result for a repo coherence rejection (rule is analytics-only, never rendered). */
function coherenceFailure(args: {
  rule: string;
  pricingMethod: 'fixed' | 'tm';
  proposalId: string;
  relationshipId: string;
}): ResubmitProposalResult {
  log.warn('Proposal coherence rejected', args);
  return { success: false, error: COHERENCE_COPY, coherence: args };
}

/**
 * Best-effort carryover of v1's documents onto v2. Each v1 R2 object is copied to a
 * FRESH key (the `proposal_documents.r2Key` index is globally unique, so the source
 * key can't be reused) and re-registered on v2. A per-doc failure is warn-logged and
 * skipped — a missing attachment must NEVER fail the resubmit (the header + children
 * are already committed).
 *
 * Sequential on purpose (concurrency 1): v2's attachments are listed by `createdAt`, so
 * inserting one at a time in v1's order keeps them in the order the client saw on v1.
 */
async function carryOverDocuments(fromProposalId: string, toProposalId: string): Promise<void> {
  const v1Docs = await proposalDocumentsRepository.listByProposal(fromProposalId);
  // Order is load-bearing (see above), so concurrency is 1.
  await mapWithConcurrency(v1Docs, 1, (doc) =>
    carryOverDocument(doc, fromProposalId, toProposalId)
  );
}

/** Copies one v1 document onto v2; a failure is warn-logged and skipped, never thrown. */
async function carryOverDocument(
  doc: Awaited<ReturnType<typeof proposalDocumentsRepository.listByProposal>>[number],
  fromProposalId: string,
  toProposalId: string
): Promise<void> {
  try {
    const destKey = generateProposalDocumentKey(toProposalId, doc.uploadedByUserId);
    await copyProposalDocumentObject(doc.r2Key, destKey);
    await proposalDocumentsRepository.addDocument({
      proposalId: toProposalId,
      r2Key: destKey,
      fileName: doc.fileName,
      contentType: doc.contentType,
      sizeBytes: doc.sizeBytes,
      kind: 'ref',
      uploadedByUserId: doc.uploadedByUserId,
    });
  } catch (error) {
    log.warn('Proposal document carryover failed (skipped)', {
      fromProposalId,
      toProposalId,
      sourceDocumentId: doc.id,
      error: error instanceof Error ? error.message : String(error),
    });
  }
}

type GrantedAccess = Extract<Awaited<ReturnType<typeof resolveConversationAccess>>, { ok: true }>;

/**
 * Everything AFTER the version bump committed: best-effort document carryover, the business-event
 * log, the fire-and-forget client notification, revalidation, and the success result.
 */
async function finishResubmit(args: {
  access: GrantedAccess;
  user: SessionUser;
  requestId: string;
  relationshipId: string;
  fromProposalId: string;
  proposal: Proposal;
  clauses: readonly ProposalClauseInput[];
}): Promise<ResubmitProposalResult> {
  const { access, user, requestId, relationshipId, fromProposalId, proposal: v2, clauses } = args;
  const { assumptions, exclusions, additionalTerms } = groupClauseBodies(clauses);

  // Document carryover (best-effort, AFTER the header + children commit — a missing
  // attachment must never fail the resubmit).
  await carryOverDocuments(fromProposalId, v2.id);

  const actingForTeammate = user.expertProfileId !== access.relationship.expertProfileId;

  // Key business event (after the version bump).
  log.info('Proposal resubmitted', {
    requestId,
    relationshipId,
    fromProposalId,
    newProposalId: v2.id,
    version: v2.version,
    actingForTeammate,
  });

  // Publish the resubmit event (fire-and-forget) — AFTER the commit. `recipient` for the expert side
  // is `{ role:'client', userId }` with the request's resolved client contact; without one there is
  // no `recipientId` and the client arm stays silent. BAL-720: the event is published regardless,
  // because the api's rules also alert Balo's owner (else every admin) while nobody at the client
  // has joined.
  const clientRecipientId =
    access.recipient.role === 'client'
      ? await resolveRequestClientRecipientId({
          id: requestId,
          companyId: access.request.companyId,
          createdByUserId: access.recipient.userId,
        })
      : undefined;
  const [expertName, submitterLabel] = await Promise.all([
    resubmittingExpertName(user, access.relationship),
    proposalSubmitterLabel(user, access.relationship.expertProfileId, access.request.companyId),
  ]);
  publishNotificationEvent('project.proposal_resubmitted', {
    correlationId: `${v2.id}--v${v2.version}`,
    projectRequestId: requestId,
    relationshipId,
    ...(clientRecipientId === undefined ? {} : { recipientId: clientRecipientId }),
    expertName,
    projectTitle: access.request.title,
    version: v2.version,
    priceCents: v2.priceCents,
    currency: v2.currency,
    companyId: access.request.companyId,
    baloOwnerUserId: access.request.baloOwnerUserId,
    clientCompanyName: access.request.company.name || 'the client',
    submitterLabel,
  }).catch(() => {
    // publishNotificationEvent logs internally.
  });

  // Revalidate the request-detail page AND the proposal surface.
  revalidatePath(`/projects/${requestId}`);
  revalidatePath(`/projects/${requestId}/proposal/${relationshipId}`);

  return {
    success: true,
    proposalId: v2.id,
    version: v2.version,
    expertProfileId: access.relationship.expertProfileId,
    analytics: {
      priceCents: v2.priceCents,
      currency: v2.currency,
      assumptionCount: assumptions.length,
      exclusionCount: exclusions.length,
      additionalTermCount: additionalTerms.length,
    },
  };
}

/**
 * Expert resubmits a revised proposal as a new version (A6.4 / BAL-290) — the
 * EXPERT-lens sibling of `submit-proposal.ts`. Re-validates readiness + re-sanitises
 * the client payload server-side, then atomically writes a fresh v(n+1) proposal row
 * (the repo flips v1 → `resubmitted`, inserts v2 as `submitted`/`is_current`),
 * re-parents milestones + installments, carries over documents (best-effort), and
 * notifies the CLIENT.
 *
 * Control flow: requireOnboardedUser → validate input → `resolveConversationAccess` →
 * delivery gate (the relationship's expert or their agency owner/admin) → re-load + verify the
 * current proposal (`changes_requested`, current, == fromProposalId) → sanitise → readiness
 * re-validation → `resubmit` (typed transition errors → friendly stale copy) → re-parent
 * children → document
 * carryover → log → notify the client (fire-and-forget) → revalidate → return
 * analytics for the island.
 *
 * BOUNDARY: does NOT advance the relationship or the request aggregate — the
 * relationship stays `proposal_submitted` throughout the changes loop.
 */
export async function resubmitProposalAction(
  input: ResubmitProposalInput
): Promise<ResubmitProposalResult> {
  let user;
  try {
    user = await requireOnboardedUser();
  } catch {
    return { success: false, error: NOT_SIGNED_IN };
  }

  const parsed = inputSchema.safeParse(input);
  if (!parsed.success) {
    return { success: false, error: INVALID_REQUEST };
  }
  const data = parsed.data;
  const { requestId, relationshipId, fromProposalId } = data;

  try {
    const access = await resolveConversationAccess(user, requestId, relationshipId);
    if (!access.ok) {
      return { success: false, error: access.error };
    }
    if (!(await holdsRelationshipDelivery(user, access.relationship))) {
      return { success: false, error: ONLY_EXPERT };
    }

    // Re-load + verify the current proposal (live, changes_requested, current,
    // == the claimed fromProposalId) — never trust the client's claim.
    const current = await loadCurrentChangesRequestedProposal(fromProposalId, relationshipId);
    if (current === undefined) {
      return { success: false, error: STALE_PROPOSAL };
    }

    // Sanitise the client's rich text server-side (never trust the client).
    const sanitised = sanitiseContent(data);

    // Server-side readiness re-validation (post-sanitise — a sanitiser can empty
    // the overview). Mirrors the composer's gating + submit-proposal's re-check.
    const readiness = validateResubmitReadiness(data, sanitised);
    if (!readiness.ready) {
      return { success: false, error: readiness.error };
    }

    // (a) Atomic version bump — flips v1 → `resubmitted`, inserts v2 (fresh UUID,
    //     version+1, is_current) AND writes v2's milestones + installments in the
    //     SAME transaction, so a current/submitted v2 never exists without its
    //     children. A stale double-resubmit trips the typed transition errors →
    //     friendly stale copy.
    const clauses = await resolveResubmitClauses(data, fromProposalId);
    const outcome = await resubmitWithStaleGuard({
      relationshipId,
      overview: sanitised.overview,
      pricingMethod: data.pricingMethod,
      priceCents: data.priceCents,
      currency: data.currency,
      timeframeWeeks: data.timeframeWeeks,
      depositCents: data.depositCents,
      rateCents: data.rateCents,
      cadence: data.cadence,
      milestones: sanitised.milestones,
      installments: sanitised.installments,
      clauses,
    });
    if (outcome.kind === 'stale') {
      return { success: false, error: STALE_PROPOSAL };
    }
    if (outcome.kind === 'coherence') {
      return coherenceFailure({
        rule: outcome.error.rule,
        pricingMethod: data.pricingMethod,
        proposalId: fromProposalId,
        relationshipId,
      });
    }
    return await finishResubmit({
      access,
      user,
      requestId,
      relationshipId,
      fromProposalId,
      proposal: outcome.proposal,
      clauses,
    });
  } catch (error) {
    // ⚠ fix round R1 — `proposalsRepository.resubmit` is one of the twelve writers serialised
    // on the per-request advisory lock (`_shared/request-lock.ts`); a 55P03 here means the
    // resubmit never wrote anything and a retry queues again. WARN + retryable copy, checked
    // BEFORE the generic fallback below — never `log.error` for an expected-rare, self-healing
    // event.
    const lockContention = lockContentionFailure(
      error,
      'Proposal resubmit aborted by lock contention — retryable',
      { requestId, relationshipId, fromProposalId, userId: user.id }
    );
    if (lockContention !== null) return lockContention;
    log.error('Resubmit proposal failed', {
      requestId,
      relationshipId,
      fromProposalId,
      userId: user.id,
      error: error instanceof Error ? error.message : String(error),
      stack: error instanceof Error ? error.stack : undefined,
    });
    return { success: false, error: GENERIC_FAILURE };
  }
}
