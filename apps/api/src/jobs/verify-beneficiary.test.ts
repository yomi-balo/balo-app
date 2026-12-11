import { describe, it, expect, beforeEach, vi } from 'vitest';

const {
  mockFindByAgencyId,
  mockUpdateStatus,
  mockResolveTarget,
  mockReconstruct,
  mockRegister,
  WorkerMock,
} = vi.hoisted(() => ({
  mockFindByAgencyId: vi.fn(),
  mockUpdateStatus: vi.fn(),
  mockResolveTarget: vi.fn(),
  mockReconstruct: vi.fn(),
  mockRegister: vi.fn(),
  WorkerMock: vi.fn(),
}));

vi.mock('bullmq', () => ({ Worker: WorkerMock }));
vi.mock('../lib/redis.js', () => ({ createRedisConnection: () => ({ conn: true }) }));
vi.mock('@balo/db', () => ({
  payoutsRepository: {
    findByAgencyId: mockFindByAgencyId,
    updateBeneficiaryStatus: mockUpdateStatus,
  },
}));
vi.mock('../services/airwallex/beneficiary.js', () => ({
  resolveBeneficiaryAgencyId: mockResolveTarget,
  reconstructFormValues: mockReconstruct,
  registerBeneficiary: mockRegister,
}));

import type { Job } from 'bullmq';
import {
  processVerifyBeneficiary,
  startVerifyBeneficiaryWorker,
  VERIFY_BENEFICIARY_QUEUE,
  type VerifyBeneficiaryJobData,
} from './verify-beneficiary.js';
import { AirwallexApiError } from '../services/airwallex/errors.js';

const UPDATED_AT = new Date('2026-12-01T00:00:00Z');

function makeJob(
  overrides: { attemptsMade?: number; attempts?: number } = {}
): Job<VerifyBeneficiaryJobData> & { log: ReturnType<typeof vi.fn> } {
  return {
    data: { agencyId: 'agency_1', payeeName: 'Acme Consulting' },
    attemptsMade: overrides.attemptsMade ?? 0,
    opts: { attempts: overrides.attempts ?? 5 },
    log: vi.fn().mockResolvedValue(1),
  } as unknown as Job<VerifyBeneficiaryJobData> & { log: ReturnType<typeof vi.fn> };
}

describe('processVerifyBeneficiary', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockResolveTarget.mockResolvedValue({ agencyId: 'agency_1', payeeName: 'Acme Consulting' });
    mockFindByAgencyId.mockResolvedValue({
      updatedAt: UPDATED_AT,
      entityType: 'COMPANY',
      beneficiaryStatus: 'pending_verification',
      airwallexBeneficiaryId: null,
    });
    mockReconstruct.mockReturnValue({ transfer_method: 'LOCAL' });
  });

  it('skips when the job names no resolvable agency', async () => {
    mockResolveTarget.mockResolvedValue(null);
    const job = makeJob();

    await processVerifyBeneficiary(job);

    expect(mockFindByAgencyId).not.toHaveBeenCalled();
    expect(job.log).toHaveBeenCalledWith('No payee agency found — skipping');
  });

  it('skips when the agency has no payout details', async () => {
    mockFindByAgencyId.mockResolvedValue(undefined);
    const job = makeJob();

    await processVerifyBeneficiary(job);

    expect(mockRegister).not.toHaveBeenCalled();
    expect(job.log).toHaveBeenCalledWith('No payout details found — skipping');
  });

  it('skips details that are already verified', async () => {
    mockFindByAgencyId.mockResolvedValue({
      updatedAt: UPDATED_AT,
      beneficiaryStatus: 'verified',
      airwallexBeneficiaryId: 'bene_1',
    });
    const job = makeJob();

    await processVerifyBeneficiary(job);

    expect(mockRegister).not.toHaveBeenCalled();
    expect(job.log).toHaveBeenCalledWith('Already verified — skipping');
  });

  it('registers by agency and marks the details verified', async () => {
    mockRegister.mockResolvedValue({ success: true, beneficiaryId: 'bene_9' });
    const job = makeJob();

    await processVerifyBeneficiary(job);

    expect(mockRegister).toHaveBeenCalledWith(
      { transfer_method: 'LOCAL' },
      'Acme Consulting',
      'agency_1',
      UPDATED_AT.getTime(),
      'COMPANY'
    );
    expect(mockUpdateStatus).toHaveBeenCalledWith(
      'agency_1',
      expect.objectContaining({ airwallexBeneficiaryId: 'bene_9', beneficiaryStatus: 'verified' })
    );
    expect(job.log).toHaveBeenCalledWith('Beneficiary registered: bene_9');
  });

  it('defaults the entity type to COMPANY when the row has none', async () => {
    mockFindByAgencyId.mockResolvedValue({
      updatedAt: UPDATED_AT,
      entityType: null,
      beneficiaryStatus: null,
      airwallexBeneficiaryId: null,
    });
    mockRegister.mockResolvedValue({ success: true, beneficiaryId: 'bene_1' });

    await processVerifyBeneficiary(makeJob());

    expect(mockRegister.mock.calls[0]?.[4]).toBe('COMPANY');
  });

  it('skips a legacy job whose profile is not the details owner', async () => {
    mockResolveTarget.mockResolvedValue({
      agencyId: 'agency_1',
      payeeName: 'Pat Lee',
      legacyExpertProfileId: 'profile_1',
    });
    mockFindByAgencyId.mockResolvedValue({
      updatedAt: UPDATED_AT,
      entityType: 'COMPANY',
      beneficiaryStatus: null,
      airwallexBeneficiaryId: null,
      expertProfileId: 'profile_2',
    });
    const job = {
      ...makeJob(),
      data: { expertProfileId: 'profile_1', expertName: 'Pat Lee' },
    } as unknown as Job<VerifyBeneficiaryJobData> & { log: ReturnType<typeof vi.fn> };

    await expect(processVerifyBeneficiary(job)).resolves.toBeUndefined();

    expect(mockRegister).not.toHaveBeenCalled();
    expect(mockUpdateStatus).not.toHaveBeenCalled();
    expect(job.log).toHaveBeenCalledWith('Payout details belong to another profile — skipping');
  });

  it('resolves a legacy per-expert job through the same helper', async () => {
    mockResolveTarget.mockResolvedValue({
      agencyId: 'agency_1',
      payeeName: 'Pat Lee',
      legacyExpertProfileId: 'profile_1',
    });
    mockFindByAgencyId.mockResolvedValue({
      updatedAt: UPDATED_AT,
      entityType: 'COMPANY',
      beneficiaryStatus: null,
      airwallexBeneficiaryId: null,
      expertProfileId: 'profile_1',
    });
    mockRegister.mockResolvedValue({ success: true, beneficiaryId: 'bene_1' });
    const job = {
      ...makeJob(),
      data: { expertProfileId: 'profile_1', expertName: 'Pat Lee' },
    } as unknown as Job<VerifyBeneficiaryJobData>;

    await processVerifyBeneficiary(job);

    expect(mockResolveTarget).toHaveBeenCalledWith({
      expertProfileId: 'profile_1',
      expertName: 'Pat Lee',
    });
  });

  it('marks the details invalid on a 4xx and does not retry', async () => {
    mockRegister.mockResolvedValue({
      success: false,
      isValidationError: true,
      fieldErrors: {},
      error: 'bad bsb',
    });
    const job = makeJob();

    await expect(processVerifyBeneficiary(job)).resolves.toBeUndefined();

    expect(mockUpdateStatus).toHaveBeenCalledWith('agency_1', { beneficiaryStatus: 'invalid' });
    expect(job.log).toHaveBeenCalledWith('Validation error: bad bsb');
  });

  it('rethrows a 5xx before the last attempt so BullMQ retries', async () => {
    const err = new AirwallexApiError(503, '/beneficiaries/create', 'down');
    mockRegister.mockRejectedValue(err);

    await expect(processVerifyBeneficiary(makeJob({ attemptsMade: 1 }))).rejects.toBe(err);
    expect(mockUpdateStatus).not.toHaveBeenCalled();
  });

  it('keeps pending_verification and does not rethrow on the last attempt', async () => {
    mockRegister.mockRejectedValue(new AirwallexApiError(503, '/beneficiaries/create', 'down'));
    const job = makeJob({ attemptsMade: 4 });

    await expect(processVerifyBeneficiary(job)).resolves.toBeUndefined();

    expect(mockUpdateStatus).not.toHaveBeenCalled();
    expect(job.log).toHaveBeenCalledWith('Final attempt failed — keeping pending_verification');
    expect(job.log).toHaveBeenCalledWith(expect.stringContaining('Airwallex error: 503'));
  });

  it('logs only the final-attempt line for a non-Airwallex failure', async () => {
    mockRegister.mockRejectedValue(new Error('network'));
    const job = makeJob({ attemptsMade: 4 });

    await processVerifyBeneficiary(job);

    expect(job.log).toHaveBeenCalledTimes(1);
  });
});

describe('startVerifyBeneficiaryWorker', () => {
  it('starts the worker on the verify-beneficiary queue with the processor', () => {
    startVerifyBeneficiaryWorker();

    expect(WorkerMock).toHaveBeenCalledWith(VERIFY_BENEFICIARY_QUEUE, processVerifyBeneficiary, {
      connection: { conn: true },
      concurrency: 5,
    });
  });
});
