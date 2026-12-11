'use server';

import 'server-only';

import { z } from 'zod';
import { revalidatePath } from 'next/cache';
import { companyWorkspaceKey } from '@balo/shared/workspaces';
import { requireOnboardedUser } from '@/lib/auth/session';
import { log } from '@/lib/logging';
import { acceptCompanyInvite } from '@/lib/party-invites/accept-company-invite';
import { switchWorkspace } from '@/lib/workspaces/switch-workspace';

export type AcceptPartyInviteResult =
  | { success: true; joined: boolean; companyName: string }
  | { success: false; error: string };

const inputSchema = z.object({ inviteId: z.uuid() });

/**
 * Accept a company invite from the accept screen (BAL-689), for an account that has finished
 * onboarding. The shared core re-checks the signed-in account's verified address against the
 * invite; on a join (or when the person is already on the team) the session lands in the team's
 * workspace. A failed switch is logged and the accept still reports success: the membership is
 * written, and the person can pick the workspace from the switcher.
 */
export async function acceptPartyInvite(input: {
  inviteId: string;
}): Promise<AcceptPartyInviteResult> {
  let user;
  try {
    user = await requireOnboardedUser();
  } catch {
    return { success: false, error: 'You must be signed in to do this.' };
  }

  const parsed = inputSchema.safeParse(input);
  if (!parsed.success) return { success: false, error: 'Invalid request.' };

  const accepted = await acceptCompanyInvite(user, parsed.data.inviteId, 'accept_screen');
  if (!accepted.ok) return { success: false, error: accepted.error };

  try {
    const switched = await switchWorkspace(
      user,
      companyWorkspaceKey(accepted.companyId),
      'invite_accepted'
    );
    if (!switched.ok) {
      log.warn('Workspace switch after invite accept was refused', {
        userId: user.id,
        companyId: accepted.companyId,
        reason: switched.reason,
      });
    }
  } catch (error) {
    log.warn('Workspace switch after invite accept failed', {
      userId: user.id,
      companyId: accepted.companyId,
      error: error instanceof Error ? error.message : String(error),
    });
  }

  revalidatePath('/', 'layout');
  return { success: true, joined: accepted.joined, companyName: accepted.companyName };
}
