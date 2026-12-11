import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { payoutsRepository, type EntityType } from '@balo/db';

import { requireInternalAuth } from '../../lib/internal-auth.js';
import { buildJobId, getQueue } from '../../lib/queue.js';
import {
  reconstructFormValues,
  registerBeneficiary,
  resolveBeneficiaryAgencyId,
} from '../../services/airwallex/beneficiary.js';
import { AirwallexApiError } from '../../services/airwallex/errors.js';
import { VERIFY_BENEFICIARY_QUEUE } from '../../jobs/verify-beneficiary.js';

// ── Validation ──────────────────────────────────────────────────

const agencyBodySchema = z.object({
  agencyId: z.string().uuid(),
  payeeName: z.string().min(1),
});

/** The per-expert body the web build before BAL-688 sends; accepted for deploy skew. */
const legacyBodySchema = z.object({
  expertProfileId: z.string().uuid(),
  expertName: z.string().min(1),
});

const bodySchema = z.union([agencyBodySchema, legacyBodySchema]);

// ── Retry ───────────────────────────────────────────────────────

/** Logs a failed registration: a 5xx is expected noise (warn), anything else is an error. */
function logRegistrationFailure(request: FastifyRequest, error: unknown, agencyId: string): void {
  if (error instanceof AirwallexApiError) {
    request.log.warn({ status: error.status, agencyId }, 'Airwallex 5xx — enqueuing for retry');
    return;
  }
  request.log.error(
    {
      agencyId,
      error: error instanceof Error ? error.message : String(error),
      stack: error instanceof Error ? error.stack : undefined,
    },
    'Beneficiary registration failed — enqueuing for retry'
  );
}

/** Enqueues the BullMQ retry with exponential backoff; a queue failure is logged, not thrown. */
async function enqueueRetry(
  request: FastifyRequest,
  data: { agencyId: string; payeeName: string },
  updatedAtMs: number
): Promise<void> {
  try {
    const queue = getQueue(VERIFY_BENEFICIARY_QUEUE);
    await queue.add('verify-beneficiary', data, {
      jobId: buildJobId('verify-beneficiary', data.agencyId, String(updatedAtMs)),
      attempts: 5,
      backoff: {
        type: 'exponential',
        delay: 30_000, // 30s, 60s, 120s, 240s, 480s
      },
    });
  } catch (error: unknown) {
    request.log.error(
      {
        agencyId: data.agencyId,
        error: error instanceof Error ? error.message : String(error),
      },
      'Failed to enqueue verify-beneficiary job'
    );
  }
}

// ── Route ───────────────────────────────────────────────────────

export async function beneficiaryRoute(fastify: FastifyInstance): Promise<void> {
  fastify.post(
    '/api/payouts/beneficiary',
    { preHandler: [requireInternalAuth] },
    async (request, reply) => {
      const parsed = bodySchema.safeParse(request.body);

      if (!parsed.success) {
        return reply.status(400).send({
          error: 'Invalid request body',
          details: parsed.error.issues.map((i: { message: string }) => i.message),
        });
      }

      const target = await resolveBeneficiaryAgencyId(parsed.data);
      if (!target) {
        return reply.status(404).send({ error: 'Payout details not found' });
      }
      const { agencyId, payeeName, legacyExpertProfileId } = target;

      // Fetch payout details from DB
      const details = await payoutsRepository.findByAgencyId(agencyId);
      if (!details) {
        return reply.status(404).send({ error: 'Payout details not found' });
      }

      // The legacy per-expert shape may only act on the details row that expert saved
      if (
        legacyExpertProfileId !== undefined &&
        details.expertProfileId !== legacyExpertProfileId
      ) {
        return reply.status(404).send({ error: 'Payout details not found' });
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
          // Airwallex accepted — mark verified
          await payoutsRepository.updateBeneficiaryStatus(agencyId, {
            airwallexBeneficiaryId: result.beneficiaryId,
            beneficiaryStatus: 'verified',
            beneficiaryRegisteredAt: new Date(),
          });

          return reply.send({
            success: true,
            beneficiaryId: result.beneficiaryId,
            beneficiaryStatus: 'verified',
          });
        }

        // 4xx validation error — mark invalid
        await payoutsRepository.updateBeneficiaryStatus(agencyId, {
          beneficiaryStatus: 'invalid',
        });

        return reply.status(422).send({
          success: false,
          beneficiaryStatus: 'invalid',
          airwallexFieldErrors: result.fieldErrors,
        });
      } catch (error: unknown) {
        // 5xx or network error — enqueue for background retry
        logRegistrationFailure(request, error, agencyId);

        await payoutsRepository.updateBeneficiaryStatus(agencyId, {
          beneficiaryStatus: 'pending_verification',
        });

        await enqueueRetry(request, { agencyId, payeeName }, updatedAtMs);

        return reply.status(202).send({
          success: false,
          beneficiaryStatus: 'pending_verification',
          retryEnqueued: true,
        });
      }
    }
  );
}
