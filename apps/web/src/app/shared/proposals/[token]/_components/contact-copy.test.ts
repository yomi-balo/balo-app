import { describe, it, expect, vi, afterEach } from 'vitest';
import {
  additionalTermsClause,
  browserTimezone,
  codeCtaLabel,
  dialogHeading,
  dialogKindOf,
  dialogLead,
  expertFirstNameOf,
  initialsOf,
  isContactAction,
  signInAsLine,
  type ContactViewSummary,
} from './contact-copy';

const SUMMARY: ContactViewSummary = {
  token: 't',
  version: 2,
  status: 'submitted',
  expertName: 'Priya Nair',
  expertFirstName: 'Priya',
  expertOrg: 'CloudPeak',
  additionalTermCount: 1,
  totalLabel: '$3,000',
  pricingLabel: 'Fixed price',
  companyName: 'Harbourline',
  recipientEmail: 'sam@harbourline.com',
  baloContactName: 'Alex Rivera',
  baloContactFirstName: 'Alex',
  contactFirstName: 'Sam',
};

describe('contact copy', () => {
  afterEach(() => vi.restoreAllMocks());

  it('takes the first name, and falls back to "your expert" for the placeholder', () => {
    expect(expertFirstNameOf('Priya Nair')).toBe('Priya');
    expect(expertFirstNameOf('Your expert')).toBe('your expert');
  });

  it('builds up to two initials', () => {
    expect(initialsOf('Priya Nair')).toBe('PN');
    expect(initialsOf('Priya')).toBe('P');
    expect(initialsOf('Ana Maria Lopez')).toBe('AM');
  });

  it('maps landings to dialog kinds and analytics actions', () => {
    expect(dialogKindOf('accept')).toBe('accept');
    expect(dialogKindOf('share')).toBe('share');
    expect(dialogKindOf('changes')).toBe('talk');
    expect(dialogKindOf('message')).toBe('talk');
    expect(dialogKindOf('call')).toBe('talk');
    expect(dialogKindOf('project')).toBe('project');
    expect(isContactAction('project')).toBe(false);
    expect(isContactAction('share')).toBe(false);
    expect(isContactAction('call')).toBe(true);
  });

  it('words the additional-terms clause by count and drops it at zero', () => {
    expect(additionalTermsClause('Priya', 0)).toBe('');
    expect(additionalTermsClause('Priya', 1)).toBe(" and Priya's additional term");
    expect(additionalTermsClause('Priya', 3)).toBe(" and Priya's additional terms");
  });

  it('words each dialog variant', () => {
    expect(dialogHeading('accept', 'Priya')).toBe('Accept the proposal');
    expect(dialogHeading('talk', 'Priya')).toBe('Sign in to talk to Priya');
    expect(dialogHeading('share', 'Priya')).toBe('Sign in to share this proposal');
    expect(dialogHeading('project', 'Priya')).toBe('Sign in to open the project');
    expect(dialogLead('project', SUMMARY)).toContain('Your project is ready');
    expect(codeCtaLabel('project')).toBe('Verify and continue');
    expect(dialogLead('accept', SUMMARY)).toBe('$3,000, fixed price, with Priya Nair @ CloudPeak.');
    expect(dialogLead('accept', { ...SUMMARY, expertOrg: null })).toBe(
      '$3,000, fixed price, with Priya Nair.'
    );
    expect(dialogLead('talk', SUMMARY)).toContain('Ask for changes, send a message');
    expect(dialogLead('share', SUMMARY)).toContain('Share this proposal with a colleague');
    expect(signInAsLine('accept')).toBe('Sign in to accept, as');
    expect(signInAsLine('talk')).toBe('Sign in as');
    expect(codeCtaLabel('accept')).toBe('Verify and accept');
    expect(codeCtaLabel('share')).toBe('Verify and continue');
  });

  it('reads the browser timezone, or null when it is unavailable', () => {
    expect(typeof browserTimezone()).toBe('string');
    vi.spyOn(Intl, 'DateTimeFormat').mockImplementation(() => {
      throw new Error('no intl');
    });
    expect(browserTimezone()).toBeNull();
  });
});
