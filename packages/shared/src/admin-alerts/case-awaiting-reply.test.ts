import { describe, expect, it } from 'vitest';
import { CASE_AWAITING_REPLY_TAGS, caseAwaitingReplyTags } from './case-awaiting-reply';

describe('caseAwaitingReplyTags', () => {
  it.each([
    { expertSignedIn: true, expertHasCalendar: true, expected: [] },
    {
      expertSignedIn: false,
      expertHasCalendar: true,
      expected: [CASE_AWAITING_REPLY_TAGS.notSignedIn],
    },
    {
      expertSignedIn: true,
      expertHasCalendar: false,
      expected: [CASE_AWAITING_REPLY_TAGS.noCalendar],
    },
    {
      expertSignedIn: false,
      expertHasCalendar: false,
      expected: [CASE_AWAITING_REPLY_TAGS.notSignedIn, CASE_AWAITING_REPLY_TAGS.noCalendar],
    },
  ])(
    'signedIn=$expertSignedIn calendar=$expertHasCalendar → $expected',
    ({ expertSignedIn, expertHasCalendar, expected }) => {
      expect(caseAwaitingReplyTags({ expertSignedIn, expertHasCalendar })).toEqual(expected);
    }
  );

  it('uses the ticket wording', () => {
    expect(CASE_AWAITING_REPLY_TAGS).toEqual({
      notSignedIn: 'Not signed in to new Balo',
      noCalendar: 'No calendar',
      triedToCall: 'Tried to call',
      noVerifiedMobile: 'No verified mobile',
    });
  });

  it('orders the tags: tried to call, not signed in, no verified mobile, no calendar', () => {
    expect(
      caseAwaitingReplyTags({
        expertSignedIn: false,
        expertHasCalendar: false,
        trigger: 'call',
        expertHasVerifiedMobile: false,
      })
    ).toEqual([
      CASE_AWAITING_REPLY_TAGS.triedToCall,
      CASE_AWAITING_REPLY_TAGS.notSignedIn,
      CASE_AWAITING_REPLY_TAGS.noVerifiedMobile,
      CASE_AWAITING_REPLY_TAGS.noCalendar,
    ]);
  });

  it('adds nothing for a message trigger, a verified mobile or an absent mobile fact', () => {
    const base = { expertSignedIn: true, expertHasCalendar: true };
    expect(caseAwaitingReplyTags({ ...base, trigger: 'message' })).toEqual([]);
    expect(caseAwaitingReplyTags({ ...base, expertHasVerifiedMobile: true })).toEqual([]);
    expect(caseAwaitingReplyTags(base)).toEqual([]);
  });

  it('adds only Tried to call for a call trigger on a fully set-up expert', () => {
    expect(
      caseAwaitingReplyTags({
        expertSignedIn: true,
        expertHasCalendar: true,
        trigger: 'call',
        expertHasVerifiedMobile: true,
      })
    ).toEqual([CASE_AWAITING_REPLY_TAGS.triedToCall]);
  });
});
