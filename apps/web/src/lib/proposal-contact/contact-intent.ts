import 'server-only';

import { cookies } from 'next/headers';
import type { NextRequest } from 'next/server';
import { sealData, unsealData } from 'iron-session';
import { z } from 'zod';
import { CONTACT_LANDINGS } from '@balo/shared/project-requests';
import { sessionConfig } from '@/lib/auth/config';

/** The httpOnly cookie that carries the chosen action across the OAuth round trip. */
export const CONTACT_INTENT_COOKIE = 'balo_contact_intent';

const INTENT_TTL_SECONDS = 600;

const contactIntentSchema = z.object({
  v: z.literal(1),
  linkId: z.uuid(),
  requestId: z.uuid(),
  relationshipId: z.uuid(),
  companyId: z.uuid(),
  recipientEmail: z.string().min(3).max(320),
  action: z.enum(CONTACT_LANDINGS),
  timezone: z.string().max(64).nullable(),
  /** The raw link token, so a non-contact can be sent back to the shared page. Optional: a cookie sealed by an earlier build has none. */
  token: z.string().min(32).max(128).optional(),
});

/**
 * What a contact chose on their proposal link, sealed so the sign-in callback can finish it: the
 * link and proposal it came from, the address the link is bound to, the action and the browser
 * time zone. Written only by a server action after it resolved the live contact link.
 */
export type ContactIntent = z.infer<typeof contactIntentSchema>;

/** Seal the intent into the httpOnly cookie, valid for ten minutes (the OAuth round trip). */
export async function setContactIntent(intent: ContactIntent): Promise<void> {
  const sealed = await sealData(intent, {
    password: sessionConfig.password,
    ttl: INTENT_TTL_SECONDS,
  });
  const cookieStore = await cookies();
  cookieStore.set(CONTACT_INTENT_COOKIE, sealed, {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    maxAge: INTENT_TTL_SECONDS,
    path: '/',
  });
}

/**
 * The intent in the request's cookie, or undefined when it is absent, tampered with, expired or
 * not the expected shape.
 */
export async function readContactIntent(req: NextRequest): Promise<ContactIntent | undefined> {
  const sealed = req.cookies.get(CONTACT_INTENT_COOKIE)?.value;
  if (!sealed) return undefined;
  try {
    const data = await unsealData(sealed, {
      password: sessionConfig.password,
      ttl: INTENT_TTL_SECONDS,
    });
    const parsed = contactIntentSchema.safeParse(data);
    return parsed.success ? parsed.data : undefined;
  } catch {
    return undefined;
  }
}
