import { describe, it, expect, vi, beforeEach } from 'vitest';

const mocks = vi.hoisted(() => ({
  listWaiting: vi.fn(),
  evaluate: vi.fn(),
  toView: vi.fn(),
}));

vi.mock('@balo/db', () => ({
  partyInvitesRepository: { listWaitingCompanyInvitesForEmail: mocks.listWaiting },
}));
vi.mock('./evaluate-invite', () => ({ evaluateInvite: mocks.evaluate }));
vi.mock('./accept-view', () => ({ toInvitedCompanyView: mocks.toView }));

import { resolveInvitedCompanyForSession } from './invited-company';

const USER_ID = '11111111-1111-4111-8111-111111111111';
const NEWEST_ID = '33333333-3333-4333-8333-333333333333';
const OLDER_ID = '44444444-4444-4444-8444-444444444444';
const VIEW = {
  inviteId: NEWEST_ID,
  companyName: 'Northwind',
  inviterName: 'Riley Chen',
  teammateCount: 3,
  expiresAt: '2027-01-01T00:00:00.000Z',
};

beforeEach(() => {
  vi.clearAllMocks();
  mocks.listWaiting.mockResolvedValue([{ id: NEWEST_ID }]);
  mocks.evaluate.mockResolvedValue({ state: 'ready' });
  mocks.toView.mockResolvedValue(VIEW);
});

describe('resolveInvitedCompanyForSession', () => {
  it('looks the invites up by the lower-cased address and returns the view for a ready invite', async () => {
    expect(await resolveInvitedCompanyForSession(USER_ID, 'Dana@Northwind.com')).toEqual(VIEW);
    expect(mocks.listWaiting).toHaveBeenCalledWith('dana@northwind.com');
    expect(mocks.evaluate).toHaveBeenCalledWith(USER_ID, NEWEST_ID);
  });

  it('is null with no waiting invite, and evaluates nothing', async () => {
    mocks.listWaiting.mockResolvedValue([]);

    expect(await resolveInvitedCompanyForSession(USER_ID, 'dana@northwind.com')).toBeNull();
    expect(mocks.evaluate).not.toHaveBeenCalled();
  });

  it.each(['closed', 'other', 'unverified', 'already', 'expired'])(
    'is null when the evaluation is %s',
    async (state) => {
      mocks.evaluate.mockResolvedValue({ state });

      expect(await resolveInvitedCompanyForSession(USER_ID, 'dana@northwind.com')).toBeNull();
      expect(mocks.toView).not.toHaveBeenCalled();
    }
  );

  it('skips a closed newest invite and returns the older one that is ready', async () => {
    const olderEvaluation = { state: 'ready', invite: { id: OLDER_ID } };
    mocks.listWaiting.mockResolvedValue([{ id: NEWEST_ID }, { id: OLDER_ID }]);
    mocks.evaluate.mockImplementation(async (_userId: string, inviteId: string) =>
      inviteId === NEWEST_ID ? { state: 'closed' } : olderEvaluation
    );

    expect(await resolveInvitedCompanyForSession(USER_ID, 'dana@northwind.com')).toEqual(VIEW);
    expect(mocks.toView).toHaveBeenCalledWith(olderEvaluation);
  });

  it('prefers the newest invite when more than one is ready', async () => {
    const newestEvaluation = { state: 'ready', invite: { id: NEWEST_ID } };
    mocks.listWaiting.mockResolvedValue([{ id: NEWEST_ID }, { id: OLDER_ID }]);
    mocks.evaluate.mockImplementation(async (_userId: string, inviteId: string) =>
      inviteId === NEWEST_ID ? newestEvaluation : { state: 'ready', invite: { id: OLDER_ID } }
    );

    await resolveInvitedCompanyForSession(USER_ID, 'dana@northwind.com');

    expect(mocks.toView).toHaveBeenCalledWith(newestEvaluation);
  });
});
