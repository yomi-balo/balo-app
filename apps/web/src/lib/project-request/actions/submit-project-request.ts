'use server';
import 'server-only';
import { z } from 'zod';
import { withAuth } from '@/lib/auth/with-auth';
import { projectRequestsRepository } from '@balo/db';
import { DEFAULT_BALO_FEE_BPS } from '@balo/shared/pricing';
import { log } from '@/lib/logging';
import { authorizeSourceCase } from '@/lib/project-request/authorize-source-case';
import { flagRiskyProjectRequest } from '@/lib/project-request/flag-risky-project-request';
import { queueRequestStarterMatchForClientSubmit } from '@/lib/project-request/request-starter-match';
import {
  SUBMIT_GENERIC_ERROR,
  authorizeDirectEligibility,
  prepareProjectRequestSubmission,
  publishProjectRequestSubmitted,
} from '@/lib/project-request/submit-request-core';
import { projectRequestInputSchema } from './schemas';

/** Raw (pre-validation) input — `source` and arrays are optional (schema defaults them). */
type RawProjectRequestInput = z.input<typeof projectRequestInputSchema>;

interface SubmitProjectRequestResult {
  success: boolean;
  projectRequestId?: string;
  error?: string;
  /** Set when a `direct` request was refused because the expert cannot take new work. */
  code?: 'expert_unavailable';
}

export const submitProjectRequestAction = withAuth(
  async (session, rawInput: RawProjectRequestInput): Promise<SubmitProjectRequestResult> => {
    try {
      const input = projectRequestInputSchema.parse(rawInput);

      // 1-3. Sanitise the brief, scope-check its documents against THIS session, and validate
      //      the taxonomy ids — one definition shared with the staff-raised submit.
      const prepared = await prepareProjectRequestSubmission(
        { userId: session.user.id, companyId: session.user.companyId },
        input
      );
      if (!prepared.ok) {
        return { success: false, error: prepared.error };
      }
      const { safeHtml } = prepared;

      // 4. Resolve the expert (direct only). companyId/createdByUserId are from
      //    the session, never client-supplied.
      const expertProfileId = input.sendTo === 'direct' ? input.expertProfileId : null;

      // 4b. BAL-589 — re-authorize a case conversion. `sourceCaseId` is client input and
      //     is checked against the session, exactly like every other input above — the
      //     client's own gating (the render hint) is never trusted as the real gate.
      const sourceCaseGate = await authorizeSourceCase({
        sourceCaseId: input.sourceCaseId,
        sendTo: input.sendTo,
        directExpertProfileId: expertProfileId,
        user: session.user,
      });
      if (!sourceCaseGate.ok) {
        return { success: false, error: sourceCaseGate.error };
      }
      const { sourceCase } = sourceCaseGate;

      const eligibilityGate = await authorizeDirectEligibility(
        input.sendTo,
        expertProfileId,
        session.user.id
      );
      if (!eligibilityGate.ok) {
        return { success: false, error: eligibilityGate.error, code: eligibilityGate.code };
      }

      // 5. Persist request + tags + products + documents in one transaction. A direct request
      //    is stored at `eoi_submitted` with its expert's relationship and automatic EOI — see
      //    the repository.
      const created = await projectRequestsRepository.createProjectRequest({
        request: {
          companyId: session.user.companyId,
          createdByUserId: session.user.id,
          sendTo: input.sendTo,
          expertProfileId,
          status: 'requested',
          source: input.source,
          title: input.title,
          description: safeHtml,
          // Optional budget/timeline (A1 captures them, AUD-fixed — the form has
          // no currency picker yet; the column exists for a future multi-currency
          // ticket). Nullable, so omitting them preserves the existing contract.
          budgetMinCents: input.budgetMinCents,
          budgetMaxCents: input.budgetMaxCents,
          budgetCurrency: 'aud',
          // Balo service margin, server-fixed at request creation (like
          // budgetCurrency). Proposals snapshot this at create/resubmit.
          baloFeeBps: DEFAULT_BALO_FEE_BPS,
          timeline: input.timeline,
          briefFacts: input.briefFacts,
          sourceCaseId: sourceCase?.id ?? null,
        },
        tagIds: input.tagIds,
        productIds: input.productIds,
        documents: input.documents.map((d) => ({
          r2Key: d.r2Key,
          fileName: d.fileName,
          contentType: d.contentType,
          sizeBytes: d.sizeBytes,
        })),
      });

      log.info('Project request submitted', {
        userId: session.user.id,
        companyId: session.user.companyId,
        expertProfileId,
        projectRequestId: created.id,
        source: input.source,
        sendTo: input.sendTo,
        tagCount: input.tagIds.length,
        productCount: input.productIds.length,
        documentCount: input.documents.length,
        // Capture presence only — never the amounts.
        hasBudget: input.budgetMinCents !== null || input.budgetMaxCents !== null,
        hasTimeline: input.timeline !== null,
        // Count only — never which facts or their values.
        factCount: input.briefFacts === null ? 0 : Object.keys(input.briefFacts).length,
        sourceCaseId: sourceCase?.id,
      });

      // 5b. BAL-710 — a risky brief is put in front of an admin, never blocked. The helper
      //     swallows its own failures; both the manual and the AI-drafted path land here.
      await flagRiskyProjectRequest({
        projectRequestId: created.id,
        title: input.title,
        safeHtml,
        sendTo: input.sendTo,
        userId: session.user.id,
      });

      // 6. Publish the routing-appropriate event (fire-and-forget — a
      //    notification failure must not fail the submit).
      publishProjectRequestSubmitted({
        created,
        companyId: session.user.companyId,
        sendTo: input.sendTo,
        expertProfileId,
        tagIds: input.tagIds,
        productIds: input.productIds,
        documentCount: input.documents.length,
        sourceCase,
      });

      // 7. BAL-726 — learn from the request. Deferred and best-effort: it never throws, and a
      //    failed enqueue leaves the submit untouched. Balo staff submitting for themselves skip.
      queueRequestStarterMatchForClientSubmit(session.user, created.id);

      return { success: true, projectRequestId: created.id };
    } catch (error) {
      log.error('Project request submission failed', {
        userId: session.user.id,
        error: error instanceof Error ? error.message : String(error),
        stack: error instanceof Error ? error.stack : undefined,
      });
      return { success: false, error: SUBMIT_GENERIC_ERROR };
    }
  }
);
