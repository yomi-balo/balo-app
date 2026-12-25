import { describe, expect, it } from 'vitest';
import { ExtractError } from './contract';
import {
  BALO_DEV_PROJECT_REF,
  assertApplyTarget,
  assertLandingTarget,
  assertWorkosKeyEnvironment,
  describeTargetRef,
  projectRef,
} from './landing-guard';

const PASSWORD = 'SENTINEL_PW';
const APP = `postgresql://postgres.abc:${PASSWORD}@pooler.example.com:5432/postgres`;

function messageOf(landing?: string, app?: string): string {
  try {
    assertLandingTarget(landing, app);
  } catch (error) {
    expect(error).toBeInstanceOf(ExtractError);
    return (error as Error).message;
  }
  return '';
}

describe('assertLandingTarget', () => {
  it('returns the landing URL when it differs from the app database', () => {
    const landing = `postgres://postgres.xyz:${PASSWORD}@pooler.example.com:5432/postgres`;
    expect(assertLandingTarget(landing, APP)).toBe(landing);
  });

  it('allows an unset DATABASE_URL', () => {
    const landing = 'postgres://u:p@localhost:5432/landing';
    expect(assertLandingTarget(landing, undefined)).toBe(landing);
    expect(assertLandingTarget(landing, '')).toBe(landing);
  });

  it.each([undefined, ''])('refuses an unset landing URL (%j)', (landing) => {
    expect(messageOf(landing, APP)).toBe('MIGRATION_LANDING_DATABASE_URL is required');
  });

  it('refuses a landing URL that does not parse', () => {
    expect(messageOf(`not a url ${PASSWORD}`, APP)).toBe(
      'MIGRATION_LANDING_DATABASE_URL is not a valid URL'
    );
  });

  it('refuses a non-postgres protocol', () => {
    expect(messageOf(`https://u:${PASSWORD}@example.com/db`, APP)).toBe(
      'MIGRATION_LANDING_DATABASE_URL must be a postgres:// or postgresql:// URL'
    );
  });

  it('refuses an unparseable DATABASE_URL because the two cannot be proven different', () => {
    expect(messageOf('postgres://u:p@localhost/landing', `garbage ${PASSWORD}`)).toBe(
      'DATABASE_URL is not a valid URL'
    );
  });

  it('refuses the same host, database and user across the session and transaction pooler ports', () => {
    const landing = `postgresql://postgres.abc:${PASSWORD}@pooler.example.com:6543/postgres`;
    expect(messageOf(landing, APP)).toBe(
      'MIGRATION_LANDING_DATABASE_URL must not point at the DATABASE_URL database'
    );
  });

  it('refuses a host that differs only in case', () => {
    const landing = `postgresql://postgres.abc:${PASSWORD}@POOLER.Example.com:5432/postgres`;
    expect(messageOf(landing, APP)).toContain('must not point at');
  });

  it('refuses a pooler URL and a direct URL that reach the same Supabase project', () => {
    const pooler = `postgresql://postgres.abcdef:${PASSWORD}@aws-0-ap.pooler.supabase.com:6543/postgres`;
    const direct = `postgresql://postgres:${PASSWORD}@db.abcdef.supabase.co:5432/postgres`;
    expect(messageOf(direct, pooler)).toContain('must not point at');
    expect(messageOf(pooler, direct)).toContain('must not point at');
  });

  it('allows a pooler URL and a direct URL for different Supabase projects', () => {
    const pooler = `postgresql://postgres.abcdef:${PASSWORD}@aws-0-ap.pooler.supabase.com:6543/postgres`;
    const direct = `postgresql://postgres:${PASSWORD}@db.uvwxyz.supabase.co:5432/postgres`;
    expect(assertLandingTarget(direct, pooler)).toBe(direct);
  });

  it('refuses the same project ref on different pooler hosts and databases', () => {
    const a = `postgresql://postgres.abcdef:${PASSWORD}@aws-0-ap.pooler.supabase.com:6543/landing`;
    const b = `postgresql://postgres.ABCDEF:${PASSWORD}@aws-1-us.pooler.supabase.com:5432/postgres`;
    expect(messageOf(a, b)).toContain('must not point at');
  });

  it('allows the same pooler host for a different project user', () => {
    const landing = `postgresql://postgres.other:${PASSWORD}@pooler.example.com:5432/postgres`;
    expect(assertLandingTarget(landing, APP)).toBe(landing);
  });

  it('refuses a different database inside the same Supabase project', () => {
    const landing = `postgresql://postgres.abc:${PASSWORD}@pooler.example.com:5432/landing`;
    expect(messageOf(landing, APP)).toContain('must not point at');
  });

  it('allows the same host and a non-project user with a different database', () => {
    const app = 'postgres://app:pw@host.example.com:5432/app';
    const landing = 'postgres://app:pw@host.example.com:5432/landing';
    expect(assertLandingTarget(landing, app)).toBe(landing);
  });

  it('falls back to the username when the database path is empty', () => {
    const a = 'postgres://same@host.example.com';
    expect(messageOf(a, 'postgres://same@host.example.com:6543')).toContain('must not point at');
    expect(assertLandingTarget(a, 'postgres://other@host.example.com')).toBe(a);
  });

  it('decodes percent-encoded usernames and databases before comparing', () => {
    const landing = 'postgres://us%65r:p@host.example.com/d%62';
    expect(messageOf(landing, 'postgres://user:q@host.example.com/db')).toContain(
      'must not point at'
    );
  });

  it('never echoes a URL or password in any message', () => {
    const messages = [
      messageOf(undefined, APP),
      messageOf(`bad ${PASSWORD}`, APP),
      messageOf(`https://u:${PASSWORD}@x.example.com/db`, APP),
      messageOf('postgres://u:p@localhost/db', `bad ${PASSWORD}`),
      messageOf(APP, APP),
    ];
    for (const message of messages) {
      expect(message).not.toContain(PASSWORD);
      expect(message).not.toContain('example.com');
    }
  });
});

function applyMessage(targetRef: string, appUrl: string | undefined): string {
  try {
    assertApplyTarget(targetRef, appUrl);
  } catch (error) {
    expect(error).toBeInstanceOf(ExtractError);
    return (error as Error).message;
  }
  return '';
}

describe('projectRef', () => {
  it('reads the ref from a pooler user and from a direct host', () => {
    expect(
      projectRef(new URL('postgresql://postgres.AbCd:p@pooler.example.com:6543/postgres'))
    ).toBe('abcd');
    expect(projectRef(new URL('postgresql://postgres:p@db.abcd.supabase.co:5432/postgres'))).toBe(
      'abcd'
    );
  });

  it('is undefined for a URL that names no project', () => {
    expect(projectRef(new URL('postgres://u:p@localhost:5432/db'))).toBeUndefined();
  });
});

describe('assertApplyTarget', () => {
  const POOLER = `postgresql://postgres.abcd:${PASSWORD}@aws-0-ap.pooler.supabase.com:5432/postgres`;
  const DIRECT = `postgresql://postgres:${PASSWORD}@db.abcd.supabase.co:5432/postgres`;

  it.each([POOLER, DIRECT])('accepts a matching ref on %#', (url) => {
    expect(applyMessage('abcd', url)).toBe('');
  });

  it('matches the ref case-insensitively and ignores surrounding space', () => {
    expect(applyMessage(' ABCD ', POOLER)).toBe('');
  });

  it.each([undefined, ''])('refuses an unset DATABASE_URL (%j)', (url) => {
    expect(applyMessage('abcd', url)).toBe('DATABASE_URL is required to apply');
  });

  it('refuses a DATABASE_URL that does not parse', () => {
    expect(applyMessage('abcd', `not a url ${PASSWORD}`)).toBe('DATABASE_URL is not a valid URL');
  });

  it('refuses a localhost URL because it is not a Supabase host', () => {
    expect(applyMessage('abcd', `postgres://u:${PASSWORD}@localhost:5432/db`)).toBe(
      'DATABASE_URL is not a Supabase host, so it cannot be applied to'
    );
  });

  it('refuses a pooler URL whose user names no project', () => {
    expect(
      applyMessage('abcd', `postgres://postgres:${PASSWORD}@aws-0-ap.pooler.supabase.com:6543/db`)
    ).toBe('DATABASE_URL does not name a Supabase project, so it cannot be applied to');
  });

  it('refuses a ref that differs from the one in DATABASE_URL', () => {
    expect(applyMessage('wxyz', POOLER)).toBe(
      '--target-ref does not match the project in DATABASE_URL'
    );
  });

  it('refuses the balo-dev ref even when it matches', () => {
    const url = `postgresql://postgres.${BALO_DEV_PROJECT_REF}:${PASSWORD}@aws-0-ap.pooler.supabase.com:5432/postgres`;
    expect(applyMessage(BALO_DEV_PROJECT_REF, url)).toBe(
      'Applying to the balo-dev project is refused'
    );
  });

  it('never echoes a URL or password in any message', () => {
    const messages = [
      applyMessage('wxyz', POOLER),
      applyMessage('abcd', `postgres://u:${PASSWORD}@localhost/db`),
      applyMessage('abcd', `not a url ${PASSWORD}`),
    ];
    for (const message of messages) {
      expect(message).not.toContain(PASSWORD);
      expect(message).not.toContain('pooler.supabase.com');
    }
  });

  it('refuses a localhost URL whose user carries a project ref', () => {
    expect(applyMessage('abcd', `postgres://postgres.abcd:${PASSWORD}@localhost:5432/db`)).toBe(
      'DATABASE_URL is not a Supabase host, so it cannot be applied to'
    );
  });

  it('refuses a host that is neither a direct nor a pooler Supabase host', () => {
    expect(
      applyMessage('abcd', `postgres://postgres.abcd:${PASSWORD}@pooler.example.com:5432/db`)
    ).toBe('DATABASE_URL is not a Supabase host, so it cannot be applied to');
    expect(
      applyMessage('abcd', `postgres://postgres:${PASSWORD}@db.abcd.supabase.co.evil.test/db`)
    ).toBe('DATABASE_URL is not a Supabase host, so it cannot be applied to');
  });

  it('refuses the balo-dev direct host with another project’s user', () => {
    const url = `postgres://postgres.abcd:${PASSWORD}@db.${BALO_DEV_PROJECT_REF}.supabase.co:5432/postgres`;
    expect(applyMessage('abcd', url)).toBe(
      'DATABASE_URL names different projects in its host and its user'
    );
    expect(applyMessage(BALO_DEV_PROJECT_REF, url)).toBe(
      'DATABASE_URL names different projects in its host and its user'
    );
  });

  it('accepts a direct host with a user carrying the same ref', () => {
    const url = `postgres://postgres.ABCD:${PASSWORD}@db.abcd.supabase.co:5432/postgres`;
    expect(applyMessage('abcd', url)).toBe('');
  });

  it.each([
    `postgres://postgres.abcd:${PASSWORD}@db.abcd.supabase.co,db.${BALO_DEV_PROJECT_REF}.supabase.co/postgres`,
    `postgres://postgres.abcd:${PASSWORD}@db.abcd.supabase.co:5432,db.${BALO_DEV_PROJECT_REF}.supabase.co:5432/postgres`,
    `postgres://postgres.abcd:${PASSWORD}@aws-0-ap.pooler.supabase.com:6543/postgres?host=localhost`,
    `postgres://postgres.abcd:${PASSWORD}@aws-0-ap.pooler.supabase.com:6543/postgres?hostaddr=10.0.0.1`,
  ])('refuses a URL that can reach more than one host (%#)', (url) => {
    const message = applyMessage('abcd', url);
    expect(message).not.toBe('');
    expect(message).not.toContain(PASSWORD);
  });
});

describe('assertWorkosKeyEnvironment', () => {
  const messageOf = (key: string, env: 'live' | 'test'): string => {
    try {
      assertWorkosKeyEnvironment(key, env);
      return '';
    } catch (error) {
      return error instanceof ExtractError ? error.message : 'unexpected';
    }
  };

  it.each([
    ['sk_live_abc', 'live'],
    ['sk_test_abc', 'test'],
  ] as const)('accepts %s as a %s key', (key, env) => {
    expect(messageOf(key, env)).toBe('');
  });

  it.each([
    ['sk_test_abc', 'live'],
    ['sk_live_abc', 'test'],
    ['not-a-key', 'live'],
    ['', 'test'],
    ['  sk_live_abc', 'live'],
  ] as const)('refuses %j as a %s key without echoing it', (key, env) => {
    const message = messageOf(key, env);
    expect(message).toBe(`WORKOS_API_KEY is not a ${env} key`);
    expect(message).not.toContain('abc');
  });
});

describe('describeTargetRef', () => {
  it('names the project ref behind a pooler URL or a direct URL', () => {
    expect(
      describeTargetRef(`postgresql://postgres.AbCd:${PASSWORD}@p.pooler.supabase.com/postgres`)
    ).toBe('abcd');
    expect(
      describeTargetRef(`postgresql://postgres:${PASSWORD}@db.wxyz.supabase.co/postgres`)
    ).toBe('wxyz');
  });

  it('answers unknown for a URL that names no project, and never echoes the URL', () => {
    const ref = describeTargetRef(`postgresql://u:${PASSWORD}@localhost:5432/app`);
    expect(ref).toBe('unknown');
    expect(ref).not.toContain(PASSWORD);
  });

  it('requires a URL and rejects a malformed one', () => {
    expect(() => describeTargetRef(undefined)).toThrow('DATABASE_URL is required');
    expect(() => describeTargetRef('')).toThrow('DATABASE_URL is required');
    expect(() => describeTargetRef('not a url')).toThrow(ExtractError);
  });
});
