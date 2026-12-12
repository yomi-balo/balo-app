import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import type { AwaitingWorkItemView } from '@/lib/team-members/types';
import { NeedsAnExpertBand } from './needs-an-expert-band';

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
    kind: 'proposal',
    title: 'Retainer scope',
    clientName: 'Fabrikam',
    href: '/proposals/w-3',
    fromName: 'Dana',
  },
];

describe('NeedsAnExpertBand', () => {
  it('renders nothing when there is no work', () => {
    const { container } = render(<NeedsAnExpertBand items={[]} />);
    expect(container).toBeEmptyDOMElement();
  });

  it('shows the title and the explanation', () => {
    render(<NeedsAnExpertBand items={ITEMS} />);
    expect(screen.getByRole('region', { name: 'Needs an expert' })).toBeInTheDocument();
    expect(
      screen.getByText(
        'You and the other admins can host and manage this work in the meantime. Time can only be logged once an expert takes over.'
      )
    ).toBeInTheDocument();
  });

  it('lists each item with its kind, client and former expert', () => {
    render(<NeedsAnExpertBand items={ITEMS} />);
    expect(screen.getAllByRole('listitem')).toHaveLength(3);
    expect(screen.getByText('Data cloud migration')).toBeInTheDocument();
    expect(screen.getByText('Project for Northwind')).toBeInTheDocument();
    expect(screen.getByText('Case for Contoso')).toBeInTheDocument();
    expect(screen.getByText('Proposal for Fabrikam')).toBeInTheDocument();
    expect(screen.getByText('Was Sam’s')).toBeInTheDocument();
    expect(screen.getAllByText('Was Dana’s')).toHaveLength(2);
  });

  it('links Open to each item and offers no Assign', () => {
    render(<NeedsAnExpertBand items={ITEMS} />);
    expect(screen.getByRole('link', { name: 'Open Flow audit' })).toHaveAttribute(
      'href',
      '/engagements/w-2'
    );
    expect(screen.getAllByRole('link')).toHaveLength(3);
    expect(screen.queryByText(/Assign/)).not.toBeInTheDocument();
  });
});
