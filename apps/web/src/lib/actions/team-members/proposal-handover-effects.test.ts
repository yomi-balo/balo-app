import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  teardown: vi.fn(),
  publish: vi.fn(),
  track: vi.fn(),
  carryOver: vi.fn(),
  resolveClient: vi.fn(),
  resolveRecipients: vi.fn(),
  findNamesByIds: vi.fn(),
  findEmailById: vi.fn(),
  findDisplayProfileById: vi.fn(),
  getSummaryById: vi.fn(),
  findNameById: vi.fn(),
  logWarn: vi.fn(),
  logError: vi.fn(),
}));

vi.mock('server-only', () => ({}));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));
vi.mock('@balo/db', () => ({
  clientPartyRecipientsRepository: {
    resolveClientPartyRecipients: (...a: unknown[]) => mocks.resolveRecipients(...a),
  },
  expertsRepository: {
    findDisplayProfileById: (...a: unknown[]) => mocks.findDisplayProfileById(...a),
  },
  usersRepository: {
    findNamesByIds: (...a: unknown[]) => mocks.findNamesByIds(...a),
    findEmailById: (...a: unknown[]) => mocks.findEmailById(...a),
  },
  agenciesRepository: { getSummaryById: (...a: unknown[]) => mocks.getSummaryById(...a) },
  companiesRepository: { findNameById: (...a: unknown[]) => mocks.findNameById(...a) },
}));
vi.mock('@/lib/meetings/cancelled-teardown-api-client', () => ({
  postCancelledTeardown: (...a: unknown[]) => mocks.teardown(...a),
}));
vi.mock('@/lib/notifications/publish', () => ({
  publishNotificationEvent: (...a: unknown[]) => mocks.publish(...a),
}));
vi.mock('@/lib/analytics/server', () => ({
  PROJECT_SERVER_EVENTS: { PROPOSAL_EXPERT_REASSIGNED: 'project_proposal_expert_reassigned' },
  trackServerAndFlush: (...a: unknown[]) => mocks.track(...a),
}));
vi.mock('@/lib/project-request/request-client-recipient', () => ({
  resolveRequestClientRecipientId: (...a: unknown[]) => mocks.resolveClient(...a),
}));
vi.mock('@/lib/proposals/carry-over-proposal-documents', () => ({
  carryOverProposalDocuments: (...a: unknown[]) => mocks.carryOver(...a),
}));
vi.mock('@/lib/authz', () => ({ CAPABILITIES: {}, hasCapability: vi.fn() }));
vi.mock('@/lib/analytics/party-members', () => ({ emitAgencyMemberDeparted: vi.fn() }));
vi.mock('@/lib/api/calendar-disconnect', () => ({ disconnectAllCalendars: vi.fn() }));
vi.mock('@/lib/logging', () => ({ log: { warn: mocks.logWarn, error: mocks.logError } }));

import {
  runProposalHandoverEffects,
  type ProposalHandoverEffectsContext,
} from './proposal-handover-effects';

const NOW = new Date('2026-12-13T12:00:00Z');
const TO_USER = 'user-to';
const ACTOR = 'user-actor';

function ctx(
  over: Partial<ProposalHandoverEffectsContext['handedOver']> = {},
  toUserId = TO_USER
): ProposalHandoverEffectsContext {
  return {
    agencyId: 'agency-1',
    toUserId,
    actorUserId: ACTOR,
    handedOver: {
      outcome: 'handed_over',
      auditEventId: 'audit-1',
      projectRequestId: 'req-1',
      companyId: 'company-1',
      title: 'Billing rebuild',
      requestCreatedByUserId: 'creator-1',
      baloOwnerUserId: null,
      fromExpertProfileId: 'profile-from',
      toExpertProfileId: 'profile-to',
      fromProposalId: 'prop-old',
      toProposalId: 'prop-new',
      toRelationshipId: 'rel-new',
      proposalStatus: 'submitted',
      departedAt: new Date('2026-12-13T06:30:00Z'),
      repointedDirectRequest: true,
      revokedShareLinkCount: 2,
      revokedContactLinks: [],
      pinnedDiscoveryContextCount: 0,
      copiedGrantCount: 1,
      cancelledMeetings: [
        {
          meetingId: 'm-1',
          expertProfileId: 'profile-from',
          cancelAuditId: 'cancel-1',
          scheduledStart: new Date('2026-12-15T12:00:00Z'),
        },
      ],
      ...over,
    },
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  mocks.teardown.mockResolvedValue(undefined);
  mocks.publish.mockResolvedValue(undefined);
  mocks.carryOver.mockResolvedValue(undefined);
  mocks.resolveClient.mockResolvedValue('client-1');
  mocks.resolveRecipients.mockResolvedValue({ recipientUserIds: ['client-1', 'booker-1'] });
  mocks.getSummaryById.mockResolvedValue({ name: 'Lattice' });
  mocks.findNameById.mockResolvedValue({ name: 'Northwind' });
  mocks.findDisplayProfileById.mockResolvedValue({ id: 'profile-from', userId: 'user-from' });
  mocks.findNamesByIds.mockImplementation(async (ids: string[]) =>
    ids.map((id) =>
      id === TO_USER
        ? { id, firstName: 'Sam', lastName: 'Lee' }
        : { id, firstName: 'Dana', lastName: 'Cole' }
    )
  );
});

describe('runProposalHandoverEffects', () => {
  it('hands the cancelled calls to the teardown', async () => {
    await runProposalHandoverEffects(ctx());

    expect(mocks.teardown).toHaveBeenCalledWith([
      { meetingId: 'm-1', expertProfileId: 'profile-from', cancelAuditId: 'cancel-1' },
    ]);
  });

  it('skips the teardown when no call was cancelled', async () => {
    await runProposalHandoverEffects(ctx({ cancelledMeetings: [] }));

    expect(mocks.teardown).not.toHaveBeenCalled();
  });

  it('copies the documents keeping each kind, then publishes the notice', async () => {
    await runProposalHandoverEffects(ctx());

    expect(mocks.carryOver).toHaveBeenCalledWith('prop-old', 'prop-new', expect.any(Function));
    const kindOf = mocks.carryOver.mock.calls[0]?.[2] as (doc: { kind: string }) => string;
    expect(kindOf({ kind: 'attachment' })).toBe('attachment');
    expect(mocks.carryOver.mock.invocationCallOrder[0]).toBeLessThan(
      mocks.publish.mock.invocationCallOrder[0] ?? 0
    );
  });

  it('publishes the notice with names, call starts and deduplicated recipients', async () => {
    await runProposalHandoverEffects(ctx());

    expect(mocks.publish).toHaveBeenCalledWith('proposal.expert_reassigned', {
      correlationId: 'audit-1',
      projectRequestId: 'req-1',
      relationshipId: 'rel-new',
      title: 'Billing rebuild',
      agencyName: 'Lattice',
      companyId: 'company-1',
      clientCompanyName: 'Northwind',
      expertProfileId: 'profile-to',
      expertName: 'Sam Lee',
      formerExpertName: 'Dana Cole',
      proposalStatus: 'submitted',
      cancelledCallStartsIso: ['2026-12-15T12:00:00.000Z'],
      shareLinksRevoked: true,
      revokedStaffLinks: [],
      baloOwnerUserId: null,
      recipientUserIds: ['client-1', 'booker-1'],
      assignedToSelf: false,
      actorUserId: ACTOR,
    });
    expect(mocks.resolveClient).toHaveBeenCalledWith({
      id: 'req-1',
      companyId: 'company-1',
      createdByUserId: 'creator-1',
    });
  });

  it('marks a self-assignment and no revoked links', async () => {
    await runProposalHandoverEffects(ctx({ revokedShareLinkCount: 0 }, ACTOR));

    expect(mocks.publish).toHaveBeenCalledWith(
      'proposal.expert_reassigned',
      expect.objectContaining({ assignedToSelf: true, shareLinksRevoked: false })
    );
  });

  describe('staff-sent links revoked by the handover', () => {
    const staffLink = {
      linkId: 'link-1',
      recipientEmail: 'dana@northwind.example',
      recipientFirstName: 'Dana',
      sentByUserId: 'staff-1',
    };

    it('names the revoked staff link and the Balo owner, and keeps the client line for client links only', async () => {
      await runProposalHandoverEffects(
        ctx({
          baloOwnerUserId: 'owner-1',
          revokedShareLinkCount: 1,
          revokedContactLinks: [staffLink],
        })
      );

      expect(mocks.publish).toHaveBeenCalledWith(
        'proposal.expert_reassigned',
        expect.objectContaining({
          baloOwnerUserId: 'owner-1',
          revokedStaffLinks: [
            { recipientEmail: 'dana@northwind.example', recipientFirstName: 'Dana' },
          ],
          shareLinksRevoked: false,
        })
      );
    });

    it('flags both kinds when a client link and a staff link were revoked', async () => {
      await runProposalHandoverEffects(
        ctx({ revokedShareLinkCount: 2, revokedContactLinks: [staffLink] })
      );

      expect(mocks.publish).toHaveBeenCalledWith(
        'proposal.expert_reassigned',
        expect.objectContaining({ shareLinksRevoked: true })
      );
    });

    it('still publishes for the owner when no client recipient resolves', async () => {
      mocks.resolveClient.mockResolvedValue(undefined);
      mocks.resolveRecipients.mockResolvedValue({ recipientUserIds: [] });

      await runProposalHandoverEffects(
        ctx({
          baloOwnerUserId: 'owner-1',
          revokedShareLinkCount: 1,
          revokedContactLinks: [staffLink],
        })
      );

      expect(mocks.publish).toHaveBeenCalledWith(
        'proposal.expert_reassigned',
        expect.objectContaining({ recipientUserIds: [], baloOwnerUserId: 'owner-1' })
      );
    });

    it('still publishes, and logs an error, when the client lookup throws', async () => {
      mocks.resolveClient.mockRejectedValue(new Error('db down'));

      await runProposalHandoverEffects(
        ctx({
          baloOwnerUserId: 'owner-1',
          revokedShareLinkCount: 1,
          revokedContactLinks: [staffLink],
        })
      );

      expect(mocks.logError).toHaveBeenCalledWith(
        'Proposal handover client recipients failed',
        expect.objectContaining({ projectRequestId: 'req-1', error: 'db down' })
      );
      expect(mocks.publish).toHaveBeenCalledWith(
        'proposal.expert_reassigned',
        expect.objectContaining({ recipientUserIds: [] })
      );
    });

    it('caps the named links at the schema limit', async () => {
      const many = Array.from({ length: 7 }, (_, i) => ({
        ...staffLink,
        linkId: `link-${i}`,
        recipientEmail: `p${i}@example.com`,
      }));

      await runProposalHandoverEffects(
        ctx({ revokedShareLinkCount: 7, revokedContactLinks: many })
      );

      const [, payload] = mocks.publish.mock.calls[0] ?? [];
      expect((payload as { revokedStaffLinks: unknown[] }).revokedStaffLinks).toHaveLength(5);
    });
  });

  it('falls back to neutral names and drops a missing client contact', async () => {
    mocks.getSummaryById.mockResolvedValue(undefined);
    mocks.findNameById.mockResolvedValue(undefined);
    mocks.findDisplayProfileById.mockResolvedValue(undefined);
    mocks.resolveClient.mockResolvedValue(undefined);
    mocks.resolveRecipients.mockResolvedValue({ recipientUserIds: [] });

    await runProposalHandoverEffects(ctx({ title: null }));

    expect(mocks.publish).toHaveBeenCalledWith(
      'proposal.expert_reassigned',
      expect.objectContaining({
        title: 'your project',
        agencyName: 'The agency',
        clientCompanyName: 'your client',
        formerExpertName: 'A former teammate',
        recipientUserIds: [],
      })
    );
  });

  it('uses the neutral name when the departed expert has no readable name', async () => {
    mocks.findNamesByIds.mockImplementation(async (ids: string[]) =>
      ids.includes(TO_USER) ? [{ id: TO_USER, firstName: 'Sam', lastName: 'Lee' }] : []
    );

    await runProposalHandoverEffects(ctx());

    expect(mocks.publish).toHaveBeenCalledWith(
      'proposal.expert_reassigned',
      expect.objectContaining({ formerExpertName: 'A former teammate' })
    );
  });

  it('tracks the analytics event with whole hours waiting', async () => {
    await runProposalHandoverEffects(ctx());

    expect(mocks.track).toHaveBeenCalledWith('project_proposal_expert_reassigned', {
      proposal_status: 'submitted',
      hours_waiting: 5,
      assigned_to_self: false,
      cancelled_call_count: 1,
      direct_request: true,
      distinct_id: ACTOR,
    });
  });

  it('warns and carries on when each step fails', async () => {
    mocks.teardown.mockRejectedValue(new Error('teardown down'));
    mocks.carryOver.mockRejectedValue(new Error('copy down'));
    mocks.publish.mockRejectedValue(new Error('publish down'));
    mocks.track.mockImplementation(() => {
      throw new Error('analytics down');
    });

    await expect(runProposalHandoverEffects(ctx())).resolves.toBeUndefined();

    const messages = mocks.logWarn.mock.calls.map(([message]) => message);
    expect(messages).toEqual(
      expect.arrayContaining([
        'Proposal handover call teardown failed',
        'Proposal reassignment notification failed',
        'Proposal reassignment analytics failed',
      ])
    );
    // A lost document reaches Sentry: the client is told about a proposal missing an attachment.
    expect(mocks.logError).toHaveBeenCalledWith(
      'Proposal handover document copy failed',
      expect.objectContaining({ error: 'copy down', stack: expect.any(String) })
    );
    expect(messages).not.toContain('Proposal handover document copy failed');
  });
});
