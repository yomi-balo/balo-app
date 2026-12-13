import { createLogger } from '@balo/shared/logging';
import type { EmailAttachmentSpec, ProposalSenderIdentity } from '@balo/shared/notifications';
import { buildJobId, getQueue } from '../../lib/queue.js';
import { calendarInviteRecipientId, readCalendarInviteSpec } from '../calendar-invite-spec.js';
import type { DeliveryPayload } from '../channels/types.js';
import {
  notificationRules,
  type NotificationChannel,
  type NotificationRule,
  type RuleContext,
} from './rules.js';

const log = createLogger('notification-dispatcher');

/** Maps each notification channel to its BullMQ queue name. */
const CHANNEL_QUEUES: Record<NotificationChannel, string> = {
  email: 'notification-email',
  sms: 'notification-sms',
  'in-app': 'notification-in-app',
};

/**
 * Recipient kinds that resolve to a LIST of user ids (BAL-289). The dispatcher
 * fans these out into one delivery row per id, rather than the single-recipient
 * path used by everything else.
 */
const FANOUT_RECIPIENTS = new Set<NotificationRule['recipient']>([
  'non_selected_experts',
  'admin_users',
  'party_admins',
  'company_billing_admins',
  // BAL-408 — the same-party participants of one meeting (`meeting.guest_added`).
  'meeting_party_participants',
  // BAL-540 — every expert whose track was live at request-close.
  'request_track_experts',
  // BAL-631 — the delivering expert's agency owners/admins.
  'delivering_agency_admins',
  // BAL-688 — the payee agency's MANAGE_BILLING holders.
  'agency_billing_admins',
]);

/**
 * BAL-386: narrow an untyped `payload.attachments` value to a well-formed
 * `EmailAttachmentSpec[]`. Returns `undefined` when absent/empty so the
 * non-attachment path is byte-for-byte unchanged. Non-conforming entries are
 * filtered out defensively (the publish-route Zod schema is the real gate).
 */
function extractAttachments(value: unknown): EmailAttachmentSpec[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const specs = value.filter(
    (item): item is EmailAttachmentSpec =>
      typeof item === 'object' &&
      item !== null &&
      (item as { source?: unknown }).source === 'r2' &&
      typeof (item as { key?: unknown }).key === 'string' &&
      typeof (item as { filename?: unknown }).filename === 'string'
  );
  return specs.length > 0 ? specs : undefined;
}

/**
 * BAL-694 / BAL-697: narrow an untyped `payload.senderIdentity` to a well-formed
 * `ProposalSenderIdentity`. Returns `undefined` unless `displayName` and exactly ONE of
 * `replyToUserId` / `replyToAddress` are non-empty strings, so every other email keeps the plain
 * "Balo" sender and no Reply-To (the publish-route Zod schema is the real gate).
 */
function extractSenderIdentity(value: unknown): ProposalSenderIdentity | undefined {
  if (typeof value !== 'object' || value === null) return undefined;
  const { displayName, replyToUserId, replyToAddress } = value as Record<string, unknown>;
  if (typeof displayName !== 'string' || displayName === '') return undefined;
  const userId = typeof replyToUserId === 'string' && replyToUserId !== '' ? replyToUserId : null;
  const address =
    typeof replyToAddress === 'string' && replyToAddress !== '' ? replyToAddress : null;
  if (userId !== null && address === null) return { displayName, replyToUserId: userId };
  if (address !== null && userId === null) return { displayName, replyToAddress: address };
  return undefined;
}

/**
 * Build the delivery payload + job options and enqueue one channel job for a
 * single resolved recipient. Shared by both the single-recipient path and the
 * fan-out branch so dedup keys, retry policy, and logging stay identical.
 */
async function enqueueDelivery(
  rule: NotificationRule,
  context: RuleContext,
  recipientId: string,
  recipientEmail?: string
): Promise<void> {
  const base = {
    recipientId,
    recipientEmail,
    template: rule.template,
    event: context.event,
    data: context.data,
    payload: context.payload,
    ...(rule.recipientSide === undefined ? {} : { recipientSide: rule.recipientSide }),
  };

  // BAL-475 — the delivery payload's MESSAGE CLASS is decided here, once, for both the
  // fan-out and single-recipient paths that call this function. A calendar-class payload NEVER
  // carries `attachments` (ADR-1044 Ruling 4 guardrail 2) — the two are mutually exclusive by
  // TYPE (`DeliveryPayload`), not just by convention.
  //
  // ⚠ F25 (fix round 1, S12) — GATED ON THE EVENT NAME, NOT SHAPE ALONE. Choosing the calendar
  // class purely because `context.payload.calendarInvite` happens to parse would route ANY
  // event carrying that shape to the SMTP relay, addressed by `spec.recipient` while ignoring
  // the rule's own resolved `recipientId`. Restricting to `meeting.calendar_invite` — the one
  // event this class exists for — makes that unreachable by construction, not merely by the
  // route's current callers happening not to send the shape.
  const calendarInvite =
    context.event === 'meeting.calendar_invite'
      ? readCalendarInviteSpec(context.payload.calendarInvite)
      : undefined;
  const deliveryPayload: DeliveryPayload =
    calendarInvite === undefined
      ? {
          ...base,
          // BAL-386: forward any email attachments carried on the event payload so the
          // email adapter can resolve their bytes (from R2) at send time.
          attachments: extractAttachments(context.payload.attachments),
          // BAL-694: the From display name + Reply-To user, undefined unless well-formed.
          senderIdentity: extractSenderIdentity(context.payload.senderIdentity),
        }
      : { ...base, calendarInvite };

  const queueName = CHANNEL_QUEUES[rule.channel];
  const channelQueue = getQueue(queueName);

  // `context.payload` is `Record<string, unknown>` (the resolver hydrates it from an arbitrary
  // published payload), so `correlationId` is not statically a `string` here the way it is
  // everywhere `buildJobId` is called from typed job data. `String(...)` matches the RUNTIME
  // behaviour the deleted `` `${rule.template}--${recipientId}--${correlationId}` `` template
  // literal already had — both stringify identically for every value that reaches this line in
  // practice (the publish route's Zod schema requires `correlationId: string`).
  await channelQueue.add(rule.template, deliveryPayload, {
    jobId: buildJobId(rule.template, recipientId, String(context.payload.correlationId)),
    attempts: 3,
    backoff: { type: 'exponential', delay: 2000 },
  });

  log.info(
    { channel: rule.channel, template: rule.template, recipientId },
    'Notification dispatched'
  );
}

/**
 * External email recipient (BAL-325): the address is carried in the event payload
 * (recipientEmail); there is no Balo user to resolve. We use the invite's
 * correlationId (the expert_referral_invites row UUID, already unique per
 * (profile,email)) as the recipientId — the log/dedup identity — so the invitee's
 * raw address never lands in the structured dispatcher log or the BullMQ jobId.
 * Delivery still targets the literal recipientEmail (the email adapter honours
 * payload.recipientEmail), and dedup is preserved because the jobId stays unique
 * per invite.
 *
 * AUDIT (BAL-341, shipped in BAL-420 / ADR-1047 Decision 8): external deliveries ARE
 * now recorded in notification_log. `recipient_id` is nullable, `recipient_email`
 * exists alongside it, and an exactly-one CHECK enforces the pair — so
 * `logNotification` writes the invitee's address to `recipient_email` and leaves
 * `recipient_id` NULL. The invite uuid is not lost: it is already the row's
 * `correlation_id`. Previously that uuid was jammed into a `uuid NOT NULL` FK to
 * users.id, threw 23503, and was swallowed — external and ops-inbox deliveries left
 * no trace at all. Both shapes now land; see channels/log.ts for the three-shape rule.
 */
async function dispatchExternalEmail(rule: NotificationRule, context: RuleContext): Promise<void> {
  const email = context.payload.recipientEmail;
  if (typeof email !== 'string' || email.length === 0) {
    log.warn(
      { template: rule.template, event: context.event },
      'email_address recipient missing payload.recipientEmail — skipping dispatch'
    );
    return;
  }
  const correlationId = context.payload.correlationId;
  if (typeof correlationId !== 'string' || correlationId.length === 0) {
    log.warn(
      { template: rule.template, event: context.event },
      'email_address recipient missing payload.correlationId — skipping dispatch'
    );
    return;
  }
  await enqueueDelivery(rule, context, correlationId, email);
}

/**
 * BAL-687 — where a rule addressed to the delivering expert goes once that expert no longer holds
 * a live membership of the engagement's pinned agency (`data.deliveringExpertDeparted`, set by the
 * resolver from the shared standing rule). The notice goes to the pinned agency's owners and
 * admins instead, with the same rule, template and channel. Copy is unchanged.
 *
 * `null` means the reroute does not apply and the rule runs as written: not an `expert` rule, or
 * the expert is not departed (still a member, no pin, or no engagement on the event).
 * `[]` means the event already sends the same channel to the agency admins through its own
 * `delivering_agency_admins` rule, so rerouting would double-notify them; nothing is enqueued.
 */
export function departedExpertRerouteTargets(
  rule: NotificationRule,
  context: RuleContext
): string[] | null {
  if (rule.recipient !== 'expert' || context.data.deliveringExpertDeparted !== true) {
    return null;
  }
  const coveredByAgencyRule = (notificationRules[context.event] ?? []).some(
    (candidate) =>
      candidate.recipient === 'delivering_agency_admins' &&
      candidate.channel === rule.channel &&
      (candidate.condition?.(context) ?? true)
  );
  if (coveredByAgencyRule) {
    return [];
  }
  return resolveRecipientIds('delivering_agency_admins', context);
}

/**
 * BAL-687 — enqueue a departed delivering expert's rule to the pinned agency's owners/admins.
 * Returns `true` when the rule was handled here (rerouted, or deliberately dropped because the
 * agency already gets the same channel), `false` when the normal path should run.
 */
async function dispatchDepartedExpertReroute(
  rule: NotificationRule,
  context: RuleContext
): Promise<boolean> {
  const targets = departedExpertRerouteTargets(rule, context);
  if (targets === null) {
    return false;
  }
  if (targets.length === 0) {
    log.debug(
      { template: rule.template, event: context.event, channel: rule.channel },
      'Departed expert notice not rerouted: covered by the agency rule, or no agency admins to notify'
    );
    return true;
  }
  await Promise.all(targets.map((recipientId) => enqueueDelivery(rule, context, recipientId)));
  return true;
}

export async function dispatch(rule: NotificationRule, context: RuleContext): Promise<void> {
  // 1. Evaluate condition
  if (rule.condition && !rule.condition(context)) {
    log.debug({ template: rule.template }, 'Rule condition not met, skipping');
    return;
  }

  // 1a. A departed delivering expert's notice goes to the pinned agency's owners/admins
  //     (BAL-687), deduped against the event's own agency rule. Runs before the fan-out branch.
  if (await dispatchDepartedExpertReroute(rule, context)) {
    return;
  }

  // 1b. Fan-out recipients (BAL-289): resolve a list of user ids and enqueue one
  //     delivery per id, then return. This is additive — the single-recipient
  //     path below is unchanged for every other recipient kind.
  if (FANOUT_RECIPIENTS.has(rule.recipient)) {
    const recipientIds = resolveRecipientIds(rule.recipient, context);
    if (recipientIds.length === 0) {
      log.debug(
        { template: rule.template, recipient: rule.recipient, event: context.event },
        'No fan-out recipients resolved — skipping dispatch'
      );
      return;
    }
    // Independent per-recipient enqueues: one failing recipient must not stop the rest.
    await Promise.all(
      recipientIds.map((recipientId) => enqueueDelivery(rule, context, recipientId))
    );
    return;
  }

  // 1c. External email recipient (BAL-325): delivered to a literal address carried
  //     in the event payload — there is no Balo user to resolve. Extracted to keep
  //     this function's cognitive complexity in check; see dispatchExternalEmail.
  if (rule.recipient === 'email_address') {
    await dispatchExternalEmail(rule, context);
    return;
  }

  // 2. Resolve recipient. The `admin` recipient is special: it routes to a
  //    configured ops inbox (a bare email, not a user). For the email channel we
  //    resolve it to OPS_NOTIFICATION_EMAIL and bypass the user lookup downstream.
  let recipientId = resolveRecipient(rule.recipient, context);
  let recipientEmail: string | undefined;

  if (rule.recipient === 'admin' && rule.channel === 'email') {
    const opsEmail = process.env.OPS_NOTIFICATION_EMAIL;
    if (!opsEmail) {
      log.warn(
        { template: rule.template, event: context.event },
        'OPS_NOTIFICATION_EMAIL not configured — skipping admin notification'
      );
      return;
    }
    recipientEmail = opsEmail;
    // Use the ops email as the recipient identifier for dedup + logging since
    // there is no user id for an ops inbox.
    recipientId = opsEmail;
  }

  if (!recipientId) {
    log.warn(
      { template: rule.template, recipient: rule.recipient, event: context.event },
      'Could not resolve recipient — skipping dispatch'
    );
    return;
  }

  // 3. Build the delivery payload + enqueue (deterministic job ID for dedup).
  await enqueueDelivery(rule, context, recipientId, recipientEmail);
}

/**
 * Resolve a fan-out recipient kind (BAL-289) to its list of user ids from the
 * hydrated context. Non-fan-out kinds return `[]` so the dispatcher never reaches
 * this from the single-recipient path. Non-string entries are filtered out
 * defensively.
 */
function resolveRecipientIds(
  recipient: NotificationRule['recipient'],
  context: RuleContext
): string[] {
  let source: unknown;
  switch (recipient) {
    case 'admin_users':
      source = context.data.adminUserIds;
      break;
    case 'non_selected_experts':
      source = context.data.nonSelectedExpertUserIds;
      break;
    case 'party_admins':
      // BAL-345: the party's admin (MANAGE_MEMBERS) member ids, hydrated by the
      // resolver from partyMembershipsRepository.listAdminUserIds.
      source = context.data.partyAdminUserIds;
      break;
    case 'company_billing_admins':
      // BAL-380: the company's MANAGE_BILLING holders (owner/admin), hydrated by the
      // resolver from partyMembershipsRepository.listBillingUserIds.
      source = context.data.billingUserIds;
      break;
    case 'meeting_party_participants':
      // BAL-408: read from the PAYLOAD, not from `context.data` — unlike every kind above,
      // this list is resolved by the PUBLISHER (the invite service, which already holds the
      // meeting's party and its members) rather than hydrated by `engine/resolver.ts`. That
      // is deliberate: hydrating it here would put a `meeting_guests` / membership read
      // inside the notification engine, which is the coupling the engine exists to avoid.
      source = context.payload.recipientUserIds;
      break;
    case 'request_track_experts':
      // BAL-540 — same payload field as `meeting_party_participants`, by design: the KIND
      // names the audience so the rules table stays legible, but both are publisher-resolved
      // id lists (the tracks that were live at close), never hydrated here.
      source = context.payload.recipientUserIds;
      break;
    case 'delivering_agency_admins':
      // BAL-631: owners/admins of the delivering expert's agency, hydrated by the resolver
      // (`hydrateDeliveringAgency`) with the delivering expert and the actor excluded.
      source = context.data.deliveringAgencyAdminUserIds;
      break;
    case 'agency_billing_admins':
      // BAL-688: the payee agency's MANAGE_BILLING holders, hydrated by the resolver
      // (`hydrateAgencyBilling`) from `payload.agencyId`.
      source = context.data.agencyBillingUserIds;
      break;
    default:
      return [];
  }
  if (!Array.isArray(source)) return [];
  return source.filter((id): id is string => typeof id === 'string');
}

/** A payload field as a string, or `undefined` when it is absent or not a string. */
function payloadString(payload: Record<string, unknown>, key: string): string | undefined {
  const value = payload[key];
  return typeof value === 'string' ? value : undefined;
}

function resolveRecipient(
  recipient: NotificationRule['recipient'],
  context: RuleContext
): string | undefined {
  switch (recipient) {
    case 'self': {
      const userId = context.payload.userId;
      if (typeof userId === 'string') return userId;
      // BAL-424: a payload whose recipient was ALREADY RESOLVED TO A USER ID at schedule
      // time names it `recipientUserId` — the debounced conversation digest must store a
      // user id (never an `expertProfileId`), because its fire-time recheck reads
      // `conversation_read_states` by (conversation, USER) and cannot hydrate a profile
      // into a user inside the guard. Additive and inert for every shipped event: no other
      // payload in `EventPayloadMap` carries this field.
      const recipientUserId = context.payload.recipientUserId;
      return typeof recipientUserId === 'string' ? recipientUserId : undefined;
    }
    case 'expert': {
      const expert = context.data.expert as { user?: { id?: string } } | undefined;
      return expert?.user?.id;
    }
    case 'client': {
      const recipientId = context.payload.recipientId;
      if (typeof recipientId === 'string') return recipientId;
      const client = context.data.client as { id?: string } | undefined;
      return client?.id;
    }
    case 'billing_creator': {
      // BAL-324: the request creator, a single resolved id from the payload (NOT a
      // fan-out list) — so it stays out of FANOUT_RECIPIENTS and flows the normal
      // single-recipient path. `undefined` when unset ⇒ dispatcher skips.
      return payloadString(context.payload, 'creatorUserId');
    }
    case 'owner': {
      // BAL-348: the new agency owner (agency.provisioned), a single resolved id from
      // payload.ownerUserId — NOT a fan-out (stays out of FANOUT_RECIPIENTS). Mirrors
      // billing_creator's single-recipient shape. `undefined` when unset ⇒ skip.
      return payloadString(context.payload, 'ownerUserId');
    }
    case 'requester': {
      // BAL-622: the change-order requester, a single payload id (NOT a fan-out).
      return payloadString(context.payload, 'requestedByUserId');
    }
    case 'callee': {
      // BAL-652: the one user a Call now ring is aimed at, a single payload id (NOT a fan-out).
      return payloadString(context.payload, 'calleeUserId');
    }
    case 'previous_owner': {
      // BAL-691: the owner a staff transfer demoted, a single payload id (NOT a fan-out).
      return payloadString(context.payload, 'previousOwnerUserId');
    }
    case 'admin':
      // Future: resolve admin user IDs from config or DB
      return undefined;
    case 'calendar_invite_recipient': {
      // BAL-475 — the ONE recipient named inside the payload's own `calendarInvite.recipient`,
      // resolved directly (never via `context.data`, which nothing hydrates for this event).
      const spec = readCalendarInviteSpec(context.payload.calendarInvite);
      return spec === undefined ? undefined : calendarInviteRecipientId(spec.recipient);
    }
    default:
      return undefined;
  }
}
