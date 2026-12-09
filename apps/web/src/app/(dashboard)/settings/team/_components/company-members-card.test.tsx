import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { PendingJoinRequestRow, ResolvedJoinRequestRow } from '@balo/db';
import type { TeamMembersDto } from '@/lib/team-members/types';

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock('@/lib/actions/team-members/change-member-role', () => ({ changeMemberRole: vi.fn() }));
vi.mock('@sentry/nextjs', () => ({ captureException: vi.fn() }));
vi.mock('../_actions/approve-join-request', () => ({ approveJoinRequest: vi.fn() }));
vi.mock('../_actions/decline-join-request', () => ({ declineJoinRequest: vi.fn() }));

import { CompanyMembersCard } from './company-members-card';
import type { MembersAdminDto } from './members-access-client';
import { approveJoinRequest } from '../_actions/approve-join-request';

const approveMock = vi.mocked(approveJoinRequest);

const JOINED = new Date('2026-07-03T12:00:00.000Z');

const TEAM: TeamMembersDto = {
  party: 'company',
  partyId: '22222222-2222-4222-8222-222222222222',
  partyName: 'Northwind',
  primaryDomain: 'northwind.com',
  joinMode: 'request',
  viewer: { userId: 'jordan', capabilities: ['manage_members', 'manage_org'] },
  members: [
    {
      userId: 'jordan',
      name: 'Jordan Ellis',
      email: 'jordan@northwind.com',
      avatarUrl: null,
      role: 'owner',
      origin: { kind: 'founded', at: JOINED },
      expert: null,
    },
    {
      userId: 'bo',
      name: 'Bo Kim',
      email: 'bo@northwind.com',
      avatarUrl: null,
      role: 'member',
      origin: { kind: 'joined', at: JOINED },
      expert: null,
    },
  ],
};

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

const RESOLVED: ResolvedJoinRequestRow[] = [
  {
    id: 'h1',
    status: 'approved',
    resolvedAt: new Date('2020-07-02T00:00:00Z'),
    requester: { firstName: 'Chris', lastName: 'Vale', email: 'chris@northwind.com' },
    resolver: { firstName: 'Jordan', lastName: 'Ellis' },
  },
];

function admin(over: Partial<MembersAdminDto> = {}): MembersAdminDto {
  return {
    domains: [],
    mode: 'request',
    lastChangedByName: null,
    lastChangedAt: null,
    pending: PENDING,
    resolved: RESOLVED,
    ...over,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe('CompanyMembersCard', () => {
  it('shows the member list with no band, pill or history for a non-manager (admin: null)', () => {
    render(
      <CompanyMembersCard
        team={{ ...TEAM, viewer: { userId: 'bo', capabilities: [] }, joinMode: null }}
        admin={null}
      />
    );

    expect(screen.getByRole('heading', { name: 'Members' })).toBeInTheDocument();
    expect(screen.getByText('Jordan Ellis')).toBeInTheDocument();
    expect(screen.queryByText('Waiting to join')).not.toBeInTheDocument();
    expect(screen.queryByText(/waiting$/)).not.toBeInTheDocument();
    expect(screen.queryByText(/resolved requests/i)).not.toBeInTheDocument();
  });

  it('shows the waiting pill, band and resolved disclosure for a manager', () => {
    render(<CompanyMembersCard team={TEAM} admin={admin()} />);

    expect(screen.getByText('2 waiting')).toBeInTheDocument();
    expect(screen.getByText('Waiting to join')).toBeInTheDocument();
    expect(screen.getByText('priya@northwind.com')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Resolved requests (1)' })).toBeInTheDocument();
  });

  it('omits the pill and band when nobody is waiting', () => {
    render(<CompanyMembersCard team={TEAM} admin={admin({ pending: [] })} />);

    expect(screen.queryByText(/waiting$/)).not.toBeInTheDocument();
    expect(screen.queryByText('Waiting to join')).not.toBeInTheDocument();
  });

  it('decrements the pill as a request is approved optimistically', async () => {
    approveMock.mockResolvedValue({ success: true });
    const user = userEvent.setup();
    render(<CompanyMembersCard team={TEAM} admin={admin()} />);

    await user.click(screen.getAllByRole('button', { name: /approve/i })[0] as HTMLElement);

    await waitFor(() => expect(approveMock).toHaveBeenCalledWith({ requestId: 'r1' }));
    expect(screen.getByText('1 waiting')).toBeInTheDocument();
    expect(screen.queryByText('priya@northwind.com')).not.toBeInTheDocument();
  });

  it('keeps the count when an approval fails and the row is restored', async () => {
    approveMock.mockResolvedValue({ success: false, error: 'Nothing changed; try again.' });
    const user = userEvent.setup();
    render(<CompanyMembersCard team={TEAM} admin={admin()} />);

    await user.click(screen.getAllByRole('button', { name: /approve/i })[0] as HTMLElement);

    await waitFor(() => expect(screen.getByRole('alert')).toBeInTheDocument());
    expect(screen.getByText('2 waiting')).toBeInTheDocument();
    expect(screen.getByText('priya@northwind.com')).toBeInTheDocument();
  });
});
