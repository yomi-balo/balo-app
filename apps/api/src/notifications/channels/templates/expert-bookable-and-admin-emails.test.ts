import { describe, expect, it } from 'vitest';
import { render } from '@react-email/render';
import { getEmailTemplate } from './index.js';
import { expertBookableOnCaseCopy, expertBookableOnCasePath } from './expert-bookable-on-case.js';
import { callNoAnswerAdminHeading } from './call-no-answer-admin.js';

function clean(html: string): string {
  return html.replaceAll('<!-- -->', '').replaceAll('&amp;', '&').replaceAll('&#x27;', "'");
}

describe('expert-bookable-on-case-client email (BAL-707)', () => {
  const data = {
    recipientName: 'Alex',
    engagementId: 'eng-1',
    expertFirstName: 'Sandy',
    caseTitle: 'Flow migration',
  };

  it('has the ticket subject, body and a Book a call button to the picker', async () => {
    const { component, subject } = getEmailTemplate('expert-bookable-on-case-client', data);
    const html = clean(await render(component));

    expect(subject).toBe('You can now book a call with Sandy');
    expect(html).toContain('Hi Alex,');
    expect(html).toContain(
      'Sandy has set up bookings, so you can pick a time that suits you on Flow migration.'
    );
    expect(html).toContain('Book a call');
    expect(html).toContain('/cases/eng-1?book=1&src=bookable_notice');
  });

  it('degrades to neutral names rather than printing undefined', async () => {
    const { component, subject } = getEmailTemplate('expert-bookable-on-case-client', {});
    expect(subject).toBe('You can now book a call with your expert');
    expect(clean(await render(component))).not.toContain('undefined');
  });

  it('shares its wording and path with the in-app row', () => {
    const copy = expertBookableOnCaseCopy({ expertFirstName: 'Sandy', caseTitle: 'Flow' });
    expect(copy.inAppBody).toBe('Pick a time that suits you on Flow.');
    expect(expertBookableOnCasePath('e')).toBe('/cases/e?book=1&src=bookable_notice');
  });
});

describe('call-no-answer-admin email (BAL-707)', () => {
  const data = {
    engagementId: 'eng-1',
    callCaseTitle: 'Flow migration',
    callerPersonLabel: 'Jordan Lee @ Northwind Industrial',
    calleeExpertLabel: 'Sandy Cho @ CloudPeak',
    startedAt: '2026-11-17T00:41:00.000Z',
  };

  it('names the caller and expert, the time in UTC and the case, with a link to it', async () => {
    const { component, subject } = getEmailTemplate('call-no-answer-admin', data);
    const html = clean(await render(component));

    expect(subject).toBe('Jordan Lee @ Northwind Industrial tried to call Sandy Cho @ CloudPeak');
    expect(html).toContain('No answer at 00:41 (UTC) on Flow migration.');
    expect(html).toContain('Open the case');
    expect(html).toContain('/cases/eng-1');
    expect(html).not.toContain('Tried to call');
  });

  it('shows only the tags that hold, in order', async () => {
    const { component } = getEmailTemplate('call-no-answer-admin', {
      ...data,
      expertSignedIn: false,
      expertPhoneVerified: false,
      expertHasCalendar: false,
    });
    expect(clean(await render(component))).toContain(
      'Worth a look: Not signed in to new Balo · No verified mobile · No calendar'
    );
  });

  it('shows no tag line when nothing is wrong', async () => {
    const { component } = getEmailTemplate('call-no-answer-admin', data);
    expect(clean(await render(component))).not.toContain('Worth a look');
  });

  it('omits the time clause for an unreadable instant and degrades names', async () => {
    const { component, subject } = getEmailTemplate('call-no-answer-admin', { startedAt: 'nope' });
    const html = clean(await render(component));

    expect(subject).toBe(
      callNoAnswerAdminHeading({ callerPersonLabel: 'A client', calleeExpertLabel: 'an expert' })
    );
    expect(html).toContain('No answer on a case.');
    expect(html).not.toContain('undefined');
  });
});
