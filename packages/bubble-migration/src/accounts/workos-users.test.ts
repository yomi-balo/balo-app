import { describe, expect, it, vi } from 'vitest';
import {
  WORKOS_MAX_ATTEMPTS,
  WORKOS_MIN_INTERVAL_MS,
  createWorkosUsers,
  createWorkosUsersFrom,
  type WorkosSdk,
} from './workos-users';

const mocks = vi.hoisted(() => ({
  constructed: [] as string[],
  listUsers: vi.fn(),
}));

vi.mock('@workos-inc/node', () => ({
  WorkOS: class {
    userManagement = { listUsers: mocks.listUsers };
    constructor(apiKey: string) {
      mocks.constructed.push(apiKey);
    }
  },
}));

function sdkUser(over: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    object: 'user',
    id: 'user_1',
    email: 'a@acme.test',
    emailVerified: true,
    profilePictureUrl: null,
    firstName: 'Ada',
    lastName: null,
    lastSignInAt: null,
    locale: null,
    createdAt: '',
    updatedAt: '',
    externalId: 'ext',
    metadata: { bubbleId: 'b1' },
    ...over,
  };
}

const CREATE_INPUT = {
  email: 'a@acme.test',
  emailVerified: true,
  externalId: 'x',
  metadata: { bubbleId: 'b1' },
};

function httpError(status: number, extra: Record<string, unknown> = {}): Error {
  return Object.assign(new Error('nope'), { status, ...extra });
}

function harness(sdk: Partial<Record<keyof WorkosSdk, unknown>>) {
  const sleeps: number[] = [];
  let clock = 1_000_000;
  const users = createWorkosUsersFrom(sdk as unknown as WorkosSdk, {
    sleep: async (ms) => {
      sleeps.push(ms);
      clock += ms;
    },
    now: () => clock,
  });
  return { users, sleeps, advance: (ms: number) => (clock += ms) };
}

describe('createWorkosUsersFrom', () => {
  it('finds a user by email and maps it to the narrow shape', async () => {
    const listUsers = vi.fn(async () => ({ data: [sdkUser()] }));
    const { users } = harness({ listUsers });
    expect(await users.findByEmail('a@acme.test')).toEqual({
      id: 'user_1',
      email: 'a@acme.test',
      firstName: 'Ada',
      lastName: null,
      emailVerified: true,
      externalId: 'ext',
      metadata: { bubbleId: 'b1' },
    });
    expect(listUsers).toHaveBeenCalledWith({ email: 'a@acme.test' });
  });

  it('returns undefined when no user has the email', async () => {
    const { users } = harness({ listUsers: vi.fn(async () => ({ data: [] })) });
    expect(await users.findByEmail('a@acme.test')).toBeUndefined();
  });

  it('turns a 404 on getUser into undefined and does not retry it', async () => {
    const getUser = vi.fn(async () => {
      throw httpError(404);
    });
    const { users, sleeps } = harness({ getUser });
    expect(await users.getUser('user_1')).toBeUndefined();
    expect(getUser).toHaveBeenCalledTimes(1);
    expect(sleeps).toEqual([]);
  });

  it('returns the user from getUser', async () => {
    const { users } = harness({ getUser: vi.fn(async () => sdkUser()) });
    expect((await users.getUser('user_1'))?.id).toBe('user_1');
  });

  it('passes create and update payloads through unchanged', async () => {
    const createUser = vi.fn(async () => sdkUser());
    const updateUser = vi.fn(async () => sdkUser({ id: 'user_2' }));
    const { users } = harness({ createUser, updateUser });
    const input = {
      email: 'a@acme.test',
      emailVerified: true,
      externalId: 'x',
      metadata: { bubbleId: 'b1' },
    };
    expect((await users.createUser(input)).id).toBe('user_1');
    expect((await users.updateUser({ userId: 'user_2', email: 'b@acme.test' })).id).toBe('user_2');
    expect(createUser).toHaveBeenCalledWith(input);
    expect(updateUser).toHaveBeenCalledWith({ userId: 'user_2', email: 'b@acme.test' });
  });

  it('waits out Retry-After on a 429, in seconds', async () => {
    const createUser = vi
      .fn()
      .mockRejectedValueOnce(httpError(429, { retryAfter: 7 }))
      .mockResolvedValueOnce(sdkUser());
    const { users, sleeps } = harness({ createUser });
    await users.createUser(CREATE_INPUT);
    expect(createUser).toHaveBeenCalledTimes(2);
    expect(sleeps).toContain(7000);
  });

  it('backs off exponentially on a 429 without Retry-After and on 5xx', async () => {
    const createUser = vi
      .fn()
      .mockRejectedValueOnce(httpError(429, { retryAfter: null }))
      .mockRejectedValueOnce(httpError(503))
      .mockResolvedValueOnce(sdkUser());
    const { users, sleeps } = harness({ createUser });
    await users.createUser(CREATE_INPUT);
    expect(sleeps.filter((ms) => ms >= 1000)).toEqual([1000, 2000]);
  });

  it.each([
    'ECONNRESET',
    'ETIMEDOUT',
    'ECONNREFUSED',
    'ENOTFOUND',
    'EAI_AGAIN',
    'EPIPE',
    'UND_ERR_SOCKET',
    'UND_ERR_CONNECT_TIMEOUT',
  ])('retries a network failure with code %s', async (code) => {
    const getUser = vi
      .fn()
      .mockRejectedValueOnce(Object.assign(new Error('network'), { code }))
      .mockResolvedValueOnce(sdkUser());
    const { users } = harness({ getUser });
    expect((await users.getUser('user_1'))?.id).toBe('user_1');
    expect(getUser).toHaveBeenCalledTimes(2);
  });

  it('retries a fetch failure whose network code sits on its cause', async () => {
    const getUser = vi
      .fn()
      .mockRejectedValueOnce(
        new TypeError('fetch failed', {
          cause: Object.assign(new Error('x'), { code: 'ECONNRESET' }),
        })
      )
      .mockResolvedValueOnce(sdkUser());
    const { users } = harness({ getUser });
    expect((await users.getUser('user_1'))?.id).toBe('user_1');
    expect(getUser).toHaveBeenCalledTimes(2);
  });

  it.each([
    ['a plain error', new Error('ECONNRESET')],
    ['an error with an unrelated code', Object.assign(new Error('x'), { code: 'ERR_INVALID_ARG' })],
    ['a non-error value', 'boom'],
  ])('throws %s at once', async (_label, thrown) => {
    const getUser = vi.fn().mockRejectedValue(thrown);
    const { users, sleeps } = harness({ getUser });
    await expect(users.getUser('user_1')).rejects.toBe(thrown);
    expect(getUser).toHaveBeenCalledTimes(1);
    expect(sleeps.filter((ms) => ms >= 1000)).toEqual([]);
  });

  it.each([400, 401, 409, 422])('does not retry a %i', async (status) => {
    const createUser = vi.fn(async () => {
      throw httpError(status);
    });
    const { users, sleeps } = harness({ createUser });
    await expect(users.createUser(CREATE_INPUT)).rejects.toMatchObject({ status });
    expect(createUser).toHaveBeenCalledTimes(1);
    expect(sleeps.filter((ms) => ms >= 1000)).toEqual([]);
  });

  it('gives up after the maximum number of attempts and caps the backoff at 30 s', async () => {
    const updateUser = vi.fn(async () => {
      throw httpError(500);
    });
    const { users, sleeps } = harness({ updateUser });
    await expect(users.updateUser({ userId: 'u' })).rejects.toMatchObject({ status: 500 });
    expect(updateUser).toHaveBeenCalledTimes(WORKOS_MAX_ATTEMPTS);
    const backoffs = sleeps.filter((ms) => ms >= 1000);
    expect(backoffs).toEqual([1000, 2000, 4000, 8000, 16_000]);
    expect(Math.max(...backoffs)).toBeLessThanOrEqual(30_000);
  });

  it('runs calls issued together one at a time, 120 ms apart', async () => {
    let running = 0;
    let peak = 0;
    const getUser = vi.fn(async () => {
      running += 1;
      peak = Math.max(peak, running);
      await Promise.resolve();
      running -= 1;
      return sdkUser();
    });
    const clock = { value: 0 };
    const users = createWorkosUsersFrom({ getUser } as unknown as WorkosSdk, {
      sleep: async (ms) => {
        clock.value += ms;
      },
      now: () => clock.value,
    });
    await Promise.all([users.getUser('a'), users.getUser('b'), users.getUser('c')]);
    expect(peak).toBe(1);
    expect(getUser).toHaveBeenCalledTimes(3);
    expect(clock.value).toBe(WORKOS_MIN_INTERVAL_MS * 2);
  });

  it('does not wait when the previous call started long enough ago', async () => {
    const { users, sleeps, advance } = harness({ getUser: vi.fn(async () => sdkUser()) });
    await users.getUser('a');
    advance(WORKOS_MIN_INTERVAL_MS);
    await users.getUser('b');
    expect(sleeps).toEqual([]);
  });

  it('keeps serving calls after one failed', async () => {
    const getUser = vi.fn().mockRejectedValueOnce(httpError(401)).mockResolvedValueOnce(sdkUser());
    const { users } = harness({ getUser });
    await expect(users.getUser('a')).rejects.toMatchObject({ status: 401 });
    expect((await users.getUser('b'))?.id).toBe('user_1');
  });
});

describe('createWorkosUsers', () => {
  it('builds the SDK client from the key and serves calls through it', async () => {
    mocks.listUsers.mockResolvedValueOnce({ data: [sdkUser()] });
    const users = await createWorkosUsers('sk_test_x', async () => undefined);
    expect(mocks.constructed).toEqual(['sk_test_x']);
    expect((await users.findByEmail('a@acme.test'))?.id).toBe('user_1');
  });
});
