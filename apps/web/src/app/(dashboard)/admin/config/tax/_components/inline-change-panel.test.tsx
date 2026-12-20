import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@/test/utils';
import userEvent from '@testing-library/user-event';

const { mockRefresh, mockToastSuccess, mockToastError, mockCapture } = vi.hoisted(() => ({
  mockRefresh: vi.fn(),
  mockToastSuccess: vi.fn(),
  mockToastError: vi.fn(),
  mockCapture: vi.fn(),
}));

vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: mockRefresh }) }));
vi.mock('sonner', () => ({ toast: { success: mockToastSuccess, error: mockToastError } }));
vi.mock('@sentry/nextjs', () => ({ captureException: mockCapture }));

import { InlineChangePanel } from './inline-change-panel';
import type { TaxConfigActionResult } from '../_lib/tax-config-types';

const REASON_REQUIRED = 'Add a reason so the audit log shows why this changed.';

interface SetupOptions {
  result?: TaxConfigActionResult;
  validate?: () => boolean;
  foot?: string | null;
}

function setup({
  result = { success: true, message: 'Saved.' },
  validate,
  foot,
}: SetupOptions = {}): {
  submit: ReturnType<typeof vi.fn>;
  onDone: ReturnType<typeof vi.fn>;
  onCancel: ReturnType<typeof vi.fn>;
} {
  const submit = vi.fn(async () => result);
  const onDone = vi.fn();
  const onCancel = vi.fn();
  render(
    <InlineChangePanel
      id="p"
      title="Edit thing"
      confirmLabel="Save thing"
      placeholder="Why"
      validate={validate}
      foot={foot}
      submit={submit}
      onCancel={onCancel}
      onDone={onDone}
    >
      <p>panel body</p>
    </InlineChangePanel>
  );
  return { submit, onDone, onCancel };
}

const typeReason = async (value = 'Because'): Promise<void> => {
  await userEvent.type(screen.getByLabelText('Reason'), value);
};

beforeEach(() => vi.clearAllMocks());

describe('InlineChangePanel', () => {
  it('is a labelled group with the default foot and its children', () => {
    setup();
    expect(screen.getByRole('group', { name: 'Edit thing' })).toBeInTheDocument();
    expect(screen.getByText('panel body')).toBeInTheDocument();
    expect(
      screen.getByText('Applies to new sales only. Anything already locked keeps its tax.')
    ).toBeInTheDocument();
  });

  it('hides the foot when it is null', () => {
    setup({ foot: null });
    expect(screen.queryByText(/applies to new sales only/i)).not.toBeInTheDocument();
  });

  it('refuses a blank reason locally, without calling submit', async () => {
    const { submit } = setup();
    await userEvent.click(screen.getByRole('button', { name: 'Save thing' }));
    expect(screen.getByRole('alert')).toHaveTextContent(REASON_REQUIRED);
    expect(submit).not.toHaveBeenCalled();
  });

  it('clears the reason error as soon as the reason changes', async () => {
    setup();
    await userEvent.click(screen.getByRole('button', { name: 'Save thing' }));
    await typeReason('x');
    expect(screen.queryByText(REASON_REQUIRED)).not.toBeInTheDocument();
  });

  it('does not submit while the panel’s own fields are invalid', async () => {
    const { submit } = setup({ validate: () => false });
    await typeReason();
    await userEvent.click(screen.getByRole('button', { name: 'Save thing' }));
    expect(submit).not.toHaveBeenCalled();
  });

  it('on success: toasts, reports the message, refreshes', async () => {
    const { submit, onDone } = setup();
    await typeReason('  Law changed  ');
    await userEvent.click(screen.getByRole('button', { name: 'Save thing' }));

    await waitFor(() => expect(onDone).toHaveBeenCalledWith('Saved.'));
    expect(submit).toHaveBeenCalledWith('Law changed');
    expect(mockToastSuccess).toHaveBeenCalledWith('Saved.');
    expect(mockRefresh).toHaveBeenCalled();
  });

  it('shows a reason field error from the server on the reason field', async () => {
    const { onDone } = setup({
      result: { success: false, error: 'Reason bad', field: 'reason' },
    });
    await typeReason();
    await userEvent.click(screen.getByRole('button', { name: 'Save thing' }));

    expect(await screen.findByText('Reason bad')).toBeInTheDocument();
    expect(onDone).not.toHaveBeenCalled();
  });

  it('leaves another field’s error to the form: no panel alert, no toast', async () => {
    const { onDone } = setup({
      result: { success: false, error: 'Rate bad', field: 'ratePercent' },
    });
    await typeReason();
    await userEvent.click(screen.getByRole('button', { name: 'Save thing' }));

    await waitFor(() => expect(screen.getByRole('button', { name: 'Save thing' })).toBeEnabled());
    expect(screen.queryByText('Rate bad')).not.toBeInTheDocument();
    expect(mockToastError).not.toHaveBeenCalled();
    expect(onDone).not.toHaveBeenCalled();
  });

  it('shows a general failure inline and as a toast, and refreshes on not_found', async () => {
    setup({ result: { success: false, error: 'Went wrong', code: 'not_found' } });
    await typeReason();
    await userEvent.click(screen.getByRole('button', { name: 'Save thing' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('Went wrong');
    expect(mockToastError).toHaveBeenCalledWith('Went wrong');
    expect(mockRefresh).toHaveBeenCalled();
  });

  it('does not refresh on a general failure that is not not_found', async () => {
    setup({ result: { success: false, error: 'Nope', code: 'denied' } });
    await typeReason();
    await userEvent.click(screen.getByRole('button', { name: 'Save thing' }));

    await screen.findByText('Nope');
    expect(mockRefresh).not.toHaveBeenCalled();
  });

  it('reports a thrown submit to Sentry and toasts a generic error', async () => {
    const submit = vi.fn(async () => {
      throw new Error('network');
    });
    render(
      <InlineChangePanel
        id="p"
        title="Edit thing"
        confirmLabel="Save thing"
        placeholder="Why"
        submit={submit}
        onCancel={vi.fn()}
        onDone={vi.fn()}
      />
    );
    await typeReason();
    await userEvent.click(screen.getByRole('button', { name: 'Save thing' }));

    await waitFor(() => expect(mockCapture).toHaveBeenCalled());
    expect(mockToastError).toHaveBeenCalledWith(
      'Something went wrong. Check the page before trying again.'
    );
  });

  it('puts focus in the reason field when the panel has no fields of its own', () => {
    render(
      <InlineChangePanel
        id="p"
        title="Edit thing"
        confirmLabel="Save thing"
        placeholder="Why"
        submit={vi.fn()}
        onCancel={vi.fn()}
        onDone={vi.fn()}
      />
    );
    expect(screen.getByLabelText('Reason')).toHaveFocus();
  });

  it('puts focus in the first field when the panel has one', () => {
    render(
      <InlineChangePanel
        id="p"
        title="Edit thing"
        confirmLabel="Save thing"
        placeholder="Why"
        submit={vi.fn()}
        onCancel={vi.fn()}
        onDone={vi.fn()}
      >
        <label htmlFor="first">First</label>
        <input id="first" />
      </InlineChangePanel>
    );
    expect(screen.getByLabelText('First')).toHaveFocus();
  });

  it('focuses the reason field when only the reason is missing', async () => {
    setup();
    await userEvent.click(screen.getByRole('button', { name: 'Save thing' }));
    expect(screen.getByLabelText('Reason')).toHaveFocus();
  });

  it('focuses the first invalid field when the panel’s own check fails', async () => {
    render(
      <InlineChangePanel
        id="p"
        title="Edit thing"
        confirmLabel="Save thing"
        placeholder="Why"
        validate={() => false}
        submit={vi.fn()}
        onCancel={vi.fn()}
        onDone={vi.fn()}
      >
        <label htmlFor="bad">Bad</label>
        <input id="bad" aria-invalid="true" />
      </InlineChangePanel>
    );
    await typeReason();
    await userEvent.click(screen.getByRole('button', { name: 'Save thing' }));
    expect(screen.getByLabelText('Bad')).toHaveFocus();
  });

  it('does not report done to a panel that unmounted while saving, but still toasts and refreshes', async () => {
    let finishSave: (value: TaxConfigActionResult) => void = () => undefined;
    const submit = vi.fn(
      () =>
        new Promise<TaxConfigActionResult>((resolve) => {
          finishSave = resolve;
        })
    );
    const onDone = vi.fn();
    const { unmount } = render(
      <InlineChangePanel
        id="p"
        title="Edit thing"
        confirmLabel="Save thing"
        placeholder="Why"
        submit={submit}
        onCancel={vi.fn()}
        onDone={onDone}
      />
    );
    await typeReason();
    await userEvent.click(screen.getByRole('button', { name: 'Save thing' }));
    unmount();
    finishSave({ success: true, message: 'Saved.' });

    await waitFor(() => expect(mockToastSuccess).toHaveBeenCalledWith('Saved.'));
    expect(mockRefresh).toHaveBeenCalled();
    expect(onDone).not.toHaveBeenCalled();
  });

  it('cancels', async () => {
    const { onCancel } = setup();
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(onCancel).toHaveBeenCalledTimes(1);
  });
});
