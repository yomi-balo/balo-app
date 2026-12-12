import { describe, it, expect } from 'vitest';
import { render } from '@react-email/render';
import { PartyMemberRemovedEmail } from './party-member-removed.js';
import { getEmailTemplate } from './index.js';
import { getInAppTemplate } from './in-app-templates.js';

const BASE = 'https://app.balo.expert';
const data = {
  partyType: 'company',
  partyName: 'Northwind Industrial',
  actorName: 'Dana Okoro',
  removedName: 'Sam Lee',
  recipientName: 'Sam',
};

describe('PartyMemberRemovedEmail', () => {
  it('names the actor with the party, says the account stays and how to be re-invited', async () => {
    const html = await render(
      PartyMemberRemovedEmail({
        firstName: 'Sam',
        actorName: 'Dana Okoro',
        partyName: 'Northwind Industrial',
        baseUrl: BASE,
      })
    );
    expect(html).toContain('Dana Okoro @ Northwind Industrial removed you from the team.');
    expect(html).toContain('Your Balo account stays open and you can sign in as usual.');
    expect(html).toContain(
      'ask Dana Okoro or another admin at Northwind Industrial to invite you again.'
    );
    expect(html).toContain('Sam');
  });
});

describe('getEmailTemplate — party-member-removed', () => {
  it('builds the subject and body from the payload snapshots', async () => {
    const { component, subject } = getEmailTemplate('party-member-removed', data);
    expect(subject).toBe("You've been removed from Northwind Industrial on Balo");
    expect(await render(component)).toContain('Dana Okoro @ Northwind Industrial removed you');
  });

  it('degrades with no payload data', () => {
    expect(getEmailTemplate('party-member-removed', {}).subject).toBe(
      "You've been removed from your organization on Balo"
    );
  });
});

describe('getInAppTemplate — member removal', () => {
  it('tells the removed person who acted, and that the account stays', () => {
    expect(getInAppTemplate('party-member-removed', data)).toEqual({
      title: 'Removed from Northwind Industrial',
      body: 'Dana Okoro @ Northwind Industrial removed you. Your Balo account stays open.',
    });
  });

  it('tells the admins who was removed and by whom, linking to the team page', () => {
    expect(getInAppTemplate('party-member-removed-admins', data)).toEqual({
      title: 'Sam Lee was removed from Northwind Industrial',
      body: 'Removed by Dana Okoro.',
      actionUrl: '/settings/team',
    });
  });

  it('degrades to neutral wording with no data', () => {
    expect(getInAppTemplate('party-member-removed-admins', {}).title).toBe(
      'A teammate was removed from your organization'
    );
  });
});
