import { describe, expect, it } from 'vitest';
import { scanWorkspaceSources, type ScannedFile } from './_source-scan';

/**
 * BAL-720 — structural invariant: **`proposalsRepository.requestChanges(` has exactly two callers,
 * and every change request therefore comes from a client or from Balo staff.**
 *
 * `resolveChangeRequester` (`lib/project-request/change-request-requester.ts`) labels a change
 * request's author without a column: staff are the requesters who have NEVER held a
 * `company_members` row for the company, clients are the ones who have. That is only true while
 * no third kind of actor can write a change request. A caller that did (an expert, an agency
 * admin, a system job) would be read as Balo staff and shown to the expert as "{first} @ Balo".
 *
 * Each allowed caller is justified here and nowhere else:
 *  - `request-proposal-changes.ts` — the CLIENT action, gated on a live company membership.
 *  - `ask-expert-to-revise.ts` — the STAFF action, gated on `SEND_PROPOSAL_TO_CLIENT` and on
 *    nobody having joined the company.
 *
 * Adding a caller means re-deciding how `resolveChangeRequester` tells the two apart; widen this
 * list only together with that function. The scan is the whole workspace, unfiltered, with the
 * narrowing done in memory (see `scanWorkspaceSources`), so a caller dropped anywhere fails
 * set equality loudly.
 */

const CALL = 'proposalsRepository.requestChanges(';

const ALLOWED_CALLERS = [
  'apps/web/src/app/(dashboard)/projects/[requestId]/_actions/request-proposal-changes.ts',
  'apps/web/src/app/(dashboard)/projects/[requestId]/proposal/[relationshipId]/_actions/ask-expert-to-revise.ts',
].sort();

function callersOf(files: readonly ScannedFile[]): string[] {
  return files
    .filter((file) => file.code.includes(CALL))
    .map((file) => file.rel)
    .sort();
}

describe('invariant: proposal change requests come only from the client or staff action (BAL-720)', () => {
  const all = scanWorkspaceSources();

  it('scans the full workspace and every allowed caller resolves (guards against a vacuous pass)', () => {
    expect(all.length).toBeGreaterThan(500);
    const rels = new Set(all.map((file) => file.rel));
    for (const rel of ALLOWED_CALLERS) {
      expect(rels.has(rel), `${rel} did not resolve to a scanned file`).toBe(true);
    }
  });

  it('only the client action and the staff action call proposalsRepository.requestChanges(', () => {
    expect(callersOf(all)).toEqual(ALLOWED_CALLERS);
  });

  it('⚠ guards the guard: a third caller would be caught', () => {
    const decoy: ScannedFile = {
      rel: 'apps/web/src/decoy.ts',
      code: `await ${CALL}{ proposalId });`,
      raw: '',
    };
    expect(callersOf([...all, decoy])).not.toEqual(ALLOWED_CALLERS);
  });
});
