import { describe, it, expect } from 'vitest';
import type { TeamMemberView } from '@/lib/team-members/types';
import type { OwnershipMemberDto } from './ownership-types';
import {
  FOOTER_COPY,
  firstName,
  ownershipFooterKind,
  splitOwnership,
  staleTeamError,
  successStatus,
  successToast,
  toOwnershipMemberDto,
  transferChangeLines,
  whoIsToldLine,
} from './ownership-view';

const member = (userId: string, name: string, role: string): OwnershipMemberDto => ({
  userId,
  name,
  email: `${userId}@x.test`,
  role,
  consults: true,
  applying: false,
});

const OWNER = member('o', 'Dana Lee', 'owner');
const ADMIN = member('a', 'Alex Kim', 'admin');
const MEMBER = member('m', 'Sam Roe', 'member');
const EXPERT = member('e', 'Eli Park', 'expert');

describe('toOwnershipMemberDto', () => {
  const view = (expert: TeamMemberView['expert']): TeamMemberView => ({
    userId: 'u1',
    name: 'Eli Park',
    email: 'eli@x.test',
    avatarUrl: null,
    role: 'expert',
    origin: { kind: 'joined', at: new Date(0) },
    expert,
  });

  it('projects only the fields the page needs', () => {
    expect(toOwnershipMemberDto(view({ kind: 'new' }))).toEqual({
      userId: 'u1',
      name: 'Eli Park',
      email: 'eli@x.test',
      role: 'expert',
      consults: true,
      applying: false,
    });
  });

  it('a company member (expert null) consults and is not applying', () => {
    expect(toOwnershipMemberDto(view(null))).toMatchObject({ consults: true, applying: false });
  });

  it('not_consulting clears consults; applying sets applying', () => {
    expect(toOwnershipMemberDto(view({ kind: 'not_consulting' })).consults).toBe(false);
    expect(toOwnershipMemberDto(view({ kind: 'applying' }))).toMatchObject({
      consults: true,
      applying: true,
    });
  });
});

describe('splitOwnership', () => {
  it('finds the owner and sorts teammates admins first, then by name', () => {
    const { owner, teammates } = splitOwnership([MEMBER, EXPERT, OWNER, ADMIN]);
    expect(owner).toBe(OWNER);
    expect(teammates.map((m) => m.userId)).toEqual(['a', 'e', 'm']);
  });

  it('returns a null owner when nobody holds ownership', () => {
    expect(splitOwnership([ADMIN, MEMBER])).toEqual({ owner: null, teammates: [ADMIN, MEMBER] });
  });

  it('handles an empty team', () => {
    expect(splitOwnership([])).toEqual({ owner: null, teammates: [] });
  });
});

describe('firstName', () => {
  it('takes the first word', () => {
    expect(firstName('Dana Lee')).toBe('Dana');
    expect(firstName('Sam')).toBe('Sam');
  });
});

describe('transferChangeLines', () => {
  it('an admin target already manages the scope', () => {
    const lines = transferChangeLines('company', OWNER, ADMIN);
    expect(lines).toEqual([
      [
        'Alex gains',
        'Changing and removing admins. Alex already manages the team, billing and how people join.',
      ],
      ['Dana keeps', 'Admin access: managing the team, billing and how people join.'],
      [
        'Dana loses',
        'Changing or removing admins. Alex can now change Dana’s role or remove Dana from the team.',
      ],
    ]);
  });

  it('a member target gains everything an owner can do', () => {
    expect(transferChangeLines('company', OWNER, MEMBER)[0]).toEqual([
      'Sam gains',
      'Everything an owner can do: managing the team, billing and how people join, and changing or removing admins.',
    ]);
  });

  it('an agency expert target gains the full scope, including payout details', () => {
    const lines = transferChangeLines('agency', OWNER, EXPERT);
    expect(lines[0]?.[1]).toBe(
      'Everything an owner can do: managing the team, the agency’s engagements and its payout details, and changing or removing admins.'
    );
    expect(lines[1]?.[1]).toContain('payout details');
  });

  it('an agency admin target already manages the scope', () => {
    expect(transferChangeLines('agency', OWNER, ADMIN)[0]?.[1]).toContain('already manages');
  });
});

describe('whoIsToldLine', () => {
  it('names the other admins when there are any', () => {
    const other = member('b', 'Bo Chen', 'admin');
    expect(whoIsToldLine('Northwind', OWNER, MEMBER, [OWNER, MEMBER, other])).toBe(
      'Dana Lee, Sam Roe and Northwind’s other admins will be notified.'
    );
  });

  it('does not count the target as another admin', () => {
    expect(whoIsToldLine('Northwind', OWNER, ADMIN, [OWNER, ADMIN, MEMBER])).toBe(
      'Dana Lee and Alex Kim will be notified.'
    );
  });
});

describe('ownershipFooterKind', () => {
  const company = { partyType: 'company', isPersonal: false } as const;
  const agency = { partyType: 'agency', isPersonal: false } as const;
  const base = { party: company, owner: OWNER, teammates: [ADMIN], canTransfer: true };

  it('is null when a transfer can be made', () => {
    expect(ownershipFooterKind(base)).toBeNull();
  });

  it('personal wins over everything', () => {
    expect(
      ownershipFooterKind({
        ...base,
        party: { partyType: 'company', isPersonal: true },
        owner: null,
        teammates: [],
        canTransfer: false,
      })
    ).toBe('personal');
  });

  it('no_owner comes before the teammate and permission arms', () => {
    expect(ownershipFooterKind({ ...base, owner: null, canTransfer: false })).toBe('no_owner');
  });

  it('a lone company owner is a team of one, a lone agency owner an agency of one', () => {
    expect(ownershipFooterKind({ ...base, teammates: [] })).toBe('team_of_one');
    expect(ownershipFooterKind({ ...base, party: agency, teammates: [] })).toBe('agency_of_one');
  });

  it('is view_only without the capability', () => {
    expect(ownershipFooterKind({ ...base, canTransfer: false })).toBe('view_only');
  });
});

describe('FOOTER_COPY', () => {
  const ctx = {
    partyName: 'Northwind',
    ownerFirstName: 'Dana',
    permissionName: 'Transfer party ownership',
  };

  it('words every arm', () => {
    expect(FOOTER_COPY.personal(ctx)).toBe(
      'Northwind is a personal workspace, so it has one person and no team to hand it to.'
    );
    expect(FOOTER_COPY.no_owner(ctx)).toBe(
      'Northwind has no owner on record, so there is no one to transfer from.'
    );
    expect(FOOTER_COPY.agency_of_one(ctx)).toBe(
      'Northwind is an agency of one, so there is no teammate to hand ownership to.'
    );
    expect(FOOTER_COPY.team_of_one(ctx)).toBe(
      'Dana is the only person on the Northwind team. Ownership can only move to someone already on it, so the new owner needs to join first.'
    );
    expect(FOOTER_COPY.view_only(ctx)).toBe(
      'You can see who owns Northwind but not change it. Transferring ownership needs the Transfer party ownership permission.'
    );
  });
});

describe('result copy', () => {
  it('words the stale error, toast and status line', () => {
    expect(staleTeamError('Northwind')).toBe(
      'The Northwind team changed while you were here. Check who the owner is now, then try again.'
    );
    expect(successToast(MEMBER)).toBe('Ownership transferred to Sam Roe');
    expect(successStatus('Northwind', OWNER, MEMBER)).toBe(
      'Ownership transferred. Sam Roe owns Northwind, and Dana Lee is now an admin.'
    );
  });
});
