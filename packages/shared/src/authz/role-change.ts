/**
 * Role-change rules (BAL-684 / ADR-1029 (BAL-684 edit)) — PURE. Decides who may move a
 * member between roles and which moves are never allowed, without reading a role string
 * anywhere but `MEMBERSHIP_ROLES`. Everything else is derived from the capability map in
 * `./index`: "the owner role" is the one holding `MANAGE_ORG`, "an admin-grade role" is one
 * holding `MANAGE_MEMBERS`.
 *
 * ⚠ `./index` re-exports this module and this module imports `./index` back (the same
 * deliberate, value-safe cycle `./engagement` has): nothing here reads the capability map
 * at module-init time, only inside functions.
 */

import { CAPABILITIES, roleHasCapability, type Capability } from './index';

export type MembershipPartyType = 'company' | 'agency';

/**
 * Every role a party's membership row can hold, per party type. The ONLY role literals in
 * this module. `packages/db`'s `membership-roles-match-enums` invariant pins both lists to
 * the pgEnums, so adding an enum value without updating this fails CI.
 */
export const MEMBERSHIP_ROLES: Readonly<Record<MembershipPartyType, readonly string[]>> = {
  company: ['owner', 'admin', 'member'],
  agency: ['owner', 'admin', 'expert'],
};

/** True when `role` is the party's owner role (the one holding `MANAGE_ORG`). */
export function roleIsOwner(role: string): boolean {
  return roleHasCapability(role, CAPABILITIES.MANAGE_ORG);
}

/** The roles a member may be moved TO: every role of the party except the owner role. */
export function assignableRoles(party: MembershipPartyType): readonly string[] {
  return MEMBERSHIP_ROLES[party].filter((role) => !roleIsOwner(role));
}

/**
 * The capability an actor needs to change a member whose CURRENT role is `currentRole`:
 * changing an admin-grade member needs the owner-only `MANAGE_ORG`; changing a base member
 * needs `MANAGE_MEMBERS`.
 */
export function requiredCapabilityForRoleChange(currentRole: string): Capability {
  return roleHasCapability(currentRole, CAPABILITIES.MANAGE_MEMBERS)
    ? CAPABILITIES.MANAGE_ORG
    : CAPABILITIES.MANAGE_MEMBERS;
}

export type RoleChangeVerdict =
  | { kind: 'unchanged' }
  | { kind: 'requires'; capability: Capability }
  | { kind: 'refused'; reason: 'owner_role' | 'not_assignable' };

/**
 * Decide a proposed role change. Order is load-bearing: the single-owner invariant first
 * (neither side may be the owner role), then assignability, then the no-op, and only then
 * the capability the caller must hold.
 */
export function evaluateRoleChange(
  party: MembershipPartyType,
  currentRole: string,
  toRole: string
): RoleChangeVerdict {
  if (roleIsOwner(currentRole) || roleIsOwner(toRole)) {
    return { kind: 'refused', reason: 'owner_role' };
  }
  if (!assignableRoles(party).includes(toRole)) {
    return { kind: 'refused', reason: 'not_assignable' };
  }
  if (currentRole === toRole) {
    return { kind: 'unchanged' };
  }
  return { kind: 'requires', capability: requiredCapabilityForRoleChange(currentRole) };
}

export type MemberRemovalVerdict =
  | { kind: 'refused'; reason: 'owner_role' }
  | { kind: 'requires'; capability: Capability };

/**
 * Decide a proposed member removal. The owner is never removable; everyone else needs the
 * same capability as changing that member's role (admin-grade members need the owner-only
 * `MANAGE_ORG`, base members need `MANAGE_MEMBERS`).
 */
export function evaluateMemberRemoval(currentRole: string): MemberRemovalVerdict {
  if (roleIsOwner(currentRole)) {
    return { kind: 'refused', reason: 'owner_role' };
  }
  return { kind: 'requires', capability: requiredCapabilityForRoleChange(currentRole) };
}

/** Notification discriminator: did the target gain admin-grade access or lose it? */
export function roleChangeKind(toRole: string): 'made_admin' | 'made_base' {
  return roleHasCapability(toRole, CAPABILITIES.MANAGE_MEMBERS) ? 'made_admin' : 'made_base';
}

/** Display sort rank for a members list: owner first, then admins, then everyone else. */
export function memberRoleRank(role: string): 0 | 1 | 2 {
  if (roleHasCapability(role, CAPABILITIES.MANAGE_ORG)) return 0;
  if (roleHasCapability(role, CAPABILITIES.MANAGE_MEMBERS)) return 1;
  return 2;
}
