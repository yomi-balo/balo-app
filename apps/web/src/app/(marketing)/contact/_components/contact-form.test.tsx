import { beforeEach, describe, expect, it, vi } from 'vitest';
import userEvent from '@testing-library/user-event';
import { toast } from 'sonner';
import { render, screen, waitFor } from '@/test/utils';
import { axe } from '@/test/axe';
import { CONTACT_INBOX_EMAIL } from '@balo/shared/contact';
import { track, MARKETING_PAGE_EVENTS } from '@/lib/analytics';
import type { ContactMessageResult } from '@/lib/contact/contact-message-schema';
import { ContactForm } from './contact-form';
import { FEEDBACK_COPY, TOPIC_PLACEHOLDERS } from './copy';

const { mockSubmit, mockCapture } = vi.hoisted(() => ({
  mockSubmit: vi.fn<(input: unknown) => Promise<ContactMessageResult>>(),
  mockCapture: vi.fn(),
}));

vi.mock('../_actions/submit-contact-message', () => ({ submitContactMessage: mockSubmit }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock('@sentry/nextjs', () => ({ captureException: mockCapture }));

const mockTrack = vi.mocked(track);

const TYPED = {
  name: 'Dana Smith',
  email: 'Dana@Northwind.com',
  company: 'Northwind',
  message: 'We need a Sales Cloud rollout.',
};

async function fillForm(user: ReturnType<typeof userEvent.setup>): Promise<void> {
  await user.type(screen.getByLabelText('Name'), TYPED.name);
  await user.type(screen.getByLabelText('Work email'), TYPED.email);
  await user.type(screen.getByLabelText(/Company/), TYPED.company);
  await user.type(screen.getByLabelText('Message'), TYPED.message);
}

function submitButton(): HTMLElement {
  return screen.getByRole('button', { name: /Send message|Sending…/ });
}

/** Every `track` argument, flattened — nothing the visitor typed may appear in any of it. */
function trackedText(): string {
  return JSON.stringify(mockTrack.mock.calls);
}

beforeEach(() => {
  vi.clearAllMocks();
  mockSubmit.mockResolvedValue({ ok: true });
});

describe('ContactForm — fields', () => {
  it('labels every control and marks the honeypot as hidden from assistive tech', () => {
    const { container } = render(<ContactForm />);

    for (const label of ['Name', 'Work email', /Company/, 'Message']) {
      expect(screen.getByLabelText(label)).toBeInTheDocument();
    }
    expect(screen.getByLabelText('Work email')).toHaveAttribute('type', 'email');
    expect(screen.getByLabelText('Work email')).toHaveAttribute('autocomplete', 'email');
    expect(screen.getByText('(optional)')).toBeInTheDocument();

    const honeypot = container.querySelector('input[name="bot_trap"]') as HTMLInputElement;
    expect(honeypot.closest('.mk4-ct-hp')).toHaveAttribute('aria-hidden', 'true');
    expect(honeypot).toHaveAttribute('tabindex', '-1');
    expect(honeypot).toHaveAttribute('autocomplete', 'off');
  });

  it('swaps the message placeholder with the topic and shows the apply hint for experts only', async () => {
    const user = userEvent.setup();
    render(<ContactForm />);

    expect(screen.getByLabelText('Message')).toHaveAttribute(
      'placeholder',
      TOPIC_PLACEHOLDERS.help
    );
    expect(screen.queryByRole('link', { name: /Start your application/ })).not.toBeInTheDocument();

    await user.click(screen.getByRole('radio', { name: 'Joining as an expert' }));
    expect(screen.getByLabelText('Message')).toHaveAttribute(
      'placeholder',
      TOPIC_PLACEHOLDERS.expert
    );
    expect(screen.getByRole('link', { name: /Start your application/ })).toHaveAttribute(
      'href',
      '/expert/apply'
    );

    await user.click(screen.getByRole('radio', { name: 'Something else' }));
    expect(screen.queryByRole('link', { name: /Start your application/ })).not.toBeInTheDocument();
  });

  it('links the privacy policy', () => {
    render(<ContactForm />);
    expect(screen.getByRole('link', { name: 'Privacy policy' })).toHaveAttribute(
      'href',
      '/privacy'
    );
  });

  it('has no accessibility violations, including with field errors showing', async () => {
    const user = userEvent.setup();
    const { container } = render(<ContactForm />);
    expect(await axe(container)).toHaveNoViolations();

    await user.click(submitButton());
    expect(await axe(container)).toHaveNoViolations();
  });
});

describe('ContactForm — topic tracking', () => {
  it('reports a real change with only the topic, and nothing on a re-select', async () => {
    const user = userEvent.setup();
    render(<ContactForm />);

    await user.click(screen.getByRole('radio', { name: 'Getting Salesforce help' }));
    expect(mockTrack).not.toHaveBeenCalled();

    await user.click(screen.getByRole('radio', { name: 'I’m a Salesforce AE' }));
    expect(mockTrack).toHaveBeenCalledTimes(1);
    expect(mockTrack).toHaveBeenCalledWith(MARKETING_PAGE_EVENTS.CONTACT_TOPIC_SELECTED, {
      topic: 'ae',
    });
  });
});

describe('ContactForm — validation', () => {
  it('shows field errors, focuses the first and calls nothing', async () => {
    const user = userEvent.setup();
    render(<ContactForm />);

    await user.click(submitButton());

    const name = screen.getByLabelText('Name');
    expect(name).toHaveAttribute('aria-invalid', 'true');
    expect(name).toHaveAccessibleDescription('Tell us your name.');
    expect(screen.getByLabelText('Work email')).toHaveAccessibleDescription(
      'Enter a valid email address.'
    );
    expect(screen.getByLabelText('Message')).toHaveAccessibleDescription(/at least 10 characters/);
    expect(screen.getByLabelText(/Company/)).not.toHaveAttribute('aria-invalid');
    expect(name).toHaveFocus();
    expect(mockSubmit).not.toHaveBeenCalled();
    expect(mockTrack).not.toHaveBeenCalled();
  });
});

describe('ContactForm — editing after an error', () => {
  it('clears a field’s error and aria-invalid when the visitor edits it, keeping the others', async () => {
    const user = userEvent.setup();
    render(<ContactForm />);
    await user.click(submitButton());
    const name = screen.getByLabelText('Name');
    const email = screen.getByLabelText('Work email');
    expect(name).toHaveAttribute('aria-invalid', 'true');

    await user.type(name, 'D');

    expect(name).not.toHaveAttribute('aria-invalid');
    expect(name).not.toHaveAccessibleDescription('Tell us your name.');
    expect(screen.queryByText('Tell us your name.')).not.toBeInTheDocument();
    expect(name).toHaveFocus();
    expect(email).toHaveAttribute('aria-invalid', 'true');
    expect(screen.getByText('Enter a valid email address.')).toBeInTheDocument();
  });
});

describe('ContactForm — submitting', () => {
  it('disables the button and says Sending… while the action is pending', async () => {
    const user = userEvent.setup();
    let resolve: (result: ContactMessageResult) => void = () => undefined;
    mockSubmit.mockReturnValue(
      new Promise<ContactMessageResult>((done) => {
        resolve = done;
      })
    );
    render(<ContactForm />);
    await fillForm(user);

    await user.click(submitButton());

    await waitFor(() => expect(submitButton()).toHaveAttribute('aria-disabled', 'true'));
    expect(submitButton()).not.toBeDisabled();
    expect(submitButton()).toHaveTextContent('Sending…');
    expect(submitButton()).toHaveAttribute('aria-busy', 'true');

    await user.click(submitButton());
    expect(mockSubmit).toHaveBeenCalledTimes(1);

    resolve({ ok: true });
    await screen.findByRole('heading', { name: /Thanks, Dana Smith/ });
  });

  it('posts the typed values and the honeypot value as typed', async () => {
    const user = userEvent.setup();
    render(<ContactForm />);
    await fillForm(user);

    await user.click(submitButton());

    await waitFor(() => expect(mockSubmit).toHaveBeenCalledTimes(1));
    expect(mockSubmit).toHaveBeenCalledWith({
      topic: 'help',
      ...TYPED,
      bot_trap: '',
    });
  });

  it('replaces the form with a focused thank-you, toasts, and reports "sent"', async () => {
    const user = userEvent.setup();
    render(<ContactForm />);
    await fillForm(user);

    await user.click(submitButton());

    const heading = await screen.findByRole('heading', {
      name: 'Thanks, Dana Smith. We’ve got your message.',
    });
    const panel = heading.parentElement as HTMLElement;
    expect(panel).toHaveClass('ph-no-capture');
    expect(panel).not.toHaveAttribute('role');
    expect(panel).toHaveTextContent('Someone from our team will reply to dana@northwind.com.');
    expect(heading).toHaveFocus();
    expect(screen.queryByRole('button', { name: /Send message/ })).not.toBeInTheDocument();
    expect(toast.success).toHaveBeenCalledWith('Message sent');
    expect(mockTrack).toHaveBeenCalledWith(MARKETING_PAGE_EVENTS.CONTACT_SUBMITTED, {
      topic: 'help',
      outcome: 'sent',
    });
  });

  it.each([
    ['rate_limited', FEEDBACK_COPY.rateLimited, 'rate_limited'],
    ['failed', FEEDBACK_COPY.failed, 'error'],
    ['validation', FEEDBACK_COPY.failed, 'error'],
  ] as const)(
    'on %s shows the alert, keeps every typed value and reports %s',
    async (error, copy, outcome) => {
      const user = userEvent.setup();
      mockSubmit.mockResolvedValue({ ok: false, error });
      render(<ContactForm />);
      await fillForm(user);

      await user.click(submitButton());

      expect(await screen.findByRole('alert')).toHaveTextContent(copy);
      expect(copy).toContain(CONTACT_INBOX_EMAIL);
      expect(toast.error).toHaveBeenCalledWith(copy);
      expect(screen.getByLabelText('Name')).toHaveValue(TYPED.name);
      expect(screen.getByLabelText('Work email')).toHaveValue(TYPED.email);
      expect(screen.getByLabelText(/Company/)).toHaveValue(TYPED.company);
      expect(screen.getByLabelText('Message')).toHaveValue(TYPED.message);
      expect(submitButton()).toHaveAttribute('aria-disabled', 'false');
      expect(mockTrack).toHaveBeenCalledWith(MARKETING_PAGE_EVENTS.CONTACT_SUBMITTED, {
        topic: 'help',
        outcome,
      });
    }
  );

  it('retries with the same values after an error', async () => {
    const user = userEvent.setup();
    mockSubmit.mockResolvedValueOnce({ ok: false, error: 'rate_limited' });
    render(<ContactForm />);
    await fillForm(user);

    await user.click(submitButton());
    await screen.findByRole('alert');
    await user.click(submitButton());

    await screen.findByRole('heading', { name: /We’ve got your message/ });
    expect(mockSubmit).toHaveBeenCalledTimes(2);
    expect(mockSubmit).toHaveBeenNthCalledWith(2, mockSubmit.mock.calls[0]?.[0]);
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('maps server field errors onto the fields', async () => {
    const user = userEvent.setup();
    mockSubmit.mockResolvedValue({
      ok: false,
      error: 'validation',
      fieldErrors: { email: 'Enter a valid email address.' },
    });
    render(<ContactForm />);
    await fillForm(user);

    await user.click(submitButton());

    await waitFor(() =>
      expect(screen.getByLabelText('Work email')).toHaveAttribute('aria-invalid', 'true')
    );
    expect(screen.getByLabelText('Work email')).toHaveFocus();
  });

  it('treats a thrown action as a failure, reports it and keeps the form', async () => {
    const user = userEvent.setup();
    const boom = new Error('network down');
    mockSubmit.mockRejectedValue(boom);
    render(<ContactForm />);
    await fillForm(user);

    await user.click(submitButton());

    expect(await screen.findByRole('alert')).toHaveTextContent(FEEDBACK_COPY.failed);
    expect(mockCapture).toHaveBeenCalledWith(boom);
    expect(mockTrack).toHaveBeenCalledWith(MARKETING_PAGE_EVENTS.CONTACT_SUBMITTED, {
      topic: 'help',
      outcome: 'error',
    });
  });

  it('shows the thank-you for a filled honeypot exactly as for a real send', async () => {
    const user = userEvent.setup();
    const { container } = render(<ContactForm />);
    await fillForm(user);
    await user.type(container.querySelector('input[name="bot_trap"]') as HTMLInputElement, 'bot');

    await user.click(submitButton());

    await screen.findByRole('heading', { name: /We’ve got your message/ });
    expect(mockSubmit).toHaveBeenCalledWith(expect.objectContaining({ bot_trap: 'bot' }));
  });
});

describe('ContactForm — analytics carry no personal data', () => {
  it('only ever sends {topic} or {topic, outcome}', async () => {
    const user = userEvent.setup();
    render(<ContactForm />);
    await user.click(screen.getByRole('radio', { name: 'Joining as an expert' }));
    await fillForm(user);
    await user.click(submitButton());
    await screen.findByRole('heading', { name: /We’ve got your message/ });

    expect(mockTrack.mock.calls.map(([, payload]) => Object.keys(payload ?? {}))).toEqual([
      ['topic'],
      ['topic', 'outcome'],
    ]);
    const text = trackedText().toLowerCase();
    for (const typed of [TYPED.name, TYPED.email, TYPED.company, TYPED.message]) {
      expect(text).not.toContain(typed.toLowerCase());
    }
  });
});
