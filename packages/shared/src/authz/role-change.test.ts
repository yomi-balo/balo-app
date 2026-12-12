import { describe, it, expect } from 'vitest';
import { CAPABILITIES } from './index';
import {
  MEMBERSHIP_ROLES,
  assignableRoles,
  evaluateMemberRemoval,
  evaluateRoleChange,
  memberRoleRank,
  requiredCapabilityForRoleChange,
  roleChangeKind,
  roleIsOwner,
  type MembershipPartyType,
  type RoleChangeVerdict,
} from './role-change';

const PARTIES: readonly MembershipPartyType[] = ['company', 'agency'];
const BASE_ROLE: Record<MembershipPartyType, string> = { company: 'member', agency: 'expert' };

describe('roleIsOwner', () => {
  it('is true only for the owner role', () => {
    expect(roleIsOwner('owner')).toBe(true);
    for (const role of ['admin', 'member', 'expert', '', 'nonsense']) {
      expect(roleIsOwner(role)).toBe(false);
    }
  });
});

describe('assignableRoles', () => {
  it('lists every non-owner role per party', () => {
    expect(assignableRoles('company')).toEqual(['admin', 'member']);
    expect(assignableRoles('agency')).toEqual(['admin', 'expert']);
  });
});

describe('requiredCapabilityForRoleChange', () => {
  it('needs MANAGE_ORG to change an admin-grade member', () => {
    expect(requiredCapabilityForRoleChange('admin')).toBe(CAPABILITIES.MANAGE_ORG);
    expect(requiredCapabilityForRoleChange('owner')).toBe(CAPABILITIES.MANAGE_ORG);
  });

  it('needs MANAGE_MEMBERS to change a base member', () => {
    expect(requiredCapabilityForRoleChange('member')).toBe(CAPABILITIES.MANAGE_MEMBERS);
    expect(requiredCapabilityForRoleChange('expert')).toBe(CAPABILITIES.MANAGE_MEMBERS);
  });
});

describe('evaluateRoleChange — every (party, from, to) pair', () => {
  const requiresOrg: RoleChangeVerdict = { kind: 'requires', capability: CAPABILITIES.MANAGE_ORG };
  const requiresMembers: RoleChangeVerdict = {
    kind: 'requires',
    capability: CAPABILITIES.MANAGE_MEMBERS,
  };

  it.each(PARTIES)('%s: the owner role on either side is refused as owner_role', (party) => {
    for (const role of MEMBERSHIP_ROLES[party]) {
      expect(evaluateRoleChange(party, 'owner', role)).toEqual({
        kind: 'refused',
        reason: 'owner_role',
      });
      expect(evaluateRoleChange(party, role, 'owner')).toEqual({
        kind: 'refused',
        reason: 'owner_role',
      });
    }
  });

  it.each(PARTIES)('%s: base → admin requires MANAGE_MEMBERS', (party) => {
    expect(evaluateRoleChange(party, BASE_ROLE[party], 'admin')).toEqual(requiresMembers);
  });

  it.each(PARTIES)('%s: admin → base requires MANAGE_ORG', (party) => {
    expect(evaluateRoleChange(party, 'admin', BASE_ROLE[party])).toEqual(requiresOrg);
  });

  it.each(PARTIES)('%s: an identical role is unchanged', (party) => {
    expect(evaluateRoleChange(party, 'admin', 'admin')).toEqual({ kind: 'unchanged' });
    expect(evaluateRoleChange(party, BASE_ROLE[party], BASE_ROLE[party])).toEqual({
      kind: 'unchanged',
    });
  });

  it('refuses a role the party does not have as not_assignable', () => {
    expect(evaluateRoleChange('company', 'member', 'expert')).toEqual({
      kind: 'refused',
      reason: 'not_assignable',
    });
    expect(evaluateRoleChange('agency', 'expert', 'member')).toEqual({
      kind: 'refused',
      reason: 'not_assignable',
    });
    expect(evaluateRoleChange('company', 'member', 'nonsense')).toEqual({
      kind: 'refused',
      reason: 'not_assignable',
    });
  });
});

describe('evaluateMemberRemoval', () => {
  it.each(MEMBERSHIP_ROLES.company)('decides removal of a company %s', (role) => {
    const verdict = evaluateMemberRemoval(role);
    if (roleIsOwner(role)) {
      expect(verdict).toEqual({ kind: 'refused', reason: 'owner_role' });
      return;
    }
    expect(verdict).toEqual({
      kind: 'requires',
      capability: requiredCapabilityForRoleChange(role),
    });
  });

  it('requires MANAGE_ORG for an admin and MANAGE_MEMBERS for a member', () => {
    expect(evaluateMemberRemoval('admin')).toEqual({
      kind: 'requires',
      capability: CAPABILITIES.MANAGE_ORG,
    });
    expect(evaluateMemberRemoval('member')).toEqual({
      kind: 'requires',
      capability: CAPABILITIES.MANAGE_MEMBERS,
    });
  });

  it('refuses the owner', () => {
    expect(evaluateMemberRemoval('owner')).toEqual({ kind: 'refused', reason: 'owner_role' });
  });
});

describe('roleChangeKind', () => {
  it('classifies the target role by whether it holds MANAGE_MEMBERS', () => {
    expect(roleChangeKind('admin')).toBe('made_admin');
    expect(roleChangeKind('member')).toBe('made_base');
    expect(roleChangeKind('expert')).toBe('made_base');
  });
});

describe('memberRoleRank', () => {
  it('ranks owner, then admin, then base roles; unknown roles sort last', () => {
    expect(memberRoleRank('owner')).toBe(0);
    expect(memberRoleRank('admin')).toBe(1);
    expect(memberRoleRank('member')).toBe(2);
    expect(memberRoleRank('expert')).toBe(2);
    expect(memberRoleRank('nonsense')).toBe(2);
  });
});
