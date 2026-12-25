import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@/test/utils';
import { axe } from '@/test/axe';
import userEvent from '@testing-library/user-event';

const { mockSet, mockRefresh, mockToastSuccess } = vi.hoisted(() => ({
  mockSet: vi.fn(),
  mockRefresh: vi.fn(),
  mockToastSuccess: vi.fn(),
}));

vi.mock('../_actions/set-company-delivered-to-australia', () => ({
  setCompanyDeliveredToAustraliaAction: (...a: unknown[]) => mockSet(...a),
}));
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: mockRefresh }) }));
vi.mock('sonner', () => ({
  toast: { success: (...a: unknown[]) => mockToastSuccess(...a), error: vi.fn() },
}));
vi.mock('@sentry/nextjs', () => ({ captureException: vi.fn() }));

import { CompanyTeamInAustraliaSection } from './company-team-in-australia-section';

const LABEL = 'Work is delivered to a team in Australia';
const PROPS = {
  companyId: 'co-1',
  deliveredToAustralia: false,
  setAtIso: null,
  canManage: true,
};
const toggle = (): HTMLElement => screen.getByRole('switch', { name: LABEL });

beforeEach(() => vi.clearAllMocks());

describe('CompanyTeamInAustraliaSection', () => {
  it('shows an off switch with no change date and no note', () => {
    render(<CompanyTeamInAustraliaSection {...PROPS} />);

    expect(toggle()).not.toBeChecked();
    expect(toggle()).toBeEnabled();
    expect(screen.getByText(/only affects overseas clients\./i)).toBeInTheDocument();
    expect(screen.queryByText(/last changed/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/Approve kickoff and start delivery/i)).not.toBeInTheDocument();
  });

  it('reflects a saved flag with the day it changed in Melbourne', () => {
    render(
      <CompanyTeamInAustraliaSection
        {...PROPS}
        deliveredToAustralia
        setAtIso="2026-11-03T20:00:00.000Z"
      />
    );

    expect(toggle()).toBeChecked();
    expect(screen.getByText(/last changed .*4 November 2026/i)).toBeInTheDocument();
  });

  it('is disabled, with a note, without the capability', () => {
    render(<CompanyTeamInAustraliaSection {...PROPS} canManage={false} />);

    expect(toggle()).toBeDisabled();
    expect(
      screen.getByText(
        'You can see this but not change it. Changing it needs “Approve kickoff and start delivery on any request” access.'
      )
    ).toBeInTheDocument();
  });

  it('opens the panel on toggle and submits the next value with the reason', async () => {
    mockSet.mockResolvedValue({ success: true, message: 'Set.' });
    render(<CompanyTeamInAustraliaSection {...PROPS} />);

    await userEvent.click(toggle());
    expect(screen.getByRole('group', { name: 'Apply GST: team in Australia' })).toBeInTheDocument();
    expect(toggle()).toBeDisabled();
    expect(toggle()).not.toBeChecked();

    await userEvent.type(screen.getByRole('textbox'), 'All work is for Sydney.');
    await userEvent.click(screen.getByRole('button', { name: 'Apply GST' }));

    await waitFor(() =>
      expect(mockSet).toHaveBeenCalledWith({
        companyId: 'co-1',
        deliveredToAustralia: true,
        reason: 'All work is for Sydney.',
      })
    );
    await waitFor(() => expect(mockToastSuccess).toHaveBeenCalledWith('Set.'));
    expect(mockRefresh).toHaveBeenCalled();
    expect(toggle()).toBeChecked();
    await waitFor(() => expect(toggle()).toHaveFocus());
  });

  it('follows the props again once they refresh after a save', async () => {
    mockSet.mockResolvedValue({ success: true, message: 'Set.' });
    const { rerender } = render(<CompanyTeamInAustraliaSection {...PROPS} />);
    await userEvent.click(toggle());
    await userEvent.type(screen.getByRole('textbox'), 'All work is for Sydney.');
    await userEvent.click(screen.getByRole('button', { name: 'Apply GST' }));
    await waitFor(() => expect(toggle()).toBeChecked());

    rerender(<CompanyTeamInAustraliaSection {...PROPS} deliveredToAustralia />);
    expect(toggle()).toBeChecked();
    rerender(<CompanyTeamInAustraliaSection {...PROPS} />);
    expect(toggle()).not.toBeChecked();
  });

  it('offers removal when the flag is on, and Cancel writes nothing', async () => {
    render(<CompanyTeamInAustraliaSection {...PROPS} deliveredToAustralia />);

    await userEvent.click(toggle());
    expect(screen.getByRole('group', { name: 'Remove: team in Australia' })).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));

    expect(screen.queryByRole('group')).not.toBeInTheDocument();
    expect(toggle()).toBeChecked();
    await waitFor(() => expect(toggle()).toHaveFocus());
    expect(mockSet).not.toHaveBeenCalled();
  });

  it('has no accessibility violations', async () => {
    const { container } = render(<CompanyTeamInAustraliaSection {...PROPS} />);
    expect(await axe(container)).toHaveNoViolations();
  });
});
