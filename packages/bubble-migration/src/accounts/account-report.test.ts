import { describe, expect, it } from 'vitest';
import {
  EXCEPTION_KINDS,
  allExceptions,
  bubbleTypeOfEntity,
  emptyApplyResult,
  formatAccountsSummary,
  hasFailures,
  renderExceptionsCsv,
} from './account-report';
import type { AccountPlan, PlanCounts, PlanException } from './types';

function counts(over: Partial<PlanCounts> = {}): PlanCounts {
  return {
    usersRead: 10,
    usersToLoad: 7,
    usersExcluded: 1,
    usersDuplicateEmail: 1,
    usersNoEmail: 1,
    phonesDropped: 2,
    timezonesNulled: 3,
    companiesRead: 4,
    organisations: 2,
    personalCompanies: 1,
    extraWorkspaces: 5,
    companiesNoMember: 1,
    companiesExcluded: 0,
    membershipsByRole: { owner: 8, admin: 1, member: 3 },
    domainsClaimed: 2,
    domainsBlocked: 1,
    domainsSharedLost: 1,
    domainsUnproven: 2,
    ...over,
  };
}

function plan(exceptions: PlanException[] = []): AccountPlan {
  return { users: [], companies: [], exceptions, counts: counts() };
}

describe('renderExceptionsCsv', () => {
  it('writes the header and one row per exception, and nothing else', () => {
    const csv = renderExceptionsCsv([
      { kind: 'user_no_email', bubbleType: 'user', bubbleId: '17x1' },
      { kind: 'company_no_member', bubbleType: '👥profile:clientcompany', bubbleId: '16x2' },
    ]);
    expect(csv).toBe(
      [
        'kind,bubble_type,bubble_id',
        'user_no_email,user,17x1',
        'company_no_member,👥profile:clientcompany,16x2',
        '',
      ].join('\n')
    );
  });

  it('is header-only when there are no exceptions', () => {
    expect(renderExceptionsCsv([])).toBe('kind,bubble_type,bubble_id\n');
  });

  it('quotes a field that holds a separator, a quote or a newline', () => {
    const csv = renderExceptionsCsv([
      { kind: 'user_no_email', bubbleType: 'user', bubbleId: 'a,"b"\nc' },
    ]);
    expect(csv).toContain('user_no_email,user,"a,""b""\nc"');
  });
});

describe('formatAccountsSummary', () => {
  it('marks a dry run and prints counts, exception tallies and the directory', () => {
    const text = formatAccountsSummary(
      plan([
        { kind: 'user_no_email', bubbleType: 'user', bubbleId: 'a' },
        { kind: 'user_no_email', bubbleType: 'user', bubbleId: 'b' },
        { kind: 'org_domain_blocked', bubbleType: '👥profile:clientcompany', bubbleId: 'c' },
      ]),
      undefined,
      '/abs/out/load-accounts-1'
    );
    expect(text).toContain('load-accounts (dry run)');
    expect(text).toContain('  to load: 7');
    expect(text).toContain('  extra workspaces: 5');
    expect(text).toContain('  admin: 1');
    expect(text).toContain('  shared, lost: 1');
    expect(text).toContain('  unproven: 2');
    expect(text).toContain('exceptions\n  user_no_email: 2\n  org_domain_blocked: 1');
    expect(text).toContain('report: /abs/out/load-accounts-1');
    expect(text).not.toContain('applied');
  });

  it('says there are no exceptions when there are none', () => {
    expect(formatAccountsSummary(plan(), undefined, 'd')).toContain('exceptions: none');
  });

  it('adds the apply counts, the failure reasons and the apply-stage exceptions', () => {
    const applied = emptyApplyResult();
    applied.users = { created: 5, updated: 1, unchanged: 1 };
    applied.workos = { created: 4, reused: 1 };
    applied.companies = { created: 3, updated: 0, unchanged: 0 };
    applied.memberships = { created: 9, updated: 1, unchanged: 2 };
    applied.domains = { captured: 2, alreadyOwned: 0, skipped: 1 };
    applied.failureReasons = { 'unexpected Error': 2 };
    applied.exceptions = [{ kind: 'user_failed', bubbleType: 'user', bubbleId: 'x' }];
    const text = formatAccountsSummary(plan(), applied, 'd');
    expect(text).toContain('load-accounts (apply)');
    expect(text).toContain('  users: 5 created / 1 updated / 1 unchanged');
    expect(text).toContain('  workos users created: 4');
    expect(text).toContain('  workos users reused: 1');
    expect(text).toContain('  memberships: 9 created / 1 updated / 2 unchanged');
    expect(text).toContain('  domains skipped: 1');
    expect(text).toContain('  failed (unexpected Error): 2');
    expect(text).toContain('  user_failed: 1');
  });

  it('never prints an id from an exception', () => {
    const text = formatAccountsSummary(
      plan([{ kind: 'user_no_email', bubbleType: 'user', bubbleId: '1700000000000x99' }]),
      undefined,
      'd'
    );
    expect(text).not.toContain('1700000000000x99');
  });
});

describe('exceptions', () => {
  it('lists every kind once', () => {
    expect(new Set(EXCEPTION_KINDS).size).toBe(EXCEPTION_KINDS.length);
  });

  it('merges the plan’s and the apply step’s exceptions, plan first', () => {
    const applied = emptyApplyResult();
    applied.exceptions = [{ kind: 'company_failed', bubbleType: 'user', bubbleId: 'z' }];
    const merged = allExceptions(
      plan([{ kind: 'user_no_email', bubbleType: 'user', bubbleId: 'a' }]),
      applied
    );
    expect(merged.map((e) => e.kind)).toEqual(['user_no_email', 'company_failed']);
    expect(allExceptions(plan(), undefined)).toEqual([]);
  });

  it.each([
    ['user_failed', true],
    ['company_failed', true],
    ['user_deleted_in_target', false],
    ['org_domain_already_claimed', false],
  ] as const)('%s makes the run fail: %s', (kind, fails) => {
    const applied = emptyApplyResult();
    applied.exceptions = [{ kind, bubbleType: 'user', bubbleId: 'a' }];
    expect(hasFailures(applied)).toBe(fails);
  });

  it('files a personal workspace under the user type and a company under its own', () => {
    expect(bubbleTypeOfEntity('personal_workspace')).toBe('user');
    expect(bubbleTypeOfEntity('company')).toBe('👥profile:clientcompany');
  });
});
