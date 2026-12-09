import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { axe } from '@/test/axe';
import type { ResolvedJoinRequestRow } from '@balo/db';
import { ResolvedDisclosure } from './resolved-disclosure';

const RESOLVED: ResolvedJoinRequestRow[] = [
  {
    id: 'h1',
    status: 'approved',
    resolvedAt: new Date('2020-07-02T00:00:00Z'),
    requester: { firstName: 'Chris', lastName: 'Vale', email: 'chris@northwind.com' },
    resolver: { firstName: 'Jordan', lastName: 'Ellis' },
  },
  {
    id: 'h2',
    status: 'declined',
    resolvedAt: null,
    requester: { firstName: null, lastName: null, email: 'dana@northwind.com' },
    resolver: null,
  },
];

describe('ResolvedDisclosure', () => {
  it('renders nothing when there is no history', () => {
    const { container } = render(<ResolvedDisclosure resolved={[]} />);
    expect(container).toBeEmptyDOMElement();
  });

  it('is labelled "Resolved requests (N)" and toggles the history', async () => {
    const user = userEvent.setup();
    render(<ResolvedDisclosure resolved={RESOLVED} />);

    const toggle = screen.getByRole('button', { name: 'Resolved requests (2)' });
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    // The panel is always rendered (so `aria-controls` never dangles) and toggled via `hidden`.
    expect(screen.getByText(/approved by jordan ellis/i)).not.toBeVisible();

    await user.click(toggle);

    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByText(/approved by jordan ellis/i)).toBeVisible();
  });

  it('renders the resolved date as a <time> after the attribution, and omits it when unresolved', () => {
    render(<ResolvedDisclosure resolved={RESOLVED} />);
    expect(screen.getByText('2 Jul')).toHaveAttribute('datetime', '2020-07-02T00:00:00.000Z');
    expect(screen.getAllByRole('time', { hidden: true })).toHaveLength(1);
  });

  it('falls back to the email and a bare verb when names and dates are missing', () => {
    render(<ResolvedDisclosure resolved={RESOLVED} />);
    expect(screen.getAllByText('dana@northwind.com', { exact: false })).toHaveLength(2);
    expect(screen.getByText('Declined')).toBeInTheDocument();
  });

  it('has no accessibility violations', async () => {
    const { container } = render(<ResolvedDisclosure resolved={RESOLVED} />);
    expect(await axe(container)).toHaveNoViolations();
  });

  it('keeps a 44px touch target on the toggle', () => {
    render(<ResolvedDisclosure resolved={RESOLVED} />);
    expect(screen.getByRole('button', { name: 'Resolved requests (2)' })).toHaveClass('min-h-11');
  });
});
