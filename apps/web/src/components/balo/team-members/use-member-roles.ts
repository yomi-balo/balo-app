'use client';

import { useCallback, useState } from 'react';
import { useRouter } from 'next/navigation';
import * as Sentry from '@sentry/nextjs';
import { toast } from 'sonner';
import { changeMemberRole } from '@/lib/actions/team-members/change-member-role';
import type { TeamMemberView, TeamMembersDto } from '@/lib/team-members/types';
import { withArticle } from './members-format';
import { memberRowPolicy } from './row-policy';

/**
 * An optimistic role, valid only while the server still reports `from` and the change is in
 * flight. It is dropped as soon as the action settles (the refreshed list then carries the
 * truth), so a stale override can never re-apply if the server role later returns to `from`.
 */
interface RoleOverride {
  from: string;
  to: string;
}

type PartyScope = Pick<TeamMembersDto, 'party' | 'partyId' | 'viewer'>;

interface MemberRoles {
  /** The role to display for a member (optimistic while a change is in flight). */
  roleOf: (member: TeamMemberView) => string;
  isBusy: (userId: string) => boolean;
  change: (member: TeamMemberView, toRole: string) => void;
}

const GENERIC_ERROR = 'Could not change this role. Please try again.';

/**
 * Role changes for the Members card: apply the role optimistically, call `changeMemberRole`,
 * and roll back with a toast on failure. A success toast offers Undo only when the viewer
 * could make the reverse change themself — an admin who promotes someone gets no Undo,
 * because demoting an admin needs the owner. A refusal also refreshes the page: the usual
 * cause is a concurrent change ("stale"), and the row should then show the live role.
 */
export function useMemberRoles({ party, partyId, viewer }: Readonly<PartyScope>): MemberRoles {
  const router = useRouter();
  const [overrides, setOverrides] = useState<Readonly<Record<string, RoleOverride>>>({});
  const [busyIds, setBusyIds] = useState<readonly string[]>([]);

  const roleOf = useCallback(
    (member: TeamMemberView): string => {
      const override = overrides[member.userId];
      return override?.from === member.role ? override.to : member.role;
    },
    [overrides]
  );

  const isBusy = useCallback((userId: string) => busyIds.includes(userId), [busyIds]);

  const run: (member: TeamMemberView, fromRole: string, toRole: string) => Promise<void> =
    useCallback(
      async (member, fromRole, toRole) => {
        const { userId } = member;
        setOverrides((current) => ({ ...current, [userId]: { from: fromRole, to: toRole } }));
        setBusyIds((current) => [...current, userId]);

        const clearOverride = (): void =>
          setOverrides((current) =>
            Object.fromEntries(Object.entries(current).filter(([id]) => id !== userId))
          );

        try {
          const result = await changeMemberRole({ partyType: party, partyId, userId, toRole });
          clearOverride();
          if (!result.success) {
            toast.error(result.error);
            router.refresh();
            return;
          }
          const canUndo =
            result.changed &&
            memberRowPolicy({ party, viewer, member: { userId, role: toRole } }).mode === 'edit';
          toast.success(
            `${member.name} is now ${withArticle(toRole, member.expert?.kind !== 'not_consulting')}`,
            {
              action: canUndo
                ? {
                    label: 'Undo',
                    onClick: () => {
                      // The undo reverses the change: it starts from the new role.
                      const undoFromRole = toRole;
                      const undoToRole = fromRole;
                      run(member, undoFromRole, undoToRole).catch((error: unknown) =>
                        Sentry.captureException(error)
                      );
                    },
                  }
                : undefined,
            }
          );
        } catch (error) {
          Sentry.captureException(error);
          clearOverride();
          toast.error(GENERIC_ERROR);
        } finally {
          setBusyIds((current) => current.filter((id) => id !== userId));
        }
      },
      [party, partyId, viewer, router]
    );

  const change = useCallback(
    (member: TeamMemberView, toRole: string) => {
      const fromRole = roleOf(member);
      if (fromRole === toRole) return;
      run(member, member.role, toRole).catch((error: unknown) => Sentry.captureException(error));
    },
    [roleOf, run]
  );

  return { roleOf, isBusy, change };
}
