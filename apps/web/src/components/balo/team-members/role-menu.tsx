'use client';

import { useCallback, useEffect, useRef } from 'react';
import { ChevronDown, Lock } from 'lucide-react';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import type { TeamMembersDto } from '@/lib/team-members/types';
import { ROLE_HELP, roleLabel } from './members-format';
import type { RowPolicy } from './row-policy';

interface RoleMenuProps {
  party: TeamMembersDto['party'];
  name: string;
  /** The team's name, for "Remove from {partyName}". */
  partyName: string;
  /** The role to show — the optimistic one while a change is in flight. */
  role: string;
  /** False for a member with no expert profile: their base role then reads "Member". */
  consults?: boolean;
  policy: RowPolicy;
  busy: boolean;
  onSelect: (role: string) => void;
  /** Opens the removal confirm. The menu item shows only in edit mode, for a removable row. */
  onRemove?: () => void;
  /** Move focus to the trigger on mount — a row coming back after "Keep". */
  focusOnMount?: boolean;
}

/**
 * One member's role control. `read` is plain text; `locked` is a menu that only explains why
 * the role cannot change; `edit` is a radio menu of the assignable roles. The trigger is
 * `aria-disabled` while that member's change is in flight — it stays focusable, and a
 * selection is ignored, so a double-click cannot double-submit.
 */
export function RoleMenu({
  party,
  name,
  partyName,
  role,
  consults = true,
  policy,
  busy,
  onSelect,
  onRemove,
  focusOnMount = false,
}: Readonly<RoleMenuProps>): React.JSX.Element {
  const triggerRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (focusOnMount) triggerRef.current?.focus();
  }, [focusOnMount]);

  const handleValue = useCallback(
    (next: string) => {
      if (!busy && next !== role) onSelect(next);
    },
    [busy, role, onSelect]
  );

  const handleRemove = useCallback(() => {
    if (!busy) onRemove?.();
  }, [busy, onRemove]);

  if (policy.mode === 'read') {
    return (
      <span className="text-foreground text-[13px] font-medium">{roleLabel(role, consults)}</span>
    );
  }

  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        ref={triggerRef}
        aria-disabled={busy}
        aria-label={`${roleLabel(role, consults)}. Access for ${name}`}
        className="border-border bg-background text-foreground hover:bg-accent focus-visible:ring-ring inline-flex min-h-11 items-center gap-1.5 rounded-lg border px-3 text-[13px] font-semibold transition-colors focus-visible:ring-2 focus-visible:outline-none aria-disabled:opacity-60 sm:min-h-9"
      >
        {policy.mode === 'locked' && <Lock className="h-3.5 w-3.5" aria-hidden="true" />}
        {roleLabel(role, consults)}
        <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-72">
        {policy.mode === 'locked' ? (
          <p className="text-muted-foreground px-2 py-2 text-[13px] leading-relaxed">
            {policy.reason}
          </p>
        ) : (
          <>
            <DropdownMenuRadioGroup value={role} onValueChange={handleValue}>
              {policy.choices.map((choice) => (
                <DropdownMenuRadioItem key={choice} value={choice} className="items-start py-2">
                  <span className="flex flex-col gap-0.5">
                    <span className="text-foreground text-sm font-semibold">
                      {roleLabel(choice, consults)}
                    </span>
                    <span className="text-muted-foreground text-xs leading-snug">
                      {ROLE_HELP[party][choice]}
                    </span>
                  </span>
                </DropdownMenuRadioItem>
              ))}
            </DropdownMenuRadioGroup>
            {policy.removable && onRemove && (
              <>
                <DropdownMenuSeparator />
                <DropdownMenuItem
                  disabled={busy}
                  onSelect={handleRemove}
                  className="text-destructive-strong focus:text-destructive-strong min-h-11 text-[13.5px] font-medium sm:min-h-9"
                >
                  Remove from {partyName}
                </DropdownMenuItem>
              </>
            )}
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
