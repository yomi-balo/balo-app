'use client';

import { useSidebar } from './sidebar-context';
import { SidebarNavLink } from './sidebar-nav-link';
import { SidebarNavSection } from './sidebar-nav-section';
import { resolveNavItems, type EnabledNavEntry } from './nav-registry';
import { useNavItemTracking } from './use-nav-item-tracking';
import { NAV_BADGE_RENDERERS, type NavBadgeCounts } from './nav-badges';
import { Logo } from './logo';
import { WorkspaceSwitcher } from './workspace-switcher';
import { LiveStatusPill } from './live-status/live-status-pill';
import { UserMenu } from './user-menu';
import { Button } from '@/components/ui/button';
import { Separator } from '@/components/ui/separator';
import { TooltipProvider } from '@/components/ui/tooltip';
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar';
import { liveStatusForActiveWorkspace } from '@balo/shared/workspaces';
import { PanelLeftClose, PanelLeft, Shield } from 'lucide-react';
import { cn } from '@/lib/utils';
import { modeLabel } from './workspace-presentation';

function SidebarContent({ isCollapsed }: { isCollapsed: boolean }): React.JSX.Element {
  const {
    activeMode,
    userName,
    userInitials,
    userAvatarUrl,
    checklistCompletedCount,
    checklistAllComplete,
    agencyPayoutDetailsNeeded,
    navContext,
    workspaces,
    activeWorkspaceKey,
    liveStatus,
  } = useSidebar();

  // One rule for "the active workspace is the expert one" — pill and dot read the same value.
  const sidebarLiveStatus = liveStatusForActiveWorkspace(
    workspaces,
    activeWorkspaceKey,
    liveStatus ?? null
  );
  const primaryItems = resolveNavItems(navContext, 'primary');
  const secondaryItems = resolveNavItems(navContext, 'secondary');
  const adminItems = resolveNavItems(navContext, 'admin');
  const trackNavItem = useNavItemTracking('sidebar', navContext.workspaceType);
  const badgeCounts: NavBadgeCounts = {
    checklistCompletedCount,
    checklistAllComplete,
    agencyPayoutDetailsNeeded,
  };
  // D10 + D11: the Logo yields the collapsed rail TO the switcher — but only when there IS one.
  const showLogo = !isCollapsed || workspaces.length === 0;

  const renderLink = (entry: EnabledNavEntry, isSecondary: boolean): React.JSX.Element => (
    <SidebarNavLink
      key={entry.key}
      href={entry.href}
      label={entry.label}
      icon={entry.icon}
      isCollapsed={isCollapsed}
      isSecondary={isSecondary}
      jumpOut={entry.jumpOut === true}
      jumpOutHint={entry.jumpOutHint}
      onClick={() => trackNavItem(entry.key)}
      suffix={entry.badgeSource ? NAV_BADGE_RENDERERS[entry.badgeSource](badgeCounts) : undefined}
    />
  );

  return (
    <div className="flex h-full flex-col pb-14">
      {/* Workspace header — D10: EXPANDED = Logo above the switcher; COLLAPSED = switcher
          avatar only (the prototype hides the Logo when collapsed,
          `balo-nav-explorer.jsx:966-970`; the shipped `Logo` always renders its 8×8 mark, so
          rendering both in the 40px rail box stacks two circles).
          ⚠ EXCEPTION — with ZERO workspaces there is no switcher, so nothing collides and the
          collapsed rail keeps the Logo mark rather than showing an empty 40px box.
          ⚠ The fixed `h-14` is GONE (D10 says the block gets taller). Consequence to expect in
          review: the sidebar header's `border-b` no longer lines up with `TopNav`'s `h-14`
          seam. That is what the prototype does too, and CLAUDE.md makes the prototype the
          design source of truth. */}
      <div className={cn('border-sidebar-border border-b px-3 pt-3.5 pb-3', isCollapsed && 'px-2')}>
        {showLogo && (
          <div
            className={cn(
              !isCollapsed && 'px-1',
              // `mb-2.5` only when the switcher actually renders beneath the Logo — with zero
              // workspaces `WorkspaceSwitcher` returns `null`, and the margin would otherwise
              // dangle under nothing.
              !isCollapsed && workspaces.length > 0 && 'mb-2.5',
              isCollapsed && 'flex justify-center'
            )}
          >
            <Logo iconOnly={isCollapsed} />
          </div>
        )}
        <WorkspaceSwitcher
          workspaces={workspaces}
          activeWorkspaceKey={activeWorkspaceKey}
          actorName={userName}
          actorInitials={userInitials}
          actorAvatarUrl={userAvatarUrl}
          isCollapsed={isCollapsed}
          liveState={sidebarLiveStatus?.state ?? null}
        />
        {/* BAL-603 — a SIBLING of the switcher, never inside it: the switcher renders nothing
            with zero workspaces, and the pill must not depend on that. Aligned under the name
            (`ml-[46px]` clears the 36px avatar + gap). Hidden collapsed; the avatar dot stays. */}
        {!isCollapsed && sidebarLiveStatus && (
          <div className="mt-1 ml-[46px]">
            <LiveStatusPill status={sidebarLiveStatus} variant="sidebar" />
          </div>
        )}
      </div>

      {/* BAL-534 — THE SCROLL REGION. The outer `<aside>` is `h-screen` (`:201`) and this column
          has no overflow handling of its own, so before this wrapper every section was fixed-height
          in a fixed-height box: once the content exceeded the viewport it simply ran off the
          bottom, unreachable, behind the absolutely-positioned collapse control (`:211`).
          Harmless while the tallest sidebar was ~607px — but the staff "Balo admin" group adds a
          separator, a heading and three 44px rows (~189px), which takes a company-mode staff
          sidebar past a 768px viewport and well past a 1366×768 laptop's ~640px of usable height.
          ⚠ `min-h-0` IS LOAD-BEARING: a flex item defaults to `min-height:auto`, which refuses to
          shrink below content height, so `overflow-y-auto` alone would never engage.
          ⚠ The header and the user pill stay OUTSIDE this wrapper — they must remain pinned, and
          the pill must not scroll away from above the collapse control.
          ⚠ `flex-1` stays on the <nav> so that when the content DOES fit, the secondary and admin
          groups still sit at the bottom of the available space exactly as before.
          ⚠ `overflow-x-hidden` IS DELIBERATE, not belt-and-braces: per CSS Overflow, when one axis
          is not `visible` the other computes `visible` → `auto`, so `overflow-y-auto` ALONE would
          silently make this box horizontally scrollable. The admin label animates `max-w-0` →
          `max-w-[150px]` over 220ms while holding `whitespace-nowrap`, so its intrinsic width
          exceeds the collapsed rail for the whole transition — exactly the window in which a
          transient horizontal scrollbar would flash. Pinning the axis removes the question. */}
      <div className="flex min-h-0 flex-1 flex-col overflow-x-hidden overflow-y-auto">
        {/* Primary navigation. BAL-497 — `space-y-1` moved INTO `SidebarNavSection`'s row stack as
          `gap-1`: `space-y-*` is a `~` sibling selector, so the pill (a sibling of the rows) would
          otherwise push every row down by 4px. */}
        <nav className="flex-1 p-3">
          <TooltipProvider delayDuration={0}>
            <SidebarNavSection section="primary" hrefs={primaryItems.map((entry) => entry.href)}>
              {primaryItems.map((entry) => renderLink(entry, false))}
            </SidebarNavSection>
          </TooltipProvider>
        </nav>

        <Separator className="bg-sidebar-border" />

        {/* Bottom navigation */}
        <div className="p-3">
          <TooltipProvider delayDuration={0}>
            <SidebarNavSection
              section="secondary"
              hrefs={secondaryItems.map((entry) => entry.href)}
            >
              {secondaryItems.map((entry) => renderLink(entry, true))}
            </SidebarNavSection>
          </TooltipProvider>
        </div>

        {/* BAL-534 / ADR-1053 Amendment 1 — the staff-only "Balo admin" group. THE SIDEBAR'S ONLY
          LABELLED GROUP: `primary` and `secondary` stay heading-less exactly as today, and this
          label is the design reference's shield + uppercase accent
          (`admin-home.jsx:2960-2977`) — new chrome, not a reuse.
          ⚠ RENDERED ONLY WHEN NON-EMPTY. `resolveNavItems` returns `[]` for every non-staff
          context, and an always-mounted group would add a bare heading, an empty pill and a
          third `<Separator/>` to every member's sidebar.
          ⚠ A `<div>`, NOT a second `<nav>` — `sidebar.test.tsx` resolves the primary nav with
          `getByRole('navigation')`, which must stay unambiguous. The bottom section is a
          `<div>` for the same reason. */}
        {adminItems.length > 0 && (
          <>
            <Separator className="bg-sidebar-border" />
            <div className="p-3" data-testid="sidebar-admin-group">
              <div
                className={cn(
                  'flex items-center gap-1.5 px-3 pb-2',
                  isCollapsed && 'justify-center px-0'
                )}
              >
                <Shield className="text-primary size-3 shrink-0" aria-hidden="true" />
                <span
                  aria-hidden={isCollapsed || undefined}
                  className={cn(
                    'text-primary overflow-hidden text-[11px] font-semibold tracking-[0.06em] whitespace-nowrap uppercase',
                    'transition-[max-width,opacity]',
                    '[transition-duration:.22s,.16s]',
                    '[transition-timing-function:cubic-bezier(.4,0,.2,1),ease]',
                    'motion-reduce:transition-none',
                    isCollapsed ? 'max-w-0 opacity-0' : 'max-w-[150px] opacity-100'
                  )}
                >
                  Balo admin
                </span>
              </div>
              <TooltipProvider delayDuration={0}>
                <SidebarNavSection section="admin" hrefs={adminItems.map((entry) => entry.href)}>
                  {adminItems.map((entry) => renderLink(entry, true))}
                </SidebarNavSection>
              </TooltipProvider>
            </div>
          </>
        )}
      </div>

      <Separator className="bg-sidebar-border" />

      {/* User pill */}
      <div className={cn('p-3', isCollapsed && 'flex justify-center')}>
        <UserMenu>
          <button
            className={cn(
              'ring-offset-background focus-visible:ring-ring hover:bg-sidebar-accent/50 flex items-center transition-colors focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:outline-none',
              isCollapsed
                ? 'min-h-[44px] min-w-[44px] justify-center rounded-full'
                : 'w-full gap-3 rounded-lg px-3 py-2 text-left'
            )}
            aria-label={`User menu for ${userName}`}
          >
            <Avatar className="h-8 w-8 shrink-0">
              {userAvatarUrl && <AvatarImage src={userAvatarUrl ?? undefined} alt={userName} />}
              <AvatarFallback className="bg-primary/10 text-primary text-xs font-semibold">
                {userInitials}
              </AvatarFallback>
            </Avatar>
            {!isCollapsed && (
              <div className="min-w-0 flex-1">
                <p className="text-sidebar-foreground truncate text-sm font-medium">{userName}</p>
                <p className="text-muted-foreground text-xs">
                  {modeLabel(activeMode, navContext.agencySide === true)}
                </p>
              </div>
            )}
          </button>
        </UserMenu>
      </div>
    </div>
  );
}

export function Sidebar(): React.JSX.Element {
  const { isCollapsed, toggleCollapsed } = useSidebar();

  // §2.1 — CSS-gated, never `useIsMobile`: `hidden lg:block` avoids the first-paint flash a
  // JS-gated ladder would produce (`use-mobile.ts` renders `false` on first paint).
  return (
    <aside
      className={cn(
        'bg-sidebar text-sidebar-foreground border-sidebar-border relative hidden border-r lg:block',
        'sticky top-0 h-screen shrink-0',
        'transition-[width] duration-[240ms] ease-[cubic-bezier(.4,0,.2,1)] motion-reduce:transition-none',
        isCollapsed ? 'w-[56px]' : 'w-64'
      )}
    >
      <SidebarContent isCollapsed={isCollapsed} />

      {/* Collapse toggle button pinned at the bottom */}
      <div
        className={cn(
          'border-sidebar-border absolute right-0 bottom-0 left-0 border-t p-3',
          isCollapsed && 'flex justify-center'
        )}
      >
        <Button
          variant="ghost"
          size={isCollapsed ? 'icon' : 'sm'}
          onClick={toggleCollapsed}
          className="text-sidebar-foreground/70 hover:text-sidebar-foreground hover:bg-sidebar-accent/50 min-h-[44px] w-full"
          aria-label={isCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
        >
          {isCollapsed ? (
            <PanelLeft className="h-4 w-4" />
          ) : (
            <>
              <PanelLeftClose className="h-4 w-4" />
              <span className="ml-2">Collapse</span>
            </>
          )}
        </Button>
      </div>
    </aside>
  );
}
