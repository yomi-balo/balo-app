import { describe, it, expect } from 'vitest';
import { render } from '@react-email/render';
import {
  PartyMemberMadeAdminEmail,
  adminCapabilityLine,
  baseRoleWithArticle,
  partyMemberRolePath,
} from './party-member-role.js';
import { getEmailTemplate } from './index.js';
import { getInAppTemplate } from './in-app-templates.js';

const BASE = 'https://app.balo.expert';
const data = {
  partyType: 'company',
  partyName: 'Northwind Industrial',
  actorLabel: 'Dana Okoro @ Northwind Industrial',
  actorName: 'Dana Okoro',
  user: { firstName: 'Sam', lastName: 'Lee' },
  recipientName: 'Sam',
};

describe('party member role helpers', () => {
  it('maps the party type to its team page, copy and base-role noun', () => {
    expect(partyMemberRolePath('company')).toBe('/settings/team');
    expect(partyMemberRolePath('agency')).toBe('/expert/settings?tab=team');
    expect(adminCapabilityLine('company')).toBe('Manage the team, billing and how people join.');
    expect(adminCapabilityLine('agency')).toBe('Manage the team and open all of its engagements.');
    expect(baseRoleWithArticle('company')).toBe('a member');
    expect(baseRoleWithArticle('agency')).toBe('an expert');
  });
});

describe('PartyMemberMadeAdminEmail', () => {
  const props = {
    firstName: 'Sam',
    actorLabel: data.actorLabel,
    partyName: data.partyName,
    teamUrl: `${BASE}/settings/team`,
    baseUrl: BASE,
  };

  it('names the actor with the party on first mention, carries the CTA', async () => {
    const html = await render(PartyMemberMadeAdminEmail(props));
    expect(html).toContain(
      'Dana Okoro @ Northwind Industrial made you an admin of Northwind Industrial.'
    );
    expect(html).toContain('Manage the team, billing and how people join.');
    expect(html).toContain('Open your team');
    expect(html).toContain('/settings/team');
  });

  it('uses the agency capability line for an agency', async () => {
    const html = await render(PartyMemberMadeAdminEmail({ ...props, partyType: 'agency' }));
    expect(html).toContain('Manage the team and open all of its engagements.');
  });
});

describe('getEmailTemplate — party-member-made-admin', () => {
  it('builds the subject and a company CTA', async () => {
    const { component, subject } = getEmailTemplate('party-member-made-admin', data);
    expect(subject).toBe("You're now an admin of Northwind Industrial");
    expect(await render(component)).toContain(`/settings/team`);
  });

  it('links an agency to the Team tab', async () => {
    const { component } = getEmailTemplate('party-member-made-admin', {
      ...data,
      partyType: 'agency',
    });
    expect(await render(component)).toContain('/expert/settings?tab=team');
  });

  it('degrades with no payload data', () => {
    expect(getEmailTemplate('party-member-made-admin', {}).subject).toBe(
      "You're now an admin of your organization"
    );
  });
});

describe('getInAppTemplate — member role changes', () => {
  it('made-admin names the actor with the party', () => {
    expect(getInAppTemplate('party-member-made-admin', data)).toEqual({
      title: "You're now an admin",
      body: 'Dana Okoro @ Northwind Industrial made you an admin of Northwind Industrial',
      actionUrl: '/settings/team',
    });
  });

  it('made-base says member for a company and expert for an agency', () => {
    expect(getInAppTemplate('party-member-made-base', data)).toEqual({
      title: 'Your access changed',
      body: 'Dana Okoro @ Northwind Industrial made you a member of Northwind Industrial',
      actionUrl: '/settings/team',
    });
    const agency = getInAppTemplate('party-member-made-base', { ...data, partyType: 'agency' });
    expect(agency.body).toContain('made you an expert of');
    expect(agency.actionUrl).toBe('/expert/settings?tab=team');
  });

  it('owner FYI uses the bare actor and target names', () => {
    expect(getInAppTemplate('party-member-made-admin-owner', data)).toEqual({
      title: 'New admin on your team',
      body: 'Dana Okoro made Sam Lee an admin of Northwind Industrial',
      actionUrl: '/settings/team',
    });
  });

  it('degrades to neutral wording with no hydrated data', () => {
    expect(getInAppTemplate('party-member-made-admin', {}).body).toBe(
      'A teammate made you an admin of your organization'
    );
    expect(getInAppTemplate('party-member-made-admin-owner', {}).body).toBe(
      'A teammate made A teammate an admin of your organization'
    );
  });
});
