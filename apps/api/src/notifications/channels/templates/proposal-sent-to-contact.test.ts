import { describe, expect, it } from 'vitest';
import { render } from '@react-email/render';
import { getEmailTemplate } from './index.js';
import { ProposalSentToContactEmail } from './proposal-sent-to-contact.js';

const BASE = 'https://app.balo.expert';
const VIEW_URL = `${BASE}/shared/proposals/raw-token-abc`;

const props = {
  previewText: 'Your proposal is ready to review. Full PDF attached.',
  contactFirstName: 'Casey',
  ownerName: 'Jordan Lee',
  ownerFirstName: 'Jordan',
  proposalTitle: 'CPQ implementation',
  expertName: 'Dana Okafor',
  expertOrgName: 'CloudPeak' as string | null,
  summary: {
    total: '$18,500, fixed price',
    timeline: 'About 6 weeks, 4 deliverables',
    payment: '40% on kickoff, 60% on completion',
  },
  noteHtml: '<p>Take a <strong>look</strong> when you can.</p>' as string | undefined,
  attachmentFileName: 'proposal.pdf' as string | undefined,
  repliesFiled: undefined as boolean | undefined,
  viewUrl: VIEW_URL,
  baseUrl: BASE,
};

async function html(overrides: Partial<typeof props> = {}): Promise<string> {
  const out = await render(ProposalSentToContactEmail({ ...props, ...overrides }));
  return out.replaceAll('<!-- -->', '');
}

describe('ProposalSentToContactEmail (BAL-694)', () => {
  it('follows the design: title, lead, greeting, prepared-by line, summary rows, button, footer', async () => {
    const out = await html();
    expect(out).toContain('Your proposal is ready to review');
    expect(out).toContain('Jordan Lee @ Balo sent it.');
    expect(out).toContain('Hi Casey,');
    expect(out).toContain(
      'Prepared by Dana Okafor @ CloudPeak, a Salesforce expert vetted by Balo.'
    );
    for (const text of [
      'Proposal summary',
      'CPQ implementation',
      '$18,500, fixed price',
      'Estimated timeline',
      'About 6 weeks, 4 deliverables',
      '40% on kickoff, 60% on completion',
      'Review proposal on Balo',
    ]) {
      expect(out).toContain(text);
    }
    expect(out).toContain('Questions? Reply to this email. It goes to Jordan.');
    expect(out).not.toContain('support@getbalo.com');
  });

  it('says replies are saved with the proposal only when repliesFiled is true', async () => {
    const filed = 'It goes to Jordan and is saved with your proposal on Balo.';
    expect(await html({ repliesFiled: true })).toContain(filed);
    for (const overrides of [{ repliesFiled: false }, {}]) {
      const out = await html(overrides);
      expect(out).toContain('Questions? Reply to this email. It goes to Jordan.');
      expect(out).not.toContain('saved with your proposal');
    }
  });

  it('puts the magic link on the button and never prints a raw token line', async () => {
    const out = await html();
    expect(out).toContain(`href="${VIEW_URL}"`);
    expect(out).not.toMatch(/>\s*raw-token-abc\s*</);
  });

  it('renders the note as formatted html under "A note from {owner first name}"', async () => {
    const out = await html();
    expect(out).toContain('A note from Jordan');
    expect(out).toContain('<strong>look</strong>');
  });

  it('omits the note block when there is no note or it is blank', async () => {
    expect(await html({ noteHtml: undefined })).not.toContain('A note from');
    expect(await html({ noteHtml: '   ' })).not.toContain('A note from');
  });

  it('shows the attachment tile only when a PDF is attached', async () => {
    const withPdf = await html();
    expect(withPdf).toContain('The full proposal is attached');
    expect(withPdf).toContain('proposal.pdf');
    const without = await html({ attachmentFileName: undefined });
    expect(without).not.toContain('The full proposal is attached');
  });

  it('names an independent expert without an "@ agency" clause', async () => {
    const out = await html({ expertOrgName: null });
    expect(out).toContain('Prepared by Dana Okafor, a Salesforce expert vetted by Balo.');
    expect(out).not.toContain('Dana Okafor @');
  });

  it('carries no expert-facing money text and never claims the email was opened', async () => {
    const out = await html();
    expect(out).not.toMatch(/payout|markup|balo fee/i);
    expect(out).not.toMatch(/opened (the|your) email/i);
  });
});

describe('getEmailTemplate — proposal-sent-to-contact factory (BAL-694)', () => {
  const data = {
    shareToken: 'raw-token-abcdef',
    proposalTitle: 'CPQ implementation',
    contactFirstName: 'Casey',
    ownerName: 'Jordan Lee',
    ownerFirstName: 'Jordan',
    expertName: 'Dana Okafor',
    expertOrgName: 'CloudPeak',
    summary: props.summary,
    noteHtml: '<p>Take a look. More later.</p>',
    attachments: [{ source: 'r2', key: 'proposals/p1/client.pdf', filename: 'proposal.pdf' }],
  };

  it('uses the shared subject helper and builds the link from the share token', async () => {
    const result = getEmailTemplate('proposal-sent-to-contact', data);
    expect(result.subject).toBe('Proposal: CPQ implementation');
    const out = (await render(result.component)).replaceAll('<!-- -->', '');
    expect(out).toContain('/shared/proposals/raw-token-abcdef');
    expect(out).toContain('Hi Casey,');
    expect(out).toContain('proposal.pdf');
    expect(out).toContain('Take a look. Full PDF attached.');
  });

  it('passes repliesFiled through to the footer copy', async () => {
    const filed = getEmailTemplate('proposal-sent-to-contact', { ...data, repliesFiled: true });
    expect((await render(filed.component)).replaceAll('<!-- -->', '')).toContain(
      'saved with your proposal on Balo'
    );
    const plain = getEmailTemplate('proposal-sent-to-contact', data);
    expect((await render(plain.component)).replaceAll('<!-- -->', '')).not.toContain(
      'saved with your proposal'
    );
  });

  it('strips control characters from the title in the subject', () => {
    const result = getEmailTemplate('proposal-sent-to-contact', {
      ...data,
      proposalTitle: 'Bad\r\nBcc: x',
    });
    expect(result.subject).not.toMatch(/[\r\n]/);
  });

  it('falls back to the plain preview, no tile and "there" when optional data is missing', async () => {
    const result = getEmailTemplate('proposal-sent-to-contact', {
      shareToken: 'raw-token-abcdef',
      summary: props.summary,
    });
    expect(result.subject).toBe('Proposal: your proposal');
    const out = (await render(result.component)).replaceAll('<!-- -->', '');
    expect(out).toContain('Hi there,');
    expect(out).toContain('Your proposal is ready to review.');
    expect(out).not.toContain('The full proposal is attached');
  });
});
