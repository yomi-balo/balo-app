import { describe, it, expect, vi, beforeEach } from 'vitest';

const {
  mockGetCurrentUser,
  mockHasPlatformCapability,
  mockActorHoldsLive,
  mockLoadConfig,
  mockListIssued,
  mockLog,
} = vi.hoisted(() => ({
  mockGetCurrentUser: vi.fn(),
  mockActorHoldsLive: vi.fn(),
  mockHasPlatformCapability: vi.fn(),
  mockLoadConfig: vi.fn(),
  mockListIssued: vi.fn(),
  mockLog: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

vi.mock('@balo/db', () => ({
  billingConfigRepository: { loadConfig: mockLoadConfig },
  taxDocumentsRepository: { listIssuedForEntityBetween: mockListIssued },
}));
vi.mock('@/lib/auth/session', () => ({ getCurrentUser: () => mockGetCurrentUser() }));
vi.mock('@/lib/authz/platform', () => ({
  PLATFORM_CAPABILITIES: { MANAGE_BILLING_CONFIG: 'manage_billing_config' },
  hasPlatformCapability: (...args: unknown[]) => mockHasPlatformCapability(...args),
}));
vi.mock('@/lib/authz/live-platform-capability', () => ({
  actorHoldsPlatformCapability: (...args: unknown[]) => mockActorHoldsLive(...args),
}));
vi.mock('@/lib/logging', () => ({ log: mockLog }));

import { GET } from './route';

const USER = { id: 'staff-1', platformRole: 'admin' };

function callGet(query: string): Promise<Response> {
  return GET(new Request(`http://localhost/admin/config/tax/gst-summary${query}`));
}

beforeEach(() => {
  vi.clearAllMocks();
  mockGetCurrentUser.mockResolvedValue(USER);
  mockHasPlatformCapability.mockReturnValue(true);
  mockActorHoldsLive.mockResolvedValue(true);
  mockLoadConfig.mockResolvedValue({
    entities: [
      { id: 'e-au', code: 'AU' },
      { id: 'e-ie', code: 'IE' },
    ],
  });
  mockListIssued.mockResolvedValue([]);
});

describe('GET /admin/config/tax/gst-summary', () => {
  it('401s with no session', async () => {
    mockGetCurrentUser.mockResolvedValue(null);
    expect((await callGet('?entity=AU&month=2026-12')).status).toBe(401);
    expect(mockListIssued).not.toHaveBeenCalled();
  });

  it('404s without MANAGE_BILLING_CONFIG, reading nothing', async () => {
    mockHasPlatformCapability.mockReturnValue(false);

    const response = await callGet('?entity=AU&month=2026-12');

    expect(response.status).toBe(404);
    expect(mockHasPlatformCapability).toHaveBeenCalledWith(USER, 'manage_billing_config');
    expect(mockLoadConfig).not.toHaveBeenCalled();
    expect(mockListIssued).not.toHaveBeenCalled();
  });

  it('404s a stale session whose live row no longer holds the capability', async () => {
    mockActorHoldsLive.mockResolvedValue(false);

    const response = await callGet('?entity=AU&month=2026-12');

    expect(response.status).toBe(404);
    expect(mockActorHoldsLive).toHaveBeenCalledWith('staff-1', 'manage_billing_config');
    expect(mockLoadConfig).not.toHaveBeenCalled();
    expect(mockListIssued).not.toHaveBeenCalled();
  });

  it.each([
    '',
    '?entity=AU',
    '?month=2026-12',
    '?entity=FR&month=2026-12',
    '?entity=AU&month=2026-13',
    '?entity=AU&month=December',
  ])('400s a bad query %j', async (query) => {
    expect((await callGet(query)).status).toBe(400);
    expect(mockListIssued).not.toHaveBeenCalled();
  });

  it('queries the entity for the month cut at its own midnight (AEDT)', async () => {
    await callGet('?entity=AU&month=2026-12');

    expect(mockListIssued).toHaveBeenCalledWith({
      billingEntityId: 'e-au',
      from: new Date('2026-11-30T13:00:00.000Z'),
      to: new Date('2026-12-31T13:00:00.000Z'),
    });
  });

  it('answers a CSV attachment with negative adjustment-note rows and totals', async () => {
    mockListIssued.mockResolvedValue([
      {
        id: 'a',
        kind: 'tax_invoice',
        number: 'AU-INV-000001',
        issuedAt: new Date('2026-12-02T01:00:00.000Z'),
        companyName: 'Northwind Pty Ltd',
        originalNumber: null,
        amountExTaxMinor: 200_000,
        taxMinor: 20_000,
        totalMinor: 220_000,
        currency: 'AUD',
        taxLabel: 'GST',
        taxRateBps: 1000,
      },
      {
        id: 'b',
        kind: 'adjustment_note',
        number: 'AU-ADJ-000001',
        issuedAt: new Date('2026-12-03T01:00:00.000Z'),
        companyName: 'Northwind Pty Ltd',
        originalNumber: 'AU-INV-000001',
        amountExTaxMinor: 100_000,
        taxMinor: 10_000,
        totalMinor: 110_000,
        currency: 'AUD',
        taxLabel: 'GST',
        taxRateBps: 1000,
      },
    ]);

    const response = await callGet('?entity=AU&month=2026-12');

    expect(response.status).toBe(200);
    expect(response.headers.get('Content-Type')).toBe('text/csv; charset=utf-8');
    expect(response.headers.get('Content-Disposition')).toBe(
      'attachment; filename="gst-summary-AU-2026-12.csv"'
    );
    expect(response.headers.get('Cache-Control')).toBe('private, no-store');
    const csv = await response.text();
    expect(csv).toContain(
      'AU-ADJ-000001,Adjustment note,AU-INV-000001,Northwind Pty Ltd,-1000.00,-100.00,-1100.00'
    );
    expect(csv).toContain('Net,,,,,1000.00,100.00,1100.00');
    expect(mockLog.info).toHaveBeenCalledWith(
      'GST summary downloaded',
      expect.objectContaining({ entity: 'AU', month: '2026-12', documents: 2 })
    );
  });

  it('404s when the billing company is not configured', async () => {
    mockLoadConfig.mockResolvedValue({ entities: [{ id: 'e-au', code: 'AU' }] });
    expect((await callGet('?entity=IE&month=2026-12')).status).toBe(404);
  });

  it('500s and logs when the read fails', async () => {
    mockListIssued.mockRejectedValue(new Error('db down'));

    const response = await callGet('?entity=AU&month=2026-12');

    expect(response.status).toBe(500);
    expect(mockLog.error).toHaveBeenCalledWith(
      'GST summary failed',
      expect.objectContaining({ entity: 'AU', error: 'db down' })
    );
  });
});
