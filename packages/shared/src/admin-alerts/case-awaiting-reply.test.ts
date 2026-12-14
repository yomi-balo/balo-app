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
    });
  });
});
