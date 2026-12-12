'use server';

import 'server-only';

import { z } from 'zod';
import { revalidatePath } from 'next/cache';
import {
  clientPartyRecipientsRepository,
  projectRequestsRepository,
  InvalidStatusTransitionError,
} from '@balo/db';
import { PLATFORM_CAPABILITIES } from '@/lib/authz/platform';
import { log } from '@/lib/logging';
import { publishNotificationEvent } from '@/lib/notifications/publish';
import { requireRequestStaffCapability } from './_shared/require-request-staff-capability';

const inputSchema = z.object({ requestId: z.uuid() });

export type RequestExploratoryMeetingResult =
  | {
      success: true;
      from: 'requested';
      to: 'exploratory_meeting_requested';
      /** ms from request creation → this (first) admin action — analytics. */
      firstAdminActionMs: number;
    }
  | { success: false; error: string };

/**
 * Admin triage — request an exploratory call (`requested → exploratory_meeting_requested`).
 *
 * The transition is the real, authoritative state change; the client's "Book
 * exploratory call" CTA (see `book-exploratory.ts`) is a downstream confirmation
 * stub and does NOT drive this. `expectedFrom: 'requested'` is the
 * optimistic-concurrency guard against two admins racing.
 */
export async function requestExploratoryMeetingAction(
  input: z.infer<typeof inputSchema>
): Promise<RequestExploratoryMeetingResult> {
  const auth = await requireRequestStaffCapability(
    PLATFORM_CAPABILITIES.MANAGE_ANY_REQUEST_SOURCING
  );
  if (!auth.ok) {
    return { success: false, error: auth.error };
  }
  const admin = auth.user;

  const parsed = inputSchema.safeParse(input);
  if (!parsed.success) {
    return { success: false, error: 'Invalid request.' };
  }
  const { requestId } = parsed.data;

  try {
    const updated = await projectRequestsRepository.transitionStatus({
      id: requestId,
      to: 'exploratory_meeting_requested',
      expectedFrom: 'requested',
    });

    log.info('Exploratory meeting requested', { requestId, adminUserId: admin.id });

    // Fire-and-forget — notification failure must not block the admin action. The notice is the
    // client's to read, so it is skipped while the request has no client contact to address.
    const clientRecipientId = await clientPartyRecipientsRepository.resolveRequestClientRecipientId(
      { companyId: updated.companyId, createdByUserId: updated.createdByUserId }
    );
    if (clientRecipientId === undefined) {
      log.info('Exploratory notice skipped — request has no client contact', { requestId });
    } else {
      publishNotificationEvent('project.exploratory_requested', {
        correlationId: requestId,
        recipientId: clientRecipientId,
        projectRequestId: requestId,
        title: updated.title,
      }).catch(() => {
        // publishNotificationEvent logs internally.
      });
    }

    revalidatePath(`/projects/${requestId}`);

    return {
      success: true,
      from: 'requested',
      to: 'exploratory_meeting_requested',
      firstAdminActionMs: Date.now() - updated.createdAt.getTime(),
    };
  } catch (error) {
    log.error('Failed to request exploratory meeting', {
      requestId,
      error: error instanceof Error ? error.message : String(error),
      stack: error instanceof Error ? error.stack : undefined,
    });
    if (error instanceof InvalidStatusTransitionError) {
      return { success: false, error: 'This request can no longer move to an exploratory call.' };
    }
    return { success: false, error: 'Could not request an exploratory call. Please try again.' };
  }
}
