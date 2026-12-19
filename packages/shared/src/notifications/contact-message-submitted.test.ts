import { describe, it, expect, expectTypeOf } from 'vitest';
import { CONTACT_INBOX_EMAIL } from '../contact';
import {
  buildContactMessageSubmittedPayload,
  type ContactMessageSubmittedPayload,
} from './contact-message-submitted';
import type { ProposalSenderIdentity } from './index';

describe('buildContactMessageSubmittedPayload', () => {
  const input = {
    contactMessageId: '11111111-1111-4111-8111-111111111111',
    topic: 'expert',
    name: 'Dana Lee',
    email: 'dana@northwind.test',
    company: 'Northwind',
    message: 'I would like to join as an expert.',
  } as const;

  it('maps every field and pins the recipient to the inbox constant', () => {
    expect(buildContactMessageSubmittedPayload(input)).toEqual({
      correlationId: input.contactMessageId,
      recipientEmail: CONTACT_INBOX_EMAIL,
      senderIdentity: { displayName: 'Dana Lee via Balo', replyToAddress: 'dana@northwind.test' },
      topic: 'expert',
      senderName: 'Dana Lee',
      senderEmail: 'dana@northwind.test',
      company: 'Northwind',
      message: 'I would like to join as an expert.',
    });
  });

  it('keeps a null company null', () => {
    expect(buildContactMessageSubmittedPayload({ ...input, company: null }).company).toBeNull();
  });

  it('gives two messages two distinct correlationIds', () => {
    const second = buildContactMessageSubmittedPayload({
      ...input,
      contactMessageId: '22222222-2222-4222-8222-222222222222',
    });
    expect(buildContactMessageSubmittedPayload(input).correlationId).not.toBe(second.correlationId);
  });

  it.each([
    ['drops @ < > and quotes', 'Dana "<ceo@balo.expert>" Lee', 'Dana ceobalo.expert Lee via Balo'],
    ['collapses whitespace and trims', '  Dana \t  Lee  ', 'Dana Lee via Balo'],
    ['falls back when nothing is left', '@<>"', 'Someone via Balo'],
  ])('builds a safe From display name: %s', (_label, name, expected) => {
    const payload = buildContactMessageSubmittedPayload({ ...input, name });
    expect(payload.senderIdentity.displayName).toBe(expected);
    expect(payload.senderName).toBe(name);
  });

  it('never splits an emoji when it cuts a long name', () => {
    const name = `${'a'.repeat(110)}😀😀`;
    const { displayName } = buildContactMessageSubmittedPayload({ ...input, name }).senderIdentity;
    expect(displayName).toBe(`${'a'.repeat(110)} via Balo`);
    expect(displayName.isWellFormed()).toBe(true);
    expect(displayName.length).toBeLessThanOrEqual(120);
  });

  it('caps the display name at 120 characters including the suffix', () => {
    const payload = buildContactMessageSubmittedPayload({ ...input, name: 'x'.repeat(200) });
    expect(payload.senderIdentity.displayName).toHaveLength(120);
    expect(payload.senderIdentity.displayName.endsWith(' via Balo')).toBe(true);
  });

  it('has a senderIdentity assignable to ProposalSenderIdentity', () => {
    expectTypeOf<
      ContactMessageSubmittedPayload['senderIdentity']
    >().toExtend<ProposalSenderIdentity>();
  });
});
