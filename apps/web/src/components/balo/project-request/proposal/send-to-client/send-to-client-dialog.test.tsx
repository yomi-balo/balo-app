import { describe, it, expect, vi, beforeEach } from 'vitest';
import userEvent from '@testing-library/user-event';
import { fireEvent, render, screen, waitFor } from '@/test/utils';
import type { SendToClientCardView } from '@/lib/project-request/proposal/contact-send/types';

const mockSend = vi.hoisted(() => vi.fn());
const mockRefresh = vi.hoisted(() => vi.fn());

vi.mock(
  '@/app/(dashboard)/projects/[requestId]/proposal/[relationshipId]/_actions/send-to-contact',
  () => ({ sendProposalToContact: (...args: unknown[]) => mockSend(...args) })
);
vi.mock('sonner', () => ({
  toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn(), info: vi.fn() }),
}));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), refresh: mockRefresh }),
}));
// The real editor is Tiptap, code-split behind `next/dynamic`; it has its own suite. The stub
// keeps the contract (HTML in, HTML out through `onChange`) on a textarea.
vi.mock('@/components/balo/rich-text-editor', async () => {
  const plain = await vi.importActual<typeof import('@/components/balo/rich-text/plain-text')>(
    '@/components/balo/rich-text/plain-text'
  );
  return {
    htmlToPlainText: plain.htmlToPlainText,
    RichTextEditor: ({
      value,
      onChange,
      ariaLabel,
      variant,
    }: {
      value: string;
      onChange: (html: string) => void;
      ariaLabel?: string;
      variant?: string;
    }) => (
      <textarea
        aria-label={ariaLabel}
        data-variant={variant}
        value={value}
        onChange={(event) => onChange(event.target.value)}
      />
    ),
    RichTextViewer: ({ value }: { value: string }) => <div data-testid="note-viewer">{value}</div>,
  };
});

import { toast } from 'sonner';
import { SendToClientDialog } from './send-to-client-dialog';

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

function renderDialog(props: { isResend?: boolean; view?: SendToClientCardView } = {}): {
  onOpenChange: ReturnType<typeof vi.fn>;
  user: ReturnType<typeof userEvent.setup>;
} {
  const onOpenChange = vi.fn();
  render(
    <SendToClientDialog
      open
      onOpenChange={onOpenChange}
      view={props.view ?? view()}
      owner={{ name: 'Alex Rivera', firstName: 'Alex' }}
      isResend={props.isResend ?? false}
    />
  );
  return { onOpenChange, user: userEvent.setup() };
}

function deferred<T>(): { promise: Promise<T>; resolve: (v: T) => void } {
  let resolve!: (v: T) => void;
  const promise = new Promise<T>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}

const sendButton = (): HTMLElement => screen.getByRole('button', { name: /Send proposal/ });

describe('SendToClientDialog', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockSend.mockResolvedValue({ ok: true, contactFirstName: 'Dana' });
  });

  it('says replies are saved with the request once replies are filed', () => {
    renderDialog({ view: view({ repliesFiled: true }) });
    expect(
      screen.getByText('Alex Rivera via Balo. Replies go to Alex and are saved with the request.')
    ).toBeInTheDocument();
  });

  it('renders screen 2: title, To with the warning, From, note, PDF, status line and buttons', () => {
    renderDialog();
    expect(
      screen.getByRole('heading', { name: "Send Priya's proposal to Dana" })
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        /Dana can read it without a Balo account\. They sign in only when they accept/
      )
    ).toBeInTheDocument();
    expect(screen.getByText(/Dana Cole · dana@northwind\.example/)).toBeInTheDocument();
    expect(
      screen.getByText('Check this address. A typo sends the price to a stranger.')
    ).toBeInTheDocument();
    expect(screen.getByText('Alex Rivera via Balo. Replies go to Alex.')).toBeInTheDocument();
    expect(screen.getByText(/Note to Dana/)).toBeInTheDocument();
    expect(screen.getByLabelText('Note to Dana')).toHaveAttribute('data-variant', 'light');
    expect(screen.getByRole('checkbox', { name: /Attach the proposal as a PDF/ })).toBeChecked();
    expect(screen.getByText('(version 2)')).toBeInTheDocument();
    expect(
      screen.getByText(/Balo tells you when Dana opens it on Balo, and reminds you if it sits/)
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Preview the email' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeInTheDocument();
    expect(sendButton()).toBeEnabled();
  });

  it('never says the email was opened, and every "opens/opened" says on Balo', () => {
    renderDialog({ isResend: true });
    const text = document.body.textContent ?? '';
    expect(text).not.toMatch(/opened? (the|your) email/i);
    for (const match of text.matchAll(/opens? it/gi)) {
      expect(text.slice(match.index)).toMatch(/^opens? it on Balo/i);
    }
  });

  it('says the fresh link replaces the old one on a resend only', () => {
    const { unmount } = render(
      <SendToClientDialog
        open
        onOpenChange={vi.fn()}
        view={view()}
        owner={{ name: 'Alex Rivera', firstName: 'Alex' }}
        isResend
      />
    );
    expect(screen.getByText(/The fresh link replaces the old one\./)).toBeInTheDocument();
    unmount();
    renderDialog();
    expect(screen.queryByText(/The fresh link replaces the old one\./)).not.toBeInTheDocument();
  });

  it('sends with the defaults: PDF on, no note, then toasts, closes and refreshes', async () => {
    const { user, onOpenChange } = renderDialog();
    await user.click(sendButton());

    await waitFor(() => expect(mockSend).toHaveBeenCalledTimes(1));
    expect(mockSend).toHaveBeenCalledWith({
      requestId: 'req-1',
      relationshipId: 'rel-1',
      contact: { firstName: 'Dana', lastName: 'Cole', email: 'dana@northwind.example' },
      noteHtml: undefined,
      attachPdf: true,
    });
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Proposal sent to Dana'));
    expect(onOpenChange).toHaveBeenCalledWith(false);
    expect(mockRefresh).toHaveBeenCalled();
  });

  it('treats an empty editor (<p></p>) as no note', async () => {
    const { user } = renderDialog();
    await user.type(screen.getByLabelText('Note to Dana'), '<p></p>');
    await user.click(sendButton());
    await waitFor(() => expect(mockSend).toHaveBeenCalled());
    expect(mockSend.mock.calls[0]?.[0]).toMatchObject({ noteHtml: undefined });
  });

  it('sends the note and honours the PDF checkbox', async () => {
    const { user } = renderDialog();
    await user.type(screen.getByLabelText('Note to Dana'), 'Hello there.');
    await user.click(screen.getByRole('checkbox', { name: /Attach the proposal as a PDF/ }));
    await user.click(sendButton());
    await waitFor(() => expect(mockSend).toHaveBeenCalled());
    expect(mockSend.mock.calls[0]?.[0]).toMatchObject({
      noteHtml: 'Hello there.',
      attachPdf: false,
    });
  });

  it('previews the email and comes back with the note intact', async () => {
    const { user } = renderDialog();
    await user.type(screen.getByLabelText('Note to Dana'), 'Hello there.');
    await user.click(screen.getByRole('button', { name: 'Preview the email' }));

    expect(screen.getByRole('heading', { name: 'Your proposal is ready to review' })).toBeVisible();
    expect(screen.getByTestId('note-viewer')).toHaveTextContent('Hello there.');
    expect(screen.getByText('Proposal: CPQ implementation')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Send proposal/ })).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Back to editing' }));
    expect(screen.getByLabelText('Note to Dana')).toHaveValue('Hello there.');
  });

  it('reveals the contact fields on Change and warns when the address changes', async () => {
    const { user } = renderDialog();
    expect(
      screen.queryByText(/cancels the invite to dana@northwind\.example/)
    ).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Change' }));
    const email = screen.getByLabelText('Email address');
    expect(screen.getByLabelText('First name')).toHaveValue('Dana');
    expect(screen.getByLabelText('Last name')).toHaveValue('Cole');

    await user.clear(email);
    await user.type(email, 'Dana.Cole@Northwind.example');
    expect(
      screen.getByText(
        'Sending to a new address cancels the invite to dana@northwind.example and replaces the old link.'
      )
    ).toBeInTheDocument();
  });

  it('does not call a case-only change a new address', async () => {
    const { user } = renderDialog();
    await user.click(screen.getByRole('button', { name: 'Change' }));
    const email = screen.getByLabelText('Email address');
    await user.clear(email);
    await user.type(email, 'DANA@northwind.example');
    expect(screen.queryByText(/cancels the invite/)).not.toBeInTheDocument();
  });

  it('sends the edited contact, trimmed', async () => {
    const { user } = renderDialog();
    await user.click(screen.getByRole('button', { name: 'Change' }));
    const first = screen.getByLabelText('First name');
    await user.clear(first);
    await user.type(first, '  Dani ');
    const email = screen.getByLabelText('Email address');
    await user.clear(email);
    await user.type(email, 'dani@northwind.example');
    await user.click(sendButton());

    await waitFor(() => expect(mockSend).toHaveBeenCalled());
    expect(mockSend.mock.calls[0]?.[0]).toMatchObject({
      contact: { firstName: 'Dani', lastName: 'Cole', email: 'dani@northwind.example' },
    });
  });

  it('undoes a contact change', async () => {
    const { user } = renderDialog();
    await user.click(screen.getByRole('button', { name: 'Change' }));
    const email = screen.getByLabelText('Email address');
    await user.clear(email);
    await user.type(email, 'other@elsewhere.example');
    await user.click(screen.getByRole('button', { name: 'Undo changes' }));

    expect(screen.queryByLabelText('Email address')).not.toBeInTheDocument();
    expect(screen.getByText(/Dana Cole · dana@northwind\.example/)).toBeInTheDocument();
    expect(screen.queryByText(/cancels the invite/)).not.toBeInTheDocument();
  });

  it.each([
    ['an invalid address', 'Email address', 'not-an-email'],
    ['an empty first name', 'First name', ''],
    ['an empty last name', 'Last name', ''],
  ])('disables Send for %s', async (_label, field, value) => {
    const { user } = renderDialog();
    await user.click(screen.getByRole('button', { name: 'Change' }));
    const input = screen.getByLabelText(field);
    await user.clear(input);
    if (value !== '') await user.type(input, value);
    expect(sendButton()).toBeDisabled();
    await user.click(sendButton());
    expect(mockSend).not.toHaveBeenCalled();
  });

  it('falls back to "the client" when the invite has no first name', () => {
    renderDialog({
      view: view({ contact: { firstName: '', lastName: '', email: 'a@b.example' } }),
    });
    expect(
      screen.getByRole('heading', { name: "Send Priya's proposal to the client" })
    ).toBeInTheDocument();
    expect(sendButton()).toBeDisabled();
  });

  it.each([
    ['validation', /Check the name, email address and note/, false],
    ['not_found', /This proposal has changed since the page loaded/, true],
    ['forbidden', /You don't have permission to send proposals to clients/, false],
    ['no_owner', /Assign a Balo owner to this request before sending/, false],
    ['no_pending_contact', /no longer has a pending contact/, true],
    [
      'address_taken',
      /That address already has a member invite to this company\. Use a different address, or cancel that invite first\./,
      false,
    ],
    [
      'domain_mismatch',
      /That address isn't on Northwind Industrial's domain, so they couldn't join\. Use their work address on northwind\.example\./,
      false,
    ],
    [
      'no_domain',
      /Northwind Industrial was set up with a personal address, so Dana couldn't join it\. Set the client up with their work address before sending\./,
      false,
    ],
    [
      'email_change_forbidden',
      /You can't change the contact's email\. Ask someone who can set up clients\./,
      false,
    ],
    ['note_too_long', /The note is over 1,000 characters/, false],
    ['send_failed', /We couldn't send the proposal just now/, false],
  ])(
    'shows the %s refusal inline and as a toast, and stays open',
    async (error, copy, refreshes) => {
      mockSend.mockResolvedValue({ ok: false, error });
      const { user, onOpenChange } = renderDialog();
      await user.type(screen.getByLabelText('Note to Dana'), 'Keep me');
      await user.click(sendButton());

      expect(await screen.findByRole('alert')).toHaveTextContent(copy);
      expect(toast.error).toHaveBeenCalledWith(expect.stringMatching(copy));
      expect(toast.success).not.toHaveBeenCalled();
      expect(onOpenChange).not.toHaveBeenCalled();
      expect(screen.getByLabelText('Note to Dana')).toHaveValue('Keep me');
      // The alert renders inside the transition; the button re-enables when it settles.
      await waitFor(() => expect(sendButton()).toBeEnabled());
      expect(mockRefresh.mock.calls.length > 0).toBe(refreshes);
    }
  );

  it('reports send_failed when the action itself throws', async () => {
    mockSend.mockRejectedValue(new Error('network'));
    const { user } = renderDialog();
    await user.click(sendButton());
    expect(await screen.findByRole('alert')).toHaveTextContent(/We couldn't send the proposal/);
    expect(toast.error).toHaveBeenCalled();
  });

  it('clears the previous error when sending again', async () => {
    mockSend.mockResolvedValueOnce({ ok: false, error: 'send_failed' });
    const { user } = renderDialog();
    await user.click(sendButton());
    expect(await screen.findByRole('alert')).toBeInTheDocument();
    await user.click(sendButton());
    await waitFor(() => expect(screen.queryByRole('alert')).not.toBeInTheDocument());
  });

  it('holds the dialog while a send is in flight', async () => {
    const pending = deferred<{ ok: true; contactFirstName: string }>();
    mockSend.mockReturnValue(pending.promise);
    const { user, onOpenChange } = renderDialog();
    await user.click(sendButton());

    await waitFor(() => expect(sendButton()).toBeDisabled());
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Preview the email' })).toBeDisabled();
    expect(screen.getByRole('checkbox', { name: /Attach the proposal as a PDF/ })).toBeDisabled();
    await user.keyboard('{Escape}');
    expect(onOpenChange).not.toHaveBeenCalled();
    expect(mockSend).toHaveBeenCalledTimes(1);

    pending.resolve({ ok: true, contactFirstName: 'Dana' });
    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));
  });

  it('shows a live note counter and blocks Send once the note is over 1,000 characters', async () => {
    const { user } = renderDialog();
    expect(screen.getByText('0 of 1,000 characters')).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('Note to Dana'), {
      target: { value: 'a'.repeat(1001) },
    });
    const hint = screen.getByText(/1,001 of 1,000 characters/);
    expect(hint).toHaveTextContent('Shorten the note to send.');
    expect(hint).toHaveClass('text-destructive');
    expect(sendButton()).toBeDisabled();
    await user.click(sendButton());
    expect(mockSend).not.toHaveBeenCalled();

    fireEvent.change(screen.getByLabelText('Note to Dana'), {
      target: { value: 'a'.repeat(1000) },
    });
    expect(screen.getByText('1,000 of 1,000 characters')).toBeInTheDocument();
    expect(sendButton()).toBeEnabled();
  });

  it.each([
    ['First name', 'Enter a first name.', ''],
    ['Last name', 'Enter a last name.', ''],
    ['Email address', 'Enter a valid email address.', 'not-an-email'],
  ])('shows an inline %s error wired to the field once it is left', async (label, copy, value) => {
    const { user } = renderDialog();
    await user.click(screen.getByRole('button', { name: 'Change' }));
    const input = screen.getByLabelText(label);
    expect(input).not.toHaveAttribute('aria-invalid');

    await user.clear(input);
    if (value !== '') await user.type(input, value);
    await user.tab();

    const error = screen.getByText(copy);
    expect(input).toHaveAttribute('aria-invalid', 'true');
    expect(input).toHaveAttribute('aria-describedby', error.id);
    await user.clear(input);
    await user.type(input, label === 'Email address' ? 'ok@northwind.example' : 'Dana');
    expect(screen.queryByText(copy)).not.toBeInTheDocument();
    expect(input).not.toHaveAttribute('aria-invalid');
  });

  it('marks the email field invalid next to the address_taken message, and clears it on edit', async () => {
    mockSend.mockResolvedValue({ ok: false, error: 'address_taken' });
    const { user } = renderDialog();
    await user.click(screen.getByRole('button', { name: 'Change' }));
    const email = screen.getByLabelText('Email address');
    await user.clear(email);
    await user.type(email, 'taken@northwind.example');
    await user.click(sendButton());

    await waitFor(() => expect(email).toHaveAttribute('aria-invalid', 'true'));
    const described = document.getElementById(email.getAttribute('aria-describedby') ?? '');
    expect(described).toHaveTextContent(/already has a member invite to this company/);

    // The refusal can render a commit before the send's transition ends and re-enables the input.
    await waitFor(() => expect(email).toBeEnabled());
    await user.type(email, 'x');
    expect(email).not.toHaveAttribute('aria-invalid');
  });

  it('marks the email field invalid next to the domain_mismatch message, listing every company domain', async () => {
    mockSend.mockResolvedValue({ ok: false, error: 'domain_mismatch' });
    const { user } = renderDialog({
      view: view({ companyDomains: ['northwind.example', 'northwind.io'] }),
    });
    await user.click(screen.getByRole('button', { name: 'Change' }));
    const email = screen.getByLabelText('Email address');
    await user.clear(email);
    await user.type(email, 'dana@gmail.example');
    await user.click(sendButton());

    await waitFor(() => expect(email).toHaveAttribute('aria-invalid', 'true'));
    const described = document.getElementById(email.getAttribute('aria-describedby') ?? '');
    expect(described).toHaveTextContent(
      "That address isn't on Northwind Industrial's domain, so they couldn't join. Use their work address on northwind.example or northwind.io."
    );
  });

  it('says "you" to the owner and the owner\'s first name to another staff member', () => {
    const { unmount } = render(
      <SendToClientDialog
        open
        onOpenChange={vi.fn()}
        view={view({ viewerIsOwner: false })}
        owner={{ name: 'Alex Rivera', firstName: 'Alex' }}
        isResend={false}
      />
    );
    expect(
      screen.getByText(/Balo tells Alex when Dana opens it on Balo, and reminds Alex if it sits/)
    ).toBeInTheDocument();
    expect(screen.queryByText(/reminds you/)).not.toBeInTheDocument();
    unmount();
  });

  it('gives the link buttons a 44px touch target on mobile', async () => {
    const { user } = renderDialog();
    const preview = screen.getByRole('button', { name: 'Preview the email' });
    const change = screen.getByRole('button', { name: 'Change' });
    expect(preview).toHaveClass('min-h-11', 'sm:min-h-0');
    expect(change).toHaveClass('min-h-11', 'sm:min-h-0');
    await user.click(change);
    expect(screen.getByRole('button', { name: 'Undo changes' })).toHaveClass(
      'min-h-11',
      'sm:min-h-0'
    );
  });

  it('makes the note editor inert and busy while the send is in flight', async () => {
    const pending = deferred<{ ok: true; contactFirstName: string }>();
    mockSend.mockReturnValue(pending.promise);
    const { user } = renderDialog();
    const wrapper = screen.getByLabelText('Note to Dana').parentElement;
    expect(wrapper).not.toHaveAttribute('inert');
    expect(wrapper).toHaveAttribute('aria-busy', 'false');

    await user.click(sendButton());
    await waitFor(() => expect(wrapper).toHaveAttribute('inert'));
    expect(wrapper).toHaveAttribute('aria-busy', 'true');

    pending.resolve({ ok: true, contactFirstName: 'Dana' });
    await waitFor(() => expect(wrapper).not.toHaveAttribute('inert'));
  });

  it('cancels', async () => {
    const { user, onOpenChange } = renderDialog();
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(onOpenChange).toHaveBeenCalledWith(false);
    expect(mockSend).not.toHaveBeenCalled();
  });
});
