import { KeyRound } from 'lucide-react';
import { CAPABILITIES, roleHasCapability } from '@balo/shared/authz';
import { roleLabel } from '@/components/balo/team-members/members-format';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import type { OwnershipMemberDto } from '../_lib/ownership-types';

interface OwnershipMemberRowProps {
  member: OwnershipMemberDto;
  /** The owner row: a primary "Owner" badge and never an action. */
  isOwner?: boolean;
  /** Shows "Make owner". Off for the owner, for view-only staff and while this row's panel is open. */
  canMakeOwner?: boolean;
  /** Keeps "Make owner" visible but inert, e.g. right after a transfer until the refreshed team arrives. */
  makeOwnerDisabled?: boolean;
  onMakeOwner?: (member: OwnershipMemberDto) => void;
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

/** The base role (member / expert) reads muted; admin and owner read as ordinary outline badges. */
function isBaseRole(role: string): boolean {
  return !roleHasCapability(role, CAPABILITIES.MANAGE_MEMBERS);
}

/** The DOM id of a row's "Make owner" button, so the workspace can return focus to it. */
export function makeOwnerButtonId(userId: string): string {
  return `make-owner-${userId}`;
}

/** One person on the ownership page: avatar, name, role, the application flag, email, and the action. */
export function OwnershipMemberRow({
  member,
  isOwner = false,
  canMakeOwner = false,
  makeOwnerDisabled = false,
  onMakeOwner,
}: Readonly<OwnershipMemberRowProps>): React.JSX.Element {
  const handleMakeOwner = (): void => onMakeOwner?.(member);

  return (
    <div className="flex flex-wrap items-start gap-3">
      <span
        aria-hidden="true"
        className="bg-muted text-muted-foreground flex size-9 flex-none items-center justify-center rounded-full text-xs font-semibold"
      >
        {initialsOf(member.name)}
      </span>
      <div className="min-w-0 flex-1 basis-48">
        <div className="text-foreground flex flex-wrap items-center gap-2 text-sm font-semibold">
          <span className="[overflow-wrap:anywhere]">{member.name}</span>
          {isOwner ? (
            <Badge variant="outline" className="bg-primary/10 text-primary border-primary/20">
              Owner
            </Badge>
          ) : (
            <Badge
              variant="outline"
              className={cn(isBaseRole(member.role) && 'bg-muted text-muted-foreground')}
            >
              {roleLabel(member.role, member.consults)}
            </Badge>
          )}
          {member.applying && (
            <Badge
              variant="outline"
              className="bg-warning/15 text-warning-strong border-transparent"
            >
              Application in review
            </Badge>
          )}
        </div>
        <p className="text-muted-foreground mt-0.5 text-xs [overflow-wrap:anywhere]">
          {member.email}
        </p>
      </div>
      {canMakeOwner && (
        <div className="max-[479px]:basis-full max-[479px]:pl-12">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            id={makeOwnerButtonId(member.userId)}
            onClick={handleMakeOwner}
            disabled={makeOwnerDisabled}
            className="text-primary hover:text-primary min-h-11 gap-1.5"
          >
            <KeyRound className="size-3.5" aria-hidden="true" />
            Make owner <span className="sr-only">{`— ${member.name}`}</span>
          </Button>
        </div>
      )}
    </div>
  );
}
