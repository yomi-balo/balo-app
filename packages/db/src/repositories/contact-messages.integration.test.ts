import { describe, it, expect } from 'vitest';
import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { db } from '../client';
import { contactMessages, users, type ContactMessageTopic } from '../schema';
import { userFactory } from '../test/factories';
import { expectConstraintViolation } from '../test/helpers/expect-check-violation';
import { contactMessagesRepository, type CreateContactMessageInput } from './contact-messages';

/**
 * Integration tests for contact-messages (BAL-717) — the public contact form's store.
 */

function input(overrides: Partial<CreateContactMessageInput> = {}): CreateContactMessageInput {
  return {
    topic: 'help',
    name: 'Dana Reyes',
    email: 'dana@northwind.example',
    company: null,
    message: 'We need help untangling our Salesforce flows.\nSecond line.',
    userId: null,
    ...overrides,
  };
}

describe('contactMessagesRepository.create', () => {
  it('stores an anonymous message with no company and returns every field', async () => {
    const row = await contactMessagesRepository.create(input());

    expect(row).toMatchObject({
      topic: 'help',
      name: 'Dana Reyes',
      email: 'dana@northwind.example',
      company: null,
      message: 'We need help untangling our Salesforce flows.\nSecond line.',
      userId: null,
      deletedAt: null,
    });
    expect(row.id).toMatch(/^[0-9a-f-]{36}$/);
    expect(row.createdAt).toBeInstanceOf(Date);
    expect(row.updatedAt).toBeInstanceOf(Date);

    const [stored] = await db.select().from(contactMessages).where(eq(contactMessages.id, row.id));
    expect(stored).toEqual(row);
  });

  it('stores the company and the signed-in sender when given', async () => {
    const user = await userFactory();

    const row = await contactMessagesRepository.create(
      input({ topic: 'expert', company: 'Northwind Industrial', userId: user.id })
    );

    expect(row.topic).toBe('expert');
    expect(row.company).toBe('Northwind Industrial');
    expect(row.userId).toBe(user.id);
  });

  it('stores the values as given, without normalising them', async () => {
    const row = await contactMessagesRepository.create(
      input({ email: 'Dana@Northwind.Example', name: '  Dana  ' })
    );

    expect(row.email).toBe('Dana@Northwind.Example');
    expect(row.name).toBe('  Dana  ');
  });

  it('keeps the message when the sender account is deleted (ON DELETE SET NULL)', async () => {
    const user = await userFactory();
    const row = await contactMessagesRepository.create(input({ userId: user.id }));

    await db.delete(users).where(eq(users.id, user.id));

    const [stored] = await db.select().from(contactMessages).where(eq(contactMessages.id, row.id));
    expect(stored).toBeDefined();
    expect(stored?.userId).toBeNull();
    expect(stored?.message).toBe(row.message);
  });

  it('refuses a user id that names no user (23503)', async () => {
    await expectConstraintViolation(
      '23503',
      (tx) => tx.insert(contactMessages).values(input({ userId: randomUUID() })),
      'contact_messages_user_id_users_id_fk'
    );
  });

  it('refuses a topic outside contact_message_topic (22P02)', async () => {
    // The type system already refuses 'sales'; the cast proves Postgres refuses it too.
    const topic = 'sales' as unknown as ContactMessageTopic;
    await expectConstraintViolation('22P02', (tx) =>
      tx.insert(contactMessages).values(input({ topic }))
    );
  });
});
