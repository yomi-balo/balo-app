/**
 * BAL-712 (ADR-1066) — ONE-OFF BACKFILL of `companies.country_code` from billing details.
 * **MANUAL. NOT IN CI.** Never run by a deploy, a job or a test.
 *
 * A company's country feeds the client's tax preview. Companies that gave billing details before
 * the column existed have a billing country but no company country. This copies the billing
 * country onto each such company, only while the company's own country is still empty: a country
 * set since is never overwritten. It publishes no event and writes no audit row.
 *
 * DB only: it needs `DATABASE_URL` and nothing else. DRY RUN BY DEFAULT: without `--apply` it
 * lists the companies it would fill and writes nothing. It prints the database HOST (never
 * credentials) so the operator can confirm the target. Idempotent: a filled company is no longer
 * a candidate. The exit code is 1 when any company failed (a malformed legacy billing code).
 *
 * ── HOW TO RUN ──────────────────────────────────────────────────────────────────────────
 *
 *   `DATABASE_URL` must be the TARGET environment's database (the one the deployed API uses),
 *   kept in a git-ignored env file and loaded with dotenv, never typed on the command line and
 *   never `apps/api/.env.local`. Run it manually on balo-dev after the deploy:
 *
 *   pnpm --filter api exec dotenv -e <target-env-file> -- tsx scripts/backfill-company-country.ts
 *   pnpm --filter api exec dotenv -e <target-env-file> -- tsx scripts/backfill-company-country.ts --apply
 *
 * ── ⚠ THIS FILE IS OUTSIDE THE APP'S TYPECHECK AND LINT SCOPE ───────────────────────────
 *
 * `scripts/` is covered by neither `pnpm typecheck` nor lint. Verify by hand after editing, from
 * the repo root:
 *
 *   npx tsc --noEmit --target ES2022 --module ESNext --moduleResolution bundler \
 *     --strict --noUncheckedIndexedAccess --skipLibCheck --esModuleInterop --types node \
 *     apps/api/scripts/backfill-company-country.ts
 */
import { parseArgs } from 'node:util';
import { db } from '@balo/db';
import { describeDatabaseHost } from '../src/services/meetings/venue-reprovision.js';
import {
  runCompanyCountryBackfill,
  type BackfillRow,
} from '../src/services/companies/backfill-company-country.js';

/**
 * drizzle's postgres-js driver exposes its client as `$client`; the `Database` type omits it.
 * postgres-js's client is the tagged-template FUNCTION `sql`, carrying `end` as a property, so
 * an object-only check never matches and the open pool keeps the process alive.
 */
function hasClosableClient(value: unknown): value is { $client: { end: () => Promise<void> } } {
  if (typeof value !== 'object' || value === null || !('$client' in value)) return false;
  const client = value.$client;
  return (
    (typeof client === 'function' || typeof client === 'object') &&
    client !== null &&
    'end' in client
  );
}

/** Closes the connection pool so the process can exit. */
async function closeDb(): Promise<void> {
  if (hasClosableClient(db)) {
    await db.$client.end();
  }
}

function describeRow(row: BackfillRow): string {
  switch (row.mode) {
    case 'dry_run':
      return `would set country ${row.countryCode}`;
    case 'applied':
      return `set country ${row.countryCode}`;
    case 'skipped':
      return `skipped (country already set), billing country ${row.countryCode}`;
    case 'failed':
      return `FAILED (billing country ${row.countryCode}): ${row.error}`;
  }
}

function printReport(rows: readonly BackfillRow[]): void {
  console.log(`Companies with no country and billing details: ${rows.length}`);
  for (const row of rows) {
    console.log(`  ${row.companyId}  ${describeRow(row)}`);
  }
  const counts = {
    applied: rows.filter((row) => row.mode === 'applied').length,
    skipped: rows.filter((row) => row.mode === 'skipped').length,
    failed: rows.filter((row) => row.mode === 'failed').length,
  };
  console.log(
    `Summary: ${counts.applied} applied, ${counts.skipped} skipped, ${counts.failed} failed`
  );
}

async function main(): Promise<void> {
  const { values } = parseArgs({ options: { apply: { type: 'boolean', default: false } } });

  const databaseUrl = process.env.DATABASE_URL;
  if (databaseUrl === undefined || databaseUrl.length === 0) {
    throw new Error('DATABASE_URL is not set');
  }

  try {
    console.log(`Database host: ${describeDatabaseHost(databaseUrl)}`);
    const apply = values.apply === true;
    const rows = await runCompanyCountryBackfill({ apply });
    printReport(rows);

    if (!apply) {
      console.log('\nDry run. Re-run with --apply to do the above.');
    }
    if (rows.some((row) => row.mode === 'failed')) {
      console.error('\nSome companies failed. Fix the cause and re-run: a re-run is idempotent.');
      process.exitCode = 1;
    }
  } finally {
    await closeDb();
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
