import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest';

const {
  mockFindByAgencyId,
  mockUpdateStatus,
  mockResolveTarget,
  mockReconstruct,
  mockRegister,
  mockQueueAdd,
  mockGetQueue,
} = vi.hoisted(() => {
  const queueAdd = vi.fn();
  return {
    mockFindByAgencyId: vi.fn(),
    mockUpdateStatus: vi.fn(),
    mockResolveTarget: vi.fn(),
    mockReconstruct: vi.fn(),
    mockRegister: vi.fn(),
    mockQueueAdd: queueAdd,
    mockGetQueue: vi.fn(() => ({ add: queueAdd })),
  };
});

vi.mock('@balo/db', () => ({
  payoutsRepository: {
    findByAgencyId: mockFindByAgencyId,
    updateBeneficiaryStatus: mockUpdateStatus,
  },
}));
vi.mock('../../lib/internal-auth.js', () => ({
  requireInternalAuth: async (): Promise<void> => undefined,
}));
vi.mock('../../lib/queue.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../lib/queue.js')>()),
  getQueue: mockGetQueue,
}));
vi.mock('../../services/airwallex/beneficiary.js', () => ({
  resolveBeneficiaryAgencyId: mockResolveTarget,
  reconstructFormValues: mockReconstruct,
  registerBeneficiary: mockRegister,
}));
vi.mock('../../jobs/verify-beneficiary.js', () => ({
  VERIFY_BENEFICIARY_QUEUE: 'verify-beneficiary',
}));

import Fastify, { type FastifyInstance } from 'fastify';
import { beneficiaryRoute } from './beneficiary.js';
import { AirwallexApiError } from '../../services/airwallex/errors.js';

const AGENCY_ID = '11111111-1111-4111-8111-111111111111';
const PROFILE_ID = '22222222-2222-4222-8222-222222222222';
const OTHER_PROFILE_ID = '33333333-3333-4333-8333-333333333333';
const UPDATED_AT = new Date('2026-12-01T00:00:00Z');

describe('POST /api/payouts/beneficiary', () => {
  let app: FastifyInstance;

  beforeAll(async () => {
    app = Fastify({ logger: false });
    await app.register(beneficiaryRoute);
    await app.ready();
  });

  afterAll(async () => {
    await app.close();
  });

  function post(payload: Record<string, unknown>) {
    return app.inject({ method: 'POST', url: '/api/payouts/beneficiary', payload });
  }

  beforeEach(() => {
    vi.clearAllMocks();
    mockGetQueue.mockReturnValue({ add: mockQueueAdd });
    mockResolveTarget.mockResolvedValue({ agencyId: AGENCY_ID, payeeName: 'Acme Consulting' });
    mockFindByAgencyId.mockResolvedValue({ updatedAt: UPDATED_AT, entityType: 'COMPANY' });
    mockReconstruct.mockReturnValue({ transfer_method: 'LOCAL' });
  });

  it('rejects a body that is neither the agency nor the legacy shape', async () => {
    const res = await post({ agencyId: 'not-a-uuid', payeeName: 'x' });
    expect(res.statusCode).toBe(400);
    expect(mockResolveTarget).not.toHaveBeenCalled();
  });

  it('rejects an empty payee name', async () => {
    const res = await post({ agencyId: AGENCY_ID, payeeName: '' });
    expect(res.statusCode).toBe(400);
  });

  it('answers 404 when the legacy profile resolves to no agency', async () => {
    mockResolveTarget.mockResolvedValue(null);
    const res = await post({ expertProfileId: PROFILE_ID, expertName: 'Pat Lee' });
    expect(res.statusCode).toBe(404);
    expect(mockFindByAgencyId).not.toHaveBeenCalled();
  });

  it('answers 404 when the agency has no payout details', async () => {
    mockFindByAgencyId.mockResolvedValue(undefined);
    const res = await post({ agencyId: AGENCY_ID, payeeName: 'Acme Consulting' });
    expect(res.statusCode).toBe(404);
    expect(mockRegister).not.toHaveBeenCalled();
  });

  it('registers by agency and marks the details verified (agency body)', async () => {
    mockRegister.mockResolvedValue({ success: true, beneficiaryId: 'bene_1' });

    const res = await post({ agencyId: AGENCY_ID, payeeName: 'Acme Consulting' });

    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({
      success: true,
      beneficiaryId: 'bene_1',
      beneficiaryStatus: 'verified',
    });
    expect(mockResolveTarget).toHaveBeenCalledWith({
      agencyId: AGENCY_ID,
      payeeName: 'Acme Consulting',
    });
    expect(mockRegister).toHaveBeenCalledWith(
      { transfer_method: 'LOCAL' },
      'Acme Consulting',
      AGENCY_ID,
      UPDATED_AT.getTime(),
      'COMPANY'
    );
    expect(mockUpdateStatus).toHaveBeenCalledWith(
      AGENCY_ID,
      expect.objectContaining({
        airwallexBeneficiaryId: 'bene_1',
        beneficiaryStatus: 'verified',
      })
    );
  });

  it('answers 404 and registers nothing when the legacy profile is not the details owner', async () => {
    mockResolveTarget.mockResolvedValue({
      agencyId: AGENCY_ID,
      payeeName: 'Pat Lee',
      legacyExpertProfileId: PROFILE_ID,
    });
    mockFindByAgencyId.mockResolvedValue({
      updatedAt: UPDATED_AT,
      entityType: 'COMPANY',
      expertProfileId: OTHER_PROFILE_ID,
    });

    const res = await post({ expertProfileId: PROFILE_ID, expertName: 'Pat Lee' });

    expect(res.statusCode).toBe(404);
    expect(mockRegister).not.toHaveBeenCalled();
    expect(mockUpdateStatus).not.toHaveBeenCalled();
  });

  it('answers 404 when the legacy profile meets agency details with no profile', async () => {
    mockResolveTarget.mockResolvedValue({
      agencyId: AGENCY_ID,
      payeeName: 'Pat Lee',
      legacyExpertProfileId: PROFILE_ID,
    });
    mockFindByAgencyId.mockResolvedValue({
      updatedAt: UPDATED_AT,
      entityType: 'COMPANY',
      expertProfileId: null,
    });

    const res = await post({ expertProfileId: PROFILE_ID, expertName: 'Pat Lee' });

    expect(res.statusCode).toBe(404);
    expect(mockRegister).not.toHaveBeenCalled();
  });

  it('accepts the legacy per-expert body and still writes by agency', async () => {
    mockResolveTarget.mockResolvedValue({
      agencyId: AGENCY_ID,
      payeeName: 'Pat Lee',
      legacyExpertProfileId: PROFILE_ID,
    });
    mockFindByAgencyId.mockResolvedValue({
      updatedAt: UPDATED_AT,
      entityType: 'COMPANY',
      expertProfileId: PROFILE_ID,
    });
    mockRegister.mockResolvedValue({ success: true, beneficiaryId: 'bene_2' });

    const res = await post({ expertProfileId: PROFILE_ID, expertName: 'Pat Lee' });

    expect(res.statusCode).toBe(200);
    expect(mockResolveTarget).toHaveBeenCalledWith({
      expertProfileId: PROFILE_ID,
      expertName: 'Pat Lee',
    });
    expect(mockUpdateStatus).toHaveBeenCalledWith(AGENCY_ID, expect.anything());
  });

  it('defaults the entity type to COMPANY when the row has none', async () => {
    mockFindByAgencyId.mockResolvedValue({ updatedAt: UPDATED_AT, entityType: null });
    mockRegister.mockResolvedValue({ success: true, beneficiaryId: 'bene_3' });

    await post({ agencyId: AGENCY_ID, payeeName: 'Acme' });

    expect(mockRegister.mock.calls[0]?.[4]).toBe('COMPANY');
  });

  it('answers 422 and marks the details invalid on a 4xx validation error', async () => {
    mockRegister.mockResolvedValue({
      success: false,
      isValidationError: true,
      fieldErrors: { 'beneficiary.bank_details.bsb': 'bad' },
      error: 'bad',
    });

    const res = await post({ agencyId: AGENCY_ID, payeeName: 'Acme' });

    expect(res.statusCode).toBe(422);
    expect(res.json()).toEqual({
      success: false,
      beneficiaryStatus: 'invalid',
      airwallexFieldErrors: { 'beneficiary.bank_details.bsb': 'bad' },
    });
    expect(mockUpdateStatus).toHaveBeenCalledWith(AGENCY_ID, { beneficiaryStatus: 'invalid' });
  });

  it.each([
    ['a 5xx', new AirwallexApiError(503, '/beneficiaries/create', 'down')],
    ['a network error', new Error('ECONNRESET')],
  ])('marks pending and enqueues an agency-keyed retry on %s', async (_label, error) => {
    mockRegister.mockRejectedValue(error);

    const res = await post({ agencyId: AGENCY_ID, payeeName: 'Acme Consulting' });

    expect(res.statusCode).toBe(202);
    expect(res.json()).toEqual({
      success: false,
      beneficiaryStatus: 'pending_verification',
      retryEnqueued: true,
    });
    expect(mockUpdateStatus).toHaveBeenCalledWith(AGENCY_ID, {
      beneficiaryStatus: 'pending_verification',
    });
    expect(mockQueueAdd).toHaveBeenCalledWith(
      'verify-beneficiary',
      { agencyId: AGENCY_ID, payeeName: 'Acme Consulting' },
      expect.objectContaining({
        jobId: `verify-beneficiary--${AGENCY_ID}--${UPDATED_AT.getTime()}`,
        attempts: 5,
      })
    );
  });

  it('still answers 202 when the retry cannot be enqueued', async () => {
    mockRegister.mockRejectedValue(new Error('network'));
    mockQueueAdd.mockRejectedValue(new Error('redis down'));

    const res = await post({ agencyId: AGENCY_ID, payeeName: 'Acme' });

    expect(res.statusCode).toBe(202);
  });
});
