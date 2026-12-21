import { describe, it, expect, vi, beforeEach } from 'vitest';

const mockAdd = vi.fn().mockResolvedValue(undefined);
vi.mock('../../lib/queue.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../lib/queue.js')>()),
  getQueue: vi.fn(() => ({ add: mockAdd })),
}));

const mockLogDebug = vi.hoisted(() => vi.fn());
vi.mock('@balo/shared/logging', () => ({
  createLogger: vi.fn(() => ({
    debug: mockLogDebug,
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
  })),
}));

import { departedExpertRerouteTargets, dispatch } from './dispatcher.js';
import { getQueue } from '../../lib/queue.js';
import { notificationRules, type NotificationRule, type RuleContext } from './rules.js';

describe('dispatch', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  const baseRule: NotificationRule = {
    channel: 'email',
    recipient: 'self',
    template: 'welcome',
    timing: 'immediate',
  };

  const baseContext: RuleContext = {
    event: 'user.welcome',
    payload: {
      correlationId: 'corr-123',
      userId: 'user-456',
    },
    data: {
      user: { id: 'user-456', email: 'test@example.com' },
    },
  };

  it('adds job to email queue with correct payload and jobId', async () => {
    await dispatch(baseRule, baseContext);

    expect(getQueue).toHaveBeenCalledWith('notification-email');
    expect(mockAdd).toHaveBeenCalledWith(
      'welcome',
      {
        recipientId: 'user-456',
        template: 'welcome',
        event: 'user.welcome',
        data: baseContext.data,
        payload: baseContext.payload,
      },
      expect.objectContaining({
        jobId: 'welcome--user-456--corr-123',
        attempts: 3,
        backoff: { type: 'exponential', delay: 2000 },
      })
    );
  });

  it('routes sms channel to notification-sms queue', async () => {
    const smsRule: NotificationRule = {
      ...baseRule,
      channel: 'sms',
      template: 'booking-urgent-sms',
    };

    await dispatch(smsRule, baseContext);

    expect(getQueue).toHaveBeenCalledWith('notification-sms');
  });

  it('copies recipientSide from an sms rule into the job data', async () => {
    const smsRule: NotificationRule = {
      ...baseRule,
      channel: 'sms',
      template: 'booking-urgent-sms',
      recipientSide: 'client',
    };

    await dispatch(smsRule, baseContext);

    expect(mockAdd).toHaveBeenCalledWith(
      'booking-urgent-sms',
      expect.objectContaining({ recipientSide: 'client' }),
      expect.anything()
    );
  });

  it('omits the recipientSide key for a rule that declares none', async () => {
    await dispatch(baseRule, baseContext);

    const [, jobData] = mockAdd.mock.calls[0] as [string, Record<string, unknown>, unknown];
    expect(jobData).not.toHaveProperty('recipientSide');
  });

  it('routes in-app channel to notification-in-app queue', async () => {
    const inAppRule: NotificationRule = {
      ...baseRule,
      channel: 'in-app',
      template: 'booking-confirmed',
    };

    await dispatch(inAppRule, baseContext);

    expect(getQueue).toHaveBeenCalledWith('notification-in-app');
  });

  it('skips dispatch when condition returns false', async () => {
    const ruleWithCondition: NotificationRule = {
      ...baseRule,
      condition: () => false,
    };

    await dispatch(ruleWithCondition, baseContext);

    expect(mockAdd).not.toHaveBeenCalled();
  });

  it('dispatches when condition returns true', async () => {
    const ruleWithCondition: NotificationRule = {
      ...baseRule,
      condition: () => true,
    };

    await dispatch(ruleWithCondition, baseContext);

    expect(mockAdd).toHaveBeenCalledOnce();
  });

  it('warns and skips an admin email when OPS_NOTIFICATION_EMAIL is unset', async () => {
    delete process.env.OPS_NOTIFICATION_EMAIL;
    const adminRule: NotificationRule = {
      ...baseRule,
      recipient: 'admin',
      template: 'project-match-requested',
    };

    await dispatch(adminRule, baseContext);

    expect(mockAdd).not.toHaveBeenCalled();
  });

  it('routes an admin email to OPS_NOTIFICATION_EMAIL via recipientEmail', async () => {
    process.env.OPS_NOTIFICATION_EMAIL = 'ops@balo.expert';
    const adminRule: NotificationRule = {
      ...baseRule,
      recipient: 'admin',
      template: 'project-match-requested',
    };
    const matchContext: RuleContext = {
      event: 'project.match_requested',
      payload: { correlationId: 'req-9' },
      data: { company: { name: 'Acme' } },
    };

    await dispatch(adminRule, matchContext);

    expect(getQueue).toHaveBeenCalledWith('notification-email');
    const deliveryPayload = mockAdd.mock.calls[0][1];
    expect(deliveryPayload.recipientEmail).toBe('ops@balo.expert');
    expect(deliveryPayload.recipientId).toBe('ops@balo.expert');
    const opts = mockAdd.mock.calls[0][2];
    expect(opts.jobId).toBe('project-match-requested--ops@balo.expert--req-9');

    delete process.env.OPS_NOTIFICATION_EMAIL;
  });

  it('resolves self recipient to payload.userId', async () => {
    await dispatch(baseRule, baseContext);

    const deliveryPayload = mockAdd.mock.calls[0][1];
    expect(deliveryPayload.recipientId).toBe('user-456');
  });

  it('resolves expert recipient to data.expert.user.id', async () => {
    const expertRule: NotificationRule = {
      ...baseRule,
      recipient: 'expert',
    };

    const expertContext: RuleContext = {
      ...baseContext,
      data: {
        expert: { user: { id: 'expert-789' } },
      },
    };

    await dispatch(expertRule, expertContext);

    const deliveryPayload = mockAdd.mock.calls[0][1];
    expect(deliveryPayload.recipientId).toBe('expert-789');
  });

  it('resolves client recipient from payload.recipientId', async () => {
    const clientRule: NotificationRule = {
      ...baseRule,
      recipient: 'client',
    };

    const clientContext: RuleContext = {
      ...baseContext,
      payload: { correlationId: 'corr-123', recipientId: 'client-001' },
      data: {},
    };

    await dispatch(clientRule, clientContext);

    const deliveryPayload = mockAdd.mock.calls[0][1];
    expect(deliveryPayload.recipientId).toBe('client-001');
  });

  // ── BAL-324: billing_creator resolves to a single payload id (NOT a fan-out) ──
  it('resolves billing_creator recipient from payload.creatorUserId', async () => {
    const creatorRule: NotificationRule = {
      ...baseRule,
      recipient: 'billing_creator',
      template: 'project-billing-reminder-creator',
    };
    const context: RuleContext = {
      event: 'project.billing_reminder',
      payload: { correlationId: 'corr-bill', recipientId: 'owner-1', creatorUserId: 'creator-1' },
      data: {},
    };

    await dispatch(creatorRule, context);

    const deliveryPayload = mockAdd.mock.calls[0][1];
    expect(deliveryPayload.recipientId).toBe('creator-1');
  });

  it('resolves requester recipient from payload.requestedByUserId', async () => {
    const requesterRule: NotificationRule = {
      ...baseRule,
      recipient: 'requester',
      template: 'change-order-sent-client',
    };
    const context: RuleContext = {
      event: 'change_order.sent',
      payload: { correlationId: 'corr-co', recipientId: 'owner-1', requestedByUserId: 'req-1' },
      data: {},
    };

    await dispatch(requesterRule, context);

    expect(mockAdd.mock.calls[0][1].recipientId).toBe('req-1');
  });

  describe('previous_owner recipient (BAL-691)', () => {
    const previousOwnerRule: NotificationRule = {
      ...baseRule,
      recipient: 'previous_owner',
      template: 'party-ownership-transferred-previous-owner',
    };

    it('resolves payload.previousOwnerUserId through the single-recipient path', async () => {
      await dispatch(previousOwnerRule, {
        event: 'party.ownership_transferred',
        payload: {
          correlationId: 'audit-1',
          userId: 'new-owner-1',
          previousOwnerUserId: 'old-owner-1',
        },
        data: {},
      });

      expect(mockAdd).toHaveBeenCalledOnce();
      const [name, deliveryPayload] = mockAdd.mock.calls[0];
      expect(name).toBe('party-ownership-transferred-previous-owner');
      expect(deliveryPayload.recipientId).toBe('old-owner-1');
    });

    it('skips when payload.previousOwnerUserId is absent or not a string', async () => {
      for (const previousOwnerUserId of [undefined, 42]) {
        await dispatch(previousOwnerRule, {
          event: 'party.ownership_transferred',
          payload: { correlationId: 'audit-1', userId: 'new-owner-1', previousOwnerUserId },
          data: {},
        });
      }

      expect(mockAdd).not.toHaveBeenCalled();
    });
  });

  describe('callee recipient (BAL-652)', () => {
    const calleeRule: NotificationRule = {
      ...baseRule,
      channel: 'sms',
      recipient: 'callee',
      recipientSide: 'expert',
      template: 'call-ringing-sms-expert',
    };

    it('resolves payload.calleeUserId through the single-recipient path, keyed on the ring', async () => {
      const context: RuleContext = {
        event: 'call.ringing',
        payload: { correlationId: 'ring-1', calleeUserId: 'callee-1', callerUserId: 'caller-1' },
        data: {},
      };

      await dispatch(calleeRule, context);

      expect(mockAdd).toHaveBeenCalledOnce();
      const [name, deliveryPayload, options] = mockAdd.mock.calls[0];
      expect(name).toBe('call-ringing-sms-expert');
      expect(deliveryPayload.recipientId).toBe('callee-1');
      expect(deliveryPayload.recipientSide).toBe('expert');
      expect(options.jobId).toBe('call-ringing-sms-expert--callee-1--ring-1');
    });

    it('skips when payload.calleeUserId is absent or not a string', async () => {
      for (const calleeUserId of [undefined, 42]) {
        await dispatch(calleeRule, {
          event: 'call.ringing',
          payload: { correlationId: 'ring-1', calleeUserId },
          data: {},
        });
      }

      expect(mockAdd).not.toHaveBeenCalled();
    });
  });

  it('skips billing_creator dispatch when payload.creatorUserId is absent', async () => {
    const creatorRule: NotificationRule = {
      ...baseRule,
      recipient: 'billing_creator',
      template: 'project-billing-reminder-creator',
    };
    const context: RuleContext = {
      event: 'project.billing_reminder',
      payload: { correlationId: 'corr-bill', recipientId: 'owner-1' },
      data: {},
    };

    await dispatch(creatorRule, context);

    expect(mockAdd).not.toHaveBeenCalled();
  });

  it('mints distinct jobIds for owner vs creator on the same billing reminder', async () => {
    const ownerRule: NotificationRule = {
      ...baseRule,
      recipient: 'client',
      template: 'project-billing-reminder-owner',
    };
    const creatorRule: NotificationRule = {
      ...baseRule,
      recipient: 'billing_creator',
      template: 'project-billing-reminder-creator',
    };
    const context: RuleContext = {
      event: 'project.billing_reminder',
      payload: { correlationId: 'corr-bill', recipientId: 'owner-1', creatorUserId: 'creator-1' },
      data: {},
    };

    await dispatch(ownerRule, context);
    await dispatch(creatorRule, context);

    const jobIds = mockAdd.mock.calls.map((call) => call[2].jobId);
    expect(jobIds).toEqual([
      'project-billing-reminder-owner--owner-1--corr-bill',
      'project-billing-reminder-creator--creator-1--corr-bill',
    ]);
    expect(new Set(jobIds).size).toBe(2);
  });

  // ── BAL-348: owner resolves to a single payload id (NOT a fan-out) ──
  describe('owner recipient (agency.provisioned)', () => {
    const ownerRule: NotificationRule = {
      ...baseRule,
      recipient: 'owner',
      template: 'agency-provisioned',
    };
    const context: RuleContext = {
      event: 'agency.provisioned',
      payload: { correlationId: 'agency-1', agencyId: 'agency-1', ownerUserId: 'owner-1' },
      data: { agency: { id: 'agency-1', name: 'CloudPeak' } },
    };

    it('resolves the owner recipient from payload.ownerUserId', async () => {
      await dispatch(ownerRule, context);
      const deliveryPayload = mockAdd.mock.calls[0][1];
      expect(deliveryPayload.recipientId).toBe('owner-1');
    });

    it('mints the idempotency jobId {template}--{ownerUserId}--{agencyId}', async () => {
      await dispatch(ownerRule, context);
      const opts = mockAdd.mock.calls[0][2];
      // correlationId === agencyId, so the jobId is stable per agency → a re-dispatch
      // (BullMQ dedup) never double-delivers.
      expect(opts.jobId).toBe('agency-provisioned--owner-1--agency-1');
    });

    it('enqueues exactly one job per dispatch (single recipient, not a fan-out)', async () => {
      await dispatch(ownerRule, context);
      expect(mockAdd).toHaveBeenCalledOnce();
    });

    it('skips dispatch when payload.ownerUserId is absent', async () => {
      await dispatch(ownerRule, {
        event: 'agency.provisioned',
        payload: { correlationId: 'agency-1', agencyId: 'agency-1' },
        data: {},
      });
      expect(mockAdd).not.toHaveBeenCalled();
    });
  });

  it('falls back to data.client.id when payload.recipientId is absent', async () => {
    const clientRule: NotificationRule = {
      ...baseRule,
      recipient: 'client',
    };

    const clientContext: RuleContext = {
      ...baseContext,
      payload: { correlationId: 'corr-123' },
      data: { client: { id: 'client-002' } },
    };

    await dispatch(clientRule, clientContext);

    const deliveryPayload = mockAdd.mock.calls[0][1];
    expect(deliveryPayload.recipientId).toBe('client-002');
  });

  // ── BAL-694 sender identity forwarded to the email adapter ──
  describe('senderIdentity forwarding', () => {
    const contactRule: NotificationRule = {
      channel: 'email',
      recipient: 'email_address',
      template: 'proposal-sent-to-contact',
      timing: 'immediate',
      priority: 'normal',
    };

    function contextWith(senderIdentity: unknown): RuleContext {
      return {
        event: 'proposal.sent_to_contact',
        payload: {
          correlationId: 'link-1',
          recipientEmail: 'contact@example.com',
          senderIdentity,
        },
        data: {},
      };
    }

    it('forwards a well-formed identity onto the delivery payload', async () => {
      await dispatch(
        contactRule,
        contextWith({ displayName: 'Jordan Lee via Balo', replyToUserId: 'owner-1' })
      );

      const [, deliveryPayload] = mockAdd.mock.calls[0] as [string, Record<string, unknown>];
      expect(deliveryPayload.senderIdentity).toEqual({
        displayName: 'Jordan Lee via Balo',
        replyToUserId: 'owner-1',
      });
    });

    it('forwards a well-formed reply-address identity onto the delivery payload', async () => {
      await dispatch(
        contactRule,
        contextWith({
          displayName: 'Jordan Lee via Balo',
          replyToAddress: 'r+token@reply.balo.expert',
        })
      );

      const [, deliveryPayload] = mockAdd.mock.calls[0] as [string, Record<string, unknown>];
      expect(deliveryPayload.senderIdentity).toEqual({
        displayName: 'Jordan Lee via Balo',
        replyToAddress: 'r+token@reply.balo.expert',
      });
    });

    it.each([
      ['a string', 'Jordan'],
      [
        'both reply-to fields',
        {
          displayName: 'Jordan Lee via Balo',
          replyToUserId: 'owner-1',
          replyToAddress: 'r+token@reply.balo.expert',
        },
      ],
      ['an empty reply-to address', { displayName: 'Jordan Lee via Balo', replyToAddress: '' }],
      ['null', null],
      ['a missing display name', { replyToUserId: 'owner-1' }],
      ['an empty display name', { displayName: '', replyToUserId: 'owner-1' }],
      ['a missing reply-to user', { displayName: 'Jordan Lee via Balo' }],
      ['an empty reply-to user', { displayName: 'Jordan Lee via Balo', replyToUserId: '' }],
    ])('drops a malformed identity (%s)', async (_label, senderIdentity) => {
      await dispatch(contactRule, contextWith(senderIdentity));

      const [, deliveryPayload] = mockAdd.mock.calls[0] as [string, Record<string, unknown>];
      expect(deliveryPayload.senderIdentity).toBeUndefined();
    });
  });

  // ── BAL-325 email_address: external non-user recipient from the payload ──
  describe('email_address recipient', () => {
    const referralRule: NotificationRule = {
      channel: 'email',
      recipient: 'email_address',
      template: 'expert-referral-invited',
      timing: 'immediate',
      priority: 'normal',
    };

    it('enqueues one email job with recipientId = correlationId (invitee email kept out of log/jobId) and recipientEmail = payload.recipientEmail', async () => {
      const context: RuleContext = {
        event: 'expert.referral_invited',
        payload: {
          correlationId: 'invite-1',
          recipientEmail: 'colleague@example.com',
          inviterName: 'Ada Lovelace',
        },
        data: {},
      };

      await dispatch(referralRule, context);

      expect(getQueue).toHaveBeenCalledWith('notification-email');
      expect(mockAdd).toHaveBeenCalledOnce();
      const deliveryPayload = mockAdd.mock.calls[0][1];
      // recipientId (log/dedup identity) is the invite correlationId — NOT the raw
      // invitee address — so no invitee PII leaks into the dispatcher log or jobId.
      expect(deliveryPayload.recipientId).toBe('invite-1');
      // Delivery still targets the literal invitee address.
      expect(deliveryPayload.recipientEmail).toBe('colleague@example.com');
      const opts = mockAdd.mock.calls[0][2];
      // jobId stays unique per invite (correlationId appears in both segments).
      expect(opts.jobId).toBe('expert-referral-invited--invite-1--invite-1');
    });

    it('skips dispatch when payload.correlationId is missing', async () => {
      const context: RuleContext = {
        event: 'expert.referral_invited',
        payload: { recipientEmail: 'colleague@example.com', inviterName: 'Ada' },
        data: {},
      };

      await dispatch(referralRule, context);

      expect(mockAdd).not.toHaveBeenCalled();
    });

    it('warns and skips when payload.recipientEmail is missing', async () => {
      const context: RuleContext = {
        event: 'expert.referral_invited',
        payload: { correlationId: 'invite-1', inviterName: 'Ada Lovelace' },
        data: {},
      };

      await dispatch(referralRule, context);

      expect(mockAdd).not.toHaveBeenCalled();
    });

    it('warns and skips when payload.recipientEmail is an empty string', async () => {
      const context: RuleContext = {
        event: 'expert.referral_invited',
        payload: { correlationId: 'invite-1', recipientEmail: '', inviterName: 'Ada' },
        data: {},
      };

      await dispatch(referralRule, context);

      expect(mockAdd).not.toHaveBeenCalled();
    });
  });

  // ── BAL-289 fan-out: list-valued recipients enqueue one job per id ──
  describe('fan-out recipients', () => {
    const adminRule: NotificationRule = {
      channel: 'in-app',
      recipient: 'admin_users',
      template: 'project-proposal-accepted-admin',
      timing: 'immediate',
    };

    const notSelectedRule: NotificationRule = {
      channel: 'in-app',
      recipient: 'non_selected_experts',
      template: 'project-proposal-not-selected',
      timing: 'immediate',
    };

    it('enqueues one in-app job per id in data.adminUserIds with distinct jobIds', async () => {
      const context: RuleContext = {
        event: 'project.proposal_accepted',
        payload: { correlationId: 'prop-1' },
        data: { adminUserIds: ['admin-1', 'admin-2', 'admin-3'] },
      };

      await dispatch(adminRule, context);

      expect(getQueue).toHaveBeenCalledWith('notification-in-app');
      expect(mockAdd).toHaveBeenCalledTimes(3);
      const recipientIds = mockAdd.mock.calls.map((call) => call[1].recipientId);
      expect(recipientIds).toEqual(['admin-1', 'admin-2', 'admin-3']);
      const jobIds = mockAdd.mock.calls.map((call) => call[2].jobId);
      expect(jobIds).toEqual([
        'project-proposal-accepted-admin--admin-1--prop-1',
        'project-proposal-accepted-admin--admin-2--prop-1',
        'project-proposal-accepted-admin--admin-3--prop-1',
      ]);
      expect(new Set(jobIds).size).toBe(3);
    });

    it('does not enqueue when data.adminUserIds is empty', async () => {
      const context: RuleContext = {
        event: 'project.proposal_accepted',
        payload: { correlationId: 'prop-1' },
        data: { adminUserIds: [] },
      };

      await dispatch(adminRule, context);

      expect(mockAdd).not.toHaveBeenCalled();
    });

    // ── BAL-345: party_admins fan-out ──
    const partyAdminsRule: NotificationRule = {
      channel: 'in-app',
      recipient: 'party_admins',
      template: 'party-join-request-created',
      timing: 'immediate',
    };

    it('enqueues one job per id in data.partyAdminUserIds (BAL-345 party_admins)', async () => {
      const context: RuleContext = {
        event: 'party.join_request_created',
        payload: { correlationId: 'req-1' },
        data: { partyAdminUserIds: ['owner-1', 'admin-2'] },
      };

      await dispatch(partyAdminsRule, context);

      expect(getQueue).toHaveBeenCalledWith('notification-in-app');
      expect(mockAdd).toHaveBeenCalledTimes(2);
      const recipientIds = mockAdd.mock.calls.map((call) => call[1].recipientId);
      expect(recipientIds).toEqual(['owner-1', 'admin-2']);
      const jobIds = mockAdd.mock.calls.map((call) => call[2].jobId);
      expect(jobIds).toEqual([
        'party-join-request-created--owner-1--req-1',
        'party-join-request-created--admin-2--req-1',
      ]);
    });

    it('does not enqueue when data.partyAdminUserIds is absent (BAL-345)', async () => {
      const context: RuleContext = {
        event: 'party.join_request_created',
        payload: { correlationId: 'req-1' },
        data: {},
      };

      await dispatch(partyAdminsRule, context);

      expect(mockAdd).not.toHaveBeenCalled();
    });

    // ── BAL-631: delivering_agency_admins fan-out ──
    const agencyAdminsRule: NotificationRule = {
      channel: 'in-app',
      recipient: 'delivering_agency_admins',
      template: 'engagement-changes-requested-agency',
      timing: 'immediate',
    };

    it('enqueues one job per id in data.deliveringAgencyAdminUserIds (BAL-631)', async () => {
      const context: RuleContext = {
        event: 'engagement.changes_requested',
        payload: { correlationId: 'eng-1:changes_requested:1' },
        data: { deliveringAgencyAdminUserIds: ['owner-1', 'admin-2'] },
      };

      await dispatch(agencyAdminsRule, context);

      expect(mockAdd).toHaveBeenCalledTimes(2);
      const recipientIds = mockAdd.mock.calls.map((call) => call[1].recipientId);
      expect(recipientIds).toEqual(['owner-1', 'admin-2']);
      const jobIds = mockAdd.mock.calls.map((call) => call[2].jobId);
      expect(new Set(jobIds).size).toBe(2);
    });

    it('does not enqueue when data.deliveringAgencyAdminUserIds is empty or absent (BAL-631)', async () => {
      for (const data of [{ deliveringAgencyAdminUserIds: [] }, {}]) {
        await dispatch(agencyAdminsRule, {
          event: 'engagement.changes_requested',
          payload: { correlationId: 'eng-1:changes_requested:1' },
          data,
        });
      }

      expect(mockAdd).not.toHaveBeenCalled();
    });

    // ── BAL-688: agency_billing_admins fan-out ──
    const agencyBillingRule: NotificationRule = {
      channel: 'email',
      recipient: 'agency_billing_admins',
      template: 'agency-payout-details-needed',
      timing: 'immediate',
    };

    it('enqueues one job per id in data.agencyBillingUserIds (BAL-688)', async () => {
      const context: RuleContext = {
        event: 'agency.payout_details_needed',
        payload: { correlationId: 'audit-1' },
        data: { agencyBillingUserIds: ['owner-1', 'admin-2'] },
      };

      await dispatch(agencyBillingRule, context);

      expect(mockAdd).toHaveBeenCalledTimes(2);
      expect(mockAdd.mock.calls.map((call) => call[1].recipientId)).toEqual(['owner-1', 'admin-2']);
      expect(new Set(mockAdd.mock.calls.map((call) => call[2].jobId)).size).toBe(2);
    });

    it('does not enqueue when data.agencyBillingUserIds is empty or absent (BAL-688)', async () => {
      for (const data of [{ agencyBillingUserIds: [] }, {}]) {
        await dispatch(agencyBillingRule, {
          event: 'agency.payout_details_needed',
          payload: { correlationId: 'audit-1' },
          data,
        });
      }

      expect(mockAdd).not.toHaveBeenCalled();
    });

    it('does not enqueue when data.adminUserIds is absent', async () => {
      const context: RuleContext = {
        event: 'project.proposal_accepted',
        payload: { correlationId: 'prop-1' },
        data: {},
      };

      await dispatch(adminRule, context);

      expect(mockAdd).not.toHaveBeenCalled();
    });

    it('enqueues one job per id in data.nonSelectedExpertUserIds with distinct jobIds', async () => {
      const context: RuleContext = {
        event: 'project.proposal_accepted',
        payload: { correlationId: 'prop-9' },
        data: { nonSelectedExpertUserIds: ['expert-a', 'expert-b'] },
      };

      await dispatch(notSelectedRule, context);

      expect(mockAdd).toHaveBeenCalledTimes(2);
      const recipientIds = mockAdd.mock.calls.map((call) => call[1].recipientId);
      expect(recipientIds).toEqual(['expert-a', 'expert-b']);
      const jobIds = mockAdd.mock.calls.map((call) => call[2].jobId);
      expect(jobIds).toEqual([
        'project-proposal-not-selected--expert-a--prop-9',
        'project-proposal-not-selected--expert-b--prop-9',
      ]);
      expect(new Set(jobIds).size).toBe(2);
    });

    it('does not enqueue when data.nonSelectedExpertUserIds is empty', async () => {
      const context: RuleContext = {
        event: 'project.proposal_accepted',
        payload: { correlationId: 'prop-9' },
        data: { nonSelectedExpertUserIds: [] },
      };

      await dispatch(notSelectedRule, context);

      expect(mockAdd).not.toHaveBeenCalled();
    });

    it('fans the non_selected_experts EMAIL rule out to one email job per id, recipientId set + recipientEmail undefined (worker resolves the address)', async () => {
      const notSelectedEmailRule: NotificationRule = {
        channel: 'email',
        recipient: 'non_selected_experts',
        template: 'project-proposal-not-selected',
        timing: 'immediate',
        priority: 'normal',
      };
      const context: RuleContext = {
        event: 'project.proposal_accepted',
        payload: { correlationId: 'prop-9' },
        data: { nonSelectedExpertUserIds: ['expert-a', 'expert-b', 'expert-c'] },
      };

      await dispatch(notSelectedEmailRule, context);

      // One email job per id, all on the email queue.
      expect(getQueue).toHaveBeenCalledWith('notification-email');
      expect(mockAdd).toHaveBeenCalledTimes(3);

      const recipientIds = mockAdd.mock.calls.map((call) => call[1].recipientId);
      expect(recipientIds).toEqual(['expert-a', 'expert-b', 'expert-c']);

      // The fan-out path never sets recipientEmail — the email worker resolves
      // the address from recipientId (usersRepository.findById).
      for (const call of mockAdd.mock.calls) {
        expect(call[1].recipientEmail).toBeUndefined();
      }

      // Distinct, deterministic dedup job ids.
      const jobIds = mockAdd.mock.calls.map((call) => call[2].jobId);
      expect(jobIds).toEqual([
        'project-proposal-not-selected--expert-a--prop-9',
        'project-proposal-not-selected--expert-b--prop-9',
        'project-proposal-not-selected--expert-c--prop-9',
      ]);
      expect(new Set(jobIds).size).toBe(3);
    });

    it('filters non-string entries out of a fan-out list', async () => {
      const context: RuleContext = {
        event: 'project.proposal_accepted',
        payload: { correlationId: 'prop-1' },
        data: { adminUserIds: ['admin-1', undefined, null, 42, 'admin-2'] },
      };

      await dispatch(adminRule, context);

      expect(mockAdd).toHaveBeenCalledTimes(2);
      const recipientIds = mockAdd.mock.calls.map((call) => call[1].recipientId);
      expect(recipientIds).toEqual(['admin-1', 'admin-2']);
    });

    // ── BAL-540: request_track_experts fan-out, resolved from the PAYLOAD ──
    it('fans request_track_experts out over payload.recipientUserIds (publisher-resolved, not hydrated)', async () => {
      const requestTrackExpertsRule: NotificationRule = {
        channel: 'email',
        recipient: 'request_track_experts',
        template: 'project-request-closed-expert',
        timing: 'immediate',
        priority: 'normal',
      };
      const context: RuleContext = {
        event: 'project.request_closed',
        payload: {
          correlationId: 'close-1',
          recipientUserIds: ['expert-x', 'expert-y'],
        },
        data: {},
      };

      await dispatch(requestTrackExpertsRule, context);

      expect(getQueue).toHaveBeenCalledWith('notification-email');
      expect(mockAdd).toHaveBeenCalledTimes(2);
      const recipientIds = mockAdd.mock.calls.map((call) => call[1].recipientId);
      expect(recipientIds).toEqual(['expert-x', 'expert-y']);
      const jobIds = mockAdd.mock.calls.map((call) => call[2].jobId);
      expect(jobIds).toEqual([
        'project-request-closed-expert--expert-x--close-1',
        'project-request-closed-expert--expert-y--close-1',
      ]);
    });

    it('does not enqueue when payload.recipientUserIds is empty (a zero-track close)', async () => {
      const requestTrackExpertsRule: NotificationRule = {
        channel: 'email',
        recipient: 'request_track_experts',
        template: 'project-request-closed-expert',
        timing: 'immediate',
        priority: 'normal',
      };
      const context: RuleContext = {
        event: 'project.request_closed',
        payload: { correlationId: 'close-1', recipientUserIds: [] },
        data: {},
      };

      await dispatch(requestTrackExpertsRule, context);

      expect(mockAdd).not.toHaveBeenCalled();
    });
  });
});

/**
 * BAL-531 — the emitted jobId STRING is the load-bearing assertion here, not `add` resolving.
 * The ticket's own acceptance criterion ("assert `channelQueue.add` succeeds") is vacuous as
 * written: `mockAdd` is a mocked function that cannot enforce BullMQ's real colon rule, so it
 * resolves identically whether the jobId is well-formed or not. Every fixture below pins the
 * exact escaped string via `buildJobId` (kept REAL above via `importOriginal`, never mocked
 * away) so a regression back to `` `${rule.template}--${recipientId}--${correlationId}` `` is
 * caught on the string, not the mock call succeeding.
 *
 * That the entire suite ABOVE this block uses colon-free templates, recipient ids and
 * correlationIds (`'welcome--user-456--corr-123'`, `'project-request-closed-expert--expert-x--close-1'`,
 * …) is precisely why this bug survived BAL-289 → BAL-531: every existing fixture happens to
 * avoid the shape that throws.
 */
describe('dispatch — BAL-531 colon-bearing correlationIds no longer throw at queue.add', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  const rule: NotificationRule = {
    channel: 'email',
    recipient: 'self',
    template: 'credit-session-low-balance',
    timing: 'immediate',
  };

  function contextWith(correlationId: string): RuleContext {
    return {
      event: 'credit.session.low_balance',
      payload: { correlationId, userId: 'user-456' },
      data: {},
    } as RuleContext;
  }

  // The two-colon `auto_topup:{wallet}:{entry}` shape already delivered before `buildJobId`
  // (the raw upstream predicate accepted it); it is still rewritten for uniform escaping, so
  // that row pins only that it stays colon-free and distinct.
  it.each([
    [
      'one-colon',
      'sess-1:low_balance',
      'credit-session-low-balance--user-456--sess-1_clow__balance',
    ],
    [
      'three-colon',
      'w1:dormancy_reminder:band-a:2026-09-07',
      'credit-session-low-balance--user-456--w1_cdormancy__reminder_cband-a_c2026-09-07',
    ],
    [
      'two-colon',
      'auto_topup:wallet-a:entry-1',
      'credit-session-low-balance--user-456--auto__topup_cwallet-a_centry-1',
    ],
  ])(
    '%s correlationId — zero colons in the emitted jobId, exact string pinned',
    async (_shape, correlationId, expectedJobId) => {
      await dispatch(rule, contextWith(correlationId));

      const opts = mockAdd.mock.calls[0][2] as { jobId: string };
      expect(opts.jobId).not.toContain(':');
      expect(opts.jobId).toBe(expectedJobId);
    }
  );
});

describe('BAL-475 — calendar_invite_recipient', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  const calendarRule: NotificationRule = {
    channel: 'email',
    recipient: 'calendar_invite_recipient',
    template: 'meeting-calendar-invite',
    timing: 'immediate',
  };

  const userSpec = {
    meetingId: 'meeting-1',
    party: 'client' as const,
    calendarEventId: 'row-1',
    method: 'REQUEST' as const,
    transition: 'booked' as const,
    recipient: { kind: 'user' as const, userId: 'user-1' },
    contextType: 'case' as const,
  };

  it('resolves recipientId = the userId, recipientEmail undefined, calendarInvite forwarded, NO attachments key', async () => {
    await dispatch(calendarRule, {
      event: 'meeting.calendar_invite',
      payload: { correlationId: 'booked:row-1:0:client:user:user-1', calendarInvite: userSpec },
      data: {},
    });

    expect(mockAdd).toHaveBeenCalledWith(
      'meeting-calendar-invite',
      {
        recipientId: 'user-1',
        template: 'meeting-calendar-invite',
        event: 'meeting.calendar_invite',
        data: {},
        payload: {
          correlationId: 'booked:row-1:0:client:user:user-1',
          calendarInvite: userSpec,
        },
        calendarInvite: userSpec,
      },
      expect.objectContaining({ attempts: 3 })
    );
    const [, deliveryPayload] = mockAdd.mock.calls[0] as [string, Record<string, unknown>];
    expect(deliveryPayload).not.toHaveProperty('attachments');
  });

  it('resolves recipientId = the guestId for a guest recipient', async () => {
    const guestSpec = { ...userSpec, recipient: { kind: 'guest' as const, guestId: 'guest-1' } };

    await dispatch(calendarRule, {
      event: 'meeting.calendar_invite',
      payload: { correlationId: 'guest_added:guest-1', calendarInvite: guestSpec },
      data: {},
    });

    const [, deliveryPayload] = mockAdd.mock.calls[0] as [string, Record<string, unknown>];
    expect(deliveryPayload.recipientId).toBe('guest-1');
  });

  it('a malformed spec resolves no recipient ⇒ no enqueue', async () => {
    await dispatch(calendarRule, {
      event: 'meeting.calendar_invite',
      payload: { correlationId: 'x', calendarInvite: { bogus: true } },
      data: {},
    });

    expect(mockAdd).not.toHaveBeenCalled();
  });

  it('a standard event carrying a stray calendarInvite-shaped junk value keeps the standard class unchanged', async () => {
    const standardRule: NotificationRule = {
      channel: 'email',
      recipient: 'self',
      template: 'welcome',
      timing: 'immediate',
    };

    await dispatch(standardRule, {
      event: 'user.welcome',
      payload: { correlationId: 'corr-1', userId: 'user-1', calendarInvite: 'not-a-spec' },
      data: { user: { id: 'user-1', email: 'a@example.test' } },
    });

    const [, deliveryPayload] = mockAdd.mock.calls[0] as [string, Record<string, unknown>];
    expect(deliveryPayload).not.toHaveProperty('calendarInvite');
    expect(deliveryPayload).toHaveProperty('attachments');
  });

  it('F25 (fix round 1, S12) — a WELL-FORMED calendarInvite spec on a DIFFERENT event never becomes the calendar class (gated on event name, not shape alone)', async () => {
    const standardRule: NotificationRule = {
      channel: 'email',
      recipient: 'self',
      template: 'welcome',
      timing: 'immediate',
    };

    await dispatch(standardRule, {
      event: 'user.welcome',
      payload: { correlationId: 'corr-1', userId: 'user-1', calendarInvite: userSpec },
      data: { user: { id: 'user-1', email: 'a@example.test' } },
    });

    const [, deliveryPayload] = mockAdd.mock.calls[0] as [string, Record<string, unknown>];
    expect(deliveryPayload).not.toHaveProperty('calendarInvite');
    expect(deliveryPayload).toHaveProperty('attachments');
  });

  it('F25 — calendar_invite_recipient on the correct event but with a NON-calendar recipient kind (rule table misconfiguration) still cannot enqueue without a valid spec', async () => {
    await dispatch(calendarRule, {
      event: 'meeting.calendar_invite',
      payload: { correlationId: 'x' },
      data: {},
    });

    expect(mockAdd).not.toHaveBeenCalled();
  });
});

describe('departed delivering expert reroute (BAL-687)', () => {
  const ADMINS = ['owner-1', 'admin-2'];

  function departedContext(event: string, payload: Record<string, unknown> = {}): RuleContext {
    return {
      event,
      payload: { correlationId: 'corr-1', engagementId: 'eng-1', ...payload },
      data: {
        expert: { user: { id: 'expert-user' } },
        deliveringExpertDeparted: true,
        deliveringAgencyAdminUserIds: ADMINS,
      },
    };
  }

  function expertRules(event: string): NotificationRule[] {
    const rules = (notificationRules[event] ?? []).filter((rule) => rule.recipient === 'expert');
    expect(rules.length).toBeGreaterThan(0);
    return rules;
  }

  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe('departedExpertRerouteTargets', () => {
    it('returns null for a rule that is not addressed to the expert', () => {
      const clientRule: NotificationRule = {
        channel: 'email',
        recipient: 'client',
        template: 'x',
        timing: 'immediate',
      };

      expect(
        departedExpertRerouteTargets(clientRule, departedContext('engagement.accepted'))
      ).toBeNull();
    });

    it.each([
      ['the flag is absent', undefined],
      ['the flag is false', false],
    ])('returns null when %s, so the path is unchanged', (_label, flag) => {
      const context = departedContext('engagement.accepted');
      if (flag === undefined) {
        delete context.data.deliveringExpertDeparted;
      } else {
        context.data.deliveringExpertDeparted = flag;
      }

      for (const rule of expertRules('engagement.accepted')) {
        expect(departedExpertRerouteTargets(rule, context)).toBeNull();
      }
    });

    it.each([
      'engagement.accepted',
      'engagement.auto_accepted',
      'change_order.requested',
      'change_order.approved',
      'change_order.declined',
      'booking.confirmed',
      'booking.rescheduled',
      'booking.cancelled',
      'reschedule_proposal.declined',
      'recap.ready',
    ])('sends every expert rule of %s to the agency admins', (event) => {
      for (const rule of expertRules(event)) {
        expect(departedExpertRerouteTargets(rule, departedContext(event))).toEqual(ADMINS);
      }
    });

    it("sends the conversation events' expert rule to the agency admins", () => {
      for (const event of ['conversation.message_posted', 'conversation.file_shared']) {
        const context = departedContext(event, { recipientRole: 'expert' });
        for (const rule of expertRules(event)) {
          expect(departedExpertRerouteTargets(rule, context)).toEqual(ADMINS);
        }
      }
    });

    it('sends engagement.case_closed to the admins when its expert rule applies', () => {
      const context = departedContext('engagement.case_closed', { closeReason: 'auto_inactive' });
      for (const rule of expertRules('engagement.case_closed')) {
        expect(departedExpertRerouteTargets(rule, context)).toEqual(ADMINS);
      }
    });

    it('is fully covered for engagement.cancelled: both expert channels already reach the admins', () => {
      const rules = expertRules('engagement.cancelled');
      expect(rules.map((rule) => rule.channel).sort()).toEqual(['email', 'in-app']);
      for (const rule of rules) {
        expect(departedExpertRerouteTargets(rule, departedContext('engagement.cancelled'))).toEqual(
          []
        );
      }
    });

    it('covers only the in-app channel of engagement.changes_requested; the email goes to the admins', () => {
      const context = departedContext('engagement.changes_requested');
      const byChannel = new Map(
        expertRules('engagement.changes_requested').map((rule) => [rule.channel, rule])
      );

      const email = byChannel.get('email');
      const inApp = byChannel.get('in-app');
      expect(email).toBeDefined();
      expect(inApp).toBeDefined();
      expect(departedExpertRerouteTargets(email as NotificationRule, context)).toEqual(ADMINS);
      expect(departedExpertRerouteTargets(inApp as NotificationRule, context)).toEqual([]);
    });

    it("reroutes (not []) when the covering agency rule's condition fails", () => {
      const event = 'engagement.reroute-condition-probe';
      const expertRule: NotificationRule = {
        channel: 'in-app',
        recipient: 'expert',
        template: 'probe',
        timing: 'immediate',
      };
      notificationRules[event] = [
        expertRule,
        {
          channel: 'in-app',
          recipient: 'delivering_agency_admins',
          template: 'probe-agency',
          timing: 'immediate',
          condition: () => false,
        },
      ];
      try {
        expect(departedExpertRerouteTargets(expertRule, departedContext(event))).toEqual(ADMINS);
      } finally {
        delete notificationRules[event];
      }
    });

    it('returns [] for an event with no rules table entry and no admins', () => {
      const context = departedContext('unknown.event');
      context.data.deliveringAgencyAdminUserIds = [];
      const rule: NotificationRule = {
        channel: 'email',
        recipient: 'expert',
        template: 'x',
        timing: 'immediate',
      };

      expect(departedExpertRerouteTargets(rule, context)).toEqual([]);
    });
  });

  describe('dispatch', () => {
    it("enqueues one job per agency admin for a departed expert's rule, with the same template and channel", async () => {
      const [rule] = expertRules('engagement.accepted').filter((r) => r.channel === 'email');

      await dispatch(rule as NotificationRule, departedContext('engagement.accepted'));

      expect(getQueue).toHaveBeenCalledWith('notification-email');
      expect(mockAdd).toHaveBeenCalledTimes(2);
      expect(mockAdd.mock.calls.map((call) => call[1].recipientId)).toEqual(ADMINS);
      expect(mockAdd.mock.calls.map((call) => call[1].template)).toEqual([
        'engagement-accepted-expert',
        'engagement-accepted-expert',
      ]);
      expect(mockAdd.mock.calls.map((call) => call[2].jobId)).toEqual([
        'engagement-accepted-expert--owner-1--corr-1',
        'engagement-accepted-expert--admin-2--corr-1',
      ]);
    });

    it('enqueues nothing from the expert rules of engagement.cancelled, and says why', async () => {
      for (const rule of expertRules('engagement.cancelled')) {
        await dispatch(rule, departedContext('engagement.cancelled'));
      }

      expect(mockAdd).not.toHaveBeenCalled();
      expect(mockLogDebug).toHaveBeenCalledWith(
        expect.objectContaining({ event: 'engagement.cancelled' }),
        expect.stringContaining('Departed expert notice not rerouted')
      );
    });

    it("sends only the changes_requested email to the admins; its in-app is the agency rule's", async () => {
      for (const rule of expertRules('engagement.changes_requested')) {
        await dispatch(rule, departedContext('engagement.changes_requested'));
      }

      expect(mockAdd).toHaveBeenCalledTimes(2);
      expect(getQueue).toHaveBeenCalledTimes(2);
      expect(getQueue).toHaveBeenNthCalledWith(1, 'notification-email');
      expect(getQueue).toHaveBeenNthCalledWith(2, 'notification-email');
    });

    it('enqueues nothing when the agency has no admins to notify', async () => {
      const context = departedContext('engagement.accepted');
      context.data.deliveringAgencyAdminUserIds = [];

      for (const rule of expertRules('engagement.accepted')) {
        await dispatch(rule, context);
      }

      expect(mockAdd).not.toHaveBeenCalled();
    });

    it('still evaluates the rule condition before rerouting', async () => {
      const [rule] = expertRules('conversation.message_posted');

      await dispatch(
        rule as NotificationRule,
        departedContext('conversation.message_posted', {
          recipientRole: 'client',
        })
      );

      expect(mockAdd).not.toHaveBeenCalled();
    });

    it('leaves a still-member expert on the normal path', async () => {
      const context = departedContext('engagement.accepted');
      delete context.data.deliveringExpertDeparted;
      const [rule] = expertRules('engagement.accepted').filter((r) => r.channel === 'in-app');

      await dispatch(rule as NotificationRule, context);

      expect(mockAdd).toHaveBeenCalledTimes(1);
      expect(mockAdd.mock.calls[0]?.[1].recipientId).toBe('expert-user');
    });
  });
});

// BAL-720 — a company nobody has joined has no client to tell. Run every rule of the three events
// through the real `dispatch` and assert who was actually queued: Balo and the expert, never a client.
describe('BAL-720 — no delivery reaches a client while nobody has joined the company', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  async function dispatchAll(event: string, context: RuleContext): Promise<string[]> {
    await Promise.all(notificationRules[event]!.map((rule) => dispatch(rule, context)));
    return mockAdd.mock.calls.map((call) => call[1].recipientId as string);
  }

  const expertData = { expert: { user: { id: 'expert-user' } } };

  it('invite to propose emails and notifies the expert only', async () => {
    const recipients = await dispatchAll('project.proposal_requested', {
      event: 'project.proposal_requested',
      payload: {
        correlationId: 'rel-1',
        initiatedBy: 'admin',
        invitedToPropose: true,
      },
      data: expertData,
    });

    expect(recipients).toEqual(['expert-user', 'expert-user']);
    expect(mockAdd.mock.calls.map((call) => call[1].template)).toEqual([
      'project-proposal-requested',
      'project-proposal-requested',
    ]);
  });

  it.each([
    ['project.proposal_submitted', 'project-proposal-submitted-admin'],
    ['project.proposal_resubmitted', 'project-proposal-resubmitted-admin'],
  ])('%s alerts the Balo owner on email and in-app, and no client', async (event, template) => {
    const recipients = await dispatchAll(event, {
      event,
      payload: { correlationId: 'prop-1' },
      data: { awaitingClientClaim: true, adminUserIds: ['owner-1'] },
    });

    expect(recipients).toEqual(['owner-1', 'owner-1']);
    expect(mockAdd.mock.calls.map((call) => call[1].template)).toEqual([template, template]);
  });

  it('a staff change request goes to the expert only', async () => {
    const recipients = await dispatchAll('project.changes_requested', {
      event: 'project.changes_requested',
      payload: { correlationId: 'prop-1', requestedBy: 'balo' },
      data: expertData,
    });

    expect(recipients).toEqual(['expert-user', 'expert-user']);
  });

  it.each(['project.proposal_submitted', 'project.proposal_resubmitted'])(
    '%s on a company with members tells the client and never Balo',
    async (event) => {
      const recipients = await dispatchAll(event, {
        event,
        payload: { correlationId: 'prop-1', recipientId: 'client-1' },
        data: { awaitingClientClaim: false },
      });

      expect(recipients).toEqual(['client-1', 'client-1']);
    }
  );
});
