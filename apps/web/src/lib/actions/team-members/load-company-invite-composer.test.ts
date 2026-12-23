import { describe, it, expect, vi, beforeEach } from 'vitest';
import { log } from '@/lib/logging';

const mocks = vi.hoisted(() => ({
  requireUser: vi.fn(),
  hasCapability: vi.fn(),
  loadTeamInvites: vi.fn(),
  loadTeamMembers: vi.fn(),
  findById: vi.fn(),
}));

vi.mock('@balo/db', () => ({ companiesRepository: { findById: mocks.findById } }));
vi.mock('@/lib/auth/session', () => ({ requireOnboardedUser: () => mocks.requireUser() }));
vi.mock('@/lib/authz', () => ({
  CAPABILITIES: { MANAGE_MEMBERS: 'manage_members' },
  hasCapability: (...a: unknown[]) => mocks.hasCapability(...a),
}));
vi.mock('@/lib/team-members/load-team-invites', () => ({
  loadTeamInvites: (...a: unknown[]) => mocks.loadTeamInvites(...a),
}));
vi.mock('@/lib/team-members/load-team-members', () => ({
  loadTeamMembers: (...a: unknown[]) => mocks.loadTeamMembers(...a),
}));

import { loadCompanyInviteComposer } from './load-company-invite-composer';

const COMPANY_ID = 'company-1';

function expectNothingRead(): void {
  expect(mocks.loadTeamInvites).not.toHaveBeenCalled();
  expect(mocks.findById).not.toHaveBeenCalled();
  expect(mocks.loadTeamMembers).not.toHaveBeenCalled();
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.requireUser.mockResolvedValue({ id: 'user-1', companyId: COMPANY_ID });
  mocks.hasCapability.mockResolvedValue(true);
  mocks.loadTeamInvites.mockResolvedValue({
    domains: ['northwind.com'],
    waiting: [
      { id: 'i-1', email: 'casey@northwind.com', invitedByName: 'Riley', sentAt: new Date() },
    ],
  });
  mocks.findById.mockResolvedValue({
    id: COMPANY_ID,
    name: 'Northwind',
    domainJoinMode: 'request',
  });
  mocks.loadTeamMembers.mockResolvedValue([
    { userId: 'u-1', email: 'riley@northwind.com', name: 'Riley Chen', role: 'owner' },
  ]);
});

describe('loadCompanyInviteComposer', () => {
  it('returns everything the composer needs, taking the company from the session', async () => {
    expect(await loadCompanyInviteComposer()).toEqual({
      partyId: COMPANY_ID,
      partyName: 'Northwind',
      joinMode: 'request',
      domains: ['northwind.com'],
      members: [{ email: 'riley@northwind.com', name: 'Riley Chen' }],
      waitingEmails: ['casey@northwind.com'],
    });
    expect(mocks.hasCapability).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'user-1' }),
      'manage_members',
      { companyId: COMPANY_ID }
    );
    expect(mocks.loadTeamInvites).toHaveBeenCalledWith('company', COMPANY_ID, true);
    expect(mocks.loadTeamMembers).toHaveBeenCalledWith('company', COMPANY_ID);
  });

  it('returns null without reading anything when the caller cannot manage members', async () => {
    mocks.hasCapability.mockResolvedValue(false);
    expect(await loadCompanyInviteComposer()).toBeNull();
    expectNothingRead();
  });

  it('returns null for a signed-out or not-onboarded caller', async () => {
    mocks.requireUser.mockRejectedValue(new Error('Unauthorized'));
    expect(await loadCompanyInviteComposer()).toBeNull();
    expect(mocks.hasCapability).not.toHaveBeenCalled();
    expectNothingRead();
  });

  it('returns null when the company may not invite', async () => {
    mocks.loadTeamInvites.mockResolvedValue(null);
    expect(await loadCompanyInviteComposer()).toBeNull();
  });

  it('returns null when the company row is missing', async () => {
    mocks.findById.mockResolvedValue(undefined);
    expect(await loadCompanyInviteComposer()).toBeNull();
  });

  it('drops the already-member hint when the members read fails, and a failed waiting read', async () => {
    mocks.loadTeamMembers.mockResolvedValue(null);
    mocks.loadTeamInvites.mockResolvedValue({ domains: ['northwind.com'], waiting: null });
    const data = await loadCompanyInviteComposer();
    expect(data?.members).toEqual([]);
    expect(data?.waitingEmails).toEqual([]);
  });

  it('logs and returns null when a read throws', async () => {
    mocks.findById.mockRejectedValue(new Error('db down'));
    expect(await loadCompanyInviteComposer()).toBeNull();
    expect(log.error).toHaveBeenCalledWith(
      'Failed to load invite composer data',
      expect.objectContaining({ companyId: COMPANY_ID, error: 'db down' })
    );
  });

  it('logs and returns null when the capability check throws', async () => {
    mocks.hasCapability.mockRejectedValue(new Error('boom'));
    expect(await loadCompanyInviteComposer()).toBeNull();
    expect(log.error).toHaveBeenCalled();
  });
});
