import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('server-only', () => ({}));

const { mockPublish, mockEmitRestored, mockRevalidate, mockLog } = vi.hoisted(() => ({
  mockPublish: vi.fn(),
  mockEmitRestored: vi.fn(),
  mockRevalidate: vi.fn(),
  mockLog: { info: vi.fn(), error: vi.fn(), warn: vi.fn() },
}));

vi.mock('next/cache', () => ({ revalidatePath: (...a: unknown[]) => mockRevalidate(...a) }));
vi.mock('@/lib/logging', () => ({ log: mockLog }));
vi.mock('@/lib/notifications/publish', () => ({
  publishNotificationEvent: (...a: unknown[]) => mockPublish(...a),
}));
vi.mock('@/lib/analytics/expert-identity', () => ({
  emitAgencyMembershipRestored: (...a: unknown[]) => mockEmitRestored(...a),
}));

import {
  afterReattach,
  afterRestore,
  revalidateExpertIdentity,
  type ReattachChange,
  type RestoreChange,
} from './after-expert-identity-change';

const reattach: ReattachChange = {
  actorUserId: 'staff-1',
  expertProfileId: 'profile-1',
  auditEventId: 'audit-1',
  toUserId: 'new-user',
};
const restore = (overrides: Partial<RestoreChange> = {}): RestoreChange => ({
  actorUserId: 'staff-1',
  expertProfileId: 'profile-1',
  auditEventId: 'audit-2',
  agencyId: 'agency-1',
  agencyName: 'CloudPeak',
  userId: 'user-1',
  memberName: 'Maya Chen',
  approved: true,
  departedAt: new Date('2026-12-02T00:00:00.000Z'),
  ...overrides,
});

beforeEach(() => {
  vi.clearAllMocks();
  mockPublish.mockResolvedValue(undefined);
});

describe('revalidateExpertIdentity', () => {
  it('refreshes the page and Lookup', () => {
    revalidateExpertIdentity('profile-1');
    expect(mockRevalidate).toHaveBeenCalledWith('/admin/expert-identity/profile-1');
    expect(mockRevalidate).toHaveBeenCalledWith('/admin/lookup');
  });
});

describe('afterReattach', () => {
  it('logs, publishes with the audit id as correlationId, and revalidates', () => {
    afterReattach(reattach);

    expect(mockLog.info).toHaveBeenCalledWith('Expert profile reattached by staff', {
      expertProfileId: 'profile-1',
      auditEventId: 'audit-1',
      actorUserId: 'staff-1',
    });
    expect(mockPublish).toHaveBeenCalledWith('expert.profile_reattached', {
      correlationId: 'audit-1',
      userId: 'new-user',
      expertProfileId: 'profile-1',
    });
    expect(mockRevalidate).toHaveBeenCalledWith('/admin/expert-identity/profile-1');
    expect(mockEmitRestored).not.toHaveBeenCalled();
  });

  it('logs a step that throws and still runs the rest', () => {
    mockPublish.mockImplementationOnce(() => {
      throw new Error('queue down');
    });

    expect(() => afterReattach(reattach)).not.toThrow();

    expect(mockLog.error).toHaveBeenCalledWith(
      'A post-commit step failed after a staff carry-over',
      expect.objectContaining({ step: 'publish', error: 'queue down' })
    );
    expect(mockRevalidate).toHaveBeenCalled();
  });
});

describe('afterRestore', () => {
  it('logs, emits analytics, publishes the restored payload and revalidates', () => {
    afterRestore(restore());

    expect(mockLog.info).toHaveBeenCalledWith('Agency membership restored by staff', {
      expertProfileId: 'profile-1',
      auditEventId: 'audit-2',
      actorUserId: 'staff-1',
    });
    expect(mockEmitRestored).toHaveBeenCalledWith({
      departedAt: new Date('2026-12-02T00:00:00.000Z'),
      actorUserId: 'staff-1',
    });
    expect(mockPublish).toHaveBeenCalledWith('party.member_restored', {
      correlationId: 'audit-2',
      partyType: 'agency',
      partyId: 'agency-1',
      partyName: 'CloudPeak',
      userId: 'user-1',
      memberName: 'Maya Chen',
      approved: true,
    });
    expect(mockRevalidate).toHaveBeenCalledWith('/admin/lookup');
  });

  it('publishes approved: false for a profile that was never approved', () => {
    afterRestore(restore({ approved: false }));
    expect(mockPublish).toHaveBeenCalledWith(
      'party.member_restored',
      expect.objectContaining({ approved: false })
    );
  });

  it('names an unnamed person with the neutral fallback', () => {
    afterRestore(restore({ memberName: null }));
    expect(mockPublish).toHaveBeenCalledWith(
      'party.member_restored',
      expect.objectContaining({ memberName: 'A teammate' })
    );
  });

  it('logs a step that throws and still runs the rest', () => {
    mockEmitRestored.mockImplementationOnce(() => {
      throw new Error('posthog down');
    });

    expect(() => afterRestore(restore())).not.toThrow();

    expect(mockLog.error).toHaveBeenCalledWith(
      'A post-commit step failed after a staff Put back',
      expect.objectContaining({ step: 'analytics', error: 'posthog down' })
    );
    expect(mockPublish).toHaveBeenCalled();
    expect(mockRevalidate).toHaveBeenCalled();
  });
});
