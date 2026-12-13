import { describe, it, expect } from 'vitest';
import { render } from '@react-email/render';
import { ProposalAcceptedByColleagueEmail } from './proposal-accepted-by-colleague.js';
import { getEmailTemplate } from './index.js';

const BASE = 'https://app.balo.expert';

const props = {
  contactFirstName: 'Casey',
  acceptorName: 'Dana Okafor',
  expertName: 'Priya Nair',
  companyName: 'Northwind Industrial',
  proposalTitle: 'CPQ implementation',
  baseUrl: BASE,
};

describe('ProposalAcceptedByColleagueEmail (BAL-696)', () => {
  it('greets the contact, names the acceptor, expert and company, and points back to the proposal email', async () => {
    const html = await render(ProposalAcceptedByColleagueEmail(props));
    expect(html).toContain('Casey');
    expect(html).toContain('Dana Okafor');
    expect(html).toContain('Priya Nair');
    expect(html).toContain('Northwind Industrial');
    expect(html).toContain('CPQ implementation');
    expect(html).toContain(
      'Use the link in your proposal email to sign in and follow the project.'
    );
  });

  it('carries no call-to-action link into the app (only the token hash exists server-side)', async () => {
    const html = await render(ProposalAcceptedByColleagueEmail(props));
    expect(html).not.toContain('/shared/proposals/');
    expect(html).not.toContain('/projects/');
  });
});

describe('getEmailTemplate — proposal-accepted-by-colleague factory (BAL-696)', () => {
  const data = {
    contactFirstName: 'Casey',
    acceptorName: 'Dana Okafor',
    expertName: 'Priya Nair',
    companyName: 'Northwind Industrial',
    proposalTitle: 'CPQ implementation',
  };

  it("names the acceptor, the expert's proposal and the company in the subject", () => {
    const result = getEmailTemplate('proposal-accepted-by-colleague', data);
    expect(result.subject).toBe(
      "Dana Okafor accepted Priya Nair's proposal for Northwind Industrial"
    );
    expect(result.component).toBeDefined();
  });

  it('strips control characters from the subject names', () => {
    const result = getEmailTemplate('proposal-accepted-by-colleague', {
      ...data,
      acceptorName: 'Dana\r\nBcc: evil@example.com',
    });
    expect(result.subject).not.toContain('\n');
    expect(result.subject).not.toContain('\r');
  });

  it('falls back to neutral wording when the payload names nobody', () => {
    const result = getEmailTemplate('proposal-accepted-by-colleague', {});
    expect(result.subject).toBe("A colleague accepted an expert's proposal for your company");
  });
});
