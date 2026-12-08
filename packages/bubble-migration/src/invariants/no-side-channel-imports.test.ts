import { readFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const SRC_DIR = fileURLToPath(new URL('..', import.meta.url));
const PACKAGE_JSON = fileURLToPath(new URL('../../package.json', import.meta.url));
const SELF = fileURLToPath(import.meta.url);

/** The extraction must never publish an event, enqueue a job, send mail or track analytics. */
const BANNED_PACKAGES = [
  '@balo/analytics',
  'posthog-node',
  'posthog-js',
  'bullmq',
  '@getbrevo/brevo',
  '@balo/api',
] as const;

/** From `@balo/shared` only these pure entry points are allowed (and their relative imports are followed transitively); logging and the rest are not. */
const SHARED_PACKAGE = '@balo/shared';
const ALLOWED_SHARED_SUBPATHS: ReadonlySet<string> = new Set([
  '@balo/shared/async',
  '@balo/shared/rich-text',
  '@balo/shared/project-requests',
  '@balo/shared/reviews',
  '@balo/shared/experts',
  '@balo/shared/timezone',
  '@balo/shared/domains',
]);
const SHARED_SRC_DIR = fileURLToPath(new URL('../../../shared/src/', import.meta.url));

function isBannedSharedSpecifier(specifier: string): boolean {
  const reachesShared = specifier === SHARED_PACKAGE || specifier.startsWith(`${SHARED_PACKAGE}/`);
  return reachesShared && !ALLOWED_SHARED_SUBPATHS.has(specifier);
}

const SPECIFIER_PATTERNS = [
  /\bfrom\s*(['"])([^'"\n]+)\1/g,
  /\bimport\s*(['"])([^'"\n]+)\1/g,
  /\bimport\s*\(\s*(['"])([^'"\n]+)\1/g,
  /\brequire\s*\(\s*(['"])([^'"\n]+)\1/g,
];

function isBannedSpecifier(specifier: string): boolean {
  const matchesPackage = BANNED_PACKAGES.some(
    (name) => specifier === name || specifier.startsWith(`${name}/`)
  );
  return (
    matchesPackage ||
    isBannedSharedSpecifier(specifier) ||
    specifier.includes('apps/api') ||
    specifier.toLowerCase().includes('notification')
  );
}

/** Static `import`/`export … from`, `import()` and `require()` specifiers that reach a banned module. */
export function findBannedImports(source: string): string[] {
  const banned: string[] = [];
  for (const pattern of SPECIFIER_PATTERNS) {
    for (const match of source.matchAll(pattern)) {
      const specifier = match[2];
      if (specifier !== undefined && isBannedSpecifier(specifier)) banned.push(specifier);
    }
  }
  return banned;
}

type ReadSource = (file: string) => Promise<string | undefined>;

async function readIfPresent(file: string): Promise<string | undefined> {
  try {
    return await readFile(file, 'utf8');
  } catch {
    return undefined;
  }
}

function specifiersOf(source: string): string[] {
  return SPECIFIER_PATTERNS.flatMap((pattern) =>
    [...source.matchAll(pattern)].flatMap((match) => (match[2] === undefined ? [] : [match[2]]))
  );
}

/** `.ts`, `.tsx`, a folder index, and a `.js` specifier mapped to its `.ts` source. */
async function resolveRelative(target: string, read: ReadSource): Promise<string | undefined> {
  const base = target.endsWith('.js') ? target.slice(0, -'.js'.length) : target;
  const candidates = [
    `${base}.ts`,
    `${base}.tsx`,
    path.join(target, 'index.ts'),
    path.join(target, 'index.tsx'),
  ];
  for (const candidate of candidates) {
    if ((await read(candidate)) !== undefined) return candidate;
  }
  return undefined;
}

/**
 * Follows the relative imports reachable from an allowed shared entry file. A module path that
 * names a notification module, or any non-relative package import, is an offence: the entry
 * point would drag a send path (or a dependency) into this package.
 */
export async function findTransitiveOffences(
  entry: string,
  read: ReadSource = readIfPresent
): Promise<string[]> {
  const offences: string[] = [];
  const seen = new Set<string>();
  const queue = [entry];
  while (queue.length > 0) {
    const file = queue.shift();
    if (file === undefined || seen.has(file)) continue;
    seen.add(file);
    const segments = path.relative(path.dirname(entry), file).split(path.sep);
    if (segments.some((segment) => segment.toLowerCase().includes('notification'))) {
      offences.push(`${path.basename(file)} in a notification module`);
    }
    const source = await read(file);
    if (source === undefined) continue;
    for (const specifier of specifiersOf(source)) {
      if (!specifier.startsWith('.')) {
        offences.push(`${path.basename(file)}: ${specifier}`);
        continue;
      }
      const resolved = await resolveRelative(path.resolve(path.dirname(file), specifier), read);
      if (resolved === undefined) {
        offences.push(`${path.basename(file)}: cannot resolve ${specifier}`);
        continue;
      }
      queue.push(resolved);
    }
  }
  return offences;
}

const DB_PACKAGE = '@balo/db';
const DB_STATIC_SPECIFIER = /\bfrom\s*(['"])(@balo\/db(?:\/[^'"\n]*)?)\1/g;
const DB_DYNAMIC_SPECIFIER = /\bimport\s*\(\s*(['"])(@balo\/db(?:\/[^'"\n]*)?)\1/g;

function importedNames(braced: string): string[] {
  const names: string[] = [];
  for (const part of braced.split(',')) {
    const tokens = part.split(/\s/).filter((token) => token !== '');
    const [first, second] = tokens;
    const name = first === 'type' && second !== undefined ? second : first;
    if (name !== undefined) names.push(name);
  }
  return names;
}

/** The text inside the braces that end `text`, or undefined when it does not end in a brace group. */
function bracesBefore(text: string): string | undefined {
  const closing = text.trimEnd();
  if (!closing.endsWith('}')) return undefined;
  const open = closing.lastIndexOf('{');
  return open === -1 ? undefined : closing.slice(open + 1, -1);
}

/**
 * `@balo/db` re-exports the notification repositories, so a loader may import it only by name and
 * never a name that mentions notifications. A namespace, default or un-destructured dynamic import
 * could reach them through a property, so those are offences too.
 */
export function findDbNotificationImports(source: string): string[] {
  const offences: string[] = [];
  const named: string[] = [];
  for (const match of source.matchAll(DB_STATIC_SPECIFIER)) {
    const importStart = source.lastIndexOf('import', match.index);
    const braced =
      importStart === -1 ? undefined : bracesBefore(source.slice(importStart, match.index));
    if (braced === undefined) offences.push(`${DB_PACKAGE}: non-named import`);
    else named.push(...importedNames(braced));
  }
  for (const match of source.matchAll(DB_DYNAMIC_SPECIFIER)) {
    const before = source.slice(0, match.index).trimEnd();
    const awaited = before.endsWith('await') ? before.slice(0, -'await'.length).trimEnd() : '';
    const braced = awaited.endsWith('=') ? bracesBefore(awaited.slice(0, -1)) : undefined;
    if (braced === undefined) offences.push(`${DB_PACKAGE}: dynamic import without named bindings`);
    else named.push(...importedNames(braced));
  }
  return [...offences, ...named.filter((name) => name.toLowerCase().includes('notification'))];
}

const WORKOS_PACKAGE = '@workos-inc/node';
const WORKOS_ENTRY = path.join(SRC_DIR, 'accounts', 'workos-users.ts');
/** The `userManagement` methods `workos-users.ts` may call: read a user, create one, update one. */
const ALLOWED_WORKOS_METHODS: readonly string[] = [
  'createUser',
  'getUser',
  'listUsers',
  'updateUser',
];
const ALLOWED_WORKOS_CLIENT_MEMBERS: ReadonlySet<string> = new Set(['userManagement']);

/** Files whose imports reach the WorkOS SDK. */
export function importsWorkos(source: string): boolean {
  return specifiersOf(source).some(
    (specifier) => specifier === WORKOS_PACKAGE || specifier.startsWith(`${WORKOS_PACKAGE}/`)
  );
}

const WORKOS_METHOD_ACCESS = /\b(?:sdk|userManagement)\.(\w+)/g;
const WORKOS_CLIENT_ACCESS = /\b(?:client|workos)\.(\w+)/g;
const WORKOS_BRACKET_ACCESS = /\b(?:sdk|userManagement|client|workos)\[\s*['"](\w+)['"]\s*\]/g;
const WORKOS_PICK_TYPE = /Pick<\s*WorkOS\['userManagement'\],([^<>]+)>/g;
const QUOTED_NAME = /'(\w+)'/g;

/**
 * Every `userManagement` method a source file reaches (`sdk.x`, `userManagement.x`, `sdk['x']` and
 * the keys of a `Pick<WorkOS['userManagement'], …>`) and every member it reads off the client
 * (`client.x`, `workos.x`) other than methods. Names, not calls: an allow-list needs the full set.
 */
export function findWorkosMemberAccesses(source: string): { methods: string[]; members: string[] } {
  const methods = [...source.matchAll(WORKOS_METHOD_ACCESS)].map((match) => match[1] ?? '');
  const members = [...source.matchAll(WORKOS_CLIENT_ACCESS)].map((match) => match[1] ?? '');
  for (const match of source.matchAll(WORKOS_BRACKET_ACCESS)) {
    const name = match[1] ?? '';
    (ALLOWED_WORKOS_CLIENT_MEMBERS.has(name) ? members : methods).push(name);
  }
  for (const pick of source.matchAll(WORKOS_PICK_TYPE)) {
    for (const quoted of (pick[1] ?? '').matchAll(QUOTED_NAME)) methods.push(quoted[1] ?? '');
  }
  return { methods, members };
}

/** Accesses outside the allow-list: any other `userManagement` method, or any other client member. */
export function findDisallowedWorkosAccess(source: string): string[] {
  const { methods, members } = findWorkosMemberAccesses(source);
  return [
    ...methods.filter((name) => !ALLOWED_WORKOS_METHODS.includes(name)),
    ...members.filter((name) => !ALLOWED_WORKOS_CLIENT_MEMBERS.has(name)),
  ];
}

async function listSourceFiles(): Promise<string[]> {
  const entries = await readdir(SRC_DIR, { recursive: true });
  return entries
    .filter((entry) => entry.endsWith('.ts'))
    .map((entry) => path.join(SRC_DIR, entry))
    .filter((file) => file !== SELF);
}

describe('findBannedImports (positive controls)', () => {
  it('flags the analytics server entry point', () => {
    expect(findBannedImports(`import { trackServer } from '@balo/analytics/server';`)).toEqual([
      '@balo/analytics/server',
    ]);
  });

  it('flags a relative path into apps/api notifications', () => {
    const source = `import { publish } from '../../apps/api/src/notifications/publisher';`;
    expect(findBannedImports(source)).toEqual(['../../apps/api/src/notifications/publisher']);
  });

  it.each([
    [`import { log } from '@balo/shared/logging';`, '@balo/shared/logging'],
    [`import { x } from '@balo/shared';`, '@balo/shared'],
    [`import { x } from '@balo/shared/authz';`, '@balo/shared/authz'],
    [`import { x } from '@balo/shared/notifications';`, '@balo/shared/notifications'],
  ])('flags %s', (source, specifier) => {
    expect(findBannedImports(source)).toEqual([specifier]);
  });

  it.each([
    `export { Queue } from 'bullmq';`,
    `const posthog = await import('posthog-node');`,
    `const brevo = require('@getbrevo/brevo');`,
    `import 'posthog-js';`,
    `import { x } from "@balo/api";`,
  ])('flags %s', (source) => {
    expect(findBannedImports(source)).toHaveLength(1);
  });

  it('allows the modules the extraction does use', () => {
    const source = [
      `import postgres from 'postgres';`,
      `import { mapWithConcurrency } from '@balo/shared/async';`,
      `import { normalizeLinkUrl } from '@balo/shared/rich-text';`,
      `import { clauseMentionsAmount } from '@balo/shared/project-requests';`,
      `import { bubbleMigrationAccountsRepository } from '@balo/db';`,
      `import { canonicalTimezone } from '@balo/shared/timezone';`,
      `import { normalizeDomain } from '@balo/shared/domains';`,
      `import { x } from './extract';`,
    ].join('\n');
    expect(findBannedImports(source)).toEqual([]);
  });
});

describe('findDbNotificationImports (positive controls)', () => {
  it.each([
    `import { notificationEventsRepository } from '@balo/db';`,
    `import type { NotificationRow } from '@balo/db';`,
    `import { x, notificationRulesRepository as r } from '@balo/db/repositories';`,
    `const { closeDb, notificationsRepository } = await import('@balo/db');`,
  ])('flags %s', (source) => {
    expect(findDbNotificationImports(source)).toHaveLength(1);
  });

  it.each([
    `import * as db from '@balo/db';`,
    `import db from '@balo/db';`,
    `const db = await import('@balo/db');`,
  ])('flags the un-named import %s', (source) => {
    expect(findDbNotificationImports(source)).toHaveLength(1);
  });

  it('allows named imports that do not mention notifications', () => {
    expect(
      findDbNotificationImports(
        [
          `import type { Database } from '@balo/db';`,
          `import { bubbleMigrationAccountsRepository, closeDb } from '@balo/db';`,
          `const { bubbleMigrationAccountsRepository: repo } = await import('@balo/db');`,
          `import { x } from './notification-free';`,
        ].join('\n')
      )
    ).toEqual([]);
  });
});

describe('WorkOS usage helpers (positive controls)', () => {
  it('detects an import of the SDK and its subpaths', () => {
    expect(importsWorkos(`import { WorkOS } from '@workos-inc/node';`)).toBe(true);
    expect(importsWorkos(`const m = await import('@workos-inc/node');`)).toBe(true);
    expect(importsWorkos(`import x from './workos-users';`)).toBe(false);
  });

  it('allows exactly the calls the loader makes', () => {
    const source = [
      `const page = await sdk.listUsers({ email });`,
      `await sdk.getUser(id); await sdk.createUser(input); await sdk.updateUser(input);`,
      `const client = new WorkOSClient(apiKey);`,
      `createWorkosUsersFrom(client.userManagement, clock);`,
      `type S = Pick<WorkOS['userManagement'], 'listUsers' | 'getUser'>;`,
    ].join('\n');
    expect(findDisallowedWorkosAccess(source)).toEqual([]);
  });

  it.each([
    [`await sdk.sendInvitation(x);`, 'sendInvitation'],
    [`await sdk.sendMagicAuthCode(x);`, 'sendMagicAuthCode'],
    [`await sdk.deleteUser(id);`, 'deleteUser'],
    [`await client.userManagement.createMagicAuth(x);`, 'createMagicAuth'],
    [`await sdk['resetPassword'](x);`, 'resetPassword'],
    [`await client.organizations.listOrganizations();`, 'organizations'],
    [`await workos.sso.getConnection(id);`, 'sso'],
    [
      `type S = Pick<WorkOS['userManagement'], 'getUser' | 'sendVerificationEmail'>;`,
      'sendVerificationEmail',
    ],
  ])('flags %s', (source, name) => {
    expect(findDisallowedWorkosAccess(source)).toEqual([name]);
  });
});

describe('findTransitiveOffences', () => {
  const files: Record<string, string> = {
    '/s/clean/index.ts': `export * from './leaf';`,
    '/s/clean/leaf.ts': `export const x = 1;`,
    '/s/viaNote/index.ts': `export { y } from '../notifications';`,
    '/s/notifications/index.ts': `export const y = 1;`,
    '/s/viaFile/index.ts': `export * from './notification-text';`,
    '/s/viaFile/notification-text.ts': `export const w = 1;`,
    '/s/viaJs/index.ts': `export * from './leaf.js';`,
    '/s/viaJs/leaf.ts': `export const j = 1;`,
    '/s/viaTsx/index.ts': `export * from './view';`,
    '/s/viaTsx/view.tsx': `export const v = 1;`,
    '/s/lost/index.ts': `export * from './missing';`,
    '/s/viaPkg/index.ts': `import { z } from './mid';`,
    '/s/viaPkg/mid.ts': `import zod from 'zod';`,
  };
  const read: ReadSource = async (file) => files[file];

  it('passes a clean entry point', async () => {
    expect(await findTransitiveOffences('/s/clean/index.ts', read)).toEqual([]);
  });

  it('flags a transitive hop into a notification module', async () => {
    expect(await findTransitiveOffences('/s/viaNote/index.ts', read)).toHaveLength(1);
  });

  it('flags a notification-named file inside an otherwise allowed folder', async () => {
    expect(await findTransitiveOffences('/s/viaFile/index.ts', read)).toHaveLength(1);
  });

  it.each(['/s/viaJs/index.ts', '/s/viaTsx/index.ts'])(
    'resolves the imports of %s',
    async (entry) => {
      expect(await findTransitiveOffences(entry, read)).toEqual([]);
    }
  );

  it('fails closed on a relative import it cannot resolve', async () => {
    expect(await findTransitiveOffences('/s/lost/index.ts', read)).toEqual([
      'index.ts: cannot resolve ./missing',
    ]);
  });

  it('flags a non-relative package import reached transitively', async () => {
    expect(await findTransitiveOffences('/s/viaPkg/index.ts', read)).toEqual(['mid.ts: zod']);
  });

  it.each([...ALLOWED_SHARED_SUBPATHS])('reaches nothing banned from %s', async (subpath) => {
    const dir = subpath.slice(`${SHARED_PACKAGE}/`.length);
    const entry = path.join(SHARED_SRC_DIR, dir, 'index.ts');
    expect(await readIfPresent(entry)).toBeDefined();
    expect(await findTransitiveOffences(entry)).toEqual([]);
  });
});

describe('bubble-migration side channels', () => {
  it('scans a non-trivial set of source files', async () => {
    expect((await listSourceFiles()).length).toBeGreaterThan(10);
  });

  it('imports no analytics, queue, mail or notification module anywhere in src', async () => {
    const offenders: string[] = [];
    for (const file of await listSourceFiles()) {
      const banned = findBannedImports(await readFile(file, 'utf8'));
      if (banned.length > 0)
        offenders.push(`${path.relative(SRC_DIR, file)}: ${banned.join(', ')}`);
    }
    expect(offenders).toEqual([]);
  });

  it('names no notification export when it imports @balo/db', async () => {
    const offenders: string[] = [];
    for (const file of await listSourceFiles()) {
      const found = findDbNotificationImports(await readFile(file, 'utf8'));
      if (found.length > 0) offenders.push(`${path.relative(SRC_DIR, file)}: ${found.join(', ')}`);
    }
    expect(offenders).toEqual([]);
  });

  it('imports the WorkOS SDK only in accounts/workos-users.ts', async () => {
    const importers: string[] = [];
    for (const file of await listSourceFiles()) {
      if (importsWorkos(await readFile(file, 'utf8'))) {
        importers.push(path.relative(SRC_DIR, file).split(path.sep).join('/'));
      }
    }
    expect(importers).toEqual(['accounts/workos-users.ts']);
  });

  it('reaches only the allow-listed WorkOS methods and client members in workos-users.ts', async () => {
    const source = await readFile(WORKOS_ENTRY, 'utf8');
    expect(findDisallowedWorkosAccess(source)).toEqual([]);
    const { methods } = findWorkosMemberAccesses(source);
    expect([...new Set(methods)].sort()).toEqual([...ALLOWED_WORKOS_METHODS]);
  });

  it('declares none of them as a dependency', async () => {
    const pkg = JSON.parse(await readFile(PACKAGE_JSON, 'utf8')) as Record<string, unknown>;
    const declared = ['dependencies', 'devDependencies', 'peerDependencies', 'optionalDependencies']
      .flatMap((field) => {
        const section = pkg[field];
        return typeof section === 'object' && section !== null ? Object.keys(section) : [];
      })
      .filter((name) => (BANNED_PACKAGES as readonly string[]).includes(name));
    expect(declared).toEqual([]);
  });
});
