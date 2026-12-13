import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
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
  },
  {
    id: 'w-2',
    kind: 'case',
    title: 'Flow audit',
    clientName: 'Contoso',
    href: '/engagements/w-2',
    fromName: 'Sam',
  },
  {
    id: 'w-3',
    kind: 'project',
    title: 'Retainer scope',
    clientName: 'Fabrikam',
    href: '/engagements/w-3',
    fromName: 'Dana',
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

    expect(onAssign).toHaveBeenCalledWith(ITEMS[1], CANDIDATES[1]);
  });

  it('disables every Assign trigger while a handover is in flight', () => {
    band({ isBusy: true });
    for (const trigger of screen.getAllByRole('button', { name: /^Assign / })) {
      expect(trigger).toBeDisabled();
    }
  });
});
