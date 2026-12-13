import { describe, it, expect, vi, beforeEach } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@/test/utils';
import { axe } from '@/test/axe';

const { mockFinish, mockRefresh, mockToastSuccess, mockToastError, mockCapture } = vi.hoisted(
  () => ({
    mockFinish: vi.fn(),
    mockRefresh: vi.fn(),
    mockToastSuccess: vi.fn(),
    mockToastError: vi.fn(),
    mockCapture: vi.fn(),
  })
);

vi.mock('../_actions/finish-carry-over', () => ({
  finishCarryOverAction: (...a: unknown[]) => mockFinish(...a),
}));
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: mockRefresh }) }));
vi.mock('@sentry/nextjs', () => ({ captureException: mockCapture }));
vi.mock('sonner', () => ({ toast: { success: mockToastSuccess, error: mockToastError } }));

// The flows are tested on their own; here they are stubs that report the results the workspace reacts to.
vi.mock('./carry-over-flow', () => ({
  CarryOverFlow: (props: {
    onClose: () => void;
    onDone: (done: unknown) => void;
    onStale: (error: string) => void;
    onBusyChange: (busy: boolean) => void;
  }) => (
    <div data-testid="carry-flow">
      <button
        type="button"
        onClick={() =>
          props.onDone({
            success: true,
            phase: 'carried',
            email: 'maya@gmail.com',
            landing: { kind: 'join', agencyName: 'Acme' },
          })
        }
      >
        stub-carried
      </button>
      <button
        type="button"
        onClick={() =>
          props.onDone({ success: true, phase: 'unfinished', email: 'maya@gmail.com' })
        }
      >
        stub-unfinished
      </button>
      <button type="button" onClick={() => props.onStale('stale copy')}>
        stub-stale
      </button>
      <button type="button" onClick={() => props.onBusyChange(true)}>
        stub-busy
      </button>
      <button type="button" onClick={props.onClose}>
        stub-close
      </button>
    </div>
  ),
}));
vi.mock('./put-back-flow', () => ({
  PutBackFlow: (props: { onDone: () => void; onClose: () => void }) => (
    <div data-testid="back-flow">
      <button type="button" onClick={props.onDone}>
        stub-restored
      </button>
      <button type="button" onClick={props.onClose}>
        stub-close-back
      </button>
    </div>
  ),
}));

import { makeDto } from '../_lib/expert-identity-fixtures';
import { StaffExpertIdentityWorkspace } from './staff-expert-identity-workspace';

const PERMISSION = 'Manage expert identity';
const UNFINISHED = makeDto({
  state: 'unfinished',
  ownerEmail: 'maya@gmail.com',
  agencyDepartedAt: null,
  putBack: 'unavailable',
  finishable: true,
  lastReattach: { at: '2026-12-06T00:00:00.000Z', fromEmail: 'maya@cloudpeak.io' },
});

const renderWorkspace = (dto = makeDto(), canAct = true) =>
  render(<StaffExpertIdentityWorkspace dto={dto} canAct={canAct} permissionName={PERMISSION} />);

const click = (name: string | RegExp): void => {
  fireEvent.click(screen.getByRole('button', { name }));
};

beforeEach(() => vi.clearAllMocks());

describe('StaffExpertIdentityWorkspace: dormant', () => {
  it('shows the dormant header, the profile facts and both action cards', () => {
    renderWorkspace();

    expect(
      screen.getByRole('heading', { level: 1, name: 'Maya Chen’s dormant profile' })
    ).toBeInTheDocument();
    expect(screen.getByText('Expert')).toBeInTheDocument();
    expect(screen.getByText('Dormant since 2 Dec 2026')).toBeInTheDocument();
    expect(
      screen.getByText(/Jo Park @ CloudPeak removed Maya from the team on 2 Dec 2026/)
    ).toBeInTheDocument();
    expect(screen.getByText('Approved 4 Mar 2026. Rated 4.8 from 12 reviews.')).toBeInTheDocument();
    expect(screen.getByText('Retired login')).toBeInTheDocument();
    expect(screen.getByText('Still in Maya’s name')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /back to lookup/i })).toHaveAttribute(
      'href',
      '/admin/lookup'
    );
    expect(
      screen.getByRole('heading', { name: 'Carry over to Maya’s own account' })
    ).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Put Maya back at CloudPeak' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Carry over' })).toBeEnabled();
    expect(screen.getByRole('button', { name: 'Put back' })).toBeEnabled();
    expect(screen.queryByText(/you can see this profile but not move it/i)).not.toBeInTheDocument();
  });

  it('opens one card at a time', () => {
    renderWorkspace();

    click('Carry over');
    expect(screen.getByTestId('carry-flow')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Carry over' })).not.toBeInTheDocument();

    click('Put back');
    expect(screen.getByTestId('back-flow')).toBeInTheDocument();
    expect(screen.queryByTestId('carry-flow')).not.toBeInTheDocument();
  });

  it('disables the openers while a flow is busy', () => {
    renderWorkspace();
    click('Carry over');
    click('stub-busy');
    expect(screen.getByRole('button', { name: 'Put back' })).toBeDisabled();
  });

  it('hides Carry over and explains for a profile that was never approved', () => {
    renderWorkspace(makeDto({ approved: false, applicationStatus: 'submitted', ratingCount: 0 }));

    expect(screen.queryByRole('button', { name: 'Carry over' })).not.toBeInTheDocument();
    expect(
      screen.getByText(/application wasn’t approved before they left, so there is no approval/)
    ).toBeInTheDocument();
    expect(
      screen.getByText('Application in review when Maya left. Not approved.')
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Put back' })).toBeEnabled();
  });

  it('hides Carry over and says why for a suspended owner, leaving Put back to its own rule', () => {
    renderWorkspace(makeDto({ ownerSuspended: true, putBack: 'suspended' }));

    expect(screen.queryByRole('button', { name: 'Carry over' })).not.toBeInTheDocument();
    expect(
      screen.getByText(
        'Maya’s account is suspended, so Carry over isn’t available. Lift the suspension through the usual staff process first.'
      )
    ).toBeInTheDocument();
  });

  it('hides Carry over and says why while an open proposal names the profile', () => {
    renderWorkspace(makeDto({ openProposal: true }));

    expect(screen.queryByRole('button', { name: 'Carry over' })).not.toBeInTheDocument();
    expect(
      screen.getByText(
        'Maya still has an open proposal at CloudPeak. Carry over is available once it’s closed: the client can decline it, or Balo staff can close the track from the project.'
      )
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Put back' })).toBeEnabled();
  });

  it.each([
    ['suspended', 'Maya’s login is suspended, so they can’t be put back here.'],
    ['unavailable', 'This departure kept Maya’s login, so there is nothing to put back here.'],
  ] as const)('shows no Put back button when it is %s, and says so', (putBack, note) => {
    renderWorkspace(makeDto({ putBack }));
    expect(screen.queryByRole('button', { name: 'Put back' })).not.toBeInTheDocument();
    expect(screen.getByText(new RegExp(note))).toBeInTheDocument();
  });

  it('leaves the Put back card out with no departure', () => {
    renderWorkspace(makeDto({ departure: null, putBack: 'unavailable' }));
    expect(screen.queryByRole('heading', { name: /put maya back/i })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Carry over' })).toBeInTheDocument();
  });

  it('is view-only without the capability: a lock note and no buttons', () => {
    renderWorkspace(makeDto(), false);

    expect(screen.queryByRole('button', { name: 'Carry over' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Put back' })).not.toBeInTheDocument();
    expect(
      screen.getByText(
        'You can see this profile but not move it. Carrying a profile over or putting someone back needs the Manage expert identity permission.'
      )
    ).toBeInTheDocument();
  });
});

describe('StaffExpertIdentityWorkspace: after a write', () => {
  it('moves to carried on a carry-over: status, toast, focus, and the nothing-more note', async () => {
    renderWorkspace();
    click('Carry over');
    click('stub-carried');

    const status = await screen.findByText(
      'Profile carried over. It now belongs to maya@gmail.com. Maya is on the Acme team.'
    );
    expect(status).toHaveFocus();
    expect(mockToastSuccess).toHaveBeenCalledWith('Profile carried over to maya@gmail.com');
    expect(
      screen.getByRole('heading', { level: 1, name: 'Maya Chen’s profile' })
    ).toBeInTheDocument();
    expect(screen.getByText(/^Carried over \d+ \w+ \d{4}$/)).toBeInTheDocument();
    expect(
      screen.getByText(/nothing more to do here\. Maya appears in search once the setup checklist/i)
    ).toBeInTheDocument();
    expect(
      screen.getByText('maya@gmail.com. maya@cloudpeak.io stays retired.')
    ).toBeInTheDocument();
    expect(screen.queryByTestId('carry-flow')).not.toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: /carry over to/i })).not.toBeInTheDocument();
  });

  it('moves to unfinished when step 2 failed: error toast, attention heading focused', async () => {
    renderWorkspace();
    click('Carry over');
    click('stub-unfinished');

    const heading = await screen.findByRole('heading', {
      name: 'Setting up where Maya works didn’t finish',
    });
    await waitFor(() => expect(heading).toHaveFocus());
    expect(mockToastError).toHaveBeenCalledWith(
      'The profile moved, but the last step didn’t finish'
    );
    expect(screen.getByText(/The profile moved to maya@gmail.com\./)).toBeInTheDocument();
    expect(screen.getByText(/Carried over, not finished/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Finish setting up' })).toBeInTheDocument();
  });

  it('announces a stale flow as an error status and closes the card', async () => {
    renderWorkspace();
    click('Carry over');
    click('stub-stale');

    expect(await screen.findByText('stale copy')).toHaveFocus();
    expect(screen.queryByTestId('carry-flow')).not.toBeInTheDocument();
    expect(screen.getByRole('heading', { name: /dormant profile/ })).toBeInTheDocument();
  });

  it('moves to restored on Put back, with the login working again', async () => {
    renderWorkspace();
    click('Put back');
    click('stub-restored');

    const status = await screen.findByText(
      'Maya Chen is back at CloudPeak. maya@cloudpeak.io can sign in again.'
    );
    expect(status).toHaveFocus();
    expect(mockToastSuccess).toHaveBeenCalledWith('Maya Chen is back at CloudPeak');
    expect(screen.getByText(/^Back at CloudPeak since/)).toBeInTheDocument();
    expect(screen.getByText('maya@cloudpeak.io, working again.')).toBeInTheDocument();
    expect(
      screen.getByText(/nothing more to do here\. Maya finishes the setup checklist/i)
    ).toBeInTheDocument();
  });

  it('closing a flow clears the open card without a status', () => {
    renderWorkspace();
    click('Carry over');
    click('stub-close');
    expect(screen.queryByTestId('carry-flow')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Carry over' })).toBeInTheDocument();
  });

  it.each([
    ['Carry over', 'stub-close'],
    ['Put back', 'stub-close-back'],
  ])('cancelling %s returns focus to its opener button', (opener, cancel) => {
    renderWorkspace();
    click(opener);
    click(cancel);
    expect(screen.getByRole('button', { name: opener })).toHaveFocus();
  });

  it('follows the refreshed server state after a stale refusal', async () => {
    const { rerender } = renderWorkspace();
    click('Carry over');
    click('stub-stale');
    await screen.findByText('stale copy');

    rerender(
      <StaffExpertIdentityWorkspace
        dto={makeDto({ state: 'settled', agencyDepartedAt: null, currentAgencyName: 'Acme' })}
        canAct
        permissionName={PERMISSION}
      />
    );

    expect(screen.queryByRole('heading', { name: /carry over to/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Put back' })).not.toBeInTheDocument();
    expect(screen.getByText(/nothing more to do here/i)).toBeInTheDocument();
    expect(
      screen.getByRole('heading', { level: 1, name: 'Maya Chen’s profile' })
    ).toBeInTheDocument();
  });

  it('keeps this page’s own write on screen until the server catches up', async () => {
    const { rerender } = renderWorkspace();
    click('Put back');
    click('stub-restored');
    await screen.findByText(/is back at CloudPeak/);

    rerender(
      <StaffExpertIdentityWorkspace
        dto={makeDto({ state: 'settled', agencyDepartedAt: null, currentAgencyName: 'CloudPeak' })}
        canAct
        permissionName={PERMISSION}
      />
    );

    expect(screen.getByText(/^Back at CloudPeak since/)).toBeInTheDocument();
  });
});

describe('StaffExpertIdentityWorkspace: unfinished (after a reload)', () => {
  it('shows the attention block, the account and the retired old login', () => {
    renderWorkspace(UNFINISHED);

    expect(
      screen.getByRole('heading', { level: 1, name: 'Maya Chen’s profile' })
    ).toBeInTheDocument();
    expect(screen.getByText('Carried over 6 Dec 2026, not finished')).toBeInTheDocument();
    expect(
      screen.getByRole('group', { name: 'Setting up where Maya works didn’t finish' })
    ).toBeInTheDocument();
    expect(
      screen.getByText('maya@gmail.com. maya@cloudpeak.io stays retired.')
    ).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: /carry over to/i })).not.toBeInTheDocument();
  });

  it('finishes setting up, then moves to carried with a success status', async () => {
    mockFinish.mockResolvedValue({ success: true, landing: { kind: 'solo' } });
    renderWorkspace(UNFINISHED);

    click('Finish setting up');

    expect(await screen.findByText('Set up finished. Maya works independently.')).toHaveFocus();
    expect(mockFinish).toHaveBeenCalledWith({ expertProfileId: UNFINISHED.expertProfileId });
    expect(mockToastSuccess).toHaveBeenCalledWith('Set up finished for Maya Chen');
    expect(mockRefresh).toHaveBeenCalled();
    expect(screen.queryByRole('button', { name: 'Finish setting up' })).not.toBeInTheDocument();
    expect(screen.getByText(/nothing more to do here/i)).toBeInTheDocument();
  });

  it('shows a failed finish inline and as a toast, and stays unfinished', async () => {
    mockFinish.mockResolvedValue({ success: false, error: 'Could not save.' });
    renderWorkspace(UNFINISHED);

    click('Finish setting up');

    expect(await screen.findByRole('alert')).toHaveTextContent('Could not save.');
    expect(mockToastError).toHaveBeenCalledWith('Could not save.');
    expect(screen.getByRole('button', { name: 'Finish setting up' })).toBeInTheDocument();
  });

  it('shows the stale copy for a profile that changed meanwhile', async () => {
    mockFinish.mockResolvedValue({
      success: false,
      error: 'This profile changed while you were here. Check it again before trying.',
      code: 'stale',
    });
    const { rerender } = renderWorkspace(UNFINISHED);

    click('Finish setting up');

    expect(await screen.findByText(/this profile changed/i)).toBeInTheDocument();
    expect(mockRefresh).toHaveBeenCalled();

    rerender(
      <StaffExpertIdentityWorkspace
        dto={makeDto({ state: 'settled', agencyDepartedAt: null, currentAgencyName: 'Acme' })}
        canAct
        permissionName={PERMISSION}
      />
    );
    expect(screen.queryByRole('button', { name: 'Finish setting up' })).not.toBeInTheDocument();
    expect(screen.queryByRole('group', { name: /didn’t finish/ })).not.toBeInTheDocument();
  });

  it('shows a note instead of the button for a profile this tool did not carry', () => {
    renderWorkspace({ ...UNFINISHED, finishable: false });

    expect(screen.queryByRole('button', { name: 'Finish setting up' })).not.toBeInTheDocument();
    expect(
      screen.getByText(
        'This profile has no agency, but it wasn’t carried over with this tool, so it can’t be finished here. Ask engineering to look at it.'
      )
    ).toBeInTheDocument();
  });

  it('reports a thrown finish to Sentry', async () => {
    mockFinish.mockRejectedValue(new Error('network'));
    renderWorkspace(UNFINISHED);

    click('Finish setting up');

    expect(await screen.findByRole('alert')).toHaveTextContent(/something went wrong/i);
    expect(mockCapture).toHaveBeenCalled();
  });

  it('shows the lock note and no Finish button without the capability', () => {
    renderWorkspace(UNFINISHED, false);
    expect(screen.queryByRole('button', { name: 'Finish setting up' })).not.toBeInTheDocument();
    expect(screen.getByText(/you can see this profile but not move it/i)).toBeInTheDocument();
  });

  it('leaves the date and old email out when there is no reattach row', () => {
    renderWorkspace(makeDto({ ...UNFINISHED, lastReattach: null }));
    expect(screen.getByText('Carried over, not finished')).toBeInTheDocument();
    expect(screen.getByText('maya@gmail.com.')).toBeInTheDocument();
  });
});

describe('StaffExpertIdentityWorkspace: settled', () => {
  const SETTLED = makeDto({
    state: 'settled',
    departure: null,
    currentAgencyName: 'Acme',
    putBack: 'unavailable',
    lastReattach: { at: '2026-12-06T00:00:00.000Z', fromEmail: 'maya@cloudpeak.io' },
  });

  it('shows the profile and the nothing-more note, with no cards and no lock note', () => {
    renderWorkspace(SETTLED, false);

    expect(screen.getByText('Carried over 6 Dec 2026')).toBeInTheDocument();
    expect(
      screen.getByText(
        'Nothing more to do here. The profile has an agency again, so Lookup no longer links to this page.'
      )
    ).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: /carry over to/i })).not.toBeInTheDocument();
    expect(screen.queryByText(/you can see this profile but not move it/i)).not.toBeInTheDocument();
  });

  it('has no accessibility violations', async () => {
    const { container } = renderWorkspace(SETTLED);
    expect(await axe(container)).toHaveNoViolations();
  });
});

describe('StaffExpertIdentityWorkspace: accessibility', () => {
  it('has no violations while dormant, and while unfinished', async () => {
    const dormant = renderWorkspace();
    expect(await axe(dormant.container)).toHaveNoViolations();
    dormant.unmount();
    const unfinished = renderWorkspace(UNFINISHED);
    expect(await axe(unfinished.container)).toHaveNoViolations();
  });
});
