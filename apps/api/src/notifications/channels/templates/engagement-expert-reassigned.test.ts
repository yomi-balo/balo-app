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

describe('engagement-expert-reassigned-expert', () => {
  it('tells the new expert what they took on and for whom', async () => {
    const { component, subject } = getEmailTemplate('engagement-expert-reassigned-expert', data);
    expect(subject).toBe('CloudPeak assigned you Sales Cloud rollout');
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
      title: 'CloudPeak assigned you Sales Cloud rollout',
      body: 'This work is for Northwind Industrial. You can host its calls and log time from now on.',
      actionUrl: `/engagements/${ENGAGEMENT_ID}`,
    });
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
