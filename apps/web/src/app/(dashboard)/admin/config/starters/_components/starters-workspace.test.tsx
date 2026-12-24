import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@/test/utils';
import { axe } from '@/test/axe';

const {
  mockRefresh,
  mockCreate,
  mockUpdate,
  mockStatus,
  mockMerge,
  mockMove,
  mockToastSuccess,
  mockToastError,
  mockCapture,
} = vi.hoisted(() => ({
  mockRefresh: vi.fn(),
  mockCreate: vi.fn(),
  mockUpdate: vi.fn(),
  mockStatus: vi.fn(),
  mockMerge: vi.fn(),
  mockMove: vi.fn(),
  mockToastSuccess: vi.fn(),
  mockToastError: vi.fn(),
  mockCapture: vi.fn(),
}));

vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: mockRefresh }) }));
vi.mock('../_actions/create-request-starter', () => ({
  createRequestStarterAction: (...a: unknown[]) => mockCreate(...a),
}));
vi.mock('../_actions/update-request-starter', () => ({
  updateRequestStarterAction: (...a: unknown[]) => mockUpdate(...a),
}));
vi.mock('../_actions/set-request-starter-status', () => ({
  setRequestStarterStatusAction: (...a: unknown[]) => mockStatus(...a),
}));
vi.mock('../_actions/merge-request-starter', () => ({
  mergeRequestStarterAction: (...a: unknown[]) => mockMerge(...a),
}));
vi.mock('../_actions/move-request-starter', () => ({
  moveRequestStarterAction: (...a: unknown[]) => mockMove(...a),
}));
vi.mock('sonner', () => ({
  toast: {
    success: (...a: unknown[]) => mockToastSuccess(...a),
    error: (...a: unknown[]) => mockToastError(...a),
  },
}));
vi.mock('@sentry/nextjs', () => ({ captureException: (...a: unknown[]) => mockCapture(...a) }));

import { StartersWorkspace } from './starters-workspace';
import { viewWith } from './starters-fixtures';

const TODAY = '2026-12-24';
const OK = { success: true, message: 'Done.' };

const renderWorkspace = (props: Partial<React.ComponentProps<typeof StartersWorkspace>> = {}) =>
  render(<StartersWorkspace view={viewWith(5)} canManage todayInPinZone={TODAY} {...props} />);

beforeEach(() => {
  vi.clearAllMocks();
  for (const mock of [mockCreate, mockUpdate, mockStatus, mockMerge, mockMove]) {
    mock.mockResolvedValue(OK);
  }
});

describe('StartersWorkspace', () => {
  it('renders every section in order', () => {
    renderWorkspace();
    const headings = screen.getAllByRole('heading', { level: 2 }).map((h) => h.textContent);
    expect(headings).toEqual([
      'Clients see these now',
      'Suggested from requests',
      'Live options',
      'Hidden and merged',
    ]);
    expect(
      screen.getByRole('heading', { level: 1, name: 'Starter suggestions' })
    ).toBeInTheDocument();
  });

  it('shows an error card with retry when the view failed to load', () => {
    renderWorkspace({ view: null });
    expect(screen.getByText("We couldn't load the starter suggestions")).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Add option' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /try again/i }));
    expect(mockRefresh).toHaveBeenCalled();
  });

  it('is read-only without canManage: a note, and no mutating control anywhere', () => {
    renderWorkspace({ canManage: false });
    expect(
      screen.getByText(/Changing them needs the Manage starter suggestions permission/)
    ).toBeInTheDocument();
    for (const name of [
      /Add option/,
      /Approve/,
      /Merge/,
      /Hide/,
      /Edit/,
      /Move/,
      /Restore|Undo merge/,
    ]) {
      expect(screen.queryByRole('button', { name })).not.toBeInTheDocument();
    }
  });

  it('adds an option through the dialog, toasts, refreshes and closes', async () => {
    renderWorkspace();
    fireEvent.click(screen.getByRole('button', { name: 'Add option' }));
    fireEvent.change(screen.getByLabelText('Label'), { target: { value: 'Renewal' } });
    fireEvent.change(screen.getByLabelText('What it fills in'), {
      target: { value: 'We want to' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Add option', hidden: false }));

    await waitFor(() =>
      expect(mockCreate).toHaveBeenCalledWith({ label: 'Renewal', text: 'We want to', pin: null })
    );
    await waitFor(() => expect(mockToastSuccess).toHaveBeenCalledWith('Done.', undefined));
    expect(mockRefresh).toHaveBeenCalled();
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });

  it('keeps the dialog open and does not toast on a label_taken refusal', async () => {
    mockCreate.mockResolvedValue({ success: false, error: 'taken', code: 'label_taken' });
    renderWorkspace();
    fireEvent.click(screen.getByRole('button', { name: 'Add option' }));
    fireEvent.change(screen.getByLabelText('Label'), { target: { value: 'Live 1' } });
    fireEvent.change(screen.getByLabelText('What it fills in'), { target: { value: 'x' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add option' }));

    expect(await screen.findByText('Another option already uses that label.')).toBeInTheDocument();
    expect(mockToastError).not.toHaveBeenCalled();
    expect(screen.getByRole('dialog')).toBeInTheDocument();
  });

  it('approves a suggestion with one click and an Undo that hides it again', async () => {
    renderWorkspace();
    fireEvent.click(screen.getByRole('button', { name: 'Approve Clean up duplicate records' }));
    await waitFor(() =>
      expect(mockStatus).toHaveBeenCalledWith({ starterId: 'sug-1', action: 'approve' })
    );
    await waitFor(() => expect(mockToastSuccess).toHaveBeenCalled());
    const options = mockToastSuccess.mock.calls[0]?.[1] as {
      action: { label: string; onClick: () => void };
    };
    expect(options.action.label).toBe('Undo');

    await act(async () => {
      options.action.onClick();
    });
    await waitFor(() =>
      expect(mockStatus).toHaveBeenLastCalledWith({ starterId: 'sug-1', action: 'hide' })
    );
  });

  it('toasts the refusal when the Undo hide is refused', async () => {
    renderWorkspace();
    fireEvent.click(screen.getByRole('button', { name: 'Approve Clean up duplicate records' }));
    await waitFor(() => expect(mockToastSuccess).toHaveBeenCalled());
    const options = mockToastSuccess.mock.calls[0]?.[1] as { action: { onClick: () => void } };

    mockStatus.mockResolvedValueOnce({
      success: false,
      error: 'Clients always see four options.',
      code: 'below_minimum',
    });
    await act(async () => {
      options.action.onClick();
    });
    await waitFor(() =>
      expect(mockToastError).toHaveBeenCalledWith('Clients always see four options.')
    );
  });

  it('hides with an Undo toast that restores the starter', async () => {
    renderWorkspace();
    fireEvent.click(screen.getByRole('button', { name: 'Hide Clean up duplicate records' }));
    await waitFor(() =>
      expect(mockStatus).toHaveBeenCalledWith({ starterId: 'sug-1', action: 'hide' })
    );
    await waitFor(() => expect(mockToastSuccess).toHaveBeenCalled());
    const options = mockToastSuccess.mock.calls[0]?.[1] as {
      action: { label: string; onClick: () => void };
    };
    expect(options.action.label).toBe('Undo');

    await act(async () => {
      options.action.onClick();
    });
    await waitFor(() =>
      expect(mockStatus).toHaveBeenLastCalledWith({ starterId: 'sug-1', action: 'restore' })
    );
  });

  it('restores a hidden option from the away list, without Undo', async () => {
    renderWorkspace();
    fireEvent.click(screen.getByRole('button', { name: 'Restore Change our invoice logo' }));
    await waitFor(() =>
      expect(mockStatus).toHaveBeenCalledWith({ starterId: 'away-2', action: 'restore' })
    );
  });

  it('merges a suggestion into the preselected closest option, with Undo', async () => {
    renderWorkspace();
    fireEvent.click(screen.getByRole('button', { name: 'Merge Clean up duplicate records' }));
    expect(screen.getByRole('radio', { name: /Live 2/ })).toBeChecked();
    fireEvent.click(screen.getByRole('button', { name: 'Merge' }));

    await waitFor(() =>
      expect(mockMerge).toHaveBeenCalledWith({ starterId: 'sug-1', targetId: 'live-2' })
    );
    await waitFor(() => expect(mockToastSuccess).toHaveBeenCalled());
    expect(mockToastSuccess.mock.calls[0]?.[1]).toMatchObject({ action: { label: 'Undo' } });
  });

  it('edits a live option with update (approve false), and a suggestion with approve true', async () => {
    renderWorkspace();
    fireEvent.click(screen.getByRole('button', { name: 'Edit Live 2' }));
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() =>
      expect(mockUpdate).toHaveBeenCalledWith({
        starterId: 'live-2',
        label: 'Live 2',
        text: 'Live text 2',
        pin: null,
        approve: false,
      })
    );

    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    fireEvent.click(screen.getByRole('button', { name: 'Edit Clean up duplicate records' }));
    fireEvent.click(screen.getByRole('button', { name: 'Save and approve' }));
    await waitFor(() =>
      expect(mockUpdate).toHaveBeenLastCalledWith(
        expect.objectContaining({ starterId: 'sug-1', approve: true })
      )
    );
    await waitFor(() =>
      expect(mockToastSuccess.mock.calls.at(-1)?.[1]).toMatchObject({ action: { label: 'Undo' } })
    );
  });

  it('hides a live option from the edit dialog', async () => {
    renderWorkspace();
    fireEvent.click(screen.getByRole('button', { name: 'Edit Live 2' }));
    fireEvent.click(screen.getByRole('button', { name: 'Hide from clients' }));
    await waitFor(() =>
      expect(mockStatus).toHaveBeenCalledWith({ starterId: 'live-2', action: 'hide' })
    );
  });

  it('opens the merge dialog from the edit dialog for a live option', () => {
    renderWorkspace();
    fireEvent.click(screen.getByRole('button', { name: 'Edit Live 2' }));
    fireEvent.click(screen.getByRole('button', { name: 'Merge into another' }));
    expect(screen.getByRole('heading', { name: 'Merge “Live 2”' })).toBeInTheDocument();
    expect(screen.queryByRole('radio', { name: /Live 2/ })).not.toBeInTheDocument();
  });

  it('moves an option and toasts', async () => {
    renderWorkspace();
    fireEvent.click(screen.getByRole('button', { name: 'Move Live 2 down' }));
    await waitFor(() =>
      expect(mockMove).toHaveBeenCalledWith({ starterId: 'live-2', direction: 'down' })
    );
    await waitFor(() => expect(mockToastSuccess).toHaveBeenCalledWith('Done.', undefined));
  });

  it('toasts the refusal copy when an action refuses', async () => {
    mockMove.mockResolvedValue({ success: false, error: 'Refresh and try again.', code: 'stale' });
    renderWorkspace();
    fireEvent.click(screen.getByRole('button', { name: 'Move Live 2 down' }));
    await waitFor(() => expect(mockToastError).toHaveBeenCalledWith('Refresh and try again.'));
    expect(mockToastSuccess).not.toHaveBeenCalled();
  });

  it('reports a thrown action to Sentry, toasts, and still refreshes', async () => {
    const boom = new Error('network');
    mockMove.mockRejectedValue(boom);
    renderWorkspace();
    fireEvent.click(screen.getByRole('button', { name: 'Move Live 2 down' }));
    await waitFor(() => expect(mockCapture).toHaveBeenCalledWith(boom));
    expect(mockToastError).toHaveBeenCalledWith(
      'Something went wrong. Check the list before trying again.'
    );
    expect(mockRefresh).toHaveBeenCalled();
  });

  it('has no accessibility violations', async () => {
    const { container } = renderWorkspace();
    expect(await axe(container)).toHaveNoViolations();
  });
});
