import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import type { NextRequest } from 'next/server';
import { sealData } from 'iron-session';

const { PASSWORD, cookieSet } = vi.hoisted(() => ({
  PASSWORD: 'a-test-cookie-password-of-at-least-32-chars',
  cookieSet: vi.fn(),
}));

vi.mock('next/headers', () => ({ cookies: () => Promise.resolve({ set: cookieSet }) }));
vi.mock('@/lib/auth/config', () => ({ sessionConfig: { password: PASSWORD } }));

import {
  CONTACT_INTENT_COOKIE,
  readContactIntent,
  setContactIntent,
  type ContactIntent,
} from './contact-intent';

const INTENT: ContactIntent = {
  v: 1,
  linkId: '11111111-1111-4111-8111-111111111111',
  requestId: '22222222-2222-4222-8222-222222222222',
  relationshipId: '33333333-3333-4333-8333-333333333333',
  companyId: '44444444-4444-4444-8444-444444444444',
  recipientEmail: 'dana@gmail.com',
  action: 'accept',
  timezone: 'Australia/Sydney',
};

function requestWith(value: string | undefined): NextRequest {
  return {
    cookies: {
      get: (name: string) => (name === CONTACT_INTENT_COOKIE && value ? { value } : undefined),
    },
  } as unknown as NextRequest;
}

async function sealedIntent(): Promise<string> {
  await setContactIntent(INTENT);
  const call = cookieSet.mock.calls.at(-1);
  return call?.[1] as string;
}

beforeEach(() => {
  vi.clearAllMocks();
});

afterEach(() => {
  vi.useRealTimers();
});

describe('setContactIntent', () => {
  it('sets an httpOnly, lax, ten-minute cookie holding a sealed value', async () => {
    await setContactIntent(INTENT);

    expect(cookieSet).toHaveBeenCalledWith(
      CONTACT_INTENT_COOKIE,
      expect.any(String),
      expect.objectContaining({ httpOnly: true, sameSite: 'lax', maxAge: 600, path: '/' })
    );
    const sealed = cookieSet.mock.calls[0]?.[1] as string;
    expect(sealed).not.toContain('dana@gmail.com');
  });
});

describe('readContactIntent', () => {
  it('round-trips a sealed intent', async () => {
    const sealed = await sealedIntent();

    expect(await readContactIntent(requestWith(sealed))).toEqual(INTENT);
  });

  it('is undefined when there is no cookie', async () => {
    expect(await readContactIntent(requestWith(undefined))).toBeUndefined();
  });

  it('is undefined for a tampered value', async () => {
    const sealed = await sealedIntent();
    const tampered = `${sealed.slice(0, -4)}AAAA`;

    expect(await readContactIntent(requestWith(tampered))).toBeUndefined();
  });

  it('is undefined for garbage', async () => {
    expect(await readContactIntent(requestWith('not-a-seal'))).toBeUndefined();
  });

  it('is undefined for a value sealed with another password', async () => {
    const foreign = await sealData(INTENT, {
      password: 'another-password-of-at-least-32-characters',
      ttl: 600,
    });

    expect(await readContactIntent(requestWith(foreign))).toBeUndefined();
  });

  it('is undefined once older than the ten-minute window', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-13T00:00:00Z'));
    const sealed = await sealedIntent();

    vi.setSystemTime(new Date('2026-12-13T00:15:00Z'));

    expect(await readContactIntent(requestWith(sealed))).toBeUndefined();
  });

  it('is undefined when the sealed payload is not the intent shape', async () => {
    const wrongShape = await sealData(
      { ...INTENT, requestId: 'not-a-uuid' },
      { password: PASSWORD, ttl: 600 }
    );

    expect(await readContactIntent(requestWith(wrongShape))).toBeUndefined();
  });

  it('is undefined for an unknown action', async () => {
    const wrongAction = await sealData(
      { ...INTENT, action: 'delete' },
      { password: PASSWORD, ttl: 600 }
    );

    expect(await readContactIntent(requestWith(wrongAction))).toBeUndefined();
  });

  it('accepts a null time zone', async () => {
    const sealed = await sealData({ ...INTENT, timezone: null }, { password: PASSWORD, ttl: 600 });

    expect(await readContactIntent(requestWith(sealed))).toMatchObject({ timezone: null });
  });

  it('round-trips the link token when the intent carries one', async () => {
    const token = 't'.repeat(43);
    const sealed = await sealData({ ...INTENT, token }, { password: PASSWORD, ttl: 600 });

    expect(await readContactIntent(requestWith(sealed))).toMatchObject({ token });
  });

  it('still reads an intent sealed before the token was carried', async () => {
    const sealed = await sealData(INTENT, { password: PASSWORD, ttl: 600 });

    const read = await readContactIntent(requestWith(sealed));

    expect(read).toEqual(INTENT);
    expect(read?.token).toBeUndefined();
  });

  it.each([
    ['too short', 'short'],
    ['too long', 'x'.repeat(129)],
  ])('is undefined for a token that is %s', async (_label, token) => {
    const sealed = await sealData({ ...INTENT, token }, { password: PASSWORD, ttl: 600 });

    expect(await readContactIntent(requestWith(sealed))).toBeUndefined();
  });
});
