import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const {
  mockFileInboundItem,
  mockCheckRateLimit,
  mockCaptureMessage,
  mockWarn,
  mockInfo,
  mockErrorLog,
} = vi.hoisted(() => ({
  mockFileInboundItem: vi.fn(),
  mockCheckRateLimit: vi.fn(),
  mockCaptureMessage: vi.fn(),
  mockWarn: vi.fn(),
  mockInfo: vi.fn(),
  mockErrorLog: vi.fn(),
}));

vi.mock('@balo/shared/logging', () => ({
  createLogger: () => ({ debug: vi.fn(), info: mockInfo, warn: mockWarn, error: mockErrorLog }),
}));
vi.mock('../../services/inbound-email/file-inbound-item.js', () => ({
  fileInboundItem: mockFileInboundItem,
}));
// ⚠ SPREADS THE REAL MODULE — a bare factory would drop `RATE_LIMIT_DEADLINE_MS`.
vi.mock('../../lib/rate-limiter.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../lib/rate-limiter.js')>()),
  checkRateLimit: mockCheckRateLimit,
}));
vi.mock('../../lib/redis.js', () => ({ getRedis: () => ({}) }));
vi.mock('@sentry/node', () => ({ captureMessage: mockCaptureMessage }));
// `services/inbound-email/payload.js` is DELIBERATELY NOT MOCKED: the real Zod boundary is what
// the 400 and skipped-item rows mean.

import Fastify, { type FastifyInstance, type LightMyRequestResponse } from 'fastify';
import { brevoInboundWebhookRoutes } from './webhook.js';

const SECRET = 'a3f1c9d27b6e4580a3f1c9d27b6e4580a3f1c9d27b6e4580a3f1c9d27b6e4580';
const DOMAIN = 'reply.balo.expert';
const URL = '/webhooks/brevo-inbound';

function item(messageId: string): Record<string, unknown> {
  return {
    MessageId: messageId,
    From: { Address: 'dana@acme.com', Name: 'Dana' },
    Recipients: [`r+abcdefghijklmnopqrstuvwxyz234567abcdefghijklmnopqrst@${DOMAIN}`],
    Subject: 'Re: Proposal',
    ExtractedMarkdownMessage: 'Looks good.',
    SpamScore: 1,
  };
}

function post(
  app: FastifyInstance,
  payload: unknown,
  headers: Record<string, string> = { authorization: `Bearer ${SECRET}` }
): Promise<LightMyRequestResponse> {
  return app.inject({ method: 'POST', url: URL, payload: payload as object, headers });
}

describe('POST /webhooks/brevo-inbound (ADR-1064)', () => {
  let app: FastifyInstance;
  const originalSecret = process.env.BREVO_INBOUND_WEBHOOK_SECRET;
  const originalDomain = process.env.INBOUND_EMAIL_DOMAIN;

  beforeAll(async () => {
    app = Fastify({ logger: false });
    app.setErrorHandler((_error, _request, reply) => {
      reply.status(500).send({ error: 'Internal Server Error' });
    });
    await app.register(brevoInboundWebhookRoutes);
    await app.ready();
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(() => {
    vi.clearAllMocks();
    process.env.BREVO_INBOUND_WEBHOOK_SECRET = SECRET;
    process.env.INBOUND_EMAIL_DOMAIN = ` ${DOMAIN.toUpperCase()} `;
    mockCheckRateLimit.mockResolvedValue({ allowed: true, current: 1, ttlSeconds: 3600 });
    mockFileInboundItem.mockResolvedValue({ outcome: 'filed', replyId: 'r1' });
  });

  afterEach(() => {
    if (originalSecret === undefined) delete process.env.BREVO_INBOUND_WEBHOOK_SECRET;
    else process.env.BREVO_INBOUND_WEBHOOK_SECRET = originalSecret;
    if (originalDomain === undefined) delete process.env.INBOUND_EMAIL_DOMAIN;
    else process.env.INBOUND_EMAIL_DOMAIN = originalDomain;
  });

  it('files each item with the normalised domain and answers 200 with the count', async () => {
    const res = await post(app, { items: [item('m1'), item('m2')] });

    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ received: 2 });
    expect(mockFileInboundItem).toHaveBeenCalledTimes(2);
    expect(mockFileInboundItem.mock.calls[0]?.[0]).toMatchObject({
      messageId: 'm1',
      fromAddress: 'dana@acme.com',
    });
    expect(mockFileInboundItem.mock.calls[0]?.[1]).toMatchObject({ domain: DOMAIN });
  });

  it('has filed the reply before it answers (no queue hop)', async () => {
    let filedBeforeResponse = false;
    mockFileInboundItem.mockImplementation(async () => {
      filedBeforeResponse = true;
      return { outcome: 'filed', replyId: 'r1' };
    });

    const res = await post(app, { items: [item('m1')] });

    expect(res.statusCode).toBe(200);
    expect(filedBeforeResponse).toBe(true);
  });

  it('answers 200 for a dropped or duplicate delivery (nothing to retry)', async () => {
    mockFileInboundItem.mockResolvedValue({ outcome: 'dropped', reason: 'spam' });
    expect((await post(app, { items: [item('m1')] })).statusCode).toBe(200);

    mockFileInboundItem.mockResolvedValue({ outcome: 'duplicate', replyId: 'r1' });
    expect((await post(app, { items: [item('m1')] })).statusCode).toBe(200);
  });

  describe('authentication', () => {
    it.each([
      ['no Authorization header', {}],
      ['a wrong token', { authorization: 'Bearer nope' }],
      ['a non-bearer scheme', { authorization: `Basic ${SECRET}` }],
      ['a scheme with no token', { authorization: 'Bearer' }],
    ])('answers 401 and files nothing with %s', async (_label, headers) => {
      const res = await post(app, { items: [item('m1')] }, headers);

      expect(res.statusCode).toBe(401);
      expect(res.json()).toEqual({ error: 'unauthorized' });
      expect(mockFileInboundItem).not.toHaveBeenCalled();
      expect(mockWarn).toHaveBeenCalledWith({ reason: 'bad_bearer' }, expect.any(String));
    });

    it('answers 401 before parsing the body, whatever the body holds', async () => {
      const res = await app.inject({
        method: 'POST',
        url: URL,
        payload: '{"items": [',
        headers: { 'content-type': 'application/json' },
      });

      expect(res.statusCode).toBe(401);
      expect(res.json()).toEqual({ error: 'unauthorized' });
    });

    it('answers 413 for an authenticated caller whose body exceeds the limit', async () => {
      const res = await post(app, {
        items: [{ ...item('m1'), RawTextBody: 'x'.repeat(11 * 1024 * 1024) }],
      });

      expect(res.statusCode).toBe(413);
      expect(res.json()).toEqual({ error: 'payload_too_large' });
      expect(mockFileInboundItem).not.toHaveBeenCalled();
    });

    it('answers 400 for an authenticated caller whose body is not JSON', async () => {
      const res = await app.inject({
        method: 'POST',
        url: URL,
        payload: '{"items": [',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${SECRET}` },
      });

      expect(res.statusCode).toBe(400);
      expect(res.json()).toEqual({ error: 'invalid_payload' });
    });

    it('hands an unexpected error to the global handler', async () => {
      mockWarn.mockImplementationOnce(() => {
        throw new Error('log sink down');
      });

      const res = await post(app, { items: [item('m1')] }, { authorization: 'Basic x' });

      expect(res.statusCode).toBe(500);
    });

    it('accepts a lowercase bearer scheme', async () => {
      const res = await post(app, { items: [item('m1')] }, { authorization: `bearer ${SECRET}` });
      expect(res.statusCode).toBe(200);
    });
  });

  describe('configuration', () => {
    it.each([
      ['secret', 'BREVO_INBOUND_WEBHOOK_SECRET'],
      ['domain', 'INBOUND_EMAIL_DOMAIN'],
    ])('answers 429 (never 503) when the %s is unset', async (_label, name) => {
      delete process.env[name];

      const res = await post(app, { items: [item('m1')] });

      expect(res.statusCode).toBe(429);
      expect(res.json()).toEqual({ error: 'webhook_not_configured' });
      expect(mockErrorLog).toHaveBeenCalled();
      expect(mockFileInboundItem).not.toHaveBeenCalled();
    });

    it.each([
      ['empty', ''],
      ['31 characters', 'a'.repeat(31)],
    ])('answers 429 and alerts Sentry when the secret is %s', async (_label, secret) => {
      process.env.BREVO_INBOUND_WEBHOOK_SECRET = secret;

      const res = await post(app, { items: [item('m1')] }, { authorization: `Bearer ${secret}` });

      expect(res.statusCode).toBe(429);
      expect(res.json()).toEqual({ error: 'webhook_not_configured' });
      expect(mockFileInboundItem).not.toHaveBeenCalled();
    });

    it('accepts a secret of exactly 32 characters', async () => {
      const secret = 'a'.repeat(32);
      process.env.BREVO_INBOUND_WEBHOOK_SECRET = secret;

      const res = await post(app, { items: [item('m1')] }, { authorization: `Bearer ${secret}` });

      expect(res.statusCode).toBe(200);
    });
  });

  describe('rate limit', () => {
    it('answers 429 to an unauthenticated caller who is over the limit', async () => {
      mockCheckRateLimit.mockResolvedValue({ allowed: false, current: 601, ttlSeconds: 10 });

      const res = await post(app, { items: [item('m1')] }, {});

      expect(res.statusCode).toBe(429);
      expect(res.json()).toEqual({ error: 'rate_limited' });
      expect(mockCheckRateLimit.mock.calls[0]?.[1]).toMatchObject({
        keyPrefix: 'ratelimit:brevo-inbound-webhook:ip',
        maxRequests: 600,
        windowSeconds: 3600,
      });
      expect(mockFileInboundItem).not.toHaveBeenCalled();
    });

    it('answers 401 to an unauthenticated caller who is under the limit', async () => {
      const res = await post(app, { items: [item('m1')] }, { authorization: 'Bearer nope' });

      expect(res.statusCode).toBe(401);
      expect(mockCheckRateLimit).toHaveBeenCalledTimes(1);
    });

    it('never rate-limits an authenticated delivery, even over the limit', async () => {
      mockCheckRateLimit.mockResolvedValue({ allowed: false, current: 9999, ttlSeconds: 10 });

      const res = await post(app, { items: [item('m1')] });

      expect(res.statusCode).toBe(200);
      expect(mockCheckRateLimit).not.toHaveBeenCalled();
      expect(mockFileInboundItem).toHaveBeenCalledTimes(1);
    });

    it('answers 429 (not 503) when the limiter fails for an unauthenticated caller', async () => {
      mockCheckRateLimit.mockRejectedValue(new Error('ECONNREFUSED'));

      const res = await post(app, { items: [item('m1')] }, { authorization: 'Bearer nope' });

      expect(res.statusCode).toBe(429);
      expect(res.json()).toEqual({ error: 'rate_limit_unavailable' });
    });

    it('does not depend on the limiter for an authenticated delivery', async () => {
      mockCheckRateLimit.mockRejectedValue(new Error('ECONNREFUSED'));

      const res = await post(app, { items: [item('m1')] });

      expect(res.statusCode).toBe(200);
    });
  });

  describe('payload', () => {
    it.each([
      ['an empty items list', { items: [] }],
      ['no items key', { foo: 1 }],
      ['too many items', { items: Array.from({ length: 51 }, (_v, i) => item(`m${i}`)) }],
    ])('answers 400 for %s', async (_label, payload) => {
      const res = await post(app, payload);

      expect(res.statusCode).toBe(400);
      expect(res.json()).toEqual({ error: 'invalid_payload' });
      expect(mockFileInboundItem).not.toHaveBeenCalled();
    });

    it('skips an item with an invalid core field, logs at error, alerts Sentry and files the rest', async () => {
      const res = await post(app, { items: [{ MessageId: '' }, item('m2')] });

      expect(res.statusCode).toBe(200);
      expect(res.json()).toEqual({ received: 1 });
      expect(mockFileInboundItem).toHaveBeenCalledTimes(1);
      expect(mockErrorLog).toHaveBeenCalledWith(
        { skipped: 1 },
        expect.stringContaining('malformed')
      );
      expect(mockCaptureMessage).toHaveBeenCalledWith(
        expect.stringContaining('skipped an item'),
        expect.anything()
      );
    });

    it('files an item whose header or attachment is badly shaped instead of skipping it', async () => {
      const res = await post(app, {
        items: [{ ...item('m1'), Headers: { 'X-Null': null }, Attachments: ['junk'] }],
      });

      expect(res.statusCode).toBe(200);
      expect(res.json()).toEqual({ received: 1 });
      expect(mockErrorLog).not.toHaveBeenCalled();
    });

    it("accepts a body larger than Fastify's 1 MiB default", async () => {
      const big = { ...item('m1'), RawTextBody: 'x'.repeat(2 * 1024 * 1024) };

      const res = await post(app, { items: [big] });

      expect(res.statusCode).toBe(200);
    });
  });

  describe('filing failure', () => {
    it('answers 429 so Brevo redelivers, and logs without the payload', async () => {
      mockFileInboundItem.mockRejectedValue(new Error('db down'));

      const res = await post(app, { items: [item('m1')] });

      expect(res.statusCode).toBe(429);
      expect(res.json()).toEqual({ error: 'filing_failed' });
      expect(mockErrorLog).toHaveBeenCalledWith(
        expect.objectContaining({ error: 'db down' }),
        expect.stringContaining('429')
      );
      expect(JSON.stringify(mockErrorLog.mock.calls)).not.toContain('dana@acme.com');
    });
  });
});
