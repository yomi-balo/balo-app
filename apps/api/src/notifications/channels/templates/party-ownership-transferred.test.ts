import { describe, it, expect } from 'vitest';
import { render } from '@react-email/render';
import {
  PartyOwnerAssignedEmail,
  PartyOwnershipNewOwnerEmail,
  PartyOwnershipPreviousOwnerEmail,
  newOwnerGainsLine,
  ownershipScope,
  previousOwnerKeepsLine,
} from './party-ownership-transferred.js';
import { getEmailTemplate } from './index.js';
import { getInAppTemplate } from './in-app-templates.js';

const BASE = 'https://app.balo.expert';
const COMPANY_SCOPE = 'the team, billing and how people join';
const AGENCY_SCOPE = 'the team, the agency’s engagements and its payout details';

const data = {
  partyType: 'company',
  partyName: 'Northwind Industrial',
  newOwnerName: 'Sam Lee',
  previousOwnerName: 'Dana Okoro',
  newOwnerWasAdmin: false,
  recipientName: 'Sam',
};

describe('ownership copy helpers', () => {
  it('maps the party type to its scope, defaulting to the company scope', () => {
    expect(ownershipScope('company')).toBe(COMPANY_SCOPE);
    expect(ownershipScope('agency')).toBe(AGENCY_SCOPE);
    expect(ownershipScope(undefined)).toBe(COMPANY_SCOPE);
  });

  it('promises the scope to a non-admin and says an admin already manages it', () => {
    expect(newOwnerGainsLine('company', false)).toBe(
      `You can now manage ${COMPANY_SCOPE}, and change or remove admins.`
    );
    expect(newOwnerGainsLine('company', true)).toBe(
      `You can now change and remove admins. You already manage ${COMPANY_SCOPE}.`
    );
  });

  it('tells the previous owner what they keep, naming payout details for an agency', () => {
    expect(previousOwnerKeepsLine('company')).toBe(
      `You’re now an admin, so you still manage ${COMPANY_SCOPE}.`
    );
    expect(previousOwnerKeepsLine('agency')).toContain('its payout details');
  });
});

describe('PartyOwnershipNewOwnerEmail', () => {
  const props = {
    firstName: 'Sam',
    partyName: 'Northwind Industrial',
    partyType: 'company',
    previousOwnerName: 'Dana Okoro',
    newOwnerWasAdmin: false,
    teamUrl: `${BASE}/settings/team`,
    baseUrl: BASE,
  };

  it('promises the scope, says the previous owner stays on and carries the CTA', async () => {
    const html = await render(PartyOwnershipNewOwnerEmail(props));
    expect(html).toContain('Balo moved ownership of Northwind Industrial to you.');
    expect(html).toContain(`You can now manage ${COMPANY_SCOPE}, and change or remove admins.`);
    expect(html).toContain('Dana Okoro stays on as an admin.');
    expect(html).toContain('Open your team');
    expect(html).toContain('/settings/team');
  });

  it('says an admin already manages the scope', async () => {
    const html = await render(PartyOwnershipNewOwnerEmail({ ...props, newOwnerWasAdmin: true }));
    expect(html).toContain(`You already manage ${COMPANY_SCOPE}.`);
    expect(html).not.toContain('You can now manage');
  });

  it('names payout details for an agency', async () => {
    const html = await render(
      PartyOwnershipNewOwnerEmail({ ...props, partyType: 'agency', newOwnerWasAdmin: true })
    );
    expect(html).toContain('its payout details');
  });
});

describe('PartyOwnershipPreviousOwnerEmail', () => {
  it('says who owns it now, what the previous owner keeps and where to turn', async () => {
    const html = await render(
      PartyOwnershipPreviousOwnerEmail({
        firstName: 'Dana',
        partyName: 'Northwind Industrial',
        partyType: 'company',
        newOwnerName: 'Sam Lee',
        baseUrl: BASE,
      })
    );
    expect(html).toContain('Balo moved ownership of Northwind Industrial to Sam Lee.');
    expect(html).toContain(`You’re now an admin, so you still manage ${COMPANY_SCOPE}.`);
    expect(html).toContain('If you weren’t expecting this, contact Balo support.');
  });
});

describe('getEmailTemplate — ownership transferred', () => {
  it('builds the new owner subject and a company team link', async () => {
    const { component, subject } = getEmailTemplate('party-ownership-transferred-new-owner', data);
    expect(subject).toBe('You’re now the owner of Northwind Industrial');
    const html = await render(component);
    expect(html).toContain('/settings/team');
    expect(html).toContain('Dana Okoro stays on as an admin.');
  });

  it('links an agency new owner to the Team tab and reads the admin flag', async () => {
    const { component } = getEmailTemplate('party-ownership-transferred-new-owner', {
      ...data,
      partyType: 'agency',
      newOwnerWasAdmin: true,
    });
    const html = await render(component);
    expect(html).toContain('/expert/settings?tab=team');
    expect(html).toContain('You already manage');
  });

  it('builds the previous owner subject from the new owner name', async () => {
    const { component, subject } = getEmailTemplate(
      'party-ownership-transferred-previous-owner',
      data
    );
    expect(subject).toBe('Sam Lee is now the owner of Northwind Industrial');
    expect(await render(component)).toContain('Balo moved ownership of Northwind Industrial');
  });

  it('degrades with no payload data', () => {
    expect(getEmailTemplate('party-ownership-transferred-new-owner', {}).subject).toBe(
      'You’re now the owner of your organization'
    );
    expect(getEmailTemplate('party-ownership-transferred-previous-owner', {}).subject).toBe(
      'A teammate is now the owner of your organization'
    );
  });

  it('strips control characters from names in the subject', () => {
    const { subject } = getEmailTemplate('party-ownership-transferred-previous-owner', {
      ...data,
      newOwnerName: 'Sam\r\nBcc: x',
    });
    expect(subject).not.toMatch(/[\r\n]/);
  });
});

describe('getInAppTemplate — ownership transferred', () => {
  it('tells the new owner', () => {
    expect(getInAppTemplate('party-ownership-transferred-new-owner', data)).toEqual({
      title: 'You’re now the owner',
      body: 'Balo moved ownership of Northwind Industrial to you.',
      actionUrl: '/settings/team',
    });
  });

  it('tells the previous owner who owns it now', () => {
    expect(
      getInAppTemplate('party-ownership-transferred-previous-owner', {
        ...data,
        partyType: 'agency',
      })
    ).toEqual({
      title: 'Ownership moved',
      body: 'Balo moved ownership of Northwind Industrial to Sam Lee. You’re now an admin.',
      actionUrl: '/expert/settings?tab=team',
    });
  });

  it('tells the other admins both names', () => {
    expect(getInAppTemplate('party-ownership-transferred-admins', data)).toEqual({
      title: 'New owner',
      body: 'Sam Lee now owns Northwind Industrial. Dana Okoro is an admin.',
      actionUrl: '/settings/team',
    });
  });

  it('degrades to neutral wording with no payload data', () => {
    expect(getInAppTemplate('party-ownership-transferred-admins', {}).body).toBe(
      'A teammate now owns your organization. A teammate is an admin.'
    );
  });
});

describe('PartyOwnerAssignedEmail (BAL-703)', () => {
  const props = {
    firstName: 'Sam',
    partyName: 'Northwind Industrial',
    partyType: 'company',
    newOwnerWasAdmin: false,
    teamUrl: `${BASE}/settings/team`,
    baseUrl: BASE,
  };

  it('promises the scope to a non-admin, never mentions a previous owner and carries the CTA', async () => {
    const html = await render(PartyOwnerAssignedEmail(props));
    expect(html).toContain('You’re now the owner of Northwind Industrial');
    expect(html).toContain('Balo has made you the owner of Northwind Industrial.');
    expect(html).toContain(`You can now manage ${COMPANY_SCOPE}, and change or remove admins.`);
    expect(html).not.toContain('stays on as an admin');
    expect(html).toContain('Open your team');
    expect(html).toContain('/settings/team');
    expect(html).toContain('Questions about your access?');
  });

  it('says an admin already manages the scope', async () => {
    const html = await render(PartyOwnerAssignedEmail({ ...props, newOwnerWasAdmin: true }));
    expect(html).toContain(
      `You can now change and remove admins. You already manage ${COMPANY_SCOPE}.`
    );
    expect(html).not.toContain('You can now manage');
    expect(html).not.toContain('stays on as an admin');
  });
});

describe('getEmailTemplate — owner assigned (BAL-703)', () => {
  it('builds the subject and a company team link, reading the admin flag', async () => {
    const { component, subject } = getEmailTemplate('party-owner-assigned-new-owner', {
      ...data,
      newOwnerWasAdmin: true,
    });
    expect(subject).toBe('You’re now the owner of Northwind Industrial');
    const html = await render(component);
    expect(html).toContain('/settings/team');
    expect(html).toContain('You already manage');
  });

  it('degrades with no payload data', () => {
    expect(getEmailTemplate('party-owner-assigned-new-owner', {}).subject).toBe(
      'You’re now the owner of your organization'
    );
  });
});

describe('getInAppTemplate — owner assigned (BAL-703)', () => {
  it('tells the new owner', () => {
    expect(getInAppTemplate('party-owner-assigned-new-owner', data)).toEqual({
      title: 'You’re now the owner',
      body: 'Balo made you the owner of Northwind Industrial.',
      actionUrl: '/settings/team',
    });
  });

  it('tells the other admins who owns it now', () => {
    expect(getInAppTemplate('party-owner-assigned-admins', data)).toEqual({
      title: 'New owner',
      body: 'Sam Lee now owns Northwind Industrial.',
      actionUrl: '/settings/team',
    });
  });

  it('degrades to neutral wording with no payload data', () => {
    expect(getInAppTemplate('party-owner-assigned-admins', {}).body).toBe(
      'A teammate now owns your organization.'
    );
  });
});
