import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor } from '@/test/utils';
import userEvent from '@testing-library/user-event';
import { axe } from '@/test/axe';
import { toast } from 'sonner';
import * as Sentry from '@sentry/nextjs';
import type { EmailReplyView } from '@/lib/project-request/email-replies/load-email-replies';

vi.mock('sonner', () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}));

vi.mock('@sentry/nextjs', () => ({ captureException: vi.fn() }));

const mockDownload = vi.fn();
vi.mock(
  '@/app/(dashboard)/projects/[requestId]/_actions/get-email-reply-attachment-download',
  () => ({
    getEmailReplyAttachmentDownloadAction: (...a: unknown[]) => mockDownload(...a),
  })
);

import { EmailRepliesSection } from './email-replies-section';

const REQUEST_ID = 'a0000000-0000-4000-8000-000000000001';

function reply(overrides: Partial<EmailReplyView> = {}): EmailReplyView {
  return {
    id: 'reply-1',
    senderName: 'Dana Lee',
    senderAddress: 'dana@northwind.test',
    held: false,
    subject: 'Re: Your proposal',
    body: 'Looks good to us.',
    sentAtIso: null,
    receivedAtIso: new Date().toISOString(),
    attachments: [],
    ...overrides,
  };
}

const assign = vi.fn();
const originalLocation = globalThis.location;

beforeEach(() => {
  vi.clearAllMocks();
  Object.defineProperty(globalThis, 'location', {
    configurable: true,
    value: { ...originalLocation, assign },
  });
});

afterEach(() => {
  Object.defineProperty(globalThis, 'location', {
    configurable: true,
    value: originalLocation,
  });
});

describe('EmailRepliesSection', () => {
  it('renders the heading, sender, address, subject and body', () => {
    render(<EmailRepliesSection requestId={REQUEST_ID} replies={[reply()]} />);

    expect(screen.getByText('Email replies')).toBeInTheDocument();
    expect(screen.getByText('Dana Lee')).toBeInTheDocument();
    expect(screen.getByText('dana@northwind.test')).toBeInTheDocument();
    expect(screen.getByText('Re: Your proposal')).toBeInTheDocument();
    expect(screen.getByText('Looks good to us.')).toBeInTheDocument();
    expect(screen.getByText('just now')).toBeInTheDocument();
  });

  it('shows the address once when the sender has no display name', () => {
    render(
      <EmailRepliesSection
        requestId={REQUEST_ID}
        replies={[reply({ senderName: 'dana@northwind.test' })]}
      />
    );

    expect(screen.getAllByText('dana@northwind.test')).toHaveLength(1);
  });

  it('badges a held reply with a one-line explanation and not a filed one', () => {
    const { rerender } = render(
      <EmailRepliesSection requestId={REQUEST_ID} replies={[reply({ held: true })]} />
    );
    expect(screen.getByText('From an outside address')).toBeInTheDocument();
    expect(
      screen.getByText(
        'Not from the contact, their company or their domain. Check before replying.'
      )
    ).toBeInTheDocument();

    rerender(<EmailRepliesSection requestId={REQUEST_ID} replies={[reply({ held: false })]} />);
    expect(screen.queryByText('From an outside address')).not.toBeInTheDocument();
    expect(screen.queryByText(/Check before replying/)).not.toBeInTheDocument();
  });

  it('wraps the relative time in a <time> with the ISO value and an absolute UTC title', () => {
    render(
      <EmailRepliesSection
        requestId={REQUEST_ID}
        replies={[reply({ receivedAtIso: new Date().toISOString() })]}
      />
    );

    const time = screen.getByText('just now');
    expect(time.tagName).toBe('TIME');
    expect(time).toHaveAttribute('datetime');
    expect(time.getAttribute('title')).toMatch(/^\d{1,2} \w{3} \d{4}, \d{2}:\d{2} UTC$/);
  });

  it('shows the sent time when the email carried one, not the time Balo filed it', () => {
    const sentAtIso = new Date(Date.now() - 3 * 60 * 60 * 1000).toISOString();
    render(
      <EmailRepliesSection
        requestId={REQUEST_ID}
        replies={[reply({ sentAtIso, receivedAtIso: new Date().toISOString() })]}
      />
    );

    expect(screen.queryByText('just now')).not.toBeInTheDocument();
    const time = screen.getByText('3h ago');
    expect(time).toHaveAttribute('datetime', sentAtIso);
  });

  it('falls back to the received time when there is no sent time', () => {
    const receivedAtIso = new Date().toISOString();
    render(
      <EmailRepliesSection
        requestId={REQUEST_ID}
        replies={[reply({ sentAtIso: null, receivedAtIso })]}
      />
    );

    expect(screen.getByText('just now')).toHaveAttribute('datetime', receivedAtIso);
  });

  it('names the sender by address in the failed-copy prompt when there is no display name', () => {
    render(
      <EmailRepliesSection
        requestId={REQUEST_ID}
        replies={[
          reply({
            senderName: 'dana@northwind.test',
            attachments: [{ id: 'att-3', fileName: 'huge.zip', sizeBytes: 5, status: 'failed' }],
          }),
        ]}
      />
    );

    expect(
      screen.getByText("huge.zip · Couldn't be saved. Ask dana@northwind.test to send it again.")
    ).toBeInTheDocument();
  });

  it('keeps a long stored file name in one truncated span with the full name on title and label', () => {
    const fileName = `${'quarterly-scope-'.repeat(8)}final.pdf`;
    render(
      <EmailRepliesSection
        requestId={REQUEST_ID}
        replies={[
          reply({
            attachments: [{ id: 'att-1', fileName, sizeBytes: 2048, status: 'stored' }],
          }),
        ]}
      />
    );

    const button = screen.getByRole('button', { name: `Download ${fileName}` });
    expect(button).toHaveAttribute('title', fileName);
    expect(button).toHaveClass('max-w-full', 'min-h-11');
    expect(button.querySelector('span.truncate')).not.toBeNull();
  });

  it('renders the body as plain text, never as HTML', () => {
    const { container } = render(
      <EmailRepliesSection
        requestId={REQUEST_ID}
        replies={[reply({ body: '<img src=x onerror=alert(1)> **bold**' })]}
      />
    );

    expect(screen.getByText('<img src=x onerror=alert(1)> **bold**')).toBeInTheDocument();
    expect(container.querySelector('img')).toBeNull();
    expect(container.querySelector('strong')).toBeNull();
  });

  it('shows muted "No message text" for an empty body and omits an empty subject', () => {
    render(
      <EmailRepliesSection
        requestId={REQUEST_ID}
        replies={[reply({ body: '  ', subject: null })]}
      />
    );

    expect(screen.getByText('No message text')).toBeInTheDocument();
    expect(screen.queryByText('Re: Your proposal')).not.toBeInTheDocument();
  });

  it('renders attachment chips by status', () => {
    render(
      <EmailRepliesSection
        requestId={REQUEST_ID}
        replies={[
          reply({
            attachments: [
              { id: 'att-1', fileName: 'scope.pdf', sizeBytes: 2048, status: 'stored' },
              { id: 'att-2', fileName: 'notes.txt', sizeBytes: null, status: 'pending' },
              { id: 'att-3', fileName: 'huge.zip', sizeBytes: 5, status: 'failed' },
            ],
          }),
        ]}
      />
    );

    expect(screen.getByRole('button', { name: 'Download scope.pdf' })).toBeInTheDocument();
    expect(screen.getByText('notes.txt · Saving… refresh in a moment')).toBeInTheDocument();
    expect(
      screen.getByText("huge.zip · Couldn't be saved. Ask Dana to send it again.")
    ).toBeInTheDocument();
    expect(screen.getAllByRole('button')).toHaveLength(1);
  });

  it('downloads a stored attachment through the action and navigates to the URL', async () => {
    mockDownload.mockResolvedValue({ ok: true, url: 'https://r2.test/signed' });
    const user = userEvent.setup();
    render(
      <EmailRepliesSection
        requestId={REQUEST_ID}
        replies={[
          reply({
            attachments: [
              { id: 'att-1', fileName: 'scope.pdf', sizeBytes: 2048, status: 'stored' },
            ],
          }),
        ]}
      />
    );

    await user.click(screen.getByRole('button', { name: 'Download scope.pdf' }));

    await waitFor(() => expect(assign).toHaveBeenCalledWith('https://r2.test/signed'));
    expect(mockDownload).toHaveBeenCalledWith({ requestId: REQUEST_ID, attachmentId: 'att-1' });
    expect(toast.error).not.toHaveBeenCalled();
  });

  it('toasts an error when the action refuses', async () => {
    mockDownload.mockResolvedValue({ ok: false, error: 'not_found' });
    const user = userEvent.setup();
    render(
      <EmailRepliesSection
        requestId={REQUEST_ID}
        replies={[
          reply({
            attachments: [
              { id: 'att-1', fileName: 'scope.pdf', sizeBytes: 2048, status: 'stored' },
            ],
          }),
        ]}
      />
    );

    await user.click(screen.getByRole('button', { name: 'Download scope.pdf' }));

    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith("Couldn't download that file. Try again.")
    );
    expect(assign).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Download scope.pdf' })).toBeEnabled();
  });

  it('reports a thrown action to Sentry and toasts', async () => {
    const boom = new Error('network');
    mockDownload.mockRejectedValue(boom);
    const user = userEvent.setup();
    render(
      <EmailRepliesSection
        requestId={REQUEST_ID}
        replies={[
          reply({
            attachments: [
              { id: 'att-1', fileName: 'scope.pdf', sizeBytes: 2048, status: 'stored' },
            ],
          }),
        ]}
      />
    );

    await user.click(screen.getByRole('button', { name: 'Download scope.pdf' }));

    await waitFor(() => expect(Sentry.captureException).toHaveBeenCalledWith(boom));
    expect(toast.error).toHaveBeenCalled();
  });

  it('has no axe violations', async () => {
    const { container } = render(
      <EmailRepliesSection
        requestId={REQUEST_ID}
        replies={[
          reply({
            held: true,
            attachments: [
              { id: 'att-1', fileName: 'scope.pdf', sizeBytes: 2048, status: 'stored' },
            ],
          }),
        ]}
      />
    );

    expect(await axe(container)).toHaveNoViolations();
  });
});
