import { describe, it, expect } from 'vitest';
import type { CarryStop, FoundAccountDto } from './expert-identity-types';
import { AGENCY_ID, OWNER_ID, makeDto, makeSnapshot } from './expert-identity-fixtures';
import {
  STALE_PROFILE_ERROR,
  agencyLabel,
  attentionCopy,
  carriedStatus,
  carriedToast,
  carryRows,
  carryToldLine,
  departureLine,
  factRows,
  finishedStatus,
  finishedToast,
  foundMeta,
  isPlausibleEmail,
  landedShort,
  landingSentence,
  lockNote,
  metaLine,
  namesDiffer,
  nothingMoreNote,
  notApprovedNote,
  openProposalNote,
  ownerFirstName,
  pageTitle,
  putBackNote,
  putBackRows,
  putBackToldLine,
  resolveEmails,
  restoredStatus,
  restoredToast,
  stopCopy,
  stopMessage,
  suspendedCopy,
  suspendedOwnerNote,
  toExpertIdentityPageDto,
  workPhrase,
} from './expert-identity-view';

const ctx = {
  first: 'Maya',
  agency: 'CloudPeak',
  email: 'maya@gmail.com',
  putBackAvailable: true,
};
const account = (overrides: Partial<FoundAccountDto> = {}): FoundAccountDto => ({
  userId: 'u',
  accountName: 'Maya Chen',
  email: 'maya@gmail.com',
  signedUpAt: '2026-12-05T00:00:00.000Z',
  draftWillBeDiscarded: false,
  landing: { kind: 'solo', why: 'personal' },
  ...overrides,
});

describe('toExpertIdentityPageDto', () => {
  it('projects a dormant profile with its departure and a put-back that is available', () => {
    const dto = toExpertIdentityPageDto(makeSnapshot());
    expect(dto).toMatchObject({
      state: 'dormant',
      name: 'Maya Chen',
      firstName: 'Maya',
      ownerEmail: 'maya@cloudpeak.io',
      approved: true,
      ratingAverage: '4.8',
      putBack: 'available',
      departure: {
        agencyName: 'CloudPeak',
        endedAt: '2026-12-02T00:00:00.000Z',
        how: 'removed',
        actorName: 'Jo Park',
        loginRetired: true,
      },
      lastReattach: null,
    });
  });

  it('reads an approved agency-less profile with a live owner as unfinished, with its reattach', () => {
    const dto = toExpertIdentityPageDto(
      makeSnapshot({
        profile: { agencyDepartedAt: null },
        owner: { status: 'active' },
        lastReattach: {
          at: new Date('2026-12-06T00:00:00.000Z'),
          fromUserId: 'old',
          fromEmail: 'old@cloudpeak.io',
          departedAt: null,
          toUserId: OWNER_ID,
          departureAgencyId: AGENCY_ID,
        },
      })
    );
    expect(dto.state).toBe('unfinished');
    expect(dto.finishable).toBe(true);
    expect(dto.putBack).toBe('unavailable');
    expect(dto.lastReattach).toEqual({
      at: '2026-12-06T00:00:00.000Z',
      fromEmail: 'old@cloudpeak.io',
    });
  });

  it('is not finishable when the last carry-over went to another account, or there is none', () => {
    const base = {
      at: new Date('2026-12-06T00:00:00.000Z'),
      fromUserId: 'old',
      fromEmail: 'old@cloudpeak.io',
      departedAt: null,
      departureAgencyId: AGENCY_ID,
    };
    const unfinished = {
      profile: { agencyDepartedAt: null },
      owner: { status: 'active' as const },
    };
    expect(
      toExpertIdentityPageDto(
        makeSnapshot({ ...unfinished, lastReattach: { ...base, toUserId: 'someone-else' } })
      ).finishable
    ).toBe(false);
    expect(
      toExpertIdentityPageDto(
        makeSnapshot({ ...unfinished, lastReattach: { ...base, toUserId: null } })
      ).finishable
    ).toBe(false);
    expect(toExpertIdentityPageDto(makeSnapshot(unfinished)).finishable).toBe(false);
  });

  it('flags a suspended owner', () => {
    expect(
      toExpertIdentityPageDto(makeSnapshot({ owner: { status: 'suspended' } })).ownerSuspended
    ).toBe(true);
    expect(toExpertIdentityPageDto(makeSnapshot()).ownerSuspended).toBe(false);
  });

  it('reads a profile with an agency as settled', () => {
    const dto = toExpertIdentityPageDto(
      makeSnapshot({
        profile: { agencyId: 'a', agencyName: 'Acme', agencyDepartedAt: null },
        owner: { status: 'active' },
      })
    );
    expect(dto.state).toBe('settled');
    expect(dto.currentAgencyName).toBe('Acme');
  });

  it.each([
    ['suspended', { status: 'suspended' as const }, 'suspended'],
    ['active', { status: 'active' as const }, 'unavailable'],
    ['a different user', { userId: 'someone-else' }, 'unavailable'],
  ])('puts back as %s -> %s', (_label, owner, expected) => {
    expect(toExpertIdentityPageDto(makeSnapshot({ owner })).putBack).toBe(expected);
  });

  it('puts back unavailable when the departure kept the login, or there is none', () => {
    const base = makeSnapshot();
    const kept = { ...(base.departure as NonNullable<typeof base.departure>), loginRetired: false };
    expect(toExpertIdentityPageDto(makeSnapshot({ departure: kept })).putBack).toBe('unavailable');
    expect(toExpertIdentityPageDto(makeSnapshot({ departure: null })).putBack).toBe('unavailable');
  });

  it('falls back to the email when the owner has no name, and null ratings stay null', () => {
    const dto = toExpertIdentityPageDto(
      makeSnapshot({
        owner: { firstName: null, lastName: null },
        profile: { ratingAverage: null, ratingCount: 0 },
        departure: null,
      })
    );
    expect(dto.name).toBe('maya@cloudpeak.io');
    expect(dto.firstName).toBe('maya@cloudpeak.io');
    expect(dto.ratingAverage).toBeNull();
    expect(dto.departure).toBeNull();
  });
});

describe('ownerFirstName', () => {
  it('prefers the first name, then the full name, then the email', () => {
    expect(ownerFirstName({ firstName: ' Maya ', lastName: 'C', email: 'e@x.io' })).toBe('Maya');
    expect(ownerFirstName({ firstName: null, lastName: 'Chen', email: 'e@x.io' })).toBe('Chen');
    expect(ownerFirstName({ firstName: '', lastName: null, email: 'e@x.io' })).toBe('e@x.io');
  });
});

describe('isPlausibleEmail', () => {
  it.each([
    ['maya@gmail.com', true],
    ['  maya@gmail.com  ', true],
    ['maya', false],
    ['maya@', false],
    ['', false],
    [`${'a'.repeat(250)}@x.io`, false],
  ])('%s -> %s', (value, expected) => {
    expect(isPlausibleEmail(value)).toBe(expected);
  });
});

describe('header copy', () => {
  it('titles a dormant profile and any other', () => {
    expect(pageTitle('dormant', 'Maya Chen')).toBe('Maya Chen’s dormant profile');
    expect(pageTitle('settled', 'Maya Chen')).toBe('Maya Chen’s profile');
  });

  it('words the meta line for every phase', () => {
    const dto = makeDto({
      lastReattach: { at: '2026-12-06T00:00:00.000Z', fromEmail: 'old@x.io' },
      currentAgencyName: 'Acme',
    });
    expect(metaLine('dormant', dto, '')).toBe('Dormant since 2 Dec 2026');
    expect(metaLine('unfinished', dto, '')).toBe('Carried over 6 Dec 2026, not finished');
    expect(metaLine('carried', dto, '13 Dec 2026')).toBe('Carried over 13 Dec 2026');
    expect(metaLine('restored', dto, '13 Dec 2026')).toBe('Back at CloudPeak since 13 Dec 2026');
    expect(metaLine('settled', dto, '')).toBe('Carried over 6 Dec 2026');
  });

  it('words the meta line when the data is missing', () => {
    const bare = makeDto({ agencyDepartedAt: null, lastReattach: null, currentAgencyName: 'Acme' });
    expect(metaLine('dormant', bare, '')).toBe('Dormant');
    expect(metaLine('unfinished', bare, '')).toBe('Carried over, not finished');
    expect(metaLine('settled', bare, '')).toBe('At Acme');
    expect(metaLine('settled', makeDto({ lastReattach: null, currentAgencyName: null }), '')).toBe(
      'At an agency'
    );
  });

  it('names the agency, with a neutral phrase when the departure is gone', () => {
    expect(agencyLabel(makeDto())).toBe('CloudPeak');
    expect(agencyLabel(makeDto({ departure: null }))).toBe('the old agency');
  });
});

describe('departureLine', () => {
  it('names the person who removed the expert, then the login consequence', () => {
    expect(departureLine(makeDto())).toBe(
      'Jo Park @ CloudPeak removed Maya from the team on 2 Dec 2026. Maya’s login on CloudPeak’s email stopped working then.'
    );
  });

  it('says "Someone" when the actor is unknown', () => {
    const dto = makeDto();
    const line = departureLine({
      ...dto,
      departure: { ...(dto.departure as NonNullable<typeof dto.departure>), actorName: null },
    });
    expect(line).toMatch(/^Someone @ CloudPeak removed Maya/);
  });

  it('words a departure the person made themselves', () => {
    const dto = makeDto();
    const line = departureLine({
      ...dto,
      departure: { ...(dto.departure as NonNullable<typeof dto.departure>), how: 'left' },
    });
    expect(line).toBe(
      'Maya left CloudPeak on 2 Dec 2026. Maya’s login on CloudPeak’s email stopped working then.'
    );
  });

  it('is null without a departure', () => {
    expect(departureLine(makeDto({ departure: null }))).toBeNull();
  });
});

describe('workPhrase', () => {
  it.each([
    [{ cases: 1, projects: 0 }, '1 case'],
    [{ cases: 2, projects: 0 }, '2 cases'],
    [{ cases: 0, projects: 1 }, '1 project'],
    [{ cases: 2, projects: 3 }, '2 cases and 3 projects'],
    [{ cases: 0, projects: 0 }, null],
  ])('%j -> %s', (work, expected) => {
    expect(workPhrase(work)).toBe(expected);
  });
});

describe('factRows', () => {
  const emails = { oldEmail: 'maya@cloudpeak.io', accountEmail: 'maya@cloudpeak.io' };

  it('dormant, approved: standing, public page, retired login and live work', () => {
    expect(factRows('dormant', makeDto(), emails)).toEqual([
      ['Standing', 'Approved 4 Mar 2026. Rated 4.8 from 12 reviews.'],
      ['Public page', 'balo.expert/experts/maya-chen. Not found while the profile is dormant.'],
      ['Retired login', 'maya@cloudpeak.io'],
      ['Still in Maya’s name', '2 cases and 1 project at CloudPeak, waiting for another expert.'],
    ]);
  });

  it('leaves out the work row with no live work, and the page row without a username', () => {
    const rows = factRows(
      'dormant',
      makeDto({ liveWork: { cases: 0, projects: 0 }, username: null }),
      emails
    );
    expect(rows.map(([term]) => term)).toEqual(['Standing', 'Retired login']);
  });

  it('words a single review and an unrated profile', () => {
    expect(factRows('dormant', makeDto({ ratingCount: 1 }), emails)[0]?.[1]).toBe(
      'Approved 4 Mar 2026. Rated 4.8 from 1 review.'
    );
    expect(
      factRows('dormant', makeDto({ ratingCount: 0, ratingAverage: null }), emails)[0]?.[1]
    ).toBe('Approved 4 Mar 2026. Not rated yet.');
  });

  it.each([
    ['submitted', 'Application in review when Maya left. Not approved.'],
    ['under_review', 'Application in review when Maya left. Not approved.'],
    ['draft', 'Application not yet submitted when Maya left. Not approved.'],
    ['rejected', 'Application declined. Not approved.'],
    ['mystery', 'Not approved.'],
  ])('standing for an unapproved %s application', (applicationStatus, expected) => {
    const rows = factRows('dormant', makeDto({ approved: false, applicationStatus }), emails);
    expect(rows[0]).toEqual(['Standing', expected]);
    expect(rows.map(([term]) => term)).toEqual(['Standing', 'Retired login']);
  });

  it('unfinished and carried: the account and the retired old login', () => {
    const carriedEmails = { oldEmail: 'old@cloudpeak.io', accountEmail: 'maya@gmail.com' };
    const rows = factRows('carried', makeDto(), carriedEmails);
    expect(rows).toContainEqual(['Account', 'maya@gmail.com. old@cloudpeak.io stays retired.']);
    expect(rows).toContainEqual([
      'Public page',
      'balo.expert/experts/maya-chen. Back once Maya is in search.',
    ]);
  });

  it('leaves the old-login sentence out when it is unknown', () => {
    const rows = factRows('unfinished', makeDto(), {
      oldEmail: null,
      accountEmail: 'maya@gmail.com',
    });
    expect(rows).toContainEqual(['Account', 'maya@gmail.com.']);
  });

  it('restored: the login works again', () => {
    expect(factRows('restored', makeDto(), emails)).toContainEqual([
      'Login',
      'maya@cloudpeak.io, working again.',
    ]);
  });

  it('settled: only standing and public page', () => {
    expect(factRows('settled', makeDto(), emails).map(([term]) => term)).toEqual([
      'Standing',
      'Public page',
    ]);
  });
});

describe('resolveEmails', () => {
  const dto = makeDto({ lastReattach: { at: '2026-12-06T00:00:00.000Z', fromEmail: 'old@x.io' } });

  it('prefers the emails a carry-over just touched', () => {
    expect(resolveEmails('carried', dto, { fromEmail: 'a@x.io', toEmail: 'b@x.io' })).toEqual({
      oldEmail: 'a@x.io',
      accountEmail: 'b@x.io',
    });
  });

  it('reads the owner as the old login while dormant or restored', () => {
    expect(resolveEmails('dormant', dto, null).oldEmail).toBe('maya@cloudpeak.io');
    expect(resolveEmails('restored', dto, null).oldEmail).toBe('maya@cloudpeak.io');
  });

  it('reads the reattach row as the old login when unfinished, and null when it is missing', () => {
    expect(resolveEmails('unfinished', dto, null).oldEmail).toBe('old@x.io');
    expect(resolveEmails('unfinished', makeDto(), null).oldEmail).toBeNull();
  });
});

describe('notes', () => {
  it('words the nothing-more note for each end state', () => {
    expect(nothingMoreNote('carried', makeDto())).toBe(
      'Nothing more to do here. Maya appears in search once the setup checklist in expert settings is finished: calendar, availability, payout details and the rest.'
    );
    expect(nothingMoreNote('restored', makeDto())).toBe(
      'Nothing more to do here. Maya finishes the setup checklist in expert settings, starting with a calendar and availability, to appear in search again.'
    );
    expect(nothingMoreNote('restored', makeDto({ approved: false }))).toBe(
      'Nothing more to do here. Maya’s application is as Maya left it.'
    );
    expect(nothingMoreNote('settled', makeDto())).toBe(
      'Nothing more to do here. The profile has an agency again, so Lookup no longer links to this page.'
    );
  });

  it('words the lock, not-approved, open-proposal and suspended notes', () => {
    expect(lockNote('Manage expert identity')).toBe(
      'You can see this profile but not move it. Carrying a profile over or putting someone back needs the Manage expert identity permission.'
    );
    expect(notApprovedNote('Maya')).toBe(
      'Maya’s application wasn’t approved before they left, so there is no approval or reviews to carry. Maya can apply from their own account.'
    );
    expect(openProposalNote('Maya', 'CloudPeak')).toBe(
      'Maya still has an open proposal at CloudPeak. Carry over is available once it’s closed: the client can decline it, or Balo staff can close the track from the project.'
    );
    expect(suspendedCopy('Maya')).toBe(
      'Maya’s login is suspended, so they can’t be put back here. Raise this one with engineering.'
    );
  });

  it('chooses the put-back note by availability', () => {
    expect(putBackNote('available', 'Maya', true)).toBeNull();
    expect(putBackNote('suspended', 'Maya', true)).toBe(suspendedCopy('Maya'));
    expect(putBackNote('unavailable', 'Maya', true)).toBe(
      'This departure kept Maya’s login, so there is nothing to put back here.'
    );
    expect(putBackNote('unavailable', 'Maya', false)).toBeNull();
  });

  it('words the unfinished attention block', () => {
    expect(attentionCopy('Maya', 'maya@gmail.com')).toEqual({
      title: 'Setting up where Maya works didn’t finish',
      body: 'The profile moved to maya@gmail.com. The last step, working out Maya’s agency from that email, failed. Nothing is lost, and the profile can’t appear in search until it finishes.',
    });
  });
});

describe('stopCopy', () => {
  const titles: Array<[CarryStop, string]> = [
    ['no_account', 'No Balo account uses maya@gmail.com'],
    ['unverified', 'This account hasn’t confirmed its email'],
    ['retired_login', 'That is Maya’s retired login'],
    ['applied', 'This account already has its own expert application'],
    ['not_live', 'That account can’t sign in'],
    ['same_agency', 'This address is on CloudPeak’s domain'],
    ['owner_suspended', 'Maya’s account is suspended, so Carry over isn’t available'],
    ['unpinned_history', 'Some of Maya’s past work isn’t tied to an agency'],
    ['calendar_connected', 'Maya’s old calendar is still connected'],
    ['open_proposal', 'Maya still has an open proposal at CloudPeak'],
    ['not_dormant', 'This profile changed while you were here'],
    ['not_approved', 'This profile changed while you were here'],
    ['not_found', 'This profile changed while you were here'],
  ];

  it.each(titles)('%s has a title and a next step', (stop, title) => {
    const copy = stopCopy(stop, ctx);
    expect(copy.title).toBe(title);
    expect(copy.body.length).toBeGreaterThan(10);
  });

  it('says what to do next for the four ref stops', () => {
    expect(stopCopy('no_account', ctx).body).toBe(
      'Ask Maya to sign up with that address and confirm it, then find the account again.'
    );
    expect(stopCopy('retired_login', ctx).body).toContain('use Put back below');
    expect(stopCopy('same_agency', ctx).body).toBe(
      'It would rejoin the same team. Use Put back instead, or ask for a personal address.'
    );
    expect(stopCopy('calendar_connected', ctx).body).toContain('Try again in a minute');
  });

  it('points at Put back only when it is available', () => {
    const without = { ...ctx, putBackAvailable: false };
    expect(stopCopy('retired_login', without).body).toBe(
      'A profile can’t be carried to the account it came from.'
    );
    expect(stopCopy('same_agency', without).body).toBe(
      'It would rejoin the same team. Ask for a personal address.'
    );
  });

  it('words a suspended owner as the plain staff sentence', () => {
    expect(suspendedOwnerNote('Maya')).toBe(
      'Maya’s account is suspended, so Carry over isn’t available. Lift the suspension through the usual staff process first.'
    );
  });

  it('joins title and body for a toast', () => {
    expect(stopMessage('not_live', ctx)).toBe(
      'That account can’t sign in. Only a live account can take the profile. Check the address with Maya, then find the account again.'
    );
  });

  it('exports the stale copy', () => {
    expect(STALE_PROFILE_ERROR).toBe(
      'This profile changed while you were here. Check it again before trying.'
    );
  });
});

describe('Find account result copy', () => {
  it('words the found meta line and compares names loosely', () => {
    expect(foundMeta(account())).toBe('maya@gmail.com · Signed up 5 Dec 2026 · Email confirmed');
    expect(namesDiffer(' maya chen ', 'Maya Chen')).toBe(false);
    expect(namesDiffer('Maya C', 'Maya Chen')).toBe(true);
  });

  it.each([
    [
      { kind: 'solo', why: 'personal' } as const,
      'Independently. maya@gmail.com is a personal address, so no agency’s domain matches it.',
    ],
    [
      { kind: 'solo', why: 'company_domain' } as const,
      'Independently. gmail.com belongs to a client company on Balo, so no agency’s domain matches it.',
    ],
    [
      { kind: 'solo', why: 'existing' } as const,
      'Independently. This account already works on its own on Balo, and the profile joins it.',
    ],
    [
      { kind: 'join', agencyName: 'Acme', existingMembership: false } as const,
      'At Acme, as an expert. maya@gmail.com is on Acme’s domain, so Maya joins that team and Acme is paid for Maya’s work.',
    ],
    [
      { kind: 'join', agencyName: 'Acme', existingMembership: true } as const,
      'At Acme. Maya is already on the Acme team, so the profile joins it and Acme is paid for Maya’s work.',
    ],
    [
      { kind: 'provision', agencyName: 'Newco', domain: 'newco.io' } as const,
      'At a new agency, Newco, with Maya as its owner. newco.io isn’t on Balo yet, so it becomes that agency’s domain and anyone who applies from it joins.',
    ],
  ])('words the landing %j', (landing, expected) => {
    expect(landingSentence(landing, 'maya@gmail.com', 'Maya')).toBe(expected);
  });

  it('builds the five change rows with the landing as row 3', () => {
    const rows = carryRows(makeDto(), account(), 'maya@cloudpeak.io');
    expect(rows.map(([term]) => term)).toEqual([
      'Moves to this account',
      'Stays with CloudPeak',
      'Where Maya works',
      'Before search',
      'Old login',
    ]);
    expect(rows[0]?.[1]).toBe(
      'Approval, expertise, certifications, work history, rate, the public page balo.expert/experts/maya-chen and all 12 reviews.'
    );
    expect(rows[2]?.[1]).toContain('Independently');
    expect(rows[4]?.[1]).toBe('maya@cloudpeak.io stays retired.');
  });

  it('adapts the first row to a missing username and the review count', () => {
    expect(
      carryRows(makeDto({ username: null, ratingCount: 0 }), account(), 'o@x.io')[0]?.[1]
    ).toBe('Approval, expertise, certifications, work history, rate.');
    expect(carryRows(makeDto({ ratingCount: 1 }), account(), 'o@x.io')[0]?.[1]).toContain(
      'and its 1 review.'
    );
  });

  it('says who is told: the agency owners only for a fresh join', () => {
    const dto = makeDto();
    expect(carryToldLine(dto, { kind: 'solo', why: 'personal' })).toBe(
      'Maya is told on the new account. CloudPeak is not notified.'
    );
    expect(
      carryToldLine(dto, { kind: 'join', agencyName: 'Acme', existingMembership: false })
    ).toBe(
      'Maya is told on the new account, and Acme’s owner and admins see Maya join. CloudPeak is not notified.'
    );
    expect(carryToldLine(dto, { kind: 'join', agencyName: 'Acme', existingMembership: true })).toBe(
      'Maya is told on the new account. CloudPeak is not notified.'
    );
  });
});

describe('carry results copy', () => {
  it('words where the profile landed', () => {
    expect(landedShort({ kind: 'join', agencyName: 'Acme' }, 'Maya')).toBe(
      'Maya is on the Acme team.'
    );
    expect(landedShort({ kind: 'join', agencyName: null }, 'Maya')).toBe(
      'Maya is on an agency team.'
    );
    expect(landedShort({ kind: 'provision', agencyName: 'Newco' }, 'Maya')).toBe(
      'Maya owns a new agency, Newco.'
    );
    expect(landedShort({ kind: 'provision', agencyName: null }, 'Maya')).toBe(
      'Maya owns a new agency.'
    );
    expect(landedShort({ kind: 'solo' }, 'Maya')).toBe('Maya works independently.');
  });

  it('words the status lines and toasts', () => {
    expect(carriedStatus('maya@gmail.com', { kind: 'solo' }, 'Maya')).toBe(
      'Profile carried over. It now belongs to maya@gmail.com. Maya works independently.'
    );
    expect(carriedToast('maya@gmail.com')).toBe('Profile carried over to maya@gmail.com');
    expect(finishedStatus({ kind: 'solo' }, 'Maya')).toBe(
      'Set up finished. Maya works independently.'
    );
    expect(finishedToast('Maya Chen')).toBe('Set up finished for Maya Chen');
  });
});

describe('Put back copy', () => {
  it('builds the rows for an approved profile with live work', () => {
    expect(putBackRows(makeDto(), 'maya@cloudpeak.io')).toEqual([
      ['Login', 'maya@cloudpeak.io can sign in again.'],
      [
        'Team',
        'Maya is back on the CloudPeak team as an expert, and the profile belongs to CloudPeak again.',
      ],
      [
        'Work',
        'The 2 cases and 1 project still in Maya’s name are Maya’s again. Anything already handed to another expert stays with them.',
      ],
      [
        'Before search',
        'Maya finishes the setup checklist in expert settings again, starting with a calendar and availability. Nothing is listed until then.',
      ],
    ]);
  });

  it.each([
    [{ cases: 1, projects: 0 }, 'The 1 case still in Maya’s name is Maya’s again.'],
    [{ cases: 0, projects: 1 }, 'The 1 project still in Maya’s name is Maya’s again.'],
    [{ cases: 2, projects: 0 }, 'The 2 cases still in Maya’s name are Maya’s again.'],
    [{ cases: 1, projects: 1 }, 'The 1 case and 1 project still in Maya’s name are Maya’s again.'],
  ])('agrees the verb with the work count %j', (liveWork, expected) => {
    const work = putBackRows(makeDto({ liveWork }), 'o@x.io').find(([term]) => term === 'Work');
    expect(work?.[1]).toContain(expected);
  });

  it('leaves out Work when there is none, and swaps in Application when unapproved', () => {
    const noWork = putBackRows(makeDto({ liveWork: { cases: 0, projects: 0 } }), 'o@x.io');
    expect(noWork.map(([term]) => term)).toEqual(['Login', 'Team', 'Before search']);
    const unapproved = putBackRows(makeDto({ approved: false }), 'o@x.io');
    expect(unapproved.map(([term]) => term)).toEqual(['Login', 'Team', 'Application']);
    expect(unapproved[2]?.[1]).toBe('As Maya left it. Its status hasn’t changed.');
  });

  it('words the footer, status and toast', () => {
    expect(putBackToldLine('Maya', 'CloudPeak')).toBe(
      'Maya gets an email, and CloudPeak’s owner and admins are notified.'
    );
    expect(restoredStatus('Maya Chen', 'CloudPeak', 'maya@cloudpeak.io')).toBe(
      'Maya Chen is back at CloudPeak. maya@cloudpeak.io can sign in again.'
    );
    expect(restoredToast('Maya Chen', 'CloudPeak')).toBe('Maya Chen is back at CloudPeak');
  });
});
