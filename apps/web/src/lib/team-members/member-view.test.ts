import { describe, it, expect } from 'vitest';
import type { PartyMemberForSettings } from '@balo/db';
import { toTeamMemberView } from './member-view';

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
    expert: null,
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
  it('is null with no profile', () => {
    expect(toTeamMemberView(row({ expert: null })).expert).toBeNull();
  });

  it.each(['submitted', 'under_review'] as const)('is applying while %s', (applicationStatus) => {
    const expert = { ratingAverage: '4.5', ratingCount: 3, applicationStatus };
    expect(toTeamMemberView(row({ expert })).expert).toEqual({ kind: 'applying' });
  });

  it.each(['draft', 'rejected'] as const)(
    'shows nothing for %s, never revealing a decline',
    (applicationStatus) => {
      const expert = { ratingAverage: '4.5', ratingCount: 3, applicationStatus };
      expect(toTeamMemberView(row({ expert })).expert).toBeNull();
    }
  );

  it('is rated with a parsed numeric rating and review count', () => {
    const expert = {
      ratingAverage: '4.3',
      ratingCount: 12,
      applicationStatus: 'approved' as const,
    };
    expect(toTeamMemberView(row({ expert })).expert).toEqual({
      kind: 'rated',
      rating: 4.3,
      reviewCount: 12,
    });
  });

  it('is new when approved with no reviews', () => {
    const expert = { ratingAverage: null, ratingCount: 0, applicationStatus: 'approved' as const };
    expect(toTeamMemberView(row({ expert })).expert).toEqual({ kind: 'new' });
  });

  it('is new when there is an average but a zero count', () => {
    const expert = { ratingAverage: '5.0', ratingCount: 0, applicationStatus: 'approved' as const };
    expect(toTeamMemberView(row({ expert })).expert).toEqual({ kind: 'new' });
  });
});
