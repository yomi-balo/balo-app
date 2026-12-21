import { REROUTED_NOTICE_COPY } from './rerouted-notice.js';

/** Shared payloads for the BAL-700 rerouted-notice tests; no behaviour of its own. */

export const ADMIN_ID = 'admin-1';

/** What the resolver and the adapters add for a rerouted owner/admin. */
export const REROUTED_FLAGS = {
  deliveringExpertDeparted: true,
  deliveringAgencyAdminUserIds: [ADMIN_ID, 'admin-2'],
  deliveringAgencyName: 'Cloudline Partners',
  deliveringExpertName: 'Sam Lee',
  deliveryRecipientId: ADMIN_ID,
} as const;

/** One payload carrying every key any rerouted template reads. */
export const PAYLOAD = {
  engagementId: 'eng-1',
  engagementType: 'case',
  expertProfileId: 'ep-1',
  expertName: 'Sam Lee',
  recipientName: 'Alex',
  recipientTimezone: 'Australia/Melbourne',
  caseTitle: 'Billing sync',
  projectTitle: 'Org migration',
  title: 'Org rollout',
  projectRequestId: 'req-1',
  clientName: 'Dana',
  clientCompanyName: 'Northwind',
  actorClientLabel: 'Dana @ Northwind',
  cancelledByLabel: 'Dana @ Northwind',
  declinedByLabel: 'Dana @ Northwind',
  initiatedBy: 'client',
  scheduledStartIso: '2026-09-01T00:00:00.000Z',
  previousScheduledStartIso: '2026-08-30T00:00:00.000Z',
  originalScheduledStartIso: '2026-09-01T00:00:00.000Z',
  durationMinutes: 60,
  note: 'Please redo section two',
  reason: 'Out of budget this quarter',
  approvedOn: '1 Sep 2026',
  autoDate: '8 Sep 2026',
  closedDate: '9 Sep 2026',
  messagePreview: 'Can we meet this week?',
  scheduledOn: '1 Sep 2026',
  actorLabel: 'Dana @ Northwind',
  actionItemBody: 'Send the data dictionary',
  dueOn: '5 Sep 2026',
  meetingId: 'meet-1',
  summaryHeadline: 'Scope agreed for phase one',
  actionItemCount: 2,
  taggedMilestoneTitles: ['Build', 'Test'],
  senderName: 'Dana',
  preview: 'Is the schedule still on?',
  fileName: 'plan.pdf',
  contextType: 'relationship',
} as const;

export const REROUTED_DATA: Record<string, unknown> = { ...PAYLOAD, ...REROUTED_FLAGS };

/** The same payload as a CLIENT-side recipient of a shared template sees it while the expert is gone. */
export const CLIENT_SIDE_DATA: Record<string, unknown> = {
  ...PAYLOAD,
  ...REROUTED_FLAGS,
  deliveringAgencyAdminUserIds: ['admin-9'],
  deliveryRecipientId: 'client-1',
};

export const IN_APP_ONLY_KEYS = ['conversation-message-posted', 'conversation-file-shared'];

export const TABLE_KEYS = Object.keys(REROUTED_NOTICE_COPY);

export const GENDERED = /\b(he|she|him|her|his|hers)\b/i;
export const SECOND_PERSON = /\byou(r)?\b/i;
