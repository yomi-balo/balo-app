/**
 * BAL-704 (ADR-1065) — ONE-OFF BACKFILL of the two listing flags, `expert_profiles.searchable`
 * and `expert_profiles.bookable`, for every expert profile. **MANUAL. NOT IN CI.** Never run by a
 * deploy, a job or a test.
 *
 * `searchable` now means profile + rate, and `bookable` means searchable + calendar + weekly
 * schedule + verified mobile. Migration 0143 seeds `bookable` from the old `searchable`; this
 * script reconciles everyone against the real rule through the same seam every other reconcile
 * path uses, so an expert the old rule hid (a missing calendar, say) becomes searchable.
 *
 * It publishes NO notifications and appends the usual audit row for each `searchable` flip, with
 * source `listing_flags_backfill`.
 *
 * DB only: it needs `DATABASE_URL` and nothing else. DRY RUN BY DEFAULT: without `--apply` it
 * reads and derives, and writes nothing. It prints the database HOST (never credentials) so the
 * operator can confirm the target, then a summary of how many experts gain or lose each flag.
 * The exit code is 1 when any profile failed; a re-run reconciles only what is still off.
 *
 * ── HOW TO RUN ──────────────────────────────────────────────────────────────────────────
 *
 *   `DATABASE_URL` must be the TARGET environment's database (the one the deployed API uses),
 *   kept in a git-ignored env file and loaded with dotenv, never typed on the command line and
 *   never `apps/api/.env.local`:
 *
 *   pnpm --filter api exec dotenv -e <target-env-file> -- tsx scripts/backfill-expert-listing-flags.ts
 *   pnpm --filter api exec dotenv -e <target-env-file> -- tsx scripts/backfill-expert-listing-flags.ts --apply
 *
 * ── ⚠ THIS FILE IS OUTSIDE THE APP'S TYPECHECK AND LINT SCOPE ───────────────────────────
 *
 * `scripts/` is covered by neither `pnpm typecheck` nor lint. Verify by hand after editing, from
 * the repo root:
 *
 *   npx tsc --noEmit --target ES2022 --module ESNext --moduleResolution bundler \
 *     --strict --noUncheckedIndexedAccess --skipLibCheck --esModuleInterop --types node \
 *     apps/api/scripts/backfill-expert-listing-flags.ts
 */
import { parseArgs } from 'node:util';
import { db } from '@balo/db';
import { describeDatabaseHost } from '../src/services/meetings/venue-reprovision.js';
import {
  runListingFlagsBackfill,
  type ListingFlagsBackfillRow,
} from '../src/services/experts/backfill-listing-flags.js';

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

type DeltaRow = Exclude<ListingFlagsBackfillRow, { mode: 'failed' }>;

function isDeltaRow(row: ListingFlagsBackfillRow): row is DeltaRow {
  return row.mode !== 'failed';
}

interface FlagTally {
  gained: number;
  lost: number;
}

function tally(rows: readonly DeltaRow[], pick: (row: DeltaRow) => [boolean, boolean]): FlagTally {
  const result: FlagTally = { gained: 0, lost: 0 };
  for (const row of rows) {
    const [current, target] = pick(row);
    if (!current && target) result.gained += 1;
    if (current && !target) result.lost += 1;
  }
  return result;
}

function describeDelta(row: DeltaRow): string {
  const searchable = `searchable ${row.currentSearchable} -> ${row.targetSearchable}`;
  const bookable = `bookable ${row.currentBookable} -> ${row.targetBookable}`;
  return `${searchable}, ${bookable}`;
}

function isMoving(row: DeltaRow): boolean {
  return (
    row.currentSearchable !== row.targetSearchable || row.currentBookable !== row.targetBookable
  );
}

function printReport(rows: readonly ListingFlagsBackfillRow[]): void {
  const deltas = rows.filter(isDeltaRow);
  const searchable = tally(deltas, (row) => [row.currentSearchable, row.targetSearchable]);
  const bookable = tally(deltas, (row) => [row.currentBookable, row.targetBookable]);

  console.log(`Expert profiles: ${rows.length}`);
  console.log(`Searchable: ${searchable.gained} gained, ${searchable.lost} lost`);
  console.log(`Bookable: ${bookable.gained} gained, ${bookable.lost} lost`);

  for (const row of rows) {
    if (row.mode === 'failed') {
      console.log(`  ${row.expertProfileId}  FAILED: ${row.error}`);
    } else if (isMoving(row)) {
      console.log(`  ${row.expertProfileId}  ${describeDelta(row)}`);
    }
  }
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
    const { rows, failed } = await runListingFlagsBackfill({ apply });
    printReport(rows);

    if (!apply) {
      console.log('\nDry run. Re-run with --apply to do the above.');
    }
    if (failed > 0) {
      console.error(`\n${failed} profile(s) failed. Fix the cause and re-run.`);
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
