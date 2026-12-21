import { describe, it, expect } from 'vitest';
import { render } from '@react-email/render';
import { getEmailTemplate } from './index.js';
import { renderReroutedEmail } from './rerouted-agency-notice.js';
import { reroutedCopyFor } from './rerouted-notice.js';
import {
  CLIENT_SIDE_DATA,
  IN_APP_ONLY_KEYS,
  PAYLOAD,
  REROUTED_DATA,
  TABLE_KEYS,
} from './rerouted-notice.fixtures.js';

const EMAIL_KEYS = TABLE_KEYS.filter((key) => !IN_APP_ONLY_KEYS.includes(key));

function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#x27;');
}

/** The rendered markup with React's comment separators removed, so strings can be matched. */
async function html(name: string, data: Record<string, unknown>): Promise<string> {
  const { component } = getEmailTemplate(name, data);
  return (await render(component)).replaceAll('<!-- -->', '');
}

describe('rerouted agency email', () => {
  it.each(EMAIL_KEYS)('%s renders the agency copy and the reason', async (key) => {
    const { copy } = reroutedCopyFor(key, REROUTED_DATA) ?? {};
    expect(copy).toBeDefined();
    if (copy === undefined) return;
    const out = getEmailTemplate(key, REROUTED_DATA);
    expect(out.subject).toBe(copy.subject ?? copy.title);
    const markup = await html(key, REROUTED_DATA);
    expect(markup).toContain(escapeHtml(copy.title));
    expect(markup).toContain(escapeHtml(copy.body));
    expect(markup).toContain('Why this came to you');
    expect(markup).toContain('Sam Lee is no longer with Cloudline Partners');
    expect(markup).toContain('Hi Alex,');
    for (const line of copy.details ?? []) {
      expect(markup).toContain(escapeHtml(line));
    }
    if (copy.callout) {
      expect(markup).toContain(escapeHtml(copy.callout.heading));
      expect(markup).toContain(escapeHtml(copy.callout.text));
    }
  });

  it.each(EMAIL_KEYS)(
    '%s is byte-identical for a client recipient while the expert is gone',
    async (key) => {
      expect(getEmailTemplate(key, CLIENT_SIDE_DATA).subject).toBe(
        getEmailTemplate(key, PAYLOAD).subject
      );
      expect(await html(key, CLIENT_SIDE_DATA)).toBe(await html(key, PAYLOAD));
    }
  );

  it.each(EMAIL_KEYS)('%s changes the email only for the rerouted recipient', async (key) => {
    expect(await html(key, REROUTED_DATA)).not.toBe(await html(key, PAYLOAD));
  });

  it('links the button to the destination on the app domain', async () => {
    const markup = await html('booking-confirmed-expert', REROUTED_DATA);
    expect(markup).toContain('/cases/eng-1');
    expect(markup).toContain('View case');
  });

  it('links a project notice to the agency view in the button', async () => {
    const markup = await html('engagement-accepted-expert', REROUTED_DATA);
    expect(markup).toContain('/engagements/eng-1?from=agency');
  });

  it.each([
    'booking-confirmed-expert',
    'engagement-accepted-expert',
    'change-order-requested-expert',
    'engagement-case-closed-expert',
    'action-item-assigned',
    'recap-ready',
  ])(
    '%s names the hydrated expert in the email when the payload has no expertName',
    async (key) => {
      const data = { ...REROUTED_DATA, expertName: undefined, deliveringExpertName: 'Jo Park' };
      const markup = await html(key, data);
      expect(markup).toContain('Jo Park is no longer with Cloudline Partners');
      expect(markup).toContain(
        'updates on this work now come to you and any other owners and admins'
      );
    }
  );

  it('falls back to a neutral greeting and drops empty extras', async () => {
    const data = {
      ...REROUTED_DATA,
      recipientName: undefined,
      messagePreview: '',
      scheduledStartIso: undefined,
    };
    const rendered = renderReroutedEmail('case-opened-by-message-expert', data, 'https://x.test');
    expect(rendered?.subject).toBe('New case from Dana @ Northwind');
    const markup = (await render(rendered?.component ?? null)).replaceAll('<!-- -->', '');
    expect(markup).toContain('Hi there,');
    expect(markup).not.toContain('Their message');
    expect(markup).toContain('https://x.test/cases/eng-1');
  });

  it('lists the tagged milestones as back in progress', async () => {
    const copy = reroutedCopyFor('engagement-changes-requested-expert', REROUTED_DATA)?.copy;
    expect(copy?.details).toEqual(['They tagged Build and Test, which are back in progress.']);
    expect(copy?.callout).toEqual({
      heading: 'What needs to change',
      text: 'Please redo section two',
    });
  });

  it('never renders an email for an in-app-only template', () => {
    for (const key of IN_APP_ONLY_KEYS) {
      expect(() => getEmailTemplate(key, REROUTED_DATA)).toThrow('Unknown email template');
    }
  });

  it('returns undefined for a template with no agency copy or a client recipient', () => {
    expect(renderReroutedEmail('welcome', REROUTED_DATA, 'https://x.test')).toBeUndefined();
    expect(renderReroutedEmail('recap-ready', CLIENT_SIDE_DATA, 'https://x.test')).toBeUndefined();
  });
});
