import type { FastifyInstance } from 'fastify';
import { brevoInboundWebhookRoutes } from './webhook.js';

/**
 * Inbound-email route plugin (ADR-1064). No raw-body capture: Brevo's inbound webhook carries no
 * signature over the bytes, so the JSON parser is left alone. Routes carry no prefix, so the path
 * is literally `/webhooks/brevo-inbound`.
 */
export async function inboundEmailRoutes(fastify: FastifyInstance): Promise<void> {
  await fastify.register(brevoInboundWebhookRoutes);
}
