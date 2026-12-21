import { describe, it, expect, vi } from 'vitest';
import userEvent from '@testing-library/user-event';
import { render, screen, waitFor } from '@/test/utils';
import { renderToString } from 'react-dom/server';
import type { SendToClientCardView } from '@/lib/project-request/proposal/contact-send/types';

const dialogProps = vi.hoisted(() => vi.fn());
// The dialog has its own suite; the stub exposes the props the card hands it.
vi.mock('./send-to-client-dialog', () => ({
  SendToClientDialog: (props: { open: boolean; isResend: boolean }) => {
    dialogProps(props);
    return props.open ? <div data-testid="dialog-stub">{String(props.isResend)}</div> : null;
  },
}));

const reviseProps = vi.hoisted(() => vi.fn());
vi.mock('./ask-to-revise-dialog', () => ({
  AskToReviseDialog: (props: { open: boolean }) => {
    reviseProps(props);
    return props.open ? <div data-testid="revise-stub" /> : null;
  },
}));

import { SendToClientCard, SendToClientCardUnavailable } from './send-to-client-card';

function view(overrides: Partial<SendToClientCardView> = {}): SendToClientCardView {
  return {
    requestId: 'req-1',
    relationshipId: 'rel-1',
    proposalTitle: 'CPQ implementation',
    proposalVersion: 2,
    proposalId: 'prop-1',
    expertName: 'Priya Nair',
    expertFirstName: 'Priya',
    expertOrgName: 'CloudPeak',
    totalLine: 'A$78,000 · Fixed price',
    contact: { firstName: 'Dana', lastName: 'Cole', email: 'dana@northwind.example' },
    owner: { name: 'Alex Rivera', firstName: 'Alex' },
    viewerIsOwner: true,
    companyName: 'Northwind Industrial',
    companyDomains: ['northwind.example'],
    repliesFiled: false,
    viewerFirstName: 'Luke',
    canSend: true,
    canRevise: false,
    changesRequested: null,
    sent: null,
    previewSummary: { total: 'A$78,000, fixed price', timeline: '12 weeks', payment: '30/70' },
    ...overrides,
  };
}

const SENT = {
  sentAtIso: '2026-12-10T09:00:00.000Z',
  recipientEmail: 'dana@northwind.example',
  pdfAttached: true,
  openedAtIso: null,
  expiresAtIso: '2099-01-09T09:00:00.000Z',
};

describe('SendToClientCard', () => {
  it('reads Ready to send with the primary button before the first send', () => {
    render(<SendToClientCard view={view()} />);
    expect(screen.getByText('Proposal v2 from Priya Nair @ CloudPeak')).toBeInTheDocument();
    expect(screen.getByText('A$78,000 · Fixed price · Ready to send')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Send to client' })).toBeEnabled();
    expect(screen.queryByText('Sent')).not.toBeInTheDocument();
    expect(screen.queryByText('Opened')).not.toBeInTheDocument();
  });

  it('names an independent expert without an agency', () => {
    render(<SendToClientCard view={view({ expertOrgName: null })} />);
    expect(screen.getByText('Proposal v2 from Priya Nair')).toBeInTheDocument();
  });

  it('opens the dialog from the primary button', async () => {
    const user = userEvent.setup();
    render(<SendToClientCard view={view()} />);
    expect(screen.queryByTestId('dialog-stub')).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Send to client' }));
    expect(screen.getByTestId('dialog-stub')).toHaveTextContent('false');
  });

  it('shows Sent, the not-opened line and Resend after a send', () => {
    render(<SendToClientCard view={view({ sent: SENT })} />);
    expect(screen.getByText('Sent')).toBeInTheDocument();
    expect(
      screen.getByText(/Sent to dana@northwind\.example on 10 December\./)
    ).toBeInTheDocument();
    expect(screen.getByText(/Not opened on Balo yet\./)).toBeInTheDocument();
    expect(screen.getByText(/Dana may have read the attached PDF\./)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Resend' })).toBeEnabled();
    expect(screen.queryByRole('button', { name: 'Send to client' })).not.toBeInTheDocument();
  });

  it('dates an open from a previous day', () => {
    // Relative to the real clock: the card reads `new Date()` for its "today" test.
    const twoDaysAgo = new Date(Date.now() - 2 * 24 * 60 * 60 * 1000).toISOString();
    render(<SendToClientCard view={view({ sent: { ...SENT, openedAtIso: twoDaysAgo } })} />);
    expect(screen.getByText('Opened')).toBeInTheDocument();
    expect(
      screen.getByText(/Dana opened it on Balo on \d+ \w+ at \d+:\d{2} [ap]m\./)
    ).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/opened (the|your) email/i);
  });

  it('says today for an open made just now', () => {
    render(
      <SendToClientCard view={view({ sent: { ...SENT, openedAtIso: new Date().toISOString() } })} />
    );
    expect(screen.getByText(/Dana opened it on Balo today at /)).toBeInTheDocument();
  });

  it('opens the same dialog for Resend, flagged as a resend', async () => {
    const user = userEvent.setup();
    render(<SendToClientCard view={view({ sent: SENT })} />);
    await user.click(screen.getByRole('button', { name: 'Resend' }));
    expect(screen.getByTestId('dialog-stub')).toHaveTextContent('true');
  });

  it('remounts the dialog on every open so its form starts fresh', async () => {
    const user = userEvent.setup();
    render(<SendToClientCard view={view()} />);
    const keysBefore = dialogProps.mock.calls.length;
    await user.click(screen.getByRole('button', { name: 'Send to client' }));
    expect(dialogProps.mock.calls.length).toBeGreaterThan(keysBefore);
  });

  it('disables the button and says why when no Balo owner is assigned', () => {
    render(<SendToClientCard view={view({ owner: null })} />);
    const button = screen.getByRole('button', { name: 'Send to client' });
    expect(button).toBeDisabled();
    const message = screen.getByText(
      'Assign a Balo owner to this request before sending. The email goes out from them, and replies go to them.'
    );
    expect(button).toHaveAttribute('aria-describedby', message.closest('div')?.id);
  });

  it('blocks Send and says why for a company with no live domain', () => {
    render(<SendToClientCard view={view({ companyDomains: [] })} />);
    const button = screen.getByRole('button', { name: 'Send to client' });
    expect(button).toBeDisabled();
    const message = screen.getByText(
      "Northwind Industrial was set up with a personal address, so Dana couldn't join it. Set the client up with their work address before sending."
    );
    expect(button).toHaveAttribute('aria-describedby', message.closest('div')?.id);
    expect(screen.queryByTestId('dialog-stub')).not.toBeInTheDocument();
  });

  it('shows both blocks when the owner is gone and the company has no domain', () => {
    render(<SendToClientCard view={view({ owner: null, companyDomains: [] })} />);
    expect(screen.getByText(/Assign a Balo owner/)).toBeInTheDocument();
    expect(screen.getByText(/was set up with a personal address/)).toBeInTheDocument();
  });

  it('shows no buttons without the capability, but still shows the status', () => {
    render(<SendToClientCard view={view({ canSend: false, sent: SENT })} />);
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
    expect(screen.getByText('Sent')).toBeInTheDocument();
    expect(screen.getByText(/Sent to dana@northwind\.example/)).toBeInTheDocument();
  });

  it('shows neither the button nor the no-owner message without the capability', () => {
    render(<SendToClientCard view={view({ canSend: false, owner: null })} />);
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
    expect(screen.queryByText(/Assign a Balo owner/)).not.toBeInTheDocument();
    expect(screen.getByText('A$78,000 · Fixed price · Ready to send')).toBeInTheDocument();
  });

  it('is a labelled flat card', () => {
    render(<SendToClientCard view={view()} />);
    const region = screen.getByRole('region', { name: 'Send to client' });
    expect(region.className).toMatch(/border/);
    expect(region.className).not.toMatch(/shadow/);
  });
});

describe('SendToClientCard — reminder audience', () => {
  it('says "you" to the request\'s Balo owner', () => {
    render(<SendToClientCard view={view({ sent: SENT })} />);
    expect(screen.getByText(/Balo reminds you\./)).toBeInTheDocument();
  });

  it('names the owner for another staff member', () => {
    render(<SendToClientCard view={view({ sent: SENT, viewerIsOwner: false })} />);
    expect(screen.getByText(/Balo reminds Alex\./)).toBeInTheDocument();
    expect(screen.queryByText(/reminds you/)).not.toBeInTheDocument();
  });
});

describe('SendToClientCard — times render after mount', () => {
  it('server-renders a line with no dates, then shows the dated line in the browser clock', async () => {
    const html = renderToString(<SendToClientCard view={view({ sent: SENT })} />);
    expect(html).toContain('Sent to dana@northwind.example. Not opened on Balo yet.');
    expect(html).not.toContain('10 December');

    render(<SendToClientCard view={view({ sent: SENT })} />);
    await waitFor(() =>
      expect(
        screen.getByText(/Sent to dana@northwind\.example on 10 December\./)
      ).toBeInTheDocument()
    );
  });

  it('does not exempt the line from hydration checks', () => {
    const { container } = render(<SendToClientCard view={view({ sent: SENT })} />);
    expect(container.querySelector('[suppresshydrationwarning]')).toBeNull();
  });
});

describe('SendToClientCardUnavailable', () => {
  it('announces the failure and says how to recover', () => {
    render(<SendToClientCardUnavailable />);
    expect(screen.getByRole('alert')).toHaveTextContent(/Refresh the page to try again/);
  });
});

const CHANGES = {
  requesterName: 'Luke',
  requestedByViewer: false,
  section: 'pricing' as const,
  askedAtIso: new Date().toISOString(),
  nextVersion: 3,
};

describe('SendToClientCard — Ask to revise (BAL-720)', () => {
  it('shows an outline revise button to the left of Send when the viewer may revise', () => {
    render(<SendToClientCard view={view({ canRevise: true })} />);
    const revise = screen.getByRole('button', { name: 'Ask Priya to revise' });
    const send = screen.getByRole('button', { name: 'Send to client' });
    expect(revise.compareDocumentPosition(send) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(send).toBeEnabled();
  });

  it('hides the revise button when canRevise is false', () => {
    render(<SendToClientCard view={view({ canRevise: false })} />);
    expect(screen.queryByRole('button', { name: /to revise/ })).not.toBeInTheDocument();
  });

  it('hides the revise button once a send has gone out', () => {
    render(<SendToClientCard view={view({ canRevise: true, sent: SENT })} />);
    expect(screen.queryByRole('button', { name: /to revise/ })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Resend' })).toBeInTheDocument();
  });

  it('opens the revise dialog from the button', async () => {
    const user = userEvent.setup();
    render(<SendToClientCard view={view({ canRevise: true })} />);
    expect(screen.queryByTestId('revise-stub')).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Ask Priya to revise' }));
    expect(screen.getByTestId('revise-stub')).toBeInTheDocument();
  });

  it('shows the Changes requested pill and clock line, with no buttons', async () => {
    render(<SendToClientCard view={view({ canRevise: true, changesRequested: CHANGES })} />);
    expect(screen.getByText('Changes requested')).toBeInTheDocument();
    await waitFor(() =>
      expect(
        screen.getByText(
          /Luke asked Priya to revise the pricing today at .*\. Balo tells you when version 3 is in\./
        )
      ).toBeInTheDocument()
    );
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
    expect(screen.queryByText(/Ready to send/)).not.toBeInTheDocument();
    expect(screen.queryByTestId('dialog-stub')).not.toBeInTheDocument();
  });

  it('reads "You" when the viewer asked', async () => {
    render(
      <SendToClientCard
        view={view({ changesRequested: { ...CHANGES, requestedByViewer: true } })}
      />
    );
    await waitFor(() => expect(screen.getByText(/^You asked Priya to revise/)).toBeInTheDocument());
  });
});
