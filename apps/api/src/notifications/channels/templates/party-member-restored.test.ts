import { describe, it, expect } from 'vitest';
import { render } from '@react-email/render';
import { PartyMemberRestoredEmail } from './party-member-restored.js';
import { getEmailTemplate } from './index.js';
import { getInAppTemplate } from './in-app-templates.js';

const BASE = 'https://app.balo.expert';

const data = {
  partyType: 'agency',
  partyName: 'CloudPeak',
  memberName: 'Sam Lee',
  recipientName: 'Sam',
  approved: true,
};

describe('PartyMemberRestoredEmail', () => {
  it('approved: says the login works again, then sends them to finish setting up so clients can book them', async () => {
    const html = await render(
      PartyMemberRestoredEmail({
        firstName: 'Sam',
        partyName: 'CloudPeak',
        approved: true,
        actionUrl: `${BASE}/expert/settings`,
        baseUrl: BASE,
      })
    );
    expect(html).toContain('your login works again');
    expect(html).toContain('back on CloudPeak’s team as an expert.');
    expect(html).toContain('Finish the setup checklist in expert settings');
    expect(html).toContain('so clients can book you again');
    expect(html).toContain('Open expert settings');
    expect(html).toContain(`${BASE}/expert/settings`);
    expect(html).not.toContain('application');
  });

  it('not approved: back on the team, the application continues, and no promise of bookings', async () => {
    const html = await render(
      PartyMemberRestoredEmail({
        firstName: 'Sam',
        partyName: 'CloudPeak',
        approved: false,
        actionUrl: `${BASE}/expert/apply`,
        baseUrl: BASE,
      })
    );
    expect(html).toContain('back on CloudPeak’s team.');
    expect(html).not.toContain('as an expert');
    expect(html).toContain('Your expert application continues from where it was.');
    expect(html).toContain('Open your application');
    expect(html).toContain(`${BASE}/expert/apply`);
    expect(html).not.toContain('book you');
    expect(html).not.toContain('/expert/settings');
  });
});

describe('getEmailTemplate — member restored', () => {
  it('builds the subject from the party name and links an approved expert to settings', async () => {
    const { component, subject } = getEmailTemplate('party-member-restored', data);
    expect(subject).toBe('You’re back on CloudPeak’s team');
    const html = await render(component);
    expect(html).toContain('Sam<!-- -->,');
    expect(html).toContain('/expert/settings');
    expect(html).toContain('clients can book you again');
  });

  it('links anyone not approved to their application', async () => {
    const html = await render(
      getEmailTemplate('party-member-restored', { ...data, approved: false }).component
    );
    expect(html).toContain('/expert/apply');
    expect(html).not.toContain('book you');
  });

  it('degrades with no payload data, worded as not approved', async () => {
    const { component, subject } = getEmailTemplate('party-member-restored', {});
    expect(subject).toBe('You’re back on your agency’s team');
    expect(await render(component)).not.toContain('book you');
  });

  it('strips control characters from the party name in the subject', () => {
    const { subject } = getEmailTemplate('party-member-restored', {
      ...data,
      partyName: 'CloudPeak\r\nBcc: x',
    });
    expect(subject).not.toMatch(/[\r\n]/);
  });
});

describe('getInAppTemplate — member restored admins', () => {
  it('approved: tells the admins who is back and that clients can book them once set up', () => {
    expect(getInAppTemplate('party-member-restored-admins', data)).toEqual({
      title: 'Sam Lee is back on the team',
      body: 'Balo put Sam Lee back on CloudPeak as an expert. Once they finish setting up, clients can book them again.',
      actionUrl: '/expert/settings?tab=team',
    });
  });

  it('not approved: the application continues, with no promise of bookings', () => {
    expect(
      getInAppTemplate('party-member-restored-admins', { ...data, approved: false }).body
    ).toBe(
      'Balo put Sam Lee back on CloudPeak. Their expert application continues from where it was.'
    );
  });

  it('degrades to neutral wording with no payload data', () => {
    const notice = getInAppTemplate('party-member-restored-admins', {});
    expect(notice.title).toBe('A teammate is back on the team');
    expect(notice.body).not.toContain('book');
  });
});
