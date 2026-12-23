import { describe, it, expect, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import { axe } from '@/test/axe';
import type { InviteComposerData } from '@/lib/team-members/types';
import { RequestSentStep } from './request-sent-step';

vi.mock('@/lib/actions/team-members/send-party-invites', () => ({
  sendPartyInvites: vi.fn(),
}));
vi.mock('sonner', () => ({ toast: { success: vi.fn() } }));
vi.mock('@sentry/nextjs', () => ({ captureException: vi.fn() }));

const INVITES: InviteComposerData = {
  partyId: 'co-1',
  partyName: 'Northwind',
  joinMode: 'request',
  domains: ['northwind.example'],
  members: [],
  waitingEmails: [],
};

const SOURCE_CASE = { id: 'case-1', title: 'Flow audit', productIds: [], files: [] };

function renderStep(
  overrides: Partial<React.ComponentProps<typeof RequestSentStep>> = {}
): ReturnType<typeof render> {
  return render(
    <RequestSentStep
      routing="match"
      expertFirstName={undefined}
      invites={null}
      onInvitesSent={vi.fn()}
      {...overrides}
    />
  );
}

describe('RequestSentStep', () => {
  it('tells a matched client Balo has the brief, with the first step done and the second current', () => {
    renderStep();
    expect(screen.getByText('Your brief is with Balo')).toBeInTheDocument();
    expect(screen.getByText("Great start. We'll take it from here.")).toBeInTheDocument();
    const list = screen.getByRole('list', { name: 'What happens next' });
    const [first, second, third] = within(list).getAllByRole('listitem');
    expect(first).toHaveTextContent('Brief sent');
    expect(first).toHaveTextContent('Done');
    expect(second).toHaveTextContent('Balo is reviewing your brief');
    expect(second).toHaveAttribute('aria-current', 'step');
    expect(third).toHaveTextContent('Meet your matched expert');
    expect(third).toHaveTextContent('Usually within one business day');
  });

  it('names the expert on a direct send, with no mention of Balo', () => {
    renderStep({ routing: 'direct', expertFirstName: 'Priya' });
    expect(screen.getByText('Your brief is with Priya')).toBeInTheDocument();
    expect(screen.getByText('Priya is reviewing your brief')).toBeInTheDocument();
    expect(screen.getByText('Get your proposal')).toBeInTheDocument();
    expect(screen.queryByText(/Balo/)).not.toBeInTheDocument();
    expect(screen.queryByText(/business day/)).not.toBeInTheDocument();
  });

  it('falls back to the match copy on a direct send without an expert name', () => {
    renderStep({ routing: 'direct', expertFirstName: undefined });
    expect(screen.getByText('Your brief is with Balo')).toBeInTheDocument();
  });

  it('focuses the banner on mount', () => {
    renderStep();
    expect(screen.getByRole('group', { name: 'Your brief is with Balo' })).toHaveFocus();
  });

  it('omits the invite card when the viewer cannot invite', () => {
    renderStep({ invites: null });
    expect(
      screen.queryByRole('heading', { name: 'Invite colleagues to follow this project' })
    ).not.toBeInTheDocument();
  });

  it('shows the invite card with the party name and a composer when data is present', () => {
    renderStep({ invites: INVITES });
    const card = screen.getByRole('region', { name: 'Invite colleagues to follow this project' });
    expect(
      within(card).getByText('Once they join Northwind on Balo, they can open this project too.')
    ).toBeInTheDocument();
    expect(within(card).getByRole('textbox')).toBeInTheDocument();
  });

  it('links to the source case when there is one', () => {
    renderStep({ sourceCase: SOURCE_CASE });
    expect(screen.getByRole('link', { name: /Linked to case: Flow audit/ })).toHaveAttribute(
      'href',
      '/cases/case-1'
    );
  });

  it('has no case link without a source case', () => {
    renderStep();
    expect(screen.queryByRole('link')).not.toBeInTheDocument();
  });

  it('keeps the banner and card flat: no gradient, no shadow', () => {
    renderStep({ invites: INVITES });
    const banner = screen.getByRole('group', { name: 'Your brief is with Balo' });
    const card = screen.getByRole('region', { name: 'Invite colleagues to follow this project' });
    for (const element of [banner, card]) {
      expect(element.className).not.toMatch(/gradient/);
      expect(element.className).not.toMatch(/shadow/);
    }
  });

  it('has no accessibility violations', async () => {
    const { container } = renderStep({ invites: INVITES, sourceCase: SOURCE_CASE });
    expect(await axe(container)).toHaveNoViolations();
  });
});
