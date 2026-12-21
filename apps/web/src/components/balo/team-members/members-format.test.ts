import { describe, it, expect } from 'vitest';
import type { PartyInviteView, TeamMemberView } from '@/lib/team-members/types';
import {
  FILTER_FROM,
  askLine,
  candidateLine,
  bringTeamBody,
  joiningByDomainIsOn,
  cardDescription,
  filterMembers,
  firstNameOf,
  handoverCandidates,
  handoverProposalLine,
  handoverRateLine,
  inviteHint,
  isSoloTeam,
  inviteLines,
  joinLine,
  joinedLines,
  pickVisible,
  ratePerMinute,
  removeConfirmBody,
  roleLabel,
  sortMembers,
  standingLine,
  upcomingCaution,
  withArticle,
} from './members-format';

const AT = new Date('2026-07-03T12:00:00.000Z');

function member(over: Partial<TeamMemberView> & { name: string }): TeamMemberView {
  return {
    userId: over.name,
    email: `${over.name.toLowerCase().replaceAll(' ', '.')}@northwind.com`,
    avatarUrl: null,
    role: 'member',
    origin: { kind: 'joined', at: AT },
    expert: null,
    ...over,
  };
}

describe('role display', () => {
  it('labels known roles and passes unknown ones through', () => {
    expect(roleLabel('admin')).toBe('Admin');
    expect(roleLabel('expert')).toBe('Expert');
    expect(roleLabel('guest')).toBe('guest');
  });

  it('picks the article from the label', () => {
    expect(withArticle('admin')).toBe('an admin');
    expect(withArticle('member')).toBe('a member');
    expect(withArticle('expert')).toBe('an expert');
  });
});

describe('role display for a member who does not consult', () => {
  it('reads "Member" for the base agency role, and leaves every other role alone', () => {
    expect(roleLabel('expert', false)).toBe('Member');
    expect(roleLabel('admin', false)).toBe('Admin');
    expect(roleLabel('owner', false)).toBe('Owner');
    expect(roleLabel('guest', false)).toBe('guest');
  });

  it('keeps "Expert" when the member consults, the default', () => {
    expect(roleLabel('expert', true)).toBe('Expert');
    expect(withArticle('expert')).toBe('an expert');
  });

  it('picks the article from the non-consulting label', () => {
    expect(withArticle('expert', false)).toBe('a member');
  });
});

describe('isSoloTeam', () => {
  const consulting = member({ name: 'Dana Reyes', expert: { kind: 'new' } });
  const notConsulting = member({ name: 'Elena Park', expert: { kind: 'not_consulting' } });
  const unlinkedDraft = member({ name: 'Sam Okafor' });

  it('follows the server verdict for an agency, whatever the rows show', () => {
    expect(isSoloTeam('agency', [consulting], true)).toBe(true);
    expect(isSoloTeam('agency', [consulting, notConsulting], false)).toBe(false);
  });

  it('is not solo for a lone owner who does not consult', () => {
    expect(isSoloTeam('agency', [notConsulting], false)).toBe(false);
  });

  it('is not solo for a lone owner with an unlinked draft: no profile anywhere is counted', () => {
    expect(isSoloTeam('agency', [unlinkedDraft], false)).toBe(false);
  });

  it('reads an absent verdict as not solo', () => {
    expect(isSoloTeam('agency', [consulting], undefined)).toBe(false);
  });

  it('is solo for a company of one, whatever its standing or verdict', () => {
    expect(isSoloTeam('company', [notConsulting], undefined)).toBe(true);
    expect(isSoloTeam('company', [consulting, notConsulting], true)).toBe(false);
  });
});

describe('sortMembers / filterMembers', () => {
  const people = [
    member({ name: 'Zoe Park' }),
    member({ name: 'Ann Lee', role: 'admin' }),
    member({ name: 'Bo Kim' }),
    member({ name: 'Jordan Ellis', role: 'owner' }),
    member({ name: 'Cy Ray', role: 'admin' }),
  ];

  it('orders owner, admins, then the rest — each by name — without mutating the input', () => {
    const before = people.map((p) => p.name);
    expect(sortMembers(people).map((p) => p.name)).toEqual([
      'Jordan Ellis',
      'Ann Lee',
      'Cy Ray',
      'Bo Kim',
      'Zoe Park',
    ]);
    expect(people.map((p) => p.name)).toEqual(before);
  });

  it('filters by name or email, trimmed and case-insensitive', () => {
    expect(filterMembers(people, '  ZOE ').map((p) => p.name)).toEqual(['Zoe Park']);
    expect(filterMembers(people, 'bo.kim@').map((p) => p.name)).toEqual(['Bo Kim']);
    expect(filterMembers(people, 'nobody')).toEqual([]);
  });

  it('returns everyone for a blank query', () => {
    expect(filterMembers(people, '   ')).toHaveLength(people.length);
  });
});

describe('pickVisible', () => {
  const many = Array.from({ length: 14 }, (_, i) => member({ name: `Person ${i + 10}` }));

  it('shows everything and no filter at or below the threshold', () => {
    const eight = many.slice(0, FILTER_FROM);
    expect(pickVisible(eight, '', false)).toMatchObject({ long: false, noMatch: false });
    expect(pickVisible(eight, '', false).visible).toHaveLength(8);
  });

  it('collapses a long list to the first rows until expanded', () => {
    expect(pickVisible(many, '', false)).toMatchObject({ long: true, searching: false });
    expect(pickVisible(many, '', false).visible).toHaveLength(FILTER_FROM);
    expect(pickVisible(many, '', true).visible).toHaveLength(14);
  });

  it('ignores the collapse while searching and reports no match', () => {
    expect(pickVisible(many, 'person 1', false).visible).toHaveLength(10);
    expect(pickVisible(many, 'zzz', false)).toMatchObject({ visible: [], noMatch: true });
  });
});

describe('joinedLines', () => {
  it('words each origin and attributes an approver once', () => {
    const lines = joinedLines(
      [
        member({ name: 'A', origin: { kind: 'founded', at: AT } }),
        member({ name: 'B', origin: { kind: 'approved', at: AT, byName: 'Dana Reyes' } }),
        member({ name: 'C', origin: { kind: 'approved', at: AT, byName: 'Dana Reyes' } }),
        member({ name: 'D', origin: { kind: 'joined', at: AT } }),
      ],
      'Northwind'
    );
    const iso = AT.toISOString();
    expect(lines).toEqual([
      { lead: 'Set up the team,', iso },
      { lead: 'Approved by Dana Reyes @ Northwind,', iso },
      { lead: 'Approved by Dana Reyes,', iso },
      { lead: 'Joined', iso },
    ]);
  });
});

describe('invite lines', () => {
  const sentAt = new Date(Date.now() - 5 * 24 * 60 * 60 * 1000);
  const invite = (id: string, invitedByName: string): PartyInviteView => ({
    id,
    email: `${id}@northwind.com`,
    invitedByName,
    sentAt,
  });

  it('words an invited member by who invited them', () => {
    const [line] = joinedLines(
      [member({ name: 'A', origin: { kind: 'invited', at: AT, byName: 'Dana Reyes' } })],
      'Northwind'
    );
    expect(line).toEqual({ lead: 'Invited by Dana Reyes @ Northwind,', iso: AT.toISOString() });
  });

  it('dates a waiting invite by its latest send', () => {
    const [line] = inviteLines([invite('casey', 'Riley Chen')], 'Northwind', new Set());
    expect(line).toEqual({ lead: 'Invited by Riley Chen @ Northwind,', iso: sentAt.toISOString() });
  });

  it('attributes a name once across members and invites sharing a seen set', () => {
    const seen = new Set<string>();
    const [approved] = joinedLines(
      [member({ name: 'A', origin: { kind: 'approved', at: AT, byName: 'Dana Reyes' } })],
      'Northwind',
      seen
    );
    const lines = inviteLines(
      [invite('casey', 'Dana Reyes'), invite('lee', 'Riley Chen'), invite('sam', 'Riley Chen')],
      'Northwind',
      seen
    );
    expect(approved?.lead).toBe('Approved by Dana Reyes @ Northwind,');
    expect(lines.map((l) => l.lead)).toEqual([
      'Invited by Dana Reyes,',
      'Invited by Riley Chen @ Northwind,',
      'Invited by Riley Chen,',
    ]);
  });
});

describe('invite copy', () => {
  const text = (segments: ReturnType<typeof joinLine>): string =>
    segments.map((s) => s.text).join('');

  it('says joining is by invitation only when Off and invites are on', () => {
    expect(text(joinLine('company', 'off', 'northwind.com', true))).toBe(
      'Joining by domain is off. People join by invitation only.'
    );
    expect(text(joinLine('company', 'off', 'northwind.com', false))).toMatch(/switch it back on/);
  });

  it('leaves the on-mode join lines unchanged when invites are on', () => {
    expect(text(joinLine('company', 'auto', 'northwind.com', true))).toBe(
      text(joinLine('company', 'auto', 'northwind.com'))
    );
  });

  it('invites by email or link when joining by domain is on', () => {
    expect(bringTeamBody('company', 'northwind.com', 'request', true)).toBe(
      'Invite colleagues by their @northwind.com email, or share the sign-up link. Either way they land here with you.'
    );
    expect(bringTeamBody('agency', 'lattice.co', null, true)).toBe(
      'Invite experts by their @lattice.co email, or share the sign-up link. Either way they land here with you.'
    );
  });

  it('drops the sign-up link from the invitation when joining is Off', () => {
    const body = bringTeamBody('company', 'northwind.com', 'off', true);
    expect(body).toBe(
      'Invite colleagues by their @northwind.com email and they land here with you.'
    );
    expect(body).not.toMatch(/sign-up link/);
  });

  it('falls back to the support copy with invites on but no domain', () => {
    expect(bringTeamBody('company', null, 'auto', true)).toMatch(/through Balo support/);
  });

  it('words the composer hint per party and join mode', () => {
    expect(inviteHint('agency', 'Lattice', null)).toBe(
      'They get an email with a link to sign up and apply as an expert with Lattice.'
    );
    expect(inviteHint('company', 'Northwind', 'request')).toBe(
      'They get an email with a link to join Northwind, and skip the approval wait.'
    );
    expect(inviteHint('company', 'Northwind', 'auto')).toBe(
      'They get an email with a link to join Northwind.'
    );
    expect(inviteHint('company', 'Northwind', 'off')).toBe(
      'They get an email with a link to join Northwind.'
    );
  });
});

describe('askLine', () => {
  it('names the first two managers', () => {
    const sorted = sortMembers([
      member({ name: 'Jordan Ellis', role: 'owner' }),
      member({ name: 'Riley Chen', role: 'admin' }),
      member({ name: 'Priya Anand', role: 'admin' }),
      member({ name: 'Bo Kim' }),
    ]);
    expect(askLine(sorted)).toBe('Need a change? Ask Jordan Ellis or Priya Anand.');
  });

  it('names a single manager', () => {
    expect(askLine([member({ name: 'Jordan Ellis', role: 'owner' }), member({ name: 'Bo' })])).toBe(
      'Need a change? Ask Jordan Ellis.'
    );
  });

  it('falls back when nobody manages', () => {
    expect(askLine([member({ name: 'Bo' })])).toBe('Need a change? Ask an owner or admin.');
  });
});

describe('copy', () => {
  it('describes each party', () => {
    expect(cardDescription('company', 'Northwind')).toMatch(/book consultations.*Northwind/);
    expect(cardDescription('agency', 'Lattice')).toBe('Experts who deliver work as Lattice.');
  });

  it.each([
    ['company', 'auto', 'People who sign up with a verified @northwind.com email join right away.'],
    [
      'company',
      'request',
      'People who sign up with a verified @northwind.com email ask to join, and wait here for approval.',
    ],
    [
      'company',
      'off',
      'Joining by domain is off, so the team stays as it is until you switch it back on.',
    ],
    [
      'company',
      null,
      'Joining by domain is off, so the team stays as it is until you switch it back on.',
    ],
    [
      'agency',
      null,
      'Experts who sign up with a verified @northwind.com email join your team right away.',
    ],
  ] as const)('joinLine %s / %s', (party, mode, expected) => {
    const text = joinLine(party, mode, 'northwind.com')
      .map((s) => s.text)
      .join('');
    expect(text).toBe(expected);
  });

  it('marks the domain strong and falls back without one', () => {
    expect(joinLine('company', 'auto', 'northwind.com').filter((s) => s.strong)).toEqual([
      { text: '@northwind.com', strong: true },
    ]);
    expect(joinLine('company', 'auto', null)).toEqual([
      { text: expect.stringMatching(/through Balo support/) },
    ]);
  });

  it('words the solo invitation per party, with a fallback and no domain', () => {
    expect(bringTeamBody('company', 'northwind.com', 'request')).toBe(
      'Colleagues who sign up with a verified @northwind.com email land here with you.'
    );
    expect(bringTeamBody('agency', 'lattice.co', null)).toMatch(/^Experts who sign up/);
    expect(bringTeamBody('company', null, 'auto')).toMatch(/through Balo support/);
  });

  it('does not promise colleagues land here when a company has joining off', () => {
    expect(bringTeamBody('company', 'northwind.com', 'off')).toMatch(/Joining by domain is off/);
    expect(bringTeamBody('company', 'northwind.com', 'off')).not.toMatch(/land here with you/);
  });

  it('makes no join-mode claim to a company viewer who was never sent the mode', () => {
    const body = bringTeamBody('company', 'northwind.com', null);
    expect(body).toBe('Owners and admins choose how colleagues join the team.');
    expect(body).not.toMatch(/Switch it on|land here with you/);
  });

  it('knows when joining by domain is on', () => {
    expect(joiningByDomainIsOn('agency', null)).toBe(true);
    expect(joiningByDomainIsOn('company', 'auto')).toBe(true);
    expect(joiningByDomainIsOn('company', 'request')).toBe(true);
    expect(joiningByDomainIsOn('company', 'off')).toBe(false);
    expect(joiningByDomainIsOn('company', null)).toBe(false);
  });
});

describe('removal copy (BAL-690)', () => {
  it.each([
    ['Sam Okafor', 'Sam'],
    ['  Priya  Anand ', 'Priya'],
    ['Cher', 'Cher'],
  ])('firstNameOf(%j) is %j', (name, first) => {
    expect(firstNameOf(name)).toBe(first);
  });

  it('falls back to the whole value when there is no word', () => {
    expect(firstNameOf('')).toBe('');
  });

  it('words the confirm body', () => {
    expect(removeConfirmBody('Sam', 'Northwind')).toBe(
      "Sam loses access to Northwind's cases, projects and credits. Their Balo account stays open."
    );
  });

  it.each([
    [
      1,
      'Sam has 1 upcoming consultation. It stays booked, so someone else at Northwind will need to join.',
    ],
    [
      3,
      'Sam has 3 upcoming consultations. They stay booked, so someone else at Northwind will need to join.',
    ],
  ])('words the caution for %i consultation(s)', (count, text) => {
    expect(upcomingCaution('Sam', count, 'Northwind')).toBe(text);
  });
});

describe('handoverCandidates', () => {
  function member(
    userId: string,
    name: string,
    role: string,
    expert: TeamMemberView['expert']
  ): TeamMemberView {
    return {
      userId,
      name,
      email: `${userId}@lattice.com`,
      avatarUrl: null,
      role,
      origin: { kind: 'joined', at: AT },
      expert,
    };
  }

  const MEMBERS = [
    member('ana', 'Ana Ruiz', 'expert', { kind: 'new' }),
    member('sam', 'Sam Okafor', 'owner', { kind: 'rated', rating: 4.8, reviewCount: 12 }),
    member('lee', 'Lee Park', 'expert', { kind: 'applying' }),
    member('kim', 'Kim Wu', 'admin', { kind: 'not_consulting' }),
    member('jo', 'Jo Bell', 'expert', null),
  ];

  it('keeps only rated and new members, in the card order, tagging the viewer', () => {
    expect(handoverCandidates(MEMBERS, 'sam')).toEqual([
      {
        userId: 'sam',
        name: 'Sam Okafor',
        isViewer: true,
        standing: { kind: 'rated', rating: 4.8, reviewCount: 12 },
      },
      { userId: 'ana', name: 'Ana Ruiz', isViewer: false, standing: { kind: 'new' } },
    ]);
  });

  it('offers nobody when no member is an approved expert', () => {
    expect(
      handoverCandidates(
        MEMBERS.filter((m) => ['lee', 'kim', 'jo'].includes(m.userId)),
        'sam'
      )
    ).toEqual([]);
  });

  it('does not mutate its input', () => {
    const before = MEMBERS.map((m) => m.userId);
    handoverCandidates(MEMBERS, 'sam');
    expect(MEMBERS.map((m) => m.userId)).toEqual(before);
  });
});

describe('standingLine', () => {
  it.each([
    [{ kind: 'rated', rating: 4.8, reviewCount: 12 } as const, 2, '4.8 from 12 reviews, 2 active'],
    [{ kind: 'rated', rating: 5, reviewCount: 1 } as const, 0, '5.0 from 1 review'],
    [{ kind: 'new' } as const, 0, 'New to Balo'],
    [{ kind: 'new' } as const, 3, 'New to Balo, 3 active'],
  ])('%j with %i active reads %s', (standing, active, expected) => {
    expect(standingLine(standing, active)).toBe(expected);
  });
});

describe('ratePerMinute', () => {
  it('formats minor units as dollars per minute', () => {
    expect(ratePerMinute(1250)).toBe('A$12.50/min');
  });
});

describe('candidateLine', () => {
  const standing = { kind: 'new' } as const;

  it('is the standing line alone with no rate', () => {
    expect(candidateLine(standing, 2)).toBe('New to Balo, 2 active');
  });

  it('appends the client rate after the standing line', () => {
    expect(candidateLine(standing, 2, 1250)).toBe('New to Balo, 2 active · A$12.50/min');
  });
});

describe('handoverRateLine', () => {
  it('states the new rate and the former one when they differ', () => {
    expect(handoverRateLine('Ana Ruiz', 1250, 1000)).toBe(
      'Ana’s rate is A$12.50/min from the next consultation (was A$10.00/min).'
    );
  });

  it.each([
    ['unknown', null],
    ['unchanged', 1250],
  ])('leaves out the former rate when it is %s', (_label, previous) => {
    expect(handoverRateLine('Ana Ruiz', 1250, previous)).toBe(
      'Ana’s rate is A$12.50/min from the next consultation.'
    );
  });

  it('uses a single-word name whole', () => {
    expect(handoverRateLine('Ana', 1250, null)).toBe(
      'Ana’s rate is A$12.50/min from the next consultation.'
    );
  });
});

describe('handoverProposalLine', () => {
  it('says what moves, what the client gets, the cancelled call and that they are told', () => {
    expect(handoverProposalLine('Dana Cole', 'Northwind', 'Ana Ruiz')).toBe(
      'We’ll copy Dana Cole’s proposal to Ana Ruiz and let Northwind know. Northwind keeps the earlier conversation to read, and Ana Ruiz starts a fresh one. If Northwind had a call booked with Dana Cole, we’ll cancel it so they can book Ana Ruiz instead. Any link already shared to the proposal stops working.'
    );
  });
});
