'use client';

import { useCallback, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import * as Sentry from '@sentry/nextjs';
import { toast } from 'sonner';
import { removeCompanyMember } from '@/lib/actions/team-members/remove-company-member';
import { REMOVE_FAILED_ERROR } from '@/lib/actions/team-members/member-action-errors';
import type { TeamMemberView, TeamMembersDto } from '@/lib/team-members/types';

type PartyScope = Pick<TeamMembersDto, 'partyId' | 'partyName'>;

interface MemberRemoval {
  /** The member whose confirm is open, if any. */
  confirmingId: string | null;
  /** Open the confirm for this member. */
  ask: (userId: string) => void;
  /** Close the confirm without removing ("Keep"). */
  keep: () => void;
  remove: (member: TeamMemberView) => void;
  isRemoving: (userId: string) => boolean;
  /** Members removed in this session — their rows disappear before the refresh lands. */
  removedIds: readonly string[];
}

/**
 * Company member removal for the Members card (BAL-690). One confirm is open at a time. On
 * success the row is hidden and a toast confirms it, then the route refreshes to the truth; a
 * refusal or a throw closes the confirm, toasts the error and keeps the row. There is no Undo:
 * ending a membership is not reversible from here — the person is invited again instead. A ref
 * guards a double click, so one removal is one call.
 */
export function useMemberRemoval({ partyId, partyName }: Readonly<PartyScope>): MemberRemoval {
  const router = useRouter();
  const [confirmingId, setConfirmingId] = useState<string | null>(null);
  const [removingIds, setRemovingIds] = useState<readonly string[]>([]);
  const [removedIds, setRemovedIds] = useState<readonly string[]>([]);
  const inFlight = useRef(new Set<string>());

  const ask = useCallback((userId: string) => setConfirmingId(userId), []);
  const keep = useCallback(() => setConfirmingId(null), []);
  const isRemoving = useCallback((userId: string) => removingIds.includes(userId), [removingIds]);

  const run = useCallback(
    async (member: TeamMemberView): Promise<void> => {
      const { userId, name } = member;
      try {
        const result = await removeCompanyMember({ companyId: partyId, userId });
        if (result.success) {
          setRemovedIds((current) => [...current, userId]);
          toast.success(
            result.removed
              ? `${name} was removed from ${partyName}`
              : `${name} is already off the team`
          );
          router.refresh();
          return;
        }
        toast.error(result.error);
        router.refresh();
      } catch (error) {
        Sentry.captureException(error);
        toast.error(REMOVE_FAILED_ERROR);
      } finally {
        setConfirmingId((current) => (current === userId ? null : current));
      }
    },
    [partyId, partyName, router]
  );

  const remove = useCallback(
    (member: TeamMemberView) => {
      if (inFlight.current.has(member.userId)) return;
      inFlight.current.add(member.userId);
      setRemovingIds((current) => [...current, member.userId]);
      run(member)
        .catch((error: unknown) => Sentry.captureException(error))
        .finally(() => {
          inFlight.current.delete(member.userId);
          setRemovingIds((current) => current.filter((id) => id !== member.userId));
        });
    },
    [run]
  );

  return { confirmingId, ask, keep, remove, isRemoving, removedIds };
}
