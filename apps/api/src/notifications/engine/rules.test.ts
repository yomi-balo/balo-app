import { describe, it, expect } from 'vitest';
import { notificationRules, type NotificationRule, type RuleContext } from './rules.js';
import { getSmsTemplate } from '../channels/templates/sms-templates.js';
import { getInAppTemplate } from '../channels/templates/in-app-templates.js';
import { getEmailTemplate } from '../channels/templates/index.js';

/**
 * N13 — SHARED BY `booking.confirmed` AND `booking.rescheduled` (both new-code from BAL-409),
 * which were previously two near-verbatim ~13-line blocks with only the template names
 * differing — exactly the shape SonarCloud's >3% new-code duplication gate flags. Asserts the
 * "client + expert each get email + in-app, 4 rules, no SMS, no admin fan-out" shape for either
 * event.
 */
function expectEmailAndInAppPair(
  event: 'booking.confirmed' | 'booking.rescheduled' | 'booking.cancelled',
  clientTemplate: string,
  expertTemplate: string,
  // BAL-410 — `booking.cancelled` adds a THIRD recipient arm (the client-side party fan-out),
  // so the total is 8 rather than 4 (the fan-out arm and its colleague twin). Defaulted, so
  // both shipped callers are unchanged.
  expectedRuleCount = 4
): void {
  const rules = notificationRules[event];
  expect(rules).toBeDefined();
  expect(rules).toHaveLength(expectedRuleCount);
  for (const rule of rules!) {
    expect(rule.timing).toBe('immediate');
  }
  const clientRules = rules!.filter((r) => r.recipient === 'client');
  const expertRules = rules!.filter((r) => r.recipient === 'expert');
  expect(clientRules).toHaveLength(2);
  expect(expertRules).toHaveLength(2);
  expect(clientRules.every((r) => r.template === clientTemplate)).toBe(true);
  expect(expertRules.every((r) => r.template === expertTemplate)).toBe(true);
  expect(clientRules.map((r) => r.channel).sort((a, b) => a.localeCompare(b))).toEqual([
    'email',
    'in-app',
  ]);
  expect(expertRules.map((r) => r.channel).sort((a, b) => a.localeCompare(b))).toEqual([
    'email',
    'in-app',
  ]);
  expect(rules!.some((r) => r.channel === 'sms')).toBe(false);
  expect(rules!.some((r) => r.recipient === 'admin_users')).toBe(false);
}

/** N13 — the gating half: client rules require `recipientId`, expert rules are unconditioned. */
function expectClientRulesGatedOnRecipientId(
  event: 'booking.confirmed' | 'booking.rescheduled' | 'booking.cancelled'
): void {
  const rules = notificationRules[event]!;
  const clientRules = rules.filter((r) => r.recipient === 'client');
  const expertRules = rules.filter((r) => r.recipient === 'expert');
  for (const rule of clientRules) {
    expect(rule.condition).toBeDefined();
    const base = { event, data: {} };
    expect(rule.condition!({ ...base, payload: { recipientId: 'user-1' } })).toBe(true);
    expect(rule.condition!({ ...base, payload: {} })).toBe(false);
  }
  expect(expertRules.every((r) => r.condition === undefined)).toBe(true);
}

describe('notificationRules', () => {
  it.each(['user.welcome', 'expert.application_submitted'] as const)(
    'has rules for %s event',
    (event) => {
      const rules = notificationRules[event];
      expect(rules).toBeDefined();
      expect(rules).toHaveLength(1);
    }
  );

  /**
   * A DIRECT request has TWO audiences. The expert must respond; Balo must triage, because the
   * request lands on the admin board the moment it is created. Before this, only the expert was
   * told — while the MATCH arm did notify staff. The asymmetry was unintentional.
   */
  describe('project.request_submitted — both audiences, both channels', () => {
    const rules = notificationRules['project.request_submitted']!;

    it('notifies the expert on email AND in-app', () => {
      const expertRules = rules.filter((r) => r.recipient === 'expert');
      expect(expertRules.map((r) => r.channel).sort((a, b) => a.localeCompare(b))).toEqual([
        'email',
        'in-app',
      ]);
      expect(expertRules.every((r) => r.template === 'project-request-submitted')).toBe(true);
    });

    it('notifies Balo staff on email AND in-app, with the staff-specific template', () => {
      const adminRules = rules.filter((r) => r.recipient === 'admin_users');
      expect(adminRules.map((r) => r.channel).sort((a, b) => a.localeCompare(b))).toEqual([
        'email',
        'in-app',
      ]);
      // ⚠ NOT `project-request-submitted` — staff get a triage-framed message, not the
      // expert's "a client chose you".
      expect(adminRules.every((r) => r.template === 'project-request-submitted-admin')).toBe(true);
    });

    it('⚠ uses `admin_users`, never `admin` (OPS_NOTIFICATION_EMAIL is silently skipped when unset)', () => {
      expect(rules.some((r) => r.recipient === 'admin')).toBe(false);
      expect(rules.some((r) => r.recipient === 'admin_users')).toBe(true);
    });

    it('fires immediately for every audience (a triage queue is not a digest)', () => {
      expect(rules.every((r) => r.timing === 'immediate')).toBe(true);
    });
  });

  describe('case.opened_by_message (BAL-705)', () => {
    const rules = notificationRules['case.opened_by_message']!;

    it('tells the expert by email and in-app', () => {
      const expertRules = rules.filter((r) => r.recipient === 'expert');
      expect(expertRules.map((r) => r.channel).sort((a, b) => a.localeCompare(b))).toEqual([
        'email',
        'in-app',
      ]);
      expect(expertRules.every((r) => r.template === 'case-opened-by-message-expert')).toBe(true);
    });

    it('tells Balo staff by email only, through admin_users and never the ops inbox', () => {
      const adminRules = rules.filter((r) => r.recipient === 'admin_users');
      expect(adminRules).toHaveLength(1);
      expect(adminRules[0]).toMatchObject({
        channel: 'email',
        template: 'case-opened-by-message-admin',
      });
      expect(rules.some((r) => r.recipient === 'admin')).toBe(false);
    });

    it('sends no SMS, fires immediately, and registers every template on its channel', () => {
      expect(rules).toHaveLength(3);
      expect(rules.some((r) => r.channel === 'sms')).toBe(false);
      expect(rules.every((r) => r.timing === 'immediate')).toBe(true);
      for (const rule of rules) {
        if (rule.channel === 'email') {
          expect(() => getEmailTemplate(rule.template, {})).not.toThrow();
        } else {
          expect(getInAppTemplate(rule.template, {}).title).not.toBe('Notification');
        }
      }
    });
  });

  it('user.welcome rule has correct config', () => {
    const [rule] = notificationRules['user.welcome']!;
    expect(rule.channel).toBe('email');
    expect(rule.recipient).toBe('self');
    expect(rule.template).toBe('welcome');
    expect(rule.timing).toBe('immediate');
    expect(rule.priority).toBe('critical');
  });

  it('expert.application_submitted rule has correct config', () => {
    const [rule] = notificationRules['expert.application_submitted']!;
    expect(rule.channel).toBe('email');
    expect(rule.recipient).toBe('self');
    expect(rule.template).toBe('application-submitted');
    expect(rule.timing).toBe('immediate');
    expect(rule.priority).toBe('critical');
  });

  it('project.request_submitted rule has correct config', () => {
    const [rule] = notificationRules['project.request_submitted']!;
    expect(rule.channel).toBe('email');
    expect(rule.recipient).toBe('expert');
    expect(rule.template).toBe('project-request-submitted');
    expect(rule.timing).toBe('immediate');
    expect(rule.priority).toBe('normal');
  });

  it('booking.confirmed: client + expert each get email + in-app — 4 rules, no SMS, no admin fan-out', () => {
    expectEmailAndInAppPair(
      'booking.confirmed',
      'booking-confirmed-client',
      'booking-confirmed-expert'
    );
  });

  it('booking.confirmed: the client rules are gated on recipientId; the expert rules are unconditioned', () => {
    expectClientRulesGatedOnRecipientId('booking.confirmed');
  });

  it('booking.rescheduled: client + expert each get email + in-app — 4 rules, no SMS, no admin fan-out', () => {
    expectEmailAndInAppPair(
      'booking.rescheduled',
      'booking-rescheduled-client',
      'booking-rescheduled-expert'
    );
  });

  it('booking.rescheduled: the client rules are gated on recipientId; the expert rules are unconditioned', () => {
    expectClientRulesGatedOnRecipientId('booking.rescheduled');
  });

  it('booking.cancelled: client + expert each get email + in-app, PLUS the party fan-out — 6 rules, no SMS', () => {
    expectEmailAndInAppPair(
      'booking.cancelled',
      'booking-cancelled-client',
      'booking-cancelled-expert',
      8
    );
  });

  it('booking.cancelled: the client rules are gated on recipientId; the expert rules are unconditioned', () => {
    expectClientRulesGatedOnRecipientId('booking.cancelled');
  });

  /**
   * ⚠⚠ THE THIRD ARM IS WHAT CLOSES THE AC "Cancelled by expert → client → email + in-app".
   * `recipient: 'client'` resolves only a SINGLE `payload.recipientId`, which does not exist on
   * the expert/admin arms — without this fan-out the client is never told. The list is resolved
   * by the PUBLISHER (`payload.recipientUserIds`), never hydrated in the engine, which is what
   * keeps a membership read out of the notification engine (the shipped BAL-408 contract).
   */
  it('booking.cancelled: each meeting_party_participants arm renders on both channels — the client template and its colleague twin', () => {
    const rules = notificationRules['booking.cancelled']!;
    const fanout = rules.filter((r) => r.recipient === 'meeting_party_participants');

    expect(fanout).toHaveLength(4);
    for (const template of ['booking-cancelled-client', 'booking-cancelled-client-colleague']) {
      expect(
        fanout
          .filter((r) => r.template === template)
          .map((r) => r.channel)
          .sort((a, b) => a.localeCompare(b))
      ).toEqual(['email', 'in-app']);
    }
  });

  /** The `booking.cancelled` rule set; throws rather than letting a missing set pass vacuously. */
  function bookingCancelledRules() {
    const rules = notificationRules['booking.cancelled'];
    if (rules === undefined) throw new Error('booking.cancelled has no rules');
    return rules;
  }

  /** The `meeting_party_participants` templates that fire for a payload, as a sorted set. */
  function firedFanoutTemplates(payload: Record<string, unknown>): string[] {
    const ctx = { event: 'booking.cancelled', data: {}, payload };
    return [
      ...new Set(
        bookingCancelledRules()
          .filter(
            (r) =>
              r.recipient === 'meeting_party_participants' &&
              (r.condition === undefined || r.condition(ctx))
          )
          .map((r) => r.template)
      ),
    ].sort((a, b) => a.localeCompare(b));
  }

  it.each([
    ['client', ['user-1'], ['booking-cancelled-client-colleague']],
    ['client', [], []],
    ['expert', ['user-1'], ['booking-cancelled-client']],
    ['expert', [], []],
    ['admin', ['user-1'], ['booking-cancelled-client']],
    ['admin', [], []],
  ])(
    'booking.cancelled: cancelledBy=%s with list %j fires the fan-out templates %j',
    (cancelledBy, recipientUserIds, expected) => {
      expect(firedFanoutTemplates({ cancelledBy, recipientUserIds })).toEqual(expected);
    }
  );

  it('booking.cancelled: the fan-out fires nothing when the publisher resolved no list at all', () => {
    expect(firedFanoutTemplates({ cancelledBy: 'expert' })).toEqual([]);
    expect(firedFanoutTemplates({ cancelledBy: 'client' })).toEqual([]);
  });

  /**
   * ⚠⚠ NOBODY IS TOLD TWICE. A client cancel carries BOTH `recipientId` (the actor) and
   * `recipientUserIds` (the booker, never the actor). The actor must get exactly the client
   * pair, the booker exactly the colleague pair — and no fan-out recipient may ever receive the
   * actor's "You cancelled" template.
   */
  it('⚠ booking.cancelled: a client cancel with a booker list fires the actor pair once and the colleague pair once — never the client template on the fan-out', () => {
    const ctx = {
      event: 'booking.cancelled',
      data: {},
      payload: { cancelledBy: 'client', recipientId: 'actor-A', recipientUserIds: ['booker-B'] },
    };
    const fired = bookingCancelledRules()
      .filter((r) => r.condition === undefined || r.condition(ctx))
      .map((r) => `${r.recipient}:${r.template}:${r.channel}`);

    expect(fired.sort((a, b) => a.localeCompare(b))).toEqual([
      'client:booking-cancelled-client:email',
      'client:booking-cancelled-client:in-app',
      'expert:booking-cancelled-expert:email',
      'expert:booking-cancelled-expert:in-app',
      'meeting_party_participants:booking-cancelled-client-colleague:email',
      'meeting_party_participants:booking-cancelled-client-colleague:in-app',
    ]);
  });

  /**
   * ⚠ NO SMS, AND THE ABSENCE IS DELIBERATE. `recipientPhoneVerified` reads `ctx.data.user`,
   * hydrated ONLY from `payload.userId` — a field no booking payload carries. That is the exact
   * defect that killed `booking-confirmed-sms`; a half-wired rule that can never fire is worse
   * than none. See the rule's own comment.
   */
  it('booking.cancelled: has NO sms rule on any arm', () => {
    const rules = notificationRules['booking.cancelled']!;
    expect(rules.some((r) => r.channel === 'sms')).toBe(false);
  });

  it('meeting.guest_rescheduled: EMAIL ONLY, to the external `email_address`', () => {
    const rules = notificationRules['meeting.guest_rescheduled'];
    expect(rules).toBeDefined();
    expect(rules).toHaveLength(1);
    expect(rules![0]).toMatchObject({
      channel: 'email',
      recipient: 'email_address',
      template: 'meeting-guest-rescheduled',
      timing: 'immediate',
      priority: 'normal',
    });
  });

  it('meeting.calendar_invite: EMAIL ONLY, exactly one rule, to `calendar_invite_recipient`, no condition', () => {
    const rules = notificationRules['meeting.calendar_invite'];
    expect(rules).toEqual([
      {
        channel: 'email',
        recipient: 'calendar_invite_recipient',
        template: 'meeting-calendar-invite',
        timing: 'immediate',
        priority: 'normal',
      },
    ]);
  });

  it('⚠ `calendar_invite_recipient` is used by exactly one event', () => {
    const users = Object.entries(notificationRules)
      .filter(([, rules]) => rules.some((r) => r.recipient === 'calendar_invite_recipient'))
      .map(([event]) => event);

    expect(users).toEqual(['meeting.calendar_invite']);
  });

  it('project.exploratory_requested has client email + in-app rules', () => {
    const rules = notificationRules['project.exploratory_requested'];
    expect(rules).toBeDefined();
    expect(rules).toHaveLength(2);
    const email = rules!.find((r) => r.channel === 'email');
    expect(email).toMatchObject({
      recipient: 'client',
      template: 'project-exploratory-requested',
      timing: 'immediate',
      priority: 'normal',
    });
    const inApp = rules!.find((r) => r.channel === 'in-app');
    expect(inApp).toMatchObject({
      recipient: 'client',
      template: 'project-exploratory-requested',
      timing: 'immediate',
    });
  });

  it('project.expert_invited has expert email + in-app rules', () => {
    const rules = notificationRules['project.expert_invited'];
    expect(rules).toBeDefined();
    expect(rules).toHaveLength(2);
    const email = rules!.find((r) => r.channel === 'email');
    expect(email).toMatchObject({
      recipient: 'expert',
      template: 'project-expert-invited',
      timing: 'immediate',
      priority: 'normal',
    });
    const inApp = rules!.find((r) => r.channel === 'in-app');
    expect(inApp).toMatchObject({
      recipient: 'expert',
      template: 'project-expert-invited',
      timing: 'immediate',
    });
  });

  it('project.eoi_submitted has client email + in-app rules', () => {
    const rules = notificationRules['project.eoi_submitted'];
    expect(rules).toBeDefined();
    expect(rules).toHaveLength(2);
    const email = rules!.find((r) => r.channel === 'email');
    expect(email).toMatchObject({
      recipient: 'client',
      template: 'project-eoi-submitted',
      timing: 'immediate',
      priority: 'normal',
    });
    const inApp = rules!.find((r) => r.channel === 'in-app');
    expect(inApp).toMatchObject({
      recipient: 'client',
      template: 'project-eoi-submitted',
      timing: 'immediate',
    });
  });

  it('project.proposal_requested has expert email + in-app rules (BAL-272 commit moment)', () => {
    const rules = notificationRules['project.proposal_requested'];
    expect(rules).toBeDefined();
    // BAL-315 adds a 3rd rule (the conditioned client heads-up) — the two expert
    // rules stay byte-for-byte identical.
    expect(rules).toHaveLength(3);
    const email = rules!.find((r) => r.channel === 'email');
    expect(email).toMatchObject({
      recipient: 'expert',
      template: 'project-proposal-requested',
      timing: 'immediate',
      priority: 'normal',
    });
    const expertInApp = rules!.find((r) => r.channel === 'in-app' && r.recipient === 'expert');
    expect(expertInApp).toMatchObject({
      recipient: 'expert',
      template: 'project-proposal-requested',
      timing: 'immediate',
    });
    // The unconditioned expert rules must never carry a `condition` (they fire for
    // every initiator).
    expect(email!.condition).toBeUndefined();
    expect(expertInApp!.condition).toBeUndefined();
  });

  it('project.proposal_requested gates the client heads-up on initiatedBy === admin (BAL-315)', () => {
    const rules = notificationRules['project.proposal_requested']!;
    const clientRule = rules.find((r) => r.recipient === 'client');
    expect(clientRule).toMatchObject({
      channel: 'in-app',
      recipient: 'client',
      template: 'project-proposal-requested-client',
      timing: 'immediate',
    });
    expect(clientRule!.condition).toBeDefined();

    // Fires ONLY for the admin-on-behalf path; the client's OWN request is skipped.
    const adminCtx = {
      event: 'project.proposal_requested',
      payload: { initiatedBy: 'admin' },
      data: {},
    };
    const clientCtx = {
      event: 'project.proposal_requested',
      payload: { initiatedBy: 'client' },
      data: {},
    };
    expect(clientRule!.condition!(adminCtx)).toBe(true);
    expect(clientRule!.condition!(clientCtx)).toBe(false);
  });

  it('project.proposal_requested skips the client heads-up when Balo invited the expert to propose (BAL-720)', () => {
    const clientRule = notificationRules['project.proposal_requested']!.find(
      (r) => r.recipient === 'client'
    )!;
    const ctx = (payload: Record<string, unknown>): RuleContext => ({
      event: 'project.proposal_requested',
      payload,
      data: {},
    });

    expect(clientRule.condition!(ctx({ initiatedBy: 'admin', invitedToPropose: true }))).toBe(
      false
    );
    expect(clientRule.condition!(ctx({ initiatedBy: 'admin' }))).toBe(true);
  });

  describe.each([
    [
      'project.proposal_submitted',
      'project-proposal-submitted',
      'project-proposal-submitted-admin',
    ],
    [
      'project.proposal_resubmitted',
      'project-proposal-resubmitted',
      'project-proposal-resubmitted-admin',
    ],
  ])('%s (BAL-720)', (event, clientTemplate, adminTemplate) => {
    const rules = notificationRules[event]!;
    const ctx = (payload: Record<string, unknown>, data: Record<string, unknown>): RuleContext => ({
      event,
      payload,
      data,
    });

    it('has a client pair and a Balo (admin_users) pair, each email + in-app', () => {
      expect(rules).toHaveLength(4);
      for (const [recipient, template] of [
        ['client', clientTemplate],
        ['admin_users', adminTemplate],
      ] as const) {
        const pair = rules.filter((r) => r.recipient === recipient);
        expect(pair.map((r) => r.channel).sort((a, b) => a.localeCompare(b))).toEqual([
          'email',
          'in-app',
        ]);
        expect(pair.every((r) => r.template === template && r.timing === 'immediate')).toBe(true);
      }
    });

    it('fires the client arm only when there is a recipient', () => {
      for (const rule of rules.filter((r) => r.recipient === 'client')) {
        expect(rule.condition!(ctx({ recipientId: 'client-1' }, {}))).toBe(true);
        expect(rule.condition!(ctx({}, {}))).toBe(false);
      }
    });

    it('fires the Balo arm only while the company is awaiting claim', () => {
      for (const rule of rules.filter((r) => r.recipient === 'admin_users')) {
        expect(rule.condition!(ctx({}, { awaitingClientClaim: true }))).toBe(true);
        expect(rule.condition!(ctx({}, { awaitingClientClaim: false }))).toBe(false);
        expect(rule.condition!(ctx({}, {}))).toBe(false);
      }
    });

    it('resolves both Balo templates to real in-app and email copy', () => {
      expect(
        getInAppTemplate(adminTemplate, {
          title: 'CPQ',
          projectTitle: 'CPQ',
          submitterLabel: 'Ada',
        }).title
      ).toContain('ready to review');
      expect(
        getEmailTemplate(adminTemplate, { title: 'CPQ', projectTitle: 'CPQ' }).subject
      ).toContain('ready to review');
    });
  });

  it('project.proposal_accepted fans out to expert, non-selected experts, and admins (BAL-289)', () => {
    const rules = notificationRules['project.proposal_accepted'];
    expect(rules).toBeDefined();
    expect(rules).toHaveLength(5);

    // Winning expert: in-app + email.
    const expertRules = rules!.filter((r) => r.recipient === 'expert');
    expect(expertRules).toHaveLength(2);
    for (const rule of expertRules) {
      expect(rule.template).toBe('project-proposal-accepted');
      expect(rule.timing).toBe('immediate');
    }
    expect(expertRules.map((r) => r.channel).sort((a, b) => a.localeCompare(b))).toEqual([
      'email',
      'in-app',
    ]);

    // Non-selected experts: in-app + email.
    const notSelectedRules = rules!.filter((r) => r.recipient === 'non_selected_experts');
    expect(notSelectedRules).toHaveLength(2);
    for (const rule of notSelectedRules) {
      expect(rule.template).toBe('project-proposal-not-selected');
    }
    expect(notSelectedRules.map((r) => r.channel).sort((a, b) => a.localeCompare(b))).toEqual([
      'email',
      'in-app',
    ]);

    // Admins: in-app only (net-new in-app fan-out).
    const adminRules = rules!.filter((r) => r.recipient === 'admin_users');
    expect(adminRules).toHaveLength(1);
    expect(adminRules[0]).toMatchObject({
      channel: 'in-app',
      template: 'project-proposal-accepted-admin',
      timing: 'immediate',
    });
  });

  it('billing.details_confirmed notifies admins in-app only (BAL-323)', () => {
    const rules = notificationRules['billing.details_confirmed'];
    expect(rules).toBeDefined();
    expect(rules).toHaveLength(1);
    expect(rules![0]).toMatchObject({
      channel: 'in-app',
      recipient: 'admin_users',
      template: 'billing-details-confirmed-admin',
      timing: 'immediate',
    });
    // In-app ONLY — never email/SMS (not time-sensitive).
    expect(rules!.some((r) => r.channel !== 'in-app')).toBe(false);
  });

  it('calendar.drift_reverted emails and notifies in-app the calendar owner (BAL-656)', () => {
    const rules = notificationRules['calendar.drift_reverted'];
    expect(rules).toHaveLength(2);
    expect(rules!.map((r) => r.channel).sort()).toEqual(['email', 'in-app']);
    for (const rule of rules!) {
      expect(rule).toMatchObject({
        recipient: 'self',
        template: 'calendar-drift-reverted',
        timing: 'immediate',
      });
    }
  });

  it('calendar.subscription_lapse notifies admins in-app only (BAL-468)', () => {
    const rules = notificationRules['calendar.subscription_lapse'];
    expect(rules).toBeDefined();
    expect(rules).toHaveLength(1);
    expect(rules![0]).toMatchObject({
      channel: 'in-app',
      recipient: 'admin_users',
      template: 'calendar-subscription-lapse-admin',
      timing: 'immediate',
    });
    expect(rules!.some((r) => r.channel !== 'in-app')).toBe(false);
  });

  it('has rules for message.received event', () => {
    const rules = notificationRules['message.received'];
    expect(rules).toBeDefined();
    expect(rules).toHaveLength(1);
    expect(rules![0].channel).toBe('in-app');
    expect(rules![0].recipient).toBe('client');
    expect(rules![0].template).toBe('new-message');
  });

  describe.each([
    ['conversation.message_posted', 'conversation-message-posted'],
    ['conversation.file_shared', 'conversation-file-shared'],
  ] as const)('%s rules', (event, template) => {
    it('is in-app only — one conditioned rule per recipient role', () => {
      const rules = notificationRules[event];
      expect(rules).toBeDefined();
      expect(rules).toHaveLength(2);
      for (const rule of rules!) {
        expect(rule.channel).toBe('in-app');
        expect(rule.template).toBe(template);
        expect(rule.timing).toBe('immediate');
        expect(rule.condition).toBeDefined();
      }
      expect(rules!.map((r) => r.recipient).sort((a, b) => a.localeCompare(b))).toEqual([
        'client',
        'expert',
      ]);
    });

    it('routes by payload.recipientRole — exactly one rule fires per event', () => {
      const rules = notificationRules[event]!;
      const clientRule = rules.find((r) => r.recipient === 'client')!;
      const expertRule = rules.find((r) => r.recipient === 'expert')!;

      const toClient = { event, payload: { recipientRole: 'client' }, data: {} };
      expect(clientRule.condition!(toClient)).toBe(true);
      expect(expertRule.condition!(toClient)).toBe(false);

      const toExpert = { event, payload: { recipientRole: 'expert' }, data: {} };
      expect(clientRule.condition!(toExpert)).toBe(false);
      expect(expertRule.condition!(toExpert)).toBe(true);
    });

    /**
     * ⚠⚠ THE FOLLOW-UP HOOK DEPENDS ON THIS. `processNotificationEvent` RETURNS EARLY on an
     * event with no rules, and the hook that schedules the 10-minute unread digest runs AFTER
     * that lookup — so emptying either array would silently disable the unread email for that
     * half of the exchange, with nothing else failing.
     */
    it('keeps at least one rule, or the unread-digest follow-up never runs', () => {
      expect(notificationRules[event]?.length ?? 0).toBeGreaterThanOrEqual(1);
    });
  });

  /** BAL-424 — the debounced unread digest. EMAIL only; the in-app notice already fired. */
  describe('conversation.unread_digest_due rules', () => {
    it('is email-only, one conditioned rule per recipient role', () => {
      const rules = notificationRules['conversation.unread_digest_due'];
      expect(rules).toBeDefined();
      expect(rules).toHaveLength(2);
      for (const rule of rules!) {
        expect(rule.channel).toBe('email');
        expect(rule.template).toBe('conversation-unread-digest');
        expect(rule.timing).toBe('immediate');
        expect(rule.condition).toBeDefined();
        // Both arms resolve the SAME stored `recipientUserId` — it was already resolved to a
        // user id at SCHEDULE time, because the fire-time recheck reads the watermark by user.
        expect(rule.recipient).toBe('self');
      }
    });

    it('routes by payload.recipientRole — exactly one rule fires per publish', () => {
      const rules = notificationRules['conversation.unread_digest_due']!;
      const [clientRule, expertRule] = rules;
      const toClient = {
        event: 'conversation.unread_digest_due',
        payload: { recipientRole: 'client' },
        data: {},
      };
      expect(clientRule!.condition!(toClient)).toBe(true);
      expect(expertRule!.condition!(toClient)).toBe(false);

      const toExpert = {
        event: 'conversation.unread_digest_due',
        payload: { recipientRole: 'expert' },
        data: {},
      };
      expect(clientRule!.condition!(toExpert)).toBe(false);
      expect(expertRule!.condition!(toExpert)).toBe(true);
    });

    it('never sends the digest in-app — the immediate events already did', () => {
      const rules = notificationRules['conversation.unread_digest_due']!;
      expect(rules.some((r) => r.channel === 'in-app')).toBe(false);
    });
  });

  describe('project.billing_reminder (BAL-324)', () => {
    it('gives the owner email + in-app via recipient:client, no condition', () => {
      const rules = notificationRules['project.billing_reminder'];
      expect(rules).toBeDefined();
      // owner (email + in-app) + creator (email + in-app) = 4 rules.
      expect(rules).toHaveLength(4);

      const ownerRules = rules!.filter((r) => r.recipient === 'client');
      expect(ownerRules).toHaveLength(2);
      for (const rule of ownerRules) {
        expect(rule.template).toBe('project-billing-reminder-owner');
        expect(rule.timing).toBe('immediate');
        // Owner is always notified — no gating condition.
        expect(rule.condition).toBeUndefined();
      }
      expect(ownerRules.map((r) => r.channel).sort((a, b) => a.localeCompare(b))).toEqual([
        'email',
        'in-app',
      ]);
    });

    it('gives the creator email + in-app via recipient:billing_creator, gated on creatorUserId', () => {
      const rules = notificationRules['project.billing_reminder']!;
      const creatorRules = rules.filter((r) => r.recipient === 'billing_creator');
      expect(creatorRules).toHaveLength(2);
      for (const rule of creatorRules) {
        expect(rule.template).toBe('project-billing-reminder-creator');
        expect(rule.timing).toBe('immediate');
        expect(rule.condition).toBeDefined();
      }
      expect(creatorRules.map((r) => r.channel).sort((a, b) => a.localeCompare(b))).toEqual([
        'email',
        'in-app',
      ]);
    });

    it('creator condition fires only when creatorUserId is present AND != recipientId', () => {
      const rules = notificationRules['project.billing_reminder']!;
      const [creatorRule] = rules.filter((r) => r.recipient === 'billing_creator');
      const condition = creatorRule!.condition!;

      // Present + distinct from the owner → fires.
      expect(
        condition({
          event: 'project.billing_reminder',
          payload: { creatorUserId: 'creator-1', recipientId: 'owner-1' },
          data: {},
        })
      ).toBe(true);

      // Absent → skipped (owner-only publish).
      expect(
        condition({
          event: 'project.billing_reminder',
          payload: { recipientId: 'owner-1' },
          data: {},
        })
      ).toBe(false);

      // Equal to the owner → never self-notify.
      expect(
        condition({
          event: 'project.billing_reminder',
          payload: { creatorUserId: 'owner-1', recipientId: 'owner-1' },
          data: {},
        })
      ).toBe(false);
    });
  });

  describe('project.request_closed (BAL-540)', () => {
    it('gives request_track_experts email + in-app, and client email-only gated on recipientId', () => {
      const rules = notificationRules['project.request_closed'];
      expect(rules).toBeDefined();
      // request_track_experts (email + in-app) + client (email only) = 3 rules.
      expect(rules).toHaveLength(3);

      const expertRules = rules!.filter((r) => r.recipient === 'request_track_experts');
      expect(expertRules).toHaveLength(2);
      for (const rule of expertRules) {
        expect(rule.template).toBe('project-request-closed-expert');
        expect(rule.timing).toBe('immediate');
        expect(rule.condition).toBeUndefined();
      }
      expect(expertRules.map((r) => r.channel).sort((a, b) => a.localeCompare(b))).toEqual([
        'email',
        'in-app',
      ]);

      const clientRules = rules!.filter((r) => r.recipient === 'client');
      expect(clientRules).toHaveLength(1);
      expect(clientRules[0]).toMatchObject({
        channel: 'email',
        template: 'project-request-closed-client',
        timing: 'immediate',
      });
      expect(clientRules[0]!.condition).toBeDefined();
    });

    it('client email condition fires only when recipientId is set (Balo closed it)', () => {
      const rules = notificationRules['project.request_closed']!;
      const [clientRule] = rules.filter((r) => r.recipient === 'client');
      const condition = clientRule!.condition!;

      expect(
        condition({
          event: 'project.request_closed',
          payload: { recipientId: 'owner-1' },
          data: {},
        })
      ).toBe(true);

      // A client closing their own request — no recipientId — gets no email.
      expect(
        condition({
          event: 'project.request_closed',
          payload: {},
          data: {},
        })
      ).toBe(false);
    });
  });

  describe('project.track_declined (BAL-540)', () => {
    it('gives the expert email + in-app, no gating condition', () => {
      const rules = notificationRules['project.track_declined'];
      expect(rules).toBeDefined();
      expect(rules).toHaveLength(2);
      for (const rule of rules!) {
        expect(rule.recipient).toBe('expert');
        expect(rule.template).toBe('project-track-declined');
        expect(rule.timing).toBe('immediate');
        expect(rule.condition).toBeUndefined();
      }
      expect(rules!.map((r) => r.channel).sort((a, b) => a.localeCompare(b))).toEqual([
        'email',
        'in-app',
      ]);
    });
  });

  describe('project.track_passed (BAL-604)', () => {
    const rules = notificationRules['project.track_passed'] ?? [];
    const adminRules = rules.filter((r) => r.recipient === 'admin_users');
    const clientRules = rules.filter((r) => r.recipient === 'client');

    it('has exactly the admin and client arms — nothing to the expert', () => {
      expect(rules).toHaveLength(4);
      expect(adminRules).toHaveLength(2);
      expect(clientRules).toHaveLength(2);
      expect(rules.some((r) => r.recipient === 'expert')).toBe(false);
    });

    it('gives admin_users email + in-app with no gating condition', () => {
      for (const rule of adminRules) {
        expect(rule.template).toBe('project-track-passed-admin');
        expect(rule.timing).toBe('immediate');
        expect(rule.condition).toBeUndefined();
      }
      expect(adminRules.map((r) => r.channel).sort((a, b) => a.localeCompare(b))).toEqual([
        'email',
        'in-app',
      ]);
    });

    it('gives the client email + in-app, gated on clientSawTrack (the track was opened)', () => {
      expect(clientRules.map((r) => r.channel).sort((a, b) => a.localeCompare(b))).toEqual([
        'email',
        'in-app',
      ]);
      const ctx = (
        payload: Record<string, unknown>
      ): Parameters<NonNullable<NotificationRule['condition']>>[0] => ({
        event: 'project.track_passed',
        payload,
        data: {},
      });
      for (const rule of clientRules) {
        expect(rule.template).toBe('project-track-passed-client');
        const condition = rule.condition;
        expect(condition).toBeDefined();
        if (!condition) continue;
        expect(condition(ctx({ clientSawTrack: true, fromStatus: 'eoi_submitted' }))).toBe(true);
        // The stage no longer decides: an opened track fires whatever stage it passed from…
        expect(condition(ctx({ clientSawTrack: true, fromStatus: 'invited' }))).toBe(true);
        // …and an unopened one never does, even from a stage that used to qualify.
        expect(condition(ctx({ clientSawTrack: false, fromStatus: 'eoi_submitted' }))).toBe(false);
        expect(condition(ctx({ clientSawTrack: false, fromStatus: 'invited' }))).toBe(false);
        // Strictly `true`: a missing or truthy-but-not-boolean value stays silent.
        expect(condition(ctx({ fromStatus: 'proposal_requested' }))).toBe(false);
        expect(condition(ctx({ clientSawTrack: 'true' }))).toBe(false);
      }
    });
  });

  describe('project.request_owner_assigned (BAL-541)', () => {
    it('is in-app only, to self, immediate', () => {
      const rules = notificationRules['project.request_owner_assigned'];
      expect(rules).toBeDefined();
      expect(rules).toHaveLength(1);
      const [rule] = rules!;
      expect(rule).toBeDefined();
      expect(rule!.channel).toBe('in-app');
      expect(rule!.recipient).toBe('self');
      expect(rule!.template).toBe('project-request-owner-assigned');
      expect(rule!.timing).toBe('immediate');
    });

    it('suppresses a self-assignment and fires otherwise', () => {
      const rules = notificationRules['project.request_owner_assigned']!;
      const [rule] = rules;
      expect(rule).toBeDefined();
      expect(rule!.condition).toBeDefined();
      const base = { event: 'project.request_owner_assigned', data: {} };
      expect(
        rule!.condition!({ ...base, payload: { userId: 'user-1', assignedByUserId: 'user-1' } })
      ).toBe(false);
      expect(
        rule!.condition!({ ...base, payload: { userId: 'user-1', assignedByUserId: 'user-2' } })
      ).toBe(true);
    });
  });

  describe('BAL-594 staff party-domain changes', () => {
    it.each([
      ['party.domain_added', 'party-domain-added'],
      ['party.domain_removed', 'party-domain-removed'],
    ] as const)('%s notifies party_admins via email + in-app, no SMS', (event, template) => {
      const rules = notificationRules[event];
      expect(rules).toHaveLength(2);
      for (const rule of rules!) {
        expect(rule.recipient).toBe('party_admins');
        expect(rule.template).toBe(template);
      }
      expect(rules!.map((r) => r.channel).sort((a, b) => a.localeCompare(b))).toEqual([
        'email',
        'in-app',
      ]);
    });
  });

  describe('BAL-684 member role changes', () => {
    const rules = notificationRules['party.member_role_changed'] ?? [];
    const ctx = (payload: Record<string, unknown>): RuleContext => ({
      event: 'party.member_role_changed',
      payload,
      data: {},
    });
    const fires = (template: string, payload: Record<string, unknown>): string[] =>
      rules
        .filter((r) => r.template === template && (r.condition?.(ctx(payload)) ?? true))
        .map((r) => r.channel)
        .sort((a, b) => a.localeCompare(b));

    it('made_admin tells the member by email + in-app', () => {
      expect(fires('party-member-made-admin', { change: 'made_admin' })).toEqual([
        'email',
        'in-app',
      ]);
      expect(fires('party-member-made-admin', { change: 'made_base' })).toEqual([]);
    });

    it('made_base tells the member in-app only', () => {
      expect(fires('party-member-made-base', { change: 'made_base' })).toEqual(['in-app']);
      expect(fires('party-member-made-base', { change: 'made_admin' })).toEqual([]);
    });

    it('the owner FYI needs made_admin AND a named owner', () => {
      const owner = { change: 'made_admin', ownerUserId: 'owner-1' };
      expect(fires('party-member-made-admin-owner', owner)).toEqual(['in-app']);
      expect(fires('party-member-made-admin-owner', { change: 'made_admin' })).toEqual([]);
      expect(
        fires('party-member-made-admin-owner', { change: 'made_base', ownerUserId: 'owner-1' })
      ).toEqual([]);
    });

    it('addresses self for the member rules and owner for the FYI', () => {
      const recipients = Object.fromEntries(rules.map((r) => [r.template, r.recipient]));
      expect(recipients).toEqual({
        'party-member-made-admin': 'self',
        'party-member-made-base': 'self',
        'party-member-made-admin-owner': 'owner',
      });
    });
  });

  describe('BAL-690 member removal', () => {
    const rules = notificationRules['party.member_removed'] ?? [];
    const ctx = (partyType: string): RuleContext => ({
      event: 'party.member_removed',
      payload: { partyType },
      data: {},
    });
    const firing = (partyType: string): string[] =>
      rules
        .filter((r) => r.condition?.(ctx(partyType)) ?? true)
        .map((r) => `${r.recipient}:${r.channel}:${r.template}`)
        .sort((a, b) => a.localeCompare(b));

    it('a company removal tells the member by email + in-app and the admins in-app', () => {
      expect(firing('company')).toEqual([
        'party_admins:in-app:party-member-removed-admins',
        'self:email:party-member-removed',
        'self:in-app:party-member-removed',
      ]);
    });

    it('an agency removal emails the member (no in-app) and tells the admins in-app', () => {
      expect(firing('agency')).toEqual([
        'party_admins:in-app:party-member-removed-admins',
        'self:email:party-agency-member-removed',
      ]);
    });

    it('has no SMS rule', () => {
      expect(rules.some((r) => r.channel === 'sms')).toBe(false);
    });
  });

  describe('BAL-691 ownership transferred', () => {
    const rules = notificationRules['party.ownership_transferred'] ?? [];

    it('tells the new owner and previous owner by email + in-app and the admins in-app', () => {
      expect(
        rules
          .map((r) => `${r.recipient}:${r.channel}:${r.template}`)
          .sort((a, b) => a.localeCompare(b))
      ).toEqual([
        'party_admins:in-app:party-ownership-transferred-admins',
        'previous_owner:email:party-ownership-transferred-previous-owner',
        'previous_owner:in-app:party-ownership-transferred-previous-owner',
        'self:email:party-ownership-transferred-new-owner',
        'self:in-app:party-ownership-transferred-new-owner',
      ]);
    });

    it('has no SMS rule and no conditional rule', () => {
      expect(rules.some((r) => r.channel === 'sms')).toBe(false);
      expect(rules.every((r) => r.condition === undefined)).toBe(true);
    });
  });

  describe('BAL-703 owner assigned', () => {
    const rules = notificationRules['party.owner_assigned'] ?? [];

    it('tells the new owner by email + in-app and the admins in-app, nobody else', () => {
      expect(
        rules
          .map((r) => `${r.recipient}:${r.channel}:${r.template}`)
          .sort((a, b) => a.localeCompare(b))
      ).toEqual([
        'party_admins:in-app:party-owner-assigned-admins',
        'self:email:party-owner-assigned-new-owner',
        'self:in-app:party-owner-assigned-new-owner',
      ]);
    });

    it('has no SMS rule, no previous_owner rule and no conditional rule', () => {
      expect(rules).toHaveLength(3);
      expect(rules.some((r) => r.channel === 'sms')).toBe(false);
      expect(rules.some((r) => r.recipient === 'previous_owner')).toBe(false);
      expect(rules.every((r) => r.condition === undefined)).toBe(true);
    });
  });

  describe('BAL-692 expert profile reattached', () => {
    const rules = notificationRules['expert.profile_reattached'] ?? [];

    it('tells the expert on the new account by email + in-app and nobody else', () => {
      expect(
        rules
          .map((r) => `${r.recipient}:${r.channel}:${r.template}`)
          .sort((a, b) => a.localeCompare(b))
      ).toEqual(['self:email:expert-profile-reattached', 'self:in-app:expert-profile-reattached']);
    });

    it('has no SMS rule', () => {
      expect(rules.some((r) => r.channel === 'sms')).toBe(false);
    });
  });

  describe('BAL-692 member restored', () => {
    const rules = notificationRules['party.member_restored'] ?? [];

    it('emails the restored person and tells the party admins in-app', () => {
      expect(
        rules
          .map((r) => `${r.recipient}:${r.channel}:${r.template}`)
          .sort((a, b) => a.localeCompare(b))
      ).toEqual([
        'party_admins:in-app:party-member-restored-admins',
        'self:email:party-member-restored',
      ]);
    });

    it('has no SMS rule and no conditional rule', () => {
      expect(rules.some((r) => r.channel === 'sms')).toBe(false);
      expect(rules.every((r) => r.condition === undefined)).toBe(true);
    });
  });

  describe('BAL-685 member left', () => {
    const rules = notificationRules['party.member_left'] ?? [];

    it('tells the party admins by email + in-app and nobody else', () => {
      expect(
        rules
          .map((r) => `${r.recipient}:${r.channel}:${r.template}`)
          .sort((a, b) => a.localeCompare(b))
      ).toEqual(['party_admins:email:party-member-left', 'party_admins:in-app:party-member-left']);
    });
  });

  describe('engagement.expert_reassigned', () => {
    const rules = notificationRules['engagement.expert_reassigned'] ?? [];
    const ctx = (payload: Record<string, unknown>): RuleContext => ({
      event: 'engagement.expert_reassigned',
      payload,
      data: {},
    });
    const find = (recipient: string, channel: string): NotificationRule | undefined =>
      rules.find((r) => r.recipient === recipient && r.channel === channel);

    it('ships email + in-app to the client side and the new expert, plus one client SMS', () => {
      expect(
        rules
          .map((r) => `${r.recipient}:${r.channel}:${r.template}`)
          .sort((a, b) => a.localeCompare(b))
      ).toEqual([
        'expert:email:engagement-expert-reassigned-expert',
        'expert:in-app:engagement-expert-reassigned-expert',
        'meeting_party_participants:email:engagement-expert-reassigned-client',
        'meeting_party_participants:in-app:engagement-expert-reassigned-client',
        'meeting_party_participants:sms:engagement-expert-reassigned-sms',
      ]);
      expect(find('meeting_party_participants', 'sms')).toMatchObject({
        recipientSide: 'client',
        priority: 'critical',
      });
    });

    it('registers every template on its channel', () => {
      for (const rule of rules) {
        if (rule.channel === 'email') {
          expect(() => getEmailTemplate(rule.template, {})).not.toThrow();
        } else if (rule.channel === 'sms') {
          expect(() => getSmsTemplate(rule.template, {})).not.toThrow();
        } else {
          expect(getInAppTemplate(rule.template, {}).title).not.toBe('Notification');
        }
      }
    });

    it('tells the client side only when the publisher resolved recipients', () => {
      for (const channel of ['email', 'in-app', 'sms']) {
        const condition = find('meeting_party_participants', channel)?.condition;
        expect(condition?.(ctx({ recipientUserIds: ['u1'], hoursToNextConsultation: 1 }))).toBe(
          true
        );
        expect(condition?.(ctx({ recipientUserIds: [], hoursToNextConsultation: 1 }))).toBe(false);
        expect(condition?.(ctx({ hoursToNextConsultation: 1 }))).toBe(false);
      }
    });

    it('skips the new expert only when they assigned themselves', () => {
      for (const channel of ['email', 'in-app']) {
        const condition = find('expert', channel)?.condition;
        expect(condition?.(ctx({ assignedToSelf: false }))).toBe(true);
        expect(condition?.(ctx({ assignedToSelf: true }))).toBe(false);
      }
    });

    it('sends the SMS only when the next consultation is under 2 hours away', () => {
      const condition = find('meeting_party_participants', 'sms')?.condition;
      const sms = (hours: unknown): boolean =>
        condition?.(ctx({ recipientUserIds: ['u1'], hoursToNextConsultation: hours })) ?? false;
      expect(sms(1.99)).toBe(true);
      expect(sms(0)).toBe(true);
      expect(sms(-1)).toBe(false);
      expect(sms(-0.5)).toBe(false);
      expect(sms(2)).toBe(false);
      expect(sms(30)).toBe(false);
      expect(sms(undefined)).toBe(false);
      expect(sms('1')).toBe(false);
    });
  });

  describe('proposal.expert_reassigned', () => {
    const rules = notificationRules['proposal.expert_reassigned'] ?? [];
    const ctx = (payload: Record<string, unknown>): RuleContext => ({
      event: 'proposal.expert_reassigned',
      payload,
      data: {},
    });
    const find = (recipient: string, channel: string): NotificationRule | undefined =>
      rules.find((r) => r.recipient === recipient && r.channel === channel);

    it('ships email + in-app to the client side, the new expert and the owner, and no SMS', () => {
      expect(
        rules
          .map((r) => `${r.recipient}:${r.channel}:${r.template}`)
          .sort((a, b) => a.localeCompare(b))
      ).toEqual([
        'admin_users:email:proposal-expert-reassigned-owner',
        'admin_users:in-app:proposal-expert-reassigned-owner',
        'expert:email:proposal-expert-reassigned-expert',
        'expert:in-app:proposal-expert-reassigned-expert',
        'meeting_party_participants:email:proposal-expert-reassigned-client',
        'meeting_party_participants:in-app:proposal-expert-reassigned-client',
      ]);
      expect(rules.some((r) => r.channel === 'sms')).toBe(false);
    });

    it('registers every template on its channel', () => {
      for (const rule of rules) {
        if (rule.channel === 'email') {
          expect(() => getEmailTemplate(rule.template, {})).not.toThrow();
        } else {
          expect(getInAppTemplate(rule.template, {}).title).not.toBe('Notification');
        }
      }
    });

    it('tells the owner when nobody has joined the company, with no link revoked', () => {
      for (const channel of ['email', 'in-app']) {
        const condition = find('admin_users', channel)?.condition;
        const unclaimed = {
          ...ctx({ revokedStaffLinks: [] }),
          data: { awaitingClientClaim: true },
        };
        expect(condition?.(unclaimed)).toBe(true);
        expect(condition?.({ ...unclaimed, data: { awaitingClientClaim: false } })).toBe(false);
      }
    });

    it('tells the owner when a staff-sent link was revoked, whoever else is told', () => {
      for (const channel of ['email', 'in-app']) {
        const condition = find('admin_users', channel)?.condition;
        const links = [{ recipientEmail: 'a@example.com', recipientFirstName: null }];
        expect(condition?.(ctx({ revokedStaffLinks: links, recipientUserIds: [] }))).toBe(true);
        expect(condition?.(ctx({ revokedStaffLinks: [], recipientUserIds: ['u1'] }))).toBe(false);
        expect(condition?.(ctx({}))).toBe(false);
      }
    });

    it('tells the client side only when the publisher resolved recipients', () => {
      for (const channel of ['email', 'in-app']) {
        const condition = find('meeting_party_participants', channel)?.condition;
        expect(condition?.(ctx({ recipientUserIds: ['u1'] }))).toBe(true);
        expect(condition?.(ctx({ recipientUserIds: [] }))).toBe(false);
        expect(condition?.(ctx({}))).toBe(false);
      }
    });

    it('skips the new expert only when they assigned themselves', () => {
      for (const channel of ['email', 'in-app']) {
        const condition = find('expert', channel)?.condition;
        expect(condition?.(ctx({ assignedToSelf: false }))).toBe(true);
        expect(condition?.(ctx({ assignedToSelf: true }))).toBe(false);
      }
    });
  });

  describe('BAL-689 own-domain invites', () => {
    const invited = notificationRules['party.member_invited'] ?? [];
    const ctx = (payload: Record<string, unknown>): RuleContext => ({
      event: 'party.member_invited',
      payload,
      data: {},
    });

    it('member_invited emails the payload address, with no SMS', () => {
      const email = invited.filter((r) => r.channel === 'email');
      expect(email).toHaveLength(1);
      expect(email[0]).toMatchObject({
        recipient: 'email_address',
        template: 'party-member-invited',
        timing: 'immediate',
        priority: 'normal',
      });
      expect(email[0]?.condition).toBeUndefined();
      expect(invited.map((r) => r.channel).sort((a, b) => a.localeCompare(b))).toEqual([
        'email',
        'in-app',
      ]);
    });

    it('member_invited adds an in-app copy to self only when the address has an account', () => {
      const inApp = invited.find((r) => r.channel === 'in-app');
      expect(inApp).toMatchObject({ recipient: 'self', template: 'party-member-invited' });
      expect(inApp?.condition?.(ctx({ userId: 'user-1' }))).toBe(true);
      expect(inApp?.condition?.(ctx({}))).toBe(false);
      expect(inApp?.condition?.(ctx({ userId: undefined }))).toBe(false);
    });

    it('invite_accepted tells party_admins in-app ONLY (admin FYI)', () => {
      const rules = notificationRules['party.invite_accepted'];
      expect(rules).toHaveLength(1);
      expect(rules?.[0]).toMatchObject({
        channel: 'in-app',
        recipient: 'party_admins',
        template: 'party-invite-accepted',
        timing: 'immediate',
      });
      expect(rules?.[0]?.condition).toBeUndefined();
    });
  });

  describe('BAL-345 domain auto-join', () => {
    it('member_joined_via_domain notifies party_admins in-app ONLY (low-signal FYI)', () => {
      const rules = notificationRules['party.member_joined_via_domain'];
      expect(rules).toBeDefined();
      expect(rules).toHaveLength(1);
      expect(rules![0]).toMatchObject({
        channel: 'in-app',
        recipient: 'party_admins',
        template: 'party-member-joined-via-domain',
        timing: 'immediate',
      });
    });

    it('join_request_created notifies party_admins via email + in-app', () => {
      const rules = notificationRules['party.join_request_created'];
      expect(rules).toHaveLength(2);
      for (const rule of rules!) {
        expect(rule.recipient).toBe('party_admins');
        expect(rule.template).toBe('party-join-request-created');
      }
      expect(rules!.map((r) => r.channel).sort((a, b) => a.localeCompare(b))).toEqual([
        'email',
        'in-app',
      ]);
    });

    it.each([
      ['party.join_request_approved', 'party-join-request-approved'],
      ['party.join_request_declined', 'party-join-request-declined'],
    ] as const)('%s notifies the requester (self) via email + in-app', (event, template) => {
      const rules = notificationRules[event];
      expect(rules).toHaveLength(2);
      for (const rule of rules!) {
        expect(rule.recipient).toBe('self');
        expect(rule.template).toBe(template);
      }
      expect(rules!.map((r) => r.channel).sort((a, b) => a.localeCompare(b))).toEqual([
        'email',
        'in-app',
      ]);
    });
  });

  describe('BAL-348 agency.provisioned', () => {
    it('notifies the owner via email + in-app, template agency-provisioned', () => {
      const rules = notificationRules['agency.provisioned'];
      expect(rules).toBeDefined();
      expect(rules).toHaveLength(2);
      for (const rule of rules!) {
        expect(rule.recipient).toBe('owner');
        expect(rule.template).toBe('agency-provisioned');
        expect(rule.timing).toBe('immediate');
        // Single recipient — no gating condition.
        expect(rule.condition).toBeUndefined();
      }
      expect(rules!.map((r) => r.channel).sort((a, b) => a.localeCompare(b))).toEqual([
        'email',
        'in-app',
      ]);
    });
  });

  describe('BAL-332 milestone delivery events', () => {
    it('milestone_completed: client owner email + in-app AND admins in-app', () => {
      const rules = notificationRules['engagement.milestone_completed'];
      expect(rules).toBeDefined();
      expect(rules).toHaveLength(3);

      const clientRules = rules!.filter((r) => r.recipient === 'client');
      expect(clientRules).toHaveLength(2);
      for (const rule of clientRules) {
        expect(rule.template).toBe('engagement-milestone-completed-client');
      }
      expect(clientRules.map((r) => r.channel).sort((a, b) => a.localeCompare(b))).toEqual([
        'email',
        'in-app',
      ]);

      const adminRules = rules!.filter((r) => r.recipient === 'admin_users');
      expect(adminRules).toHaveLength(1);
      expect(adminRules[0]).toMatchObject({
        channel: 'in-app',
        template: 'engagement-milestone-completed-admin',
        timing: 'immediate',
      });
    });

    it('milestone_estimate_exceeded: client email + in-app, admins in-app, no expert rule', () => {
      const rules = notificationRules['engagement.milestone_estimate_exceeded'];
      expect(rules).toBeDefined();
      expect(rules).toHaveLength(4);

      const clientRules = rules!.filter((r) => r.recipient === 'client');
      for (const rule of clientRules) {
        expect(rule.template).toBe('engagement-milestone-estimate-exceeded-client');
      }
      expect(clientRules.map((r) => r.channel).sort((a, b) => a.localeCompare(b))).toEqual([
        'email',
        'in-app',
      ]);

      const adminRules = rules!.filter((r) => r.recipient === 'admin_users');
      expect(adminRules).toHaveLength(1);
      expect(adminRules[0]).toMatchObject({
        channel: 'in-app',
        template: 'engagement-milestone-estimate-exceeded-admin',
        timing: 'immediate',
      });

      expect(rules!.some((r) => r.recipient === 'expert')).toBe(false);

      // BAL-631: the delivering agency's owners/admins, in-app only.
      expect(rules!.filter((r) => r.recipient === 'delivering_agency_admins')).toEqual([
        {
          channel: 'in-app',
          recipient: 'delivering_agency_admins',
          template: 'engagement-milestone-estimate-exceeded-agency',
          timing: 'immediate',
        },
      ]);
    });

    it('time_entry_changed: author-only email + in-app, never-self guard', () => {
      const rules = notificationRules['engagement.time_entry_changed'];
      expect(rules).toHaveLength(2);
      for (const rule of rules!) {
        expect(rule.recipient).toBe('self');
        expect(rule.template).toBe('engagement-time-entry-changed');
      }
      expect(rules!.map((r) => r.channel).sort((a, b) => a.localeCompare(b))).toEqual([
        'email',
        'in-app',
      ]);
      const ctx = (actorUserId: string) => ({
        event: 'engagement.time_entry_changed',
        payload: { actorUserId, userId: 'author-1' },
        data: {},
      });
      for (const rule of rules!) {
        expect(rule.condition?.(ctx('admin-1'))).toBe(true);
        expect(rule.condition?.(ctx('author-1'))).toBe(false);
      }
    });

    it('milestone_reverted: client + admins, in-app ONLY, one shared template', () => {
      const rules = notificationRules['engagement.milestone_reverted'];
      expect(rules).toBeDefined();
      expect(rules).toHaveLength(2);
      for (const rule of rules!) {
        expect(rule.channel).toBe('in-app');
        expect(rule.template).toBe('engagement-milestone-reverted');
        expect(rule.timing).toBe('immediate');
      }
      expect(rules!.map((r) => r.recipient).sort((a, b) => a.localeCompare(b))).toEqual([
        'admin_users',
        'client',
      ]);
      // Never email/SMS — reverts are never silent but aren't email-worthy.
      expect(rules!.some((r) => r.channel !== 'in-app')).toBe(false);
    });

    it('milestone_started publishes nothing (no rule set)', () => {
      expect(notificationRules['engagement.milestone_started']).toBeUndefined();
    });
  });

  describe('BAL-333 delivery-plan scope changed', () => {
    it('scope_changed: client owner email + in-app AND admins in-app', () => {
      const rules = notificationRules['engagement.scope_changed'];
      expect(rules).toBeDefined();
      expect(rules).toHaveLength(3);

      const clientRules = rules!.filter((r) => r.recipient === 'client');
      expect(clientRules).toHaveLength(2);
      for (const rule of clientRules) {
        expect(rule.template).toBe('engagement-scope-changed-client');
        expect(rule.timing).toBe('immediate');
      }
      expect(clientRules.map((r) => r.channel).sort((a, b) => a.localeCompare(b))).toEqual([
        'email',
        'in-app',
      ]);

      const adminRules = rules!.filter((r) => r.recipient === 'admin_users');
      expect(adminRules).toHaveLength(1);
      expect(adminRules[0]).toMatchObject({
        channel: 'in-app',
        template: 'engagement-scope-changed-admin',
        timing: 'immediate',
      });

      // No SMS — client is told by email + in-app; admins get an in-app ops signal.
      expect(rules!.some((r) => r.channel === 'sms')).toBe(false);
    });
  });

  describe('BAL-334 engagement lifecycle events', () => {
    it('completion_requested: client owner email + in-app AND admins in-app', () => {
      const rules = notificationRules['engagement.completion_requested'];
      expect(rules).toBeDefined();
      expect(rules).toHaveLength(3);

      const clientRules = rules!.filter((r) => r.recipient === 'client');
      expect(clientRules).toHaveLength(2);
      for (const rule of clientRules) {
        expect(rule.template).toBe('engagement-completion-requested-client');
      }
      expect(clientRules.map((r) => r.channel).sort((a, b) => a.localeCompare(b))).toEqual([
        'email',
        'in-app',
      ]);

      const adminRules = rules!.filter((r) => r.recipient === 'admin_users');
      expect(adminRules).toHaveLength(1);
      expect(adminRules[0]).toMatchObject({
        channel: 'in-app',
        template: 'engagement-completion-requested-admin',
        timing: 'immediate',
      });
    });

    it('completion_withdrawn: client + admins, in-app ONLY, one shared template', () => {
      const rules = notificationRules['engagement.completion_withdrawn'];
      expect(rules).toBeDefined();
      expect(rules).toHaveLength(2);
      for (const rule of rules!) {
        expect(rule.channel).toBe('in-app');
        expect(rule.template).toBe('engagement-completion-withdrawn');
        expect(rule.timing).toBe('immediate');
      }
      expect(rules!.map((r) => r.recipient).sort((a, b) => a.localeCompare(b))).toEqual([
        'admin_users',
        'client',
      ]);
      expect(rules!.some((r) => r.channel !== 'in-app')).toBe(false);
    });

    it('cancelled: client + expert email + in-app on one shared template, agency admins on their own, no platform admin recipient', () => {
      const rules = notificationRules['engagement.cancelled'];
      expect(rules).toBeDefined();
      expect(rules).toHaveLength(6);
      for (const rule of rules!) {
        expect(rule.template).toBe(
          rule.recipient === 'delivering_agency_admins'
            ? 'engagement-cancelled-agency'
            : 'engagement-cancelled'
        );
        expect(rule.timing).toBe('immediate');
      }
      expect(rules!.map((r) => r.recipient).sort((a, b) => a.localeCompare(b))).toEqual([
        'client',
        'client',
        'delivering_agency_admins',
        'delivering_agency_admins',
        'expert',
        'expert',
      ]);
      // BAL-631: the agency admins get email + in-app.
      expect(
        rules!
          .filter((r) => r.recipient === 'delivering_agency_admins')
          .map((r) => r.channel)
          .sort((a, b) => a.localeCompare(b))
      ).toEqual(['email', 'in-app']);
      // Both parties get email + in-app; admins are never a recipient (they are the actor).
      expect(rules!.some((r) => r.recipient === 'admin_users')).toBe(false);
      expect(rules!.filter((r) => r.channel === 'email')).toHaveLength(3);
      expect(rules!.filter((r) => r.channel === 'in-app')).toHaveLength(3);
    });
  });

  describe('BAL-631 changes_requested agency rule', () => {
    it('keeps the expert + admin rules and appends an in-app-only delivering_agency_admins rule', () => {
      const rules = notificationRules['engagement.changes_requested'];
      if (rules === undefined) throw new Error('engagement.changes_requested has no rules');
      expect(rules).toHaveLength(4);
      expect(rules.filter((r) => r.recipient === 'delivering_agency_admins')).toEqual([
        {
          channel: 'in-app',
          recipient: 'delivering_agency_admins',
          template: 'engagement-changes-requested-agency',
          timing: 'immediate',
        },
      ]);
      expect(rules.filter((r) => r.recipient === 'expert')).toHaveLength(2);
      expect(rules.filter((r) => r.recipient === 'admin_users')).toHaveLength(1);
    });
  });

  describe('BAL-688 payout.recorded payee routing', () => {
    function firing(
      payload: Record<string, unknown>,
      data: Record<string, unknown> = {}
    ): NotificationRule[] {
      const rules = notificationRules['payout.recorded'];
      if (rules === undefined) throw new Error('payout.recorded has no rules');
      const context: RuleContext = { event: 'payout.recorded', payload, data };
      return rules.filter((r) => r.condition === undefined || r.condition(context));
    }

    it('with a payee agency that has billing holders, only the agency_billing_admins pair fires', () => {
      const fired = firing(
        { agencyId: 'agency-1', expertProfileId: 'profile-1' },
        { agencyBillingUserIds: ['owner-1'] }
      );
      expect(fired.map((r) => [r.channel, r.recipient, r.template])).toEqual([
        ['email', 'agency_billing_admins', 'payout-recorded'],
        ['in-app', 'agency_billing_admins', 'payout-recorded'],
      ]);
    });

    it.each([
      ['an empty holder list', { agencyBillingUserIds: [] }],
      ['no hydrated holder list', {}],
    ])('with a payee agency but %s, the delivering expert is told instead', (_label, data) => {
      const fired = firing({ agencyId: 'agency-1', expertProfileId: 'profile-1' }, data);
      expect(fired.map((r) => [r.channel, r.recipient, r.template])).toEqual([
        ['email', 'expert', 'payout-recorded'],
        ['in-app', 'expert', 'payout-recorded'],
      ]);
    });

    it.each([[{ agencyId: null }], [{}]])(
      'with no payee agency (%j), only the expert pair fires, as before',
      (extra) => {
        const fired = firing({ expertProfileId: 'profile-1', ...extra });
        expect(fired.map((r) => [r.channel, r.recipient, r.template])).toEqual([
          ['email', 'expert', 'payout-recorded'],
          ['in-app', 'expert', 'payout-recorded'],
        ]);
      }
    );
  });

  describe('BAL-688 agency.payout_details_needed', () => {
    it('is an email + in-app pair to the agency billing holders, with no SMS and no condition', () => {
      const rules = notificationRules['agency.payout_details_needed'];
      expect(rules).toHaveLength(2);
      expect(rules?.map((r) => [r.channel, r.recipient, r.template])).toEqual([
        ['email', 'agency_billing_admins', 'agency-payout-details-needed'],
        ['in-app', 'agency_billing_admins', 'agency-payout-details-needed'],
      ]);
      expect(rules?.every((r) => r.condition === undefined)).toBe(true);
    });

    it('has an email and an in-app template registered', () => {
      expect(getEmailTemplate('agency-payout-details-needed', {}).subject).toContain('approved');
      expect(getInAppTemplate('agency-payout-details-needed', {}).actionUrl).toBe(
        '/expert/settings?tab=payouts'
      );
    });
  });

  describe('BAL-374 onboarding.reminder', () => {
    it('is a single email/self rule with the onboarding-reminder template (no in-app)', () => {
      const rules = notificationRules['onboarding.reminder'];
      expect(rules).toBeDefined();
      expect(rules).toHaveLength(1);
      expect(rules![0]).toMatchObject({
        channel: 'email',
        recipient: 'self',
        template: 'onboarding-reminder',
        timing: 'immediate',
        priority: 'normal',
      });
      // Email ONLY — the un-onboarded user has no in-app surface (no bell).
      expect(rules!.some((r) => r.channel !== 'email')).toBe(false);
      // Single unconditioned rule — fires for all three cadence steps.
      expect(rules![0].condition).toBeUndefined();
    });
  });

  describe('BAL-386 proposal.shared', () => {
    it('resolves to exactly one email / email_address / proposal-shared rule (no expert notification)', () => {
      const rules = notificationRules['proposal.shared'];
      expect(rules).toBeDefined();
      expect(rules).toHaveLength(1);
      expect(rules![0]).toMatchObject({
        channel: 'email',
        recipient: 'email_address',
        template: 'proposal-shared',
        timing: 'immediate',
        priority: 'normal',
      });
      // Email ONLY to the external colleague — never in-app/SMS, never the expert.
      expect(rules!.some((r) => r.channel !== 'email')).toBe(false);
      expect(rules![0].condition).toBeUndefined();
    });
  });

  describe('BAL-391 action_item.assigned', () => {
    it('gives each side email + in-app, one shared template, no admin fan-out', () => {
      const rules = notificationRules['action_item.assigned'];
      expect(rules).toBeDefined();
      // client (email + in-app) + expert (email + in-app) = 4 conditioned rules.
      expect(rules).toHaveLength(4);
      for (const rule of rules!) {
        expect(rule.template).toBe('action-item-assigned');
        expect(rule.timing).toBe('immediate');
        expect(rule.condition).toBeDefined();
      }
      expect(rules!.map((r) => r.recipient).sort((a, b) => a.localeCompare(b))).toEqual([
        'client',
        'client',
        'expert',
        'expert',
      ]);
      // Assignee-only — the admins are never a recipient.
      expect(rules!.some((r) => r.recipient === 'admin_users')).toBe(false);
      // No SMS — each side gets email + in-app.
      expect(rules!.filter((r) => r.channel === 'email')).toHaveLength(2);
      expect(rules!.filter((r) => r.channel === 'in-app')).toHaveLength(2);
    });

    it('routes by payload.assigneeParty — only the assigned side fires', () => {
      const rules = notificationRules['action_item.assigned']!;
      const clientRule = rules.find((r) => r.recipient === 'client')!;
      const expertRule = rules.find((r) => r.recipient === 'expert')!;

      const toClient = {
        event: 'action_item.assigned',
        payload: { assigneeParty: 'client' },
        data: {},
      };
      expect(clientRule.condition!(toClient)).toBe(true);
      expect(expertRule.condition!(toClient)).toBe(false);

      const toExpert = {
        event: 'action_item.assigned',
        payload: { assigneeParty: 'expert' },
        data: {},
      };
      expect(clientRule.condition!(toExpert)).toBe(false);
      expect(expertRule.condition!(toExpert)).toBe(true);
    });
  });

  describe('BAL-412 (ADR-1044 §7, D8) session.missed_call', () => {
    it('gives each of the two recipients (self, expert) email + in-app — 4 rules, no admin fan-out', () => {
      const rules = notificationRules['session.missed_call'];
      expect(rules).toBeDefined();
      expect(rules).toHaveLength(4); // (self: email+in-app) + (expert: email+in-app)
      expect(rules!.map((r) => r.recipient).sort((a, b) => a.localeCompare(b))).toEqual([
        'expert',
        'expert',
        'self',
        'self',
      ]);
      expect(rules!.filter((r) => r.channel === 'email')).toHaveLength(2);
      expect(rules!.filter((r) => r.channel === 'in-app')).toHaveLength(2);
      // No SMS, no admin fan-out.
      expect(rules!.some((r) => r.channel === 'sms')).toBe(false);
      expect(rules!.some((r) => r.recipient === 'admin_users')).toBe(false);
      expect(rules!.some((r) => r.recipient === 'company_billing_admins')).toBe(false);
    });

    it('uses the distinct apologetic/factual templates per recipient', () => {
      const rules = notificationRules['session.missed_call']!;
      const selfRules = rules.filter((r) => r.recipient === 'self');
      const expertRules = rules.filter((r) => r.recipient === 'expert');
      expect(selfRules.every((r) => r.template === 'session-missed-call-client')).toBe(true);
      expect(expertRules.every((r) => r.template === 'session-missed-call-expert')).toBe(true);
    });

    it('is UNCONDITIONED — both recipients always fire (a missed call always names both parties)', () => {
      const rules = notificationRules['session.missed_call']!;
      expect(rules.every((r) => r.condition === undefined)).toBe(true);
    });
  });

  describe('BAL-390 review & rating', () => {
    /** Narrow by destructure + guard — `noUncheckedIndexedAccess` is on. */
    function rulesFor(event: string): NotificationRule[] {
      const rules = notificationRules[event];
      if (rules === undefined) throw new Error(`no rules registered for ${event}`);
      return rules;
    }

    it('review.reminder: EMAIL ONLY to the reviewer (recipient self, template review-nudge)', () => {
      const rules = rulesFor('review.reminder');
      expect(rules).toHaveLength(1);
      const [rule] = rules;
      expect(rule).toMatchObject({
        channel: 'email',
        recipient: 'self',
        template: 'review-nudge',
        timing: 'immediate',
        priority: 'normal',
      });
      // The ask IS the in-email star row — an in-app copy would carry neither stars
      // nor token, so there must not be one.
      expect(rules.some((r) => r.channel !== 'email')).toBe(false);
      expect(rule?.condition).toBeUndefined();
    });

    it('does NOT collide with BAL-338 engagement.review_reminder', () => {
      // The regression guard for the naming collision this ticket had to walk around:
      // two different events, two different templates, neither consolidated.
      const legacy = rulesFor('engagement.review_reminder');
      for (const rule of legacy) {
        expect(rule.template).toBe('engagement-review-reminder-client');
      }
      expect(legacy.map((r) => r.recipient)).toEqual(['client', 'client']);
      for (const rule of rulesFor('review.reminder')) {
        expect(rule.template).not.toBe('engagement-review-reminder-client');
      }
    });

    it('engagement.case_closed: 4 rules total, client + expert pairs, no admin fan-out', () => {
      const rules = rulesFor('engagement.case_closed');
      expect(rules).toHaveLength(4);
      expect(rules.some((r) => r.recipient === 'admin_users')).toBe(false);
    });

    it('engagement.case_closed: client email + in-app, gated on recipientId', () => {
      const rules = rulesFor('engagement.case_closed').filter((r) => r.recipient === 'client');
      expect(rules).toHaveLength(2);
      for (const rule of rules) {
        expect(rule.template).toBe('engagement-case-closed-client');
        expect(rule.timing).toBe('immediate');
        expect(rule.condition).toBeDefined();
      }
      expect(rules.map((r) => r.channel).sort((a, b) => a.localeCompare(b))).toEqual([
        'email',
        'in-app',
      ]);
    });

    it('engagement.case_closed skips when no client-side reviewer resolved', () => {
      const [rule] = rulesFor('engagement.case_closed').filter((r) => r.recipient === 'client');
      const condition = rule?.condition;
      expect(condition).toBeDefined();
      const base = { event: 'engagement.case_closed', data: {} };
      expect(condition?.({ ...base, payload: { recipientId: 'user-1' } })).toBe(true);
      expect(condition?.({ ...base, payload: {} })).toBe(false);
    });

    it('engagement.case_closed: expert email + in-app, gated to auto_inactive only (BAL-572)', () => {
      const rules = rulesFor('engagement.case_closed').filter((r) => r.recipient === 'expert');
      expect(rules).toHaveLength(2);
      for (const rule of rules) {
        expect(rule.template).toBe('engagement-case-closed-expert');
        expect(rule.timing).toBe('immediate');
        expect(rule.condition).toBeDefined();
      }
      expect(rules.map((r) => r.channel).sort((a, b) => a.localeCompare(b))).toEqual([
        'email',
        'in-app',
      ]);
    });

    it('engagement.case_closed: the expert arm never fires for a deliberate resolve', () => {
      const [rule] = rulesFor('engagement.case_closed').filter((r) => r.recipient === 'expert');
      const condition = rule?.condition;
      expect(condition).toBeDefined();
      const base = { event: 'engagement.case_closed', data: {} };
      expect(condition?.({ ...base, payload: { closeReason: 'auto_inactive' } })).toBe(true);
      expect(condition?.({ ...base, payload: { closeReason: 'resolved' } })).toBe(false);
      expect(condition?.({ ...base, payload: {} })).toBe(false);
    });

    it('engagement.accepted now emails the ACCEPTING client too (recipient self)', () => {
      // BAL-390 deliberately overturns BAL-338's "No client recipient (they just
      // acted)": actor-gets-a-receipt is the house pattern at money moments
      // (payment.charged / credit.topup.completed / promo.redeemed).
      const rules = rulesFor('engagement.accepted');
      expect(rules).toHaveLength(5);
      const selfRules = rules.filter((r) => r.recipient === 'self');
      expect(selfRules).toHaveLength(1);
      const [selfRule] = selfRules;
      expect(selfRule).toMatchObject({
        channel: 'email',
        template: 'engagement-accepted-client',
        timing: 'immediate',
      });
      // The expert + admin fan-out is untouched.
      expect(rules.filter((r) => r.recipient === 'expert')).toHaveLength(2);
      expect(rules.filter((r) => r.recipient === 'admin_users')).toHaveLength(2);
    });

    it('engagement.accepted client email is gated on payload.userId', () => {
      const rules = rulesFor('engagement.accepted');
      const selfRule = rules.find((r) => r.recipient === 'self');
      const condition = selfRule?.condition;
      expect(condition).toBeDefined();
      const base = { event: 'engagement.accepted', data: {} };
      expect(condition?.({ ...base, payload: { userId: 'user-1' } })).toBe(true);
      // An older publisher that supplies no acting user must skip, not send a
      // half-populated acceptance record.
      expect(condition?.({ ...base, payload: {} })).toBe(false);
    });

    it('engagement.auto_accepted keeps its rule unchanged (the star row is fused, not added)', () => {
      const rules = rulesFor('engagement.auto_accepted');
      expect(rules).toHaveLength(6);
      const clientRules = rules.filter((r) => r.recipient === 'client');
      expect(clientRules).toHaveLength(2);
      for (const rule of clientRules) {
        expect(rule.template).toBe('engagement-auto-accepted-client');
      }
    });
  });

  describe('BAL-408 / ADR-1044 guest participation', () => {
    /** Narrow by destructure + guard — `noUncheckedIndexedAccess` is on. */
    function guestRulesFor(event: string): NotificationRule[] {
      const rules = notificationRules[event];
      if (rules === undefined) throw new Error(`no rules registered for ${event}`);
      return rules;
    }

    it('meeting.guest_invited: EMAIL ONLY, to the external `email_address`', () => {
      // ⚠ The recipient is an EXTERNAL person with no Balo user row, so there is no `self` /
      // `client` / `expert` to hydrate and no in-app surface to render on. The dispatcher
      // reads `payload.recipientEmail` — the `expert.referral_invited` / `proposal.shared`
      // path. ⚠ AND EXACTLY ONE RULE: the payload carries that guest's RAW join token, and a
      // second rule (or a fan-out recipient kind) would share one payload across recipients.
      const rules = guestRulesFor('meeting.guest_invited');

      expect(rules).toHaveLength(1);
      const [rule] = rules;
      expect(rule).toMatchObject({
        channel: 'email',
        recipient: 'email_address',
        template: 'meeting-guest-invited',
        timing: 'immediate',
        priority: 'normal',
      });
      expect(rule?.condition).toBeUndefined();
    });

    it('meeting.guest_added: IN-APP ONLY, to `meeting_party_participants`', () => {
      // ⚠ THE ID LIST IS RESOLVED BY THE PUBLISHER (`payload.recipientUserIds`), never by
      // `engine/resolver.ts` — which is what keeps a `meeting_guests` read out of the
      // notification engine. IN-APP only: an email per added colleague would be noise.
      const rules = guestRulesFor('meeting.guest_added');

      expect(rules).toHaveLength(1);
      const [rule] = rules;
      expect(rule).toMatchObject({
        channel: 'in-app',
        recipient: 'meeting_party_participants',
        template: 'meeting-guest-added',
        timing: 'immediate',
      });
      // Deliberately NOT critical, and deliberately not emailed.
      expect(rules.some((r) => r.channel === 'email')).toBe(false);
    });

    it('meeting.guest_removed: EMAIL ONLY, to that person and only that person', () => {
      const rules = guestRulesFor('meeting.guest_removed');

      expect(rules).toHaveLength(1);
      const [rule] = rules;
      expect(rule).toMatchObject({
        channel: 'email',
        recipient: 'email_address',
        template: 'meeting-guest-removed',
        timing: 'immediate',
        priority: 'normal',
      });
      // ⚠ No same-party FYI on removal. Adding one would tell the roster about a colleague's
      // withdrawal, which is the inviter's business to communicate, not the engine's.
      expect(rules.some((r) => r.recipient === 'meeting_party_participants')).toBe(false);
    });

    /**
     * ⚠⚠ BAL-436 — THE SHAPE TEST FOR THE RE-SEND, AND IT IS A **SAFETY** PROPERTY RATHER THAN
     * A TIDINESS ONE. `meeting.guest_link_resent`'s payload carries a freshly ROTATED RAW join
     * token, and the dispatcher shares ONE payload across a fan-out. So a second rule here — or
     * a fan-out recipient kind such as `meeting_party_participants` — would email a live
     * credential for a stranger's row to every member of the meeting's party. Without this
     * test that widening ships green: the rule table has no type-level bound on recipient kind.
     */
    it('⚠⚠ meeting.guest_link_resent: EMAIL ONLY, to that person and NOBODY else', () => {
      const rules = guestRulesFor('meeting.guest_link_resent');

      expect(rules).toHaveLength(1);
      const [rule] = rules;
      expect(rule).toMatchObject({
        channel: 'email',
        recipient: 'email_address',
        template: 'meeting-guest-link-resent',
        timing: 'immediate',
        priority: 'normal',
      });
      // ⚠ NO CONDITION. A conditional rule is one a future edit can make not fire at all —
      // and the whole point of this event is that somebody is stuck outside a live call.
      expect(rule?.condition).toBeUndefined();
      // ⚠⚠ NOT A FAN-OUT, RESTATED AS ITS OWN ASSERTION so widening the recipient fails here
      // rather than in production. `email_address` reads `payload.recipientEmail` — exactly one
      // external inbox, the one that row belongs to.
      expect(rules.every((r) => r.recipient === 'email_address')).toBe(true);
      expect(rules.some((r) => r.channel === 'in-app')).toBe(false);
    });

    /**
     * ⚠⚠ BAL-442 — THE SHAPE TEST FOR THE LOBBY RE-ENTRY LINK, AND IT IS A SAFETY PROPERTY FOR
     * THE SAME REASON `meeting.guest_link_resent`'s IS. The payload carries a freshly ROTATED
     * RAW join token; a fan-out or a second rule here would email a stranger's live credential
     * to more than the one address it belongs to.
     */
    it('⚠⚠ meeting.guest_reentry_link_sent: EMAIL ONLY, to that person and NOBODY else', () => {
      const rules = guestRulesFor('meeting.guest_reentry_link_sent');

      expect(rules).toHaveLength(1);
      const [rule] = rules;
      expect(rule).toMatchObject({
        channel: 'email',
        recipient: 'email_address',
        template: 'meeting-guest-reentry-link',
        timing: 'immediate',
        priority: 'normal',
      });
      // ⚠ NO CONDITION — a conditional rule is one a future edit can make not fire at all.
      expect(rule?.condition).toBeUndefined();
      // ⚠⚠ NOT A FAN-OUT, RESTATED AS ITS OWN ASSERTION so widening the recipient fails here
      // rather than in production.
      expect(rules.every((r) => r.recipient === 'email_address')).toBe(true);
      expect(rules.some((r) => r.channel === 'in-app')).toBe(false);
    });

    it('⚠ there is NO rule key for admit or deny — and that is a product decision', () => {
      // The person is standing in the lobby watching the UI: an email after a DENY is
      // hostile, and one after an ADMIT is redundant with the door opening in front of them.
      // A rule added here would be a regression, not a gap.
      const guestKeys = Object.keys(notificationRules)
        .filter((key) => key.startsWith('meeting.guest'))
        .sort((a, b) => a.localeCompare(b));

      expect(guestKeys).toEqual([
        'meeting.guest_added',
        'meeting.guest_invited',
        // ⚠ BAL-436. A RE-SEND is not an admit: it is a host deliberately asking us to mail a
        // fresh credential to somebody who is already through the door and stuck outside the
        // room. The email IS the act, so it has a rule — which is the opposite of the two
        // decisions below, where the door opening in front of the person IS the notification.
        'meeting.guest_link_resent',
        // ⚠ BAL-442. A lobby guest recovered their OWN link — the email IS the act, same
        // reasoning as `meeting.guest_link_resent` above. Sorts here under `localeCompare`:
        // after the shared `meeting.guest_` prefix, `link_resent` < `reentry_link_sent` <
        // `removed` (`l` < `r`, then `ree` < `rem`).
        'meeting.guest_reentry_link_sent',
        'meeting.guest_removed',
        // ⚠ BAL-409. A booked consultation MOVED — the guest is not in a lobby for this one,
        // they are told by email ahead of time, same reasoning as `meeting.guest_invited`.
        'meeting.guest_rescheduled',
      ]);
      for (const key of [
        'meeting.guest_admitted',
        'meeting.guest_denied',
        'meeting.guest_admission_decided',
      ]) {
        expect(notificationRules[key]).toBeUndefined();
      }
    });

    it('⚠ `meeting_party_participants` is used by the guest FYI, the BAL-134 client nudge, BAL-411, BAL-410 and the expert handover', () => {
      // A new fan-out KIND is a dispatcher branch; pinning its consumers means a future reuse
      // has to come past this test and state itself. BAL-134 is the SECOND consumer and BAL-411
      // is the THIRD/FOURTH: both the proposal-sent notice and its unanswered reminder fan out
      // to the client company's members the same way — resolved by the PUBLISHER (or the
      // fire-time recheck) into `payload.recipientUserIds`, keeping a membership read out of
      // `engine/resolver.ts`.
      //
      // ⚠ BAL-410 IS THE FIFTH, AND IT IS THE REUSE THIS GUARD EXISTS TO MAKE DELIBERATE. A
      // cancel initiated by the EXPERT or by a platform ADMIN has no single client user id to
      // put in `payload.recipientId`, so `recipient: 'client'` cannot reach the client at all —
      // this kind is what delivers the ticket's "Cancelled by expert → client → email +
      // in-app". Chosen over inventing a new recipient kind precisely because its contract
      // (publisher-resolved list, no membership read in the engine) already fits.
      //
      // `engagement.expert_reassigned` is the sixth: the client side of an engagement handed to a
      // different expert, with the same publisher-resolved list. `proposal.expert_reassigned`
      // is the seventh: the client side of an open proposal handed to a teammate.
      const users = Object.entries(notificationRules)
        .filter(([, rules]) => rules.some((r) => r.recipient === 'meeting_party_participants'))
        .map(([event]) => event);

      expect(users).toEqual([
        'booking.cancelled',
        'reschedule_proposal.sent',
        'reschedule_proposal.unanswered',
        'engagement.expert_reassigned',
        'proposal.expert_reassigned',
        'meeting.guest_added',
        'meeting.client_absent',
      ]);
    });

    /**
     * ⚠⚠ BAL-134 — THE CLIENT NUDGE HAS **NO SMS ARM**, AND ITS ABSENCE IS ASSERTED (D13). The
     * AC says "SMS + in-app"; two INDEPENDENT structural blocks in the shipped code make it
     * unbuildable: `processSmsJob` resolves the number from
     * `usersRepository.findById(payload.recipientId).phone` (a guest or delegate with no user
     * row is unreachable BY CONSTRUCTION), and the `recipientPhoneVerified` gate reads
     * `ctx.data.user`, which the resolver hydrates only on the SINGLE-RECIPIENT path — never on
     * a fan-out, which is what this nudge is. Adding an SMS arm before those are fixed would
     * queue jobs that can never resolve a number, so this test is the guard rather than a note.
     */
    it('⚠ `meeting.client_absent` ships in-app + email and NO sms (D13 — deferred, not dropped)', () => {
      const rules = notificationRules['meeting.client_absent'] ?? [];

      expect(rules.map((r) => r.channel).sort((a, b) => a.localeCompare(b))).toEqual([
        'email',
        'in-app',
      ]);
      expect(rules.some((r) => r.channel === 'sms')).toBe(false);
      expect(rules.every((r) => r.template === 'meeting-client-absent')).toBe(true);
    });

    /**
     * ⚠ THE BALO-STAFF PATH IS THE SHIPPED `recipient: 'admin'` ONE — the ticket's "this may
     * need a separate path rather than a new template" is wrong. `dispatcher.ts` resolves it to
     * the literal `OPS_NOTIFICATION_EMAIL`; the precedent is `project.match_requested`.
     */
    it('⚠ `meeting.expert_absent` is a CRITICAL admin email — the shipped ops path, not a new one', () => {
      expect(notificationRules['meeting.expert_absent']).toEqual([
        {
          channel: 'email',
          recipient: 'admin',
          template: 'meeting-expert-absent-admin',
          timing: 'immediate',
          priority: 'critical',
        },
      ]);
    });
  });

  /**
   * BAL-549 — the WHOLE array, not `objectContaining`: a stray channel/recipient/template change
   * must go red here, exactly the `meeting.expert_absent` form above.
   */
  it('expert.application_declined has exactly one email rule, recipient self, template expert-application-declined', () => {
    expect(notificationRules['expert.application_declined']).toEqual([
      {
        channel: 'email',
        recipient: 'self',
        template: 'expert-application-declined',
        timing: 'immediate',
        priority: 'critical',
      },
    ]);
  });

  /**
   * BAL-593 — the WHOLE array, not `objectContaining`, same as the `expert.application_declined`
   * pin above: a stray channel/recipient/template/priority change must go red here.
   */
  it('expert.application_edited has exactly one email rule, recipient self, template expert-application-edited, priority normal', () => {
    expect(notificationRules['expert.application_edited']).toEqual([
      {
        channel: 'email',
        recipient: 'self',
        template: 'expert-application-edited',
        timing: 'immediate',
        priority: 'normal',
      },
    ]);
  });

  it('all rules use timing immediate', () => {
    for (const [, rules] of Object.entries(notificationRules)) {
      for (const rule of rules) {
        expect(rule.timing).toBe('immediate');
      }
    }
  });

  it('all rules use a valid notification channel', () => {
    const validChannels = ['email', 'sms', 'in-app'];
    for (const [, rules] of Object.entries(notificationRules)) {
      for (const rule of rules) {
        expect(validChannels).toContain(rule.channel);
      }
    }
  });

  describe('BAL-655 SMS recipient side', () => {
    const allRules = Object.values(notificationRules).flat();

    it('every sms rule declares recipientSide', () => {
      const smsRules = allRules.filter((r) => r.channel === 'sms');
      expect(smsRules.length).toBeGreaterThan(0);
      for (const rule of smsRules) {
        expect(['client', 'expert']).toContain(rule.recipientSide);
      }
    });

    it('the shipped sms rules carry the side their recipient acts on', () => {
      const templates = allRules
        .filter((r) => r.channel === 'sms')
        .map((r) => `${r.template}:${r.recipientSide}`)
        .sort((a, b) => a.localeCompare(b));
      expect(templates).toEqual([
        'call-ringing-sms-client:client',
        'call-ringing-sms-expert:expert',
        'engagement-expert-reassigned-sms:client',
        'meeting-waiting-sms-client:client',
        'meeting-waiting-sms-expert:expert',
        'reschedule-proposal-sent-sms:client',
        'session-grace-entered-sms:client',
        'session-near-wrap-sms:client',
      ]);
    });

    it('non-sms rules never declare recipientSide', () => {
      const offenders = allRules.filter(
        (r) => r.channel !== 'sms' && r.recipientSide !== undefined
      );
      expect(offenders).toEqual([]);
    });
  });

  describe('BAL-411 reschedule proposal events', () => {
    it('reschedule_proposal.sent ships email + in-app + a CONDITIONED, CRITICAL sms arm', () => {
      const rules = notificationRules['reschedule_proposal.sent'] ?? [];
      expect(rules).toHaveLength(3);
      expect(rules.every((r) => r.recipient === 'meeting_party_participants')).toBe(true);
      expect(
        rules.every(
          (r) =>
            r.template === 'reschedule-proposal-sent' ||
            r.template === 'reschedule-proposal-sent-sms'
        )
      ).toBe(true);

      const sms = rules.find((r) => r.channel === 'sms');
      expect(sms).toBeDefined();
      expect(sms!.priority).toBe('critical');
      expect(sms!.template).toBe('reschedule-proposal-sent-sms');
      expect(sms!.condition).toBeDefined();

      const email = rules.find((r) => r.channel === 'email');
      const inApp = rules.find((r) => r.channel === 'in-app');
      expect(email?.condition).toBeUndefined();
      expect(inApp?.condition).toBeUndefined();
    });

    it('the sms arm fires ONLY when hoursToStart < 2', () => {
      const rules = notificationRules['reschedule_proposal.sent'] ?? [];
      const sms = rules.find((r) => r.channel === 'sms')!;
      const base = { event: 'reschedule_proposal.sent', data: {} };
      expect(sms.condition!({ ...base, payload: { hoursToStart: 1.9 } })).toBe(true);
      expect(sms.condition!({ ...base, payload: { hoursToStart: 2 } })).toBe(false);
      expect(sms.condition!({ ...base, payload: { hoursToStart: 5 } })).toBe(false);
      expect(sms.condition!({ ...base, payload: {} })).toBe(false);
    });

    // Item 5 — the publisher now emits a FRACTIONAL `hoursToStart` (never `Math.round`ed), so
    // the boundary this condition actually has to hold at run time is a fraction just under 2,
    // not the whole number `1.9` above. Pin it precisely: a propose at 1h50m out (1.8333h,
    // exactly what `Math.round` used to bump to 2) must still fire, and 2.0 exactly must not.
    it('boundary: 1.99 fires, 2.0 exactly does not', () => {
      const rules = notificationRules['reschedule_proposal.sent'] ?? [];
      const sms = rules.find((r) => r.channel === 'sms')!;
      const base = { event: 'reschedule_proposal.sent', data: {} };
      expect(sms.condition!({ ...base, payload: { hoursToStart: 1.99 } })).toBe(true);
      expect(sms.condition!({ ...base, payload: { hoursToStart: 11 / 6 } })).toBe(true); // 1h50m
      expect(sms.condition!({ ...base, payload: { hoursToStart: 2.0 } })).toBe(false);
    });

    it('reschedule_proposal.declined ships email + in-app to the expert, no sms, no admin fan-out', () => {
      const rules = notificationRules['reschedule_proposal.declined'] ?? [];
      expect(rules).toHaveLength(2);
      expect(rules.every((r) => r.recipient === 'expert')).toBe(true);
      expect(rules.every((r) => r.template === 'reschedule-proposal-declined')).toBe(true);
      expect(rules.map((r) => r.channel).sort((a, b) => a.localeCompare(b))).toEqual([
        'email',
        'in-app',
      ]);
    });

    it('reschedule_proposal.unanswered is IN-APP ONLY, to meeting_party_participants', () => {
      expect(notificationRules['reschedule_proposal.unanswered']).toEqual([
        {
          channel: 'in-app',
          recipient: 'meeting_party_participants',
          template: 'reschedule-proposal-unanswered',
          timing: 'immediate',
        },
      ]);
    });
  });

  describe('BAL-283 conversation call-CTA events', () => {
    it('conversation.availability_shared: client email + in-app, both gated on the 24h window', () => {
      const rules = notificationRules['conversation.availability_shared'] ?? [];
      expect(rules).toHaveLength(2);
      expect(rules.every((r) => r.recipient === 'client')).toBe(true);
      expect(rules.every((r) => r.template === 'availability-shared-client')).toBe(true);
      expect(rules.map((r) => r.channel).sort((a, b) => a.localeCompare(b))).toEqual([
        'email',
        'in-app',
      ]);
      expect(rules.every((r) => r.condition !== undefined)).toBe(true);
    });

    it('the 24h re-notify condition: null previous fires, elapsed fires, not-yet-elapsed does not', () => {
      const rules = notificationRules['conversation.availability_shared'] ?? [];
      const condition = rules[0]?.condition;
      expect(condition).toBeDefined();
      const base = { event: 'conversation.availability_shared', data: {} };

      // First share — no previous instant.
      expect(
        condition!({
          ...base,
          payload: { sharedAtIso: '2026-08-25T00:00:00.000Z', previousSharedAtIso: null },
        })
      ).toBe(true);

      // Exactly 24h — fires (>=).
      expect(
        condition!({
          ...base,
          payload: {
            sharedAtIso: '2026-08-25T00:00:00.000Z',
            previousSharedAtIso: '2026-08-24T00:00:00.000Z',
          },
        })
      ).toBe(true);

      // 23h59m — does not fire.
      expect(
        condition!({
          ...base,
          payload: {
            sharedAtIso: '2026-08-25T00:00:00.000Z',
            previousSharedAtIso: '2026-08-24T00:01:00.000Z',
          },
        })
      ).toBe(false);

      // Unparseable — fails OPEN (fires).
      expect(
        condition!({
          ...base,
          payload: { sharedAtIso: '2026-08-25T00:00:00.000Z', previousSharedAtIso: 'not-a-date' },
        })
      ).toBe(true);
    });

    /**
     * ⚠ TUPLES, NOT SETS (round-1 W6). The original assertions checked that every rule's
     * recipient was one of {client, expert} and every template one of {client, expert} —
     * INDEPENDENTLY. That would have passed with the recipients and templates CROSSED, mailing
     * the client the expert's copy and vice versa. The (channel, recipient, template) triple is
     * the only thing that actually pins the fan-out.
     */
    it('conversation.intro_call_booked: the four (channel, recipient, template) triples, PAIRED', () => {
      const rules = notificationRules['conversation.intro_call_booked'] ?? [];
      expect(
        rules.map((r) => ({ channel: r.channel, recipient: r.recipient, template: r.template }))
      ).toEqual([
        { channel: 'email', recipient: 'client', template: 'intro-call-booked-client' },
        { channel: 'in-app', recipient: 'client', template: 'intro-call-booked-client' },
        { channel: 'email', recipient: 'expert', template: 'intro-call-booked-expert' },
        { channel: 'in-app', recipient: 'expert', template: 'intro-call-booked-expert' },
      ]);
      // No SMS, no admin fan-out — an intro call is not the ~2h-reminder-worthy commitment a
      // reschedule proposal is.
      expect(rules.some((r) => r.channel === 'sms')).toBe(false);
      expect(rules.some((r) => r.recipient === 'party_admins')).toBe(false);
      // Booking is unconditional — the 24h window belongs to the SHARE event only.
      expect(rules.every((r) => r.condition === undefined)).toBe(true);
    });

    it('conversation.availability_shared: both arms carry the SAME condition instance', () => {
      const rules = notificationRules['conversation.availability_shared'] ?? [];
      // ⚠ IDENTITY, not "both are defined" (round-1 W6). If the email arm were gated and the
      // in-app arm were not — or the two used different predicates — the boundary table above
      // would still pass while a re-share silently produced an in-app row every 61 seconds.
      expect(rules[0]?.condition).toBe(rules[1]?.condition);
      expect(
        rules.map((r) => ({ channel: r.channel, recipient: r.recipient, template: r.template }))
      ).toEqual([
        { channel: 'email', recipient: 'client', template: 'availability-shared-client' },
        { channel: 'in-app', recipient: 'client', template: 'availability-shared-client' },
      ]);
    });

    /**
     * ⚠ THE DOCUMENTED TRADEOFF, PINNED AS BEHAVIOUR (round-1 LOW). The window is measured from
     * the last *SHARE*, not the last successful *SEND*, and `stampAvailabilityShared` advances
     * the anchor whether or not delivery happened. So an expert who clicks "Share again" every
     * 23 hours NEVER re-notifies the client, forever. That is an availability-of-notification
     * tradeoff the rule's own docblock accepts (and the reason the expert's toast is worded to
     * never claim the client was emailed) — this test exists so it can never become an
     * accidental regression that nobody notices.
     */
    it('a 23h re-share loop never re-notifies — the accepted last-SHARE tradeoff', () => {
      const rules = notificationRules['conversation.availability_shared'] ?? [];
      const condition = rules[0]?.condition;
      expect(condition).toBeDefined();

      const TWENTY_THREE_HOURS_MS = 23 * 60 * 60 * 1000;
      let previous = Date.parse('2026-08-25T00:00:00.000Z');
      const fired: boolean[] = [];
      for (let click = 0; click < 5; click++) {
        const sharedAt = previous + TWENTY_THREE_HOURS_MS;
        fired.push(
          condition!({
            event: 'conversation.availability_shared',
            data: {},
            payload: {
              sharedAtIso: new Date(sharedAt).toISOString(),
              previousSharedAtIso: new Date(previous).toISOString(),
            },
          })
        );
        // The stamp advances on EVERY click, delivered or not — that is the whole tradeoff.
        previous = sharedAt;
      }
      expect(fired).toEqual([false, false, false, false, false]);
    });
  });

  describe('booking.funding_blocked (BAL-478)', () => {
    it('is exactly two rules — email + in-app, both company_billing_admins, no SMS', () => {
      const rules = notificationRules['booking.funding_blocked'];
      expect(rules).toBeDefined();
      expect(rules).toHaveLength(2);
      for (const rule of rules!) {
        expect(rule.recipient).toBe('company_billing_admins');
        expect(rule.template).toBe('booking-funding-blocked');
        expect(rule.timing).toBe('immediate');
      }
      expect(rules!.map((r) => r.channel).sort((a, b) => a.localeCompare(b))).toEqual([
        'email',
        'in-app',
      ]);
      expect(rules!.some((r) => r.channel === 'sms')).toBe(false);
    });
  });

  describe('credit.saved_card.detached (BAL-521 §3)', () => {
    it('resolves to email + in-app on company_billing_admins with template credit-saved-card-detached, no SMS', () => {
      const rules = notificationRules['credit.saved_card.detached'];
      expect(rules).toBeDefined();
      expect(rules).toHaveLength(2);
      for (const rule of rules!) {
        expect(rule.recipient).toBe('company_billing_admins');
        expect(rule.template).toBe('credit-saved-card-detached');
        expect(rule.timing).toBe('immediate');
      }
      expect(rules!.map((r) => r.channel).sort((a, b) => a.localeCompare(b))).toEqual([
        'email',
        'in-app',
      ]);
      expect(rules!.some((r) => r.channel === 'sms')).toBe(false);
    });
  });

  describe('billing.email_changed (BAL-522)', () => {
    it('has exactly 3 rules: two company_billing_admins (email + in-app) and one email_address (email only, with a condition)', () => {
      const rules = notificationRules['billing.email_changed'];
      expect(rules).toBeDefined();
      expect(rules).toHaveLength(3);

      const fanOut = rules!.filter((r) => r.recipient === 'company_billing_admins');
      expect(fanOut).toHaveLength(2);
      for (const rule of fanOut) {
        expect(rule.template).toBe('billing-email-changed');
        expect(rule.timing).toBe('immediate');
      }
      expect(fanOut.map((r) => r.channel).sort((a, b) => a.localeCompare(b))).toEqual([
        'email',
        'in-app',
      ]);

      const previous = rules!.filter((r) => r.recipient === 'email_address');
      expect(previous).toHaveLength(1);
      expect(previous[0]?.channel).toBe('email');
      expect(previous[0]?.template).toBe('billing-email-changed-previous');
      expect(previous[0]?.condition).toBeDefined();

      expect(rules!.some((r) => r.channel === 'sms')).toBe(false);
      expect(rules!.some((r) => r.recipient === 'admin_users')).toBe(false);
    });

    it("the previous-address rule's condition fires only when payload.recipientEmail is a non-empty string", () => {
      const rules = notificationRules['billing.email_changed'];
      const previousRule = rules!.find((r) => r.recipient === 'email_address');
      expect(previousRule?.condition).toBeDefined();
      const condition = previousRule!.condition!;

      expect(
        condition({
          payload: { recipientEmail: 'old@northwind.test' },
        } as unknown as Parameters<typeof condition>[0])
      ).toBe(true);
      expect(condition({ payload: {} } as unknown as Parameters<typeof condition>[0])).toBe(false);
      expect(
        condition({
          payload: { recipientEmail: '' },
        } as unknown as Parameters<typeof condition>[0])
      ).toBe(false);
    });
  });
});

describe('Call now rules (BAL-652)', () => {
  const ctx = (event: string, payload: Record<string, unknown>): RuleContext => ({
    event,
    payload,
    data: {},
  });
  const LIVE_UNTIL = new Date(Date.now() + 120_000).toISOString();
  const firing = (event: string, payload: Record<string, unknown>): NotificationRule[] =>
    (notificationRules[event] ?? []).filter(
      (rule) => rule.condition === undefined || rule.condition(ctx(event, payload))
    );

  describe('call.ringing', () => {
    const sms = (payload: Record<string, unknown>): NotificationRule[] =>
      firing('call.ringing', payload).filter((rule) => rule.channel === 'sms');
    const bell = (payload: Record<string, unknown>): NotificationRule[] =>
      firing('call.ringing', payload).filter((rule) => rule.channel === 'in-app');

    it('sends no SMS for a stale ring whose expiresAt has passed', () => {
      const past = new Date(Date.now() - 1000).toISOString();

      expect(sms({ callerSide: 'client', reachedBy: 'sms', expiresAt: past })).toEqual([]);
    });

    it.each([undefined, 12345, 'not-a-date'])('sends no SMS when expiresAt is %s', (expiresAt) => {
      expect(sms({ callerSide: 'client', reachedBy: 'sms', expiresAt })).toEqual([]);
    });

    it('SMS to an expert callee when a client calls and the ring reached by sms', () => {
      const fired = sms({ callerSide: 'client', reachedBy: 'sms', expiresAt: LIVE_UNTIL });

      expect(fired).toHaveLength(1);
      expect(fired[0]).toMatchObject({
        channel: 'sms',
        recipient: 'callee',
        recipientSide: 'expert',
        template: 'call-ringing-sms-expert',
        priority: 'critical',
      });
    });

    it('SMS to a client callee when an expert calls and the ring reached by sms', () => {
      const fired = sms({ callerSide: 'expert', reachedBy: 'sms', expiresAt: LIVE_UNTIL });

      expect(fired).toHaveLength(1);
      expect(fired[0]).toMatchObject({
        channel: 'sms',
        recipient: 'callee',
        recipientSide: 'client',
        template: 'call-ringing-sms-client',
        priority: 'critical',
      });
    });

    it.each(['client', 'expert'])(
      'sends no SMS when the ring reached by app (%s caller)',
      (side) => {
        expect(sms({ callerSide: side, reachedBy: 'app' })).toEqual([]);
      }
    );

    it('writes a critical bell row to an expert callee when a client calls, however the ring reached them', () => {
      for (const reachedBy of ['app', 'sms']) {
        const fired = bell({ callerSide: 'client', reachedBy });

        expect(fired).toHaveLength(1);
        expect(fired[0]).toMatchObject({
          channel: 'in-app',
          recipient: 'callee',
          template: 'call-ringing-expert',
          timing: 'immediate',
          priority: 'critical',
        });
      }
    });

    it('writes a critical bell row to a client callee when an expert calls', () => {
      const fired = bell({ callerSide: 'expert', reachedBy: 'app' });

      expect(fired).toHaveLength(1);
      expect(fired[0]).toMatchObject({
        channel: 'in-app',
        recipient: 'callee',
        template: 'call-ringing-client',
        priority: 'critical',
      });
    });

    it('sends nothing when the ring side is missing', () => {
      expect(firing('call.ringing', { reachedBy: 'sms', expiresAt: LIVE_UNTIL })).toEqual([]);
    });
  });

  describe.each([
    ['meeting.waiting_for_client', 'client', 'meeting-waiting-sms-client'],
    ['meeting.waiting_for_expert', 'expert', 'meeting-waiting-sms-expert'],
  ])('%s (BAL-654)', (event, side, template) => {
    it('has exactly one unconditional SMS rule to the resolved recipient', () => {
      const rules = notificationRules[event] ?? [];

      expect(rules).toHaveLength(1);
      expect(rules[0]).toMatchObject({
        channel: 'sms',
        recipient: 'self',
        recipientSide: side,
        template,
        timing: 'immediate',
        priority: 'critical',
      });
      expect(rules[0]?.condition).toBeUndefined();
    });
  });

  describe('call.no_answer', () => {
    it('is a bell item to the callee, chosen by the caller side', () => {
      const toExpert = firing('call.no_answer', { callerSide: 'client' }).filter(
        (rule) => rule.channel === 'in-app'
      );
      const toClient = firing('call.no_answer', { callerSide: 'expert' });

      expect(toExpert).toHaveLength(1);
      expect(toExpert[0]).toMatchObject({
        channel: 'in-app',
        recipient: 'callee',
        template: 'call-missed-expert',
      });
      expect(toClient).toHaveLength(1);
      expect(toClient[0]).toMatchObject({
        channel: 'in-app',
        recipient: 'callee',
        template: 'call-missed-client',
      });
    });

    it('emails Balo staff only when the caller is the client', () => {
      const clientCall = firing('call.no_answer', { callerSide: 'client' });
      expect(clientCall.find((rule) => rule.recipient === 'admin_users')).toMatchObject({
        channel: 'email',
        template: 'call-no-answer-admin',
        priority: 'normal',
      });
      expect(
        firing('call.no_answer', { callerSide: 'expert' }).some(
          (rule) => rule.recipient === 'admin_users'
        )
      ).toBe(false);
    });

    it('keeps at least one rule, or the worker follow-up would never run', () => {
      expect((notificationRules['call.no_answer'] ?? []).length).toBeGreaterThan(0);
    });
  });

  describe('call.missed_email_due', () => {
    it('is a normal-priority email to the callee, chosen by the caller side', () => {
      const toExpert = firing('call.missed_email_due', { callerSide: 'client' });
      const toClient = firing('call.missed_email_due', { callerSide: 'expert' });

      expect(toExpert).toHaveLength(1);
      expect(toExpert[0]).toMatchObject({
        channel: 'email',
        recipient: 'callee',
        template: 'call-missed-expert',
        priority: 'normal',
      });
      expect(toClient).toHaveLength(1);
      expect(toClient[0]).toMatchObject({
        channel: 'email',
        recipient: 'callee',
        template: 'call-missed-client',
      });
    });
  });

  describe('expert.bookable_on_case', () => {
    it('is an email and an in-app row to the client, and never SMS', () => {
      const rules = firing('expert.bookable_on_case', { recipientId: 'user-1' });
      expect(rules.map((rule) => [rule.channel, rule.recipient, rule.template])).toEqual([
        ['email', 'client', 'expert-bookable-on-case-client'],
        ['in-app', 'client', 'expert-bookable-on-case-client'],
      ]);
      expect(rules.some((rule) => rule.channel === 'sms')).toBe(false);
    });

    it('does nothing without a recipient', () => {
      expect(firing('expert.bookable_on_case', {})).toHaveLength(0);
    });
  });

  it.each(['call.no_answer', 'call.missed_email_due'])('%s has no sms rule', (event) => {
    expect((notificationRules[event] ?? []).some((rule) => rule.channel === 'sms')).toBe(false);
  });

  it.each(['call.declined', 'call.stopped', 'call.connected'])('%s has no rule', (event) => {
    expect(notificationRules[event]).toBeUndefined();
  });

  /**
   * ⚠ `getInAppTemplate` DEGRADES SILENTLY on an unknown key ("You have a new notification"),
   * so a template renamed on one side only would ship a blank bell item. Each key a call rule
   * names must render through ITS OWN channel registry.
   */
  describe('every template a call rule names renders through its channel registry', () => {
    const callRules = ['call.ringing', 'call.no_answer', 'call.missed_email_due'].flatMap(
      (event) => notificationRules[event] ?? []
    );

    it.each(callRules.map((rule) => [rule.channel, rule.template] as const))(
      '%s / %s',
      (channel, template) => {
        const data = {
          ringId: 'ring-1',
          engagementId: 'eng-1',
          callCaseTitle: 'Flow migration',
          callerFirstName: 'Sandy',
          callerCompanyName: 'Northwind Industrial',
          callerPersonLabel: 'Jordan Lee @ Northwind Industrial',
          startedAt: '2026-11-17T00:41:00.000Z',
          lastMissedAtIso: '2026-11-17T00:41:00.000Z',
          calleeTimeZone: 'Australia/Melbourne',
        };
        if (channel === 'sms') {
          expect(getSmsTemplate(template, data)).toContain(
            'is calling you now about "Flow migration"'
          );
        } else if (channel === 'in-app') {
          expect(getInAppTemplate(template, data).title).toMatch(
            /^(Missed call from |.+ is calling$)/
          );
        } else {
          expect(getEmailTemplate(template, data).subject).toMatch(
            /^(You missed a call from |.+ tried to call .+)/
          );
        }
      }
    );
  });
});

describe('change order rules (BAL-622)', () => {
  function rulesFor(event: string): NotificationRule[] {
    const rules = notificationRules[event];
    if (rules === undefined) throw new Error(`no rules registered for ${event}`);
    return rules;
  }

  const summarise = (event: string): string[] =>
    rulesFor(event)
      .map((r) => `${r.recipient}:${r.channel}:${r.template}`)
      .sort((a, b) => a.localeCompare(b));

  it('change_order.requested: expert email + in-app, admin in-app', () => {
    expect(summarise('change_order.requested')).toEqual([
      'admin_users:in-app:change-order-requested-admin',
      'expert:email:change-order-requested-expert',
      'expert:in-app:change-order-requested-expert',
    ]);
  });

  it('change_order.sent: client email + in-app, admin in-app', () => {
    expect(summarise('change_order.sent')).toEqual([
      'admin_users:in-app:change-order-sent-admin',
      'client:email:change-order-sent-client',
      'client:in-app:change-order-sent-client',
      'requester:email:change-order-sent-client',
      'requester:in-app:change-order-sent-client',
    ]);
  });

  it('change_order.approved: expert email + in-app, admin EMAIL only', () => {
    expect(summarise('change_order.approved')).toEqual([
      'admin_users:email:change-order-approved-admin',
      'expert:email:change-order-approved-expert',
      'expert:in-app:change-order-approved-expert',
    ]);
  });

  it('change_order.declined: expert email + in-app, admin in-app', () => {
    expect(summarise('change_order.declined')).toEqual([
      'admin_users:in-app:change-order-declined-admin',
      'expert:email:change-order-declined-expert',
      'expert:in-app:change-order-declined-expert',
    ]);
  });

  it('change_order.answered: client email + in-app, no admin', () => {
    expect(summarise('change_order.answered')).toEqual([
      'client:email:change-order-answered-client',
      'client:in-app:change-order-answered-client',
      'requester:email:change-order-answered-client',
      'requester:in-app:change-order-answered-client',
    ]);
  });

  it('change_order.withdrawn: client in-app only', () => {
    expect(summarise('change_order.withdrawn')).toEqual([
      'client:in-app:change-order-withdrawn-client',
      'requester:in-app:change-order-withdrawn-client',
    ]);
  });

  it.each(['change_order.sent', 'change_order.answered', 'change_order.withdrawn'])(
    '%s requester rules fire only when the requester is not the owner',
    (event) => {
      const requesterRules = rulesFor(event).filter((r) => r.recipient === 'requester');
      expect(requesterRules.length).toBeGreaterThan(0);
      for (const rule of requesterRules) {
        const base = { event, data: {} };
        const distinct = { recipientId: 'owner-1', requestedByUserId: 'req-1' };
        expect(rule.condition?.({ ...base, payload: distinct })).toBe(true);
        expect(
          rule.condition?.({
            ...base,
            payload: { recipientId: 'owner-1', requestedByUserId: 'owner-1' },
          })
        ).toBe(false);
        expect(rule.condition?.({ ...base, payload: { recipientId: 'owner-1' } })).toBe(false);
      }
    }
  );

  it.each(['change_order.sent', 'change_order.answered', 'change_order.withdrawn'])(
    '%s client rules are gated on payload.recipientId',
    (event) => {
      const clientRules = rulesFor(event).filter((r) => r.recipient === 'client');
      expect(clientRules.length).toBeGreaterThan(0);
      for (const rule of clientRules) {
        const base = { event, data: {} };
        expect(rule.condition?.({ ...base, payload: { recipientId: 'user-1' } })).toBe(true);
        expect(rule.condition?.({ ...base, payload: {} })).toBe(false);
      }
    }
  );
});

describe('project.proposal_review_reminder rules (BAL-663)', () => {
  it('has exactly one rule: an immediate email to the recipient named in the payload', () => {
    const rules = notificationRules['project.proposal_review_reminder'];
    expect(rules).toEqual([
      {
        channel: 'email',
        recipient: 'self',
        template: 'project-proposal-review-reminder',
        timing: 'immediate',
        priority: 'normal',
      },
    ]);
  });

  it('names a template the email registry renders', () => {
    const built = getEmailTemplate('project-proposal-review-reminder', {
      title: 'CRM rollout',
      projectRequestId: 'req-1',
      awaitingCount: 2,
    });
    expect(built.subject).toContain('2 proposals are ready');
  });
});

describe('project.invitation_reminder rules (BAL-664)', () => {
  it('has exactly one rule: an immediate email to the recipient named in the payload', () => {
    expect(notificationRules['project.invitation_reminder']).toEqual([
      {
        channel: 'email',
        recipient: 'self',
        template: 'project-invitation-reminder',
        timing: 'immediate',
        priority: 'normal',
      },
    ]);
  });

  it('names a template the email registry renders', () => {
    const built = getEmailTemplate('project-invitation-reminder', {
      title: 'CRM rollout',
      projectRequestId: 'req-1',
      companyName: 'Northwind',
    });
    expect(built.subject).toBe('A project is waiting on your answer: CRM rollout');
  });
});

describe('proposal.accepted_by_colleague rules (BAL-696)', () => {
  const rules = notificationRules['proposal.accepted_by_colleague'] ?? [];
  const ctx = (payload: Record<string, unknown>): RuleContext => ({
    event: 'proposal.accepted_by_colleague',
    payload,
    data: {},
  });

  it('has exactly three rules and no SMS', () => {
    expect(rules).toHaveLength(3);
    expect(rules.some((rule) => rule.channel === 'sms')).toBe(false);
  });

  it('emails the contact at their address only while they hold no account', () => {
    const [rule] = rules;
    expect(rule).toMatchObject({
      channel: 'email',
      recipient: 'email_address',
      template: 'proposal-accepted-by-colleague',
      timing: 'immediate',
    });
    expect(rule?.condition?.(ctx({ recipientEmail: 'casey@northwind.example' }))).toBe(true);
    expect(rule?.condition?.(ctx({ recipientEmail: '' }))).toBe(false);
    expect(rule?.condition?.(ctx({ ownerUserId: 'u1' }))).toBe(false);
  });

  it('notifies the contact in-app only once they hold the company, with no email', () => {
    const rule = rules[1];
    expect(rule).toMatchObject({
      channel: 'in-app',
      recipient: 'owner',
      template: 'proposal-accepted-by-colleague',
    });
    expect(rule?.condition?.(ctx({ ownerUserId: 'u1' }))).toBe(true);
    expect(rule?.condition?.(ctx({ recipientEmail: 'casey@northwind.example' }))).toBe(false);
  });

  it('notifies the Balo owner in-app only when the request has one', () => {
    const rule = rules[2];
    expect(rule).toMatchObject({
      channel: 'in-app',
      recipient: 'self',
      template: 'proposal-accepted-by-colleague-balo-owner',
    });
    expect(rule?.condition?.(ctx({ recipientUserId: 'u2' }))).toBe(true);
    expect(rule?.condition?.(ctx({}))).toBe(false);
  });

  it('names templates the registries render', () => {
    expect(
      getEmailTemplate('proposal-accepted-by-colleague', { acceptorName: 'Dana' }).subject
    ).toContain('Dana accepted');
    for (const template of [
      'proposal-accepted-by-colleague',
      'proposal-accepted-by-colleague-balo-owner',
    ]) {
      expect(getInAppTemplate(template, { acceptorName: 'Dana' }).title).toContain('Dana');
    }
  });
});

describe('contact message rules (BAL-717)', () => {
  it('contact.message_submitted: one immediate email to the external inbox address, no SMS', () => {
    expect(notificationRules['contact.message_submitted']).toEqual([
      {
        channel: 'email',
        recipient: 'email_address',
        template: 'contact-message-submitted',
        timing: 'immediate',
        priority: 'normal',
      },
    ]);
    expect(() => getEmailTemplate('contact-message-submitted', {})).not.toThrow();
  });
});

describe('proposal contact rules (BAL-694)', () => {
  it('proposal.sent_to_contact: one immediate email to the external address, nothing else', () => {
    expect(notificationRules['proposal.sent_to_contact']).toEqual([
      {
        channel: 'email',
        recipient: 'email_address',
        template: 'proposal-sent-to-contact',
        timing: 'immediate',
        priority: 'normal',
      },
    ]);
  });

  it.each(['proposal.contact_opened', 'proposal.contact_unopened_reminder'] as const)(
    '%s: one immediate in-app notice to the user named in the payload, no email',
    (event) => {
      const rules = notificationRules[event];
      expect(rules).toHaveLength(1);
      expect(rules?.[0]).toMatchObject({
        channel: 'in-app',
        recipient: 'self',
        timing: 'immediate',
      });
      expect(rules?.[0]?.condition).toBeUndefined();
    }
  );

  it('request.email_reply_received: one immediate in-app notice to the owner, no email', () => {
    expect(notificationRules['request.email_reply_received']).toEqual([
      {
        channel: 'in-app',
        recipient: 'self',
        template: 'request-email-reply-received',
        timing: 'immediate',
      },
    ]);
  });

  it('names templates the registries render', () => {
    const email = getEmailTemplate('proposal-sent-to-contact', {
      proposalTitle: 'CPQ rollout',
      shareToken: 'tok',
      contactFirstName: 'Casey',
      ownerName: 'Jordan Lee',
      ownerFirstName: 'Jordan',
      expertName: 'Dana Okafor',
      expertOrgName: null,
      summary: { total: '$1', timeline: 't', payment: 'p' },
    });
    expect(email.subject).toBe('Proposal: CPQ rollout');
    for (const template of ['proposal-contact-opened', 'proposal-contact-unopened-reminder']) {
      expect(getInAppTemplate(template, { contactFirstName: 'Casey' }).title).toBeTruthy();
    }
  });
});
