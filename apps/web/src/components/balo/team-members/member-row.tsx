'use client';

import { useCallback } from 'react';
import { Star } from 'lucide-react';
import { LocalDate } from '@/components/local-date';
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar';
import type { ExpertStanding, TeamMemberView, TeamMembersDto } from '@/lib/team-members/types';
import type { JoinedLine } from './members-format';
import { RoleMenu } from './role-menu';
import type { RowPolicy } from './row-policy';

interface MemberRowProps {
  party: TeamMembersDto['party'];
  partyName: string;
  member: TeamMemberView;
  /** The role to show — the optimistic one while a change is in flight. */
  role: string;
  isViewer: boolean;
  joined: JoinedLine;
  policy: RowPolicy;
  busy: boolean;
  onRoleChange: (member: TeamMemberView, role: string) => void;
  /** Opens the removal confirm for this member. */
  onAskRemove: (member: TeamMemberView) => void;
  /** Agency only: active engagements this member delivers; shown as "N active" when above 0. */
  activeCount?: number;
  /** Opens the leave confirm. Set only on the viewer's own non-owner agency row. */
  onAskLeave?: (member: TeamMemberView) => void;
  /** Focus the role control on mount — this row returning after "Keep". */
  focusRoleOnMount?: boolean;
}

function initialsOf(name: string): string {
  return name
    .split(' ')
    .map((part) => part[0])
    .filter(Boolean)
    .join('')
    .slice(0, 2)
    .toUpperCase();
}

function ExpertStat({ standing }: Readonly<{ standing: ExpertStanding }>): React.JSX.Element {
  if (standing.kind === 'not_consulting') {
    return <span className="text-muted-foreground text-xs">Doesn&apos;t consult</span>;
  }
  if (standing.kind === 'applying') {
    return <span className="text-muted-foreground text-xs">Application in progress</span>;
  }
  if (standing.kind === 'new') {
    return <span className="text-muted-foreground text-xs">New to Balo</span>;
  }
  const label = `${standing.rating.toFixed(1)} from ${standing.reviewCount} ${
    standing.reviewCount === 1 ? 'review' : 'reviews'
  }`;
  return (
    <span className="text-muted-foreground inline-flex items-center gap-1 text-xs" title={label}>
      <Star className="h-3 w-3" aria-hidden="true" />
      <span aria-hidden="true">
        {standing.rating.toFixed(1)} ({standing.reviewCount})
      </span>
      <span className="sr-only">
        {standing.rating.toFixed(1)} from {standing.reviewCount}{' '}
        {standing.reviewCount === 1 ? 'review' : 'reviews'}
      </span>
    </span>
  );
}

/** One member: avatar, name, email · joined line, an agency expert stat, and the role control. */
export function MemberRow({
  party,
  partyName,
  member,
  role,
  isViewer,
  joined,
  policy,
  busy,
  onRoleChange,
  onAskRemove,
  activeCount = 0,
  onAskLeave,
  focusRoleOnMount,
}: Readonly<MemberRowProps>): React.JSX.Element {
  const consults = member.expert?.kind !== 'not_consulting';
  const handleSelect = useCallback(
    (next: string) => onRoleChange(member, next),
    [onRoleChange, member]
  );
  const handleRemove = useCallback(() => onAskRemove(member), [onAskRemove, member]);
  const handleLeave = useCallback(() => onAskLeave?.(member), [onAskLeave, member]);

  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-2 py-3">
      <Avatar className="h-9 w-9 flex-none">
        {member.avatarUrl && <AvatarImage src={member.avatarUrl} alt="" />}
        <AvatarFallback className="from-primary bg-gradient-to-br to-purple-600 text-xs font-bold text-white">
          {initialsOf(member.name)}
        </AvatarFallback>
      </Avatar>
      <div className="min-w-0 flex-1 basis-48">
        <div className="text-foreground flex items-center gap-2 text-sm font-semibold">
          <span className="truncate">{member.name}</span>
          {isViewer && (
            <span className="bg-muted text-muted-foreground rounded-full px-2 py-0.5 text-[11px] font-medium">
              You
            </span>
          )}
        </div>
        <div className="text-muted-foreground flex flex-wrap items-center gap-x-2 text-xs">
          <span className="truncate">{member.email}</span>
          <span aria-hidden="true">·</span>
          <span>
            {joined.lead} <LocalDate iso={joined.iso} />
          </span>
        </div>
        {party === 'agency' && (member.expert !== null || activeCount > 0) && (
          <div className="mt-1 flex flex-wrap items-center gap-x-1.5">
            {member.expert !== null && <ExpertStat standing={member.expert} />}
            {activeCount > 0 && (
              <>
                {member.expert !== null && (
                  <span className="text-muted-foreground text-xs" aria-hidden="true">
                    ·
                  </span>
                )}
                <span className="text-muted-foreground text-xs">{activeCount} active</span>
              </>
            )}
          </div>
        )}
      </div>
      <RoleMenu
        party={party}
        name={member.name}
        partyName={partyName}
        role={role}
        consults={consults}
        policy={policy}
        busy={busy}
        onSelect={handleSelect}
        onRemove={handleRemove}
        onLeave={onAskLeave ? handleLeave : undefined}
        focusOnMount={focusRoleOnMount}
      />
    </div>
  );
}
