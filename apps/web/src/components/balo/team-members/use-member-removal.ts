'use client';

import { useCallback, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import * as Sentry from '@sentry/nextjs';
import { toast } from 'sonner';
import { removeAgencyMember } from '@/lib/actions/team-members/remove-agency-member';
import { removeCompanyMember } from '@/lib/actions/team-members/remove-company-member';
import { REMOVE_FAILED_ERROR } from '@/lib/actions/team-members/member-action-errors';
import type { TeamMemberView, TeamMembersDto } from '@/lib/team-members/types';

function removedMessage(name: string, partyName: string, awaitingCount: number): string {
  const removed = `${name} was removed from ${partyName}`;
  if (awaitingCount === 0) return removed;
  const need = awaitingCount === 1 ? '1 item needs' : `${awaitingCount} items need`;
  return `${removed}. ${need} an expert.`;
}

function awaitingCountOf(result: object): number {
  return 'awaitingCount' in result && typeof result.awaitingCount === 'number'
    ? result.awaitingCount
    : 0;
}

type PartyScope = Pick<TeamMembersDto, 'party' | 'partyId' | 'partyName'>;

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
 * Member removal for the Members card, company (BAL-690) and agency (BAL-685). One confirm is open
 * at a time. An agency removal that leaves live work for the agency says so in the toast. On
 * success the row is hidden and a toast confirms it, then the route refreshes to the truth; a
 * refusal or a throw closes the confirm, toasts the error and keeps the row. There is no Undo:
 * ending a membership is not reversible from here — the person is invited again instead. A ref
 * guards a double click, so one removal is one call.
 */
export function useMemberRemoval({
  party,
  partyId,
  partyName,
}: Readonly<PartyScope>): MemberRemoval {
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
        const result =
          party === 'agency'
            ? await removeAgencyMember({ agencyId: partyId, userId })
            : await removeCompanyMember({ companyId: partyId, userId });
        if (result.success) {
          setRemovedIds((current) => [...current, userId]);
          const awaitingCount = awaitingCountOf(result);
          toast.success(
            result.removed
              ? removedMessage(name, partyName, awaitingCount)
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
    [party, partyId, partyName, router]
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
