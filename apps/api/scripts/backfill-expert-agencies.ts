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
 * (never credentials) so the operator can confirm the target. A dry run then prints what
 * `--apply` would do, grouped by agency: who owns or provisions it, who joins, and whose payout
 * details win and whose are replaced. `--apply` prints one line per profile.
 *
 * Idempotent: a linked profile no longer needs linking, and a re-run first finishes any profile
 * an earlier run left half done (linked, but its payout details not adopted or its payout records
 * not stamped). A fully done profile matches neither pass. The exit code is 1 when any profile
 * failed.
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

type DryRunRow = Extract<BackfillRow, { mode: 'dry_run' }>;

function isDryRunRow(row: BackfillRow): row is DryRunRow {
  return row.mode === 'dry_run';
}

function describeRow(row: BackfillRow): string {
  switch (row.mode) {
    case 'dry_run':
      return `would ${row.resolution}`;
    case 'applied':
      return `${row.outcome} agency ${row.agencyId}, payout details: ${row.payoutDetails}, payout records stamped: ${row.payoutRecordsStamped}`;
    case 'failed':
      return `FAILED: ${row.error}`;
  }
}

/** Dry-run rows by agency key, in the order each agency first appears. */
function groupByAgency(rows: readonly DryRunRow[]): Map<string, DryRunRow[]> {
  const groups = new Map<string, DryRunRow[]>();
  for (const row of rows) {
    const group = groups.get(row.agencyKey) ?? [];
    group.push(row);
    groups.set(row.agencyKey, group);
  }
  return groups;
}

function agencyHeading(key: string, first: DryRunRow): string {
  const name = first.agencyName === null ? '' : ` "${first.agencyName}"`;
  if (key.startsWith('solo:')) return 'Solo agency of one';
  if (key.startsWith('domain:')) return `New agency for ${key}${name}`;
  return `Existing agency ${key}${name}`;
}

const ACTION_LABELS: Record<DryRunRow['resolution'], string> = {
  provision: 'provisions, as owner',
  solo: 'owns',
  join: 'joins',
  already_linked: 'already linked, finishing',
};

function describePayoutDetails(row: DryRunRow): string {
  switch (row.payoutDetails) {
    case 'adopted':
      return 'payout details adopted';
    case 'replaced':
      return `payout details win, replacing ${row.payoutDetailsAgainst ?? 'the current ones'}`;
    case 'superseded':
      return `payout details replaced by ${row.payoutDetailsAgainst ?? 'the current ones'}`;
    case 'none':
      return 'no legacy payout details';
  }
}

function describeDryRunRow(row: DryRunRow): string {
  const domain = row.domain === null ? '' : ` [${row.domain}]`;
  return `    ${row.expertProfileId}  ${row.applicationStatus}  ${ACTION_LABELS[row.resolution]}${domain}  ${describePayoutDetails(row)}`;
}

/** Whose payout details the agency keeps once the run is done. */
function keptPayoutDetails(group: readonly DryRunRow[]): string {
  const winner = [...group]
    .reverse()
    .find((row) => row.payoutDetails === 'adopted' || row.payoutDetails === 'replaced');
  if (winner !== undefined) return `profile ${winner.expertProfileId}`;
  const beaten = group.find((row) => row.payoutDetails === 'superseded');
  return beaten?.payoutDetailsAgainst ?? 'unchanged (none adopted)';
}

/** Provisioner and owners first, then joiners, then profiles being finished. */
const ACTION_ORDER: DryRunRow['resolution'][] = ['provision', 'solo', 'join', 'already_linked'];

function printAgencyGroup(key: string, group: readonly DryRunRow[]): void {
  const [first] = group;
  if (first === undefined) return;
  console.log(`  ${agencyHeading(key, first)}`);
  const ordered = [...group].sort(
    (a, b) => ACTION_ORDER.indexOf(a.resolution) - ACTION_ORDER.indexOf(b.resolution)
  );
  for (const row of ordered) {
    console.log(describeDryRunRow(row));
  }
  console.log(`    payout details kept: ${keptPayoutDetails(group)}`);
}

function printDryRun(rows: readonly DryRunRow[]): void {
  for (const [key, group] of groupByAgency(rows)) {
    printAgencyGroup(key, group);
  }
}

function printReport(rows: readonly BackfillRow[]): void {
  const finishing = rows.filter((row) => row.pass === 'finish').length;
  console.log(`Linked profiles left half done: ${finishing}`);
  console.log(`Profiles without an agency: ${rows.length - finishing}`);

  printDryRun(rows.filter(isDryRunRow));
  for (const row of rows.filter((candidate) => !isDryRunRow(candidate))) {
    console.log(
      `  ${row.pass}  ${row.expertProfileId}  ${row.applicationStatus}  ${describeRow(row)}`
    );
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
      console.log('\nDry run. Re-run with --apply to do the above.');
    }
    if (rows.some((row) => row.mode === 'failed')) {
      console.error(
        '\nSome profiles failed. Fix the cause and re-run: a re-run finishes any profile left half done.'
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
