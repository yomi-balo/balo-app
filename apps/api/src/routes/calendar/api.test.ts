import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest';

// ── Hoisted mocks ──────────────────────────────────────────────

const {
  mockListConnectionsByExpertProfileId,
  mockFindSubCalendarsByConnectionId,
  mockFindConnectionByExpertAndProvider,
  mockFindSubCalendarByCalendarId,
  mockUpdateConflictCheck,
  mockUpdateTargetCalendarIdForProvider,
  mockSoftDeleteConnection,
  mockListBusyReadTargets,
  mockDisconnectProvider,
  mockEnqueueAvailabilityCacheRebuild,
  mockEnqueueSubscriptionReconcile,
  mockReconcileExpertSearchability,
  mockEnqueueCalendarDisconnectAll,
} = vi.hoisted(() => ({
  mockListConnectionsByExpertProfileId: vi.fn(),
  mockFindSubCalendarsByConnectionId: vi.fn(),
  mockFindConnectionByExpertAndProvider: vi.fn(),
  mockFindSubCalendarByCalendarId: vi.fn(),
  mockUpdateConflictCheck: vi.fn(),
  mockUpdateTargetCalendarIdForProvider: vi.fn(),
  mockSoftDeleteConnection: vi.fn(),
  mockListBusyReadTargets: vi.fn(),
  mockDisconnectProvider: vi.fn(),
  mockEnqueueAvailabilityCacheRebuild: vi.fn(),
  mockEnqueueSubscriptionReconcile: vi.fn(),
  mockReconcileExpertSearchability: vi.fn(),
  mockEnqueueCalendarDisconnectAll: vi.fn(),
}));

vi.mock('@balo/db', () => ({
  calendarRepository: {
    listConnectionsByExpertProfileId: mockListConnectionsByExpertProfileId,
    findSubCalendarsByConnectionId: mockFindSubCalendarsByConnectionId,
    findConnectionByExpertAndProvider: mockFindConnectionByExpertAndProvider,
    findSubCalendarByCalendarId: mockFindSubCalendarByCalendarId,
    updateConflictCheck: mockUpdateConflictCheck,
    updateTargetCalendarIdForProvider: mockUpdateTargetCalendarIdForProvider,
    softDeleteConnection: mockSoftDeleteConnection,
    listBusyReadTargets: mockListBusyReadTargets,
  },
}));

vi.mock('../../services/calendar/apiroc-connection.js', () => ({
  disconnectProvider: mockDisconnectProvider,
}));

vi.mock('../../jobs/availability-cache.js', () => ({
  enqueueAvailabilityCacheRebuild: mockEnqueueAvailabilityCacheRebuild,
}));

vi.mock('../../jobs/calendar-disconnect-all.js', () => ({
  enqueueCalendarDisconnectAll: mockEnqueueCalendarDisconnectAll,
}));

vi.mock('../../jobs/calendar-subscription-reconcile.js', () => ({
  enqueueSubscriptionReconcile: mockEnqueueSubscriptionReconcile,
}));

vi.mock('../../services/experts/searchability.js', () => ({
  reconcileExpertSearchability: mockReconcileExpertSearchability,
}));

vi.mock('../../lib/redis.js', () => ({
  getRedis: () => ({}),
  createRedisConnection: () => ({}),
}));

vi.mock('../../lib/queue.js', () => ({
  getQueue: vi.fn(() => ({ add: vi.fn() })),
}));

vi.mock('@balo/shared/logging', () => ({
  createLogger: () => ({
    debug: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
  }),
}));

vi.mock('@sentry/node', () => ({
  captureException: vi.fn(),
}));

vi.mock('@balo/analytics/server', () => ({
  trackServer: vi.fn(),
  CALENDAR_SERVER_EVENTS: Object.freeze({
    DISCONNECTED: 'calendar_disconnected',
  }),
  toCalendarEventProvider: (p: string) => (p === 'google' || p === 'microsoft' ? p : undefined),
}));

import type { FastifyInstance } from 'fastify';
import { buildApp } from '../../app.js';
import { trackServer } from '@balo/analytics/server';

// ── Constants ──────────────────────────────────────────────────

const TEST_SECRET = 'test-internal-secret';
const EXPERT_UUID = '550e8400-e29b-41d4-a716-446655440000';
const REQUEST_KEY = '550e8400-e29b-41d4-a716-446655440009';
const AUTH_HEADERS = {
  'content-type': 'application/json',
  'x-internal-api-key': TEST_SECRET,
};

function buildConnection(overrides: Record<string, unknown> = {}) {
  return {
    id: 'conn-1',
    expertProfileId: EXPERT_UUID,
    provider: 'google',
    providerEmail: 'dana@example.com',
    credentialStatus: 'ACTIVE',
    targetCalendarId: 'cal-primary',
    ...overrides,
  };
}

function buildSubCalendar(overrides: Record<string, unknown> = {}) {
  return {
    calendarId: 'cal-primary',
    name: 'Primary',
    provider: 'google',
    isPrimary: true,
    conflictCheck: true,
    color: null,
    ...overrides,
  };
}

function buildBusyReadTarget(overrides: Record<string, unknown> = {}) {
  return {
    connectionId: 'conn-1',
    provider: 'google',
    endUserAccountId: 'eua-1',
    credentialStatus: 'ACTIVE',
    calendarIds: ['cal-primary'],
    provisioned: true,
    ...overrides,
  };
}

describe('calendar API routes (BAL-396)', () => {
  let app: FastifyInstance;

  beforeAll(async () => {
    process.env.INTERNAL_API_SECRET = TEST_SECRET;
    app = await buildApp({ logger: false });
  });

  afterAll(async () => {
    await app.close();
    delete process.env.INTERNAL_API_SECRET;
  });

  beforeEach(() => {
    vi.clearAllMocks();
    mockReconcileExpertSearchability.mockResolvedValue({ changed: false });
    mockListBusyReadTargets.mockResolvedValue([]);
  });

  // ── GET /api/calendar/connection ────────────────────────────────

  describe('GET /api/calendar/connection', () => {
    it('returns 401 without auth header', async () => {
      const res = await app.inject({
        method: 'GET',
        url: `/api/calendar/connection?expertProfileId=${EXPERT_UUID}`,
      });
      expect(res.statusCode).toBe(401);
    });

    it('returns 400 for an invalid expertProfileId', async () => {
      const res = await app.inject({
        method: 'GET',
        url: '/api/calendar/connection?expertProfileId=not-a-uuid',
        headers: AUTH_HEADERS,
      });
      expect(res.statusCode).toBe(400);
    });

    it('returns { connections: [] } when nothing is connected — no legacy `connection` key', async () => {
      mockListConnectionsByExpertProfileId.mockResolvedValue([]);

      const res = await app.inject({
        method: 'GET',
        url: `/api/calendar/connection?expertProfileId=${EXPERT_UUID}`,
        headers: AUTH_HEADERS,
      });

      expect(res.statusCode).toBe(200);
      const body = res.json();
      expect(body).toEqual({ connections: [] });
      expect(body).not.toHaveProperty('connection');
    });

    it('returns the per-provider summaries with the real credentialStatus vocabulary', async () => {
      mockListConnectionsByExpertProfileId.mockResolvedValue([
        buildConnection(),
        buildConnection({ id: 'conn-2', provider: 'microsoft', targetCalendarId: 'cal-ms' }),
      ]);
      mockFindSubCalendarsByConnectionId.mockResolvedValue([buildSubCalendar()]);
      mockListBusyReadTargets.mockResolvedValue([
        buildBusyReadTarget(),
        buildBusyReadTarget({ connectionId: 'conn-2', provider: 'microsoft' }),
      ]);

      const res = await app.inject({
        method: 'GET',
        url: `/api/calendar/connection?expertProfileId=${EXPERT_UUID}`,
        headers: AUTH_HEADERS,
      });

      expect(res.statusCode).toBe(200);
      const body = res.json();
      expect(body.connections).toHaveLength(2);
      expect(body.connections[0]).toEqual({
        // BAL-396 fix round 2, Finding 6 — the connection-level provider, always present
        // regardless of subCalendars (which can be empty while SYNC_PENDING).
        provider: 'google',
        credentialStatus: 'ACTIVE',
        providerEmail: 'dana@example.com',
        targetCalendarId: 'cal-primary',
        subCalendars: [
          {
            id: 'cal-primary',
            name: 'Primary',
            provider: 'google',
            primary: true,
            conflictChecking: true,
            color: undefined,
          },
        ],
        // BAL-576 — the FIRST (oldest-live-first-ordered) writable row is the booking target.
        isBookingTarget: true,
        // BAL-576 round 2 — provisioned with a conflict-checked calendar: breaking it blocks
        // bookings.
        checkedForBusyTime: true,
      });
      expect(body.connections[1].provider).toBe('microsoft');
      // BAL-576 — both rows are ACTIVE with a target calendar; only the first one is the
      // booking target. A per-row (`isWritable`-shaped) regression would make this `true`.
      expect(body.connections[1].isBookingTarget).toBe(false);
    });

    // BAL-576 — the target follows the repository's own OLDEST_LIVE_FIRST order, never
    // credential health alone: an EXPIRED older row cedes the target to the newer ACTIVE one.
    it('gives the booking-target flag to the newer connection when the older one is EXPIRED', async () => {
      mockListConnectionsByExpertProfileId.mockResolvedValue([
        buildConnection({ id: 'conn-1', credentialStatus: 'EXPIRED' }),
        buildConnection({ id: 'conn-2', provider: 'microsoft', targetCalendarId: 'cal-ms' }),
      ]);
      mockFindSubCalendarsByConnectionId.mockResolvedValue([]);

      const res = await app.inject({
        method: 'GET',
        url: `/api/calendar/connection?expertProfileId=${EXPERT_UUID}`,
        headers: AUTH_HEADERS,
      });

      const body = res.json();
      expect(body.connections.map((c: { isBookingTarget: boolean }) => c.isBookingTarget)).toEqual([
        false,
        true,
      ]);
    });

    it('gives every connection isBookingTarget: false when none is writable', async () => {
      mockListConnectionsByExpertProfileId.mockResolvedValue([
        buildConnection({ id: 'conn-1', credentialStatus: 'EXPIRED' }),
        buildConnection({ id: 'conn-2', provider: 'microsoft', targetCalendarId: null }),
      ]);
      mockFindSubCalendarsByConnectionId.mockResolvedValue([]);

      const res = await app.inject({
        method: 'GET',
        url: `/api/calendar/connection?expertProfileId=${EXPERT_UUID}`,
        headers: AUTH_HEADERS,
      });

      const body = res.json();
      expect(body.connections.map((c: { isBookingTarget: boolean }) => c.isBookingTarget)).toEqual([
        false,
        false,
      ]);
    });

    // BAL-576 round 2 — `checkedForBusyTime` answers "would breaking THIS connection block
    // bookings?", the same rule `listBusyBlocks` applies (`isConsideredForBusyRead`), read off
    // `listBusyReadTargets` and matched by `connectionId`.
    it('checkedForBusyTime is true for a connection with a conflict-checked calendar', async () => {
      mockListConnectionsByExpertProfileId.mockResolvedValue([buildConnection()]);
      mockFindSubCalendarsByConnectionId.mockResolvedValue([buildSubCalendar()]);
      mockListBusyReadTargets.mockResolvedValue([
        buildBusyReadTarget({ provisioned: true, calendarIds: ['cal-primary'] }),
      ]);

      const res = await app.inject({
        method: 'GET',
        url: `/api/calendar/connection?expertProfileId=${EXPERT_UUID}`,
        headers: AUTH_HEADERS,
      });

      expect(res.json().connections[0].checkedForBusyTime).toBe(true);
    });

    it('checkedForBusyTime is false for a provisioned connection with no conflict-checked calendar', async () => {
      mockListConnectionsByExpertProfileId.mockResolvedValue([buildConnection()]);
      mockFindSubCalendarsByConnectionId.mockResolvedValue([
        buildSubCalendar({ conflictCheck: false }),
      ]);
      mockListBusyReadTargets.mockResolvedValue([
        buildBusyReadTarget({ provisioned: true, calendarIds: [] }),
      ]);

      const res = await app.inject({
        method: 'GET',
        url: `/api/calendar/connection?expertProfileId=${EXPERT_UUID}`,
        headers: AUTH_HEADERS,
      });

      expect(res.json().connections[0].checkedForBusyTime).toBe(false);
    });

    it('checkedForBusyTime is true for an unprovisioned connection (nothing listed to check yet)', async () => {
      mockListConnectionsByExpertProfileId.mockResolvedValue([
        buildConnection({ credentialStatus: 'SYNC_PENDING' }),
      ]);
      mockFindSubCalendarsByConnectionId.mockResolvedValue([]);
      mockListBusyReadTargets.mockResolvedValue([
        buildBusyReadTarget({ provisioned: false, calendarIds: [] }),
      ]);

      const res = await app.inject({
        method: 'GET',
        url: `/api/calendar/connection?expertProfileId=${EXPERT_UUID}`,
        headers: AUTH_HEADERS,
      });

      expect(res.json().connections[0].checkedForBusyTime).toBe(true);
    });

    // The stored credential status reaches the client un-collapsed: EXPIRED and REVOKED arrive
    // DISTINCT on the wire (they share one UX client-side, but stay observable in
    // logs/analytics), and every status round-trips verbatim.
    it.each([
      ['ACTIVE', 'ACTIVE'],
      ['SYNC_PENDING', 'SYNC_PENDING'],
      ['EXPIRED', 'EXPIRED'],
      ['REVOKED', 'REVOKED'],
    ])('carries credentialStatus %s through unmodified', async (dbStatus, wireStatus) => {
      mockListConnectionsByExpertProfileId.mockResolvedValue([
        buildConnection({ credentialStatus: dbStatus }),
      ]);
      mockFindSubCalendarsByConnectionId.mockResolvedValue([]);

      const res = await app.inject({
        method: 'GET',
        url: `/api/calendar/connection?expertProfileId=${EXPERT_UUID}`,
        headers: AUTH_HEADERS,
      });

      expect(res.json().connections[0].credentialStatus).toBe(wireStatus);
    });

    // `provider` is a bare `text` column with no CHECK, so `mapProvider` narrows rather than
    // asserts — this pins the fallback for a value outside the known union.
    it('falls back to google for a provider value outside the known union (no CHECK constrains the column)', async () => {
      mockListConnectionsByExpertProfileId.mockResolvedValue([
        buildConnection({ provider: 'something-unexpected' }),
      ]);
      mockFindSubCalendarsByConnectionId.mockResolvedValue([]);

      const res = await app.inject({
        method: 'GET',
        url: `/api/calendar/connection?expertProfileId=${EXPERT_UUID}`,
        headers: AUTH_HEADERS,
      });

      expect(res.json().connections[0].provider).toBe('google');
    });

    it('returns 500 when the repository throws', async () => {
      mockListConnectionsByExpertProfileId.mockRejectedValue(new Error('db down'));

      const res = await app.inject({
        method: 'GET',
        url: `/api/calendar/connection?expertProfileId=${EXPERT_UUID}`,
        headers: AUTH_HEADERS,
      });

      expect(res.statusCode).toBe(500);
    });
  });

  // ── POST /api/calendar/disconnect ───────────────────────────────

  describe('POST /api/calendar/disconnect', () => {
    it('returns 400 for an invalid body', async () => {
      const res = await app.inject({
        method: 'POST',
        url: '/api/calendar/disconnect',
        headers: AUTH_HEADERS,
        payload: { expertProfileId: 'not-a-uuid' },
      });
      expect(res.statusCode).toBe(400);
    });

    it('with provider: disconnects that provider only, rebuilds availability, tracks with provider', async () => {
      const res = await app.inject({
        method: 'POST',
        url: '/api/calendar/disconnect',
        headers: AUTH_HEADERS,
        payload: { expertProfileId: EXPERT_UUID, provider: 'google' },
      });

      expect(res.statusCode).toBe(200);
      expect(mockDisconnectProvider).toHaveBeenCalledWith(EXPERT_UUID, 'google');
      expect(mockDisconnectProvider).toHaveBeenCalledTimes(1);
      expect(mockSoftDeleteConnection).not.toHaveBeenCalled();
      expect(mockEnqueueAvailabilityCacheRebuild).toHaveBeenCalledWith(
        EXPERT_UUID,
        expect.anything()
      );
      expect(trackServer).toHaveBeenCalledWith('calendar_disconnected', {
        provider: 'google',
        distinct_id: EXPERT_UUID,
      });
      // BAL-414 (T4.3) — de-lists on the expert's own disconnect action; does not go through
      // `flipToReconnectRequired`, so this is the only trigger for a self-disconnect.
      expect(mockReconcileExpertSearchability).toHaveBeenCalledWith({
        expertProfileId: EXPERT_UUID,
        source: 'calendar_disconnected',
        actorUserId: null,
        publishNotification: true,
      });
    });

    it('without provider: queues the all-providers disconnect under the caller requestKey', async () => {
      const res = await app.inject({
        method: 'POST',
        url: '/api/calendar/disconnect',
        headers: AUTH_HEADERS,
        payload: { expertProfileId: EXPERT_UUID, requestKey: REQUEST_KEY },
      });

      expect(res.statusCode).toBe(200);
      expect(res.json()).toEqual({ success: true, queued: true });
      expect(mockEnqueueCalendarDisconnectAll).toHaveBeenCalledWith(EXPERT_UUID, REQUEST_KEY);
      // The job owns the disconnect, the rebuild, the de-list and the analytics event.
      expect(mockDisconnectProvider).not.toHaveBeenCalled();
      expect(mockSoftDeleteConnection).not.toHaveBeenCalled();
      expect(mockReconcileExpertSearchability).not.toHaveBeenCalled();
      expect(trackServer).not.toHaveBeenCalled();
    });

    it('without provider, with wait: disconnects every connection inline and queues nothing', async () => {
      mockListConnectionsByExpertProfileId.mockResolvedValue([
        { provider: 'google' },
        { provider: 'microsoft' },
      ]);

      const res = await app.inject({
        method: 'POST',
        url: '/api/calendar/disconnect',
        headers: AUTH_HEADERS,
        payload: { expertProfileId: EXPERT_UUID, wait: true },
      });

      expect(res.statusCode).toBe(200);
      expect(res.json()).toEqual({ success: true });
      expect(mockEnqueueCalendarDisconnectAll).not.toHaveBeenCalled();
      expect(mockDisconnectProvider).toHaveBeenCalledWith(EXPERT_UUID, 'google');
      expect(mockDisconnectProvider).toHaveBeenCalledWith(EXPERT_UUID, 'microsoft');
      expect(mockSoftDeleteConnection).toHaveBeenCalledWith(EXPERT_UUID);
    });

    it('without provider, with wait: a failed disconnect is a 500, so the caller knows', async () => {
      mockListConnectionsByExpertProfileId.mockResolvedValue([{ provider: 'google' }]);
      mockDisconnectProvider.mockRejectedValueOnce(new Error('vendor down'));

      const res = await app.inject({
        method: 'POST',
        url: '/api/calendar/disconnect',
        headers: AUTH_HEADERS,
        payload: { expertProfileId: EXPERT_UUID, wait: true },
      });

      expect(res.statusCode).toBe(500);
      expect(mockSoftDeleteConnection).not.toHaveBeenCalled();
    });

    it('without provider or requestKey: queues under a generated key (old web build)', async () => {
      const res = await app.inject({
        method: 'POST',
        url: '/api/calendar/disconnect',
        headers: AUTH_HEADERS,
        payload: { expertProfileId: EXPERT_UUID },
      });

      expect(res.statusCode).toBe(200);
      expect(res.json()).toEqual({ success: true, queued: true });
      const [, key] = mockEnqueueCalendarDisconnectAll.mock.calls[0] ?? [];
      expect(typeof key).toBe('string');
      expect(key).toMatch(/^[0-9a-f-]{36}$/);
    });

    it('rejects a requestKey that is not a UUID', async () => {
      const res = await app.inject({
        method: 'POST',
        url: '/api/calendar/disconnect',
        headers: AUTH_HEADERS,
        payload: { expertProfileId: EXPERT_UUID, requestKey: 'membership-1' },
      });

      expect(res.statusCode).toBe(400);
      expect(mockEnqueueCalendarDisconnectAll).not.toHaveBeenCalled();
    });

    it('returns 500 when the all-providers disconnect cannot be queued', async () => {
      mockEnqueueCalendarDisconnectAll.mockRejectedValueOnce(new Error('redis down'));

      const res = await app.inject({
        method: 'POST',
        url: '/api/calendar/disconnect',
        headers: AUTH_HEADERS,
        payload: { expertProfileId: EXPERT_UUID, requestKey: REQUEST_KEY },
      });

      expect(res.statusCode).toBe(500);
    });

    it('returns 500 when disconnectProvider throws', async () => {
      mockDisconnectProvider.mockRejectedValue(new Error('vendor down'));

      const res = await app.inject({
        method: 'POST',
        url: '/api/calendar/disconnect',
        headers: AUTH_HEADERS,
        payload: { expertProfileId: EXPERT_UUID, provider: 'google' },
      });

      expect(res.statusCode).toBe(500);
    });

    // FAIL-OPEN (fix round 1) — INVERTED from "returns 500 when the searchability reconcile
    // throws". The disconnect is ALREADY COMMITTED by the time the reconcile runs (the
    // connections are gone), so a reconcile failure must never turn a successful disconnect
    // into a reported failure — that would tell the caller the disconnect failed when it
    // succeeded, AND leave `searchable: true` on a calendar-less expert (precisely BAL-414's
    // harm), the dangerous direction relative to every sibling hook's risk-appropriate
    // fail-open (`calendar-health-probe.ts`'s probe heal, `auth.ts`'s OAuth reconnect both log
    // and continue rather than fail their caller).
    it('still returns 200 when the searchability reconcile throws — the disconnect already committed', async () => {
      // The preceding test leaves `mockDisconnectProvider` permanently rejecting
      // (`mockRejectedValue`, not `-Once`) — reset it here so THIS test exercises only the
      // reconcile failure, not a leaked rejection from disconnectProvider.
      mockDisconnectProvider.mockResolvedValue(undefined);
      mockReconcileExpertSearchability.mockRejectedValue(new Error('queue unavailable'));

      const res = await app.inject({
        method: 'POST',
        url: '/api/calendar/disconnect',
        headers: AUTH_HEADERS,
        payload: { expertProfileId: EXPERT_UUID, provider: 'google' },
      });

      expect(res.statusCode).toBe(200);
      expect(res.json()).toEqual({ success: true });
      // The reconcile was genuinely attempted (not skipped) — it just does not fail the
      // request when it throws.
      expect(mockReconcileExpertSearchability).toHaveBeenCalledWith({
        expertProfileId: EXPERT_UUID,
        source: 'calendar_disconnected',
        actorUserId: null,
        publishNotification: true,
      });
    });
  });

  // ── POST /api/calendar/toggle-conflict-check ────────────────────

  describe('POST /api/calendar/toggle-conflict-check', () => {
    it('returns 400 for an invalid body', async () => {
      const res = await app.inject({
        method: 'POST',
        url: '/api/calendar/toggle-conflict-check',
        headers: AUTH_HEADERS,
        payload: { expertProfileId: EXPERT_UUID },
      });
      expect(res.statusCode).toBe(400);
    });

    it('returns 404 when no connection owns the calendar id', async () => {
      mockListConnectionsByExpertProfileId.mockResolvedValue([buildConnection()]);
      mockFindSubCalendarByCalendarId.mockResolvedValue(undefined);

      const res = await app.inject({
        method: 'POST',
        url: '/api/calendar/toggle-conflict-check',
        headers: AUTH_HEADERS,
        payload: { expertProfileId: EXPERT_UUID, calendarId: 'cal-unknown', conflictCheck: false },
      });

      expect(res.statusCode).toBe(404);
    });

    it('returns 400 when disabling conflict-check on the primary calendar', async () => {
      mockListConnectionsByExpertProfileId.mockResolvedValue([buildConnection()]);
      mockFindSubCalendarByCalendarId.mockResolvedValue(buildSubCalendar({ isPrimary: true }));

      const res = await app.inject({
        method: 'POST',
        url: '/api/calendar/toggle-conflict-check',
        headers: AUTH_HEADERS,
        payload: { expertProfileId: EXPERT_UUID, calendarId: 'cal-primary', conflictCheck: false },
      });

      expect(res.statusCode).toBe(400);
      expect(mockUpdateConflictCheck).not.toHaveBeenCalled();
    });

    it('resolves the owning connection by calendar id (across a second provider) and toggles', async () => {
      mockListConnectionsByExpertProfileId.mockResolvedValue([
        buildConnection({ id: 'conn-1', provider: 'google' }),
        buildConnection({ id: 'conn-2', provider: 'microsoft' }),
      ]);
      mockFindSubCalendarByCalendarId
        .mockResolvedValueOnce(undefined) // not on conn-1
        .mockResolvedValueOnce(buildSubCalendar({ isPrimary: false, calendarId: 'cal-ms' })); // on conn-2

      const res = await app.inject({
        method: 'POST',
        url: '/api/calendar/toggle-conflict-check',
        headers: AUTH_HEADERS,
        payload: { expertProfileId: EXPERT_UUID, calendarId: 'cal-ms', conflictCheck: true },
      });

      expect(res.statusCode).toBe(200);
      expect(mockUpdateConflictCheck).toHaveBeenCalledWith('conn-2', 'cal-ms', true);
      // BAL-396 fix round, Finding 5 — `listBusyReadTargets` filters on `conflict_check`, so
      // toggling it changes what the booking gate reads; without a rebuild the advertise cache
      // goes stale against it (409s on advertised slots when toggled ON, under-advertised when
      // toggled OFF). Matches the disconnect handler's rebuild call.
      expect(mockEnqueueAvailabilityCacheRebuild).toHaveBeenCalledWith(
        EXPERT_UUID,
        expect.anything()
      );
      // BAL-468 §8.4/§10 — the desired calendar set just changed.
      expect(mockEnqueueSubscriptionReconcile).toHaveBeenCalledWith(
        'conn-2',
        { force: false },
        expect.anything()
      );
    });

    it('rebuilds availability even when disabling conflict-check (the under-advertised direction)', async () => {
      mockListConnectionsByExpertProfileId.mockResolvedValue([buildConnection()]);
      mockFindSubCalendarByCalendarId.mockResolvedValue(
        buildSubCalendar({ isPrimary: false, calendarId: 'cal-secondary' })
      );

      const res = await app.inject({
        method: 'POST',
        url: '/api/calendar/toggle-conflict-check',
        headers: AUTH_HEADERS,
        payload: {
          expertProfileId: EXPERT_UUID,
          calendarId: 'cal-secondary',
          conflictCheck: false,
        },
      });

      expect(res.statusCode).toBe(200);
      expect(mockEnqueueAvailabilityCacheRebuild).toHaveBeenCalledWith(
        EXPERT_UUID,
        expect.anything()
      );
    });
  });

  // ── POST /api/calendar/set-target-calendar ──────────────────────

  describe('POST /api/calendar/set-target-calendar', () => {
    it('returns 400 for an invalid body', async () => {
      const res = await app.inject({
        method: 'POST',
        url: '/api/calendar/set-target-calendar',
        headers: AUTH_HEADERS,
        payload: { expertProfileId: EXPERT_UUID },
      });
      expect(res.statusCode).toBe(400);
    });

    it('with provider: 404 when no connection exists for it', async () => {
      mockFindConnectionByExpertAndProvider.mockResolvedValue(undefined);

      const res = await app.inject({
        method: 'POST',
        url: '/api/calendar/set-target-calendar',
        headers: AUTH_HEADERS,
        payload: { expertProfileId: EXPERT_UUID, targetCalendarId: 'cal-x', provider: 'google' },
      });

      expect(res.statusCode).toBe(404);
    });

    it('with provider: 404 when the calendar is not one of that connection’s sub-calendars', async () => {
      mockFindConnectionByExpertAndProvider.mockResolvedValue(buildConnection());
      mockFindSubCalendarByCalendarId.mockResolvedValue(undefined);

      const res = await app.inject({
        method: 'POST',
        url: '/api/calendar/set-target-calendar',
        headers: AUTH_HEADERS,
        payload: { expertProfileId: EXPERT_UUID, targetCalendarId: 'cal-x', provider: 'google' },
      });

      expect(res.statusCode).toBe(404);
      expect(mockUpdateTargetCalendarIdForProvider).not.toHaveBeenCalled();
    });

    it('with provider: writes per-provider on success', async () => {
      mockFindConnectionByExpertAndProvider.mockResolvedValue(buildConnection());
      mockFindSubCalendarByCalendarId.mockResolvedValue(buildSubCalendar());

      const res = await app.inject({
        method: 'POST',
        url: '/api/calendar/set-target-calendar',
        headers: AUTH_HEADERS,
        payload: {
          expertProfileId: EXPERT_UUID,
          targetCalendarId: 'cal-primary',
          provider: 'google',
        },
      });

      expect(res.statusCode).toBe(200);
      expect(mockUpdateTargetCalendarIdForProvider).toHaveBeenCalledWith(
        EXPERT_UUID,
        'google',
        'cal-primary'
      );
    });

    it('without provider: resolves the owning connection from the calendar id', async () => {
      mockListConnectionsByExpertProfileId.mockResolvedValue([
        buildConnection({ id: 'conn-1', provider: 'google' }),
        buildConnection({ id: 'conn-2', provider: 'microsoft' }),
      ]);
      mockFindSubCalendarByCalendarId
        .mockResolvedValueOnce(undefined)
        .mockResolvedValueOnce(buildSubCalendar({ calendarId: 'cal-ms' }));

      const res = await app.inject({
        method: 'POST',
        url: '/api/calendar/set-target-calendar',
        headers: AUTH_HEADERS,
        payload: { expertProfileId: EXPERT_UUID, targetCalendarId: 'cal-ms' },
      });

      expect(res.statusCode).toBe(200);
      expect(mockUpdateTargetCalendarIdForProvider).toHaveBeenCalledWith(
        EXPERT_UUID,
        'microsoft',
        'cal-ms'
      );
    });

    it('without provider: 404 when no connection owns the calendar id', async () => {
      mockListConnectionsByExpertProfileId.mockResolvedValue([buildConnection()]);
      mockFindSubCalendarByCalendarId.mockResolvedValue(undefined);

      const res = await app.inject({
        method: 'POST',
        url: '/api/calendar/set-target-calendar',
        headers: AUTH_HEADERS,
        payload: { expertProfileId: EXPERT_UUID, targetCalendarId: 'cal-unknown' },
      });

      expect(res.statusCode).toBe(404);
    });
  });
});
