import { describe, it, expect } from 'vitest';
import {
  DECLINABLE_RELATIONSHIP_STATUSES,
  narrowToDeclinableRelationshipStatus,
  PASSABLE_RELATIONSHIP_STATUSES,
  narrowToPassableRelationshipStatus,
  PROJECT_REQUEST_CLOSE_REASONS,
  BALO_CLOSE_REASONS,
  narrowToProjectRequestCloseReason,
  PROJECT_BRIEF_FAILURE_REASONS,
  narrowToProjectBriefFailureReason,
  isNothingToDraftFailure,
  MAX_PARSE_INPUT_BYTES,
  MAX_PARSE_DOCUMENT_BYTES,
  MAX_TEXT_DOCUMENT_BYTES,
  MAX_TEXT_DOCUMENTS_TOTAL_BYTES,
  MAX_BRIEF_DESCRIPTION_HTML_LENGTH,
  PARSE_DEADLINE_MS,
  PROJECT_DOCUMENT_CONTENT_TYPES,
  isTextProjectDocumentContentType,
} from './index';

/**
 * BAL-540 — direct unit coverage for the shared request-lifecycle vocabulary. Consumers
 * (apps/web actions, apps/api templates, packages/db invariants) exercise these functions
 * too, but v8 coverage does not attribute a cross-package consumer's execution back to this
 * file's own report — so this package needs its own test for the file to show covered at all
 * (memory: `reference_shared_pkg_coverage_understated_in_isolation`).
 */

describe('narrowToDeclinableRelationshipStatus', () => {
  it.each(DECLINABLE_RELATIONSHIP_STATUSES)('accepts %s', (status) => {
    expect(narrowToDeclinableRelationshipStatus(status)).toBe(status);
  });

  it('returns null for accepted (refused by the transition guard)', () => {
    expect(narrowToDeclinableRelationshipStatus('accepted')).toBeNull();
  });

  it('returns null for declined (already terminal)', () => {
    expect(narrowToDeclinableRelationshipStatus('declined')).toBeNull();
  });

  it('returns null for an unrecognised string', () => {
    expect(narrowToDeclinableRelationshipStatus('not_a_real_status')).toBeNull();
  });
});

describe('narrowToPassableRelationshipStatus (BAL-604)', () => {
  it.each(PASSABLE_RELATIONSHIP_STATUSES)('accepts %s', (status) => {
    expect(narrowToPassableRelationshipStatus(status)).toBe(status);
  });

  it('is the declinable set minus proposal_submitted, in lifecycle order', () => {
    expect([...PASSABLE_RELATIONSHIP_STATUSES]).toStrictEqual(
      DECLINABLE_RELATIONSHIP_STATUSES.filter((status) => status !== 'proposal_submitted')
    );
  });

  it.each(['proposal_submitted', 'accepted', 'declined'])(
    'returns null for %s (a proposal is in front of the client, or the track is terminal)',
    (status) => {
      expect(narrowToPassableRelationshipStatus(status)).toBeNull();
    }
  );

  it('returns null for an unrecognised string', () => {
    expect(narrowToPassableRelationshipStatus('not_a_real_status')).toBeNull();
  });
});

describe('narrowToProjectRequestCloseReason', () => {
  it.each(PROJECT_REQUEST_CLOSE_REASONS)('accepts %s', (reason) => {
    expect(narrowToProjectRequestCloseReason(reason)).toBe(reason);
  });

  it('returns null for a non-string value', () => {
    expect(narrowToProjectRequestCloseReason(undefined)).toBeNull();
    expect(narrowToProjectRequestCloseReason(null)).toBeNull();
    expect(narrowToProjectRequestCloseReason(42)).toBeNull();
    expect(narrowToProjectRequestCloseReason({})).toBeNull();
  });

  it('returns null for an unrecognised string', () => {
    expect(narrowToProjectRequestCloseReason('not_a_real_reason')).toBeNull();
  });
});

describe('BALO_CLOSE_REASONS', () => {
  it('is exactly the close reasons minus the client-only withdrawn', () => {
    expect([...BALO_CLOSE_REASONS].sort()).toStrictEqual(
      PROJECT_REQUEST_CLOSE_REASONS.filter((r) => r !== 'withdrawn')
        .slice()
        .sort()
    );
  });

  it('never includes withdrawn', () => {
    expect(BALO_CLOSE_REASONS).not.toContain('withdrawn');
  });
});

describe('narrowToProjectBriefFailureReason (BAL-254)', () => {
  it.each(PROJECT_BRIEF_FAILURE_REASONS)('accepts %s', (reason) => {
    expect(narrowToProjectBriefFailureReason(reason)).toBe(reason);
  });

  it('returns null for a non-string value', () => {
    expect(narrowToProjectBriefFailureReason(undefined)).toBeNull();
    expect(narrowToProjectBriefFailureReason(null)).toBeNull();
    expect(narrowToProjectBriefFailureReason(42)).toBeNull();
    expect(narrowToProjectBriefFailureReason({})).toBeNull();
  });

  /**
   * `project_brief_parses.failure_reason` is `text`, not a pgEnum (D3), so a row written by an
   * older deploy really can hold a string outside the tuple. It must degrade to the generic
   * banner, not throw on a display path.
   */
  it('returns null for an unrecognised string', () => {
    expect(narrowToProjectBriefFailureReason('anthropic_overloaded_529')).toBeNull();
  });
});

describe('isNothingToDraftFailure (BAL-708)', () => {
  it.each(['no_case_history', 'no_project_content'] as const)('is true for %s', (reason) => {
    expect(isNothingToDraftFailure(reason)).toBe(true);
  });

  it.each(['unknown', 'empty_extraction', 'enqueue_failed'] as const)(
    'is false for %s',
    (reason) => {
      expect(isNothingToDraftFailure(reason)).toBe(false);
    }
  );

  it('is false for null', () => {
    expect(isNothingToDraftFailure(null)).toBe(false);
  });
});

describe('brief-parse caps (BAL-254)', () => {
  /**
   * ⚠ THE DEADLINE MUST EXCEED THE CLIENT'S 2-MINUTE POLL CAP. `timed_out` is DERIVED at read
   * from `created_at`; if the derivation fired first the panel would show "timed out" for a
   * parse it was still actively polling.
   */
  it('PARSE_DEADLINE_MS is longer than the 2-minute client poll window', () => {
    expect(PARSE_DEADLINE_MS).toBeGreaterThan(2 * 60 * 1000);
  });

  it('MAX_PARSE_INPUT_BYTES is 10 MiB', () => {
    expect(MAX_PARSE_INPUT_BYTES).toBe(10 * 1024 * 1024);
  });

  /** BAL-254 W3 — the uploader's promised per-file cap, now enforced against real R2 bytes. */
  it('MAX_PARSE_DOCUMENT_BYTES is 5 MiB and is strictly below the whole-parse ceiling', () => {
    expect(MAX_PARSE_DOCUMENT_BYTES).toBe(5 * 1024 * 1024);
    expect(MAX_PARSE_DOCUMENT_BYTES).toBeLessThan(MAX_PARSE_INPUT_BYTES);
  });

  it('the text caps are 500 KB per file and 600 KB in total, both well under the binary caps', () => {
    expect(MAX_TEXT_DOCUMENT_BYTES).toBe(500_000);
    expect(MAX_TEXT_DOCUMENTS_TOTAL_BYTES).toBe(600_000);
    expect(MAX_TEXT_DOCUMENT_BYTES).toBeLessThan(MAX_PARSE_DOCUMENT_BYTES);
    expect(MAX_TEXT_DOCUMENTS_TOTAL_BYTES).toBeGreaterThan(MAX_TEXT_DOCUMENT_BYTES);
    expect(MAX_TEXT_DOCUMENTS_TOTAL_BYTES).toBeLessThan(MAX_PARSE_INPUT_BYTES);
  });

  it('PROJECT_DOCUMENT_CONTENT_TYPES lists the four binary types then the two text types', () => {
    expect([...PROJECT_DOCUMENT_CONTENT_TYPES]).toEqual([
      'application/pdf',
      'image/png',
      'image/jpeg',
      'image/webp',
      'text/plain',
      'text/vtt',
    ]);
  });

  it.each([
    ['text/plain', true],
    ['text/vtt', true],
    ['application/pdf', false],
    ['text/csv', false],
    [undefined, false],
    [42, false],
  ])('isTextProjectDocumentContentType(%j) is %s', (value, expected) => {
    expect(isTextProjectDocumentContentType(value)).toBe(expected);
  });

  /** BAL-254 W7 — must equal `actions/schemas.ts`' `description` max; it IS the submit gate. */
  it('MAX_BRIEF_DESCRIPTION_HTML_LENGTH is the 20000-character submit cap', () => {
    expect(MAX_BRIEF_DESCRIPTION_HTML_LENGTH).toBe(20000);
  });
});
