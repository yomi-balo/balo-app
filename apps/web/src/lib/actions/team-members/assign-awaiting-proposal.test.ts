import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  requireUser: vi.fn(),
  isImpersonated: vi.fn(),
  hasCapability: vi.fn(),
  handOver: vi.fn(),
  runEffects: vi.fn(),
  revalidatePath: vi.fn(),
  logInfo: vi.fn(),
  logWarn: vi.fn(),
  logError: vi.fn(),
}));

vi.mock('server-only', () => ({}));
vi.mock('next/cache', () => ({ revalidatePath: (...a: unknown[]) => mocks.revalidatePath(...a) }));
vi.mock('@balo/db', () => ({
  proposalHandoversRepository: {
    handOverOpenProposal: (...a: unknown[]) => mocks.handOver(...a),
  },
}));
vi.mock('@/lib/auth/session', () => ({ requireOnboardedUser: () => mocks.requireUser() }));
vi.mock('@/lib/auth/impersonation', () => ({
  isImpersonatedSession: (...a: unknown[]) => mocks.isImpersonated(...a),
}));
vi.mock('@/lib/authz', () => ({
  CAPABILITIES: { MANAGE_MEMBERS: 'manage_members' },
  hasCapability: (...a: unknown[]) => mocks.hasCapability(...a),
}));
vi.mock('./proposal-handover-effects', () => ({
  runProposalHandoverEffects: (...a: unknown[]) => mocks.runEffects(...a),
}));
vi.mock('@/lib/logging', () => ({
  log: { info: mocks.logInfo, warn: mocks.logWarn, error: mocks.logError },
}));

import { assignAwaitingProposal } from './assign-awaiting-proposal';
import {
  HANDOVER_CLOSED_ERROR,
  HANDOVER_EXPERT_ON_TEAM_ERROR,
  HANDOVER_FAILED_ERROR,
  HANDOVER_INELIGIBLE_ERROR,
  HANDOVER_PROPOSAL_CALL_IN_PROGRESS_ERROR,
  HANDOVER_STALE_ERROR,
  HANDOVER_TEAMMATE_ON_REQUEST_ERROR,
  NO_PERMISSION_ERROR,
} from './member-action-errors';

const AGENCY_ID = '11111111-1111-4111-8111-111111111111';
const PROPOSAL_ID = '22222222-2222-4222-8222-222222222222';
const TO_USER_ID = '33333333-3333-4333-8333-333333333333';
const ACTOR_ID = '44444444-4444-4444-8444-444444444444';

const handedOver = {
  outcome: 'handed_over' as const,
  auditEventId: 'audit-1',
  projectRequestId: 'req-1',
  fromExpertProfileId: 'profile-from',
  toExpertProfileId: 'profile-to',
  toProposalId: 'prop-new',
  cancelledMeetings: [{ meetingId: 'm-1' }],
  revokedShareLinkCount: 2,
  copiedGrantCount: 3,
  repointedDirectRequest: true,
};

function input(over: Record<string, unknown> = {}) {
  return { agencyId: AGENCY_ID, proposalId: PROPOSAL_ID, toUserId: TO_USER_ID, ...over };
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.requireUser.mockResolvedValue({ id: ACTOR_ID });
  mocks.isImpersonated.mockReturnValue(false);
  mocks.hasCapability.mockResolvedValue(true);
  mocks.handOver.mockResolvedValue(handedOver);
  mocks.runEffects.mockResolvedValue(undefined);
});

describe('assignAwaitingProposal', () => {
  it('refuses a signed-out caller', async () => {
    mocks.requireUser.mockRejectedValue(new Error('Unauthorized'));

    await expect(assignAwaitingProposal(input())).resolves.toEqual({
      success: false,
      error: 'You must be signed in to do this.',
    });
    expect(mocks.handOver).not.toHaveBeenCalled();
  });

  it('refuses an impersonated session before any read', async () => {
    mocks.isImpersonated.mockReturnValue(true);

    const result = await assignAwaitingProposal(input());

    expect(result.success).toBe(false);
    expect(mocks.logWarn).toHaveBeenCalled();
    expect(mocks.hasCapability).not.toHaveBeenCalled();
  });

  it.each([
    ['a bad agencyId', { agencyId: 'nope' }],
    ['a bad proposalId', { proposalId: 'nope' }],
    ['a bad toUserId', { toUserId: 'nope' }],
  ])('rejects %s as an invalid request', async (_label, over) => {
    await expect(assignAwaitingProposal(input(over))).resolves.toEqual({
      success: false,
      error: 'Invalid request.',
    });
    expect(mocks.hasCapability).not.toHaveBeenCalled();
  });

  it('gates on manage_members in the agency before writing', async () => {
    mocks.hasCapability.mockResolvedValue(false);

    await expect(assignAwaitingProposal(input())).resolves.toEqual({
      success: false,
      error: NO_PERMISSION_ERROR,
    });
    expect(mocks.hasCapability).toHaveBeenCalledWith({ id: ACTOR_ID }, 'manage_members', {
      agencyId: AGENCY_ID,
    });
    expect(mocks.handOver).not.toHaveBeenCalled();
  });

  it('hands the proposal over, runs the effects, revalidates and reports success', async () => {
    await expect(assignAwaitingProposal(input())).resolves.toEqual({
      success: true,
      assigned: true,
    });

    expect(mocks.handOver).toHaveBeenCalledWith({
      proposalId: PROPOSAL_ID,
      agencyId: AGENCY_ID,
      toUserId: TO_USER_ID,
      actorUserId: ACTOR_ID,
    });
    expect(mocks.runEffects).toHaveBeenCalledWith({
      agencyId: AGENCY_ID,
      toUserId: TO_USER_ID,
      actorUserId: ACTOR_ID,
      handedOver,
    });
    expect(mocks.logInfo).toHaveBeenCalledWith('Proposal handed over', {
      proposalId: PROPOSAL_ID,
      toProposalId: 'prop-new',
      projectRequestId: 'req-1',
      fromExpertProfileId: 'profile-from',
      toExpertProfileId: 'profile-to',
      actorUserId: ACTOR_ID,
      cancelledMeetingCount: 1,
      revokedShareLinkCount: 2,
      copiedGrantCount: 3,
      repointedDirectRequest: true,
    });
    const paths = mocks.revalidatePath.mock.calls.map(([path]) => path);
    expect(paths).toEqual(expect.arrayContaining(['/expert/settings', '/projects/req-1']));
  });

  it('treats a repeat as a quiet no-op with no effects', async () => {
    mocks.handOver.mockResolvedValue({ outcome: 'already_handed_over' });

    await expect(assignAwaitingProposal(input())).resolves.toEqual({
      success: true,
      assigned: false,
    });
    expect(mocks.runEffects).not.toHaveBeenCalled();
    expect(mocks.revalidatePath).not.toHaveBeenCalled();
  });

  it.each([
    ['not_found', NO_PERMISSION_ERROR],
    ['no_permission', NO_PERMISSION_ERROR],
    ['not_live', HANDOVER_CLOSED_ERROR],
    ['stale', HANDOVER_STALE_ERROR],
    ['expert_still_on_team', HANDOVER_EXPERT_ON_TEAM_ERROR],
    ['ineligible_expert', HANDOVER_INELIGIBLE_ERROR],
    ['teammate_already_on_request', HANDOVER_TEAMMATE_ON_REQUEST_ERROR],
    ['call_in_progress', HANDOVER_PROPOSAL_CALL_IN_PROGRESS_ERROR],
  ])('maps the %s refusal to its copy without effects', async (refusal, copy) => {
    mocks.handOver.mockResolvedValue({ outcome: refusal });

    await expect(assignAwaitingProposal(input())).resolves.toEqual({
      success: false,
      error: copy,
    });
    expect(mocks.runEffects).not.toHaveBeenCalled();
    expect(mocks.revalidatePath).not.toHaveBeenCalled();
  });

  it('logs and returns the failure copy when the repository throws', async () => {
    mocks.handOver.mockRejectedValue(new Error('db down'));

    await expect(assignAwaitingProposal(input())).resolves.toEqual({
      success: false,
      error: HANDOVER_FAILED_ERROR,
    });
    expect(mocks.logError).toHaveBeenCalledWith(
      'Failed to hand over proposal',
      expect.objectContaining({ proposalId: PROPOSAL_ID, error: 'db down' })
    );
  });

  it('logs a non-Error throw as a string', async () => {
    mocks.handOver.mockRejectedValue('boom');

    await assignAwaitingProposal(input());

    expect(mocks.logError).toHaveBeenCalledWith(
      'Failed to hand over proposal',
      expect.objectContaining({ error: 'boom', stack: undefined })
    );
  });
});
