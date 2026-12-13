import { describe, it, expect } from 'vitest';
import type { PartyMemberForSettings } from '@balo/db';
import { toClientRates, toTeamMemberView } from './member-view';

const JOINED = new Date('2026-03-01T00:00:00.000Z');
const APPROVED = new Date('2026-03-02T00:00:00.000Z');

function row(over: Partial<PartyMemberForSettings> = {}): PartyMemberForSettings {
  return {
    membershipId: 'm-1',
    userId: 'u-1',
    firstName: 'Dana',
    lastName: 'Reyes',
    email: 'dana@northwind.example',
    avatarUrl: null,
    role: 'member',
    joinMethod: 'domain_match',
    joinedAt: JOINED,
    approval: null,
    invitedBy: null,
    expert: null,
    hasExpertProfile: true,
    ...over,
  };
}

describe('toTeamMemberView — name', () => {
  it('joins first and last, trimmed', () => {
    expect(toTeamMemberView(row({ firstName: ' Dana ', lastName: ' Reyes ' })).name).toBe(
      'Dana Reyes'
    );
  });

  it('uses a single name part when the other is missing', () => {
    expect(toTeamMemberView(row({ lastName: null })).name).toBe('Dana');
  });

  it('falls back to the email when there is no name', () => {
    const view = toTeamMemberView(row({ firstName: null, lastName: '  ' }));
    expect(view.name).toBe('dana@northwind.example');
  });

  it('projects only the card fields', () => {
    expect(Object.keys(toTeamMemberView(row())).sort()).toEqual([
      'avatarUrl',
      'email',
      'expert',
      'name',
      'origin',
      'role',
      'userId',
    ]);
  });
});

describe('toTeamMemberView — origin', () => {
  it('is approved, with the approver, when an approval names them', () => {
    const view = toTeamMemberView(
      row({
        approval: {
          approvedAt: APPROVED,
          approverFirstName: 'Sam',
          approverLastName: 'Okafor',
        },
      })
    );
    expect(view.origin).toEqual({ kind: 'approved', at: APPROVED, byName: 'Sam Okafor' });
  });

  it('is joined when the approver has no name', () => {
    const view = toTeamMemberView(
      row({
        approval: { approvedAt: APPROVED, approverFirstName: null, approverLastName: null },
      })
    );
    expect(view.origin).toEqual({ kind: 'joined', at: JOINED });
  });

  it('is invited, with the inviter, for an invite member whose inviter resolved', () => {
    const view = toTeamMemberView(
      row({ joinMethod: 'invite', invitedBy: { firstName: 'Riley', lastName: 'Chen' } })
    );
    expect(view.origin).toEqual({ kind: 'invited', at: JOINED, byName: 'Riley Chen' });
  });

  it('is joined for an invite member whose inviter has no name or is gone', () => {
    expect(toTeamMemberView(row({ joinMethod: 'invite', invitedBy: null })).origin.kind).toBe(
      'joined'
    );
    expect(
      toTeamMemberView(row({ joinMethod: 'invite', invitedBy: { firstName: null, lastName: ' ' } }))
        .origin.kind
    ).toBe('joined');
  });

  it('prefers the approval over an invite when both name someone', () => {
    const view = toTeamMemberView(
      row({
        joinMethod: 'invite',
        invitedBy: { firstName: 'Riley', lastName: 'Chen' },
        approval: { approvedAt: APPROVED, approverFirstName: 'Sam', approverLastName: 'Okafor' },
      })
    );
    expect(view.origin.kind).toBe('approved');
  });

  it('is founded for an owner who created the party', () => {
    expect(toTeamMemberView(row({ role: 'owner', joinMethod: 'owner' })).origin).toEqual({
      kind: 'founded',
      at: JOINED,
    });
    expect(
      toTeamMemberView(row({ role: 'owner', joinMethod: 'personal_workspace' })).origin.kind
    ).toBe('founded');
  });

  it('is joined for a non-owner on a founding join method', () => {
    expect(toTeamMemberView(row({ role: 'member', joinMethod: 'owner' })).origin.kind).toBe(
      'joined'
    );
  });

  it('is joined for an owner who arrived by domain match', () => {
    expect(toTeamMemberView(row({ role: 'owner', joinMethod: 'domain_match' })).origin.kind).toBe(
      'joined'
    );
  });
});

describe('toTeamMemberView — expert standing', () => {
  it('is null when a profile exists but there is nothing to show', () => {
    expect(toTeamMemberView(row({ expert: null, hasExpertProfile: true })).expert).toBeNull();
  });

  it('is not_consulting for a member with no expert profile at all', () => {
    expect(toTeamMemberView(row({ expert: null, hasExpertProfile: false })).expert).toEqual({
      kind: 'not_consulting',
    });
  });

  it('is null for a company member, whose profile fact is not read', () => {
    expect(toTeamMemberView(row({ expert: null, hasExpertProfile: null })).expert).toBeNull();
  });

  it.each(['submitted', 'under_review'] as const)('is applying while %s', (applicationStatus) => {
    const expert = { ratingAverage: '4.5', ratingCount: 3, applicationStatus, rateCents: null };
    expect(toTeamMemberView(row({ expert })).expert).toEqual({ kind: 'applying' });
  });

  it.each(['draft', 'rejected'] as const)(
    'shows nothing for %s, never revealing a decline or reading as "not consulting"',
    (applicationStatus) => {
      const expert = { ratingAverage: '4.5', ratingCount: 3, applicationStatus, rateCents: null };
      expect(toTeamMemberView(row({ expert })).expert).toBeNull();
    }
  );

  it('shows nothing for a profile linked to another agency, not "not consulting"', () => {
    expect(toTeamMemberView(row({ expert: null, hasExpertProfile: true })).expert).toBeNull();
  });

  it('is rated with a parsed numeric rating and review count', () => {
    const expert = {
      ratingAverage: '4.3',
      ratingCount: 12,
      applicationStatus: 'approved' as const,
      rateCents: null,
    };
    expect(toTeamMemberView(row({ expert })).expert).toEqual({
      kind: 'rated',
      rating: 4.3,
      reviewCount: 12,
    });
  });

  it('is new when approved with no reviews', () => {
    const expert = {
      ratingAverage: null,
      ratingCount: 0,
      applicationStatus: 'approved' as const,
      rateCents: null,
    };
    expect(toTeamMemberView(row({ expert })).expert).toEqual({ kind: 'new' });
  });

  it('is new when there is an average but a zero count', () => {
    const expert = {
      ratingAverage: '5.0',
      ratingCount: 0,
      applicationStatus: 'approved' as const,
      rateCents: null,
    };
    expect(toTeamMemberView(row({ expert })).expert).toEqual({ kind: 'new' });
  });
});

describe('toClientRates', () => {
  function rated(
    userId: string,
    applicationStatus: 'approved' | 'draft',
    rateCents: number | null
  ): PartyMemberForSettings {
    return row({
      userId,
      expert: { ratingAverage: null, ratingCount: 0, applicationStatus, rateCents },
    });
  }

  it('applies the 25% Balo fee to an approved teammate’s rate, keyed by user id', () => {
    expect(toClientRates([rated('u-1', 'approved', 1000), rated('u-2', 'approved', 1001)])).toEqual(
      {
        'u-1': 1250,
        'u-2': 1251,
      }
    );
  });

  it('leaves out a teammate with no rate, a zero rate, or a profile that is not approved', () => {
    expect(
      toClientRates([
        rated('u-1', 'approved', null),
        rated('u-2', 'approved', 0),
        rated('u-3', 'draft', 1000),
        row({ userId: 'u-4', expert: null }),
      ])
    ).toEqual({});
  });
});
