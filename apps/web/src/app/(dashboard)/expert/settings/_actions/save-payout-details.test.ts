import { describe, it, expect, vi, beforeEach } from 'vitest';

// BAL-568 — the seams re-read the LIVE `users` row; this suite is not about that gate.
vi.mock('@/lib/auth/live-user', async () => (await import('@/test/live-user-double')).mock);

vi.mock('server-only', () => ({}));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));

vi.mock('@/lib/logging', () => ({
  log: { info: vi.fn(), error: vi.fn(), warn: vi.fn() },
}));

const mockLoggedFetch = vi.fn();
vi.mock('@/lib/logging/fetch-wrapper', () => ({
  loggedFetch: (...args: unknown[]) => mockLoggedFetch(...args),
}));

const mockResolveViewerAgencyId = vi.fn();
const mockGetExpertStanding = vi.fn();
const mockGetSummaryById = vi.fn();
const mockFindByAgencyId = vi.fn();
const mockUpsertPayoutDetails = vi.fn();
const mockUpdateBeneficiaryStatus = vi.fn();

vi.mock('@balo/db', () => ({
  agenciesRepository: {
    getExpertStanding: (...args: unknown[]) => mockGetExpertStanding(...args),
    getSummaryById: (...args: unknown[]) => mockGetSummaryById(...args),
  },
  payoutsRepository: {
    findByAgencyId: (...args: unknown[]) => mockFindByAgencyId(...args),
    upsertPayoutDetails: (...args: unknown[]) => mockUpsertPayoutDetails(...args),
    updateBeneficiaryStatus: (...args: unknown[]) => mockUpdateBeneficiaryStatus(...args),
  },
}));

vi.mock('@/lib/agency/viewer-agency', () => ({
  resolveViewerAgencyId: (...args: unknown[]) => mockResolveViewerAgencyId(...args),
}));

const mockHasCapability = vi.fn();
vi.mock('@/lib/authz', () => ({
  hasCapability: (...args: unknown[]) => mockHasCapability(...args),
  CAPABILITIES: { MANAGE_BILLING: 'manage_billing' },
}));

const mockSave = vi.fn();
let mockSessionObj: Record<string, unknown>;

vi.mock('@/lib/auth/session', () => ({
  getSession: vi.fn(() => Promise.resolve(mockSessionObj)),
}));

import { log } from '@/lib/logging';
import { savePayoutDetailsAction } from './save-payout-details';

const EXPERT_SESSION = {
  user: {
    onboardingCompleted: true,
    id: 'user-1',
    email: 'expert@example.com',
    firstName: 'Jane',
    lastName: 'Doe',
    activeMode: 'expert',
    expertProfileId: 'profile-1',
  },
  save: mockSave,
};

const AGENCY_ID = 'agency-1';

const INPUT = {
  countryCode: 'AU',
  currency: 'AUD',
  transferMethod: 'LOCAL',
  entityType: 'PERSONAL',
  formValues: { 'beneficiary.first_name': 'Jane' },
};

describe('savePayoutDetailsAction', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv('INTERNAL_API_SECRET', '');
    mockSessionObj = { ...EXPERT_SESSION };
    mockResolveViewerAgencyId.mockResolvedValue(AGENCY_ID);
    mockGetExpertStanding.mockResolvedValue({ approvedCount: 1 });
    mockGetSummaryById.mockResolvedValue({ id: AGENCY_ID, name: 'Lattice', memberCount: 3 });
    mockHasCapability.mockResolvedValue(true);
    mockFindByAgencyId.mockResolvedValue(undefined);
    mockUpsertPayoutDetails.mockResolvedValue(undefined);
    mockUpdateBeneficiaryStatus.mockResolvedValue(undefined);
  });

  it('throws when there is no session user', async () => {
    mockSessionObj = { save: mockSave };
    await expect(savePayoutDetailsAction(INPUT)).rejects.toThrow('Unauthorized');
  });

  describe('approved expert guard', () => {
    it('refuses an agency with no approved expert and writes nothing', async () => {
      mockGetExpertStanding.mockResolvedValue({ approvedCount: 0 });

      const result = await savePayoutDetailsAction(INPUT);

      expect(result).toEqual({
        success: false,
        error: "Payout details open once one of your agency's experts is approved.",
      });
      expect(mockFindByAgencyId).not.toHaveBeenCalled();
      expect(mockUpsertPayoutDetails).not.toHaveBeenCalled();
      expect(mockLoggedFetch).not.toHaveBeenCalled();
      expect(log.warn).toHaveBeenCalledWith(
        expect.stringContaining('no approved expert'),
        expect.objectContaining({ agencyId: AGENCY_ID })
      );
    });

    it('saves for an owner with no expert profile once an expert of the agency is approved', async () => {
      mockSessionObj = {
        ...EXPERT_SESSION,
        user: { ...EXPERT_SESSION.user, expertProfileId: undefined },
      };

      const result = await savePayoutDetailsAction(INPUT);

      expect(result).toEqual(expect.objectContaining({ success: true }));
      expect(mockUpsertPayoutDetails).toHaveBeenCalledWith(
        AGENCY_ID,
        expect.objectContaining({ countryCode: 'AU' })
      );
    });

    it('returns the generic failure, without throwing, when the standing read fails', async () => {
      mockGetExpertStanding.mockRejectedValue(new Error('DB down'));
      const result = await savePayoutDetailsAction(INPUT);
      expect(result).toEqual({
        success: false,
        error: 'Failed to save payout details. Please try again.',
      });
      expect(mockUpsertPayoutDetails).not.toHaveBeenCalled();
    });
  });

  it('refuses an impersonated session before any write', async () => {
    mockSessionObj = {
      user: { ...EXPERT_SESSION.user, isImpersonating: true, impersonatorUserId: 'admin-1' },
      save: mockSave,
    };
    const result = await savePayoutDetailsAction(INPUT);
    expect(result).toEqual({
      success: false,
      error: "Bank details can't be changed while you're viewing as this expert.",
    });
    expect(mockFindByAgencyId).not.toHaveBeenCalled();
    expect(mockUpsertPayoutDetails).not.toHaveBeenCalled();
    expect(mockLoggedFetch).not.toHaveBeenCalled();
    expect(log.warn).toHaveBeenCalledWith(
      expect.stringContaining('impersonated'),
      expect.objectContaining({ userId: 'user-1', impersonatorUserId: 'admin-1' })
    );
  });

  describe('payout manager gate', () => {
    it('refuses a member without manage_billing before the fetch, the read and the upsert', async () => {
      mockHasCapability.mockResolvedValue(false);

      const result = await savePayoutDetailsAction(INPUT);

      expect(result).toEqual({
        success: false,
        error: "Only your agency's owner and admins can change payout details.",
      });
      expect(mockHasCapability).toHaveBeenCalledWith(
        expect.objectContaining({ id: 'user-1' }),
        'manage_billing',
        { agencyId: AGENCY_ID }
      );
      expect(mockFindByAgencyId).not.toHaveBeenCalled();
      expect(mockUpsertPayoutDetails).not.toHaveBeenCalled();
      expect(mockUpdateBeneficiaryStatus).not.toHaveBeenCalled();
      expect(mockLoggedFetch).not.toHaveBeenCalled();
      expect(log.warn).toHaveBeenCalledWith(
        expect.stringContaining('not a payout manager'),
        expect.objectContaining({ agencyId: AGENCY_ID })
      );
    });

    it('refuses a viewer with no agency with the contact-support message and writes nothing', async () => {
      mockResolveViewerAgencyId.mockResolvedValue(null);

      const result = await savePayoutDetailsAction(INPUT);

      expect(result).toEqual({
        success: false,
        error:
          "Your profile isn't linked to an agency yet, so payout details can't be added. Contact support and we'll sort it out.",
      });
      expect(mockHasCapability).not.toHaveBeenCalled();
      expect(mockUpsertPayoutDetails).not.toHaveBeenCalled();
      expect(log.warn).toHaveBeenCalledWith(
        expect.stringContaining('no agency'),
        expect.objectContaining({ userId: 'user-1' })
      );
    });
  });

  describe('beneficiary registration', () => {
    const okResponse = (status: number, body: object): unknown => ({
      ok: status >= 200 && status < 300,
      status,
      json: () => Promise.resolve(body),
    });

    beforeEach(() => {
      vi.stubEnv('INTERNAL_API_SECRET', 'secret');
    });

    it('sends the agency and the agency name as the payee, not the profile', async () => {
      mockLoggedFetch.mockResolvedValue(okResponse(200, { success: true }));

      const result = await savePayoutDetailsAction(INPUT);

      const [, init] = mockLoggedFetch.mock.calls[0] as [string, { body: string }];
      expect(JSON.parse(init.body)).toEqual({ agencyId: AGENCY_ID, payeeName: 'Lattice' });
      expect(result).toEqual(
        expect.objectContaining({ success: true, beneficiaryStatus: 'verified' })
      );
    });

    it('sends the actor name when the agency carries the generic solo label', async () => {
      mockGetSummaryById.mockResolvedValue({
        id: AGENCY_ID,
        name: 'Independent Expert',
        memberCount: 1,
      });
      mockLoggedFetch.mockResolvedValue(okResponse(200, { success: true }));

      await savePayoutDetailsAction(INPUT);

      const [, init] = mockLoggedFetch.mock.calls[0] as [string, { body: string }];
      expect(JSON.parse(init.body)).toEqual({ agencyId: AGENCY_ID, payeeName: 'Jane Doe' });
    });

    it('returns the field errors on a 422 without marking success', async () => {
      mockLoggedFetch.mockResolvedValue(
        okResponse(422, { airwallexFieldErrors: { 'a.b': 'bad' } })
      );

      const result = await savePayoutDetailsAction(INPUT);

      expect(result).toEqual({
        success: false,
        airwallexFieldErrors: { 'a.b': 'bad' },
        beneficiaryStatus: 'invalid',
      });
    });

    it.each([400, 404, 500, 502])(
      'leaves the details pending by agency when the API answers %i',
      async (status) => {
        mockLoggedFetch.mockResolvedValue(okResponse(status, { success: false }));

        const result = await savePayoutDetailsAction(INPUT);

        expect(mockUpdateBeneficiaryStatus).toHaveBeenCalledWith(AGENCY_ID, {
          beneficiaryStatus: 'pending_verification',
        });
        expect(result).toEqual(
          expect.objectContaining({ success: true, beneficiaryStatus: 'pending_verification' })
        );
      }
    );

    it('falls back to pending_verification by agency when the API is unreachable', async () => {
      mockLoggedFetch.mockRejectedValue(new Error('ECONNREFUSED'));

      const result = await savePayoutDetailsAction(INPUT);

      expect(mockUpdateBeneficiaryStatus).toHaveBeenCalledWith(AGENCY_ID, {
        beneficiaryStatus: 'pending_verification',
      });
      expect(result).toEqual(
        expect.objectContaining({ success: true, beneficiaryStatus: 'pending_verification' })
      );
    });
  });

  describe('sensitive fields', () => {
    beforeEach(() => {
      vi.stubEnv('PAYOUT_ENCRYPTION_KEY', 'test-key');
    });

    it('stores masked values and routes each encrypted original to its own column', async () => {
      await savePayoutDetailsAction({
        ...INPUT,
        formValues: {
          'beneficiary.first_name': 'Jane',
          'beneficiary.bank_details.account_number': '123456789',
          'beneficiary.bank_details.iban': 'GB82WEST12345698765432',
          'beneficiary.bank_details.bsb_number': '062000',
          'beneficiary.bank_details.sort_code': '',
        },
      });

      const [agencyId, saved] = mockUpsertPayoutDetails.mock.calls[0] as [
        string,
        Record<string, unknown>,
      ];
      expect(agencyId).toBe(AGENCY_ID);
      expect(saved.formValues).toEqual({
        'beneficiary.first_name': 'Jane',
        'beneficiary.bank_details.account_number': '*****6789',
        'beneficiary.bank_details.iban': '******************5432',
        'beneficiary.bank_details.bsb_number': '****00',
      });
      for (const column of ['encryptedAccountNumber', 'encryptedIban', 'encryptedRoutingNumber']) {
        expect(saved[column]).toMatch(/^[\w+/=]+:[\w+/=]+:[\w+/=]+$/);
      }
      expect(JSON.stringify(saved.formValues)).not.toContain('123456789');
    });

    it('leaves every encrypted column null when no sensitive field is sent', async () => {
      await savePayoutDetailsAction(INPUT);

      expect(mockUpsertPayoutDetails.mock.calls[0]?.[1]).toMatchObject({
        encryptedAccountNumber: null,
        encryptedIban: null,
        encryptedRoutingNumber: null,
      });
    });
  });

  describe('persistence', () => {
    it('reads and upserts payout details by the gate-resolved agency', async () => {
      const result = await savePayoutDetailsAction(INPUT);

      expect(mockFindByAgencyId).toHaveBeenCalledWith(AGENCY_ID);
      expect(mockUpsertPayoutDetails).toHaveBeenCalledWith(
        AGENCY_ID,
        expect.objectContaining({
          countryCode: 'AU',
          currency: 'AUD',
          formValues: { 'beneficiary.first_name': 'Jane' },
        })
      );
      expect(result).toEqual({
        success: true,
        maskedFormValues: { 'beneficiary.first_name': 'Jane' },
        tradingName: null,
        beneficiaryStatus: 'pending_verification',
      });
      expect(mockUpdateBeneficiaryStatus).toHaveBeenCalledWith(AGENCY_ID, {
        beneficiaryStatus: 'pending_verification',
      });
    });

    it('logs an update, not a first save, when the agency already has details', async () => {
      mockFindByAgencyId.mockResolvedValue({ id: 'row-1' });

      await savePayoutDetailsAction(INPUT);

      expect(log.info).toHaveBeenCalledWith(
        'Expert payout details updated',
        expect.objectContaining({ agencyId: AGENCY_ID })
      );
    });

    it('rejects invalid input before reading the profile', async () => {
      const result = await savePayoutDetailsAction({ ...INPUT, countryCode: 'AUS' });
      expect(result).toEqual({ success: false, error: 'Country code must be 2 characters' });
      expect(mockResolveViewerAgencyId).not.toHaveBeenCalled();
    });
  });
});
