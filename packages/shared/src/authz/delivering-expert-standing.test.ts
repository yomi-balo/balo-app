import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { stripComments } from '../testing/strip-comments';
import {
  DELIVERING_EXPERT_REFUSED_LOG,
  deliveringExpertStanding,
  type DeliveringExpertFacts,
  type DeliveringExpertStanding,
} from './delivering-expert-standing';

const EXPERT = 'user_expert';
const OTHER = 'user_other';
const AGENCY = 'agency_1';

const source = stripComments(
  readFileSync(fileURLToPath(new URL('./delivering-expert-standing.ts', import.meta.url)), 'utf8')
);

describe('deliveringExpertStanding', () => {
  const rows: ReadonlyArray<{
    name: string;
    facts: DeliveringExpertFacts;
    expected: DeliveringExpertStanding;
  }> = [
    {
      name: 'another user is not the delivering expert, pinned or not',
      facts: {
        deliveringUserId: EXPERT,
        actorUserId: OTHER,
        agencyId: AGENCY,
        actorAgencyRole: 'owner',
      },
      expected: 'not_delivering_expert',
    },
    {
      name: 'another user with no pin is not the delivering expert',
      facts: {
        deliveringUserId: EXPERT,
        actorUserId: OTHER,
        agencyId: null,
        actorAgencyRole: null,
      },
      expected: 'not_delivering_expert',
    },
    {
      name: 'no pin: the identity rule holds with no membership',
      facts: {
        deliveringUserId: EXPERT,
        actorUserId: EXPERT,
        agencyId: null,
        actorAgencyRole: null,
      },
      expected: 'holds',
    },
    {
      name: 'pinned, no live membership: the membership ended',
      facts: {
        deliveringUserId: EXPERT,
        actorUserId: EXPERT,
        agencyId: AGENCY,
        actorAgencyRole: null,
      },
      expected: 'membership_ended',
    },
    {
      name: 'pinned, live member with role expert: holds',
      facts: {
        deliveringUserId: EXPERT,
        actorUserId: EXPERT,
        agencyId: AGENCY,
        actorAgencyRole: 'expert',
      },
      expected: 'holds',
    },
  ];

  it.each(rows)('$name', ({ facts, expected }) => {
    expect(deliveringExpertStanding(facts)).toBe(expected);
  });

  it.each(['owner', 'admin', 'expert', 'anything-else'])(
    'holds for a pinned live member whatever the role (%s)',
    (actorAgencyRole) => {
      expect(
        deliveringExpertStanding({
          deliveringUserId: EXPERT,
          actorUserId: EXPERT,
          agencyId: AGENCY,
          actorAgencyRole,
        })
      ).toBe('holds');
    }
  );

  it('ignores a stray role when there is no pin (identity rule)', () => {
    expect(
      deliveringExpertStanding({
        deliveringUserId: EXPERT,
        actorUserId: EXPERT,
        agencyId: null,
        actorAgencyRole: 'expert',
      })
    ).toBe('holds');
  });
});

describe('DELIVERING_EXPERT_REFUSED_LOG', () => {
  it('is the exact message every wrapper logs', () => {
    expect(DELIVERING_EXPERT_REFUSED_LOG).toBe(
      'Delivering expert refused — no live membership of the delivering agency'
    );
  });
});

describe('the standing core is dependency-free', () => {
  it('reads its own source (non-vacuity guard for the scans below)', () => {
    expect(source).toContain('export function deliveringExpertStanding');
  });

  it('imports nothing: no server-only, no @balo/db, no logger', () => {
    expect(source).not.toMatch(/^import /m);
    expect(source).not.toContain('server-only');
    expect(source).not.toContain('@balo/db');
    expect(source).not.toContain('createLogger');
  });
});
