import { describe, it, expect } from 'vitest';
import { render } from '@react-email/render';
import { getEmailTemplate } from './index.js';
import { getInAppTemplate } from './in-app-templates.js';

const removed = {
  partyType: 'agency',
  partyName: 'CloudPeak',
  actorName: 'Dana Okoro',
  removedName: 'Sam Lee',
  recipientName: 'Sam',
};

const renderRemoved = async (flags: Record<string, unknown>): Promise<string> => {
  const { component } = getEmailTemplate('party-agency-member-removed', { ...removed, ...flags });
  return render(component);
};

describe('party-agency-member-removed email', () => {
  it('builds the subject and first paragraph from the payload snapshots', async () => {
    const { subject } = getEmailTemplate('party-agency-member-removed', removed);
    expect(subject).toBe("You've been removed from CloudPeak on Balo");
    const html = await renderRemoved({});
    expect(html).toContain('Dana Okoro @ CloudPeak removed you from the team.');
    expect(html).toContain(
      'You no longer have access to CloudPeak&#x27;s clients, cases and projects.'
    );
  });

  it('retired login with an expert profile points to a personal account and support', async () => {
    const html = await renderRemoved({ loginRetired: true, hadExpertProfile: true });
    expect(html).toContain(
      'The login on this email has stopped working because it belongs to CloudPeak.'
    );
    expect(html).toContain(
      'create an account with a personal email, then ask Balo support to move them across.'
    );
  });

  it('retired login without an expert profile only asks for a personal account', async () => {
    const html = await renderRemoved({ loginRetired: true, hadExpertProfile: false });
    expect(html).toContain('To keep using Balo, create an account with a personal email.');
    expect(html).not.toContain('move them across');
  });

  it('a kept login whose profile moved to an agency-of-one carries on as an independent expert', async () => {
    const html = await renderRemoved({
      loginRetired: false,
      hadExpertProfile: true,
      continuesSolo: true,
    });
    expect(html).toContain('carry on as an independent expert');
    expect(html).toContain('Add your payout details in Expert Settings to appear in search again.');
    expect(html).not.toContain('stopped working');
  });

  it('a kept login whose profile links another agency is not told to go independent', async () => {
    const html = await renderRemoved({ loginRetired: false, hadExpertProfile: true });
    expect(html).toContain('Your Balo account stays open and you can sign in as usual.');
    expect(html).not.toContain('independent expert');
  });

  it('a kept login without an expert profile just stays open', async () => {
    const html = await renderRemoved({ loginRetired: false, hadExpertProfile: false });
    expect(html).toContain('Your Balo account stays open and you can sign in as usual.');
  });

  it('degrades with no payload data', () => {
    expect(getEmailTemplate('party-agency-member-removed', {}).subject).toBe(
      "You've been removed from your agency on Balo"
    );
  });

  it('does not name an agency email address', async () => {
    const html = await renderRemoved({ loginRetired: true, hadExpertProfile: true });
    expect(html).not.toMatch(/\w@cloudpeak/i);
  });
});

const left = {
  partyType: 'agency',
  partyName: 'CloudPeak',
  leaverName: 'Sam Lee',
  recipientName: 'Alex',
};

describe('party-member-left email', () => {
  it('says how many pieces of work need an expert and links to the Team tab', async () => {
    const { component, subject } = getEmailTemplate('party-member-left', {
      ...left,
      liveWorkCount: 3,
    });
    expect(subject).toBe('Sam Lee left CloudPeak');
    const html = await render(component);
    expect(html).toContain('3 pieces of their work need an expert.');
    expect(html).toContain('Needs an expert');
    expect(html).toContain('Open the Team tab');
    expect(html).toContain('/expert/settings?tab=team');
  });

  it('uses the singular for one piece of work', async () => {
    const { component } = getEmailTemplate('party-member-left', { ...left, liveWorkCount: 1 });
    expect(await render(component)).toContain('One piece of their work needs an expert.');
  });

  it('says nothing needs handing over when there is no live work', async () => {
    const { component } = getEmailTemplate('party-member-left', { ...left, liveWorkCount: 0 });
    expect(await render(component)).toContain('Nothing of theirs needs handing over.');
  });

  it('degrades with no payload data', () => {
    expect(getEmailTemplate('party-member-left', {}).subject).toBe('A teammate left your agency');
  });
});

describe('getInAppTemplate — agency departure', () => {
  it('leaves the admins body unchanged for a company payload', () => {
    expect(
      getInAppTemplate('party-member-removed-admins', {
        partyType: 'company',
        partyName: 'Northwind Industrial',
        actorName: 'Dana Okoro',
        removedName: 'Sam Lee',
      })
    ).toEqual({
      title: 'Sam Lee was removed from Northwind Industrial',
      body: 'Removed by Dana Okoro.',
      actionUrl: '/settings/team',
    });
  });

  it('adds the count sentence for an agency removal with live work', () => {
    const { body, actionUrl } = getInAppTemplate('party-member-removed-admins', {
      ...removed,
      liveWorkCount: 2,
    });
    expect(body).toBe(
      "Removed by Dana Okoro. 2 pieces of their work need an expert. They're listed under Needs an expert on the Team tab. You and the other admins can host and manage them in the meantime."
    );
    expect(actionUrl).toBe('/expert/settings?tab=team');
  });

  it('adds nothing for an agency removal with no live work', () => {
    expect(
      getInAppTemplate('party-member-removed-admins', { ...removed, liveWorkCount: 0 }).body
    ).toBe('Removed by Dana Okoro.');
  });

  it('tells the admins who left and what needs handing over', () => {
    expect(getInAppTemplate('party-member-left', { ...left, liveWorkCount: 1 })).toEqual({
      title: 'Sam Lee left CloudPeak',
      body: "One piece of their work needs an expert. They're listed under Needs an expert on the Team tab. You and the other admins can host and manage them in the meantime.",
      actionUrl: '/expert/settings?tab=team',
    });
    expect(getInAppTemplate('party-member-left', { ...left, liveWorkCount: 0 }).body).toBe(
      'Nothing of theirs needs handing over.'
    );
  });

  it('degrades to neutral wording with no data', () => {
    expect(getInAppTemplate('party-member-left', {}).title).toBe(
      'A teammate left your organization'
    );
  });
});
