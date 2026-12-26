import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import {
  REQUEST_STARTER_LABEL_MAX,
  REQUEST_STARTER_SLOTS,
  REQUEST_STARTER_TEXT_MAX,
  SALESFORCE_SEED_REQUEST_STARTERS,
} from '@balo/shared/project-requests';

/**
 * BAL-726 — DRIFT GUARD between `SALESFORCE_SEED_REQUEST_STARTERS` and migration 0154.
 *
 * Two paths seed the same four starters: `seedReference` reads the constant (fresh databases,
 * where the Salesforce vertical is created after the migrations run), and migration 0154 carries
 * them as SQL (databases whose Salesforce vertical already exists). Nothing else ties the two
 * together, so a reworded starter in one and not the other would leave dev, prod and a freshly
 * seeded database showing clients different options, silently.
 *
 * Going red here means the constant changed after 0154 shipped. Staff own the live rows from
 * then on: change the copy on `/admin/config/starters`, or in a NEW migration, and keep the rows
 * this test compares against equal to what 0154 applied.
 */

const DRIZZLE_DIR = fileURLToPath(new URL('../../drizzle/', import.meta.url));

function readMigration0154(): string {
  const matches = readdirSync(DRIZZLE_DIR).filter(
    (file) => file.startsWith('0154_') && file.endsWith('.sql')
  );
  expect(matches).toHaveLength(1);
  const [file] = matches;
  if (file === undefined) throw new Error('migration 0154 not found');
  return readFileSync(path.join(DRIZZLE_DIR, file), 'utf8');
}

/** A SQL string literal, quotes doubled — how the migration spells each value. */
function sqlLiteral(value: string): string {
  return `'${value.replaceAll("'", "''")}'`;
}

/** The seed's `VALUES` rows, one per line, between `VALUES` and `) AS s(`. */
function seedValuesBlock(migration: string): string {
  const insertAt = migration.indexOf('INSERT INTO "request_starters"');
  const valuesAt = migration.indexOf('VALUES', insertAt);
  const endAt = migration.indexOf(') AS s(', valuesAt);
  expect(insertAt).toBeGreaterThanOrEqual(0);
  expect(valuesAt).toBeGreaterThan(insertAt);
  expect(endAt).toBeGreaterThan(valuesAt);
  return migration.slice(valuesAt + 'VALUES'.length, endAt);
}

describe('INVARIANT: migration 0154 seeds exactly SALESFORCE_SEED_REQUEST_STARTERS', () => {
  const migration = readMigration0154();
  const values = seedValuesBlock(migration);

  it('the constant is the four slots clients see (guards a vacuous pass)', () => {
    expect(SALESFORCE_SEED_REQUEST_STARTERS).toHaveLength(REQUEST_STARTER_SLOTS);
  });

  it('seeds starters in exactly one INSERT, live and from the seed, on the Salesforce vertical', () => {
    expect(migration.split('INSERT INTO "request_starters"')).toHaveLength(2);
    expect(migration).toContain(`'live'::"request_starter_status"`);
    expect(migration).toContain(`'seed'::"request_starter_origin"`);
    expect(migration).toContain(`JOIN "verticals" v ON v."slug" = 'salesforce';`);
  });

  it('carries each seed label and text verbatim, at its position in the constant', () => {
    SALESFORCE_SEED_REQUEST_STARTERS.forEach((starter, i) => {
      expect(values).toContain(`(${sqlLiteral(starter.label)}, ${sqlLiteral(starter.text)}, ${i})`);
    });
  });

  it('carries no row the constant does not have', () => {
    expect(values.match(/^\s*\('/gm) ?? []).toHaveLength(SALESFORCE_SEED_REQUEST_STARTERS.length);
  });

  it('every seed fits the table CHECKs: trimmed, label ≤ 40, text ≤ 300', () => {
    for (const starter of SALESFORCE_SEED_REQUEST_STARTERS) {
      expect(starter.label).toBe(starter.label.trim());
      expect(starter.text).toBe(starter.text.trim());
      expect(starter.label.length).toBeGreaterThan(0);
      expect(starter.label.length).toBeLessThanOrEqual(REQUEST_STARTER_LABEL_MAX);
      expect(starter.text.length).toBeLessThanOrEqual(REQUEST_STARTER_TEXT_MAX);
    }
  });
});
