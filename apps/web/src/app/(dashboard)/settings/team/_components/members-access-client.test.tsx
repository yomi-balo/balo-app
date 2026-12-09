import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { axe } from '@/test/axe';
import type { PartyDomainForSettings } from '@balo/db';
import type { TeamMembersDto } from '@/lib/team-members/types';

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock('@/lib/actions/team-members/change-member-role', () => ({ changeMemberRole: vi.fn() }));
vi.mock('@sentry/nextjs', () => ({ captureException: vi.fn() }));
vi.mock('../_actions/set-join-mode', () => ({ setCompanyJoinMode: vi.fn() }));
vi.mock('../_actions/approve-join-request', () => ({ approveJoinRequest: vi.fn() }));
vi.mock('../_actions/decline-join-request', () => ({ declineJoinRequest: vi.fn() }));

import {
  MembersAccessClient,
  type MembersAccessDto,
  type MembersAdminDto,
} from './members-access-client';

const JOINED = new Date('2026-07-03T12:00:00.000Z');

const DOMAIN: PartyDomainForSettings = {
  id: 'd1',
  domain: 'northwind.com',
  createdAt: new Date('2020-01-01T00:00:00Z'),
  attribution: { kind: 'signup', name: 'Jordan Ellis' },
};

const MANAGER_TEAM: TeamMembersDto = {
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

function makeAdmin(over: Partial<MembersAdminDto> = {}): MembersAdminDto {
  return {
    domains: [DOMAIN],
    mode: 'request',
    lastChangedByName: 'Jordan Ellis',
    lastChangedAt: new Date('2020-07-03T00:00:00Z'),
    pending: [],
    resolved: [],
    ...over,
  };
}

function makeDto(over: Partial<MembersAccessDto> = {}): MembersAccessDto {
  return {
    companyId: '22222222-2222-4222-8222-222222222222',
    companyName: 'Northwind',
    team: MANAGER_TEAM,
    admin: makeAdmin(),
    ...over,
  };
}

function memberDto(): MembersAccessDto {
  return makeDto({
    team: { ...MANAGER_TEAM, viewer: { userId: 'bo', capabilities: [] }, joinMode: null },
    admin: null,
  });
}

describe('MembersAccessClient — manager', () => {
  it('renders the header chip, then Members, Domains and Join mode (no Join requests card)', () => {
    render(<MembersAccessClient dto={makeDto()} />);

    expect(screen.getByRole('heading', { name: /members & access/i })).toBeInTheDocument();
    expect(screen.getByText(/northwind · company workspace/i)).toBeInTheDocument();
    expect(screen.getByText(/admin · manage members/i)).toBeInTheDocument();

    const headings = screen.getAllByRole('heading', { level: 2 }).map((h) => h.textContent);
    expect(headings.slice(0, 3)).toEqual(['Members', 'Domains', 'Join mode']);
    expect(screen.queryByRole('heading', { name: 'Join requests' })).not.toBeInTheDocument();

    expect(screen.getByText('northwind.com', { selector: 'span, div, p' })).toBeInTheDocument();
    expect(screen.getByRole('radiogroup', { name: /join mode/i })).toBeInTheDocument();
  });

  it('shows the support invitation for a company with no domains and keeps the other sections', () => {
    render(<MembersAccessClient dto={makeDto({ admin: makeAdmin({ domains: [] }) })} />);

    expect(screen.getByRole('heading', { name: 'Domains' })).toBeInTheDocument();
    expect(
      screen.getByText(/Want teammates with your work email to join automatically\?/)
    ).toBeInTheDocument();
    expect(screen.getByRole('radiogroup', { name: /join mode/i })).toBeInTheDocument();
  });

  it('shows the Domains error state when the domains read failed', () => {
    render(<MembersAccessClient dto={makeDto({ admin: makeAdmin({ domains: null }) })} />);

    expect(screen.getByRole('alert')).toHaveTextContent(/couldn't load your domains/i);
    expect(screen.getByRole('radiogroup', { name: /join mode/i })).toBeInTheDocument();
  });

  it('has no accessibility violations', async () => {
    const { container } = render(<MembersAccessClient dto={makeDto()} />);
    expect(await axe(container)).toHaveNoViolations();
  });
});

describe('MembersAccessClient — plain member (admin: null)', () => {
  it('shows only the read-only Members list with the "Ask" footer', () => {
    render(<MembersAccessClient dto={memberDto()} />);

    expect(screen.getByRole('heading', { name: /members & access/i })).toBeInTheDocument();
    expect(screen.getByText('Jordan Ellis')).toBeInTheDocument();
    expect(screen.getByText(/Owners and admins manage the team\./)).toBeInTheDocument();
    expect(screen.getByText(/Need a change\? Ask Jordan Ellis\./)).toBeInTheDocument();
  });

  it('renders no Domains, Join mode, waiting band, resolved history or manager chip', () => {
    render(<MembersAccessClient dto={memberDto()} />);

    expect(screen.queryByRole('heading', { name: 'Domains' })).not.toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Join mode' })).not.toBeInTheDocument();
    expect(screen.queryByRole('radiogroup')).not.toBeInTheDocument();
    expect(screen.queryByText('Waiting to join')).not.toBeInTheDocument();
    expect(screen.queryByText(/resolved requests/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/admin · manage members/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/manage members permission/i)).not.toBeInTheDocument();
  });

  it('has no accessibility violations', async () => {
    const { container } = render(<MembersAccessClient dto={memberDto()} />);
    expect(await axe(container)).toHaveNoViolations();
  });
});
