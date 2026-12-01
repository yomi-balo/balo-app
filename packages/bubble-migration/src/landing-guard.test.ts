import { describe, expect, it } from 'vitest';
import { ExtractError } from './contract';
import { assertLandingTarget } from './landing-guard';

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
