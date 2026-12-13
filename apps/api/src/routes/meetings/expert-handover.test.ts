import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest';

const { mockEnqueueHandover, mockEnqueueRebuild } = vi.hoisted(() => ({
  mockEnqueueHandover: vi.fn(),
  mockEnqueueRebuild: vi.fn(),
}));

vi.mock('../../jobs/meeting-calendar-handover.js', () => ({
  enqueueMeetingCalendarHandover: mockEnqueueHandover,
}));
vi.mock('../../jobs/availability-cache.js', () => ({
  enqueueAvailabilityCacheRebuild: mockEnqueueRebuild,
}));

import Fastify, { type FastifyInstance } from 'fastify';
import { meetingExpertHandoverRoutes } from './expert-handover.js';

const TEST_SECRET = 'test-internal-secret';
const AUDIT_ID = '550e8400-e29b-41d4-a716-446655440001';
const FROM = '550e8400-e29b-41d4-a716-446655440002';
const TO = '550e8400-e29b-41d4-a716-446655440003';
const MEETING_A = '550e8400-e29b-41d4-a716-446655440004';
const MEETING_B = '550e8400-e29b-41d4-a716-446655440005';

const VALID_BODY = {
  handoverAuditId: AUDIT_ID,
  fromExpertProfileId: FROM,
  toExpertProfileId: TO,
  meetingIds: [MEETING_A, MEETING_B],
};

describe('POST /meetings/expert-handover', () => {
  let app: FastifyInstance;

  beforeAll(async () => {
    process.env.INTERNAL_API_SECRET = TEST_SECRET;
    app = Fastify({ logger: false });
    await app.register(meetingExpertHandoverRoutes);
    await app.ready();
  });

  afterAll(async () => {
    await app.close();
    delete process.env.INTERNAL_API_SECRET;
  });

  beforeEach(() => {
    vi.clearAllMocks();
    mockEnqueueHandover.mockResolvedValue(undefined);
    mockEnqueueRebuild.mockResolvedValue(undefined);
  });

  function inject(body: Record<string, unknown>, headers: Record<string, string> = {}) {
    return app.inject({
      method: 'POST',
      url: '/meetings/expert-handover',
      headers: { 'content-type': 'application/json', ...headers },
      payload: body,
    });
  }

  const authed = { 'x-internal-api-key': TEST_SECRET };

  it('returns 401 without the internal key', async () => {
    const res = await inject(VALID_BODY);
    expect(res.statusCode).toBe(401);
    expect(mockEnqueueHandover).not.toHaveBeenCalled();
  });

  it('returns 401 with a wrong internal key', async () => {
    const res = await inject(VALID_BODY, { 'x-internal-api-key': 'nope' });
    expect(res.statusCode).toBe(401);
    expect(mockEnqueueHandover).not.toHaveBeenCalled();
  });

  it.each([
    ['an empty meetingIds list', { ...VALID_BODY, meetingIds: [] }],
    [
      'more than 25 meetings',
      { ...VALID_BODY, meetingIds: Array.from({ length: 26 }, () => MEETING_A) },
    ],
    ['a non-uuid meeting id', { ...VALID_BODY, meetingIds: ['not-a-uuid'] }],
    ['a non-uuid audit id', { ...VALID_BODY, handoverAuditId: 'nope' }],
    ['a missing expert', { ...VALID_BODY, toExpertProfileId: undefined }],
    ['an unknown field', { ...VALID_BODY, extra: 'nope' }],
  ])('returns 400 for %s', async (_label, body) => {
    const res = await inject(body, authed);
    expect(res.statusCode).toBe(400);
    expect(mockEnqueueHandover).not.toHaveBeenCalled();
    expect(mockEnqueueRebuild).not.toHaveBeenCalled();
  });

  it('enqueues one job per meeting and replies with the count', async () => {
    const res = await inject(VALID_BODY, authed);

    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ queued: 2 });
    expect(mockEnqueueHandover).toHaveBeenCalledTimes(2);
    expect(mockEnqueueHandover).toHaveBeenCalledWith({
      meetingId: MEETING_A,
      fromExpertProfileId: FROM,
      toExpertProfileId: TO,
      handoverAuditId: AUDIT_ID,
    });
    expect(mockEnqueueHandover).toHaveBeenCalledWith({
      meetingId: MEETING_B,
      fromExpertProfileId: FROM,
      toExpertProfileId: TO,
      handoverAuditId: AUDIT_ID,
    });
  });

  it('rebuilds each expert availability cache once', async () => {
    await inject(VALID_BODY, authed);

    expect(mockEnqueueRebuild).toHaveBeenCalledTimes(2);
    expect(mockEnqueueRebuild).toHaveBeenCalledWith(FROM, expect.anything());
    expect(mockEnqueueRebuild).toHaveBeenCalledWith(TO, expect.anything());
  });
});
