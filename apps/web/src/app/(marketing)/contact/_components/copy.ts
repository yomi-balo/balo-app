import { LifeBuoy, Mail, Phone, type LucideIcon } from 'lucide-react';
import { CONTACT_INBOX_EMAIL, type ContactTopic } from '@balo/shared/contact';

/**
 * BAL-717 — every string on /contact, from `.claude/design-references/marketing-contact.html`
 * (without the Office row). Kept in one file so copy review never touches markup.
 */

export const HERO_COPY = {
  chip: 'Contact',
  headline: 'Talk to our team.',
  sub: 'A project, a partnership or joining as an expert: send us a note and a real person will get back to you.',
} as const;

// TODO(MJ): confirm the phone number.
export const CONTACT_PHONE = { display: '+61 410 123 644', href: 'tel:+61410123644' } as const;

export interface ContactDetail {
  readonly key: 'email' | 'phone' | 'help';
  readonly label: string;
  readonly icon: LucideIcon;
  readonly value: string;
  readonly href: string;
}

export const CONTACT_DETAILS: readonly ContactDetail[] = [
  {
    key: 'email',
    label: 'Email',
    icon: Mail,
    value: CONTACT_INBOX_EMAIL,
    href: `mailto:${CONTACT_INBOX_EMAIL}`,
  },
  {
    key: 'phone',
    label: 'Phone',
    icon: Phone,
    value: CONTACT_PHONE.display,
    href: CONTACT_PHONE.href,
  },
  {
    key: 'help',
    label: 'Help centre',
    icon: LifeBuoy,
    value: 'Answers to common questions →',
    href: '/help',
  },
];

export const TOPIC_PLACEHOLDERS: Record<ContactTopic, string> = {
  help: 'What do you need done? A rollout, a fix, a migration…',
  ae: 'Tell us about your customer and what they need.',
  expert: 'Tell us about your Salesforce experience.',
  other: 'How can we help?',
};

export const FORM_COPY = {
  topicLabel: 'What’s this about?',
  name: 'Name',
  email: 'Work email',
  company: 'Company',
  companyOptional: '(optional)',
  message: 'Message',
  submit: 'Send message',
  submitting: 'Sending…',
  privacyLead: 'By sending this, you agree to our',
  privacyLink: 'Privacy policy',
  expertHintLead: 'Ready to apply?',
  expertHintLink: 'Start your application →',
} as const;

export const FEEDBACK_COPY = {
  // TODO(MJ): confirm the success copy.
  successToast: 'Message sent',
  successTitle: (name: string): string => `Thanks, ${name}. We’ve got your message.`,
  successBody: 'Someone from our team will reply to',
  rateLimited: `You’ve sent a few messages already. Please try again in a little while, or email us at ${CONTACT_INBOX_EMAIL}.`,
  failed: `We couldn’t send your message. Please try again, or email us at ${CONTACT_INBOX_EMAIL}.`,
} as const;

export const SKIP_FORM_COPY = {
  title: 'Ready to start? Skip the form.',
  sub: 'Describe the job and get proposals from vetted experts in about two days.',
} as const;
