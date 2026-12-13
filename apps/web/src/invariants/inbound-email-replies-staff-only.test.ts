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
