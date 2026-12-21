import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('server-only', () => ({}));

const { mockPublish, mockEmit, mockEmitAssigned, mockRevalidate, mockLog } = vi.hoisted(() => ({
  mockPublish: vi.fn(),
  mockEmit: vi.fn(),
  mockEmitAssigned: vi.fn(),
  mockRevalidate: vi.fn(),
  mockLog: { info: vi.fn(), error: vi.fn(), warn: vi.fn() },
}));

vi.mock('next/cache', () => ({ revalidatePath: (...a: unknown[]) => mockRevalidate(...a) }));
vi.mock('@/lib/logging', () => ({ log: mockLog }));
vi.mock('@/lib/notifications/publish', () => ({
  publishNotificationEvent: (...a: unknown[]) => mockPublish(...a),
}));
vi.mock('@/lib/analytics/party-members', () => ({
  emitPartyOwnershipTransferred: (...a: unknown[]) => mockEmit(...a),
  emitPartyOwnerAssigned: (...a: unknown[]) => mockEmitAssigned(...a),
}));

import {
  afterOwnerAssignment,
  afterOwnershipTransfer,
  type OwnerAssignment,
  type OwnershipChange,
} from './after-ownership-transfer';

const change = (overrides: Partial<OwnershipChange> = {}): OwnershipChange => ({
  actorUserId: 'staff-1',
  partyType: 'company',
  partyId: 'party-1',
  partyName: 'Northwind',
  auditEventId: 'audit-1',
  memberCount: 4,
  fromUserId: 'from-1',
  toUserId: 'to-1',
  fromName: 'Dana Lee',
  toName: 'Sam',
  targetPreviousRole: 'admin',
  ...overrides,
});

beforeEach(() => {
  vi.clearAllMocks();
  mockPublish.mockResolvedValue(undefined);
});

describe('afterOwnershipTransfer', () => {
  it('logs, emits analytics, publishes the payload and revalidates the company paths', () => {
    afterOwnershipTransfer(change());

    expect(mockLog.info).toHaveBeenCalledWith('Party ownership transferred by staff', {
      partyType: 'company',
      partyId: 'party-1',
      auditEventId: 'audit-1',
      actorUserId: 'staff-1',
    });
    expect(mockEmit).toHaveBeenCalledWith('company', 4, 'staff-1');
    expect(mockPublish).toHaveBeenCalledWith('party.ownership_transferred', {
      correlationId: 'audit-1',
      partyType: 'company',
      partyId: 'party-1',
      partyName: 'Northwind',
      userId: 'to-1',
      previousOwnerUserId: 'from-1',
      newOwnerName: 'Sam',
      previousOwnerName: 'Dana Lee',
      newOwnerWasAdmin: true,
    });
    expect(mockRevalidate).toHaveBeenCalledWith('/admin/ownership/company/party-1');
    expect(mockRevalidate).toHaveBeenCalledWith('/settings/team');
  });

  it('revalidates the expert settings path for an agency and falls back for missing names', () => {
    afterOwnershipTransfer(
      change({ partyType: 'agency', fromName: null, toName: null, targetPreviousRole: 'expert' })
    );

    expect(mockRevalidate).toHaveBeenCalledWith('/admin/ownership/agency/party-1');
    expect(mockRevalidate).toHaveBeenCalledWith('/expert/settings');
    expect(mockPublish).toHaveBeenCalledWith(
      'party.ownership_transferred',
      expect.objectContaining({
        newOwnerName: 'A teammate',
        previousOwnerName: 'A teammate',
        newOwnerWasAdmin: false,
      })
    );
  });

  it('truncates an over-long party name to the publish bound', () => {
    afterOwnershipTransfer(change({ partyName: 'N'.repeat(300) }));

    const payload = mockPublish.mock.calls[0]?.[1] as { partyName: string };
    expect(payload.partyName).toHaveLength(200);
  });

  it('never throws: a failing step is logged and the later steps still run', () => {
    mockEmit.mockImplementationOnce(() => {
      throw new Error('posthog down');
    });

    expect(() => afterOwnershipTransfer(change())).not.toThrow();

    expect(mockLog.error).toHaveBeenCalledWith(
      'A post-commit step failed after a staff ownership transfer',
      expect.objectContaining({ step: 'analytics', error: 'posthog down' })
    );
    expect(mockPublish).toHaveBeenCalled();
    expect(mockRevalidate).toHaveBeenCalled();
  });

  it('swallows a rejected publish', async () => {
    mockPublish.mockRejectedValue(new Error('queue down'));

    expect(() => afterOwnershipTransfer(change())).not.toThrow();
    await Promise.resolve();
    expect(mockLog.error).not.toHaveBeenCalled();
  });
});

const assignment = (overrides: Partial<OwnerAssignment> = {}): OwnerAssignment => ({
  actorUserId: 'staff-1',
  partyId: 'party-1',
  partyName: 'Northwind',
  auditEventId: 'audit-1',
  memberCount: 4,
  toUserId: 'to-1',
  toName: 'Sam',
  targetPreviousRole: 'admin',
  downgradedOwnerInviteCount: 2,
  ...overrides,
});

describe('afterOwnerAssignment', () => {
  it('logs, emits analytics, publishes the exact payload and revalidates both paths', () => {
    afterOwnerAssignment(assignment());

    expect(mockLog.info).toHaveBeenCalledWith('Company owner assigned by staff', {
      partyId: 'party-1',
      auditEventId: 'audit-1',
      actorUserId: 'staff-1',
      downgradedOwnerInviteCount: 2,
    });
    expect(mockEmitAssigned).toHaveBeenCalledWith(4, 'staff-1');
    expect(mockPublish).toHaveBeenCalledWith('party.owner_assigned', {
      correlationId: 'audit-1',
      partyType: 'company',
      partyId: 'party-1',
      partyName: 'Northwind',
      userId: 'to-1',
      newOwnerName: 'Sam',
      newOwnerWasAdmin: true,
    });
    expect(mockRevalidate).toHaveBeenCalledWith('/admin/ownership/company/party-1');
    expect(mockRevalidate).toHaveBeenCalledWith('/settings/team');
  });

  it('marks a member target as not previously an admin and falls back for a missing name', () => {
    afterOwnerAssignment(assignment({ targetPreviousRole: 'member', toName: null }));

    expect(mockPublish).toHaveBeenCalledWith(
      'party.owner_assigned',
      expect.objectContaining({ newOwnerName: 'A teammate', newOwnerWasAdmin: false })
    );
  });

  it('truncates over-long party and person names to the publish bound', () => {
    afterOwnerAssignment(assignment({ partyName: 'N'.repeat(300), toName: 'P'.repeat(300) }));

    const payload = mockPublish.mock.calls[0]?.[1] as { partyName: string; newOwnerName: string };
    expect(payload.partyName).toHaveLength(200);
    expect(payload.newOwnerName).toHaveLength(200);
  });

  it('never throws: a failing step is logged and the later steps still run', () => {
    mockEmitAssigned.mockImplementationOnce(() => {
      throw new Error('posthog down');
    });

    expect(() => afterOwnerAssignment(assignment())).not.toThrow();

    expect(mockLog.error).toHaveBeenCalledWith(
      'A post-commit step failed after a staff owner assignment',
      expect.objectContaining({ step: 'analytics', error: 'posthog down', partyId: 'party-1' })
    );
    expect(mockPublish).toHaveBeenCalled();
    expect(mockRevalidate).toHaveBeenCalled();
  });

  it('swallows a rejected publish', async () => {
    mockPublish.mockRejectedValue(new Error('queue down'));

    expect(() => afterOwnerAssignment(assignment())).not.toThrow();
    await Promise.resolve();
    expect(mockLog.error).not.toHaveBeenCalled();
  });
});
