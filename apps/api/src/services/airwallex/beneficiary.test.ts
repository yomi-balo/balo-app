import { describe, it, expect, beforeEach, vi } from 'vitest';

const { mockAirwallexRequest, mockFindProfileById, mockDecrypt } = vi.hoisted(() => ({
  mockAirwallexRequest: vi.fn(),
  mockFindProfileById: vi.fn(),
  mockDecrypt: vi.fn((value: string) => `decrypted:${value}`),
}));

vi.mock('./client.js', () => ({ airwallexRequest: mockAirwallexRequest }));
vi.mock('../../lib/encryption.js', () => ({ decryptValue: mockDecrypt }));
vi.mock('@balo/db', () => ({
  expertsRepository: { findProfileById: mockFindProfileById },
}));

import type { ExpertPayoutDetails } from '@balo/db';
import {
  buildBeneficiaryPayload,
  reconstructFormValues,
  registerBeneficiary,
  resolveBeneficiaryAgencyId,
} from './beneficiary.js';
import { AirwallexApiError } from './errors.js';

const FORM = {
  transfer_method: 'LOCAL',
  'beneficiary.bank_details.account_name': 'Acme Pty Ltd',
  'beneficiary.bank_details.bank_country_code': 'AU',
  'not_allowed.path': 'ignored',
};

describe('resolveBeneficiaryAgencyId', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('passes the agency shape through without reading the profile', async () => {
    await expect(
      resolveBeneficiaryAgencyId({ agencyId: 'agency_1', payeeName: 'Acme Consulting' })
    ).resolves.toEqual({ agencyId: 'agency_1', payeeName: 'Acme Consulting' });
    expect(mockFindProfileById).not.toHaveBeenCalled();
  });

  it("resolves the legacy shape through the profile's agency, keeping the expert name", async () => {
    mockFindProfileById.mockResolvedValue({ agencyId: 'agency_9' });

    await expect(
      resolveBeneficiaryAgencyId({ expertProfileId: 'profile_1', expertName: 'Pat Lee' })
    ).resolves.toEqual({
      agencyId: 'agency_9',
      payeeName: 'Pat Lee',
      legacyExpertProfileId: 'profile_1',
    });
    expect(mockFindProfileById).toHaveBeenCalledWith('profile_1');
  });

  it('returns null for a legacy profile with no agency', async () => {
    mockFindProfileById.mockResolvedValue({ agencyId: null });
    await expect(
      resolveBeneficiaryAgencyId({ expertProfileId: 'profile_1', expertName: 'Pat Lee' })
    ).resolves.toBeNull();
  });

  it('returns null for a legacy profile that no longer exists', async () => {
    mockFindProfileById.mockResolvedValue(undefined);
    await expect(
      resolveBeneficiaryAgencyId({ expertProfileId: 'profile_1', expertName: 'Pat Lee' })
    ).resolves.toBeNull();
  });
});

describe('buildBeneficiaryPayload', () => {
  it('sends the payee name as the nickname and keeps only beneficiary paths', () => {
    const payload = buildBeneficiaryPayload(FORM, 'Acme Consulting', 'COMPANY');

    expect(payload).toEqual({
      nickname: 'Acme Consulting',
      payer_entity_type: 'COMPANY',
      transfer_methods: ['LOCAL'],
      beneficiary: {
        bank_details: { account_name: 'Acme Pty Ltd', bank_country_code: 'AU' },
      },
    });
  });
});

describe('reconstructFormValues', () => {
  const base = {
    formValues: { 'beneficiary.bank_details.account_number': '****1234' },
    countryCode: 'AU',
    transferMethod: 'LOCAL',
    encryptedAccountNumber: 'enc-acct',
    encryptedIban: null,
    encryptedRoutingNumber: null,
  } as unknown as ExpertPayoutDetails;

  it('restores the encrypted account number and injects the country and transfer method', () => {
    const values = reconstructFormValues(base);
    expect(values['beneficiary.bank_details.account_number']).toBe('decrypted:enc-acct');
    expect(values['beneficiary.address.country_code']).toBe('AU');
    expect(values['transfer_method']).toBe('LOCAL');
  });

  it.each([
    ['AU', 'beneficiary.bank_details.bsb_number'],
    ['GB', 'beneficiary.bank_details.sort_code'],
    ['US', 'beneficiary.bank_details.routing_number'],
  ])('puts a %s routing number on %s', (countryCode, path) => {
    const values = reconstructFormValues({
      ...base,
      countryCode,
      encryptedAccountNumber: null,
      encryptedRoutingNumber: 'enc-route',
    });
    expect(values[path]).toBe('decrypted:enc-route');
  });

  it('prefers the routing field already present in the form values', () => {
    const values = reconstructFormValues({
      ...base,
      formValues: { 'beneficiary.bank_details.sort_code': '**-**-**' },
      encryptedAccountNumber: null,
      encryptedIban: 'enc-iban',
      encryptedRoutingNumber: 'enc-route',
    } as unknown as ExpertPayoutDetails);
    expect(values['beneficiary.bank_details.sort_code']).toBe('decrypted:enc-route');
    expect(values['beneficiary.bank_details.iban']).toBe('decrypted:enc-iban');
  });
});

describe('registerBeneficiary', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('keys the idempotency key by agency and updated-at, and sends the payee name', async () => {
    mockAirwallexRequest.mockResolvedValue({ id: 'bene_1' });

    const result = await registerBeneficiary(
      FORM,
      'Acme Consulting',
      'agency_1',
      1_700_000_000_000,
      'COMPANY'
    );

    expect(result).toEqual({ success: true, beneficiaryId: 'bene_1' });
    expect(mockAirwallexRequest).toHaveBeenCalledWith(
      'POST',
      '/beneficiaries/create',
      expect.objectContaining({ nickname: 'Acme Consulting' }),
      { idempotencyKey: 'balo-beneficiary-agency_1-1700000000000' }
    );
  });

  it('returns field errors for a 4xx validation failure', async () => {
    mockAirwallexRequest.mockRejectedValue(
      new AirwallexApiError(
        400,
        '/beneficiaries/create',
        JSON.stringify({ details: [{ field: 'beneficiary.bank_details.bsb', message: 'bad' }] })
      )
    );

    const result = await registerBeneficiary(FORM, 'Acme', 'agency_1', 1);

    expect(result).toMatchObject({
      success: false,
      isValidationError: true,
      fieldErrors: { 'beneficiary.bank_details.bsb': 'bad' },
    });
  });

  it('tolerates a non-JSON 4xx body', async () => {
    mockAirwallexRequest.mockRejectedValue(
      new AirwallexApiError(422, '/beneficiaries/create', 'not json')
    );
    const result = await registerBeneficiary(FORM, 'Acme', 'agency_1', 1);
    expect(result).toMatchObject({ success: false, fieldErrors: {} });
  });

  it('rethrows a 5xx so the caller can retry', async () => {
    const err = new AirwallexApiError(503, '/beneficiaries/create', 'down');
    mockAirwallexRequest.mockRejectedValue(err);
    await expect(registerBeneficiary(FORM, 'Acme', 'agency_1', 1)).rejects.toBe(err);
  });

  it('rethrows a non-Airwallex error', async () => {
    const err = new Error('network');
    mockAirwallexRequest.mockRejectedValue(err);
    await expect(registerBeneficiary(FORM, 'Acme', 'agency_1', 1)).rejects.toBe(err);
  });
});
