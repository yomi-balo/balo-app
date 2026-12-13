import { describe, expect, it } from 'vitest';
import { ALL_SOURCE_FILES, isCommentLine, readRaw } from './_source-scan.js';

/**
 * BAL-697 / ADR-1064 (AC5) — **A CLIENT EMAIL REPLY NEVER ACTS.** Filing a reply may read a route,
 * a membership and a company's domains and write a reply row; it never changes a proposal or a
 * request, and never signs anyone in. The reply is untrusted client-authored text: nothing in it
 * can approve, accept, decline or reopen anything, because the ingest code has no import that
 * could.
 *
 * Structurally, in the ingest service, the webhook route and the attachment job:
 *   1. the only `@balo/db` names imported are the three repositories (and the attachment row type);
 *   2. nothing is imported from `require-auth`, a guest or review token module, or any `proposal*`
 *      module.
 *
 * ⚠ THE SCAN KEYS ON IMPORT SPECIFIERS, NOT ON PROSE: comment lines are skipped, so this file's
 * and the sources' docblocks may name the forbidden modules freely.
 *
 * IF THIS FAILS: ingest gained a way to act on a proposal or a session. That is a decision, not a
 * fix-up: a reply must stay inert. Do not widen the allowlist to satisfy the test.
 */

const INGEST_DIRECTORIES: readonly string[] = ['services/inbound-email/', 'routes/inbound-email/'];
const INGEST_FILES: ReadonlySet<string> = new Set(['jobs/inbound-email-attachments.ts']);

const ALLOWED_DB_NAMES: ReadonlySet<string> = new Set([
  'emailReplyRoutesRepository',
  'inboundEmailRepliesRepository',
  'partyDomainsRepository',
  'PendingInboundAttachment',
]);

const FORBIDDEN_SPECIFIER_MARKERS: readonly string[] = [
  'require-auth',
  'guest-token',
  'review-token',
];

function isIngestSource(rel: string): boolean {
  if (rel.endsWith('.test.ts')) return false;
  return INGEST_FILES.has(rel) || INGEST_DIRECTORIES.some((dir) => rel.startsWith(dir));
}

/** One `{ ... }` list entry as the bare imported name: no `type` modifier, no `as` alias. */
function importedName(part: string): string {
  const trimmed = part.trim();
  const withoutType = trimmed.startsWith('type ') ? trimmed.slice(5) : trimmed;
  const aliasAt = withoutType.indexOf(' as ');
  return (aliasAt === -1 ? withoutType : withoutType.slice(0, aliasAt)).trim();
}

/** The names inside the `{ ... }` of the import statement whose `from` clause is at `fromIndex`. */
function namesBefore(source: string, fromIndex: number): string[] {
  const importStart = source.lastIndexOf('import', fromIndex);
  const open = source.indexOf('{', importStart);
  const close = source.indexOf('}', open);
  if (importStart === -1 || open === -1 || close === -1 || close > fromIndex) return [];
  return source
    .slice(open + 1, close)
    .split(',')
    .map(importedName)
    .filter((name) => name !== '');
}

/** Every named import from `specifier`, `type` modifiers and `as` aliases removed. */
export function namedImportsFromSpecifier(source: string, specifier: string): string[] {
  const marker = `from '${specifier}'`;
  const names: string[] = [];
  let cursor = source.indexOf(marker);
  while (cursor !== -1) {
    names.push(...namesBefore(source, cursor));
    cursor = source.indexOf(marker, cursor + marker.length);
  }
  return names;
}

/** The quoted module specifier of every code line that imports. */
export function importSpecifiers(source: string): string[] {
  const specifiers: string[] = [];
  for (const line of source.split('\n')) {
    if (isCommentLine(line)) continue;
    for (const opener of ["from '", "import('"]) {
      const start = line.indexOf(opener);
      if (start === -1) continue;
      const from = start + opener.length;
      specifiers.push(line.slice(from, line.indexOf("'", from)));
    }
  }
  return specifiers;
}

function isForbiddenSpecifier(specifier: string): boolean {
  if (FORBIDDEN_SPECIFIER_MARKERS.some((marker) => specifier.includes(marker))) return true;
  const base = specifier.slice(specifier.lastIndexOf('/') + 1);
  return base.startsWith('proposal') || specifier.includes('/proposal');
}

const INGEST_SOURCES = ALL_SOURCE_FILES.filter(isIngestSource);

describe('a reply never acts: ingest imports', () => {
  it('scans the ingest sources (guards a vacuous pass)', () => {
    expect(INGEST_SOURCES).toEqual(
      expect.arrayContaining([
        'services/inbound-email/file-inbound-item.ts',
        'services/inbound-email/payload.ts',
        'routes/inbound-email/webhook.ts',
        'jobs/inbound-email-attachments.ts',
      ])
    );
  });

  it('imports only the three repositories (and the attachment row type) from @balo/db', () => {
    const imported = new Set(
      INGEST_SOURCES.flatMap((rel) => namedImportsFromSpecifier(readRaw(rel), '@balo/db'))
    );
    expect(imported).toEqual(
      new Set([
        'emailReplyRoutesRepository',
        'inboundEmailRepliesRepository',
        'partyDomainsRepository',
        'PendingInboundAttachment',
      ])
    );
    for (const name of imported) expect(ALLOWED_DB_NAMES.has(name)).toBe(true);
  });

  it('imports nothing from auth, guest/review token or proposal modules', () => {
    const offenders = INGEST_SOURCES.flatMap((rel) =>
      importSpecifiers(readRaw(rel))
        .filter(isForbiddenSpecifier)
        .map((specifier) => `${rel} → ${specifier}`)
    );
    expect(offenders).toEqual([]);
  });

  it('has no namespace or bare @balo/db import that would hide a name from the scan', () => {
    const offenders = INGEST_SOURCES.filter((rel) => {
      const raw = readRaw(rel);
      return raw.includes('* as') && raw.includes("from '@balo/db'");
    });
    expect(offenders).toEqual([]);
  });
});

describe('the scanners themselves (positive controls)', () => {
  it('reads multi-line named imports, ignoring type modifiers and aliases', () => {
    const sample = [
      'import {',
      '  db,',
      '  type Thing as Alias,',
      '  proposalsRepository,',
      "} from '@balo/db';",
    ].join('\n');
    expect(namedImportsFromSpecifier(sample, '@balo/db')).toEqual([
      'db',
      'Thing',
      'proposalsRepository',
    ]);
  });

  it('flags forbidden specifiers and passes allowed ones', () => {
    const sample = [
      "import { requireUser } from '../../lib/require-auth.js';",
      "import { x } from '../../services/proposals/proposal-share.js';",
      "const y = await import('../guest-token.js');",
      "// import { z } from '../review-token.js';",
      "import { ok } from '../../lib/webhook-request.js';",
    ].join('\n');
    const specifiers = importSpecifiers(sample);
    expect(specifiers.filter(isForbiddenSpecifier)).toEqual([
      '../../lib/require-auth.js',
      '../../services/proposals/proposal-share.js',
      '../guest-token.js',
    ]);
    expect(specifiers).toContain('../../lib/webhook-request.js');
  });
});
