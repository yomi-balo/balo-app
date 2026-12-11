import { Worker, type Job } from 'bullmq';
import { payoutsRepository, type EntityType } from '@balo/db';

import { createRedisConnection } from '../lib/redis.js';
import {
  reconstructFormValues,
  registerBeneficiary,
  resolveBeneficiaryAgencyId,
  type BeneficiaryRegistrationTarget,
} from '../services/airwallex/beneficiary.js';
import { AirwallexApiError } from '../services/airwallex/errors.js';

// ── Job data shape ──────────────────────────────────────────────

/**
 * Who to register: the agency and its payee name (ADR-1034), or the per-expert shape of jobs
 * queued by the build before BAL-688, which resolves through the profile's agency.
 */
export type VerifyBeneficiaryJobData = BeneficiaryRegistrationTarget;

export const VERIFY_BENEFICIARY_QUEUE = 'verify-beneficiary';

// ── Processor ───────────────────────────────────────────────────

/**
 * A 5xx or network failure: rethrow so BullMQ retries, except on the final attempt, which keeps
 * `pending_verification` (an outage is not invalid bank details). A future sweep or a manual
 * admin action can re-trigger registration.
 */
async function handleRegistrationFailure(
  job: Job<VerifyBeneficiaryJobData>,
  err: unknown
): Promise<void> {
  const isLastAttempt = job.attemptsMade + 1 >= (job.opts.attempts ?? 1);
  if (!isLastAttempt) {
    throw err;
  }

  await job.log('Final attempt failed — keeping pending_verification');
  if (err instanceof AirwallexApiError) {
    await job.log(`Airwallex error: ${err.status} — ${err.message}`);
  }
}

/** Registers the agency's beneficiary with Airwallex, unless it is already verified. */
export async function processVerifyBeneficiary(job: Job<VerifyBeneficiaryJobData>): Promise<void> {
  const target = await resolveBeneficiaryAgencyId(job.data);
  if (!target) {
    await job.log('No payee agency found — skipping');
    return;
  }
  const { agencyId, payeeName, legacyExpertProfileId } = target;

  // Fetch current payout details from DB
  const details = await payoutsRepository.findByAgencyId(agencyId);
  if (!details) {
    await job.log('No payout details found — skipping');
    return;
  }

  // A legacy per-expert job may only act on the details row that expert saved
  if (legacyExpertProfileId !== undefined && details.expertProfileId !== legacyExpertProfileId) {
    await job.log('Payout details belong to another profile — skipping');
    return;
  }

  // Skip if already verified
  if (details.beneficiaryStatus === 'verified' && details.airwallexBeneficiaryId) {
    await job.log('Already verified — skipping');
    return;
  }

  const formValues = reconstructFormValues(details);
  const updatedAtMs = details.updatedAt.getTime();
  const entityType = (details.entityType as EntityType) ?? 'COMPANY';

  try {
    const result = await registerBeneficiary(
      formValues,
      payeeName,
      agencyId,
      updatedAtMs,
      entityType
    );

    if (result.success) {
      await payoutsRepository.updateBeneficiaryStatus(agencyId, {
        airwallexBeneficiaryId: result.beneficiaryId,
        beneficiaryStatus: 'verified',
        beneficiaryRegisteredAt: new Date(),
      });
      await job.log(`Beneficiary registered: ${result.beneficiaryId}`);
    } else {
      // 4xx validation error — do not retry
      await payoutsRepository.updateBeneficiaryStatus(agencyId, {
        beneficiaryStatus: 'invalid',
      });
      await job.log(`Validation error: ${result.error}`);
    }
  } catch (error: unknown) {
    await handleRegistrationFailure(job, error);
  }
}

// ── Worker ──────────────────────────────────────────────────────

export function startVerifyBeneficiaryWorker(): Worker<VerifyBeneficiaryJobData> {
  return new Worker<VerifyBeneficiaryJobData>(VERIFY_BENEFICIARY_QUEUE, processVerifyBeneficiary, {
    connection: createRedisConnection(),
    concurrency: 5,
  });
}
