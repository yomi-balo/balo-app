import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  requireUser: vi.fn(),
  isImpersonated: vi.fn(),
  findById: vi.fn(),
  administers: vi.fn(),
  reassign: vi.fn(),
  runEffects: vi.fn(),
  revalidatePath: vi.fn(),
  logInfo: vi.fn(),
  logWarn: vi.fn(),
  logError: vi.fn(),
}));

vi.mock('server-only', () => ({}));
vi.mock('next/cache', () => ({ revalidatePath: (...a: unknown[]) => mocks.revalidatePath(...a) }));
vi.mock('@balo/db', () => ({
  engagementsRepository: { findById: (...a: unknown[]) => mocks.findById(...a) },
  engagementHandoversRepository: {
    reassignDeliveringExpert: (...a: unknown[]) => mocks.reassign(...a),
  },
}));
vi.mock('@/lib/auth/session', () => ({ requireOnboardedUser: () => mocks.requireUser() }));
vi.mock('@/lib/auth/impersonation', () => ({
  isImpersonatedSession: (...a: unknown[]) => mocks.isImpersonated(...a),
}));
vi.mock('@/lib/authz/engagement', () => ({
  administersDeliveringAgency: (...a: unknown[]) => mocks.administers(...a),
}));
vi.mock('./handover-effects', () => ({
  runHandoverEffects: (...a: unknown[]) => mocks.runEffects(...a),
}));
vi.mock('@/lib/logging', () => ({
  log: { info: mocks.logInfo, warn: mocks.logWarn, error: mocks.logError },
}));

import { assignAwaitingWork } from './assign-awaiting-work';
import {
  HANDOVER_CALL_IN_PROGRESS_ERROR,
  HANDOVER_CLOSED_ERROR,
  HANDOVER_EXPERT_ON_TEAM_ERROR,
  HANDOVER_FAILED_ERROR,
  HANDOVER_HAS_REVIEWS_ERROR,
  HANDOVER_INELIGIBLE_ERROR,
  HANDOVER_STALE_ERROR,
  NO_PERMISSION_ERROR,
} from './member-action-errors';

const ENGAGEMENT_ID = '11111111-1111-4111-8111-111111111111';
const TO_USER_ID = '22222222-2222-4222-8222-222222222222';
const ACTOR_ID = '33333333-3333-4333-8333-333333333333';
const AGENCY_ID = '44444444-4444-4444-8444-444444444444';
const FROM_PROFILE = '55555555-5555-4555-8555-555555555555';
const TO_PROFILE = '66666666-6666-4666-8666-666666666666';

const reassigned = {
  outcome: 'reassigned' as const,
  auditEventId: '77777777-7777-4777-8777-777777777777',
  engagementType: 'case' as const,
  companyId: '88888888-8888-4888-8888-888888888888',
  deliveringAgencyId: AGENCY_ID,
  title: 'Flow audit',
  fromExpertProfileId: FROM_PROFILE,
  toExpertProfileId: TO_PROFILE,
  departedAt: new Date('2026-12-01T00:00:00Z'),
  upcomingMeetings: [{ meetingId: 'm-1', scheduledStart: new Date('2026-12-20T00:00:00Z') }],
};

function input(over: Record<string, unknown> = {}) {
  return { engagementId: ENGAGEMENT_ID, toUserId: TO_USER_ID, ...over };
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.requireUser.mockResolvedValue({ id: ACTOR_ID });
  mocks.isImpersonated.mockReturnValue(false);
  mocks.findById.mockResolvedValue({
    id: ENGAGEMENT_ID,
    expertProfileId: FROM_PROFILE,
    deliveringAgencyId: AGENCY_ID,
  });
  mocks.administers.mockResolvedValue(true);
  mocks.reassign.mockResolvedValue(reassigned);
  mocks.runEffects.mockResolvedValue(undefined);
});

describe('assignAwaitingWork', () => {
  it('refuses a signed-out caller', async () => {
    mocks.requireUser.mockRejectedValue(new Error('Unauthorized'));

    await expect(assignAwaitingWork(input())).resolves.toEqual({
      success: false,
      error: 'You must be signed in to do this.',
    });
    expect(mocks.reassign).not.toHaveBeenCalled();
  });

  it('refuses an impersonated session before any read', async () => {
    mocks.isImpersonated.mockReturnValue(true);

    const result = await assignAwaitingWork(input());

    expect(result.success).toBe(false);
    expect(mocks.logWarn).toHaveBeenCalled();
    expect(mocks.findById).not.toHaveBeenCalled();
  });

  it.each([
    ['a missing engagementId', { engagementId: 'nope' }],
    ['a missing toUserId', { toUserId: 'nope' }],
  ])('rejects %s as an invalid request', async (_label, over) => {
    await expect(assignAwaitingWork(input(over))).resolves.toEqual({
      success: false,
      error: 'Invalid request.',
    });
    expect(mocks.findById).not.toHaveBeenCalled();
  });

  it('answers a missing engagement exactly like a refused caller', async () => {
    mocks.findById.mockResolvedValue(undefined);

    await expect(assignAwaitingWork(input())).resolves.toEqual({
      success: false,
      error: NO_PERMISSION_ERROR,
    });
    expect(mocks.administers).not.toHaveBeenCalled();
  });

  it('answers an engagement with no delivering agency exactly like a refused caller', async () => {
    mocks.findById.mockResolvedValue({
      id: ENGAGEMENT_ID,
      expertProfileId: FROM_PROFILE,
      deliveringAgencyId: null,
    });

    await expect(assignAwaitingWork(input())).resolves.toEqual({
      success: false,
      error: NO_PERMISSION_ERROR,
    });
    expect(mocks.administers).not.toHaveBeenCalled();
  });

  it('gates on the pinned agency and refuses a non-administrator before writing', async () => {
    mocks.administers.mockResolvedValue(false);

    await expect(assignAwaitingWork(input())).resolves.toEqual({
      success: false,
      error: NO_PERMISSION_ERROR,
    });
    expect(mocks.administers).toHaveBeenCalledWith(
      { id: ACTOR_ID },
      {
        expertProfileId: FROM_PROFILE,
        agency: { from: 'engagement', deliveringAgencyId: AGENCY_ID },
      }
    );
    expect(mocks.reassign).not.toHaveBeenCalled();
  });

  it('reassigns, runs the effects, revalidates and reports success', async () => {
    await expect(assignAwaitingWork(input())).resolves.toEqual({ success: true, assigned: true });

    expect(mocks.reassign).toHaveBeenCalledWith({
      engagementId: ENGAGEMENT_ID,
      expectedFromExpertProfileId: FROM_PROFILE,
      toUserId: TO_USER_ID,
      actorUserId: ACTOR_ID,
    });
    expect(mocks.runEffects).toHaveBeenCalledWith({
      engagementId: ENGAGEMENT_ID,
      toUserId: TO_USER_ID,
      actorUserId: ACTOR_ID,
      reassigned,
    });
    expect(mocks.logInfo).toHaveBeenCalledWith('Engagement expert reassigned', {
      engagementId: ENGAGEMENT_ID,
      fromExpertProfileId: FROM_PROFILE,
      toExpertProfileId: TO_PROFILE,
      actorUserId: ACTOR_ID,
      reprojectedMeetingCount: 1,
    });
    const paths = mocks.revalidatePath.mock.calls.map(([path]) => path);
    expect(paths).toEqual(
      expect.arrayContaining([
        '/expert/settings',
        `/engagements/${ENGAGEMENT_ID}`,
        `/cases/${ENGAGEMENT_ID}`,
      ])
    );
  });

  it('treats a repeat as a quiet no-op with no effects', async () => {
    mocks.reassign.mockResolvedValue({ outcome: 'already_assigned' });

    await expect(assignAwaitingWork(input())).resolves.toEqual({ success: true, assigned: false });
    expect(mocks.runEffects).not.toHaveBeenCalled();
    expect(mocks.revalidatePath).not.toHaveBeenCalled();
  });

  it.each([
    ['not_found', NO_PERMISSION_ERROR],
    ['not_live', HANDOVER_CLOSED_ERROR],
    ['stale', HANDOVER_STALE_ERROR],
    ['expert_still_on_team', HANDOVER_EXPERT_ON_TEAM_ERROR],
    ['no_permission', NO_PERMISSION_ERROR],
    ['ineligible_expert', HANDOVER_INELIGIBLE_ERROR],
    ['has_reviews', HANDOVER_HAS_REVIEWS_ERROR],
    ['call_in_progress', HANDOVER_CALL_IN_PROGRESS_ERROR],
  ])('maps the %s refusal to its copy without effects', async (refusal, copy) => {
    mocks.reassign.mockResolvedValue({ outcome: refusal });

    await expect(assignAwaitingWork(input())).resolves.toEqual({ success: false, error: copy });
    expect(mocks.runEffects).not.toHaveBeenCalled();
    expect(mocks.revalidatePath).not.toHaveBeenCalled();
  });

  it('logs and returns the failure copy when the repository throws', async () => {
    mocks.reassign.mockRejectedValue(new Error('db down'));

    await expect(assignAwaitingWork(input())).resolves.toEqual({
      success: false,
      error: HANDOVER_FAILED_ERROR,
    });
    expect(mocks.logError).toHaveBeenCalledWith(
      'Failed to hand over engagement',
      expect.objectContaining({ engagementId: ENGAGEMENT_ID, error: 'db down' })
    );
  });

  it('logs a non-Error throw as a string', async () => {
    mocks.reassign.mockRejectedValue('boom');

    await assignAwaitingWork(input());

    expect(mocks.logError).toHaveBeenCalledWith(
      'Failed to hand over engagement',
      expect.objectContaining({ error: 'boom', stack: undefined })
    );
  });
});
