import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { KickoffTaxLockOutcome } from '@balo/db';

vi.mock('server-only', () => ({}));

const { mockTrack } = vi.hoisted(() => ({ mockTrack: vi.fn() }));
vi.mock('@/lib/analytics/server', () => ({
  PROJECT_SERVER_EVENTS: {
    PROJECT_TAX_LOCKED: 'project_tax_locked',
    PROJECT_TAX_LOCK_BLOCKED: 'project_tax_lock_blocked',
  },
  trackServerAndFlush: (...args: unknown[]) => mockTrack(...args),
}));

import { log } from '@/lib/logging';
import { reportKickoffTaxLock } from './report-kickoff-tax-lock';

const REQUEST_ID = 'a0000000-0000-4000-8000-000000000001';
const USER_ID = 'user-1';

const LOCKED: KickoffTaxLockOutcome = {
  outcome: 'locked',
  billingEntityCode: 'AU',
  ruleId: 'rule-1',
  rateBps: 1000,
  label: 'GST',
  previewDiffered: true,
  deliveredToAustralia: false,
};

beforeEach(() => {
  vi.clearAllMocks();
});

describe('reportKickoffTaxLock', () => {
  it('logs and tracks a locked outcome with the rate and billing company only', () => {
    reportKickoffTaxLock(REQUEST_ID, LOCKED, USER_ID);

    expect(log.info).toHaveBeenCalledWith(
      'Project tax locked',
      expect.objectContaining({ requestId: REQUEST_ID, billingEntity: 'AU', rateBps: 1000 })
    );
    expect(mockTrack).toHaveBeenCalledWith('project_tax_locked', {
      request_id: REQUEST_ID,
      billing_entity: 'AU',
      rate_bps: 1000,
      preview_differed: true,
      delivered_to_australia: false,
      distinct_id: USER_ID,
    });
  });

  it('warns and tracks a blocked lock when no rule applies', () => {
    reportKickoffTaxLock(REQUEST_ID, { outcome: 'no_rule', reason: 'rule_disabled' }, USER_ID);

    expect(log.warn).toHaveBeenCalledWith('Project tax lock blocked', {
      requestId: REQUEST_ID,
      reason: 'rule_disabled',
    });
    expect(mockTrack).toHaveBeenCalledWith('project_tax_lock_blocked', {
      request_id: REQUEST_ID,
      reason: 'no_rule',
      distinct_id: USER_ID,
    });
  });

  it.each([
    ['null', null],
    ['undefined', undefined],
    ['already_locked', { outcome: 'already_locked' } as KickoffTaxLockOutcome],
  ])('reports nothing for %s', (_label, outcome) => {
    reportKickoffTaxLock(REQUEST_ID, outcome, USER_ID);

    expect(mockTrack).not.toHaveBeenCalled();
    expect(log.info).not.toHaveBeenCalled();
    expect(log.warn).not.toHaveBeenCalled();
  });

  it('never throws when analytics fails', () => {
    mockTrack.mockImplementationOnce(() => {
      throw new Error('posthog down');
    });

    expect(() => reportKickoffTaxLock(REQUEST_ID, LOCKED, USER_ID)).not.toThrow();
    expect(log.warn).toHaveBeenCalledWith('Tax lock reporting failed', {
      requestId: REQUEST_ID,
      error: 'posthog down',
    });
  });
});
