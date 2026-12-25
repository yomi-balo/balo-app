import { ExtractError } from './contract';

const LANDING_VAR = 'MIGRATION_LANDING_DATABASE_URL';
const APP_VAR = 'DATABASE_URL';

function parsePostgresUrl(raw: string, name: string): URL {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new ExtractError(`${name} is not a valid URL`);
  }
  if (url.protocol !== 'postgres:' && url.protocol !== 'postgresql:') {
    throw new ExtractError(`${name} must be a postgres:// or postgresql:// URL`);
  }
  return url;
}

function safeDecode(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

/**
 * Host + database + username. The port is ignored (the session and transaction poolers reach the
 * same database); the username tells apart projects behind one shared pooler host.
 */
function identity(url: URL): string {
  const username = safeDecode(url.username);
  const database = safeDecode(url.pathname.slice(1)) || username;
  return [url.hostname.toLowerCase(), database, username].join('\u0000');
}

const POOLER_USER = /^postgres\.([a-z0-9]+)$/i;
const DIRECT_HOST = /^db\.([a-z0-9]+)\.supabase\.co$/i;

/**
 * The Supabase project a URL reaches: `postgres.<ref>` behind a pooler, or `db.<ref>.supabase.co`
 * direct. It matches a pooler URL to a direct URL for the same project, which `identity` cannot.
 */
export function projectRef(url: URL): string | undefined {
  const fromUser = POOLER_USER.exec(safeDecode(url.username))?.[1];
  const fromHost = DIRECT_HOST.exec(url.hostname)?.[1];
  return (fromUser ?? fromHost)?.toLowerCase();
}

function sameDatabase(landing: URL, app: URL): boolean {
  if (identity(landing) === identity(app)) return true;
  const landingRef = projectRef(landing);
  return landingRef !== undefined && landingRef === projectRef(app);
}

/** Returns the landing URL once it is proven not to be the application database. Never echoes a URL. */
export function assertLandingTarget(landingUrl?: string, appUrl?: string): string {
  if (landingUrl === undefined || landingUrl === '') {
    throw new ExtractError(`${LANDING_VAR} is required`);
  }
  const landing = parsePostgresUrl(landingUrl, LANDING_VAR);
  if (appUrl !== undefined && appUrl !== '') {
    const app = parsePostgresUrl(appUrl, APP_VAR);
    if (sameDatabase(landing, app)) {
      throw new ExtractError(`${LANDING_VAR} must not point at the ${APP_VAR} database`);
    }
  }
  return landingUrl;
}

/**
 * The Supabase project ref `DATABASE_URL` reaches, or `unknown` for a URL that names none (a
 * local database). Never echoes the URL.
 */
export function describeTargetRef(appUrl: string | undefined): string {
  if (appUrl === undefined || appUrl === '') throw new ExtractError(`${APP_VAR} is required`);
  return projectRef(parsePostgresUrl(appUrl, APP_VAR)) ?? 'unknown';
}

/** The Supabase project behind the deployed apps' database; a load is never applied to it. */
export const BALO_DEV_PROJECT_REF = 'xlzontjpdlfndlmmwvgx';

const POOLER_HOST = /^[a-z0-9-]+\.pooler\.supabase\.com$/i;

/**
 * The one Supabase project `url` reaches. It names exactly one host that is a Supabase host (a
 * direct `db.<ref>.supabase.co` or a `*.pooler.supabase.com` pooler), and when both the host and
 * the `postgres.<ref>` username carry a ref they agree. Anything else is refused rather than
 * guessed at, because this ref decides which database a load may write to.
 */
function applyProjectRef(url: URL): string | undefined {
  if (url.host.includes(',') || url.searchParams.has('host') || url.searchParams.has('hostaddr')) {
    throw new ExtractError(`${APP_VAR} must name exactly one host`);
  }
  const hostname = url.hostname.toLowerCase();
  const hostRef = DIRECT_HOST.exec(hostname)?.[1]?.toLowerCase();
  if (hostRef === undefined && !POOLER_HOST.test(hostname)) {
    throw new ExtractError(`${APP_VAR} is not a Supabase host, so it cannot be applied to`);
  }
  const userRef = POOLER_USER.exec(safeDecode(url.username))?.[1]?.toLowerCase();
  if (hostRef !== undefined && userRef !== undefined && hostRef !== userRef) {
    throw new ExtractError(`${APP_VAR} names different projects in its host and its user`);
  }
  return hostRef ?? userRef;
}

/**
 * Proves `--target-ref` names the project `DATABASE_URL` reaches, and that it is not balo-dev.
 * Only a single Supabase host (direct or pooler) whose project ref is consistent can be applied
 * to: a localhost URL, an unknown host or a multi-host list is refused. Never echoes a URL.
 */
export function assertApplyTarget(targetRef: string, appUrl: string | undefined): void {
  if (appUrl === undefined || appUrl === '') {
    throw new ExtractError(`${APP_VAR} is required to apply`);
  }
  const ref = applyProjectRef(parsePostgresUrl(appUrl, APP_VAR));
  if (ref === undefined) {
    throw new ExtractError(
      `${APP_VAR} does not name a Supabase project, so it cannot be applied to`
    );
  }
  if (ref !== targetRef.trim().toLowerCase()) {
    throw new ExtractError(`--target-ref does not match the project in ${APP_VAR}`);
  }
  if (ref === BALO_DEV_PROJECT_REF) {
    throw new ExtractError('Applying to the balo-dev project is refused');
  }
}

export type WorkosEnvironment = 'live' | 'test';

const WORKOS_KEY_PREFIX: Record<WorkosEnvironment, string> = {
  live: 'sk_live_',
  test: 'sk_test_',
};

/**
 * Proves the WorkOS key is the environment's key the operator named, so a production load can
 * never run with a staging key or the other way round. Never echoes the key.
 */
export function assertWorkosKeyEnvironment(apiKey: string, expected: WorkosEnvironment): void {
  if (!apiKey.startsWith(WORKOS_KEY_PREFIX[expected])) {
    throw new ExtractError(`WORKOS_API_KEY is not a ${expected} key`);
  }
}
