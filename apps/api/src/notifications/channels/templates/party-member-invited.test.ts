import { describe, it, expect } from 'vitest';
import { render } from '@react-email/render';
import { getEmailTemplate } from './index.js';
import { getInAppTemplate } from './in-app-templates.js';

const INVITE_ID = '550e8400-e29b-41d4-a716-446655440005';

/** A fixed far-future instant, so the formatted date never drifts. */
const EXPIRES_AT = new Date(Date.UTC(2100, 6, 12)).toISOString();

const base = {
  inviteId: INVITE_ID,
  partyType: 'company',
  partyName: 'Northwind Industrial',
  inviterName: 'Dana Okoro',
  recipientEmail: 'avery@northwind.com',
  expiresAt: EXPIRES_AT,
};

/** React inserts `<!-- -->` between adjacent text nodes; strip them so copy reads as written. */
async function htmlFor(data: Record<string, unknown>): Promise<string> {
  const { component } = getEmailTemplate('party-member-invited', data);
  return (await render(component)).replaceAll('<!-- -->', '');
}

describe('party-member-invited email: company', () => {
  it('builds the subject from the inviter and the team', () => {
    expect(getEmailTemplate('party-member-invited', base).subject).toBe(
      'Dana Okoro invited you to join Northwind Industrial on Balo'
    );
  });

  it('greets generically, links to the accept screen and explains sign-up without an account', async () => {
    const html = await htmlFor(base);
    expect(html).toContain('Hi there,');
    expect(html).toContain('Join Northwind Industrial');
    expect(html).toContain(`/onboarding/invite/${INVITE_ID}`);
    expect(html).toContain('Dana Okoro @ Northwind Industrial invited you.');
    expect(html).toContain('avery@northwind.com');
    expect(html).toContain('New to Balo?');
    expect(html).toContain('stays open until 12 July 2100');
  });

  it('greets by name and drops the sign-up clause when the address has an account', async () => {
    const html = await htmlFor({ ...base, user: { firstName: ' Avery ', lastName: 'Lin' } });
    expect(html).toContain('Hi Avery,');
    expect(html).not.toContain('New to Balo?');
    expect(html).toContain('stays open until 12 July 2100');
  });

  it('falls back to "there" for an account with no first name', async () => {
    const html = await htmlFor({ ...base, user: { firstName: '  ', lastName: 'Lin' } });
    expect(html).toContain('Hi there,');
    expect(html).not.toContain('New to Balo?');
  });

  it('does not render the agency notice', async () => {
    const html = await htmlFor(base);
    expect(html).not.toContain('What happens next');
    expect(html).not.toContain('Start your application');
  });

  it('keeps a newline in the team or inviter name out of the subject', () => {
    const { subject } = getEmailTemplate('party-member-invited', {
      ...base,
      partyName: 'Northwind\r\nBcc: attacker@evil.com',
      inviterName: 'Dana\nOkoro',
    });
    expect(subject).not.toMatch(/[\r\n]/);
  });

  it('degrades to neutral names and the onboarding entry when the payload is sparse', async () => {
    const { subject, component } = getEmailTemplate('party-member-invited', {});
    const html = await render(component);
    expect(subject).toBe('A teammate invited you to join your team on Balo');
    expect(html).toContain('/onboarding');
    expect(html).not.toContain('undefined');
  });
});

describe('party-member-invited email: agency', () => {
  const agency = { ...base, partyType: 'agency', partyName: 'CloudPeak' };

  it('links to the expert application and explains what happens next', async () => {
    const html = await htmlFor(agency);
    expect(html).toContain('Start your application');
    expect(html).toContain('/expert/apply');
    expect(html).not.toContain('/onboarding/invite/');
    expect(html).toContain('What happens next');
    expect(html).toContain('Apply with this email address');
    expect(html).toContain('Dana Okoro @ CloudPeak invited you.');
  });

  it('carries no expiry line', async () => {
    const html = await htmlFor(agency);
    expect(html).not.toContain('stays open until');
    expect(html).not.toContain('New to Balo?');
  });
});

describe('party-member-invited in-app', () => {
  it('opens the accept screen for a company invite', () => {
    expect(getInAppTemplate('party-member-invited', base)).toEqual({
      title: "You're invited to join Northwind Industrial",
      body: 'Dana Okoro @ Northwind Industrial invited you. Open the invite to join the team.',
      actionUrl: `/onboarding/invite/${INVITE_ID}`,
    });
  });

  it('opens the expert application for an agency invite', () => {
    expect(
      getInAppTemplate('party-member-invited', {
        ...base,
        partyType: 'agency',
        partyName: 'CloudPeak',
      })
    ).toEqual({
      title: "You're invited to join CloudPeak",
      body: 'Dana Okoro @ CloudPeak invited you. Apply as an expert to join the team.',
      actionUrl: '/expert/apply',
    });
  });

  it('falls back to neutral names and no link when the payload is sparse', () => {
    expect(getInAppTemplate('party-member-invited', {})).toEqual({
      title: "You're invited to join your team",
      body: 'A teammate @ your team invited you. Open the invite to join the team.',
      actionUrl: undefined,
    });
  });
});

describe('party-invite-accepted in-app', () => {
  const data = {
    partyName: 'Northwind Industrial',
    inviterName: 'Dana Okoro',
    user: { firstName: 'Avery', lastName: 'Lin' },
  };

  it('names the person who joined and links to the team page', () => {
    expect(getInAppTemplate('party-invite-accepted', data)).toEqual({
      title: 'Avery Lin joined Northwind Industrial',
      body: 'They accepted the invite from Dana Okoro.',
      actionUrl: '/settings/team',
    });
  });

  it('falls back to neutral names for a sparse payload', () => {
    expect(getInAppTemplate('party-invite-accepted', {})).toEqual({
      title: 'A teammate joined your team',
      body: 'They accepted the invite from A teammate.',
      actionUrl: '/settings/team',
    });
  });
});
