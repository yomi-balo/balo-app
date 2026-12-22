import { describe, it, expect } from 'vitest';
import { notificationRules } from '../../engine/rules.js';
import { getEmailTemplate } from './index.js';
import { getInAppTemplate } from './in-app-templates.js';
import {
  NEEDS_AN_EXPERT_PLACE,
  REROUTED_NOTICE_COPY,
  isReroutedToAgency,
  renderReroutedInApp,
  reroutedCopyFor,
  reroutedExplanation,
  reroutedLabels,
} from './rerouted-notice.js';
import {
  ADMIN_ID,
  CLIENT_SIDE_DATA,
  GENDERED,
  IN_APP_ONLY_KEYS,
  PAYLOAD,
  REROUTED_DATA,
  REROUTED_FLAGS,
  SECOND_PERSON,
  TABLE_KEYS,
} from './rerouted-notice.fixtures.js';

/** Expert-recipient templates the table deliberately skips, each with the reason. */
const NOT_REROUTED: Readonly<Record<string, string>> = {
  'calendar-reconnect-required': 'about the expert’s own calendar connection',
  'engagement-cancelled': 'the agency has its own rule on every channel',
  'expert-searchability-lost': 'about the expert profile, not an engagement',
  'expert-searchability-restored': 'about the expert profile, not an engagement',
  'intro-call-booked-expert': 'pre-engagement: no engagementId',
  'proposal-expert-reassigned-expert': 'pre-engagement: no engagementId',
  'payout-recorded': 'the expert’s own earnings; the agency has its own payout notices',
  'project-changes-requested': 'pre-engagement: no engagementId',
  'project-track-declined': 'pre-engagement: no engagementId',
  'request-file-shared-expert': 'a request-grain file, no engagementId',
  'project-expert-invited': 'pre-engagement: no engagementId',
  'project-proposal-accepted': 'pre-engagement: no engagementId',
  'project-proposal-requested': 'pre-engagement: no engagementId',
  'project-request-submitted': 'pre-engagement: no engagementId',
};

describe('isReroutedToAgency', () => {
  it('is true for a listed admin while the expert is departed', () => {
    expect(isReroutedToAgency(REROUTED_DATA)).toBe(true);
  });

  it.each([
    ['the flag is absent', { ...REROUTED_DATA, deliveringExpertDeparted: undefined }],
    ['the flag is not literally true', { ...REROUTED_DATA, deliveringExpertDeparted: 'true' }],
    ['the recipient is not listed (a client)', CLIENT_SIDE_DATA],
    ['no recipient is stamped', { ...REROUTED_DATA, deliveryRecipientId: undefined }],
    ['the admin list is absent', { ...REROUTED_DATA, deliveringAgencyAdminUserIds: undefined }],
    [
      'the admin list is not an array',
      { ...REROUTED_DATA, deliveringAgencyAdminUserIds: ADMIN_ID },
    ],
  ])('is false when %s', (_label, data) => {
    expect(isReroutedToAgency(data)).toBe(false);
  });

  it('is false for the payload recipientId key, which belongs to the client', () => {
    expect(
      isReroutedToAgency({
        ...REROUTED_DATA,
        deliveryRecipientId: undefined,
        recipientId: ADMIN_ID,
      })
    ).toBe(false);
  });
});

describe('reroutedLabels', () => {
  it('names the agency, expert and client from the payload', () => {
    expect(reroutedLabels(REROUTED_DATA)).toMatchObject({
      agency: 'Cloudline Partners',
      Agency: 'Cloudline Partners',
      expert: 'Sam Lee',
      client: 'Northwind',
      actor: 'Dana @ Northwind',
    });
  });

  it('prefers deliveringExpertName, then expertName', () => {
    expect(reroutedLabels({ expertName: 'Pat Roe' }).expert).toBe('Pat Roe');
    expect(reroutedLabels({ ...REROUTED_FLAGS, expertName: 'Pat Roe' }).expert).toBe('Sam Lee');
  });

  it('falls back to neutral labels and never invents a name', () => {
    expect(reroutedLabels({})).toEqual({
      agency: 'your agency',
      Agency: 'Your agency',
      expert: 'the delivering expert',
      Expert: 'The delivering expert',
      client: 'the client',
      Client: 'The client',
      actor: 'The client',
    });
  });
});

describe('reroutedExplanation', () => {
  const labels = reroutedLabels(REROUTED_DATA);

  it('tells the admins what happened and what they can do while the work is live', () => {
    expect(reroutedExplanation('live', labels)).toBe(
      "Sam Lee is no longer with Cloudline Partners, so updates on this work now come to you and any other owners and admins. You can hand it to a teammate from Needs an expert in Expert Settings → Team (Agency settings → Team if you don't consult)."
    );
  });

  it('says nothing more is needed once the work is closed', () => {
    expect(reroutedExplanation('closed', labels)).toBe(
      'Sam Lee is no longer with Cloudline Partners, so updates on this work now come to you and any other owners and admins. Nothing more is needed.'
    );
  });
});

describe('REROUTED_NOTICE_COPY', () => {
  it.each(TABLE_KEYS)('%s is gender-neutral and addresses "you" only in the explanation', (key) => {
    const { copy, labels } = reroutedCopyFor(key, REROUTED_DATA) ?? {};
    expect(copy).toBeDefined();
    if (copy === undefined || labels === undefined) return;
    const prose = [
      copy.title,
      copy.subject ?? '',
      copy.body,
      ...(copy.details ?? []),
      copy.callout?.heading ?? '',
      copy.callout?.text ?? '',
      reroutedExplanation(copy.state, labels),
    ].join('\n');
    expect(prose).not.toMatch(GENDERED);
    const addressed = [copy.title, copy.subject ?? '', copy.body, ...(copy.details ?? [])].join(
      '\n'
    );
    expect(addressed).not.toMatch(SECOND_PERSON);
  });

  it.each(TABLE_KEYS)('%s shows no money figure', (key) => {
    const { copy } = reroutedCopyFor(key, REROUTED_DATA) ?? {};
    const prose = [copy?.title, copy?.subject, copy?.body, ...(copy?.details ?? [])].join('\n');
    expect(prose).not.toMatch(/\$\s?\d|AUD|USD/);
  });

  it.each(TABLE_KEYS)(
    '%s names the hydrated expert when the payload carries no expertName',
    (key) => {
      const data = { ...REROUTED_DATA, expertName: undefined, deliveringExpertName: 'Jo Park' };
      const out = getInAppTemplate(key, data);
      expect(out.body).toContain('Jo Park is no longer with Cloudline Partners');
      expect(out.body).not.toContain('the delivering expert');
    }
  );

  it.each([
    'booking-confirmed-expert',
    'engagement-accepted-expert',
    'change-order-requested-expert',
    'engagement-case-closed-expert',
    'action-item-assigned',
    'recap-ready',
  ])('%s email names the hydrated expert in the explanation without expertName', (key) => {
    const data = { ...REROUTED_DATA, expertName: undefined, deliveringExpertName: 'Jo Park' };
    const rerouted = reroutedCopyFor(key, data);
    expect(rerouted).toBeDefined();
    if (rerouted === undefined) return;
    expect(reroutedExplanation(rerouted.copy.state, rerouted.labels)).toContain(
      'Jo Park is no longer with Cloudline Partners'
    );
  });

  it('action-item-assigned says the item was added for the agency, not given to the one who left', () => {
    const copy = reroutedCopyFor('action-item-assigned', REROUTED_DATA)?.copy;
    expect(copy?.body).toBe(
      "Dana @ Northwind added an action item for Cloudline Partners on 'Org migration': 'Send the data dictionary', noted for 5 Sep 2026."
    );
    expect(copy?.body).not.toContain('Sam Lee');
  });

  it.each([
    'engagement-accepted-expert',
    'engagement-auto-accepted-expert',
    'engagement-changes-requested-expert',
    'change-order-requested-expert',
    'change-order-approved-expert',
    'change-order-declined-expert',
    'action-item-assigned',
  ])('%s links to the project with ?from=agency in email and in-app', (key) => {
    const url = '/engagements/eng-1?from=agency';
    expect(reroutedCopyFor(key, REROUTED_DATA)?.copy.ctaPath).toBe(url);
    expect(getInAppTemplate(key, REROUTED_DATA).actionUrl).toBe(url);
  });

  it('keeps the dashboard fallback free of the agency suffix when no engagement id is stamped', () => {
    const data = { ...REROUTED_DATA, engagementId: undefined };
    expect(reroutedCopyFor('engagement-accepted-expert', data)?.copy.ctaPath).toBe('/dashboard');
  });

  it('uses one Needs an expert phrase in the explanation and the in-app note', () => {
    expect(reroutedExplanation('live', reroutedLabels(REROUTED_DATA))).toContain(
      NEEDS_AN_EXPERT_PLACE
    );
    expect(getInAppTemplate('booking-confirmed-expert', REROUTED_DATA).body).toContain(
      NEEDS_AN_EXPERT_PLACE
    );
  });

  it.each([
    ['client', 'Northwind moved a consultation on', 'Northwind moved the consultation on'],
    ['expert', 'Northwind accepted a new time for', 'Northwind accepted a new time for the'],
  ])(
    'booking-rescheduled-expert subject and body agree when initiated by the %s',
    (who, subjectLead, bodyLead) => {
      const copy = reroutedCopyFor('booking-rescheduled-expert', {
        ...REROUTED_DATA,
        initiatedBy: who,
      })?.copy;
      expect(copy?.subject?.startsWith(subjectLead)).toBe(true);
      expect(copy?.body.startsWith(bodyLead)).toBe(true);
    }
  );

  it('engagement-case-closed-expert drops the date clause when no closed date is stamped', () => {
    const withDate = reroutedCopyFor('engagement-case-closed-expert', REROUTED_DATA)?.copy;
    expect(withDate?.body).toContain('so we closed it out on 9 Sep 2026 rather than');
    const noDate = reroutedCopyFor('engagement-case-closed-expert', {
      ...REROUTED_DATA,
      closedDate: undefined,
    })?.copy;
    expect(noDate?.body).toContain('so we closed it out rather than');
    expect(noDate?.body).not.toContain('today');
  });

  it('falls back to neutral labels when the agency summary is missing', () => {
    const data = { ...REROUTED_DATA, deliveringAgencyName: undefined };
    const copy = reroutedCopyFor('engagement-accepted-expert', data)?.copy;
    expect(copy?.body).toContain('congratulations to your agency');
  });
});

describe('in-app rendering', () => {
  it.each(TABLE_KEYS)('%s appends the explanation and names the agency', (key) => {
    const base = getInAppTemplate(key, PAYLOAD);
    const out = getInAppTemplate(key, REROUTED_DATA);
    expect(out.title).toBe(reroutedCopyFor(key, REROUTED_DATA)?.copy.title);
    expect(out.body).toContain('Sam Lee is no longer with Cloudline Partners');
    expect(out.body).not.toBe(base.body);
  });

  it('appends the live suffix with the reassign pointer', () => {
    expect(getInAppTemplate('booking-confirmed-expert', REROUTED_DATA)).toMatchObject({
      title: 'New booking',
      body: "Northwind booked a consultation on 'Billing sync' with Sam Lee. Sam Lee is no longer with Cloudline Partners. To hand it to a teammate, see Needs an expert in Expert Settings → Team (Agency settings → Team if you don't consult).",
      actionUrl: '/cases/eng-1',
    });
  });

  it('appends the closed suffix with no reassign pointer', () => {
    const out = getInAppTemplate('engagement-accepted-expert', REROUTED_DATA);
    expect(out.body.endsWith('Sam Lee is no longer with Cloudline Partners.')).toBe(true);
    expect(out.body).not.toContain('Needs an expert');
  });

  it('keeps the base link unless the row overrides it', () => {
    expect(getInAppTemplate('recap-ready', REROUTED_DATA).actionUrl).toBe(
      '/meetings/meet-1?from=notification'
    );
    expect(getInAppTemplate('booking-confirmed-expert', REROUTED_DATA).actionUrl).toBe(
      getInAppTemplate('booking-confirmed-expert', PAYLOAD).actionUrl
    );
  });

  it('points a missed call at the case, not at the departed expert’s earnings', () => {
    expect(getInAppTemplate('session-missed-call-expert', PAYLOAD).actionUrl).toBe(
      '/settings/earnings'
    );
    expect(getInAppTemplate('session-missed-call-expert', REROUTED_DATA).actionUrl).toBe(
      '/cases/eng-1'
    );
  });

  it('leaves the won-thread link alone for a rerouted conversation message (BAL-700 decision 3)', () => {
    expect(getInAppTemplate('conversation-message-posted', REROUTED_DATA).actionUrl).toBe(
      '/projects/req-1'
    );
    expect(getInAppTemplate('conversation-file-shared', REROUTED_DATA).actionUrl).toBe(
      '/projects/req-1'
    );
  });

  it('words a message with and without a preview', () => {
    expect(getInAppTemplate('conversation-message-posted', REROUTED_DATA).body).toContain(
      'Dana wrote to Sam Lee: Is the schedule still on?'
    );
    expect(
      getInAppTemplate('conversation-message-posted', { ...REROUTED_DATA, preview: undefined }).body
    ).toContain('Dana sent Sam Lee a message.');
  });

  it('returns undefined for an unknown template or a recipient who is not rerouted', () => {
    const base = { title: 't', body: 'b' };
    expect(renderReroutedInApp('welcome', REROUTED_DATA, base)).toBeUndefined();
    expect(renderReroutedInApp('recap-ready', CLIENT_SIDE_DATA, base)).toBeUndefined();
  });

  it.each(TABLE_KEYS)(
    '%s is byte-identical for a client recipient while the expert is gone',
    (key) => {
      expect(getInAppTemplate(key, CLIENT_SIDE_DATA)).toEqual(getInAppTemplate(key, PAYLOAD));
    }
  );
});

describe('table coverage', () => {
  const expertTemplates = new Set(
    Object.values(notificationRules)
      .flat()
      .filter((rule) => rule.recipient === 'expert')
      .map((rule) => rule.template)
  );

  it('accounts for every template an expert rule can send', () => {
    const unaccounted = [...expertTemplates].filter(
      (name) => !(name in REROUTED_NOTICE_COPY) && !(name in NOT_REROUTED)
    );
    expect(unaccounted).toEqual([]);
  });

  it('has a registered template behind every table key', () => {
    for (const key of TABLE_KEYS) {
      if (IN_APP_ONLY_KEYS.includes(key)) {
        expect(() => getEmailTemplate(key, PAYLOAD)).toThrow('Unknown email template');
      } else {
        expect(() => getEmailTemplate(key, PAYLOAD)).not.toThrow();
      }
      expect(getInAppTemplate(key, PAYLOAD).title).not.toBe('Notification');
    }
  });

  it('keeps every NOT_REROUTED entry real and out of the table', () => {
    for (const name of Object.keys(NOT_REROUTED)) {
      expect(expertTemplates.has(name)).toBe(true);
      expect(name in REROUTED_NOTICE_COPY).toBe(false);
    }
  });
});
