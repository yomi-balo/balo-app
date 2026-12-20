import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('server-only', () => ({}));

const { mockLogInfo, mockLogError, mockTrack, mockRevalidate } = vi.hoisted(() => ({
  mockLogInfo: vi.fn(),
  mockLogError: vi.fn(),
  mockTrack: vi.fn(),
  mockRevalidate: vi.fn(),
}));

vi.mock('@/lib/logging', () => ({
  log: { info: mockLogInfo, error: mockLogError, warn: vi.fn() },
}));
vi.mock('next/cache', () => ({ revalidatePath: (...a: unknown[]) => mockRevalidate(...a) }));
vi.mock('@/lib/analytics/server', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/analytics/server')>();
  return { ...actual, trackServerAndFlush: (...a: unknown[]) => mockTrack(...a) };
});

import {
  afterBillingConfigChange,
  denied,
  entityInactiveError,
  failure,
  fieldError,
  incompleteError,
  reasonRequired,
  saveFailed,
  SAVE_FAILED_ERROR,
} from './tax-config-action';

beforeEach(() => vi.clearAllMocks());

describe('result builders', () => {
  it('builds denied, failure and field results', () => {
    expect(denied('no')).toEqual({ success: false, error: 'no', code: 'denied' });
    expect(failure('x')).toEqual({ success: false, error: 'x' });
    expect(failure('x', 'not_found')).toEqual({ success: false, error: 'x', code: 'not_found' });
    expect(fieldError('address', 'bad')).toEqual({
      success: false,
      error: 'bad',
      field: 'address',
    });
    expect(reasonRequired()).toEqual({
      success: false,
      error: 'Add a reason so the audit log shows why this changed.',
      field: 'reason',
    });
  });

  it('names the company in the refusal copy', () => {
    expect(entityInactiveError('IE')).toBe('Switch on Balo IE before pointing a region to it.');
    expect(incompleteError('AU')).toBe(
      "Finish Balo AU's details and set a rate on every tax rule before switching it on."
    );
  });

  it('saveFailed logs the error and returns the generic failure', () => {
    expect(saveFailed('Boom', { ruleId: 'r1' }, new Error('db'))).toEqual({
      success: false,
      error: SAVE_FAILED_ERROR,
    });
    expect(mockLogError).toHaveBeenCalledWith(
      'Boom',
      expect.objectContaining({ ruleId: 'r1', error: 'db' })
    );
  });

  it('saveFailed stringifies a non-Error throw', () => {
    saveFailed('Boom', {}, 'plain');
    expect(mockLogError).toHaveBeenCalledWith(
      'Boom',
      expect.objectContaining({ error: 'plain', stack: undefined })
    );
  });
});

describe('afterBillingConfigChange', () => {
  const change = {
    change: 'rule_updated',
    billingEntityCode: 'AU',
    actorUserId: 'staff-1',
    subjectId: 'rule-1',
  } as const;

  it('logs, tracks and revalidates with ids only', () => {
    afterBillingConfigChange(change);

    expect(mockLogInfo).toHaveBeenCalledWith('Billing config changed by staff', {
      change: 'rule_updated',
      billingEntityCode: 'AU',
      subjectId: 'rule-1',
      actorUserId: 'staff-1',
    });
    expect(mockTrack).toHaveBeenCalledWith('billing_config_changed', {
      change: 'rule_updated',
      billing_entity: 'AU',
      distinct_id: 'staff-1',
    });
    expect(mockRevalidate).toHaveBeenCalledWith('/admin/config/tax');
  });

  it('never throws and still runs later steps when one step fails', () => {
    mockTrack.mockImplementation(() => {
      throw new Error('posthog down');
    });

    expect(() => afterBillingConfigChange(change)).not.toThrow();

    expect(mockLogError).toHaveBeenCalledWith(
      'A post-commit step failed after a staff billing-config change',
      expect.objectContaining({ change: 'rule_updated', step: 'analytics', error: 'posthog down' })
    );
    expect(mockRevalidate).toHaveBeenCalled();
  });
});
