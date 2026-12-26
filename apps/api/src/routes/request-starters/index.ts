import type { FastifyInstance } from 'fastify';
import { createLogger } from '@balo/shared/logging';
import { requireInternalAuth } from '../../lib/internal-auth.js';
import { parseBodyOr400 } from '../../lib/route-helpers.js';
import { enqueueRequestStarterMatch } from '../../jobs/request-starter-match.js';
import { enqueueRequestStarterMatchBodySchema } from './schema.js';

const log = createLogger('request-starters-routes');

/**
 * POST /request-starters/match — enqueue the starter-matching job for one submitted request.
 *
 * Internal-auth only (`x-internal-api-key`): a system consequence of a request the web has
 * already submitted, never a user act, so there is no user to rate-limit. The body is the request
 * id alone and the job re-reads everything else, so the route trusts nothing the caller sends.
 * The job itself skips a request that is missing or already matched.
 */
export async function requestStarterRoutes(fastify: FastifyInstance): Promise<void> {
  fastify.post(
    '/request-starters/match',
    { preHandler: [requireInternalAuth] },
    async (request, reply) => {
      const body = parseBodyOr400(enqueueRequestStarterMatchBodySchema, request, reply);
      if (body === null) return;

      try {
        await enqueueRequestStarterMatch({ projectRequestId: body.projectRequestId });
      } catch (error) {
        // `err` keeps the serializer's type/message/stack/cause. The payload is one uuid.
        log.error(
          { err: error, projectRequestId: body.projectRequestId },
          'Failed to enqueue request starter match'
        );
        reply.code(503).send({ error: 'enqueue_failed' });
        return;
      }

      reply.code(202).send({ enqueued: true });
    }
  );
}
