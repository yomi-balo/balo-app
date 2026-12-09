import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { axe } from '@/test/axe';
import type { PendingJoinRequestRow } from '@balo/db';
import { WaitingToJoinBand } from './waiting-to-join-band';
import type { JoinRequestQueue } from './use-join-request-queue';

const PENDING: PendingJoinRequestRow[] = [
  {
    id: 'r1',
    createdAt: new Date('2020-07-07T00:00:00Z'),
    requester: { id: 'u1', firstName: 'Priya', lastName: 'Anand', email: 'priya@northwind.com' },
  },
  {
    id: 'r2',
    createdAt: new Date('2020-07-08T00:00:00Z'),
    requester: { id: 'u2', firstName: 'Marco', lastName: 'Reyes', email: 'marco@northwind.io' },
  },
];

function makeQueue(over: Partial<JoinRequestQueue> = {}): JoinRequestQueue {
  return {
    visible: PENDING,
    errorIds: new Set(),
    busyIds: new Set(),
    onApprove: vi.fn(),
    onDecline: vi.fn(),
    ...over,
  };
}

describe('WaitingToJoinBand', () => {
  it('renders nothing when no one is waiting', () => {
    const { container } = render(
      <WaitingToJoinBand mode="request" queue={makeQueue({ visible: [] })} />
    );
    expect(container).toBeEmptyDOMElement();
  });

  it('lists each waiting request under a "Waiting to join" title', () => {
    render(<WaitingToJoinBand mode="request" queue={makeQueue()} />);
    expect(screen.getByText('Waiting to join')).toBeInTheDocument();
    expect(screen.getByText('priya@northwind.com')).toBeInTheDocument();
    expect(screen.getByText('marco@northwind.io')).toBeInTheDocument();
    expect(screen.queryByText(/join mode is set to/i)).not.toBeInTheDocument();
    expect(screen.getByText('7 Jul')).toHaveAttribute('datetime', '2020-07-07T00:00:00.000Z');
    expect(screen.getByText('8 Jul')).toHaveAttribute('datetime', '2020-07-08T00:00:00.000Z');
  });

  it('routes Approve and Decline to the queue handlers with the request id', async () => {
    const queue = makeQueue();
    const user = userEvent.setup();
    render(<WaitingToJoinBand mode="request" queue={queue} />);

    await user.click(screen.getAllByRole('button', { name: /approve/i })[0] as HTMLElement);
    await user.click(screen.getAllByRole('button', { name: /decline/i })[1] as HTMLElement);

    expect(queue.onApprove).toHaveBeenCalledWith('r1');
    expect(queue.onDecline).toHaveBeenCalledWith('r2');
  });

  it('shows the inline still-waiting banner for a rolled-back row', () => {
    render(<WaitingToJoinBand mode="request" queue={makeQueue({ errorIds: new Set(['r1']) })} />);
    expect(screen.getByRole('alert')).toHaveTextContent(/priya is still waiting/i);
  });

  it('disables a busy row’s buttons', () => {
    render(<WaitingToJoinBand mode="request" queue={makeQueue({ busyIds: new Set(['r1']) })} />);
    expect(screen.getAllByRole('button', { name: /approve/i })[0]).toBeDisabled();
    expect(screen.getAllByRole('button', { name: /approve/i })[1]).toBeEnabled();
  });

  it.each([
    ['auto', 'Automatic'],
    ['off', 'Off'],
  ] as const)('shows the mode InfoNote when the mode is %s', (mode, label) => {
    render(<WaitingToJoinBand mode={mode} queue={makeQueue()} />);
    expect(screen.getByText(/join mode is set to/i)).toBeInTheDocument();
    expect(screen.getByText(label)).toBeInTheDocument();
  });

  it('has no accessibility violations', async () => {
    const { container } = render(<WaitingToJoinBand mode="auto" queue={makeQueue()} />);
    expect(await axe(container)).toHaveNoViolations();
  });
});
