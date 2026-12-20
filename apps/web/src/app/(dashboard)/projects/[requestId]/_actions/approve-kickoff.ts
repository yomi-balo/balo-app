'use server';

import 'server-only';

import { z } from 'zod';
import { revalidatePath } from 'next/cache';
import {
  proposalsRepository,
  projectRequestsRepository,
  projectEngagementsRepository,
  InvalidStatusTransitionError,
  KickoffGatesIncompleteError,
  TaxNotLockedError,
  EngagementTermsCoherenceError,
  ExpertNoLongerAvailableError,
  type Proposal,
  type ProjectRequestWithRelations,
} from '@balo/db';
import { PLATFORM_CAPABILITIES } from '@/lib/authz/platform';
import { log } from '@/lib/logging';
import { publishNotificationEvent } from '@/lib/notifications/publish';
import { upfrontForProposal } from '@/lib/project-request/kickoff-upfront';
import { resolveRequestClientRecipientId } from '@/lib/project-request/request-client-recipient';
import { lockContentionFailure } from './_shared/deadlock';
import { requireRequestStaffCapability } from './_shared/require-request-staff-capability';

const inputSchema = z.object({
  requestId: z.uuid(),
  // A CLAIM — validated against the request's accepted relationship below.
  relationshipId: z.uuid(),
});

export type ApproveKickoffInput = z.infer<typeof inputSchema>;

export type ApproveKickoffResult =
  | { success: true; engagementId: string }
  | { success: false; error: string };

const INVALID_REQUEST = 'Invalid request.';
const STALE = 'This request is no longer awaiting kickoff approval.';
const GATES_INCOMPLETE =
  'The client needs to add billing details, and the upfront invoice must be raised first.';
const TAX_NOT_LOCKED =
  "The tax hasn't locked yet, so the invoice amount isn't final. Fix the tax rule, then try again.";
const GENERIC_FAILURE = 'Could not approve this kickoff. Please try again.';
// ADR-1062 — the expert's login was retired (agency departure), suspended or deleted.
const EXPERT_UNAVAILABLE =
  'This expert’s login is no longer active, so nobody could deliver this engagement. The kickoff can’t be approved.';
// Defensive: a coherent accepted proposal's snapshotted terms always pass the
// `@balo/db` engagement coherence guard, so this should never fire on this path —
// but if it does, surface clean copy instead of an unhandled 500.
const TERMS_INCONSISTENT =
  "This proposal's commercial terms are inconsistent and can't be turned into an engagement. Please review the proposal pricing.";

/** Display name for a person on the request graph (notification body). */
function displayName(firstName: string | null, lastName: string | null, fallback: string): string {
  return [firstName, lastName].filter(Boolean).join(' ').trim() || fallback;
}

/** The graph + accepted proposal an approval needs, resolved and verified. */
interface ApprovableKickoff {
  request: ProjectRequestWithRelations;
  rel: ProjectRequestWithRelations['relationships'][number];
  proposal: Proposal;
}

/**
 * Load + verify everything the approval needs — never trust the admin's claim.
 * The request must be `accepted`, the claimed relationship must BE the accepted
 * one (the winning expert), the client's billing must be confirmed, the accepted
 * current proposal (whose commercial terms are snapshotted) must be live, and —
 * when that proposal has anything due upfront — the upfront invoice must have been
 * raised. Returns the resolved graph, or a friendly error string for any failure.
 */
async function loadApprovableKickoff(
  requestId: string,
  relationshipId: string
): Promise<ApprovableKickoff | { error: string }> {
  const request = await projectRequestsRepository.findByIdWithRelations(requestId);
  if (request === undefined) {
    return { error: INVALID_REQUEST };
  }

  // Must be an accepted request, and the claimed relationship must BE the
  // accepted one (the winning expert).
  const rel = request.relationships.find((r) => r.status === 'accepted');
  if (request.status !== 'accepted' || rel?.id !== relationshipId) {
    return { error: STALE };
  }

  if (request.clientBillingConfirmedAt === null) {
    return { error: GATES_INCOMPLETE };
  }

  // Re-load + verify the accepted current proposal — its commercial terms are
  // snapshotted into the engagement. Never trust a stale read.
  const proposal = await proposalsRepository.findCurrentByRelationship(rel.id);
  if (proposal === undefined || !proposal.isCurrent || proposal.status !== 'accepted') {
    return { error: STALE };
  }

  // Confirming payment is only possible once there is an invoice to pay. A deal with
  // nothing due upfront has no invoice step and is approved straight after billing.
  if (request.upfrontInvoiceRaisedAt === null && (await upfrontForProposal(proposal)) !== null) {
    return { error: GATES_INCOMPLETE };
  }

  return { request, rel, proposal };
}

/**
 * Advance the request AND materialise the engagement in ONE transaction
 * (`materializeFromKickoff`), snapshotting the proposal's terms. A benign
 * double-approve race (another admin already advanced) trips
 * `InvalidStatusTransitionError`; a gate unconfirmed between the load and the
 * locked write trips `KickoffGatesIncompleteError`; a request whose tax has not locked trips `TaxNotLockedError`; an incoherent terms snapshot
 * trips `EngagementTermsCoherenceError` (defensive — a coherent accepted proposal
 * always passes); an expert whose login is no longer live trips
 * `ExpertNoLongerAvailableError` (ADR-1062) — all five map to friendly copy. Any other error
 * rethrows to the action's generic boundary.
 *
 * The same transaction re-anchors the won thread's live calls onto the engagement (BAL-616). A
 * `MeetingReanchorOwnerMismatchError` from that step is not mapped here: it means a call's owning
 * company or delivering expert differs from the engagement's, which no coherent request produces,
 * so it falls through to the action's generic `log.error` + error copy and rolls the kickoff back.
 *
 * `approvingAdminUserId` is the authenticated approving admin (`admin.id`) —
 * recorded by `@balo/db` as the milestone snapshot author + the actor on the
 * `engagement.milestones_snapshotted` audit event (BAL-330).
 */
async function commitKickoff(
  loaded: ApprovableKickoff,
  approvingAdminUserId: string
): Promise<
  | { engagementId: string; closedRelationshipIds: string[]; reanchoredMeetingIds: string[] }
  | { error: string }
> {
  const { request, rel, proposal } = loaded;
  try {
    const { engagement, closedRelationshipIds, reanchoredMeetingIds } =
      await projectEngagementsRepository.materializeFromKickoff({
        requestId: request.id,
        companyId: request.companyId,
        expertProfileId: rel.expertProfileId,
        sourceProposalId: proposal.id,
        relationshipId: rel.id,
        approvingAdminUserId,
        pricingMethod: proposal.pricingMethod,
        priceCents: proposal.priceCents,
        baloFeeBps: proposal.baloFeeBps,
        currency: proposal.currency,
        depositCents: proposal.depositCents ?? undefined,
        rateCents: proposal.rateCents ?? undefined,
        cadence: proposal.cadence ?? undefined,
      });
    return { engagementId: engagement.id, closedRelationshipIds, reanchoredMeetingIds };
  } catch (error) {
    if (error instanceof InvalidStatusTransitionError) {
      return { error: STALE };
    }
    if (error instanceof KickoffGatesIncompleteError) {
      return { error: GATES_INCOMPLETE };
    }
    if (error instanceof TaxNotLockedError) {
      return { error: TAX_NOT_LOCKED };
    }
    if (error instanceof ExpertNoLongerAvailableError) {
      log.warn('Kickoff approval refused: the expert is no longer live', {
        requestId: request.id,
        relationshipId: rel.id,
        expertProfileId: proposal.expertProfileId,
      });
      return { error: EXPERT_UNAVAILABLE };
    }
    if (error instanceof EngagementTermsCoherenceError) {
      // Should not happen on this path (accept() guarantees coherence). Log it as a
      // recoverable anomaly and surface clean copy rather than a 500. No analytics.
      log.warn('Engagement terms coherence rejected at kickoff', {
        rule: error.rule,
        requestId: request.id,
        relationshipId: rel.id,
        proposalId: proposal.id,
      });
      return { error: TERMS_INCONSISTENT };
    }
    throw error;
  }
}

/**
 * Admin approves a kickoff (BAL-291 / A6.5) — confirming the upfront invoice is
 * paid (or, with nothing due upfront, approving straight after billing), collapsed
 * into the request's `accepted → kickoff_approved` transition. `commitKickoff` runs the transition AND engagement materialisation
 * in one tx (snapshotting the accepted proposal's terms); then the client (and,
 * via the resolver, the delivering expert) is notified — fire-and-forget, AFTER
 * the commit.
 *
 * Control flow: requireRequestStaffCapability(MANAGE_ANY_KICKOFF_GATE) → validate input →
 * `loadApprovableKickoff` (request `accepted`, claimed relationship is the accepted one, billing
 * confirmed, accepted current proposal live, upfront invoice raised when anything is due) → `commitKickoff` (typed transition errors →
 * friendly copy) → log → notify → revalidate → return.
 *
 * Analytics are fired CLIENT-side by the component (PROJECT_KICKOFF_APPROVED);
 * this action does not track server-side.
 */
export async function approveKickoffAction(
  input: ApproveKickoffInput
): Promise<ApproveKickoffResult> {
  const auth = await requireRequestStaffCapability(PLATFORM_CAPABILITIES.MANAGE_ANY_KICKOFF_GATE);
  if (!auth.ok) {
    return { success: false, error: auth.error };
  }
  const admin = auth.user;

  const parsed = inputSchema.safeParse(input);
  if (!parsed.success) {
    return { success: false, error: INVALID_REQUEST };
  }
  const { requestId, relationshipId } = parsed.data;

  try {
    const loaded = await loadApprovableKickoff(requestId, relationshipId);
    if ('error' in loaded) {
      return { success: false, error: loaded.error };
    }

    const committed = await commitKickoff(loaded, admin.id);
    if ('error' in committed) {
      return { success: false, error: committed.error };
    }

    const { request, rel } = loaded;
    const { engagementId, closedRelationshipIds, reanchoredMeetingIds } = committed;

    // Key business event (after the commit).
    log.info('Kickoff approved', {
      requestId,
      relationshipId: rel.id,
      engagementId,
      expertProfileId: rel.expertProfileId,
      userId: admin.id,
      // BAL-431 (Ruling 2) — how many OTHER live tracks this award closed for files
      // (`not_selected_at` stamped in the same transaction). Zero on a single-track request.
      closedTrackCount: closedRelationshipIds.length,
      // BAL-616 — how many of the won thread's live calls moved onto the engagement in the
      // same transaction (`project_call` attached, `request_interaction` kept).
      reanchoredCallCount: reanchoredMeetingIds.length,
    });

    // Notify the client (and, via the resolver, the delivering expert) — AFTER
    // the commit, fire-and-forget. Names are derived from the request graph.
    const expertName = displayName(
      rel.expertProfile.user.firstName,
      rel.expertProfile.user.lastName,
      'the expert'
    );
    const clientName = displayName(
      request.createdByUser.firstName,
      request.createdByUser.lastName,
      'The client'
    );
    // This one event also tells the delivering expert, and `recipientId` is required by its
    // payload, so an ownerless company falls back to the creator rather than dropping the
    // expert's notice with the client's.
    const clientRecipientId =
      (await resolveRequestClientRecipientId(request)) ?? request.createdByUserId;
    publishNotificationEvent('project.kickoff_approved', {
      correlationId: requestId,
      projectRequestId: requestId,
      relationshipId: rel.id,
      expertProfileId: rel.expertProfileId,
      recipientId: clientRecipientId,
      title: request.title,
      expertName,
      clientName,
      clientCompanyName: request.company?.name ?? 'their company',
      engagementId,
    }).catch(() => {
      // publishNotificationEvent logs internally.
    });

    // Revalidate the request-detail page AND the proposal surface, so
    // back-navigation there doesn't serve a stale "awaiting approval" state.
    revalidatePath(`/projects/${requestId}`);
    revalidatePath(`/projects/${requestId}/proposal/${rel.id}`);

    return { success: true, engagementId };
  } catch (error) {
    // ⚠ fix round R1 — `projectEngagementsRepository.materializeFromKickoff` is one of the
    // twelve writers serialised on the per-request advisory lock (`_shared/request-lock.ts`) —
    // the single LARGEST transaction of that set. A 55P03 here means the kickoff never
    // materialised and a retry queues again. WARN + retryable copy, checked BEFORE the generic
    // fallback below — never `log.error` for an expected-rare, self-healing event.
    const lockContention = lockContentionFailure(
      error,
      'Kickoff approval aborted by lock contention — retryable',
      { requestId, relationshipId, userId: admin.id }
    );
    if (lockContention !== null) return lockContention;
    log.error('Failed to approve kickoff', {
      requestId,
      relationshipId,
      userId: admin.id,
      error: error instanceof Error ? error.message : String(error),
      stack: error instanceof Error ? error.stack : undefined,
    });
    return { success: false, error: GENERIC_FAILURE };
  }
}
