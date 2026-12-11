/**
 * BAL-688 (ADR-1034) — ONE-OFF BACKFILL of expert profiles that have no agency. **MANUAL. NOT IN
 * CI.** Never run by a deploy, a job or a test.
 *
 * Every expert belongs to an agency, and payout details belong to it. This links each profile
 * still without one (application status submitted, under_review or approved) exactly as the
 * application wizard would: join the agency that owns the email's domain, provision one for an
 * unowned corporate domain, or provision an agency of one. Then it moves any payout details the
 * profile entered before agencies owned them onto that agency (or retires them, when the agency
 * already has live details), and stamps the profile's payout records that have no payee and no
 * engagement with the new agency (a record backed by an engagement keeps its pin, NULL or not).
 *
 * It publishes NO notifications: no join notice, no provision notice. The experts did nothing, so
 * their new agency's admins are not told.
 *
 * DB only: it needs `DATABASE_URL` and nothing else. DRY RUN BY DEFAULT: without `--apply` it
 * reads and resolves, and writes nothing. It prints the database HOST and Supabase PROJECT REF
 * (never credentials) so the operator can confirm the target, then one line per profile.
 * Idempotent: a linked profile no longer matches, so a re-run only picks up what is left. The
 * exit code is 1 when any profile failed.
 *
 * ── HOW TO RUN ──────────────────────────────────────────────────────────────────────────
 *
 *   `DATABASE_URL` must be the TARGET environment's database (the one the deployed API uses),
 *   kept in a git-ignored env file and loaded with dotenv, never typed on the command line and
 *   never `apps/api/.env.local`:
 *
 *   pnpm --filter api exec dotenv -e <target-env-file> -- tsx scripts/backfill-expert-agencies.ts
 *   pnpm --filter api exec dotenv -e <target-env-file> -- tsx scripts/backfill-expert-agencies.ts --apply
 *
 * ── ⚠ THIS FILE IS OUTSIDE THE APP'S TYPECHECK AND LINT SCOPE ───────────────────────────
 *
 * `scripts/` is covered by neither `pnpm typecheck` nor lint. Verify by hand after editing, from
 * the repo root:
 *
 *   npx tsc --noEmit --target ES2022 --module ESNext --moduleResolution bundler \
 *     --strict --noUncheckedIndexedAccess --skipLibCheck --esModuleInterop --types node \
 *     apps/api/scripts/backfill-expert-agencies.ts
 */
import { parseArgs } from 'node:util';
import { db } from '@balo/db';
import { describeDatabaseHost } from '../src/services/meetings/venue-reprovision.js';
import {
  runExpertAgencyBackfill,
  type BackfillRow,
} from '../src/services/experts/backfill-expert-agencies.js';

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
      return `would resolve: ${row.resolution}`;
    case 'applied':
      return `${row.outcome} agency ${row.agencyId}, payout details: ${row.payoutDetails}, payout records stamped: ${row.payoutRecordsStamped}`;
    case 'failed':
      return `FAILED: ${row.error}`;
  }
}

function printReport(rows: readonly BackfillRow[]): void {
  console.log(`Profiles without an agency: ${rows.length}`);
  for (const row of rows) {
    console.log(`  ${row.expertProfileId}  ${row.applicationStatus}  ${describeRow(row)}`);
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
    const rows = await runExpertAgencyBackfill({ apply });
    printReport(rows);

    if (!apply) {
      console.log('\nDry run. Re-run with --apply to link these profiles.');
    }
    if (rows.some((row) => row.mode === 'failed')) {
      console.error(
        '\nSome profiles failed. Fix the cause and re-run: linked profiles are skipped.'
      );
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
