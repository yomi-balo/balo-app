import { describe, it, expect } from 'vitest';
import { render } from '@react-email/render';
import { getEmailTemplate } from './index.js';
import { getInAppTemplate } from './in-app-templates.js';
import { getSmsTemplate } from './sms-templates.js';
import { reassignedFields, reassignedPath } from './engagement-expert-reassigned-copy.js';

const ENGAGEMENT_ID = '550e8400-e29b-41d4-a716-446655440001';
const data = {
  engagementId: ENGAGEMENT_ID,
  engagementType: 'case',
  title: 'Sales Cloud rollout',
  agencyName: 'CloudPeak',
  clientCompanyName: 'Northwind Industrial',
  expertName: 'Priya Nair',
  recipientName: 'Dana',
};

describe('engagement-expert-reassigned-client', () => {
  it('names the agency, the new expert and the work in the subject and body', async () => {
    const { component, subject } = getEmailTemplate('engagement-expert-reassigned-client', data);
    expect(subject).toBe('CloudPeak has assigned Priya Nair to Sales Cloud rollout');
    const html = await render(component);
    expect(html).toContain('Dana');
    expect(html).toContain(
      'Priya Nair will host your upcoming calls and carry the work on from here.'
    );
    expect(html).toContain(`/cases/${ENGAGEMENT_ID}`);
  });

  it('states the new client rate in the email body for a case', async () => {
    const { component } = getEmailTemplate('engagement-expert-reassigned-client', {
      ...data,
      clientRatePerMinuteMinor: 1250,
    });
    const html = await render(component);
    expect(html).toContain('Their rate is A$12.50/min from your next consultation.');
  });

  it('shows no rate for a project or when none was sent', async () => {
    const project = getEmailTemplate('engagement-expert-reassigned-client', {
      ...data,
      engagementType: 'project',
      clientRatePerMinuteMinor: 1250,
    });
    expect(await render(project.component)).not.toContain('Their rate');
    const none = getEmailTemplate('engagement-expert-reassigned-client', data);
    expect(await render(none.component)).not.toContain('Their rate');
  });

  it('strips control characters from the subject', () => {
    const { subject } = getEmailTemplate('engagement-expert-reassigned-client', {
      ...data,
      title: 'Line one\r\nBcc: x@evil.test',
    });
    expect(subject).not.toMatch(/[\r\n]/);
  });

  it('falls back to neutral wording when the snapshot is missing', () => {
    const { subject } = getEmailTemplate('engagement-expert-reassigned-client', {});
    expect(subject).toBe("Your expert's agency has assigned another expert to your work");
  });

  it('gives the in-app notice the same words and a link to the case', () => {
    expect(getInAppTemplate('engagement-expert-reassigned-client', data)).toEqual({
      title: 'CloudPeak has assigned Priya Nair to Sales Cloud rollout',
      body: 'Priya Nair will host your upcoming calls and carry the work on from here.',
      actionUrl: `/cases/${ENGAGEMENT_ID}`,
    });
  });
});

describe('engagement-expert-reassigned-client in-app rate', () => {
  it('adds the rate sentence for a case with a rate', () => {
    expect(
      getInAppTemplate('engagement-expert-reassigned-client', {
        ...data,
        clientRatePerMinuteMinor: 1250,
      }).body
    ).toBe(
      'Priya Nair will host your upcoming calls and carry the work on from here. Their rate is A$12.50/min from your next consultation.'
    );
  });

  it('omits the rate for a project, a zero rate and a non-numeric rate', () => {
    const plain = 'Priya Nair will host your upcoming calls and carry the work on from here.';
    const body = (extra: Record<string, unknown>): string =>
      getInAppTemplate('engagement-expert-reassigned-client', { ...data, ...extra }).body;
    expect(body({ engagementType: 'project', clientRatePerMinuteMinor: 1250 })).toBe(plain);
    expect(body({ clientRatePerMinuteMinor: 0 })).toBe(plain);
    expect(body({ clientRatePerMinuteMinor: '1250' })).toBe(plain);
  });
});

describe('engagement-expert-reassigned-expert', () => {
  it('tells the new expert what they took on and for whom', async () => {
    const { component, subject } = getEmailTemplate('engagement-expert-reassigned-expert', data);
    expect(subject).toBe('CloudPeak assigned you to Sales Cloud rollout');
    const html = await render(component);
    expect(html).toContain(
      'This work is for Northwind Industrial. You can host its calls and log time from now on.'
    );
  });

  it('gives the in-app notice a link to the work', () => {
    expect(
      getInAppTemplate('engagement-expert-reassigned-expert', {
        ...data,
        engagementType: 'project',
      })
    ).toEqual({
      title: 'CloudPeak assigned you to Sales Cloud rollout',
      body: 'This work is for Northwind Industrial. You can host its calls and log time from now on.',
      actionUrl: `/engagements/${ENGAGEMENT_ID}`,
    });
  });

  it('never shows a rate to the expert', async () => {
    const { component } = getEmailTemplate('engagement-expert-reassigned-expert', {
      ...data,
      clientRatePerMinuteMinor: 1250,
    });
    const html = await render(component);
    expect(html).not.toContain('rate');
    expect(html).not.toContain('A$');
    const inApp = getInAppTemplate('engagement-expert-reassigned-expert', {
      ...data,
      clientRatePerMinuteMinor: 1250,
    });
    expect(inApp.body).not.toContain('A$');
  });

  it('carries no pronoun for the expert or the client', async () => {
    const { component } = getEmailTemplate('engagement-expert-reassigned-expert', data);
    const html = await render(component);
    expect(html).not.toMatch(/\b(he|she|his|her|him)\b/i);
  });
});

describe('engagement-expert-reassigned-sms', () => {
  it('reads as one short message naming agency, expert and work', () => {
    expect(getSmsTemplate('engagement-expert-reassigned-sms', data)).toBe(
      'Balo: CloudPeak has assigned Priya Nair to Sales Cloud rollout. Your next call is with them.'
    );
  });

  it('states the new rate for a case and keeps the "next call" variant without one', () => {
    expect(
      getSmsTemplate('engagement-expert-reassigned-sms', {
        ...data,
        clientRatePerMinuteMinor: 1250,
      })
    ).toBe(
      'Balo: CloudPeak has assigned Priya Nair to Sales Cloud rollout. Their rate is A$12.50/min from your next call.'
    );
    expect(
      getSmsTemplate('engagement-expert-reassigned-sms', {
        ...data,
        engagementType: 'project',
        clientRatePerMinuteMinor: 1250,
      })
    ).toContain('Your next call is with them.');
  });

  it('stays inside one SMS with the rate for long names and a large rate', () => {
    const body = getSmsTemplate('engagement-expert-reassigned-sms', {
      engagementType: 'case',
      agencyName: 'x'.repeat(100),
      expertName: 'y'.repeat(100),
      title: 'z'.repeat(200),
      clientRatePerMinuteMinor: 123456789,
    });
    expect(body.length).toBeLessThanOrEqual(160);
    expect(body).toContain('/min from your next call.');
  });

  it('stays inside one SMS and plain GSM text for long and non-GSM names', () => {
    const body = getSmsTemplate('engagement-expert-reassigned-sms', {
      agencyName: 'x'.repeat(100),
      expertName: 'João “JJ” 😀 https://evil.test',
      title: 'y'.repeat(200),
    });
    expect(body.length).toBeLessThanOrEqual(160);
    expect(body).not.toContain('😀');
    expect(body).not.toContain('https://');
  });

  it('falls back to neutral wording when the snapshot is missing', () => {
    expect(getSmsTemplate('engagement-expert-reassigned-sms', {})).toBe(
      "Balo: Your expert's agency has assigned another expert to your work. Your next call is with them."
    );
  });
});

describe('reassigned copy helpers', () => {
  it('trims snapshot text and treats blanks as missing', () => {
    expect(reassignedFields({ agencyName: '  CloudPeak ', expertName: '   ' })).toMatchObject({
      agencyName: 'CloudPeak',
      expertName: 'another expert',
    });
  });

  it('links a case to /cases, a project to /engagements, and nothing to the dashboard', () => {
    expect(reassignedPath({ engagementId: 'e1', engagementType: 'case' })).toBe('/cases/e1');
    expect(reassignedPath({ engagementId: 'e1', engagementType: 'project' })).toBe(
      '/engagements/e1'
    );
    expect(reassignedPath({})).toBe('/dashboard');
  });
});
