import type { WorkOS } from '@workos-inc/node';

/**
 * The only module that reaches the WorkOS SDK. It creates and updates users and never asks WorkOS
 * to send anything: no invitation, magic-auth code, verification or password-reset email. An
 * invariant test enforces both.
 */

export const WORKOS_MIN_INTERVAL_MS = 120;
export const WORKOS_MAX_ATTEMPTS = 6;
/** The WorkOS user metadata key holding the Bubble user id a loader-created user was made for. */
export const BUBBLE_ID_METADATA_KEY = 'bubbleId';
const BACKOFF_BASE_MS = 1000;
const BACKOFF_CAP_MS = 30_000;

export interface WorkosUser {
  id: string;
  email: string;
  firstName: string | null;
  lastName: string | null;
  emailVerified: boolean;
  externalId: string | null;
  metadata: Record<string, string>;
}

export interface WorkosCreateInput {
  email: string;
  firstName?: string;
  lastName?: string;
  emailVerified: boolean;
  externalId: string;
  metadata: Record<string, string>;
}

export interface WorkosUpdateInput {
  userId: string;
  email?: string;
  firstName?: string;
  lastName?: string;
  emailVerified?: boolean;
  externalId?: string;
}

/** What the loader needs from WorkOS, so tests can stand in for it. */
export interface WorkosUsers {
  findByEmail(email: string): Promise<WorkosUser | undefined>;
  /** Undefined when WorkOS answers 404. */
  getUser(userId: string): Promise<WorkosUser | undefined>;
  createUser(input: WorkosCreateInput): Promise<WorkosUser>;
  updateUser(input: WorkosUpdateInput): Promise<WorkosUser>;
}

export type WorkosSdk = Pick<
  WorkOS['userManagement'],
  'listUsers' | 'getUser' | 'createUser' | 'updateUser'
>;

export interface WorkosClock {
  sleep(ms: number): Promise<void>;
  /** Milliseconds, monotonic enough to space two calls. */
  now(): number;
}

function toWorkosUser(user: {
  id: string;
  email: string;
  firstName: string | null;
  lastName: string | null;
  emailVerified: boolean;
  externalId: string | null;
  metadata: Record<string, string>;
}): WorkosUser {
  return {
    id: user.id,
    email: user.email,
    firstName: user.firstName,
    lastName: user.lastName,
    emailVerified: user.emailVerified,
    externalId: user.externalId,
    metadata: user.metadata,
  };
}

function statusOf(error: unknown): number | undefined {
  if (typeof error !== 'object' || error === null) return undefined;
  const { status } = error as { status?: unknown };
  return typeof status === 'number' ? status : undefined;
}

function retryAfterSeconds(error: unknown): number | undefined {
  if (typeof error !== 'object' || error === null) return undefined;
  const { retryAfter } = error as { retryAfter?: unknown };
  return typeof retryAfter === 'number' && retryAfter > 0 ? retryAfter : undefined;
}

function backoffMs(attempt: number): number {
  return Math.min(BACKOFF_BASE_MS * 2 ** (attempt - 1), BACKOFF_CAP_MS);
}

const TRANSIENT_NETWORK_CODES: ReadonlySet<string> = new Set([
  'ECONNRESET',
  'ETIMEDOUT',
  'ECONNREFUSED',
  'ENOTFOUND',
  'EAI_AGAIN',
  'EPIPE',
]);
const CAUSE_DEPTH = 3;

function isTransientNetworkCode(code: unknown): boolean {
  return (
    typeof code === 'string' && (TRANSIENT_NETWORK_CODES.has(code) || code.startsWith('UND_ERR_'))
  );
}

/** A failure before any response: the error, or an error it wraps (fetch nests it in `cause`), carries a network code. */
function isNetworkError(error: unknown): boolean {
  let current: unknown = error;
  for (let depth = 0; depth < CAUSE_DEPTH; depth += 1) {
    if (typeof current !== 'object' || current === null) return false;
    const { code, cause } = current as { code?: unknown; cause?: unknown };
    if (isTransientNetworkCode(code)) return true;
    current = cause;
  }
  return false;
}

/** The wait before the next try, or undefined when the failure is not transient. */
function retryDelayMs(error: unknown, attempt: number): number | undefined {
  const status = statusOf(error);
  if (status === 429) {
    const seconds = retryAfterSeconds(error);
    return seconds === undefined ? backoffMs(attempt) : seconds * 1000;
  }
  if (status !== undefined) return status >= 500 ? backoffMs(attempt) : undefined;
  return isNetworkError(error) ? backoffMs(attempt) : undefined;
}

/** Spaces calls at least `WORKOS_MIN_INTERVAL_MS` apart, one at a time, and retries transient failures. */
function createCaller(clock: WorkosClock): <T>(fn: () => Promise<T>) => Promise<T> {
  let tail: Promise<unknown> = Promise.resolve();
  let lastStart = Number.NEGATIVE_INFINITY;

  async function pace(): Promise<void> {
    const wait = lastStart + WORKOS_MIN_INTERVAL_MS - clock.now();
    if (wait > 0) await clock.sleep(wait);
    lastStart = clock.now();
  }

  async function attempt<T>(fn: () => Promise<T>, number: number): Promise<T> {
    await pace();
    try {
      return await fn();
    } catch (error) {
      const delay = number < WORKOS_MAX_ATTEMPTS ? retryDelayMs(error, number) : undefined;
      if (delay === undefined) throw error;
      await clock.sleep(delay);
      return attempt(fn, number + 1);
    }
  }

  return <T>(fn: () => Promise<T>): Promise<T> => {
    const run = tail.then(() => attempt(fn, 1));
    tail = run.catch(() => undefined);
    return run;
  };
}

export function createWorkosUsersFrom(sdk: WorkosSdk, clock: WorkosClock): WorkosUsers {
  const call = createCaller(clock);
  return {
    findByEmail: (email) =>
      call(async () => {
        const page = await sdk.listUsers({ email });
        const [first] = page.data;
        return first === undefined ? undefined : toWorkosUser(first);
      }),
    getUser: (userId) =>
      call(async () => {
        try {
          return toWorkosUser(await sdk.getUser(userId));
        } catch (error) {
          if (statusOf(error) === 404) return undefined;
          throw error;
        }
      }),
    createUser: (input) => call(async () => toWorkosUser(await sdk.createUser(input))),
    updateUser: (input) => call(async () => toWorkosUser(await sdk.updateUser(input))),
  };
}

export async function createWorkosUsers(
  apiKey: string,
  sleep: (ms: number) => Promise<void>
): Promise<WorkosUsers> {
  const { WorkOS: WorkOSClient } = await import('@workos-inc/node');
  const client = new WorkOSClient(apiKey);
  return createWorkosUsersFrom(client.userManagement, { sleep, now: () => Date.now() });
}
