import { describe, expect, it, vi } from 'vitest';

vi.mock('./webhook.js', () => ({
  brevoInboundWebhookRoutes: async (fastify: {
    post: (path: string, handler: () => unknown) => void;
  }) => {
    fastify.post('/webhooks/brevo-inbound', () => ({ ok: true }));
  },
}));

import Fastify from 'fastify';
import { inboundEmailRoutes } from './index.js';

describe('inboundEmailRoutes', () => {
  it('registers the Brevo inbound webhook at /webhooks/brevo-inbound', async () => {
    const app = Fastify({ logger: false });
    await app.register(inboundEmailRoutes);
    await app.ready();

    const res = await app.inject({ method: 'POST', url: '/webhooks/brevo-inbound' });

    expect(res.statusCode).toBe(200);
    await app.close();
  });
});
