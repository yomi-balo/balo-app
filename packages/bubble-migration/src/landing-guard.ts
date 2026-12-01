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
function projectRef(url: URL): string | undefined {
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
