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

/** From `@balo/shared` only the `async` helper is allowed; its logging and other entry points are not. */
const SHARED_PACKAGE = '@balo/shared';
const ALLOWED_SHARED_SUBPATHS: ReadonlySet<string> = new Set(['@balo/shared/async']);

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
      `import { x } from './extract';`,
    ].join('\n');
    expect(findBannedImports(source)).toEqual([]);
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
