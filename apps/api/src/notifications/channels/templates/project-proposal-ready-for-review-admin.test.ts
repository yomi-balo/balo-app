import { describe, expect, it } from 'vitest';
import { render } from '@react-email/render';
import { getEmailTemplate } from './index.js';

const BASE_DATA = {
  title: 'CPQ implementation',
  projectTitle: 'CPQ implementation',
  projectRequestId: 'req-1',
  relationshipId: 'rel-1',
  clientCompanyName: 'Northwind',
  submitterLabel: 'Ada @ CloudPeak',
  recipientName: 'Sam',
};

async function renderTemplate(
  name: string,
  data: Record<string, unknown>
): Promise<{ html: string; subject: string }> {
  const { component, subject } = getEmailTemplate(name, data);
  return { html: await render(component), subject };
}

describe('project-proposal-submitted-admin email (BAL-720)', () => {
  it('names the submitter, company and title, and opens the Send-to-client card', async () => {
    const { html, subject } = await renderTemplate('project-proposal-submitted-admin', BASE_DATA);

    expect(subject).toBe('Proposal ready to review: CPQ implementation');
    expect(html).toContain('A proposal is ready to review.');
    expect(html).toContain('Ada @ CloudPeak sent a proposal for CPQ implementation.');
    expect(html).toContain('Review it and send it to Northwind');
    expect(html).toContain('/projects/req-1/proposal/rel-1');
    expect(html).toContain('Review the proposal');
    expect(html).not.toContain('undefined');
  });

  it('strips header-injection characters from the subject', () => {
    const { subject } = getEmailTemplate('project-proposal-submitted-admin', {
      ...BASE_DATA,
      title: 'CPQ\r\nBcc: attacker@evil.com',
    });
    expect(subject).not.toMatch(/[\r\n]/);
  });

  it('falls back to neutral names for a sparse payload', async () => {
    const { html, subject } = await renderTemplate('project-proposal-submitted-admin', {});

    expect(subject).toBe('Proposal ready to review: a project');
    expect(html).toContain('An expert sent a proposal');
    expect(html).not.toContain('undefined');
  });
});

describe('project-proposal-resubmitted-admin email (BAL-720)', () => {
  it('names the version in the subject and copy', async () => {
    const { html, subject } = await renderTemplate('project-proposal-resubmitted-admin', {
      ...BASE_DATA,
      version: 3,
    });

    expect(subject).toBe('Updated proposal (v3) ready to review: CPQ implementation');
    expect(html).toContain('An updated proposal is ready to review.');
    expect(html).toContain('an updated proposal (v3)');
    expect(html).toContain('/projects/req-1/proposal/rel-1');
  });

  it('assumes v2 when the version is missing', async () => {
    const { subject } = await renderTemplate('project-proposal-resubmitted-admin', BASE_DATA);
    expect(subject).toBe('Updated proposal (v2) ready to review: CPQ implementation');
  });
});

describe('project-proposal-requested email — invite to propose (BAL-720)', () => {
  const data = { ...BASE_DATA, recipientName: 'Priya' };

  it('switches to the Balo copy when invitedToPropose is set', async () => {
    const { html, subject } = await renderTemplate('project-proposal-requested', {
      ...data,
      invitedToPropose: true,
    });

    expect(subject).toBe('Balo invited you to send a proposal: CPQ implementation');
    expect(html).toContain('Balo invited you to send a proposal.');
    expect(html).not.toContain('The client wants your proposal');
  });

  it('leaves the client-asked copy alone otherwise', async () => {
    const { html, subject } = await renderTemplate('project-proposal-requested', data);

    expect(subject).toBe('Proposal requested: CPQ implementation');
    expect(html).toContain('The client wants your proposal.');
    expect(html).not.toContain('Balo invited you');
  });
});

describe('project-changes-requested email — requested by Balo (BAL-720)', () => {
  const data = {
    ...BASE_DATA,
    clientName: 'Luke @ Balo',
    section: 'pricing',
    note: 'Please reduce the deposit to 30%.',
    recipientName: 'Priya',
  };

  it('tells the expert Balo reviews the new version before the client sees it', async () => {
    const { html, subject } = await renderTemplate('project-changes-requested', {
      ...data,
      requestedBy: 'balo',
    });

    expect(subject).toBe('Luke @ Balo asked for changes: CPQ implementation');
    expect(html).toContain('Luke @ Balo asked for changes.');
    expect(html).toContain('A quick revision before Balo sends it to the client.');
    expect(html).toContain('What Balo asked for');
    expect(html).toContain('Please reduce the deposit to 30%.');
    expect(html).toContain('Balo reviews the new version before sending it.');
  });

  it.each([undefined, 'client'])(
    'keeps the client copy when requestedBy is %s',
    async (requestedBy) => {
      const { html, subject } = await renderTemplate('project-changes-requested', {
        ...data,
        clientName: 'Dana',
        ...(requestedBy ? { requestedBy } : {}),
      });

      expect(subject).toBe('Dana requested changes: CPQ implementation');
      expect(html).toContain('What the client asked for');
      expect(html).not.toContain('Balo reviews the new version');
    }
  );
});
