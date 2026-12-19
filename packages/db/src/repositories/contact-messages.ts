import { db } from '../client';
import { contactMessages, type ContactMessage, type ContactMessageTopic } from '../schema';

export interface CreateContactMessageInput {
  topic: ContactMessageTopic;
  name: string;
  email: string;
  company: string | null;
  message: string;
  userId: string | null;
}

export const contactMessagesRepository = {
  /**
   * Stores one message from the public contact form and returns the stored row.
   *
   * CALLER CONTRACT: the caller validates and normalises every field first (trimmed text,
   * LOWERCASED `email`, a blank company as `null`) — this layer never normalises input — and
   * publishes `contact.message_submitted` only after this resolves, using the returned `id` as the
   * event's correlation id.
   */
  async create(input: CreateContactMessageInput): Promise<ContactMessage> {
    const [row] = await db
      .insert(contactMessages)
      .values({
        topic: input.topic,
        name: input.name,
        email: input.email,
        company: input.company,
        message: input.message,
        userId: input.userId,
      })
      .returning();
    if (row === undefined) {
      throw new Error('contact_messages insert returned no row');
    }
    return row;
  },
};
