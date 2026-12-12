import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('server-only', () => ({}));

const { runAfterResponseMock, getScheduled } = vi.hoisted(() => {
  let scheduled: (() => Promise<void>) | null = null;
  return {
    runAfterResponseMock: vi.fn((_label: string, work: () => Promise<void>) => {
      scheduled = work;
    }),
    getScheduled: (): (() => Promise<void>) | null => scheduled,
  };
});

vi.mock('@/lib/after-response', () => ({
  runAfterResponse: runAfterResponseMock,
}));

/**
 * ⚠ THE REPOSITORY IS MOCKED TO EXPLODE ON CONTACT, DELIBERATELY. The fan-out must perform NO
 * read of its own: `runAfterResponse` never retries and the close has already committed, so a
 * post-commit lookup is a permanent way to lose the expert notices. Re-introducing one turns
 * every publish assertion below red as well as the explicit "never called" pin.
 */
const { mockFindUserIdsByProfileIds } = vi.hoisted(() => ({
  mockFindUserIdsByProfileIds: vi.fn((): string[] => {
    throw new Error('the close fan-out must not read the experts repository post-commit');
  }),
}));
vi.mock('@balo/db', () => ({
  expertsRepository: { findUserIdsByProfileIds: mockFindUserIdsByProfileIds },
}));

const mockResolveClientRecipient = vi.fn();
vi.mock('@/lib/project-request/request-client-recipient', () => ({
  resolveRequestClientRecipientId: (...args: unknown[]) => mockResolveClientRecipient(...args),
}));

/** Call ORDER across the two halves of the deferred callback — the telling must come first. */
const callOrder: string[] = [];

const mockPostCancelledTeardown = vi.fn().mockImplementation(async () => {
  callOrder.push('teardown');
});
vi.mock('@/lib/meetings/cancelled-teardown-api-client', () => ({
  postCancelledTeardown: (...args: unknown[]) => mockPostCancelledTeardown(...args),
}));

/**
 * ⚠ THE ORDER MARK IS RECORDED BEHIND A REAL ASYNC GAP, DELIBERATELY — and the module mock
 * exposes ONLY `publishNotificationEventNow`.
 *
 * Two regressions this shape catches that a synchronous mark would not:
 *  1. Dropping the `await` on the publish. An async function body runs up to its first
 *     `await` synchronously, so a mock that marked synchronously would keep the ordering pin
 *     green even fire-and-forget.
 *  2. Swapping back to the self-deferring `publishNotificationEvent` wrapper — which resolves
 *     as soon as the POST is REGISTERED, so awaiting it orders the registration, not the
 *     request. That export is absent here, so the swap fails loudly rather than silently.
 */
const publishOrderMark = async (): Promise<void> => {
  await new Promise((resolve) => setTimeout(resolve, 0));
  callOrder.push('publish');
};
const mockPublishNow = vi.fn().mockImplementation(publishOrderMark);
vi.mock('@/lib/notifications/publish', () => ({
  publishNotificationEventNow: (...args: unknown[]) => mockPublishNow(...args),
}));

import { runCloseRequestFanout } from './close-request-fanout';
import type { CloseRequestResult } from '@balo/db';

function closeResult(overrides: Partial<CloseRequestResult> = {}): CloseRequestResult {
  return {
    request: { id: 'request-1', companyId: 'company-1' } as CloseRequestResult['request'],
    previousStatus: 'proposal_submitted',
    closeAuditId: 'audit-1',
    declinedTracks: [],
    declinedTrackUserIds: [],
    withdrawnProposalIds: [],
    cancelledMeetings: [],
    revokedRepresentationIds: [],
    ...overrides,
  };
}

const BASE_CONTEXT = {
  title: 'CPQ implementation',
  clientCompanyName: 'Acme Corp',
  createdByUserId: 'owner-1',
  closedBy: 'client' as const,
  reason: 'withdrawn' as const,
};

beforeEach(() => {
  vi.clearAllMocks();
  callOrder.length = 0;
  mockResolveClientRecipient.mockResolvedValue('owner-1');
  mockPostCancelledTeardown.mockImplementation(async () => {
    callOrder.push('teardown');
  });
  mockPublishNow.mockImplementation(publishOrderMark);
});

describe('runCloseRequestFanout', () => {
  it('defers all work via runAfterResponse rather than running inline', () => {
    runCloseRequestFanout(closeResult(), BASE_CONTEXT);

    expect(runAfterResponseMock).toHaveBeenCalledWith('close fan-out', expect.any(Function));
    expect(mockPostCancelledTeardown).not.toHaveBeenCalled();
    expect(mockPublishNow).not.toHaveBeenCalled();
  });

  it('⚠ tears down every cancelled meeting, carrying its per-WRITE cancelAuditId (BAL-476)', async () => {
    const result = closeResult({
      cancelledMeetings: [
        { meetingId: 'meeting-1', expertProfileId: 'expert-1', cancelAuditId: 'cancel-1' },
        { meetingId: 'meeting-2', expertProfileId: null, cancelAuditId: 'cancel-2' },
      ],
    });
    runCloseRequestFanout(result, BASE_CONTEXT);
    await getScheduled()?.();

    // ⚠ `cancelAuditId` ALREADY EXISTED ON THIS RESULT (`cancelMeetingTx` mints it) and this
    // mapper was dropping it on the floor. BAL-476 threads it through as the calendar
    // withdrawal's per-WRITE correlation handle.
    expect(mockPostCancelledTeardown).toHaveBeenCalledWith([
      { meetingId: 'meeting-1', expertProfileId: 'expert-1', cancelAuditId: 'cancel-1' },
      { meetingId: 'meeting-2', expertProfileId: null, cancelAuditId: 'cancel-2' },
    ]);
  });

  // ── The recipients are COMMITTED STATE, not a post-commit lookup (Qodo round 2) ──────

  it('publishes recipientUserIds straight off the result, with NO repository call', async () => {
    const result = closeResult({
      declinedTracks: [
        {
          relationshipId: 'rel-1',
          expertProfileId: 'expert-profile-1',
          previousStatus: 'proposal_submitted',
          openedAt: new Date('2026-08-01T00:00:00Z'),
          declineAuditId: 'decline-1',
        },
      ],
      declinedTrackUserIds: ['user-1', 'user-2'],
    });

    runCloseRequestFanout(result, BASE_CONTEXT);
    await getScheduled()?.();

    expect(mockFindUserIdsByProfileIds).not.toHaveBeenCalled();
    expect(mockPublishNow).toHaveBeenCalledWith('project.request_closed', {
      correlationId: 'audit-1',
      projectRequestId: 'request-1',
      title: 'CPQ implementation',
      clientCompanyName: 'Acme Corp',
      closedBy: 'client',
      reason: 'withdrawn',
      recipientUserIds: ['user-1', 'user-2'],
    });
  });

  it('copies the recipient list rather than aliasing the result array', async () => {
    const result = closeResult({ declinedTrackUserIds: ['user-1'] });
    runCloseRequestFanout(result, BASE_CONTEXT);
    await getScheduled()?.();

    const [, payload] = mockPublishNow.mock.calls[0] as [string, { recipientUserIds: string[] }];
    expect(payload.recipientUserIds).toEqual(['user-1']);
    expect(payload.recipientUserIds).not.toBe(result.declinedTrackUserIds);
  });

  // ── Ordering: humans before janitorial vendor calls (Qodo round 2 / round 3) ─────────
  // Round 3: the publish must SETTLE first, not merely be started first. The mock marks the
  // order behind a real async gap, so this goes red if the `await` is dropped or the eagerly
  // resolving `publishNotificationEvent` wrapper is used in place of the `Now` form.

  it('AWAITS the publish to completion before the teardown starts', async () => {
    runCloseRequestFanout(
      closeResult({
        declinedTrackUserIds: ['user-1'],
        cancelledMeetings: [
          { meetingId: 'meeting-1', expertProfileId: 'expert-1', cancelAuditId: 'cancel-1' },
        ],
      }),
      BASE_CONTEXT
    );
    await getScheduled()?.();

    expect(callOrder).toEqual(['publish', 'teardown']);
  });

  it('never sets recipientId on the client-closed arm', async () => {
    runCloseRequestFanout(closeResult({ declinedTrackUserIds: ['user-1'] }), BASE_CONTEXT);
    await getScheduled()?.();

    const [, payload] = mockPublishNow.mock.calls[0] as [string, Record<string, unknown>];
    expect(payload.recipientId).toBeUndefined();
  });

  it('sets recipientId when Balo closed it, even with zero live tracks', async () => {
    runCloseRequestFanout(closeResult(), { ...BASE_CONTEXT, closedBy: 'balo', reason: 'unfilled' });
    await getScheduled()?.();

    expect(mockPublishNow).toHaveBeenCalledWith('project.request_closed', {
      correlationId: 'audit-1',
      projectRequestId: 'request-1',
      title: 'CPQ implementation',
      clientCompanyName: 'Acme Corp',
      closedBy: 'balo',
      reason: 'unfilled',
      recipientUserIds: [],
      recipientId: 'owner-1',
    });
  });

  it('resolves the Balo-close client arm from the request company and the creator candidate', async () => {
    mockResolveClientRecipient.mockResolvedValue('company-owner');
    runCloseRequestFanout(closeResult(), { ...BASE_CONTEXT, closedBy: 'balo', reason: 'unfilled' });
    await getScheduled()?.();

    expect(mockResolveClientRecipient).toHaveBeenCalledWith({
      id: 'request-1',
      companyId: 'company-1',
      createdByUserId: 'owner-1',
    });
    expect(mockPublishNow).toHaveBeenCalledWith(
      'project.request_closed',
      expect.objectContaining({ closedBy: 'balo', recipientId: 'company-owner' })
    );
  });

  it('on a Balo close with declined tracks but no client recipient, publishes without recipientId', async () => {
    mockResolveClientRecipient.mockResolvedValue(undefined);
    runCloseRequestFanout(closeResult({ declinedTrackUserIds: ['user-1'] }), {
      ...BASE_CONTEXT,
      closedBy: 'balo',
      reason: 'unfilled',
    });
    await getScheduled()?.();

    const [, payload] = mockPublishNow.mock.calls[0] as [string, Record<string, unknown>];
    expect(payload.recipientUserIds).toEqual(['user-1']);
    expect('recipientId' in payload).toBe(false);
  });

  it('on a Balo close with nobody to tell, skips the publish but still tears down', async () => {
    mockResolveClientRecipient.mockResolvedValue(undefined);
    runCloseRequestFanout(closeResult(), { ...BASE_CONTEXT, closedBy: 'balo', reason: 'unfilled' });
    await getScheduled()?.();

    expect(mockPublishNow).not.toHaveBeenCalled();
    expect(mockPostCancelledTeardown).toHaveBeenCalledWith([]);
  });

  it('never resolves a client recipient on a client-closed request', async () => {
    runCloseRequestFanout(closeResult({ declinedTrackUserIds: ['user-1'] }), BASE_CONTEXT);
    await getScheduled()?.();

    expect(mockResolveClientRecipient).not.toHaveBeenCalled();
  });

  it('skips the publish entirely on a client-closed, zero-track close (nobody to tell)', async () => {
    runCloseRequestFanout(closeResult(), BASE_CONTEXT);
    await getScheduled()?.();

    expect(mockPublishNow).not.toHaveBeenCalled();
    // ⚠ THE SKIP IS A CONDITION, NOT AN EARLY `return`: the teardown still runs. Turning it
    // back into a `return` above the publish would strand every cancelled Daily room.
    expect(mockPostCancelledTeardown).toHaveBeenCalledWith([]);
  });
});
