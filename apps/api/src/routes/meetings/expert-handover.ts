/**
 * `POST /meetings/expert-handover`: the post-commit half of handing an engagement's work to
 * another expert. Internal-auth only (`x-internal-api-key`), like `cancelled-teardown.ts`,
 * because it is a consequence of a `@balo/db` transaction that already committed and never a user
 * act.
 *
 * Per meeting it enqueues a retried `meeting-calendar-handover` job (withdraw the former expert's
 * calendar entry, project the new expert's). Then it rebuilds both experts' availability caches
 * once each, since the upcoming consultations moved from one to the other.
 */
import type { FastifyInstance } from 'fastify';
import { createLogger } from '@balo/shared/logging';
import { enqueueAvailabilityCacheRebuild } from '../../jobs/availability-cache.js';
import { enqueueMeetingCalendarHandover } from '../../jobs/meeting-calendar-handover.js';
import { requireInternalAuth } from '../../lib/internal-auth.js';
import { parseBodyOr400 } from '../../lib/route-helpers.js';
import { expertHandoverBodySchema } from './expert-handover.schema.js';

const log = createLogger('meeting-expert-handover-route');

export async function meetingExpertHandoverRoutes(fastify: FastifyInstance): Promise<void> {
  fastify.post(
    '/meetings/expert-handover',
    { preHandler: [requireInternalAuth] },
    async (request, reply) => {
      const body = parseBodyOr400(expertHandoverBodySchema, request, reply);
      if (body === null) return;

      const { handoverAuditId, fromExpertProfileId, toExpertProfileId, meetingIds } = body;

      await Promise.all(
        meetingIds.map((meetingId) =>
          enqueueMeetingCalendarHandover({
            meetingId,
            fromExpertProfileId,
            toExpertProfileId,
            handoverAuditId,
          })
        )
      );
      await Promise.all(
        [fromExpertProfileId, toExpertProfileId].map((expertProfileId) =>
          enqueueAvailabilityCacheRebuild(expertProfileId, request.log)
        )
      );

      log.info(
        { handoverAuditId, fromExpertProfileId, toExpertProfileId, queued: meetingIds.length },
        'Expert handover calendar jobs queued'
      );

      reply.code(200).send({ queued: meetingIds.length });
    }
  );
}
