import { describe, expect, it } from 'vitest';
import { ExtractError, type LandedRecord } from '../contract';
import { planAccounts, type PlanAccountsInput } from './plan-accounts';
import type { AccountPlan, PlannedCompany } from './types';

function day(n: number): Date {
  return new Date(Date.UTC(2022, 0, n));
}

interface UserSpec {
  id: string;
  email?: string | null;
  company?: string | null;
  first?: string;
  role?: string;
  expert?: boolean;
  verified?: boolean;
  day?: number;
  extra?: Record<string, unknown>;
}

function user(spec: UserSpec): LandedRecord {
  const email = spec.email === undefined ? `${spec.id}@acme.test` : spec.email;
  return {
    bubbleId: spec.id,
    createdDate: day(spec.day ?? 1),
    modifiedDate: null,
    payload: {
      authentication: { email: { email } },
      Company: spec.company ?? undefined,
      'Name: First': spec.first,
      'Role: Active': spec.role,
      'Profile: Expert': spec.expert === true ? 'expert-profile' : undefined,
      '⚙️ Email confirmed': spec.verified,
      ...spec.extra,
    },
  };
}

interface CompanySpec {
  id: string;
  name?: string;
  admin?: string;
  staff?: string[];
  domain?: string;
  day?: number;
}

function company(spec: CompanySpec): LandedRecord {
  return {
    bubbleId: spec.id,
    createdDate: day(spec.day ?? 1),
    modifiedDate: null,
    payload: {
      Name: spec.name,
      Admin: spec.admin,
      Staff: spec.staff,
      '🆕 Company Domain': spec.domain,
    },
  };
}

function plan(
  users: UserSpec[],
  companies: CompanySpec[],
  excludedEmails: string[] = []
): AccountPlan {
  const input: PlanAccountsInput = {
    users: users.map(user),
    companies: companies.map(company),
    excludedEmails: new Set(excludedEmails),
  };
  return planAccounts(input);
}

function byId(
  result: AccountPlan,
  id: string,
  entity: PlannedCompany['entity'] = 'company'
): PlannedCompany {
  const found = result.companies.find((c) => c.bubbleId === id && c.entity === entity);
  if (found === undefined) throw new Error(`no ${entity} ${id}`);
  return found;
}

function kinds(result: AccountPlan): string[] {
  return result.exceptions.map((e) => `${e.kind}:${e.bubbleId}`).sort();
}

describe('planAccounts: organisation rule', () => {
  it('makes a company with two members an organisation', () => {
    const result = plan(
      [
        { id: 'u1', company: 'c1' },
        { id: 'u2', company: 'c1' },
      ],
      [{ id: 'c1', name: 'Acme Pty', admin: 'u1', staff: ['u1', 'u2'] }]
    );
    expect(byId(result, 'c1')).toMatchObject({ isPersonal: false, name: 'Acme Pty' });
    expect(result.counts.organisations).toBe(1);
  });

  it('makes a single non-expert member with a company domain an organisation', () => {
    const result = plan(
      [{ id: 'u1', company: 'c1' }],
      [{ id: 'c1', name: 'Solo', admin: 'u1', staff: ['u1'], domain: 'solo-corp.com' }]
    );
    expect(byId(result, 'c1').isPersonal).toBe(false);
  });

  it.each([
    ['an expert member', { expert: true }, 'solo-corp.com'],
    ['no company domain', {}, undefined],
    ['a blank company domain', {}, '  '],
  ])('keeps a single member with %s personal', (_label, userExtra, domain) => {
    const result = plan(
      [{ id: 'u1', company: 'c1', ...userExtra }],
      [{ id: 'c1', name: 'Solo', admin: 'u1', staff: ['u1'], domain }]
    );
    expect(byId(result, 'c1')).toMatchObject({ isPersonal: true, claimDomain: null });
    expect(result.counts.personalCompanies).toBe(1);
  });

  it('counts membership after exclusions, so one remaining member is not an organisation', () => {
    const result = plan(
      [
        { id: 'u1', company: 'c1' },
        { id: 'u2', company: 'c1', email: 'tester@revido.io' },
      ],
      [{ id: 'c1', name: 'Mixed', admin: 'u1', staff: ['u1', 'u2'] }]
    );
    expect(byId(result, 'c1').isPersonal).toBe(true);
    expect(byId(result, 'c1').members).toHaveLength(1);
  });
});

describe('planAccounts: owner selection', () => {
  it('uses the Admin when that user is a member', () => {
    const result = plan(
      [
        { id: 'u1', company: 'c1', day: 1 },
        { id: 'u2', company: 'c1', day: 2 },
      ],
      [{ id: 'c1', name: 'A', admin: 'u2', staff: ['u1', 'u2'] }]
    );
    const roles = Object.fromEntries(
      byId(result, 'c1').members.map((m) => [m.userBubbleId, m.role])
    );
    expect(roles).toEqual({ u1: 'member', u2: 'owner' });
    expect(result.exceptions.filter((e) => e.kind === 'company_admin_not_member')).toEqual([]);
  });

  it.each([
    ['an Admin who is not a member', 'outsider'],
    ['no Admin', undefined],
  ])('falls back to the earliest member with %s and reports it', (_label, admin) => {
    const result = plan(
      [
        { id: 'u2', company: 'c1', day: 3 },
        { id: 'u1', company: 'c1', day: 2 },
        { id: 'u3', company: 'c1', day: 2 },
      ],
      [{ id: 'c1', name: 'A', admin, staff: ['u1', 'u2', 'u3'] }]
    );
    const owner = byId(result, 'c1').members.find((m) => m.role === 'owner');
    expect(owner?.userBubbleId).toBe('u1');
    expect(kinds(result)).toContain('company_admin_not_member:c1');
  });

  it('gives the owner the personal_workspace join method and the later of both created dates', () => {
    const result = plan(
      [{ id: 'u1', company: 'c1', day: 5 }],
      [{ id: 'c1', name: 'A', admin: 'u1', staff: ['u1'], day: 9 }]
    );
    expect(byId(result, 'c1').members[0]).toEqual({
      userBubbleId: 'u1',
      role: 'owner',
      joinMethod: 'personal_workspace',
      joinedAt: day(9),
      setActiveWhenUnset: false,
    });
  });
});

describe('planAccounts: other members', () => {
  const users: UserSpec[] = [
    { id: 'owner', company: 'c1', email: 'owner@acme.com', verified: true, day: 1 },
    { id: 'adm', company: 'c1', email: 'adm@acme.com', role: 'client-admin', day: 2 },
    { id: 'dom', company: 'c1', email: 'dom@ACME.com', role: 'client-staff', day: 3 },
    { id: 'inv', company: 'c1', email: 'inv@gmail.com', day: 4 },
  ];
  const companies: CompanySpec[] = [
    {
      id: 'c1',
      name: 'Acme',
      admin: 'owner',
      staff: ['owner', 'adm', 'dom', 'inv'],
      domain: '@Acme.com.',
    },
  ];

  it('maps roles and join methods against the claimed domain', () => {
    const members = Object.fromEntries(
      byId(plan(users, companies), 'c1').members.map((m) => [m.userBubbleId, m])
    );
    expect(members.adm).toMatchObject({ role: 'admin', joinMethod: 'domain_match' });
    expect(members.dom).toMatchObject({ role: 'member', joinMethod: 'domain_match' });
    expect(members.inv).toMatchObject({ role: 'member', joinMethod: 'invite' });
  });

  it('marks non-owner organisation memberships to become the active company', () => {
    const members = byId(plan(users, companies), 'c1').members;
    expect(
      members
        .filter((m) => m.setActiveWhenUnset)
        .map((m) => m.userBubbleId)
        .sort()
    ).toEqual(['adm', 'dom', 'inv']);
  });

  it('uses the invite join method when the domain was not claimed', () => {
    const result = plan(users, [{ ...companies[0]!, domain: 'gmail.com' }]);
    const dom = byId(result, 'c1').members.find((m) => m.userBubbleId === 'inv');
    expect(dom?.joinMethod).toBe('invite');
    expect(byId(result, 'c1').claimDomain).toBeNull();
  });
});

describe('planAccounts: exclusions, duplicates and missing emails', () => {
  it('drops excluded users, test domains and listed emails, and counts them', () => {
    const result = plan(
      [
        { id: 'u1', email: 'a@revido.io' },
        { id: 'u2', email: 'b@revido.co' },
        { id: 'u3', email: 'listed@acme.com' },
        { id: 'u4', email: 'keep@acme.com' },
      ],
      [],
      ['listed@acme.com']
    );
    expect(result.users.map((u) => u.bubbleId)).toEqual(['u4']);
    expect(result.counts.usersExcluded).toBe(3);
    expect(result.counts.usersToLoad).toBe(1);
  });

  it('reports a user with no email and loads nothing for it', () => {
    const result = plan([{ id: 'u1', email: null }, { id: 'u2' }], []);
    expect(result.users.map((u) => u.bubbleId)).toEqual(['u2']);
    expect(kinds(result)).toEqual(['user_company_missing:u2', 'user_no_email:u1']);
    expect(result.counts.usersNoEmail).toBe(1);
  });

  it('reports every copy of a duplicate email and loads none of them', () => {
    const result = plan(
      [
        { id: 'u1', email: 'dup@acme.com' },
        { id: 'u2', email: 'DUP@acme.com' },
        { id: 'u3', email: 'ok@acme.com' },
      ],
      []
    );
    expect(result.users.map((u) => u.bubbleId)).toEqual(['u3']);
    expect(kinds(result)).toEqual([
      'user_company_missing:u3',
      'user_duplicate_email:u1',
      'user_duplicate_email:u2',
    ]);
    expect(result.counts.usersDuplicateEmail).toBe(2);
  });

  it('reports a company whose members were all excluded as company_excluded', () => {
    const result = plan(
      [
        { id: 'u1', company: 'c1', email: 'a@revido.io' },
        { id: 'u2', company: 'c1', email: 'b@revido.co' },
      ],
      [{ id: 'c1', name: 'Test', admin: 'u1', staff: ['u1', 'u2'] }]
    );
    expect(result.companies).toEqual([]);
    expect(kinds(result)).toEqual(['company_excluded:c1']);
    expect(result.counts.companiesExcluded).toBe(1);
  });

  it.each([
    ['no users at all', [] as UserSpec[]],
    ['only a user without an email', [{ id: 'u1', company: 'c1', email: null }]],
    [
      'an excluded and a duplicate-email user',
      [
        { id: 'u1', company: 'c1', email: 'x@revido.io' },
        { id: 'u2', company: 'c1', email: 'd@acme.com' },
        { id: 'u3', company: 'c1', email: 'd@acme.com' },
      ],
    ],
  ])('reports a company with %s as company_no_member', (_label, users) => {
    const result = plan(users, [{ id: 'c1', name: 'Empty' }]);
    expect(result.companies.filter((c) => c.entity === 'company')).toEqual([]);
    expect(kinds(result)).toContain('company_no_member:c1');
    expect(result.counts.companiesNoMember).toBe(1);
  });
});

describe('planAccounts: staff list', () => {
  it('reports a Staff list that differs from the users whose Company is the company', () => {
    const result = plan(
      [
        { id: 'u1', company: 'c1' },
        { id: 'u2', company: 'c1' },
      ],
      [{ id: 'c1', name: 'A', admin: 'u1', staff: ['u1'] }]
    );
    expect(kinds(result)).toContain('company_staff_mismatch:c1');
  });

  it('compares against the users before exclusion', () => {
    const result = plan(
      [
        { id: 'u1', company: 'c1' },
        { id: 'u2', company: 'c1', email: 'x@revido.io' },
      ],
      [{ id: 'c1', name: 'A', admin: 'u1', staff: ['u2', 'u1'] }]
    );
    expect(kinds(result)).not.toContain('company_staff_mismatch:c1');
  });
});

describe('planAccounts: domains', () => {
  const twoMembers = (
    company: string,
    a: string,
    b: string,
    domain = `x-${company}.com`,
    ownerVerified = true
  ): UserSpec[] => [
    { id: a, company, email: `${a}@${domain}`, verified: ownerVerified },
    { id: b, company, email: `${b}@${domain}` },
  ];

  it('claims a normalised domain for the owner as actor', () => {
    const result = plan(twoMembers('c1', 'u1', 'u2', 'acme-corp.com'), [
      { id: 'c1', name: 'A', admin: 'u1', staff: ['u1', 'u2'], domain: ' @Acme-Corp.com. ' },
    ]);
    expect(byId(result, 'c1').claimDomain).toEqual({
      domain: 'acme-corp.com',
      actorBubbleId: 'u1',
    });
    expect(result.counts.domainsClaimed).toBe(1);
  });

  it('does not claim a freemail domain and reports it', () => {
    const result = plan(twoMembers('c1', 'u1', 'u2', 'gmail.com'), [
      { id: 'c1', name: 'A', admin: 'u1', staff: ['u1', 'u2'], domain: 'gmail.com' },
    ]);
    expect(byId(result, 'c1')).toMatchObject({ isPersonal: false, claimDomain: null });
    expect(kinds(result)).toContain('org_domain_blocked:c1');
    expect(result.counts.domainsBlocked).toBe(1);
  });

  it('does not claim a domain for a personal company', () => {
    const result = plan(
      [{ id: 'u1', company: 'c1', expert: true }],
      [{ id: 'c1', name: 'Expert Co', admin: 'u1', staff: ['u1'], domain: 'expert-co.com' }]
    );
    expect(byId(result, 'c1').claimDomain).toBeNull();
    expect(result.counts.domainsClaimed).toBe(0);
  });

  it('gives a shared domain to the organisation with most members', () => {
    const result = plan(
      [
        ...twoMembers('c1', 'u1', 'u2', 'shared.com'),
        ...twoMembers('c2', 'u3', 'u4', 'shared.com'),
        { id: 'u5', company: 'c2', email: 'u5@shared.com' },
      ],
      [
        { id: 'c1', name: 'One', admin: 'u1', staff: ['u1', 'u2'], domain: 'shared.com', day: 1 },
        {
          id: 'c2',
          name: 'Two',
          admin: 'u3',
          staff: ['u3', 'u4', 'u5'],
          domain: 'shared.com',
          day: 2,
        },
      ]
    );
    expect(byId(result, 'c2').claimDomain?.domain).toBe('shared.com');
    expect(byId(result, 'c1').claimDomain).toBeNull();
    expect(kinds(result)).toContain('org_domain_shared_lost:c1');
    expect(result.counts).toMatchObject({ domainsClaimed: 1, domainsSharedLost: 1 });
  });

  it('breaks a member-count tie by the oldest company, then the lowest Bubble id', () => {
    const users = [
      ...twoMembers('cb', 'u1', 'u2', 'shared.com'),
      ...twoMembers('ca', 'u3', 'u4', 'shared.com'),
    ];
    const older = plan(users, [
      { id: 'cb', name: 'B', admin: 'u1', staff: ['u1', 'u2'], domain: 'shared.com', day: 1 },
      { id: 'ca', name: 'A', admin: 'u3', staff: ['u3', 'u4'], domain: 'shared.com', day: 2 },
    ]);
    expect(byId(older, 'cb').claimDomain).not.toBeNull();
    expect(byId(older, 'ca').claimDomain).toBeNull();
    const sameAge = plan(users, [
      { id: 'cb', name: 'B', admin: 'u1', staff: ['u1', 'u2'], domain: 'shared.com', day: 1 },
      { id: 'ca', name: 'A', admin: 'u3', staff: ['u3', 'u4'], domain: 'shared.com', day: 1 },
    ]);
    expect(byId(sameAge, 'ca').claimDomain).not.toBeNull();
    expect(byId(sameAge, 'cb').claimDomain).toBeNull();
  });

  it.each([
    ['the owner email is not verified', twoMembers('c1', 'u1', 'u2', 'acme-corp.com', false)],
    ['the owner email is on another domain', twoMembers('c1', 'u1', 'u2', 'other-corp.com')],
  ])('claims nothing and reports domain_unproven when %s', (_label, users) => {
    const result = plan(users, [
      { id: 'c1', name: 'A', admin: 'u1', staff: ['u1', 'u2'], domain: 'acme-corp.com' },
    ]);
    expect(byId(result, 'c1')).toMatchObject({ isPersonal: false, claimDomain: null });
    expect(kinds(result)).toContain('domain_unproven:c1');
    expect(result.counts).toMatchObject({ domainsClaimed: 0, domainsUnproven: 1 });
  });

  it('judges the owner email against the normalised Company Domain', () => {
    const result = plan(
      [
        { id: 'u1', company: 'c1', email: 'u1@Acme-Corp.com', verified: true },
        { id: 'u2', company: 'c1', email: 'u2@acme-corp.com' },
      ],
      [{ id: 'c1', name: 'A', admin: 'u1', staff: ['u1', 'u2'], domain: ' @ACME-CORP.com. ' }]
    );
    expect(byId(result, 'c1').claimDomain?.domain).toBe('acme-corp.com');
    expect(kinds(result)).not.toContain('domain_unproven:c1');
  });

  it('gives other members the invite join method when the domain is unproven', () => {
    const result = plan(twoMembers('c1', 'u1', 'u2', 'acme-corp.com', false), [
      { id: 'c1', name: 'A', admin: 'u1', staff: ['u1', 'u2'], domain: 'acme-corp.com' },
    ]);
    const other = byId(result, 'c1').members.find((m) => m.userBubbleId === 'u2');
    expect(other?.joinMethod).toBe('invite');
  });

  it('runs the shared-domain tie-break only among organisations that prove the domain', () => {
    const result = plan(
      [
        ...twoMembers('big', 'b1', 'b2', 'shared.com', false),
        { id: 'b3', company: 'big', email: 'b3@shared.com' },
        ...twoMembers('small', 's1', 's2', 'shared.com'),
      ],
      [
        { id: 'big', name: 'Big', admin: 'b1', staff: ['b1', 'b2', 'b3'], domain: 'shared.com' },
        { id: 'small', name: 'Small', admin: 's1', staff: ['s1', 's2'], domain: 'shared.com' },
      ]
    );
    expect(byId(result, 'small').claimDomain?.domain).toBe('shared.com');
    expect(byId(result, 'big').claimDomain).toBeNull();
    expect(kinds(result)).toContain('domain_unproven:big');
    expect(kinds(result)).not.toContain('org_domain_shared_lost:big');
    expect(result.counts).toMatchObject({
      domainsClaimed: 1,
      domainsUnproven: 1,
      domainsSharedLost: 0,
    });
  });
});

describe('planAccounts: workspaces', () => {
  it('names a personal company from the Bubble Name, or from the owner first name', () => {
    const result = plan(
      [
        { id: 'u1', company: 'c1', first: 'Dana' },
        { id: 'u2', company: 'c2' },
        { id: 'u3', company: 'c3', first: 'Lee' },
      ],
      [
        { id: 'c1', name: '  Named Co  ', admin: 'u1', staff: ['u1'] },
        { id: 'c2', admin: 'u2', staff: ['u2'] },
        { id: 'c3', admin: 'u3', staff: ['u3'] },
      ]
    );
    expect(byId(result, 'c1').name).toBe('Named Co');
    expect(byId(result, 'c2').name).toBe('My Workspace');
    expect(byId(result, 'c3').name).toBe("Lee's Workspace");
  });

  it('names an organisation without a Name from the owner and reports it', () => {
    const result = plan(
      [
        { id: 'u1', company: 'c1', first: 'Dana' },
        { id: 'u2', company: 'c1' },
      ],
      [{ id: 'c1', admin: 'u1', staff: ['u1', 'u2'] }]
    );
    expect(byId(result, 'c1')).toMatchObject({ name: "Dana's Workspace", isPersonal: false });
    expect(kinds(result)).toContain('company_name_missing:c1');
  });

  it('gives a non-owner member of an organisation a personal workspace keyed by the user id', () => {
    const result = plan(
      [
        { id: 'u1', company: 'c1', first: 'Dana' },
        { id: 'u2', company: 'c1', first: 'Lee' },
      ],
      [{ id: 'c1', name: 'Acme', admin: 'u1', staff: ['u1', 'u2'] }]
    );
    expect(byId(result, 'u2', 'personal_workspace')).toMatchObject({
      name: "Lee's Workspace",
      isPersonal: true,
      claimDomain: null,
      members: [{ userBubbleId: 'u2', role: 'owner', joinMethod: 'personal_workspace' }],
    });
    expect(
      result.companies.some((c) => c.entity === 'personal_workspace' && c.bubbleId === 'u1')
    ).toBe(false);
    expect(result.counts.extraWorkspaces).toBe(1);
  });

  it.each([
    ['no Company', null],
    ['a Company that was not landed', 'ghost'],
  ])('gives a user with %s a personal workspace and reports it', (_label, companyId) => {
    const result = plan([{ id: 'u1', company: companyId }], []);
    expect(byId(result, 'u1', 'personal_workspace').name).toBe('My Workspace');
    expect(kinds(result)).toEqual(['user_company_missing:u1']);
  });

  it('leaves every loaded user with exactly one owner membership and every company with an owner', () => {
    const result = plan(
      [
        { id: 'u1', company: 'c1' },
        { id: 'u2', company: 'c1' },
        { id: 'u3', company: 'c2' },
        { id: 'u4', company: null },
      ],
      [
        { id: 'c1', name: 'A', admin: 'u1', staff: ['u1', 'u2'] },
        { id: 'c2', name: 'B', admin: 'u3', staff: ['u3'] },
      ]
    );
    const owned = new Map<string, number>();
    for (const c of result.companies) {
      expect(c.members.filter((m) => m.role === 'owner')).toHaveLength(1);
      for (const m of c.members) {
        if (m.role === 'owner') owned.set(m.userBubbleId, (owned.get(m.userBubbleId) ?? 0) + 1);
      }
    }
    expect(Object.fromEntries(owned)).toEqual({ u1: 1, u3: 1, u2: 1, u4: 1 });
    expect(result.counts.membershipsByRole).toEqual({ owner: 4, admin: 0, member: 1 });
  });
});

describe('planAccounts: counts and failure', () => {
  it('counts phones dropped and timezones nulled for loaded users only', () => {
    const result = plan(
      [
        { id: 'u1', extra: { Phone: '0412', '⚙️ Timezone ID': '+05:30' } },
        { id: 'u2', email: 'x@revido.io', extra: { Phone: '0412', '⚙️ Timezone ID': '+05:30' } },
      ],
      []
    );
    expect(result.counts).toMatchObject({ phonesDropped: 1, timezonesNulled: 1, usersRead: 2 });
  });

  it('fails the whole plan on an unmapped option value', () => {
    expect(() => plan([{ id: 'u1', extra: { Status: 'pending' } }], [])).toThrow(ExtractError);
  });

  it('plans nothing for no input', () => {
    const result = plan([], []);
    expect(result.users).toEqual([]);
    expect(result.companies).toEqual([]);
    expect(result.exceptions).toEqual([]);
  });

  it('carries only Bubble ids in exceptions', () => {
    const result = plan([{ id: 'u1', email: null, first: 'SENTINEL_NAME' }], [{ id: 'c1' }]);
    expect(JSON.stringify(result.exceptions)).not.toContain('SENTINEL_NAME');
    expect(
      result.exceptions.every((e) => Object.keys(e).sort().join() === 'bubbleId,bubbleType,kind')
    ).toBe(true);
  });
});
