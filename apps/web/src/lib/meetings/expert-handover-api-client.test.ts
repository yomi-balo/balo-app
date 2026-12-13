import { describe, it, expect, beforeEach, vi } from 'vitest';

const { mockLoggedFetch, mockLog } = vi.hoisted(() => ({
  mockLoggedFetch: vi.fn(),
  mockLog: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

vi.mock('server-only', () => ({}));
vi.mock('@/lib/logging/fetch-wrapper', () => ({ loggedFetch: mockLoggedFetch }));
vi.mock('@/lib/logging', () => ({ log: mockLog }));
vi.mock('@/lib/api/balo-api-client', () => ({ getApiUrl: () => 'http://localhost:3002' }));

import { EXPERT_HANDOVER_BATCH_SIZE, postExpertHandover } from './expert-handover-api-client';

const AUDIT_ID = '550e8400-e29b-41d4-a716-446655440044';
const FROM = '550e8400-e29b-41d4-a716-446655440001';
const TO = '550e8400-e29b-41d4-a716-446655440002';

function request(meetingIds: string[]) {
  return {
    handoverAuditId: AUDIT_ID,
    fromExpertProfileId: FROM,
    toExpertProfileId: TO,
    meetingIds,
  };
}

function ids(count: number): string[] {
  return Array.from({ length: count }, (_, n) => `meeting-${n}`);
}

describe('postExpertHandover', () => {
  const originalEnv = process.env;

  beforeEach(() => {
    vi.clearAllMocks();
    process.env = { ...originalEnv, INTERNAL_API_SECRET: 'test-secret' };
    mockLoggedFetch.mockResolvedValue({ ok: true });
  });

  it('does nothing when there are no meetings', async () => {
    await postExpertHandover(request([]));

    expect(mockLoggedFetch).not.toHaveBeenCalled();
    expect(mockLog.error).not.toHaveBeenCalled();
  });

  it('posts the exact route body with the internal key', async () => {
    await postExpertHandover(request(['meeting-1', 'meeting-2']));

    expect(mockLoggedFetch).toHaveBeenCalledTimes(1);
    expect(mockLoggedFetch).toHaveBeenCalledWith('http://localhost:3002/meetings/expert-handover', {
      service: 'balo-api',
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-internal-api-key': 'test-secret' },
      body: JSON.stringify({
        handoverAuditId: AUDIT_ID,
        fromExpertProfileId: FROM,
        toExpertProfileId: TO,
        meetingIds: ['meeting-1', 'meeting-2'],
      }),
    });
  });

  it('logs an error and never fetches without INTERNAL_API_SECRET', async () => {
    delete process.env.INTERNAL_API_SECRET;

    await postExpertHandover(request(['meeting-1']));

    expect(mockLoggedFetch).not.toHaveBeenCalled();
    expect(mockLog.error).toHaveBeenCalledWith(
      'INTERNAL_API_SECRET not configured — cannot post expert handover',
      { handoverAuditId: AUDIT_ID, meetingCount: 1 }
    );
  });

  it('splits an oversized list into chunks the route accepts, in order', async () => {
    await postExpertHandover(request(ids(EXPERT_HANDOVER_BATCH_SIZE * 2 + 1)));

    const sizes = mockLoggedFetch.mock.calls.map(
      ([, init]) =>
        (JSON.parse((init as { body: string }).body) as { meetingIds: string[] }).meetingIds.length
    );
    expect(sizes).toEqual([EXPERT_HANDOVER_BATCH_SIZE, EXPERT_HANDOVER_BATCH_SIZE, 1]);
  });

  it('logs a non-2xx response and still posts the remaining chunks', async () => {
    mockLoggedFetch
      .mockResolvedValueOnce({ ok: false, status: 500, text: async () => 'boom' })
      .mockResolvedValueOnce({ ok: true });

    await postExpertHandover(request(ids(EXPERT_HANDOVER_BATCH_SIZE + 1)));

    expect(mockLoggedFetch).toHaveBeenCalledTimes(2);
    expect(mockLog.error).toHaveBeenCalledWith('Expert handover post failed', {
      status: 500,
      body: 'boom',
      handoverAuditId: AUDIT_ID,
      meetingCount: EXPERT_HANDOVER_BATCH_SIZE,
    });
  });

  it('swallows a transport error and logs it', async () => {
    mockLoggedFetch.mockRejectedValue(new Error('network down'));

    await expect(postExpertHandover(request(['meeting-1']))).resolves.toBeUndefined();

    expect(mockLog.error).toHaveBeenCalledWith(
      'Expert handover request failed',
      expect.objectContaining({ error: 'network down', meetingCount: 1 })
    );
  });

  it('logs a non-Error rejection as a string', async () => {
    mockLoggedFetch.mockRejectedValue('offline');

    await postExpertHandover(request(['meeting-1']));

    expect(mockLog.error).toHaveBeenCalledWith(
      'Expert handover request failed',
      expect.objectContaining({ error: 'offline', stack: undefined })
    );
  });
});
