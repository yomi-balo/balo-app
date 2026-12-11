import { describe, expect, it } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { stripComments } from '@balo/shared/testing';

/**
 * BAL-693 — a non-null `party_invites.grants_role` is an OWNER GRANT carried by an invite that
 * staff client setup stages for a contact who has not signed up. It is honoured only at accept
 * (BAL-694), so the ordinary invite path must never be able to mint or re-issue one.
 *
 * Pinned structurally: across every repository and every app source file,
 *   1. only `party-invites.ts`, `client-provisioning.ts` (which just passes the value to the
 *      helper) and the schema mention `grantsRole` / `grants_role` at all, and
 *   2. inside `party-invites.ts` the ONLY place a non-null value is written is
 *      `insertUnsentCompanyInviteInTx` — everywhere else a `grantsRole:` is `null` (the
 *      `createMany` revive clears it) or the `'owner' | null` type annotation.
 *
 * If this fails: the grant belongs behind the staff-setup helper, not on a new write path.
 */

const SRC_ROOT = fileURLToPath(new URL('../', import.meta.url));
const REPO_ROOT = fileURLToPath(new URL('../../../../', import.meta.url));

const HELPER_START = 'export async function insertUnsentCompanyInviteInTx';
const HELPER_END = 'export const partyInvitesRepository';

const ALLOWED_FILES: ReadonlySet<string> = new Set([
  'packages/db/src/schema/party-invites.ts',
  'packages/db/src/repositories/party-invites.ts',
  'packages/db/src/repositories/client-provisioning.ts',
]);

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    if (name === 'node_modules' || name === '.next' || name === 'dist') return [];
    const abs = join(dir, name);
    if (statSync(abs).isDirectory()) return sourceFiles(abs);
    const isSource = /\.(ts|tsx)$/.test(name);
    const isTest = /\.test\.tsx?$/.test(name) || name.endsWith('.integration.test.ts');
    return isSource && !isTest ? [abs] : [];
  });
}

function mentionsGrant(source: string): boolean {
  return /grantsRole|grants_role/.test(source);
}

describe('only staff client setup writes an invite grant (BAL-693)', () => {
  it('mentions grants_role only in the schema, party-invites and client-provisioning', () => {
    const roots = [
      SRC_ROOT,
      join(REPO_ROOT, 'apps/web/src'),
      join(REPO_ROOT, 'apps/api/src'),
      join(REPO_ROOT, 'packages/shared/src'),
    ];
    const offenders = roots
      .flatMap(sourceFiles)
      .filter((abs) => mentionsGrant(stripComments(readFileSync(abs, 'utf8'))))
      .map((abs) => relative(REPO_ROOT, abs))
      .filter((rel) => !ALLOWED_FILES.has(rel));

    expect(offenders).toEqual([]);
  });

  it('writes a non-null grants_role only inside insertUnsentCompanyInviteInTx', () => {
    const source = stripComments(
      readFileSync(join(SRC_ROOT, 'repositories/party-invites.ts'), 'utf8')
    );
    const start = source.indexOf(HELPER_START);
    const end = source.indexOf(HELPER_END);
    expect(start).toBeGreaterThan(-1);
    expect(end).toBeGreaterThan(start);

    const outside = source.slice(0, start) + source.slice(end);
    const values = [...outside.matchAll(/\bgrantsRole\s*:\s*([^,;\n}]+)/g)].map((match) =>
      (match[1] ?? '').trim()
    );

    expect(values.filter((value) => value !== 'null' && value !== "'owner' | null")).toEqual([]);
  });

  it('still contains the helper that does the write (the scan is not vacuous)', () => {
    const source = stripComments(
      readFileSync(join(SRC_ROOT, 'repositories/party-invites.ts'), 'utf8')
    );
    const body = source.slice(source.indexOf(HELPER_START), source.indexOf(HELPER_END));
    expect(body).toContain('grantsRole: input.grantsRole');
  });
});
