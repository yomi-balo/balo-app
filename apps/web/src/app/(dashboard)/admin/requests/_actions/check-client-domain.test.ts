import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('server-only', () => ({}));

const { mockRequire, mockLoad, mockCanRaise, mockTrack } = vi.hoisted(() => ({
  mockRequire: vi.fn(),
  mockLoad: vi.fn(),
  mockCanRaise: vi.fn(),
  mockTrack: vi.fn(),
}));
vi.mock('./_shared/require-client-provisioner', () => ({
  requireClientProvisioner: () => mockRequire(),
}));
vi.mock('@/lib/client-setup/load-domain-check', () => ({
  loadClientSetupDomainCheck: (...a: unknown[]) => mockLoad(...a),
}));
vi.mock('@/lib/authz/raise-request-for-company', () => ({
  canRaiseRequestForCompany: (...a: unknown[]) => mockCanRaise(...a),
}));
vi.mock('@/lib/analytics/server', () => ({
  trackServerAndFlush: (...a: unknown[]) => mockTrack(...a),
  CLIENT_SETUP_SERVER_EVENTS: {
    COMPLETED: 'client_setup_completed',
    BLOCKED_EXISTING_COMPANY: 'client_setup_blocked_existing_company',
  },
}));

import { log } from '@/lib/logging';
import { checkClientSetupDomainAction } from './check-client-domain';

const USER = { id: 'staff-1' };
const ON_BALO = {
  state: 'on_balo',
  domain: 'acme.com',
  partyType: 'agency',
  partyName: 'Acme',
  memberCount: 2,
  lookupHref: '/admin/lookup?q=Acme',
};
const UNCLAIMED = {
  state: 'unclaimed',
  domain: 'acme.com',
  companyId: 'co-1',
  companyName: 'Acme',
  contact: null,
};

beforeEach(() => {
  vi.clearAllMocks();
  mockRequire.mockResolvedValue({ ok: true, user: USER });
  mockLoad.mockResolvedValue({ state: 'new', domain: 'acme.com' });
  mockCanRaise.mockResolvedValue(true);
});

describe('checkClientSetupDomainAction', () => {
  it('denies before parsing or reading anything', async () => {
    mockRequire.mockResolvedValue({ ok: false, error: 'no' });
    expect(await checkClientSetupDomainAction({ email: 'nope' })).toEqual({
      ok: false,
      reason: 'denied',
    });
    expect(mockLoad).not.toHaveBeenCalled();
  });

  it('rejects a malformed email', async () => {
    expect(await checkClientSetupDomainAction({ email: 'nope' })).toEqual({
      ok: false,
      reason: 'invalid_email',
    });
    expect(mockLoad).not.toHaveBeenCalled();
  });

  it('rejects an address the loader cannot classify', async () => {
    mockLoad.mockResolvedValue(null);
    expect(await checkClientSetupDomainAction({ email: 'a@b.co' })).toEqual({
      ok: false,
      reason: 'invalid_email',
    });
  });

  it('returns the check, lowercasing the email, and tracks nothing for a new domain', async () => {
    expect(await checkClientSetupDomainAction({ email: ' Dana@ACME.com ' })).toEqual({
      ok: true,
      check: { state: 'new', domain: 'acme.com' },
    });
    expect(mockLoad).toHaveBeenCalledWith('dana@acme.com');
    expect(mockTrack).not.toHaveBeenCalled();
  });

  it('fires the blocked event once for on_balo', async () => {
    mockLoad.mockResolvedValue(ON_BALO);
    const result = await checkClientSetupDomainAction({ email: 'dana@acme.com' });
    expect(result).toEqual({ ok: true, check: ON_BALO });
    expect(mockTrack).toHaveBeenCalledTimes(1);
    expect(mockTrack).toHaveBeenCalledWith('client_setup_blocked_existing_company', {
      party_type: 'agency',
      distinct_id: 'staff-1',
    });
  });

  it('keeps unclaimed when the company can still be raised for', async () => {
    mockLoad.mockResolvedValue(UNCLAIMED);
    const result = await checkClientSetupDomainAction({ email: 'dana@acme.com' });
    expect(result).toEqual({ ok: true, check: UNCLAIMED });
    expect(mockCanRaise).toHaveBeenCalledWith(USER, 'co-1');
  });

  it('demotes unclaimed to on_balo when the company can no longer be raised for', async () => {
    mockLoad.mockResolvedValue(UNCLAIMED);
    mockCanRaise.mockResolvedValue(false);
    const result = await checkClientSetupDomainAction({ email: 'dana@acme.com' });
    expect(result).toMatchObject({ ok: true, check: { state: 'on_balo', partyType: 'company' } });
    expect(mockTrack).toHaveBeenCalledWith(
      'client_setup_blocked_existing_company',
      expect.objectContaining({ party_type: 'company' })
    );
  });

  it('logs and reports failed when the read throws', async () => {
    mockLoad.mockRejectedValue(new Error('db down'));
    expect(await checkClientSetupDomainAction({ email: 'dana@acme.com' })).toEqual({
      ok: false,
      reason: 'failed',
    });
    expect(log.error).toHaveBeenCalledWith(
      'Client setup domain check failed',
      expect.objectContaining({ actorUserId: 'staff-1', error: 'db down' })
    );
  });
});
