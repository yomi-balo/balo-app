import { describe, expect, it, vi } from 'vitest';
import type { Database } from '../client';
import {
  assertDevFixturesAllowed,
  DEV_FIXTURES_OPT_IN_ENV_VAR,
  seedDevFixtures,
} from './seed-dev-fixtures';

const LOCAL_URL = 'postgresql://postgres:postgres@localhost:5432/balo';

describe('assertDevFixturesAllowed', () => {
  it('uses ALLOW_DEV_FIXTURES as the opt-in variable', () => {
    expect(DEV_FIXTURES_OPT_IN_ENV_VAR).toBe('ALLOW_DEV_FIXTURES');
  });

  it('throws naming the opt-in variable when it is absent', () => {
    expect(() => assertDevFixturesAllowed({})).toThrow(/ALLOW_DEV_FIXTURES/);
  });

  it.each(['false', '1', 'TRUE', ''])('throws when the opt-in is %j', (value) => {
    expect(() => assertDevFixturesAllowed({ ALLOW_DEV_FIXTURES: value })).toThrow(
      /ALLOW_DEV_FIXTURES/
    );
  });

  it('passes with the exact opt-in and a local target', () => {
    expect(() =>
      assertDevFixturesAllowed({ ALLOW_DEV_FIXTURES: 'true', DATABASE_URL: LOCAL_URL })
    ).not.toThrow();
  });

  it('passes with the opt-in in development', () => {
    expect(() =>
      assertDevFixturesAllowed({
        ALLOW_DEV_FIXTURES: 'true',
        NODE_ENV: 'development',
        DATABASE_URL: LOCAL_URL,
      })
    ).not.toThrow();
  });

  it('throws naming production even with the opt-in', () => {
    expect(() =>
      assertDevFixturesAllowed({ ALLOW_DEV_FIXTURES: 'true', NODE_ENV: 'production' })
    ).toThrow(/production/);
  });

  it.each(['Production', 'PRODUCTION', ' production ', '\tProduction\n'])(
    'throws naming production when NODE_ENV is %j',
    (nodeEnv) => {
      expect(() =>
        assertDevFixturesAllowed({ ALLOW_DEV_FIXTURES: 'true', NODE_ENV: nodeEnv })
      ).toThrow(/production/);
    }
  );

  describe('target database', () => {
    const OPT_IN = { ALLOW_DEV_FIXTURES: 'true' };

    it.each([
      'postgresql://postgres:postgres@localhost:5432/balo',
      'postgresql://postgres:postgres@127.0.0.1:5432/balo',
      'postgresql://postgres:postgres@LOCALHOST:5432/balo',
    ])('allows the local URL %s', (databaseUrl) => {
      expect(() =>
        assertDevFixturesAllowed({ ...OPT_IN, DATABASE_URL: databaseUrl })
      ).not.toThrow();
    });

    it('refuses a remote host even with the opt-in', () => {
      expect(() =>
        assertDevFixturesAllowed({
          ...OPT_IN,
          DATABASE_URL: 'postgresql://postgres:pw@db.ref.supabase.co:5432/postgres',
        })
      ).toThrow(/not a local database/);
    });

    it('refuses a remote host that merely starts with a local name', () => {
      expect(() =>
        assertDevFixturesAllowed({
          ...OPT_IN,
          DATABASE_URL: 'postgresql://postgres:pw@localhost.evil.example:5432/postgres',
        })
      ).toThrow(/not a local database/);
    });

    it('refuses an unparseable URL without leaking it', () => {
      const secret = 'pw-must-never-be-logged';
      const databaseUrl = `not a url ${secret}`;

      let message = '';
      try {
        assertDevFixturesAllowed({ ...OPT_IN, DATABASE_URL: databaseUrl });
      } catch (error) {
        message = error instanceof Error ? error.message : String(error);
      }

      expect(message).toMatch(/not a local database/);
      expect(message).not.toContain(secret);
    });

    it('does not echo a remote URL in its message', () => {
      const secret = 'pw-must-never-be-logged';
      expect(() =>
        assertDevFixturesAllowed({
          ...OPT_IN,
          DATABASE_URL: `postgresql://postgres:${secret}@db.ref.supabase.co:5432/postgres`,
        })
      ).toThrow(expect.objectContaining({ message: expect.not.stringContaining(secret) }));
    });

    it('refuses a missing or blank DATABASE_URL', () => {
      expect(() => assertDevFixturesAllowed(OPT_IN)).toThrow(/DATABASE_URL is missing/);
      expect(() => assertDevFixturesAllowed({ ...OPT_IN, DATABASE_URL: '  ' })).toThrow(
        /DATABASE_URL is missing/
      );
    });

    it('refuses IPv6 loopback, which postgres-js cannot connect to', () => {
      expect(() =>
        assertDevFixturesAllowed({
          ...OPT_IN,
          DATABASE_URL: 'postgresql://postgres:postgres@[::1]:5432/balo',
        })
      ).toThrow(/not a local database/);
    });

    it('checks the opt-in before the target', () => {
      expect(() =>
        assertDevFixturesAllowed({ DATABASE_URL: 'postgresql://u:p@db.ref.supabase.co/postgres' })
      ).toThrow(/ALLOW_DEV_FIXTURES/);
    });
  });
});

describe('seedDevFixtures guard', () => {
  it('rejects before issuing any query', async () => {
    const db = {
      insert: vi.fn(),
      select: vi.fn(),
      transaction: vi.fn(),
    } as unknown as Database;

    await expect(seedDevFixtures(db, {})).rejects.toThrow(/ALLOW_DEV_FIXTURES/);

    expect(db.insert).not.toHaveBeenCalled();
    expect(db.select).not.toHaveBeenCalled();
    expect(db.transaction).not.toHaveBeenCalled();
  });
});
