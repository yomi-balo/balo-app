import { describe, it, expect, vi, beforeEach } from 'vitest';
import { z } from 'zod';

const mocks = vi.hoisted(() => ({ check: vi.fn() }));

vi.mock('@/lib/rate-limit/shared-counter', () => ({ checkSharedRateLimit: mocks.check }));

import {
  contactLimitExceeded,
  contactLimitExceededInOrder,
  contactSubjectId,
} from './contact-rate-limit';

beforeEach(() => {
  vi.clearAllMocks();
  mocks.check.mockResolvedValue({ allowed: true });
});

describe('contactSubjectId', () => {
  it('is a strict uuid, the same for the same value and different for another', () => {
    const id = contactSubjectId('203.0.113.7');
    expect(z.uuid().safeParse(id).success).toBe(true);
    expect(contactSubjectId('203.0.113.7')).toBe(id);
    expect(contactSubjectId('203.0.113.8')).not.toBe(id);
  });

  it('stays a strict uuid across many inputs', () => {
    for (let i = 0; i < 200; i += 1) {
      expect(z.uuid().safeParse(contactSubjectId(`10.0.0.${i}`)).success).toBe(true);
    }
  });

  it('does not contain the value it stands for', () => {
    expect(contactSubjectId('203.0.113.7')).not.toContain('203');
  });
});

describe('contactLimitExceeded', () => {
  it('spends every counter against its own subject', async () => {
    await contactLimitExceeded([
      { bucket: 'contact-code-verify-link', subject: 'link-id' },
      { bucket: 'contact-code-verify-ip', subject: 'ip-id' },
    ]);

    expect(mocks.check).toHaveBeenCalledTimes(2);
    expect(mocks.check).toHaveBeenCalledWith('contact-code-verify-link', { id: 'link-id' });
    expect(mocks.check).toHaveBeenCalledWith('contact-code-verify-ip', { id: 'ip-id' });
  });

  it('is false when every counter admits', async () => {
    expect(await contactLimitExceeded([{ bucket: 'contact-refresh-link', subject: 'x' }])).toBe(
      false
    );
  });

  it('is true when any one counter refuses', async () => {
    mocks.check
      .mockResolvedValueOnce({ allowed: true })
      .mockResolvedValueOnce({ allowed: false, retryAfterSeconds: 60 });

    expect(
      await contactLimitExceeded([
        { bucket: 'contact-refresh-link', subject: 'a' },
        { bucket: 'contact-refresh-ip', subject: 'b' },
      ])
    ).toBe(true);
  });

  it('refuses code verification past the floor even while the shared counter admits', async () => {
    const check = { bucket: 'contact-code-verify-link', subject: 'floor-link' } as const;
    const verdicts: boolean[] = [];
    for (let i = 0; i < 6; i += 1) verdicts.push(await contactLimitExceeded([check]));

    expect(verdicts.slice(0, 5)).toEqual([false, false, false, false, false]);
    expect(verdicts[5]).toBe(true);
  });

  it.each([
    ['sign-in-code-verify-email', 5],
    ['sign-in-code-verify-email-day', 20],
    ['sign-in-code-verify-ip', 20],
    ['sign-in-code-send-email', 5],
    ['sign-in-code-send-email-day', 20],
    ['sign-in-code-send-ip', 20],
    ['contact-message-ip', 10],
    ['contact-message-email', 5],
    ['contact-message-global', 200],
  ] as const)(
    'refuses %s past its floor even while the shared counter admits',
    async (bucket, max) => {
      const check = { bucket, subject: `floor-${bucket}` } as const;
      const verdicts: boolean[] = [];
      for (let i = 0; i < max + 1; i += 1) verdicts.push(await contactLimitExceeded([check]));

      expect(verdicts.slice(0, max)).not.toContain(true);
      expect(verdicts[max]).toBe(true);
    }
  );

  it('puts no floor under the other buckets', async () => {
    const check = { bucket: 'contact-refresh-link', subject: 'no-floor' } as const;
    const verdicts: boolean[] = [];
    for (let i = 0; i < 25; i += 1) verdicts.push(await contactLimitExceeded([check]));

    expect(verdicts).not.toContain(true);
  });
});

describe('contactLimitExceededInOrder', () => {
  it('stops at the first refusal and never spends the later counters', async () => {
    mocks.check.mockResolvedValueOnce({ allowed: true }).mockResolvedValueOnce({ allowed: false });
    const checks = [
      { bucket: 'contact-message-ip', subject: 'order-ip' },
      { bucket: 'contact-message-email', subject: 'order-email' },
      { bucket: 'contact-message-global', subject: 'order-global' },
    ] as const;

    await expect(contactLimitExceededInOrder(checks)).resolves.toBe(true);

    expect(mocks.check).toHaveBeenCalledTimes(2);
    expect(mocks.check).not.toHaveBeenCalledWith('contact-message-global', expect.anything());
  });

  it('spends every counter when none refuses', async () => {
    const checks = [
      { bucket: 'contact-message-ip', subject: 'all-ip' },
      { bucket: 'contact-message-email', subject: 'all-email' },
      { bucket: 'contact-message-global', subject: 'all-global' },
    ] as const;

    await expect(contactLimitExceededInOrder(checks)).resolves.toBe(false);
    expect(mocks.check).toHaveBeenCalledTimes(3);
  });

  it('does not spend the shared counters of a later bucket when the memory floor refuses first', async () => {
    const ip = { bucket: 'contact-message-ip', subject: 'floor-order' } as const;
    for (let i = 0; i < 10; i += 1) await contactLimitExceeded([ip]);
    mocks.check.mockClear();

    const refused = await contactLimitExceededInOrder([
      ip,
      { bucket: 'contact-message-global', subject: 'floor-order-global' },
    ]);

    expect(refused).toBe(true);
    expect(mocks.check).toHaveBeenCalledTimes(1);
  });
});
