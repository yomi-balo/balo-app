import { describe, expect, it } from 'vitest';
import { render } from '@react-email/render';
import { CONTACT_TOPIC_LABELS, CONTACT_TOPICS } from '@balo/shared/contact';
import { getEmailTemplate } from './index.js';
import { ContactMessageSubmittedEmail } from './contact-message-submitted.js';

const data = {
  topic: 'help',
  senderName: 'Casey Nguyen',
  senderEmail: 'casey@northwind.com',
  company: 'Northwind',
  message: 'We need help with a CPQ rollout.',
};

async function html(overrides: Record<string, unknown> = {}): Promise<string> {
  const { component } = getEmailTemplate('contact-message-submitted', { ...data, ...overrides });
  const out = await render(component);
  return out.replaceAll('<!-- -->', '');
}

describe('contact-message-submitted template (BAL-717)', () => {
  it.each(CONTACT_TOPICS)('builds the exact subject for the %s topic', (topic) => {
    const { subject } = getEmailTemplate('contact-message-submitted', { ...data, topic });
    expect(subject).toBe(`New contact message: ${CONTACT_TOPIC_LABELS[topic]} from Casey Nguyen`);
  });

  it('shows the topic label, name, email, company and message', async () => {
    const out = await html();
    for (const text of [
      'New contact message',
      CONTACT_TOPIC_LABELS.help,
      'Casey Nguyen',
      'casey@northwind.com',
      'Northwind',
      'We need help with a CPQ rollout.',
      'Reply to this email to answer Casey Nguyen directly.',
    ]) {
      expect(out).toContain(text);
    }
  });

  it('puts the topic and name in the preview text', async () => {
    const out = await html();
    expect(out).toContain(`${CONTACT_TOPIC_LABELS.help} from Casey Nguyen`);
  });

  it('shows "Not given" when the company is null', async () => {
    expect(await html({ company: null })).toContain('Not given');
    expect(await html()).not.toContain('Not given');
  });

  it('keeps the line breaks of a multi-line message', async () => {
    const out = await html({ message: 'First line\nSecond line\r\n\r\nFourth line' });
    expect(out).toMatch(/First line<br\/?>Second line<br\/?><br\/?>Fourth line/);
  });

  it('escapes markup in the message instead of injecting it', async () => {
    const out = await html({ message: '<script>alert(1)</script> hello there' });
    expect(out).not.toContain('<script>alert(1)</script>');
    expect(out).toContain('&lt;script&gt;');
  });

  it('strips control characters from the subject name', () => {
    const { subject } = getEmailTemplate('contact-message-submitted', {
      ...data,
      senderName: 'Casey\r\nBcc: x@evil.com',
    });
    expect(subject).not.toMatch(/[\r\n]/);
  });

  it('renders with an empty payload, falling back to the other topic and "someone"', () => {
    const { subject } = getEmailTemplate('contact-message-submitted', {});
    expect(subject).toBe(`New contact message: ${CONTACT_TOPIC_LABELS.other} from someone`);
  });

  it('falls back to the other topic for an unknown topic', () => {
    const { subject } = getEmailTemplate('contact-message-submitted', { ...data, topic: 'nope' });
    expect(subject).toContain(CONTACT_TOPIC_LABELS.other);
  });

  it('renders the component directly with the baseUrl wordmark', async () => {
    const out = await render(
      ContactMessageSubmittedEmail({
        previewText: 'p',
        topicLabel: 'Something else',
        senderName: 'A',
        senderEmail: 'a@b.co',
        company: null,
        message: 'Hello there, friend.',
        baseUrl: 'https://app.balo.expert',
      })
    );
    expect(out).toContain('https://app.balo.expert/brand/balo-wordmark.png');
  });
});
