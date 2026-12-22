import { describe, it, expect, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { AwaitingWorkItemView, HandoverCandidateView } from '@/lib/team-members/types';
import { NeedsAnExpertBand } from './needs-an-expert-band';

const CANDIDATES: HandoverCandidateView[] = [
  {
    userId: 'sam',
    name: 'Sam Okafor',
    isViewer: true,
    standing: { kind: 'rated', rating: 4.8, reviewCount: 12 },
  },
  { userId: 'ana', name: 'Ana Ruiz', isViewer: false, standing: { kind: 'new' } },
];

function band(over: Partial<React.ComponentProps<typeof NeedsAnExpertBand>> = {}) {
  const onAssign = vi.fn();
  const view = render(
    <NeedsAnExpertBand
      items={ITEMS}
      candidates={CANDIDATES}
      activeCounts={{ sam: 2 }}
      clientRates={{ sam: 1250, ana: 1000 }}
      isBusy={false}
      onAssign={onAssign}
      {...over}
    />
  );
  return { onAssign, ...view };
}

const ITEMS: AwaitingWorkItemView[] = [
  {
    id: 'w-1',
    kind: 'project',
    title: 'Data cloud migration',
    clientName: 'Northwind',
    href: '/engagements/w-1',
    fromName: 'Dana',
    clientRatePerMinuteMinor: null,
  },
  {
    id: 'w-2',
    kind: 'case',
    title: 'Flow audit',
    clientName: 'Contoso',
    href: '/engagements/w-2',
    fromName: 'Sam',
    clientRatePerMinuteMinor: 1000,
  },
  {
    id: 'w-3',
    kind: 'project',
    title: 'Retainer scope',
    clientName: 'Fabrikam',
    href: '/engagements/w-3',
    fromName: 'Dana',
    clientRatePerMinuteMinor: null,
  },
];

describe('NeedsAnExpertBand', () => {
  it('renders nothing when there is no work', () => {
    const { container } = band({ items: [] });
    expect(container).toBeEmptyDOMElement();
  });

  it('shows the title and the explanation', () => {
    band();
    expect(screen.getByRole('region', { name: 'Needs an expert' })).toBeInTheDocument();
    expect(
      screen.getByText(
        'You and the other admins can host and manage this work in the meantime. Time can only be logged once an expert takes over.'
      )
    ).toBeInTheDocument();
  });

  it('lists each item with its kind, client and former expert', () => {
    band();
    expect(screen.getAllByRole('listitem')).toHaveLength(3);
    expect(screen.getByText('Data cloud migration')).toBeInTheDocument();
    expect(screen.getByText('Project for Northwind')).toBeInTheDocument();
    expect(screen.getByText('Case for Contoso')).toBeInTheDocument();
    expect(screen.getByText('Project for Fabrikam')).toBeInTheDocument();
    expect(screen.getByText('Was Sam’s')).toBeInTheDocument();
    expect(screen.getAllByText('Was Dana’s')).toHaveLength(2);
  });

  it('links Open to each item', () => {
    band();
    expect(screen.getByRole('link', { name: 'Open Flow audit' })).toHaveAttribute(
      'href',
      '/engagements/w-2'
    );
    expect(screen.getAllByRole('link')).toHaveLength(3);
  });

  it('offers an Assign menu on each row, named for its work', () => {
    band();
    expect(screen.getAllByRole('button', { name: /^Assign / })).toHaveLength(3);
    expect(screen.getByRole('button', { name: 'Assign Flow audit' })).toBeInTheDocument();
  });

  it('hands the row and the chosen teammate to onAssign', async () => {
    const user = userEvent.setup();
    const { onAssign } = band();

    await user.click(screen.getByRole('button', { name: 'Assign Flow audit' }));
    await user.click(screen.getByRole('menuitem', { name: /Ana Ruiz/ }));
    expect(onAssign).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: 'Hand over' }));

    expect(onAssign).toHaveBeenCalledWith(ITEMS[1], CANDIDATES[1]);
  });

  it('asks before handing over, naming the work, the teammate and who will be told', async () => {
    const user = userEvent.setup();
    band();

    await user.click(screen.getByRole('button', { name: 'Assign Data cloud migration' }));
    await user.click(screen.getByRole('menuitem', { name: /Ana Ruiz/ }));

    const confirm = screen.getByRole('group', { name: 'Hand Data cloud migration to Ana Ruiz' });
    expect(within(confirm).getByText('Hand Data cloud migration to Ana Ruiz?')).toBeInTheDocument();
    expect(within(confirm).getByText('Northwind will be told.')).toBeInTheDocument();
    expect(within(confirm).getByRole('button', { name: 'Hand over' })).toBeInTheDocument();
  });

  it('saves nothing on Cancel, closes the confirm and returns focus to the trigger', async () => {
    const user = userEvent.setup();
    const { onAssign } = band();

    await user.click(screen.getByRole('button', { name: 'Assign Flow audit' }));
    await user.click(screen.getByRole('menuitem', { name: /Ana Ruiz/ }));
    await user.click(screen.getByRole('button', { name: 'Cancel' }));

    expect(onAssign).not.toHaveBeenCalled();
    expect(screen.queryByRole('group', { name: /^Hand / })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Assign Flow audit' })).toHaveFocus();
  });

  it('treats Escape as Cancel', async () => {
    const user = userEvent.setup();
    const { onAssign } = band();

    await user.click(screen.getByRole('button', { name: 'Assign Flow audit' }));
    await user.click(screen.getByRole('menuitem', { name: /Ana Ruiz/ }));
    await user.keyboard('{Escape}');

    expect(onAssign).not.toHaveBeenCalled();
    expect(screen.queryByRole('group', { name: /^Hand / })).not.toBeInTheDocument();
  });

  it('hands over exactly once on Hand over and closes the confirm', async () => {
    const user = userEvent.setup();
    const { onAssign } = band();

    await user.click(screen.getByRole('button', { name: 'Assign Flow audit' }));
    await user.click(screen.getByRole('menuitem', { name: /Ana Ruiz/ }));
    await user.click(screen.getByRole('button', { name: 'Hand over' }));

    expect(onAssign).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('group', { name: /^Hand / })).not.toBeInTheDocument();
  });

  it('shows each case candidate’s client rate after their standing line', async () => {
    const user = userEvent.setup();
    band();

    await user.click(screen.getByRole('button', { name: 'Assign Flow audit' }));

    expect(screen.getByText('4.8 from 12 reviews, 2 active · A$12.50/min')).toBeInTheDocument();
    expect(screen.getByText('New to Balo · A$10.00/min')).toBeInTheDocument();
  });

  it('leaves a teammate with no client rate out of a case menu, but not a project menu', async () => {
    const user = userEvent.setup();
    band({ clientRates: { sam: 1250 } });

    await user.click(screen.getByRole('button', { name: 'Assign Flow audit' }));
    expect(screen.queryByRole('menuitem', { name: /Ana Ruiz/ })).not.toBeInTheDocument();
    expect(screen.getByRole('menuitem', { name: /Sam Okafor/ })).toBeInTheDocument();
    await user.keyboard('{Escape}');

    await user.click(screen.getByRole('button', { name: 'Assign Data cloud migration' }));
    expect(screen.getByRole('menuitem', { name: /Ana Ruiz/ })).toBeInTheDocument();
  });

  it('explains that a rate is needed when no teammate on a case has one', async () => {
    const user = userEvent.setup();
    band({ clientRates: {} });

    await user.click(screen.getByRole('button', { name: 'Assign Flow audit' }));

    expect(
      screen.getByRole('menuitem', {
        name: 'Ask a teammate to set their rate in their expert settings',
      })
    ).toBeInTheDocument();
  });

  it('shows no rate on a project row, in the menu or the confirm', async () => {
    const user = userEvent.setup();
    band();

    await user.click(screen.getByRole('button', { name: 'Assign Data cloud migration' }));
    expect(screen.queryByText(/\/min/)).not.toBeInTheDocument();
    await user.click(screen.getByRole('menuitem', { name: /Sam Okafor/ }));

    expect(screen.queryByText(/’s rate is/)).not.toBeInTheDocument();
  });

  it('tells the client the new rate and the former one on a case when they differ', async () => {
    const user = userEvent.setup();
    band();

    await user.click(screen.getByRole('button', { name: 'Assign Flow audit' }));
    await user.click(screen.getByRole('menuitem', { name: /Sam Okafor/ }));

    expect(
      screen.getByText(
        /Sam’s rate is A\$12\.50\/min from the next consultation \(was A\$10\.00\/min\)\./
      )
    ).toBeInTheDocument();
  });

  it('leaves the former rate out when it is the same or unknown', async () => {
    const user = userEvent.setup();
    const { rerender } = band();

    await user.click(screen.getByRole('button', { name: 'Assign Flow audit' }));
    await user.click(screen.getByRole('menuitem', { name: /Ana Ruiz/ }));
    expect(
      screen.getByText(/Ana’s rate is A\$10\.00\/min from the next consultation\./)
    ).toBeInTheDocument();
    expect(screen.queryByText(/was A/)).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Cancel' }));

    const unknown = ITEMS.map((item) => ({ ...item, clientRatePerMinuteMinor: null }));
    rerender(
      <NeedsAnExpertBand
        items={unknown}
        candidates={CANDIDATES}
        activeCounts={{}}
        clientRates={{ sam: 1250, ana: 1000 }}
        isBusy={false}
        onAssign={vi.fn()}
      />
    );
    await user.click(screen.getByRole('button', { name: 'Assign Flow audit' }));
    await user.click(screen.getByRole('menuitem', { name: /Sam Okafor/ }));
    expect(screen.queryByText(/was A/)).not.toBeInTheDocument();
  });

  it('disables Hand over while another handover is in flight', async () => {
    const user = userEvent.setup();
    const { rerender } = band();

    await user.click(screen.getByRole('button', { name: 'Assign Flow audit' }));
    await user.click(screen.getByRole('menuitem', { name: /Ana Ruiz/ }));
    rerender(
      <NeedsAnExpertBand
        items={ITEMS}
        candidates={CANDIDATES}
        activeCounts={{}}
        clientRates={{ sam: 1250, ana: 1000 }}
        isBusy
        onAssign={vi.fn()}
      />
    );

    expect(screen.getByRole('button', { name: 'Hand over' })).toBeDisabled();
    expect(screen.getByText('Waiting for the other handover to finish…')).toBeInTheDocument();
  });

  it('keeps focus on the trigger when Escape closes a reopened menu', async () => {
    const user = userEvent.setup();
    band();

    await user.click(screen.getByRole('button', { name: 'Assign Flow audit' }));
    await user.click(screen.getByRole('menuitem', { name: /Ana Ruiz/ }));
    await user.click(screen.getByRole('button', { name: 'Assign Flow audit' }));
    await user.keyboard('{Escape}');

    expect(screen.getByRole('button', { name: 'Assign Flow audit' })).toHaveFocus();
  });

  it('puts focus on Cancel after choosing a teammate', async () => {
    const user = userEvent.setup();
    band();

    await user.click(screen.getByRole('button', { name: 'Assign Flow audit' }));
    await user.click(screen.getByRole('menuitem', { name: /Ana Ruiz/ }));

    expect(screen.getByRole('button', { name: 'Cancel' })).toHaveFocus();
  });

  it('disables every Assign trigger while a handover is in flight', () => {
    band({ isBusy: true });
    for (const trigger of screen.getAllByRole('button', { name: /^Assign / })) {
      expect(trigger).toBeDisabled();
    }
  });

  describe('a proposal row', () => {
    const PROPOSAL: AwaitingWorkItemView = {
      id: 'p-1',
      kind: 'proposal',
      title: 'Billing rebuild',
      clientName: 'Fabrikam',
      href: null,
      fromName: 'Dana Cole',
      clientRatePerMinuteMinor: null,
    };

    it('has no Open link and labels the row as a proposal', () => {
      band({ items: [PROPOSAL] });

      expect(screen.getByText('Proposal for Fabrikam')).toBeInTheDocument();
      expect(screen.queryByRole('link', { name: 'Open Billing rebuild' })).not.toBeInTheDocument();
    });

    it('uses the proposal intro when every item is a proposal', () => {
      band({ items: [PROPOSAL] });

      expect(
        screen.getByText(
          'Hand each proposal to a teammate. We’ll copy it across and tell the client.'
        )
      ).toBeInTheDocument();
      expect(screen.queryByText(/host and manage this work/)).not.toBeInTheDocument();
    });

    it('keeps the general intro when a proposal is listed with other work', () => {
      band({ items: [PROPOSAL, ...ITEMS] });

      expect(screen.getByText(/host and manage this work in the meantime/)).toBeInTheDocument();
    });

    it('offers every candidate, with no rate filter', async () => {
      const user = userEvent.setup();
      band({ items: [PROPOSAL], clientRates: {} });

      await user.click(screen.getByRole('button', { name: 'Assign Billing rebuild' }));

      expect(await screen.findByRole('menuitem', { name: /Sam Okafor/ })).toBeInTheDocument();
      expect(screen.getByRole('menuitem', { name: /Ana Ruiz/ })).toBeInTheDocument();
    });

    it('shows the proposal confirm line and hands over on confirm', async () => {
      const user = userEvent.setup();
      const { onAssign } = band({ items: [PROPOSAL] });

      await user.click(screen.getByRole('button', { name: 'Assign Billing rebuild' }));
      await user.click(await screen.findByRole('menuitem', { name: /Ana Ruiz/ }));

      expect(
        screen.getByText(
          'We’ll copy Dana Cole’s proposal to Ana Ruiz and let Fabrikam know. Fabrikam keeps the earlier conversation to read, and Ana Ruiz starts a fresh one. If Fabrikam had a call booked with Dana Cole, we’ll cancel it so they can book Ana Ruiz instead. Any link already shared to the proposal stops working.'
        )
      ).toBeInTheDocument();
      expect(
        screen.getByRole('group', {
          name: 'Hand Dana Cole’s proposal for Billing rebuild to Ana Ruiz',
        })
      ).toBeInTheDocument();
      expect(
        screen.getByText('Hand Dana Cole’s proposal for Billing rebuild to Ana Ruiz?')
      ).toBeInTheDocument();
      await user.click(screen.getByRole('button', { name: 'Hand over' }));
      expect(onAssign).toHaveBeenCalledWith(PROPOSAL, CANDIDATES[1]);
    });
  });
});
