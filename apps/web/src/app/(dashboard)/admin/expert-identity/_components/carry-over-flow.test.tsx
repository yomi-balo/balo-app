import { describe, it, expect, vi, beforeEach } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@/test/utils';
import { axe } from '@/test/axe';

const { mockFind, mockCarry, mockRefresh, mockToastError, mockCapture } = vi.hoisted(() => ({
  mockFind: vi.fn(),
  mockCarry: vi.fn(),
  mockRefresh: vi.fn(),
  mockToastError: vi.fn(),
  mockCapture: vi.fn(),
}));

vi.mock('../_actions/find-carry-target', () => ({
  findCarryTargetAction: (...a: unknown[]) => mockFind(...a),
}));
vi.mock('../_actions/carry-profile-over', () => ({
  carryProfileOverAction: (...a: unknown[]) => mockCarry(...a),
}));
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: mockRefresh }) }));
vi.mock('@sentry/nextjs', () => ({ captureException: mockCapture }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: mockToastError } }));

import type { FoundAccountDto } from '../_lib/expert-identity-types';
import { PROFILE_ID, TARGET_ID, makeDto } from '../_lib/expert-identity-fixtures';
import { CarryOverFlow } from './carry-over-flow';

const ACCOUNT: FoundAccountDto = {
  userId: TARGET_ID,
  accountName: 'Maya Chen',
  email: 'maya@gmail.com',
  signedUpAt: '2026-12-05T00:00:00.000Z',
  draftWillBeDiscarded: false,
  landing: { kind: 'solo', why: 'personal' },
};
const FOUND = { success: true, kind: 'found', account: ACCOUNT };

const renderFlow = (dto = makeDto()) => {
  const handlers = {
    onClose: vi.fn(),
    onDone: vi.fn(),
    onStale: vi.fn(),
    onBusyChange: vi.fn(),
  };
  const utils = render(<CarryOverFlow dto={dto} {...handlers} />);
  return { ...handlers, ...utils };
};

const typeEmail = (value = 'maya@gmail.com'): void => {
  fireEvent.change(screen.getByLabelText('Email on Maya’s own account'), { target: { value } });
};
const find = (): void => {
  fireEvent.click(screen.getByRole('button', { name: 'Find account' }));
};
const findAccount = async (result: unknown = FOUND): Promise<void> => {
  mockFind.mockResolvedValue(result);
  typeEmail();
  find();
  await waitFor(() => expect(mockFind).toHaveBeenCalled());
};
const carry = (): void => {
  fireEvent.click(screen.getByRole('button', { name: 'Carry profile over' }));
};

beforeEach(() => vi.clearAllMocks());

describe('CarryOverFlow: Find account', () => {
  it('focuses the email field and shows the hint, with Cancel and no result', () => {
    renderFlow();
    expect(screen.getByLabelText('Email on Maya’s own account')).toHaveFocus();
    expect(
      screen.getByText(
        'Maya needs to have signed up with it and confirmed the address. Finding the account changes nothing.'
      )
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Carry profile over' })).not.toBeInTheDocument();
  });

  it('rejects a malformed email on the client without calling the action', () => {
    renderFlow();
    typeEmail('maya');
    find();
    expect(screen.getByRole('alert')).toHaveTextContent(
      'Enter the full email address, like name@example.com.'
    );
    expect(screen.getByLabelText('Email on Maya’s own account')).toHaveAttribute(
      'aria-invalid',
      'true'
    );
    expect(mockFind).not.toHaveBeenCalled();
  });

  it('Enter triggers Find account', async () => {
    mockFind.mockResolvedValue(FOUND);
    renderFlow();
    typeEmail();
    fireEvent.keyDown(screen.getByLabelText('Email on Maya’s own account'), { key: 'Enter' });
    await waitFor(() =>
      expect(mockFind).toHaveBeenCalledWith({
        expertProfileId: PROFILE_ID,
        email: 'maya@gmail.com',
      })
    );
  });

  it('shows a found account, the five change rows and the told line', async () => {
    renderFlow();
    await findAccount();

    expect(await screen.findByText('Account found')).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent('Account found: Maya Chen');
    expect(
      screen.getByText('maya@gmail.com · Signed up 5 Dec 2026 · Email confirmed')
    ).toBeInTheDocument();
    for (const term of [
      'Moves to this account',
      'Stays with CloudPeak',
      'Where Maya works',
      'Before search',
      'Old login',
    ]) {
      expect(screen.getByText(term)).toBeInTheDocument();
    }
    expect(screen.getByText('maya@cloudpeak.io stays retired.')).toBeInTheDocument();
    expect(
      screen.getByText('Maya is told on the new account. CloudPeak is not notified.')
    ).toBeInTheDocument();
    expect(screen.queryByText(/the name on this account is/i)).not.toBeInTheDocument();
    expect(screen.getByLabelText('Reason')).toHaveAttribute(
      'placeholder',
      'Who asked, and how you confirmed it is the same person'
    );
  });

  it('flags a different name and the discarded draft', async () => {
    renderFlow();
    await findAccount({
      ...FOUND,
      account: { ...ACCOUNT, accountName: 'Jane Smith', draftWillBeDiscarded: true },
    });

    expect(
      await screen.findByRole('group', { name: 'The name on this account is Jane Smith' })
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        'The profile belongs to Maya Chen. Check you have the right person before you carry it over.'
      )
    ).toBeInTheDocument();
    expect(screen.getByText(/the draft is discarded when the profile moves/i)).toBeInTheDocument();
  });

  it('names the agency owners in the told line for a fresh join', async () => {
    renderFlow();
    await findAccount({
      ...FOUND,
      account: {
        ...ACCOUNT,
        landing: { kind: 'join', agencyName: 'Acme', existingMembership: false },
      },
    });
    expect(
      await screen.findByText(
        'Maya is told on the new account, and Acme’s owner and admins see Maya join. CloudPeak is not notified.'
      )
    ).toBeInTheDocument();
  });

  it.each([
    ['no_account', 'No Balo account uses maya@gmail.com'],
    ['unverified', 'This account hasn’t confirmed its email'],
    ['retired_login', 'That is Maya’s retired login'],
    ['applied', 'This account already has its own expert application'],
    ['not_live', 'That account can’t sign in'],
    ['same_agency', 'This address is on CloudPeak’s domain'],
    ['unpinned_history', 'Some of Maya’s past work isn’t tied to an agency'],
    ['open_proposal', 'Maya still has an open proposal at CloudPeak'],
  ])('shows the %s stop with its next step and no write button', async (stop, title) => {
    renderFlow();
    await findAccount({ success: true, kind: 'stopped', stop });

    expect(await screen.findByRole('group', { name: title })).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent('No usable account');
    expect(screen.queryByRole('button', { name: 'Carry profile over' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeInTheDocument();
  });

  it('clears the result when the email changes', async () => {
    renderFlow();
    await findAccount();
    await screen.findByText('Account found');

    typeEmail('someone@else.com');

    expect(screen.queryByText('Account found')).not.toBeInTheDocument();
    expect(screen.getByRole('status')).toBeEmptyDOMElement();
  });

  it('closes and announces a stale profile', async () => {
    const { onStale } = renderFlow();
    await findAccount({ success: false, error: 'stale copy', code: 'stale' });

    await waitFor(() => expect(onStale).toHaveBeenCalledWith('stale copy'));
    expect(mockRefresh).toHaveBeenCalled();
    expect(mockToastError).toHaveBeenCalledWith('stale copy');
  });

  it('shows another failure beside the field', async () => {
    renderFlow();
    await findAccount({ success: false, error: 'Invalid request.' });
    expect(await screen.findByRole('alert')).toHaveTextContent('Invalid request.');
  });

  it('reports a thrown find to Sentry', async () => {
    mockFind.mockRejectedValue(new Error('network'));
    renderFlow();
    typeEmail();
    find();
    expect(await screen.findByRole('alert')).toHaveTextContent(/something went wrong/i);
    expect(mockCapture).toHaveBeenCalled();
  });

  it('Cancel closes the card', () => {
    const { onClose } = renderFlow();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});

describe('CarryOverFlow: the write', () => {
  const REASON = 'Maya emailed; confirmed on a call';
  const fillReason = (): void => {
    fireEvent.change(screen.getByLabelText('Reason'), { target: { value: REASON } });
  };

  it('writes with the found account and the reason, then reports the result and refreshes', async () => {
    const done = {
      success: true,
      phase: 'carried',
      email: 'maya@gmail.com',
      landing: { kind: 'solo' },
    };
    mockCarry.mockResolvedValue(done);
    const { onDone } = renderFlow();
    await findAccount();
    await screen.findByText('Account found');

    fillReason();
    carry();

    await waitFor(() => expect(onDone).toHaveBeenCalledWith(done));
    expect(mockCarry).toHaveBeenCalledWith({
      expertProfileId: PROFILE_ID,
      toUserId: TARGET_ID,
      reason: REASON,
    });
    expect(mockRefresh).toHaveBeenCalled();
  });

  it('passes an unfinished result up too', async () => {
    const done = { success: true, phase: 'unfinished', email: 'maya@gmail.com' };
    mockCarry.mockResolvedValue(done);
    const { onDone } = renderFlow();
    await findAccount();
    await screen.findByText('Account found');

    fillReason();
    carry();

    await waitFor(() => expect(onDone).toHaveBeenCalledWith(done));
  });

  it('shows a missing reason beside the field and focuses it', async () => {
    mockCarry.mockResolvedValue({
      success: false,
      error: 'Add a reason so the audit log shows why this changed.',
      field: 'reason',
    });
    renderFlow();
    await findAccount();
    await screen.findByText('Account found');

    carry();

    expect(await screen.findByText(/add a reason/i)).toBeInTheDocument();
    expect(screen.getByLabelText('Reason')).toHaveFocus();
  });

  it('shows a write-time stop as an attention block with a toast', async () => {
    mockCarry.mockResolvedValue({
      success: false,
      error: 'x',
      code: 'refused',
      stop: 'calendar_connected',
    });
    renderFlow();
    await findAccount();
    await screen.findByText('Account found');

    fillReason();
    carry();

    expect(
      await screen.findByRole('group', { name: 'Maya’s old calendar is still connected' })
    ).toBeInTheDocument();
    expect(mockToastError).toHaveBeenCalledWith('x');
  });

  it('shows a refusal with no stop as an inline alert', async () => {
    mockCarry.mockResolvedValue({
      success: false,
      error: 'Staff cannot do that.',
      code: 'refused',
    });
    renderFlow();
    await findAccount();
    await screen.findByText('Account found');

    fillReason();
    carry();

    expect(await screen.findByRole('alert')).toHaveTextContent('Staff cannot do that.');
  });

  it('closes and announces a stale result', async () => {
    mockCarry.mockResolvedValue({ success: false, error: 'stale copy', code: 'stale' });
    const { onStale, onDone } = renderFlow();
    await findAccount();
    await screen.findByText('Account found');

    fillReason();
    carry();

    await waitFor(() => expect(onStale).toHaveBeenCalledWith('stale copy'));
    expect(onDone).not.toHaveBeenCalled();
  });

  it('reports a thrown write to Sentry and shows the generic error', async () => {
    mockCarry.mockRejectedValue(new Error('network'));
    renderFlow();
    await findAccount();
    await screen.findByText('Account found');

    fillReason();
    carry();

    expect(await screen.findByRole('alert')).toHaveTextContent(/something went wrong/i);
    expect(mockCapture).toHaveBeenCalled();
  });

  it('reports busy and disables its siblings while the write runs', async () => {
    let resolve: (value: unknown) => void = () => undefined;
    mockCarry.mockReturnValue(new Promise((r) => (resolve = r)));
    const { onBusyChange } = renderFlow();
    await findAccount();
    await screen.findByText('Account found');

    fillReason();
    carry();

    await waitFor(() => expect(onBusyChange).toHaveBeenLastCalledWith(true));
    expect(screen.getByRole('button', { name: 'Carry profile over' })).toHaveAttribute(
      'aria-disabled',
      'true'
    );
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Find account' })).toBeDisabled();
    expect(screen.getByLabelText('Email on Maya’s own account')).toHaveAttribute('readonly');
    resolve({
      success: true,
      phase: 'carried',
      email: 'maya@gmail.com',
      landing: { kind: 'solo' },
    });
    await waitFor(() => expect(onBusyChange).toHaveBeenLastCalledWith(false));
  });

  it('keeps the email field focusable and marks it busy while finding', async () => {
    let resolve: (value: unknown) => void = () => undefined;
    mockFind.mockReturnValue(new Promise((r) => (resolve = r)));
    renderFlow();
    const input = screen.getByLabelText('Email on Maya’s own account');
    typeEmail();
    find();

    await waitFor(() => expect(input).toHaveAttribute('aria-busy', 'true'));
    expect(input).toHaveAttribute('readonly');
    expect(input).not.toBeDisabled();
    expect(input).toHaveFocus();
    resolve(FOUND);
    await waitFor(() => expect(input).toHaveAttribute('aria-busy', 'false'));
    expect(input).not.toHaveAttribute('readonly');
  });

  it('points a retired-login stop at Put back only when Put back is available', async () => {
    const stopped = { success: true, kind: 'stopped', stop: 'retired_login' };
    const { unmount } = renderFlow(makeDto({ putBack: 'available' }));
    await findAccount(stopped);
    expect(await screen.findByText(/use Put back below/)).toBeInTheDocument();
    unmount();

    renderFlow(makeDto({ putBack: 'unavailable' }));
    await findAccount(stopped);
    await screen.findByText('That is Maya’s retired login');
    expect(screen.queryByText(/Put back/)).not.toBeInTheDocument();
  });

  it('has no accessibility violations with a found account', async () => {
    const { container } = renderFlow();
    await findAccount();
    await screen.findByText('Account found');
    expect(await axe(container)).toHaveNoViolations();
  });
});
