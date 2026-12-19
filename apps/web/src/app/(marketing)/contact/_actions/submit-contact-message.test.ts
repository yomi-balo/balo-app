import { beforeEach, describe, expect, it, vi } from 'vitest';
import { CONTACT_INBOX_EMAIL } from '@balo/shared/contact';
import { buildContactMessageSubmittedPayload } from '@balo/shared/notifications';
import { log } from '@/lib/logging';

const mocks = vi.hoisted(() => ({
  create: vi.fn(),
  publish: vi.fn(),
  limited: vi.fn(),
  getCurrentUser: vi.fn(),
}));

vi.mock('next/headers', () => ({ headers: () => Promise.resolve({ get: () => null }) }));
vi.mock('@balo/db', () => ({ contactMessagesRepository: { create: mocks.create } }));
vi.mock('@/lib/auth/session', () => ({ getCurrentUser: mocks.getCurrentUser }));
vi.mock('@/lib/notifications/publish', () => ({ publishNotificationEvent: mocks.publish }));
vi.mock('@/lib/proposal-contact/contact-rate-limit', () => ({
  contactLimitExceeded: mocks.limited,
  contactSubjectId: (value: string) => `subject:${value}`,
}));
vi.mock('@/lib/proposal-contact/resolve-contact-link', () => ({
  contactRequestIp: () => '1.2.3.4',
}));

import { submitContactMessage } from './submit-contact-message';

const INPUT = {
  topic: 'help',
  name: '  Dana Smith ',
  email: ' Dana@Northwind.com ',
  company: ' Northwind ',
  message: ' We need a Sales Cloud rollout. ',
  bot_trap: '',
} as const;

const STORED_ID = '11111111-1111-4111-8111-111111111111';

beforeEach(() => {
  vi.clearAllMocks();
  mocks.limited.mockResolvedValue(false);
  mocks.getCurrentUser.mockResolvedValue(null);
  mocks.create.mockResolvedValue({ id: STORED_ID });
  mocks.publish.mockResolvedValue(undefined);
});

describe('submitContactMessage — honeypot', () => {
  it('reports success but stores, publishes and spends nothing when the honeypot is filled', async () => {
    const result = await submitContactMessage({ ...INPUT, bot_trap: 'http://spam.example' });

    expect(result).toEqual({ ok: true });
    expect(mocks.limited).not.toHaveBeenCalled();
    expect(mocks.create).not.toHaveBeenCalled();
    expect(mocks.publish).not.toHaveBeenCalled();
    expect(log.info).toHaveBeenCalledWith('Contact form honeypot tripped');
  });

  it('treats a whitespace-only honeypot as empty', async () => {
    const result = await submitContactMessage({ ...INPUT, bot_trap: '   ' });

    expect(result).toEqual({ ok: true });
    expect(mocks.create).toHaveBeenCalledTimes(1);
  });
});

describe('submitContactMessage — validation', () => {
  it.each([null, undefined, 'a string', 42])(
    'refuses a non-object payload (%j) before reading it',
    async (payload) => {
      const result = await submitContactMessage(payload as never);

      expect(result).toEqual({ ok: false, error: 'validation' });
      expect(mocks.limited).not.toHaveBeenCalled();
      expect(mocks.create).not.toHaveBeenCalled();
      expect(mocks.publish).not.toHaveBeenCalled();
    }
  );

  it('returns field errors and touches nothing', async () => {
    const result = await submitContactMessage({ ...INPUT, email: 'nope', message: 'short' });

    expect(result).toMatchObject({
      ok: false,
      error: 'validation',
      fieldErrors: { email: expect.any(String), message: expect.any(String) },
    });
    expect(mocks.limited).not.toHaveBeenCalled();
    expect(mocks.create).not.toHaveBeenCalled();
    expect(mocks.publish).not.toHaveBeenCalled();
  });
});

describe('submitContactMessage — rate limit', () => {
  it('spends the per-IP and per-address counters with hashed subjects', async () => {
    await submitContactMessage(INPUT);

    expect(mocks.limited).toHaveBeenCalledWith([
      { bucket: 'contact-message-ip', subject: 'subject:1.2.3.4' },
      { bucket: 'contact-message-email', subject: 'subject:dana@northwind.com' },
      { bucket: 'contact-message-global', subject: 'subject:contact-message-global:all' },
    ]);
  });

  it('returns rate_limited and stores and sends nothing when a counter refuses', async () => {
    mocks.limited.mockResolvedValue(true);

    const result = await submitContactMessage(INPUT);

    expect(result).toEqual({ ok: false, error: 'rate_limited' });
    expect(mocks.create).not.toHaveBeenCalled();
    expect(mocks.publish).not.toHaveBeenCalled();
    expect(log.warn).toHaveBeenCalledWith('Contact message rate limited', { topic: 'help' });
  });

  it('checks the form-wide bucket in the same call, so its refusal alone blocks the message', async () => {
    mocks.limited.mockImplementation((checks: readonly { bucket: string }[]) =>
      Promise.resolve(checks.some(({ bucket }) => bucket === 'contact-message-global'))
    );

    const result = await submitContactMessage(INPUT);

    expect(result).toEqual({ ok: false, error: 'rate_limited' });
    expect(mocks.create).not.toHaveBeenCalled();
    expect(mocks.publish).not.toHaveBeenCalled();
  });
});

describe('submitContactMessage — store and publish', () => {
  it('stores the parsed fields anonymously when signed out', async () => {
    const result = await submitContactMessage(INPUT);

    expect(result).toEqual({ ok: true });
    expect(mocks.create).toHaveBeenCalledWith({
      topic: 'help',
      name: 'Dana Smith',
      email: 'dana@northwind.com',
      company: 'Northwind',
      message: 'We need a Sales Cloud rollout.',
      userId: null,
    });
  });

  it('records the signed-in user id', async () => {
    mocks.getCurrentUser.mockResolvedValue({ id: 'user-1' });

    await submitContactMessage(INPUT);

    expect(mocks.create).toHaveBeenCalledWith(expect.objectContaining({ userId: 'user-1' }));
  });

  it('stores an empty company as null', async () => {
    await submitContactMessage({ ...INPUT, company: '   ' });

    expect(mocks.create).toHaveBeenCalledWith(expect.objectContaining({ company: null }));
  });

  it('falls back to an anonymous message when the session read throws', async () => {
    mocks.getCurrentUser.mockRejectedValue(new Error('session boom'));

    const result = await submitContactMessage(INPUT);

    expect(result).toEqual({ ok: true });
    expect(mocks.create).toHaveBeenCalledWith(expect.objectContaining({ userId: null }));
    expect(log.warn).toHaveBeenCalledWith('Contact form session read failed', {
      error: 'session boom',
    });
  });

  it('publishes contact.message_submitted built from the stored row id, to the contact inbox', async () => {
    await submitContactMessage(INPUT);

    const expected = buildContactMessageSubmittedPayload({
      contactMessageId: STORED_ID,
      topic: 'help',
      name: 'Dana Smith',
      email: 'dana@northwind.com',
      company: 'Northwind',
      message: 'We need a Sales Cloud rollout.',
    });
    expect(mocks.publish).toHaveBeenCalledWith('contact.message_submitted', expected);
    expect(expected.recipientEmail).toBe(CONTACT_INBOX_EMAIL);
    expect(expected.senderIdentity).toEqual({
      displayName: 'Dana Smith via Balo',
      replyToAddress: 'dana@northwind.com',
    });
  });

  it('returns failed, logs the error and sends nothing when the store throws', async () => {
    mocks.create.mockRejectedValue(new Error('db down'));

    const result = await submitContactMessage(INPUT);

    expect(result).toEqual({ ok: false, error: 'failed' });
    expect(mocks.publish).not.toHaveBeenCalled();
    expect(log.error).toHaveBeenCalledWith(
      'Contact message store failed',
      expect.objectContaining({ topic: 'help', signedIn: false, error: 'db down' })
    );
  });

  it('still reports success when the publish rejects, and logs it', async () => {
    mocks.publish.mockRejectedValue(new Error('queue down'));

    const result = await submitContactMessage(INPUT);

    expect(result).toEqual({ ok: true });
    await vi.waitFor(() =>
      expect(log.error).toHaveBeenCalledWith('Contact message publish failed', {
        contactMessageId: STORED_ID,
        error: 'queue down',
      })
    );
  });

  it('never logs what the visitor typed', async () => {
    await submitContactMessage(INPUT);

    const logged = JSON.stringify([
      vi.mocked(log.info).mock.calls,
      vi.mocked(log.warn).mock.calls,
      vi.mocked(log.error).mock.calls,
    ]);
    for (const typed of ['Dana', 'northwind', 'Northwind', 'Sales Cloud']) {
      expect(logged).not.toContain(typed);
    }
    expect(vi.mocked(log.info)).toHaveBeenCalledWith('Contact message received', {
      contactMessageId: STORED_ID,
      topic: 'help',
      signedIn: false,
    });
  });
});
