'use server';
import 'server-only';

import { z } from 'zod';
import { revalidatePath } from 'next/cache';
import { expertsRepository, payoutsRepository } from '@balo/db';
import { applicationWaitingDays } from '@balo/shared/experts';
import { personWithOrgLabel } from '@balo/shared/parties';
import { log } from '@/lib/logging';
import { publishNotificationEvent } from '@/lib/notifications/publish';
import { requireApplicationReviewer } from './_shared/require-application-reviewer';
import {
  APPLICATION_GONE,
  APPLICATION_NOT_PENDING,
  APPLICATION_GENERIC_FAILURE,
  type DecideApplicationActionResult,
} from './_shared/decision-outcome';

const inputSchema = z.object({ expertProfileId: z.uuid() }).strict();

/**
 * BAL-688 / ADR-1034 — payouts belong to the agency, so an approved expert whose agency has no
 * payout details yet is a prompt for that agency's billing admins (minus the approved expert, who
 * sees their own checklist). Nothing is published when the profile has no agency (the apply gate
 * and the backfill script own that) or the agency is already set up.
 *
 * Best-effort and post-commit: it swallows and logs its own failures, so a lookup or publish
 * hiccup can never turn a committed approval into a user-facing error. `correlationId` is the
 * approval's audit row id, the same per-write key `expert.approved` uses.
 */
async function publishPayoutDetailsNeededIfMissing(
  expertProfileId: string,
  decided: { applicantUserId: string; auditEventId: string }
): Promise<void> {
  try {
    const profile = await expertsRepository.findProfileById(expertProfileId);
    const agencyId = profile?.agencyId;
    if (!agencyId) return;
    if (await payoutsRepository.hasPayoutDetails(agencyId)) return;

    await publishNotificationEvent('agency.payout_details_needed', {
      correlationId: decided.auditEventId,
      agencyId,
      expertProfileId,
      memberUserId: decided.applicantUserId,
    });
  } catch (error) {
    log.error('Failed to publish payout-details-needed after approval', {
      expertProfileId,
      error: error instanceof Error ? error.message : String(error),
      stack: error instanceof Error ? error.stack : undefined,
    });
  }
}

/**
 * BAL-549 / ADR-1030 — approve an expert application. Gated on `REVIEW_EXPERT_APPLICATIONS`
 * (D7), re-resolved here rather than leaning on `admin/layout.tsx`'s `VIEW_PLATFORM_ADMIN` gate.
 *
 * Both pending labels are accepted (D4) — `decideApplication` itself decides what "pending"
 * means; this action does not narrow it.
 *
 * ⚠ `expert.approved`'s `correlationId` is the repository-returned `auditEventId`, NOT
 * `expertProfileId` (orchestrator §20.1 / plan §6.3) — a per-WRITE key, matching D5's reasoning
 * for the decline arm: a re-approve after a decline-and-reapply must not be deduped away against
 * a retained BullMQ job. Same payload type, same Zod arm (both uuids) — no schema change.
 */
export async function approveExpertApplicationAction(
  input: z.infer<typeof inputSchema>
): Promise<DecideApplicationActionResult> {
  const auth = await requireApplicationReviewer();
  if (!auth.ok) {
    return { success: false, error: auth.error, code: 'denied' };
  }

  const parsed = inputSchema.safeParse(input);
  if (!parsed.success) {
    return { success: false, error: 'Invalid request.' };
  }
  const { expertProfileId } = parsed.data;

  try {
    const result = await expertsRepository.decideApplication({
      expertProfileId,
      actorUserId: auth.user.id,
      decision: 'approve',
    });

    switch (result.outcome) {
      case 'not_found':
        return { success: false, error: APPLICATION_GONE, code: 'gone' };
      case 'not_pending':
        return { success: false, error: APPLICATION_NOT_PENDING, code: 'not_pending' };
      case 'decided':
        break;
      default:
        return result satisfies never;
    }

    log.info('Expert application approved', {
      expertProfileId,
      actorUserId: auth.user.id,
      applicantUserId: result.applicantUserId,
      previousStatus: result.previousStatus,
      auditEventId: result.auditEventId,
    });

    // ⚠ POST-COMMIT. `correlationId` is the audit row id — per WRITE, never per state.
    publishNotificationEvent('expert.approved', {
      correlationId: result.auditEventId,
      userId: result.applicantUserId,
      expertProfileId,
    }).catch(() => {
      // publishNotificationEvent logs internally
    });

    await publishPayoutDetailsNeededIfMissing(expertProfileId, result);

    revalidatePath('/admin/applications');
    revalidatePath(`/admin/applications/${expertProfileId}`);

    const decidedByLabel = personWithOrgLabel(
      [auth.user.firstName, auth.user.lastName].filter(Boolean).join(' '),
      'Balo'
    );

    return {
      success: true,
      analytics: {
        decision: 'approved',
        days_waiting: applicationWaitingDays(result.submittedAt, new Date()),
      },
      decidedByLabel,
    };
  } catch (error) {
    log.error('Failed to approve expert application', {
      expertProfileId,
      actorUserId: auth.user.id,
      error: error instanceof Error ? error.message : String(error),
      stack: error instanceof Error ? error.stack : undefined,
    });
    return { success: false, error: APPLICATION_GENERIC_FAILURE };
  }
}
