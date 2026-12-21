import { describe, it, expect, vi, beforeEach } from 'vitest';
import userEvent from '@testing-library/user-event';
import { render, screen, waitFor } from '@/test/utils';
import type { SendToClientCardView } from '@/lib/project-request/proposal/contact-send/types';

const mockAsk = vi.hoisted(() => vi.fn());
const mockRefresh = vi.hoisted(() => vi.fn());
const mockCapture = vi.hoisted(() => vi.fn());

vi.mock(
  '@/app/(dashboard)/projects/[requestId]/proposal/[relationshipId]/_actions/ask-expert-to-revise',
  () => ({ askExpertToRevise: (...args: unknown[]) => mockAsk(...args) })
);
vi.mock('sonner', () => ({
  toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn(), info: vi.fn() }),
}));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), refresh: mockRefresh }),
}));
vi.mock('@sentry/nextjs', () => ({ captureException: (...a: unknown[]) => mockCapture(...a) }));

import { toast } from 'sonner';
import { AskToReviseDialog } from './ask-to-revise-dialog';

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
    canRevise: true,
    changesRequested: null,
    sent: null,
    previewSummary: { total: 'A$78,000, fixed price', timeline: '12 weeks', payment: '30/70' },
    ...overrides,
  };
}

function renderDialog(v: SendToClientCardView = view()): {
  onOpenChange: ReturnType<typeof vi.fn>;
  user: ReturnType<typeof userEvent.setup>;
} {
  const onOpenChange = vi.fn();
  render(<AskToReviseDialog open onOpenChange={onOpenChange} view={v} />);
  return { onOpenChange, user: userEvent.setup() };
}

const askButton = (): HTMLElement => screen.getByRole('button', { name: 'Ask for changes' });

describe('AskToReviseDialog', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('names the expert and promises nothing goes to the contact', () => {
    renderDialog();
    expect(screen.getByRole('heading', { name: 'Ask Priya to revise' })).toBeInTheDocument();
    expect(screen.getByText(/Nothing goes to Dana\./)).toBeInTheDocument();
    expect(screen.getByText(/Only Priya sees your note/)).toBeInTheDocument();
    expect(screen.getByText(/the client never reads it as text/)).toBeInTheDocument();
    expect(screen.getByLabelText('Note to Priya')).toBeInTheDocument();
    expect(screen.getByText(/Priya sees it from “Luke @ Balo”\. 0 \/ 4,000/)).toBeInTheDocument();
  });

  it('shows an inline error and calls nothing for an empty note', async () => {
    const { user } = renderDialog();
    await user.click(askButton());
    expect(screen.getByRole('alert')).toHaveTextContent(
      'Add a note so Priya knows what to change.'
    );
    expect(screen.getByLabelText('Note to Priya')).toHaveAttribute('aria-invalid', 'true');
    expect(screen.getByLabelText('Note to Priya')).toHaveFocus();
    expect(mockAsk).not.toHaveBeenCalled();
  });

  it('clears the inline error once the note is edited', async () => {
    const { user } = renderDialog();
    await user.click(askButton());
    await user.type(screen.getByLabelText('Note to Priya'), 'x');
    expect(screen.queryByText(/Add a note so/)).not.toBeInTheDocument();
  });

  it('sends the trimmed note with the default section, toasts, closes and refreshes', async () => {
    mockAsk.mockResolvedValue({ ok: true, expertFirstName: 'Priya' });
    const { user, onOpenChange } = renderDialog();
    await user.type(screen.getByLabelText('Note to Priya'), '  Include the workshop  ');
    await user.click(askButton());
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Asked Priya to revise'));
    expect(mockAsk).toHaveBeenCalledWith({
      requestId: 'req-1',
      relationshipId: 'rel-1',
      proposalId: 'prop-1',
      section: 'pricing',
      note: 'Include the workshop',
    });
    expect(onOpenChange).toHaveBeenCalledWith(false);
    expect(mockRefresh).toHaveBeenCalled();
  });

  it('falls back to the view first name when the action returns none', async () => {
    mockAsk.mockResolvedValue({ ok: true, expertFirstName: '' });
    const { user } = renderDialog();
    await user.type(screen.getByLabelText('Note to Priya'), 'Change it');
    await user.click(askButton());
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Asked Priya to revise'));
  });

  it.each([
    [
      'company_joined',
      'Someone at Northwind Industrial has joined, so they review proposals now. Refresh to see the latest.',
      true,
    ],
    ['stale', 'This proposal has already moved on. Refresh to see the latest.', true],
    ['forbidden', "You don't have permission to ask for changes.", false],
    ['failed', 'Could not ask for changes. Please try again.', false],
  ])('toasts the %s refusal', async (error, message, refreshes) => {
    mockAsk.mockResolvedValue({ ok: false, error });
    const { user, onOpenChange } = renderDialog();
    await user.type(screen.getByLabelText('Note to Priya'), 'Change it');
    await user.click(askButton());
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(message));
    expect(onOpenChange).not.toHaveBeenCalledWith(false);
    expect(mockRefresh).toHaveBeenCalledTimes(refreshes ? 1 : 0);
  });

  it('reports a thrown error to Sentry and toasts the generic failure', async () => {
    mockAsk.mockRejectedValue(new Error('network'));
    const { user } = renderDialog();
    await user.type(screen.getByLabelText('Note to Priya'), 'Change it');
    await user.click(askButton());
    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith('Could not ask for changes. Please try again.')
    );
    expect(mockCapture).toHaveBeenCalled();
  });

  it('cancels without calling the action', async () => {
    const { user, onOpenChange } = renderDialog();
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(onOpenChange).toHaveBeenCalledWith(false);
    expect(mockAsk).not.toHaveBeenCalled();
  });

  it('credits just "Balo" when the viewer has no first name', () => {
    renderDialog(view({ viewerFirstName: '' }));
    expect(screen.getByText(/Priya sees it from “Balo”\./)).toBeInTheDocument();
  });
});
