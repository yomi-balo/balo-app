'use server';
import 'server-only';
import { withAuth } from '@/lib/auth/with-auth';
import { expertsRepository, type ApplicationWithRelations } from '@balo/db';
import { buildExpertApplicationSubmittedPayload } from '@balo/shared/notifications';
import { log } from '@/lib/logging';
import { publishNotificationEvent } from '@/lib/notifications/publish';
import { DECLINED_APPLICATION_ERROR } from './declined-application-copy';
import { findSubmitBlocker } from './submit-blockers';
import { syncSessionExpertProfileId } from './sync-session-expert-profile';

interface SubmitResult {
  success: boolean;
  error?: string;
  failingStep?: string;
}

/**
 * The user-facing refusal for a non-`draft` application, or `null` when the submit may proceed.
 *
 * ⚠ THE DECLINED ARM ANSWERS FOR ITSELF (web-review fix round, W1). One branch used to cover
 * every non-draft status with "Application already submitted" — true for
 * `submitted`/`under_review`/`approved`, FALSE for `rejected`: that applicant's application was
 * reviewed and DECLINED, not "already submitted", and the message left them with no idea what had
 * happened or what to do. The `rejected` case now gets the honest message, and a `log.warn` so we
 * can see how often a declined applicant tries (the follow-up ticket's demand signal).
 *
 * ⚠ THIS IS NOT THE RE-APPLICATION TRANSITION and must not become it — see
 * `DECLINED_APPLICATION_ERROR`'s docblock. BAL-557's `startNewApplicationAction` is the only
 * route from `rejected` back to `draft`; this refusal stands for a still-`rejected` row.
 *
 * ⚠ EXTRACTED ONLY TO SHED COGNITIVE COMPLEXITY. Inlining the second branch put
 * `submitApplicationAction` at 16 against SonarCloud's cap of 15 (`pnpm lint:sonar:diff`). The
 * behaviour is exactly what the two inline `if`s did, in the same order.
 */
function refusalForStatus(
  status: ApplicationWithRelations['profile']['applicationStatus'],
  context: { readonly userId: string; readonly expertProfileId: string }
): string | null {
  if (status === 'draft') return null;
  if (status === 'rejected') {
    log.warn('Declined expert application attempted a re-submit', context);
    return DECLINED_APPLICATION_ERROR;
  }
  return 'Application already submitted';
}

export const submitApplicationAction = withAuth(
  async (session, expertProfileId: string): Promise<SubmitResult> => {
    try {
      // 1. Load full application
      const application = await expertsRepository.findApplicationWithRelations(expertProfileId);
      if (!application) {
        return { success: false, error: 'Application not found' };
      }

      // 2. Verify ownership
      if (application.profile.userId !== session.user.id) {
        return { success: false, error: 'Unauthorized' };
      }

      // 3. Verify status is draft (see `refusalForStatus` for the two refusals).
      const statusRefusal = refusalForStatus(application.profile.applicationStatus, {
        userId: session.user.id,
        expertProfileId,
      });
      if (statusRefusal !== null) {
        return { success: false, error: statusRefusal };
      }

      // 4. Server-side validation of all required data, in wizard order (see `findSubmitBlocker`).
      const blocker = findSubmitBlocker(application);
      if (blocker !== null) {
        log.warn('Expert application submission validation failed', {
          userId: session.user.id,
          expertProfileId,
          failingStep: blocker.failingStep,
          error: blocker.reason,
        });
        return { success: false, error: blocker.error, failingStep: blocker.failingStep };
      }

      // 5. Submit — ONE locked transaction, re-checks `draft` and appends the per-write audit
      // row. `not_found`/`not_draft` are ordinary states here (a stale tab racing this same
      // read), not exceptions.
      const submitResult = await expertsRepository.submitApplication({
        applicantUserId: session.user.id,
        verticalId: application.profile.verticalId,
        now: new Date(),
      });

      if (submitResult.outcome === 'not_found') {
        return { success: false, error: 'Application not found' };
      }
      if (submitResult.outcome === 'not_draft') {
        const statusRefusal = refusalForStatus(submitResult.currentStatus, {
          userId: session.user.id,
          expertProfileId,
        });
        return {
          success: false,
          error: statusRefusal ?? 'Application already submitted',
        };
      }

      await syncSessionExpertProfileId(session, submitResult.expertProfileId);

      log.info('Expert application submitted', {
        userId: session.user.id,
        expertProfileId,
        auditEventId: submitResult.auditEventId,
        productsCount: new Set(application.competencies.map((c) => c.productId)).size,
        certsCount: application.certifications.length,
        workHistoryCount: application.workHistory.length,
      });

      // 6. Publish domain event (notification engine) — fire-and-forget. `correlationId` is the
      // audit row id, unique per WRITE, so a resubmission after a reopen is not deduped against
      // the first submission's retained BullMQ job.
      publishNotificationEvent(
        'expert.application_submitted',
        buildExpertApplicationSubmittedPayload({
          userId: session.user.id,
          expertProfileId: submitResult.expertProfileId,
          auditEventId: submitResult.auditEventId,
        })
      ).catch(() => {
        // publishNotificationEvent logs internally
      });

      return { success: true };
    } catch (error) {
      log.error('Expert application submission failed', {
        userId: session.user.id,
        expertProfileId,
        error: error instanceof Error ? error.message : String(error),
        stack: error instanceof Error ? error.stack : undefined,
      });
      return {
        success: false,
        error: 'Something went wrong submitting your application. Please try again.',
      };
    }
  }
);
