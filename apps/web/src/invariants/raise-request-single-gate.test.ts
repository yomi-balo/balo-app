import { describe, expect, it } from 'vitest';
import { resolveRouteDir, scanRouteSources, type ScannedFile } from './_source-scan';

/**
 * BAL-693 — structural invariant: **"MAY THIS STAFF MEMBER RAISE A REQUEST FOR A COMPANY THAT
 * HASN'T SIGNED UP" HAS ONE DEFINITION IN `apps/web`, AND EVERY ENTRY POINT ASKS IT.**
 *
 * `canRaiseRequestForCompany` (`lib/authz/raise-request-for-company.ts`) is the only module that
 * resolves `PROVISION_CLIENT_COMPANY`. The two setup pages, the domain-check action and the
 * raised-submit action each call it; BAL-314 (act-on-behalf) will change only that function. A
 * second site resolving the token, or an entry point that forgot to ask, would split the rule.
 *
 * `provisionClientRequest(` is the repository's one writer for this flow and has exactly one
 * caller, the raised-submit action, which re-checks the permission and the domain server-side.
 *
 * ⚠ SUBSTRING / LEXICAL over comment-stripped source, the same limits as every sibling invariant:
 * an aliased import evades it. The walk is UNFILTERED and the pinned paths are compared against
 * it, never used to filter it.
 */

const SRC_DIR = resolveRouteDir(['apps/web/src', 'src']);
const SKIPPED: readonly string[] = ['node_modules', '.next', '.turbo', 'coverage'];

const GATE_MODULE = 'lib/authz/raise-request-for-company.ts';
const GATE_CALL = 'canRaiseRequestForCompany(';
const TOKEN = 'PROVISION_CLIENT_COMPANY';
const WRITER_CALL = 'provisionClientRequest(';
const WRITER_CALLER = 'app/(dashboard)/admin/requests/_actions/submit-raised-request.ts';

const ENTRY_POINTS: readonly string[] = [
  'app/(dashboard)/admin/requests/page.tsx',
  'app/(dashboard)/admin/requests/new/page.tsx',
  'app/(dashboard)/admin/requests/_actions/check-client-domain.ts',
  WRITER_CALLER,
];

const relsNaming = (files: readonly ScannedFile[], needle: string): string[] =>
  files.filter((f) => f.code.includes(needle)).map((f) => f.rel);

describe('invariant: one gate for raising a request for a not-yet-signed-up company (BAL-693)', () => {
  const scanned = scanRouteSources(SRC_DIR, '', SKIPPED);

  it('scans the tree (non-vacuity)', () => {
    expect(SRC_DIR).not.toBe('');
    expect(scanned.length).toBeGreaterThan(1000);
    expect(scanned.map((f) => f.rel)).toContain(GATE_MODULE);
  });

  it('positive control: the matchers find a real occurrence in the gate module', () => {
    const gate = scanned.find((f) => f.rel === GATE_MODULE);
    expect(gate?.code.includes(TOKEN)).toBe(true);
    expect(gate?.code.includes(GATE_CALL)).toBe(true);
  });

  it('PROVISION_CLIENT_COMPANY is resolved only in the gate module', () => {
    expect(relsNaming(scanned, TOKEN)).toEqual([GATE_MODULE]);
  });

  it('provisionClientRequest( has exactly one caller: the raised-submit action', () => {
    expect(relsNaming(scanned, WRITER_CALL)).toEqual([WRITER_CALLER]);
  });

  it.each(ENTRY_POINTS)('%s asks the gate', (rel) => {
    const file = scanned.find((f) => f.rel === rel);
    expect(file, `${rel} must exist`).toBeDefined();
    expect(file?.code.includes(GATE_CALL), `${rel} must call ${GATE_CALL}`).toBe(true);
  });
});
