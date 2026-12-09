'use client';

import { useCallback, useState } from 'react';
import { toast } from 'sonner';
import type { PendingJoinRequestRow } from '@balo/db';
import { approveJoinRequest } from '../_actions/approve-join-request';
import { declineJoinRequest } from '../_actions/decline-join-request';

type ResolveKind = 'approve' | 'decline';

export interface JoinRequestQueue {
  /** Requests still waiting, with optimistically resolved rows already removed. */
  visible: ReadonlyArray<PendingJoinRequestRow>;
  errorIds: ReadonlySet<string>;
  busyIds: ReadonlySet<string>;
  onApprove: (id: string) => void;
  onDecline: (id: string) => void;
}

function withId(set: ReadonlySet<string>, id: string): ReadonlySet<string> {
  return new Set(set).add(id);
}

function withoutId(set: ReadonlySet<string>, id: string): ReadonlySet<string> {
  const next = new Set(set);
  next.delete(id);
  return next;
}

/**
 * The company join-request queue's optimistic state (BAL-347, folded into Members by BAL-684).
 * Approve/decline removes the row immediately (it moves to Resolved once the action's
 * `revalidatePath` refreshes the RSC); on `{ success: false }` the row is RESTORED in place
 * with an inline error and a `toast.error`. Reuses the existing approve/decline Server Actions
 * unchanged.
 */
export function useJoinRequestQueue(
  pending: ReadonlyArray<PendingJoinRequestRow>
): JoinRequestQueue {
  const [hiddenIds, setHiddenIds] = useState<ReadonlySet<string>>(new Set());
  const [errorIds, setErrorIds] = useState<ReadonlySet<string>>(new Set());
  const [busyIds, setBusyIds] = useState<ReadonlySet<string>>(new Set());

  const resolve = useCallback(async (id: string, kind: ResolveKind): Promise<void> => {
    setErrorIds((prev) => withoutId(prev, id));
    setHiddenIds((prev) => withId(prev, id));
    setBusyIds((prev) => withId(prev, id));
    try {
      const result =
        kind === 'approve'
          ? await approveJoinRequest({ requestId: id })
          : await declineJoinRequest({ requestId: id });
      if (result.success) {
        toast.success(kind === 'approve' ? 'Request approved' : 'Request declined');
      } else {
        setHiddenIds((prev) => withoutId(prev, id));
        setErrorIds((prev) => withId(prev, id));
        toast.error(result.error);
      }
    } finally {
      setBusyIds((prev) => withoutId(prev, id));
    }
  }, []);

  const onApprove = useCallback(
    (id: string) => {
      resolve(id, 'approve').catch(() => undefined);
    },
    [resolve]
  );
  const onDecline = useCallback(
    (id: string) => {
      resolve(id, 'decline').catch(() => undefined);
    },
    [resolve]
  );

  return {
    visible: pending.filter((request) => !hiddenIds.has(request.id)),
    errorIds,
    busyIds,
    onApprove,
    onDecline,
  };
}
