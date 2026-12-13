import { existsSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { namedImportsFrom, scanRouteSources, type ScannedFile } from './_source-scan';

/**
 * BAL-697 / ADR-1064 — structural invariant: **CLIENT EMAIL REPLIES REACH NO CLIENT OR EXPERT
 * SURFACE.** A reply is client-authored mail that only Balo staff holding
 * `view_request_email_replies` may read. The `inbound_email_*` tables, their repository and their
 * types are therefore imported by exactly four modules: the staff reader, the staff download
 * action, the inbound-webhook filing service and the attachment job. Nothing else in the
 * monorepo may name them, so no DTO, loader, page or notification payload can carry a reply.
 *
 * ⚠ `@balo/db` ITSELF GATES NOTHING. `listForRequest` takes a request id and returns the mail;
 * the capability check is the CALLER's. This repo-wide import allowlist is what stops a future
 * module (a client request page, an expert thread, an engagement view) from reading replies
 * unauthorised. Modelled on `platform-lookup-repository-single-importer.test.ts`.
 *
 * ⚠ A SECOND PIN: `load-balo-panel.ts` (the panel's loader, which serves staff holding only the
 * owner or notes tokens too) reaches replies solely through `loadEmailReplies`, which resolves
 * its own capability before any read. It must never import the repository itself.
 *
 * ⚠ INSIDE `packages/db` MODULES IMPORT EACH OTHER BY RELATIVE PATH, which the `@balo/db`
 * specifiers above never match. Relative imports are policed too: only the schema and repository
 * barrels, the two repositories that own these tables and their integration tests may reach the
 * schema module, and no one else may name a reply table or type through the schema barrel.
 *
 * If this fails: a new module imports the reply repository, tables or types. Before adding it to
 * `ALLOWED_IMPORTERS`, prove it resolves `VIEW_REQUEST_EMAIL_REPLIES` (or is the webhook/job that
 * writes them) before touching a row. Do not widen the list to satisfy the test.
 */

const SKIPPED_DIRECTORIES: readonly string[] = [
  'node_modules',
  '.next',
  '.turbo',
  'dist',
  'coverage',
  '__snapshots__',
];

/** Same two-cwd resolution as the sibling repo-wide scans (CI runs from the root, devs from apps/web). */
const REPO_ROOT =
  ['.', '../..']
    .map((candidate) => path.resolve(process.cwd(), candidate))
    .find(
      (candidate) =>
        existsSync(path.join(candidate, 'apps/web')) &&
        existsSync(path.join(candidate, 'packages/db'))
    ) ?? '';

const SCAN_ROOTS: readonly string[] = ['apps/web/src', 'apps/api/src', 'packages']
  .map((rel) => path.join(REPO_ROOT, rel))
  .filter((dir) => existsSync(dir));

const SCANNED: readonly ScannedFile[] = SCAN_ROOTS.flatMap((root) =>
  scanRouteSources(root, path.relative(REPO_ROOT, root), SKIPPED_DIRECTORIES)
);

/** The two web readers: both gate on `VIEW_REQUEST_EMAIL_REPLIES` before any read. */
const WEB_READERS: readonly string[] = [
  'apps/web/src/lib/project-request/email-replies/load-email-replies.ts',
  'apps/web/src/app/(dashboard)/projects/[requestId]/_actions/get-email-reply-attachment-download.ts',
];

/** The two api writers: the bearer-verified inbound webhook's filing service and its attachment job. */
const API_WRITERS: readonly string[] = [
  'apps/api/src/services/inbound-email/file-inbound-item.ts',
  'apps/api/src/jobs/inbound-email-attachments.ts',
];

const ALLOWED_IMPORTERS: readonly string[] = [...WEB_READERS, ...API_WRITERS];

const DB_SPECIFIERS: readonly string[] = ['@balo/db', '@balo/db/schema'];

const DB_SRC = 'packages/db/src';
/** The schema module that defines the reply tables. Any relative reference to it is policed. */
const INBOUND_SCHEMA_MODULE = `${DB_SRC}/schema/inbound-email`;
/** The schema barrel: re-exports the reply tables, so naming them through it is policed too. */
const SCHEMA_BARRELS: ReadonlySet<string> = new Set([`${DB_SRC}/schema`, `${DB_SRC}/schema/index`]);

/**
 * The only `packages/db` files that may reference the schema module or name reply targets. The
 * scan skips test files, so the integration tests are listed for the reader, not the matcher.
 */
const DB_ALLOWED: readonly string[] = [
  `${DB_SRC}/schema/inbound-email.ts`,
  `${DB_SRC}/schema/index.ts`,
  `${DB_SRC}/repositories/index.ts`,
  `${DB_SRC}/repositories/inbound-email-replies.ts`,
  `${DB_SRC}/repositories/inbound-email-replies.integration.test.ts`,
  `${DB_SRC}/repositories/email-reply-routes.ts`,
  `${DB_SRC}/repositories/email-reply-routes.integration.test.ts`,
];

const TARGET_EXACT_NAMES: ReadonlySet<string> = new Set([
  'inboundEmailRepliesRepository',
  'inboundEmailReplies',
  'inboundEmailAttachments',
  'FileInboundReplyResult',
  'PendingInboundAttachment',
]);

/** Table, repository or type naming the replies or their attachments. */
function isReplyTarget(name: string): boolean {
  return (
    TARGET_EXACT_NAMES.has(name) || name.startsWith('InboundEmail') || name.startsWith('NewInbound')
  );
}

function replyTargetsImportedBy(code: string): string[] {
  return DB_SPECIFIERS.flatMap((specifier) => namedImportsFrom(code, specifier)).filter(
    isReplyTarget
  );
}

/** Every module specifier in a `from '…'` / `from "…"` clause, found without a regex. */
function moduleSpecifiers(code: string): string[] {
  const specifiers: string[] = [];
  for (const quote of ["'", '"']) {
    const marker = `from ${quote}`;
    let at = code.indexOf(marker);
    while (at !== -1) {
      const start = at + marker.length;
      const end = code.indexOf(quote, start);
      if (end === -1) break;
      specifiers.push(code.slice(start, end));
      at = code.indexOf(marker, end);
    }
  }
  return specifiers;
}

/**
 * The reply schema module or reply targets a `packages/db` file reaches by RELATIVE import: any
 * reference to the schema module itself, or a reply table/type named through the schema barrel.
 */
function relativeReplyReferences(rel: string, code: string): string[] {
  const found: string[] = [];
  for (const specifier of moduleSpecifiers(code)) {
    if (!specifier.startsWith('.')) continue;
    const resolved = path.posix.join(path.posix.dirname(rel), specifier);
    if (resolved === INBOUND_SCHEMA_MODULE) {
      found.push(`${specifier} (the inbound-email schema module)`);
    } else if (SCHEMA_BARRELS.has(resolved)) {
      found.push(...namedImportsFrom(code, specifier).filter(isReplyTarget));
    }
  }
  return found;
}

describe('invariant: client email replies are imported only by the staff reader, the staff download action, and the api ingest (BAL-697)', () => {
  it('guards the guard: resolves the repo root and scans a non-trivial number of files', () => {
    expect(REPO_ROOT).not.toBe('');
    expect(SCAN_ROOTS.length).toBeGreaterThan(0);
    expect(SCANNED.length).toBeGreaterThan(100);
  });

  it('guards the guard: both web readers are collected and import the reply repository', () => {
    for (const rel of WEB_READERS) {
      const file = SCANNED.find((candidate) => candidate.rel === rel);
      expect(file, `${rel} must be in the scan set`).toBeDefined();
      expect(replyTargetsImportedBy(file?.code ?? '')).toContain('inboundEmailRepliesRepository');
    }
  });

  it('guards the guard: the matcher catches every import shape it polices', () => {
    const decoys: readonly string[] = [
      "import { inboundEmailRepliesRepository } from '@balo/db';",
      "import { type InboundEmailReplyWithAttachments } from '@balo/db';",
      'import { inboundEmailAttachments } from "@balo/db/schema";',
      "import { NewInboundEmailReplyInput, emailReplyRoutesRepository } from '@balo/db';",
    ];
    for (const decoy of decoys) {
      expect(replyTargetsImportedBy(decoy).length, `decoy not caught: ${decoy}`).toBeGreaterThan(0);
    }
    expect(
      replyTargetsImportedBy("import { emailReplyRoutesRepository } from '@balo/db';")
    ).toEqual([]);
  });

  it('no module outside ALLOWED_IMPORTERS imports the reply repository, tables or types', () => {
    const offenders: string[] = [];
    for (const file of SCANNED) {
      if (ALLOWED_IMPORTERS.includes(file.rel)) continue;
      const imported = replyTargetsImportedBy(file.code);
      if (imported.length > 0) offenders.push(`${file.rel} → ${imported.join(', ')}`);
    }
    expect(
      offenders,
      `These modules import client email replies outside ALLOWED_IMPORTERS:\n  ${offenders.join('\n  ')}\n` +
        `A reply is client mail only staff holding view_request_email_replies may read. Verify the new ` +
        `caller resolves that capability before any read, then add it here deliberately.`
    ).toEqual([]);
  });

  it('guards the guard: the relative matcher catches the shapes it polices', () => {
    const decoys: readonly [string, string][] = [
      [`${DB_SRC}/repositories/x.ts`, "import { inboundEmailReplies } from '../schema';"],
      [`${DB_SRC}/repositories/x.ts`, "import { inboundEmailAttachments } from '../schema/index';"],
      [`${DB_SRC}/repositories/x.ts`, "import { anything } from '../schema/inbound-email';"],
      [`${DB_SRC}/schema/x.ts`, 'import { anything } from "./inbound-email";'],
      [`${DB_SRC}/schema/relations.ts`, "export * from './inbound-email';"],
      [`${DB_SRC}/x.ts`, "import { inboundEmailReplies } from './schema';"],
    ];
    for (const [rel, decoy] of decoys) {
      expect(
        relativeReplyReferences(rel, decoy).length,
        `decoy not caught: ${decoy}`
      ).toBeGreaterThan(0);
    }
    expect(
      relativeReplyReferences(
        `${DB_SRC}/repositories/x.ts`,
        "import { emailReplyRoutes, users } from '../schema';\nimport { z } from 'zod';"
      )
    ).toEqual([]);
  });

  it('guards the guard: the allowed db files are collected and the schema barrel re-exports the module', () => {
    for (const rel of DB_ALLOWED.filter((candidate) => !candidate.includes('.test.'))) {
      expect(
        SCANNED.some((candidate) => candidate.rel === rel),
        `${rel} must be in the scan set`
      ).toBe(true);
    }
    const barrel = SCANNED.find((candidate) => candidate.rel === `${DB_SRC}/schema/index.ts`);
    expect(relativeReplyReferences(barrel?.rel ?? '', barrel?.code ?? '')).toHaveLength(1);
    const repository = SCANNED.find(
      (candidate) => candidate.rel === `${DB_SRC}/repositories/inbound-email-replies.ts`
    );
    expect(
      relativeReplyReferences(repository?.rel ?? '', repository?.code ?? '').length
    ).toBeGreaterThan(0);
  });

  it('no packages/db module outside DB_ALLOWED reaches the reply schema by relative import', () => {
    const offenders: string[] = [];
    for (const file of SCANNED) {
      if (!file.rel.startsWith(`${DB_SRC}/`) || DB_ALLOWED.includes(file.rel)) continue;
      const references = relativeReplyReferences(file.rel, file.code);
      if (references.length > 0) offenders.push(`${file.rel} → ${references.join(', ')}`);
    }
    expect(
      offenders,
      `These packages/db modules reach the client email reply schema outside DB_ALLOWED:\n  ${offenders.join('\n  ')}\n` +
        `Reads go through inboundEmailRepliesRepository, whose callers are policed above.`
    ).toEqual([]);
  });

  it('every allowed importer that exists in the tree really imports a reply target', () => {
    for (const rel of ALLOWED_IMPORTERS) {
      const file = SCANNED.find((candidate) => candidate.rel === rel);
      if (file === undefined) continue;
      expect(
        replyTargetsImportedBy(file.code).length,
        `${rel} is on the allowlist but imports no reply target — drop it from ALLOWED_IMPORTERS`
      ).toBeGreaterThan(0);
    }
  });

  it('load-balo-panel.ts reaches replies only through loadEmailReplies, never the repository', () => {
    const loader = SCANNED.find(
      (file) => file.rel === 'apps/web/src/lib/project-request/load-balo-panel.ts'
    );
    expect(loader, 'load-balo-panel.ts must be in the scan set').toBeDefined();
    const code = loader?.code ?? '';
    expect(replyTargetsImportedBy(code)).toEqual([]);
    expect(code).toContain("from './email-replies/load-email-replies'");
    expect(code).toContain('loadEmailReplies(');
  });
});
