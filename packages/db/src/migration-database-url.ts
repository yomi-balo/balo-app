/**
 * The connection string drizzle-kit connects with (`drizzle.config.ts`): `MIGRATION_DATABASE_URL`,
 * else `DATABASE_URL` — never Supabase's transaction pooler, and for `migrate` and `push` never a
 * remote database that was not named explicitly.
 *
 * drizzle-kit builds its own postgres-js client (`postgres(url, { max: 1 })`), so `prepare` stays
 * at its default `true` and `COMMIT` goes out as a named prepared statement. Through the
 * transaction pooler, a named `COMMIT` in a socket's second transaction is the path `client.ts`
 * documents as rolling back silently. Today's migrator opens one transaction per run, so it never
 * gets there, but nothing pins that: a drizzle-kit or drizzle-orm upgrade that commits per
 * migration would lose migrations while the step still exits 0. Supabase also recommends a direct
 * or session-pooler connection for DDL. So the deployed API keeps `DATABASE_URL` on the
 * transaction pooler (:6543), and migrations get their own URL: the session pooler (the shared
 * `*.pooler.supabase.com` host on port 5432) or a direct connection.
 *
 * Port 6543 is transaction-only on both Supabase poolers (shared Supavisor and dedicated
 * PgBouncer), so the port postgres-js will use (the URL's, else `PGPORT`) identifies it.
 * drizzle-kit loads the config for every command, so `push`, `studio` and `generate` refuse a
 * :6543 URL too.
 *
 * `migrate` and `push` write schema, and Railway's pre-deploy owns the deployed database's
 * migrations. drizzle-kit loads `<cwd>/.env` by itself, and a developer's `packages/db/.env`
 * points `DATABASE_URL` at balo-dev, so a bare `pnpm db:migrate` on a branch would apply unmerged
 * migrations there. So:
 *
 * - `push` runs only against a local database (`localhost` or `127.0.0.1`: CI, or Docker with its
 *   port published there), whichever variable supplies the URL. It has no remote use: it leaves
 *   schema the migration tracker doesn't know about.
 * - `migrate` falls back to `DATABASE_URL` only for a local database. A remote database must be
 *   named in `MIGRATION_DATABASE_URL`, which Railway sets and which is the explicit override for
 *   a hotfix run from a checkout of main only. That override has to come from the command line:
 *   drizzle-kit loads `.env` before the config runs, so a `MIGRATION_DATABASE_URL` kept in
 *   `packages/db/.env` would make every bare `pnpm db:migrate` reach that database again.
 *   `drizzle.config.ts` reports whether `<cwd>/.env` defines it, and a remote one is then refused.
 *   Railway builds from git, where `.env` is ignored, so the pre-deploy step never has one.
 *
 * Returns `undefined` when neither variable is set, so `db:generate` keeps working without a
 * database. Errors never include the URL: it carries the password, and the pre-deploy log is
 * readable by everyone on the Railway project.
 *
 * drizzle-kit compiles this module to CommonJS when it loads `drizzle.config.ts`, so it must not
 * use top-level `await` or `import.meta`. Vitest loads it as ESM and would not notice.
 */

const TRANSACTION_POOLER_PORT = '6543';

const URL_VARIABLES = ['MIGRATION_DATABASE_URL', 'DATABASE_URL'] as const;

// Matched by name: drizzle-kit also accepts `--config <path>` BEFORE the command, so "the first
// non-flag argument" would read the config path as the command.
const DRIZZLE_KIT_COMMANDS: ReadonlySet<string> = new Set([
  'generate',
  'migrate',
  'push',
  'pull',
  'introspect',
  'studio',
  'check',
  'up',
  'drop',
  'export',
]);

// No `[::1]`: drizzle-kit's postgres-js driver can't connect to a bracketed IPv6 host.
const LOCAL_HOSTS: ReadonlySet<string> = new Set(['localhost', '127.0.0.1']);

// A seed target may also be IPv6 loopback (postgres-js, unlike drizzle-kit, parses a bracketed host).
const LOCAL_SEED_HOSTS: ReadonlySet<string> = new Set([...LOCAL_HOSTS, '[::1]']);

// The authority of a connection string: everything between `scheme://` and the path, query or hash.
const URL_AUTHORITY = /^[a-z][a-z0-9+.-]*:\/\/([^/?#]*)/i;

// A line assigning MIGRATION_DATABASE_URL in dotenv syntax, optionally `export`-prefixed.
const DOTENV_MIGRATION_URL_LINE = /^[ \t]*(?:export[ \t]+)?MIGRATION_DATABASE_URL[ \t]*=/m;

type UrlVariable = (typeof URL_VARIABLES)[number];

export interface MigrationUrlContext {
  /** `process.argv` of the drizzle-kit process, which carries the command (`migrate`, …). */
  readonly argv?: readonly string[];
  /** Whether the `.env` drizzle-kit loaded (`<cwd>/.env`) assigns `MIGRATION_DATABASE_URL`. */
  readonly dotEnvDefinesMigrationUrl?: boolean;
}

export function resolveMigrationDatabaseUrl(
  env: Readonly<Record<string, string | undefined>>,
  { argv = [], dotEnvDefinesMigrationUrl = false }: MigrationUrlContext = {}
): string | undefined {
  const command = argv.slice(2).find((arg) => DRIZZLE_KIT_COMMANDS.has(arg));
  for (const name of URL_VARIABLES) {
    const url = env[name]?.trim();
    if (url) {
      return checkMigrationUrl(name, url, env.PGPORT?.trim(), command, dotEnvDefinesMigrationUrl);
    }
  }
  return undefined;
}

/** Whether dotenv text assigns `MIGRATION_DATABASE_URL`. */
export function dotEnvDefinesMigrationUrl(dotEnvText: string): boolean {
  return DOTENV_MIGRATION_URL_LINE.test(dotEnvText);
}

/**
 * Whether a connection string targets this machine (`localhost`, `127.0.0.1` or `[::1]`).
 * Unparseable input is `false`, and the parser's error is dropped: it carries the input, password
 * included. An authority with a `,` or a second `@` is also `false`: postgres-js splits on the
 * first `@` and on commas (multi-host), so it can connect to a host `URL` doesn't report.
 */
export function isLocalDatabaseUrl(url: string): boolean {
  const authority = URL_AUTHORITY.exec(url.trim())?.[1];
  if (authority === undefined || authority.includes(',') || authority.split('@').length > 2) {
    return false;
  }
  try {
    return LOCAL_SEED_HOSTS.has(new URL(url.trim()).hostname.toLowerCase());
  } catch {
    return false;
  }
}

function checkMigrationUrl(
  name: UrlVariable,
  url: string,
  pgPort: string | undefined,
  command: string | undefined,
  migrationUrlFromDotEnv: boolean
): string {
  let port: string;
  let hostname: string;
  try {
    ({ port, hostname } = new URL(url));
  } catch {
    // Not rethrown: the URL parser's error carries the input, password included.
    throw new Error(`${name} is not a valid connection URL, so drizzle-kit will not use it.`);
  }
  // postgres-js falls back to PGPORT when the URL names no port.
  if ((port || pgPort) === TRANSACTION_POOLER_PORT) {
    throw new Error(
      `${name} points at Supabase's transaction pooler (:${TRANSACTION_POOLER_PORT}), which drizzle-kit ` +
        'must not migrate through. Set MIGRATION_DATABASE_URL to the session pooler (the shared ' +
        '*.pooler.supabase.com host on port 5432) or a direct connection. Why: ' +
        'packages/db/src/migration-database-url.ts.'
    );
  }
  // WHATWG URL leaves a postgresql: hostname's case alone.
  const isLocal = LOCAL_HOSTS.has(hostname.toLowerCase());
  if (command === 'push' && !isLocal) {
    throw new Error(
      `drizzle-kit push runs only against a local database (localhost or 127.0.0.1), and ${name} ` +
        "is not one. push leaves schema the migration tracker doesn't know about, and the next " +
        "deploy's migrate fails on it. Why: packages/db/src/migration-database-url.ts."
    );
  }
  if (command === 'migrate' && !isLocal && name === 'DATABASE_URL') {
    throw new Error(MIGRATE_FALLBACK_REFUSAL);
  }
  if (command === 'migrate' && !isLocal && migrationUrlFromDotEnv) {
    throw new Error(MIGRATE_DOTENV_REFUSAL);
  }
  return url;
}

const MIGRATE_FALLBACK_REFUSAL =
  'drizzle-kit migrate falls back to DATABASE_URL only for a local database (localhost or ' +
  '127.0.0.1), and this one is not. Railway applies merged migrations on deploy. Run db:migrate ' +
  "yourself only against a local database, and never apply a branch's migrations to balo-dev. " +
  'Only for a hotfix from a checkout of main, name the remote database in MIGRATION_DATABASE_URL ' +
  'on the command line. Why: packages/db/src/migration-database-url.ts.';

const MIGRATE_DOTENV_REFUSAL =
  'MIGRATION_DATABASE_URL is assigned in .env, which drizzle-kit loads by itself, so every bare ' +
  'db:migrate would reach that remote database. Remove it from .env; for a hotfix from a ' +
  'checkout of main, pass it on the command line instead. Why: ' +
  'packages/db/src/migration-database-url.ts.';
