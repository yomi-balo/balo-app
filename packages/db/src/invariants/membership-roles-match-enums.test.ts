import { describe, it, expect } from 'vitest';
import { MEMBERSHIP_ROLES } from '@balo/shared/authz';
import { agencyRoleEnum, companyRoleEnum } from '../schema';

/**
 * `MEMBERSHIP_ROLES` (the only role literals in `@balo/shared/authz`'s role-change rules) must
 * list exactly the values of the pgEnums the membership tables use. Adding an enum value
 * without updating it would leave the new role unassignable (and unranked) with no failure.
 */
describe('MEMBERSHIP_ROLES matches the membership role enums', () => {
  it('company roles equal company_role', () => {
    expect([...MEMBERSHIP_ROLES.company]).toEqual([...companyRoleEnum.enumValues]);
  });

  it('agency roles equal agency_role', () => {
    expect([...MEMBERSHIP_ROLES.agency]).toEqual([...agencyRoleEnum.enumValues]);
  });
});
