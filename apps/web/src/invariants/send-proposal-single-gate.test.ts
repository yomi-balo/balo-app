import { describe, expect, it } from 'vitest';
import { resolveRouteDir, scanRouteSources, type ScannedFile } from './_source-scan';

/**
 * BAL-694 — structural invariant: **"MAY THIS STAFF MEMBER EMAIL A PROPOSAL TO A CLIENT WHO ISN'T
 * ON BALO" HAS ONE DEFINITION IN `apps/web`, AND THE SEND ACTION ASKS IT.**
 *
 * `canSendProposalToClient` (`lib/authz/send-proposal-to-client.ts`) is the only module that
 * resolves `SEND_PROPOSAL_TO_CLIENT`. The send/resend action calls it before parsing any input.
 * A second site resolving the token, or an action that forgot to ask, would split the rule.
 *
 * ⚠ SUBSTRING / LEXICAL over comment-stripped source, the same limits as every sibling invariant:
 * an aliased import evades it. The walk is UNFILTERED and the pinned paths are compared against
 * it, never used to filter it.
 */

const SRC_DIR = resolveRouteDir(['apps/web/src', 'src']);
const SKIPPED: readonly string[] = ['node_modules', '.next', '.turbo', 'coverage'];

const GATE_MODULE = 'lib/authz/send-proposal-to-client.ts';
const GATE_CALL = 'canSendProposalToClient(';
const CHANGE_CALL = 'canChangeContactEmail(';
const TOKEN = 'SEND_PROPOSAL_TO_CLIENT';
const ACTION =
  'app/(dashboard)/projects/[requestId]/proposal/[relationshipId]/_actions/send-to-contact.ts';
const REVISE_ACTION =
  'app/(dashboard)/projects/[requestId]/proposal/[relationshipId]/_actions/ask-expert-to-revise.ts';

const relsNaming = (files: readonly ScannedFile[], needle: string): string[] =>
  files.filter((f) => f.code.includes(needle)).map((f) => f.rel);

describe('invariant: one gate for emailing a proposal to a client not on Balo (BAL-694)', () => {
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

  it('SEND_PROPOSAL_TO_CLIENT is resolved only in the gate module', () => {
    expect(relsNaming(scanned, TOKEN)).toEqual([GATE_MODULE]);
  });

  it('the send action asks the gate', () => {
    const file = scanned.find((f) => f.rel === ACTION);
    expect(file, `${ACTION} must exist`).toBeDefined();
    expect(file?.code.includes(GATE_CALL), `${ACTION} must call ${GATE_CALL}`).toBe(true);
  });

  it('the send action also asks the gate before it re-routes the contact address', () => {
    const file = scanned.find((f) => f.rel === ACTION);
    expect(file?.code.includes(CHANGE_CALL), `${ACTION} must call ${CHANGE_CALL}`).toBe(true);
  });

  it('the revise action asks the gate', () => {
    const file = scanned.find((f) => f.rel === REVISE_ACTION);
    expect(file, `${REVISE_ACTION} must exist`).toBeDefined();
    expect(file?.code.includes(GATE_CALL), `${REVISE_ACTION} must call ${GATE_CALL}`).toBe(true);
  });
});
