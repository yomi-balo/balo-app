import { describe, it, expect } from 'vitest';
import { expertIdentityState } from './identity-state';

const DEPARTED = new Date('2026-11-01T00:00:00Z');
const APPROVED = new Date('2026-06-01T00:00:00Z');

describe('expertIdentityState', () => {
  it('is dormant for an approved profile with no agency and a departure marker', () => {
    expect(
      expertIdentityState({
        agencyId: null,
        agencyDepartedAt: DEPARTED,
        approvedAt: APPROVED,
        ownerStatus: 'inactive',
      })
    ).toBe('dormant');
  });

  it('is dormant for a never-approved profile too (Put back applies to it)', () => {
    expect(
      expertIdentityState({
        agencyId: null,
        agencyDepartedAt: DEPARTED,
        approvedAt: null,
        ownerStatus: 'inactive',
      })
    ).toBe('dormant');
  });

  it('is dormant whatever the owner status, because the marker decides', () => {
    expect(
      expertIdentityState({
        agencyId: null,
        agencyDepartedAt: DEPARTED,
        approvedAt: APPROVED,
        ownerStatus: 'suspended',
      })
    ).toBe('dormant');
  });

  it('is unfinished for an approved profile, no agency, no marker and a live owner', () => {
    expect(
      expertIdentityState({
        agencyId: null,
        agencyDepartedAt: null,
        approvedAt: APPROVED,
        ownerStatus: 'active',
      })
    ).toBe('unfinished');
  });

  it.each(['inactive', 'suspended'])(
    'is null when there is no marker and the owner is %s rather than active',
    (ownerStatus) => {
      expect(
        expertIdentityState({
          agencyId: null,
          agencyDepartedAt: null,
          approvedAt: APPROVED,
          ownerStatus,
        })
      ).toBeNull();
    }
  );

  it('is null when there is no marker and the profile was never approved', () => {
    expect(
      expertIdentityState({
        agencyId: null,
        agencyDepartedAt: null,
        approvedAt: null,
        ownerStatus: 'active',
      })
    ).toBeNull();
  });

  it('is null once the profile has an agency, whatever the other fields say', () => {
    for (const agencyDepartedAt of [null, DEPARTED]) {
      expect(
        expertIdentityState({
          agencyId: 'agency-1',
          agencyDepartedAt,
          approvedAt: APPROVED,
          ownerStatus: 'active',
        })
      ).toBeNull();
    }
  });
});
