import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('server-only', () => ({}));

const { mockRevalidate, mockLogInfo, mockLogError } = vi.hoisted(() => ({
  mockRevalidate: vi.fn(),
  mockLogInfo: vi.fn(),
  mockLogError: vi.fn(),
}));

vi.mock('next/cache', () => ({ revalidatePath: (...a: unknown[]) => mockRevalidate(...a) }));
vi.mock('@/lib/logging', () => ({
  log: {
    info: (...a: unknown[]) => mockLogInfo(...a),
    error: (...a: unknown[]) => mockLogError(...a),
    warn: vi.fn(),
  },
}));

import {
  afterStarterChange,
  belowMinimum,
  denied,
  failure,
  labelSchema,
  labelTaken,
  pinSchema,
  saveFailed,
  stale,
  textSchema,
} from './starter-action';

beforeEach(() => vi.clearAllMocks());

describe('schemas', () => {
  it('trims the label and bounds it to 1–40', () => {
    expect(labelSchema.parse('  Hi  ')).toBe('Hi');
    expect(labelSchema.safeParse('   ').success).toBe(false);
    expect(labelSchema.safeParse('x'.repeat(41)).success).toBe(false);
    expect(labelSchema.safeParse('x'.repeat(40)).success).toBe(true);
  });

  it('bounds the text to 1–300', () => {
    expect(textSchema.safeParse('').success).toBe(false);
    expect(textSchema.safeParse('x'.repeat(301)).success).toBe(false);
    expect(textSchema.safeParse('x'.repeat(300)).success).toBe(true);
  });

  it('accepts null, a valid pin, and refuses a reversed, malformed or extra-key pin', () => {
    expect(pinSchema.safeParse(null).success).toBe(true);
    expect(pinSchema.safeParse({ startDate: '2027-01-05', endDate: '2027-01-05' }).success).toBe(
      true
    );
    expect(pinSchema.safeParse({ startDate: '2027-02-01', endDate: '2027-01-05' }).success).toBe(
      false
    );
    expect(pinSchema.safeParse({ startDate: 'soon', endDate: '2027-01-05' }).success).toBe(false);
    expect(
      pinSchema.safeParse({ startDate: '2027-01-05', endDate: '2027-01-06', extra: 1 }).success
    ).toBe(false);
  });
});

describe('result builders', () => {
  it('builds denied, failure and the coded refusals', () => {
    expect(denied('no')).toEqual({ success: false, error: 'no', code: 'denied' });
    expect(failure('x')).toEqual({ success: false, error: 'x' });
    expect(stale()).toMatchObject({ success: false, code: 'stale' });
    expect(belowMinimum()).toMatchObject({
      success: false,
      code: 'below_minimum',
      error: 'Clients always see four options, so add or approve another first.',
    });
    expect(labelTaken()).toMatchObject({ success: false, code: 'label_taken' });
  });

  it('saveFailed logs the error with context and returns the generic copy', () => {
    const result = saveFailed('Failed', { starterId: 's' }, new Error('boom'));
    expect(result).toEqual({
      success: false,
      error: "Couldn't save that change. Nothing was changed — try again.",
    });
    expect(mockLogError).toHaveBeenCalledWith(
      'Failed',
      expect.objectContaining({ starterId: 's', error: 'boom' })
    );
  });

  it('saveFailed stringifies a non-Error', () => {
    saveFailed('Failed', {}, 'plain');
    expect(mockLogError).toHaveBeenCalledWith(
      'Failed',
      expect.objectContaining({ error: 'plain' })
    );
  });
});

describe('afterStarterChange', () => {
  const input = { change: 'hidden', starterId: 's1', actorUserId: 'u1' } as const;

  it('logs and revalidates the page', () => {
    afterStarterChange(input);
    expect(mockLogInfo).toHaveBeenCalledWith('Request starter changed by staff', input);
    expect(mockRevalidate).toHaveBeenCalledWith('/admin/config/starters');
  });

  it('never throws: a failing step is logged and the next step still runs', () => {
    mockLogInfo.mockImplementation(() => {
      throw new Error('log down');
    });
    expect(() => afterStarterChange(input)).not.toThrow();
    expect(mockRevalidate).toHaveBeenCalled();
    expect(mockLogError).toHaveBeenCalledWith(
      'A post-commit step failed after a staff starter change',
      expect.objectContaining({ step: 'log', error: 'log down' })
    );
  });
});
