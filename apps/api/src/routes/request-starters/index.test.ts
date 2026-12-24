import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest';

const { enqueueRequestStarterMatch, mockError } = vi.hoisted(() => ({
  enqueueRequestStarterMatch: vi.fn(),
  mockError: vi.fn(),
}));

vi.mock('@balo/shared/logging', () => ({
  createLogger: () => ({ debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: mockError }),
}));
vi.mock('../../jobs/request-starter-match.js', () => ({ enqueueRequestStarterMatch }));

import Fastify, { type FastifyInstance } from 'fastify';
import { requestStarterRoutes } from './index.js';

const TEST_SECRET = 'test-internal-secret';
const REQUEST_ID = '11111111-1111-4111-8111-111111111111';

describe('POST /request-starters/match', () => {
  let app: FastifyInstance;

  beforeAll(async () => {
    process.env.INTERNAL_API_SECRET = TEST_SECRET;
    app = Fastify({ logger: false });
    await app.register(requestStarterRoutes);
    await app.ready();
  });

  afterAll(async () => {
    await app.close();
    delete process.env.INTERNAL_API_SECRET;
  });

  beforeEach(() => {
    vi.clearAllMocks();
    enqueueRequestStarterMatch.mockResolvedValue(undefined);
  });

  function inject(body: unknown, headers: Record<string, string> = {}) {
    return app.inject({
      method: 'POST',
      url: '/request-starters/match',
      headers: { 'content-type': 'application/json', ...headers },
      payload: body as Record<string, unknown>,
    });
  }

  it('returns 401 without the internal key and enqueues nothing', async () => {
    const res = await inject({ projectRequestId: REQUEST_ID });
    expect(res.statusCode).toBe(401);
    expect(enqueueRequestStarterMatch).not.toHaveBeenCalled();
  });

  it('returns 401 for a wrong internal key', async () => {
    const res = await inject({ projectRequestId: REQUEST_ID }, { 'x-internal-api-key': 'nope' });
    expect(res.statusCode).toBe(401);
    expect(enqueueRequestStarterMatch).not.toHaveBeenCalled();
  });

  it.each([
    ['a non-uuid id', { projectRequestId: 'not-a-uuid' }],
    ['a missing id', {}],
    ['an extra field', { projectRequestId: REQUEST_ID, title: 'text' }],
  ])('returns 400 for %s', async (_name, body) => {
    const res = await inject(body, { 'x-internal-api-key': TEST_SECRET });
    expect(res.statusCode).toBe(400);
    expect(res.json()).toMatchObject({ error: 'invalid_request' });
    expect(enqueueRequestStarterMatch).not.toHaveBeenCalled();
  });

  it('returns 202 and enqueues the request id', async () => {
    const res = await inject(
      { projectRequestId: REQUEST_ID },
      { 'x-internal-api-key': TEST_SECRET }
    );
    expect(res.statusCode).toBe(202);
    expect(res.json()).toEqual({ enqueued: true });
    expect(enqueueRequestStarterMatch).toHaveBeenCalledWith({ projectRequestId: REQUEST_ID });
  });

  it('returns 503 and logs when the enqueue fails', async () => {
    const failure = new Error('redis down');
    enqueueRequestStarterMatch.mockRejectedValue(failure);
    const res = await inject(
      { projectRequestId: REQUEST_ID },
      { 'x-internal-api-key': TEST_SECRET }
    );
    expect(res.statusCode).toBe(503);
    expect(res.json()).toEqual({ error: 'enqueue_failed' });
    expect(mockError).toHaveBeenCalledWith(
      { err: failure, projectRequestId: REQUEST_ID },
      'Failed to enqueue request starter match'
    );
  });
});
