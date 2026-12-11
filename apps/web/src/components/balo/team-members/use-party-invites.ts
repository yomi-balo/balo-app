'use client';

import { useCallback, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import * as Sentry from '@sentry/nextjs';
import { toast } from 'sonner';
import { cancelPartyInvite } from '@/lib/actions/team-members/cancel-party-invite';
import { resendPartyInvite } from '@/lib/actions/team-members/resend-party-invite';
import type { PartyInviteView } from '@/lib/team-members/types';

interface PartyInvites {
  /** The invites to show — cancelled ones drop out at once. Null when the read failed. */
  visible: PartyInviteView[] | null;
  isBusy: (inviteId: string) => boolean;
  resend: (invite: PartyInviteView) => void;
  cancel: (invite: PartyInviteView) => void;
}

const RESEND_ERROR = 'Could not resend this invite. Please try again.';
const CANCEL_ERROR = 'Could not cancel this invite. Please try again.';

function without(ids: readonly string[], id: string): string[] {
  return ids.filter((existing) => existing !== id);
}

/**
 * Resend and cancel for the waiting invites. Cancel hides the row at once and restores it, with
 * the error toast, when the action refuses or throws. Both refresh the route when they finish,
 * so the list and the "Waiting to join" count come from the server again.
 */
export function usePartyInvites(waiting: readonly PartyInviteView[] | null): PartyInvites {
  const router = useRouter();
  const [hiddenIds, setHiddenIds] = useState<readonly string[]>([]);
  const [busyIds, setBusyIds] = useState<readonly string[]>([]);

  const visible = useMemo(
    () => (waiting === null ? null : waiting.filter((invite) => !hiddenIds.includes(invite.id))),
    [waiting, hiddenIds]
  );
  const isBusy = useCallback((inviteId: string) => busyIds.includes(inviteId), [busyIds]);

  const resend = useCallback(
    (invite: PartyInviteView) => {
      setBusyIds((current) => [...current, invite.id]);
      const run = async (): Promise<void> => {
        try {
          const result = await resendPartyInvite({ inviteId: invite.id });
          if (result.success) {
            toast.success(`Invite sent again to ${result.email}`);
          } else {
            toast.error(result.error);
          }
        } catch (error) {
          Sentry.captureException(error);
          toast.error(RESEND_ERROR);
        } finally {
          setBusyIds((current) => without(current, invite.id));
          router.refresh();
        }
      };
      run().catch((error: unknown) => Sentry.captureException(error));
    },
    [router]
  );

  const cancel = useCallback(
    (invite: PartyInviteView) => {
      setBusyIds((current) => [...current, invite.id]);
      setHiddenIds((current) => [...current, invite.id]);
      const run = async (): Promise<void> => {
        try {
          const result = await cancelPartyInvite({ inviteId: invite.id });
          if (result.success) {
            toast.success('Invite cancelled');
          } else {
            setHiddenIds((current) => without(current, invite.id));
            toast.error(result.error);
          }
        } catch (error) {
          Sentry.captureException(error);
          setHiddenIds((current) => without(current, invite.id));
          toast.error(CANCEL_ERROR);
        } finally {
          setBusyIds((current) => without(current, invite.id));
          router.refresh();
        }
      };
      run().catch((error: unknown) => Sentry.captureException(error));
    },
    [router]
  );

  return { visible, isBusy, resend, cancel };
}
