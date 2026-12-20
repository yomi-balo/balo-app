import { describe, it, expect, vi, beforeEach } from 'vitest';

const { mockSetCountry, mockHasCapability, mockRequireUser, mockTrack, mockRevalidate } =
  vi.hoisted(() => ({
    mockSetCountry: vi.fn(),
    mockHasCapability: vi.fn(),
    mockRequireUser: vi.fn(),
    mockTrack: vi.fn(),
    mockRevalidate: vi.fn(),
  }));

vi.mock('@balo/db', () => ({ companiesRepository: { setCountry: mockSetCountry } }));
vi.mock('@/lib/auth/session', () => ({ requireOnboardedUser: () => mockRequireUser() }));
vi.mock('@/lib/authz', () => ({
  hasCapability: (...a: unknown[]) => mockHasCapability(...a),
  CAPABILITIES: { MANAGE_BILLING: 'manage_billing' },
}));
vi.mock('@/lib/analytics/server', () => ({
  trackServerAndFlush: (...a: unknown[]) => mockTrack(...a),
  COMPANY_SERVER_EVENTS: { COUNTRY_SET: 'company_country_set' },
}));
vi.mock('next/cache', () => ({ revalidatePath: (...a: unknown[]) => mockRevalidate(...a) }));

import { log } from '@/lib/logging';
import { setCompanyCountryAction } from './set-company-country';

const COMPANY_ID = '22222222-2222-4222-8222-222222222222';
const USER = { id: 'user-1' };
const INPUT = { companyId: COMPANY_ID, countryCode: 'AU', source: 'settings' } as const;

beforeEach(() => {
  vi.clearAllMocks();
  mockRequireUser.mockResolvedValue(USER);
  mockHasCapability.mockResolvedValue(true);
});

describe('setCompanyCountryAction', () => {
  it('requires a signed-in user — no gate, no write', async () => {
    mockRequireUser.mockRejectedValue(new Error('no session'));
    const result = await setCompanyCountryAction(INPUT);
    expect(result).toEqual({ success: false, error: 'You must be signed in to do this.' });
    expect(mockHasCapability).not.toHaveBeenCalled();
    expect(mockSetCountry).not.toHaveBeenCalled();
  });

  it('rejects an off-list country with the choose-a-country message — no write', async () => {
    const result = await setCompanyCountryAction({ ...INPUT, countryCode: 'ZZ' });
    expect(result).toEqual({ success: false, error: "Choose your company's country" });
    expect(mockSetCountry).not.toHaveBeenCalled();
  });

  it('rejects a malformed company id — no write', async () => {
    const result = await setCompanyCountryAction({ ...INPUT, companyId: 'not-a-uuid' });
    expect(result.success).toBe(false);
    expect(mockSetCountry).not.toHaveBeenCalled();
  });

  it('refuses a non-holder with no write, resolving MANAGE_BILLING on the company', async () => {
    mockHasCapability.mockResolvedValue(false);
    const result = await setCompanyCountryAction(INPUT);
    expect(result).toEqual({
      success: false,
      error: 'Only a company owner or admin can change the country.',
    });
    expect(mockHasCapability).toHaveBeenCalledWith(USER, 'manage_billing', {
      companyId: COMPANY_ID,
    });
    expect(mockSetCountry).not.toHaveBeenCalled();
  });

  it('on a change: writes, emits one event, logs and revalidates', async () => {
    mockSetCountry.mockResolvedValue({ outcome: 'changed', from: null, to: 'AU' });

    const result = await setCompanyCountryAction(INPUT);

    expect(result).toEqual({ success: true });
    expect(mockSetCountry).toHaveBeenCalledWith({
      companyId: COMPANY_ID,
      countryCode: 'AU',
      actorUserId: 'user-1',
    });
    expect(mockTrack).toHaveBeenCalledTimes(1);
    expect(mockTrack).toHaveBeenCalledWith('company_country_set', {
      source: 'settings',
      country_code: 'AU',
      company_id: COMPANY_ID,
      distinct_id: 'user-1',
    });
    expect(log.info).toHaveBeenCalledWith(
      'Company country set',
      expect.objectContaining({ companyId: COMPANY_ID, from: null, to: 'AU', source: 'settings' })
    );
    expect(mockRevalidate).toHaveBeenCalledWith('/settings/company');
  });

  it('records the impersonating staff member in the log line under an impersonated session', async () => {
    mockRequireUser.mockResolvedValue({
      ...USER,
      isImpersonating: true,
      impersonatorUserId: 'staff-1',
    });
    mockSetCountry.mockResolvedValue({ outcome: 'changed', from: null, to: 'AU' });

    await setCompanyCountryAction(INPUT);

    expect(mockSetCountry).toHaveBeenCalledWith({
      companyId: COMPANY_ID,
      countryCode: 'AU',
      actorUserId: 'user-1',
      impersonatorUserId: 'staff-1',
    });
    expect(log.info).toHaveBeenCalledWith(
      'Company country set',
      expect.objectContaining({ actorUserId: 'user-1', impersonatorUserId: 'staff-1' })
    );
  });

  it('omits impersonatorUserId from the log line on a normal session', async () => {
    mockSetCountry.mockResolvedValue({ outcome: 'changed', from: null, to: 'AU' });

    await setCompanyCountryAction(INPUT);

    expect(mockSetCountry.mock.calls[0]?.[0]).not.toHaveProperty('impersonatorUserId');
    const [, context] = vi.mocked(log.info).mock.calls[0] ?? [];
    expect(context).not.toHaveProperty('impersonatorUserId');
  });

  it('carries the proposal_prompt source into the event', async () => {
    mockSetCountry.mockResolvedValue({ outcome: 'changed', from: 'NZ', to: 'AU' });
    await setCompanyCountryAction({ ...INPUT, source: 'proposal_prompt' });
    expect(mockTrack).toHaveBeenCalledWith(
      'company_country_set',
      expect.objectContaining({ source: 'proposal_prompt' })
    );
  });

  it('succeeds silently when unchanged — no event, no revalidate', async () => {
    mockSetCountry.mockResolvedValue({ outcome: 'unchanged' });
    const result = await setCompanyCountryAction(INPUT);
    expect(result).toEqual({ success: true });
    expect(mockTrack).not.toHaveBeenCalled();
    expect(mockRevalidate).not.toHaveBeenCalled();
  });

  it('reports a missing company', async () => {
    mockSetCountry.mockResolvedValue({ outcome: 'company_not_found' });
    const result = await setCompanyCountryAction(INPUT);
    expect(result).toEqual({ success: false, error: 'Company not found.' });
    expect(mockTrack).not.toHaveBeenCalled();
  });

  it('logs and returns retry copy when the write throws', async () => {
    mockSetCountry.mockRejectedValue(new Error('db down'));
    const result = await setCompanyCountryAction(INPUT);
    expect(result).toEqual({
      success: false,
      error: 'Could not save the country. Please try again.',
    });
    expect(log.error).toHaveBeenCalledWith(
      'Failed to set company country',
      expect.objectContaining({ companyId: COMPANY_ID, error: 'db down' })
    );
    expect(mockTrack).not.toHaveBeenCalled();
  });
});
