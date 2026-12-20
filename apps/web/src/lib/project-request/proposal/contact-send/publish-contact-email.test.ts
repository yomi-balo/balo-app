import { describe, it, expect, vi, beforeEach } from 'vitest';

const mocks = vi.hoisted(() => ({
  publish: vi.fn(),
  prepareKey: vi.fn(),
  loadDoc: vi.fn(),
  expertOrg: vi.fn(),
  mint: vi.fn(),
}));

vi.mock('@balo/db', () => ({ proposalsRepository: { findExpertOrgName: mocks.expertOrg } }));
vi.mock('@/lib/notifications/publish', () => ({ publishNotificationEvent: mocks.publish }));
vi.mock('@/lib/project-request/proposal/pdf/attachment-key', () => ({
  prepareProposalAttachmentKey: mocks.prepareKey,
}));
vi.mock('@/lib/project-request/proposal/pdf/ensure-client-pdf', () => ({
  proposalPdfFileName: (title: string, version: number) => `${title}-v${version}.pdf`,
}));
vi.mock('./load-client-doc', () => ({ loadClientReviewDoc: mocks.loadDoc }));
vi.mock('./reply-route', () => ({ mintReplyAddress: mocks.mint }));
vi.mock('./email-summary', () => ({ buildContactEmailSummary: () => ({ summary: true }) }));

import {
  prepareContactProposalEmail,
  publishContactProposalEmail,
  type PreparedContactEmail,
} from './publish-contact-email';

const request = {
  id: 'req-1',
  companyId: 'co-1',
  title: 'CPQ rollout',
  company: { name: 'Northwind' },
};
const relationship = { id: 'rel-1' };
const proposal = { id: 'prop-1', version: 3 };
const CLIENT_DOC = { expert: { name: 'Sam Lee' } };

beforeEach(() => {
  vi.clearAllMocks();
  mocks.prepareKey.mockResolvedValue('r2/key.pdf');
  mocks.loadDoc.mockResolvedValue(CLIENT_DOC);
  mocks.expertOrg.mockResolvedValue('CloudPeak');
  mocks.publish.mockResolvedValue(undefined);
  mocks.mint.mockResolvedValue(null);
});

function prepare(attachPdf: boolean): ReturnType<typeof prepareContactProposalEmail> {
  return prepareContactProposalEmail({
    request,
    relationship,
    proposal,
    attachPdf,
  } as unknown as Parameters<typeof prepareContactProposalEmail>[0]);
}

describe('prepareContactProposalEmail', () => {
  it('renders the PDF attachment when asked', async () => {
    const prepared = await prepare(true);

    expect(prepared.attachments).toEqual([
      { source: 'r2', key: 'r2/key.pdf', filename: 'CPQ rollout-v3.pdf' },
    ]);
    expect(prepared.clientDoc).toBe(CLIENT_DOC);
    expect(prepared.expertOrgName).toBe('CloudPeak');
    expect(mocks.loadDoc).toHaveBeenCalledWith(proposal, relationship, 'Northwind', 'co-1');
  });

  it('renders nothing when no PDF is asked for', async () => {
    const prepared = await prepare(false);

    expect(prepared.attachments).toEqual([]);
    expect(mocks.prepareKey).not.toHaveBeenCalled();
  });

  it('names the client generically when the request has no company', async () => {
    await prepareContactProposalEmail({
      request: { ...request, company: null },
      relationship,
      proposal,
      attachPdf: false,
    } as unknown as Parameters<typeof prepareContactProposalEmail>[0]);

    expect(mocks.loadDoc).toHaveBeenCalledWith(proposal, relationship, 'the client', 'co-1');
  });

  it('propagates a render failure', async () => {
    mocks.prepareKey.mockRejectedValue(new Error('render failed'));

    await expect(prepare(true)).rejects.toThrow('render failed');
  });
});

describe('publishContactProposalEmail', () => {
  const prepared = {
    attachments: [{ source: 'r2', key: 'k', filename: 'f.pdf' }],
    clientDoc: CLIENT_DOC,
    expertOrgName: 'CloudPeak',
  } as unknown as PreparedContactEmail;

  function publish(
    over: { owner?: Record<string, unknown>; noteHtml?: string | null } = {}
  ): Promise<void> {
    return publishContactProposalEmail({
      prepared,
      request,
      owner: {
        id: 'owner-1',
        firstName: 'Riley',
        lastName: 'Chen',
        email: 'riley@getbalo.com',
        ...over.owner,
      },
      linkId: 'link-1',
      recipientEmail: 'dana@gmail.com',
      contactFirstName: 'Dana',
      rawToken: 'raw-token',
      noteHtml: over.noteHtml === undefined ? null : over.noteHtml,
      routeCreatedByUserId: 'staff-1',
    } as unknown as Parameters<typeof publishContactProposalEmail>[0]);
  }

  it('publishes the proposal email to the bound address with the sender identity', async () => {
    await publish({ noteHtml: '<p>Hi</p>' });

    expect(mocks.publish).toHaveBeenCalledWith('proposal.sent_to_contact', {
      correlationId: 'link-1',
      recipientEmail: 'dana@gmail.com',
      shareToken: 'raw-token',
      contactFirstName: 'Dana',
      ownerName: 'Riley Chen',
      ownerFirstName: 'Riley',
      senderIdentity: { displayName: 'Riley Chen via Balo', replyToUserId: 'owner-1' },
      repliesFiled: false,
      proposalTitle: 'CPQ rollout',
      expertName: 'Sam Lee',
      expertOrgName: 'CloudPeak',
      summary: { summary: true },
      noteHtml: '<p>Hi</p>',
      attachments: prepared.attachments,
    });
  });

  it('routes replies to a minted reply address when one is available', async () => {
    mocks.mint.mockResolvedValue('r+abc@reply.getbalo.com');

    await publish();

    expect(mocks.mint).toHaveBeenCalledWith({
      projectRequestId: 'req-1',
      proposalShareLinkId: 'link-1',
      createdByUserId: 'staff-1',
    });
    const payload = mocks.publish.mock.calls[0]?.[1] as Record<string, unknown>;
    expect(payload.senderIdentity).toEqual({
      displayName: 'Riley Chen via Balo',
      replyToAddress: 'r+abc@reply.getbalo.com',
    });
    expect(payload.repliesFiled).toBe(true);
  });

  it('records no creator on the route when the contact refreshed their own link', async () => {
    mocks.mint.mockResolvedValue(null);

    await publishContactProposalEmail({
      prepared,
      request,
      owner: { id: 'owner-1', firstName: 'Riley', lastName: 'Chen', email: 'r@getbalo.com' },
      linkId: 'link-2',
      recipientEmail: 'dana@gmail.com',
      contactFirstName: 'Dana',
      rawToken: 'raw-token',
      noteHtml: null,
      routeCreatedByUserId: null,
    } as unknown as Parameters<typeof publishContactProposalEmail>[0]);

    expect(mocks.mint).toHaveBeenCalledWith(expect.objectContaining({ createdByUserId: null }));
  });

  it('omits the note when there is none', async () => {
    await publish();

    expect(mocks.publish).toHaveBeenCalledWith(
      'proposal.sent_to_contact',
      expect.objectContaining({ noteHtml: undefined })
    );
  });

  it('strips control characters and bounds the From name', async () => {
    await publish({ owner: { firstName: `Ri\u0000ley${'x'.repeat(200)}`, lastName: null } });

    const payload = mocks.publish.mock.calls[0]?.[1] as {
      senderIdentity: { displayName: string };
    };
    expect(payload.senderIdentity.displayName).not.toContain('\u0000');
    expect(payload.senderIdentity.displayName.length).toBeLessThanOrEqual(120);
    expect(payload.senderIdentity.displayName.endsWith(' via Balo')).toBe(true);
  });

  it('propagates a publish failure so the caller can take the link back', async () => {
    mocks.publish.mockRejectedValue(new Error('queue down'));

    await expect(publish()).rejects.toThrow('queue down');
  });
});
