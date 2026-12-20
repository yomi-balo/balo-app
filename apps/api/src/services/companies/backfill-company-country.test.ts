import { describe, it, expect, beforeEach, vi } from 'vitest';

const { mockListCandidates, mockFill, mockLogError } = vi.hoisted(() => ({
  mockListCandidates: vi.fn(),
  mockFill: vi.fn(),
  mockLogError: vi.fn(),
}));

vi.mock('@balo/db', () => ({
  companiesRepository: {
    listCountryBackfillCandidates: mockListCandidates,
    fillCountryIfNull: mockFill,
  },
}));
vi.mock('@balo/shared/logging', () => ({
  createLogger: () => ({ debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: mockLogError }),
}));

import { runCompanyCountryBackfill } from './backfill-company-country.js';

describe('runCompanyCountryBackfill', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockListCandidates.mockResolvedValue([
      { companyId: 'c1', billingCountryCode: 'AU' },
      { companyId: 'c2', billingCountryCode: 'GB' },
    ]);
    mockFill.mockResolvedValue(true);
  });

  it('a dry run reports every candidate and writes nothing', async () => {
    const rows = await runCompanyCountryBackfill({ apply: false });

    expect(rows).toEqual([
      { mode: 'dry_run', companyId: 'c1', countryCode: 'AU' },
      { mode: 'dry_run', companyId: 'c2', countryCode: 'GB' },
    ]);
    expect(mockFill).not.toHaveBeenCalled();
  });

  it('apply fills each candidate with its billing country and reports applied', async () => {
    const rows = await runCompanyCountryBackfill({ apply: true });

    expect(mockFill).toHaveBeenCalledTimes(2);
    expect(mockFill).toHaveBeenCalledWith('c1', 'AU');
    expect(mockFill).toHaveBeenCalledWith('c2', 'GB');
    expect(rows).toEqual([
      { mode: 'applied', companyId: 'c1', countryCode: 'AU' },
      { mode: 'applied', companyId: 'c2', countryCode: 'GB' },
    ]);
  });

  it('reports skipped when the country was set in the meantime', async () => {
    mockFill.mockResolvedValueOnce(false).mockResolvedValueOnce(true);

    const rows = await runCompanyCountryBackfill({ apply: true });

    expect(rows.map((row) => row.mode)).toEqual(['skipped', 'applied']);
  });

  it('catches a throwing row, logs it, reports failed and still fills the rest', async () => {
    mockFill.mockRejectedValueOnce(new Error('countryCode must be an uppercase code: "au"'));

    const rows = await runCompanyCountryBackfill({ apply: true });

    expect(rows).toEqual([
      {
        mode: 'failed',
        companyId: 'c1',
        countryCode: 'AU',
        error: 'countryCode must be an uppercase code: "au"',
      },
      { mode: 'applied', companyId: 'c2', countryCode: 'GB' },
    ]);
    expect(mockLogError).toHaveBeenCalledTimes(1);
    expect(mockLogError).toHaveBeenCalledWith(
      expect.objectContaining({ companyId: 'c1' }),
      expect.stringContaining('Company country backfill failed')
    );
  });

  it('stringifies a non-Error rejection', async () => {
    mockFill.mockRejectedValueOnce('boom');

    const rows = await runCompanyCountryBackfill({ apply: true });

    expect(rows[0]).toMatchObject({ mode: 'failed', error: 'boom' });
  });

  it('returns no rows when there are no candidates', async () => {
    mockListCandidates.mockResolvedValue([]);

    await expect(runCompanyCountryBackfill({ apply: true })).resolves.toEqual([]);
    expect(mockFill).not.toHaveBeenCalled();
  });
});
