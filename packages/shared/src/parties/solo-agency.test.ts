import { describe, it, expect } from 'vitest';
import {
  SOLO_AGENCY_FALLBACK_NAME,
  airwallexPayeeName,
  isSoloAgency,
  soloAgencyName,
} from './solo-agency';

describe('soloAgencyName', () => {
  it('joins first and last name', () => {
    expect(soloAgencyName('Jane', 'Doe')).toBe('Jane Doe');
  });

  it('uses whichever part is present', () => {
    expect(soloAgencyName('Jane', null)).toBe('Jane');
    expect(soloAgencyName(null, 'Doe')).toBe('Doe');
  });

  it('falls back to a neutral label when there is no usable name', () => {
    expect(soloAgencyName(null, null)).toBe('Independent Expert');
    expect(soloAgencyName(' ', ' ')).toBe('Independent Expert');
    expect(SOLO_AGENCY_FALLBACK_NAME).toBe('Independent Expert');
  });
});

describe('isSoloAgency', () => {
  it.each([
    { liveMemberCount: 1, consultingMemberCount: 1, solo: true, why: 'one member who consults' },
    {
      liveMemberCount: 1,
      consultingMemberCount: 0,
      solo: false,
      why: 'one member who does not consult',
    },
    { liveMemberCount: 2, consultingMemberCount: 1, solo: false, why: 'two members, one consults' },
    { liveMemberCount: 2, consultingMemberCount: 2, solo: false, why: 'two members who consult' },
    { liveMemberCount: 12, consultingMemberCount: 12, solo: false, why: 'a large agency' },
    { liveMemberCount: 0, consultingMemberCount: 0, solo: true, why: 'no live members' },
  ])('is $solo for $why', ({ liveMemberCount, consultingMemberCount, solo }) => {
    expect(isSoloAgency({ liveMemberCount, consultingMemberCount })).toBe(solo);
  });
});

describe('airwallexPayeeName', () => {
  it("sends the agency's name", () => {
    expect(airwallexPayeeName('CloudPeak', 'Dana', 'Okoro')).toBe('CloudPeak');
  });

  it("sends a solo agency's name, which is already the owner's name", () => {
    expect(airwallexPayeeName('Dana Okoro', 'Dana', 'Okoro')).toBe('Dana Okoro');
  });

  it("sends the person's name instead of the generic solo fallback", () => {
    expect(airwallexPayeeName('Independent Expert', 'Dana', 'Okoro')).toBe('Dana Okoro');
    expect(airwallexPayeeName('Independent Expert', null, 'Okoro')).toBe('Okoro');
  });

  it("sends 'Expert' when neither the agency nor the person has a usable name", () => {
    expect(airwallexPayeeName('Independent Expert', null, null)).toBe('Expert');
    expect(airwallexPayeeName('Independent Expert', ' ', '')).toBe('Expert');
  });
});
