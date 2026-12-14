import { createElement } from 'react';
import { describe, expect, it } from 'vitest';
import { render } from '@react-email/render';
import {
  CaseOpenedByMessageExpertEmail,
  EXPERT_MOVED_NOTE,
} from './case-opened-by-message-expert.js';
import { CaseOpenedByMessageAdminEmail } from './case-opened-by-message-admin.js';
import { getEmailTemplate } from './index.js';

const BASE = 'https://app.balo.expert';
const CASE_URL = `${BASE}/cases/eng-1`;

/** Strip React-Email's `<!-- -->` markers and entity escapes so prose reads naturally. */
function clean(html: string): string {
  return html.replaceAll('<!-- -->', '').replaceAll('&amp;', '&').replaceAll('&#x27;', "'");
}

const expertProps = {
  firstName: 'Priya',
  clientName: 'Dana Whitfield',
  clientCompanyName: 'Northwind Industrial' as string | null,
  caseTitle: 'Flow interview loop',
  messagePreview: 'We are rebuilding our intake flow and would love your view.',
  expertSignedIn: true,
  caseUrl: CASE_URL,
  baseUrl: BASE,
};

const adminProps = {
  clientName: 'Dana Whitfield',
  clientCompanyName: 'Northwind Industrial' as string | null,
  expertName: 'Priya Nair',
  expertAgencyName: 'CloudPeak Consulting' as string | null,
  caseTitle: 'Flow interview loop',
  messagePreview: 'We are rebuilding our intake flow and would love your view.',
  expertSignedIn: true,
  expertHasCalendar: true,
  caseUrl: CASE_URL,
  baseUrl: BASE,
};

async function renderExpert(overrides: Partial<typeof expertProps> = {}): Promise<string> {
  return clean(
    await render(createElement(CaseOpenedByMessageExpertEmail, { ...expertProps, ...overrides }))
  );
}

async function renderAdmin(overrides: Partial<typeof adminProps> = {}): Promise<string> {
  return clean(
    await render(createElement(CaseOpenedByMessageAdminEmail, { ...adminProps, ...overrides }))
  );
}

describe('CaseOpenedByMessageExpertEmail', () => {
  it('names the person with their company, quotes the case, and links to the case', async () => {
    const html = await renderExpert();
    expect(html).toContain('Dana Whitfield @ Northwind Industrial sent you a message');
    expect(html).toContain('Hi Priya,');
    expect(html).toContain('A client found you on Balo and wants to talk.');
    expect(html).toContain('Flow interview loop');
    expect(html).toContain('We are rebuilding our intake flow');
    expect(html).toContain('Reply on Balo');
    expect(html).toContain(`href="${CASE_URL}"`);
    expect(html).toContain("You're getting this because you're an approved expert on Balo.");
  });

  it('names a personal-workspace client by name alone', async () => {
    const html = await renderExpert({ clientCompanyName: null });
    expect(html).toContain('Dana Whitfield sent you a message');
    expect(html).not.toContain('Dana Whitfield @');
  });

  it('adds the moved note only when the expert has not signed in', async () => {
    expect(await renderExpert({ expertSignedIn: false })).toContain(EXPERT_MOVED_NOTE);
    expect(await renderExpert()).not.toContain('Balo has moved to a new platform');
  });

  it('carries no fee or rate wording', async () => {
    const html = (await renderExpert({ expertSignedIn: false })).toLowerCase();
    expect(html).not.toContain('rate');
    expect(html).not.toMatch(/\bfees?\b/);
    expect(html).not.toMatch(/\$\d/);
  });
});

describe('CaseOpenedByMessageAdminEmail', () => {
  it('names who messaged whom, with the agency, and links to the case', async () => {
    const html = await renderAdmin();
    expect(html).toContain(
      'Dana Whitfield @ Northwind Industrial messaged Priya Nair @ CloudPeak Consulting'
    );
    expect(html).toContain('Flow interview loop');
    expect(html).toContain('Open case');
    expect(html).toContain(`href="${CASE_URL}"`);
  });

  it('names a personal-workspace client by name alone', async () => {
    const html = await renderAdmin({ clientCompanyName: null });
    expect(html).toContain('Dana Whitfield messaged Priya Nair @ CloudPeak Consulting');
    expect(html).not.toContain('Dana Whitfield @');
  });

  it('omits the agency for an independent expert', async () => {
    const html = await renderAdmin({ expertAgencyName: null });
    expect(html).toContain('messaged Priya Nair');
    expect(html).not.toContain('Priya Nair @');
  });

  it('shows only the tags that hold', async () => {
    const none = await renderAdmin();
    expect(none).not.toContain('Not signed in to new Balo');
    expect(none).not.toContain('No calendar');

    const both = await renderAdmin({ expertSignedIn: false, expertHasCalendar: false });
    expect(both).toContain('Not signed in to new Balo');
    expect(both).toContain('No calendar');

    const calendarOnly = await renderAdmin({ expertHasCalendar: false });
    expect(calendarOnly).not.toContain('Not signed in to new Balo');
    expect(calendarOnly).toContain('No calendar');
  });
});

describe('registry', () => {
  const data = {
    recipientName: 'Priya',
    clientName: 'Dana Whitfield',
    clientCompanyName: 'Northwind Industrial',
    expertName: 'Priya Nair',
    expertAgencyName: null,
    caseTitle: 'Flow interview loop',
    messagePreview: 'Hello there, can we talk about the intake flow?',
    engagementId: 'eng-1',
    expertSignedIn: false,
    expertHasCalendar: false,
  };

  it('registers the expert template with the person @ company subject', () => {
    const result = getEmailTemplate('case-opened-by-message-expert', data);
    expect(result.subject).toBe('Dana Whitfield @ Northwind Industrial sent you a message');
  });

  it('registers the admin template with the who-messaged-whom subject', () => {
    const result = getEmailTemplate('case-opened-by-message-admin', data);
    expect(result.subject).toBe('Dana Whitfield @ Northwind Industrial messaged Priya Nair');
  });

  it('registers both templates with the client name alone for a null company', () => {
    const personal = { ...data, clientCompanyName: null };
    expect(getEmailTemplate('case-opened-by-message-expert', personal).subject).toBe(
      'Dana Whitfield sent you a message'
    );
    expect(getEmailTemplate('case-opened-by-message-admin', personal).subject).toBe(
      'Dana Whitfield messaged Priya Nair'
    );
  });

  it('degrades on an empty payload instead of throwing', () => {
    expect(() => getEmailTemplate('case-opened-by-message-expert', {})).not.toThrow();
    expect(() => getEmailTemplate('case-opened-by-message-admin', {})).not.toThrow();
  });
});
