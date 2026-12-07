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
  '@balo/db',
] as const;

/** From `@balo/shared` only these pure entry points are allowed (and their relative imports are followed transitively); logging and the rest are not. */
const SHARED_PACKAGE = '@balo/shared';
const ALLOWED_SHARED_SUBPATHS: ReadonlySet<string> = new Set([
  '@balo/shared/async',
  '@balo/shared/rich-text',
  '@balo/shared/project-requests',
  '@balo/shared/reviews',
  '@balo/shared/experts',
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
    [`import { db } from '@balo/db';`, '@balo/db'],
    [`import { x } from '@balo/db/repositories';`, '@balo/db/repositories'],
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
      `import { x } from './extract';`,
    ].join('\n');
    expect(findBannedImports(source)).toEqual([]);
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
