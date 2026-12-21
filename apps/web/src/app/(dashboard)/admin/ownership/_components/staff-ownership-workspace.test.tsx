import { describe, it, expect, vi, beforeEach } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@/test/utils';
import { axe } from '@/test/axe';

const { mockRefresh, mockTransfer, mockAssign } = vi.hoisted(() => ({
  mockRefresh: vi.fn(),
  mockTransfer: vi.fn(),
  mockAssign: vi.fn(),
}));

vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: mockRefresh }) }));
vi.mock('../_actions/assign-party-owner', () => ({
  assignPartyOwnerAction: (...a: unknown[]) => mockAssign(...a),
}));
vi.mock('../_actions/transfer-party-ownership', () => ({
  transferPartyOwnershipAction: (...a: unknown[]) => mockTransfer(...a),
}));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock('@sentry/nextjs', () => ({ captureException: vi.fn() }));

import type { OwnershipMemberDto, OwnershipPartyDto } from '../_lib/ownership-types';
import { StaffOwnershipWorkspace } from './staff-ownership-workspace';

const COMPANY: OwnershipPartyDto = {
  partyType: 'company',
  partyId: 'p-1',
  name: 'Acme',
  isPersonal: false,
  memberCount: 3,
};
const AGENCY: OwnershipPartyDto = { ...COMPANY, partyType: 'agency', name: 'CloudPeak' };

const member = (overrides: Partial<OwnershipMemberDto>): OwnershipMemberDto => ({
  userId: 'u0',
  name: 'Someone',
  email: 'someone@acme.com',
  role: 'member',
  consults: true,
  applying: false,
  ...overrides,
});
const OWNER = member({ userId: 'u1', name: 'Dana Lee', email: 'dana@acme.com', role: 'owner' });
const ADMIN = member({ userId: 'u2', name: 'Sam Roe', email: 'sam@acme.com', role: 'admin' });
const MEMBER = member({ userId: 'u3', name: 'Priya Nair', email: 'priya@acme.com' });
const TEAM = [MEMBER, OWNER, ADMIN];
const PERMISSION = 'Transfer party ownership';

const renderWorkspace = (
  props: Partial<React.ComponentProps<typeof StaffOwnershipWorkspace>> = {}
) =>
  render(
    <StaffOwnershipWorkspace
      party={COMPANY}
      members={TEAM}
      canTransfer
      permissionName={PERMISSION}
      {...props}
    />
  );

beforeEach(() => vi.clearAllMocks());

describe('StaffOwnershipWorkspace', () => {
  it('renders the header, owner card and teammates ordered admin first, with Make owner on each', () => {
    renderWorkspace();

    expect(screen.getByRole('heading', { level: 1, name: 'Acme ownership' })).toBeInTheDocument();
    expect(screen.getByText('Company')).toBeInTheDocument();
    expect(screen.getByText('3 members')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /back to lookup/i })).toHaveAttribute(
      'href',
      '/admin/lookup'
    );
    expect(screen.getByRole('heading', { name: 'Owner' })).toBeInTheDocument();
    expect(
      screen.getByRole('heading', { name: 'Transfer ownership to a teammate' })
    ).toBeInTheDocument();
    expect(screen.getByText(/Dana becomes an admin/)).toBeInTheDocument();

    const buttons = screen.getAllByRole('button', { name: /^Make owner/ });
    expect(buttons.map((b) => b.textContent)).toEqual([
      'Make owner — Sam Roe',
      'Make owner — Priya Nair',
    ]);
  });

  it('labels an agency header', () => {
    renderWorkspace({ party: AGENCY });
    expect(screen.getByText('Agency')).toBeInTheDocument();
  });

  it('opens one confirmation at a time and closes it on Keep', () => {
    renderWorkspace();

    fireEvent.click(screen.getByRole('button', { name: 'Make owner — Priya Nair' }));
    expect(screen.getByRole('group', { name: 'Transfer ownership to Priya Nair' })).toBeVisible();
    expect(
      screen.queryByRole('button', { name: 'Make owner — Priya Nair' })
    ).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Make owner — Sam Roe' }));
    expect(screen.queryByRole('group', { name: 'Transfer ownership to Priya Nair' })).toBeNull();
    expect(screen.getByRole('group', { name: 'Transfer ownership to Sam Roe' })).toBeVisible();

    fireEvent.click(screen.getByRole('button', { name: 'Keep Dana as owner' }));
    expect(screen.queryByRole('group')).not.toBeInTheDocument();
    const sam = screen.getByRole('button', { name: 'Make owner — Sam Roe' });
    expect(sam).toBeInTheDocument();
    expect(sam).toHaveFocus();
  });

  it("returns focus to the chosen teammate's Make owner button on Keep", () => {
    renderWorkspace();

    fireEvent.click(screen.getByRole('button', { name: 'Make owner — Priya Nair' }));
    fireEvent.click(screen.getByRole('button', { name: 'Keep Dana as owner' }));

    expect(screen.getByRole('button', { name: 'Make owner — Priya Nair' })).toHaveFocus();
  });

  it('closes the panel and announces a stale result in the status line', async () => {
    mockTransfer.mockResolvedValue({
      success: false,
      error: 'The Acme team changed while you were here.',
      code: 'stale',
    });
    renderWorkspace();

    fireEvent.click(screen.getByRole('button', { name: 'Make owner — Priya Nair' }));
    fireEvent.change(screen.getByLabelText('Reason'), { target: { value: 'Asked by the CFO' } });
    fireEvent.click(screen.getByRole('button', { name: 'Transfer ownership' }));

    const status = await screen.findByText('The Acme team changed while you were here.');
    await waitFor(() => expect(status).toHaveFocus());
    expect(status.closest('[aria-live="polite"]')).not.toBeNull();
    expect(screen.queryByRole('group')).not.toBeInTheDocument();
    expect(mockRefresh).toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Make owner — Priya Nair' })).toBeEnabled();
  });

  it('announces success, focuses the status line and refreshes the page', async () => {
    mockTransfer.mockResolvedValue({
      success: true,
      message: 'Ownership transferred to Priya Nair',
      statusMessage: 'Ownership transferred. Priya Nair owns Acme, and Dana Lee is now an admin.',
    });
    renderWorkspace();

    fireEvent.click(screen.getByRole('button', { name: 'Make owner — Priya Nair' }));
    fireEvent.change(screen.getByLabelText('Reason'), { target: { value: 'Asked by the CFO' } });
    fireEvent.click(screen.getByRole('button', { name: 'Transfer ownership' }));

    const status = await screen.findByText(
      'Ownership transferred. Priya Nair owns Acme, and Dana Lee is now an admin.'
    );
    await waitFor(() => expect(status).toHaveFocus());
    expect(mockRefresh).toHaveBeenCalled();
    expect(screen.queryByRole('group')).not.toBeInTheDocument();
  });

  it('disables Make owner after a transfer until the team data changes', async () => {
    mockTransfer.mockResolvedValue({
      success: true,
      message: 'Ownership transferred to Priya Nair',
      statusMessage: 'Ownership transferred. Priya Nair owns Acme, and Dana Lee is now an admin.',
    });
    const { rerender } = renderWorkspace();

    fireEvent.click(screen.getByRole('button', { name: 'Make owner — Priya Nair' }));
    fireEvent.change(screen.getByLabelText('Reason'), { target: { value: 'Asked by the CFO' } });
    fireEvent.click(screen.getByRole('button', { name: 'Transfer ownership' }));

    await screen.findByText(/Ownership transferred\./);
    expect(screen.getByRole('button', { name: 'Make owner — Priya Nair' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Make owner — Sam Roe' })).toBeDisabled();

    const refreshed = [{ ...OWNER, role: 'admin' }, { ...MEMBER, role: 'owner' }, ADMIN];
    rerender(
      <StaffOwnershipWorkspace
        party={COMPANY}
        members={refreshed}
        canTransfer
        permissionName={PERMISSION}
      />
    );
    expect(screen.getByRole('button', { name: 'Make owner — Dana Lee' })).toBeEnabled();
    expect(screen.getByRole('button', { name: 'Make owner — Sam Roe' })).toBeEnabled();
  });

  it('is read-only without the transfer permission and names it', () => {
    renderWorkspace({ canTransfer: false });

    expect(screen.queryByRole('button', { name: /^make owner/i })).not.toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Teammates' })).toBeInTheDocument();
    expect(
      screen.getByText(
        'You can see who owns Acme but not change it. Transferring ownership needs the Transfer party ownership permission.'
      )
    ).toBeInTheDocument();
    expect(screen.getByText('Sam Roe')).toBeInTheDocument();
  });

  it('explains a personal workspace and offers no transfer', () => {
    renderWorkspace({
      party: { ...COMPANY, isPersonal: true, memberCount: 1 },
      members: [OWNER],
    });

    expect(screen.getByText('Personal workspace')).toBeInTheDocument();
    expect(screen.getByText('1 member')).toBeInTheDocument();
    expect(screen.getByText(/is a personal workspace, so it has one person/)).toBeInTheDocument();
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });

  it('explains a team of one for a company', () => {
    renderWorkspace({ members: [OWNER] });
    expect(
      screen.getByText(/Dana is the only person on the Acme team\. Ownership can only move/)
    ).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: /teammate/i })).not.toBeInTheDocument();
  });

  it('explains an agency of one', () => {
    renderWorkspace({ party: AGENCY, members: [OWNER] });
    expect(screen.getByText(/CloudPeak is an agency of one/)).toBeInTheDocument();
  });

  describe('a company with no owner on record', () => {
    const ownerless = [ADMIN, MEMBER];

    it('offers Make owner on every member and opens the assign panel', () => {
      renderWorkspace({ members: ownerless });

      expect(
        screen.getByText('No owner on record. Choose a teammate below to make owner.')
      ).toBeInTheDocument();
      expect(screen.getByText('This team has no owner on record.')).toBeInTheDocument();
      expect(
        screen.getByRole('heading', { name: 'Make a teammate the owner' })
      ).toBeInTheDocument();
      expect(
        screen.getByText(
          'Acme has no owner on record. Ownership can only go to someone already on the team.'
        )
      ).toBeInTheDocument();
      expect(
        screen.getAllByRole('button', { name: /^Make owner/ }).map((b) => b.textContent)
      ).toEqual(['Make owner — Sam Roe', 'Make owner — Priya Nair']);

      fireEvent.click(screen.getByRole('button', { name: 'Make owner — Priya Nair' }));
      expect(screen.getByRole('group', { name: 'Make Priya Nair the owner' })).toBeVisible();
      expect(screen.getByText('Make Priya Nair the owner of Acme?')).toBeInTheDocument();
    });

    it('is view-only without the permission and says what is needed', () => {
      renderWorkspace({ members: ownerless, canTransfer: false });

      expect(screen.queryByRole('button', { name: /^make owner/i })).not.toBeInTheDocument();
      expect(screen.getByRole('heading', { name: 'Teammates' })).toBeInTheDocument();
      expect(
        screen.getByText(
          'Acme has no owner on record. Making a teammate the owner needs the Transfer party ownership permission.'
        )
      ).toBeInTheDocument();
    });

    it('announces a committed assign and disables Make owner until the team refreshes', async () => {
      mockAssign.mockResolvedValue({
        success: true,
        message: 'Priya Nair is now the owner of Acme',
        statusMessage: 'Owner assigned. Priya Nair now owns Acme.',
      });
      const { rerender } = renderWorkspace({ members: ownerless });

      fireEvent.click(screen.getByRole('button', { name: 'Make owner — Priya Nair' }));
      fireEvent.change(screen.getByLabelText('Reason'), { target: { value: 'Asked by the CFO' } });
      fireEvent.click(screen.getByRole('button', { name: 'Make owner' }));

      const status = await screen.findByText('Owner assigned. Priya Nair now owns Acme.');
      await waitFor(() => expect(status).toHaveFocus());
      expect(mockAssign).toHaveBeenCalledWith({
        partyId: 'p-1',
        toUserId: 'u3',
        reason: 'Asked by the CFO',
      });
      expect(mockTransfer).not.toHaveBeenCalled();
      expect(screen.getByRole('button', { name: 'Make owner — Priya Nair' })).toBeDisabled();
      expect(screen.getByRole('button', { name: 'Make owner — Sam Roe' })).toBeDisabled();

      rerender(
        <StaffOwnershipWorkspace
          party={COMPANY}
          members={[ADMIN, { ...MEMBER, role: 'owner' }]}
          canTransfer
          permissionName={PERMISSION}
        />
      );
      expect(screen.getByRole('button', { name: 'Make owner — Sam Roe' })).toBeEnabled();
    });

    it('has no accessibility violations with the assign panel open', async () => {
      const { container } = renderWorkspace({ members: ownerless });
      fireEvent.click(screen.getByRole('button', { name: 'Make owner — Priya Nair' }));
      expect(await axe(container)).toHaveNoViolations();
    });
  });

  it('shows an agency with no owner as a note with no buttons', () => {
    renderWorkspace({ party: AGENCY, members: [ADMIN, MEMBER] });

    expect(
      screen.getByText(
        'CloudPeak has no owner on record. Assigning an owner is only available for companies.'
      )
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^make owner/i })).not.toBeInTheDocument();
  });

  it('shows the error state with a retry when the members read failed', () => {
    renderWorkspace({ members: null });

    expect(screen.getByText("We couldn't load Acme’s team")).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /try again/i }));
    expect(mockRefresh).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('heading', { name: /teammate/i })).not.toBeInTheDocument();
  });

  it('has no accessibility violations', async () => {
    const { container } = renderWorkspace();
    expect(await axe(container)).toHaveNoViolations();
  });
});
