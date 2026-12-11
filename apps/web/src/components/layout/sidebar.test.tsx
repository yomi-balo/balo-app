import { describe, it, expect, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { axe } from '@/test/axe';
import { CAPABILITIES, PLATFORM_CAPABILITIES } from '@balo/shared/authz';
import type { Workspace } from '@balo/shared/workspaces';
import { EXPERT_WORKSPACE } from '@balo/shared/workspaces';
import { SINGLE_COMPANY_WORKSPACE } from '@/test/fixtures/workspaces';
import type { NavContext } from './nav-registry';
import type { LiveStatusView } from '@/lib/expert/live-status-view';

/**
 * BAL-495 — THE PINNING RENDER TEST.
 *
 * Written FIRST, against the CURRENT (unrefactored) sidebar, and confirmed green BEFORE any
 * refactor line lands. After the refactor, every `it()` block, every `renderSidebar({...})`
 * call, and every assertion below must pass UNCHANGED — that identity is the only evidence the
 * nav-registry refactor is behaviour-preserving. Do not edit assertions to make the refactor
 * pass; if this file fails post-refactor, the refactor is wrong.
 *
 * `renderSidebar` builds `sidebarValue` from a SEMANTIC input (`mode`, `canManageCompany`), so
 * after the refactor only its body changes (`canManageCompany` boolean → `navContext: {
 * workspaceType, capabilities }`) — everything else in this file is frozen.
 *
 * ⚠⚠ BAL-496 — INTENTIONAL, TICKET-AUTHORISED UNFREEZE (decision D13). This file declared itself
 * frozen for BAL-495's refactor, and every assertion below is still frozen. What changed, and
 * only this: `renderSidebar` now also supplies `workspaces` + `activeWorkspaceKey`, because
 * `SidebarContent` reads them from the (wholesale-mocked) context and would otherwise render
 * against `undefined`. The default fixture is a SINGLE company workspace on purpose — that is
 * BAL-496's static-label branch, which adds NO new interactive element, so every pre-existing
 * role/label/order assertion below still means what it meant. One `it()` block is ADDED (the
 * AC-5 badge gate); none is edited or removed.
 *
 * ⚠⚠ BAL-503 — a SECOND, TICKET-AUTHORISED UNFREEZE (in the same spirit as BAL-496's D13 above).
 * D1 deliberately CHANGES the client bottom section: `team` narrows to the expert workspace only,
 * and a new `settings` entry (`/settings`) takes its place for the client. Exactly the two
 * `it()` blocks asserting the CLIENT bottom-href arrays are updated below (`'/settings/team'` →
 * `'/settings'`, both the no-manage and can-manage cases — the two are now IDENTICAL, which is
 * the executable evidence that the client bottom section no longer varies by capability). Every
 * other assertion in this file — including both EXPERT bottom-href cases and the mobile drawer
 * fixture (expert mode) — stays frozen with no edit.
 *
 * ⚠⚠ BAL-501 — INTENTIONAL, TICKET-AUTHORISED UNFREEZE (the THIRD). ADR-1053 deletes the mobile
 * drawer: `Sidebar` no longer renders a `Sheet` and `TopNav` no longer renders a hamburger, so
 * the `mobile drawer renders ALL enabled entries, including Projects` block asserts against
 * markup that no longer exists. It is DELETED, not edited — an edited version would pin the new
 * surface from the wrong file. Its ONE load-bearing guarantee — Projects stays reachable on a
 * phone — moves to `mobile-more-sheet.test.tsx` ('renders every resolved more item, including
 * Projects'), so the coverage is RELOCATED, never dropped. The `useIsMobile` mock and the
 * `TopNav` import go with it (both existed only for that block). Every other assertion in this
 * file is still frozen.
 *
 * ⚠⚠ BAL-497 — INTENTIONAL, TICKET-AUTHORISED UNFREEZE (the FOURTH), granted by orchestrator
 * decision D8 and extended by the architect's §0.1. Flipping the `find_experts` registry entry on
 * (client workspaces only) adds a FIFTH top item, and D5/D6/D7 move the active background off the
 * link onto a per-section pill and keep the collapsed label MOUNTED. FIVE blocks change, named
 * here so the rest of the file stays genuinely frozen:
 *   1. `renders the top items in exact order for both modes` — the CLIENT arrays gain
 *      'Find experts' / '/experts' in position 2. The EXPERT arrays are untouched (find_experts is
 *      `workspaceTypes: ['company']`).
 *   2+3. BOTH `bottom gating matrix — client, …` blocks — NOT in D8's original three, and they
 *      break for a mechanical reason the orchestrator did not foresee: each subtracts a HARD-CODED
 *      denylist of primary hrefs from `getAllByRole('link')`, and the primary section gained one.
 *      The ONLY edit is adding '/experts' to that denylist; the expectation, title and intent are
 *      unchanged. The two EXPERT counterparts are untouched.
 *   4. `collapsed path: hides labels and badges` — INVERTED by D6: the label span must stay mounted
 *      for `max-width` to animate, so it is now present-but-clipped-and-`aria-hidden`, and the
 *      link's accessible name comes from `aria-label` (exactly ONE label). Badges still hide.
 *   5. `active state: Dashboard link carries active styling` — D7 moved `bg-primary/10` off the
 *      link and onto the pill. The link keeps `text-primary` only.
 * Every other assertion in this file is still frozen and was verified unchanged.
 *
 * ⚠ Reading the two notes together: BAL-503's "the mobile drawer fixture stays frozen" was true
 * when written, one commit before BAL-501 deleted that block outright. The notes are a
 * chronological record, not a description of the file's current state — same convention as
 * BAL-496's note above.
 *
 * ⚠⚠ BAL-534 — INTENTIONAL, TICKET-AUTHORISED UNFREEZE (the FIFTH), and the narrowest yet:
 * `navContextFor`/`renderSidebar` gain an OPTIONAL `isStaff` flag that defaults to false, so
 * every pre-existing call site and assertion above is byte-identical. Two blocks are ADDED;
 * none is edited. They are the unit-layer stand-in for the Playwright "staff sees the group"
 * arm, which orchestrator D2 dropped because `test-login` hardcodes `platformRole: 'user'`.
 */

// ── Mocks (declared BEFORE the component import — hoisting-safe, top-nav.test.tsx precedent) ──

let sidebarValue: Record<string, unknown>;

vi.mock('./sidebar-context', () => ({
  useSidebar: () => sidebarValue,
}));

vi.mock('next/navigation', () => ({
  usePathname: () => '/dashboard',
  // BAL-496 fix-round S2 — a multi-workspace fixture renders `WorkspaceMenu`, which calls
  // `useRouter()` (workspace-switcher.test.tsx precedent). Not exercised by any click in this
  // file, but the mock must exist or the render itself throws.
  useRouter: () => ({ refresh: vi.fn() }),
}));

// ⚠ MUST MOCK: user-menu.tsx imports `logoutAction` from the `@/lib/auth/actions` BARREL, which
// re-exports modules that import `@balo/db` → `postgres` in jsdom. Pass children through so the
// user-pill button (and its aria-label) still renders.
vi.mock('./user-menu', () => ({
  UserMenu: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));

// Mock NotificationBell to avoid fetch calls, per top-nav.test.tsx precedent.
vi.mock('@/components/balo/notification-bell', () => ({
  NotificationBell: () => <div data-testid="notification-bell" />,
}));

import { Sidebar } from './sidebar';

// ── THE ONLY THING THAT MAY CHANGE IN THE REFACTOR (decision 6: renderSidebar's BODY only) ──
function navContextFor(
  mode: 'client' | 'expert',
  canManageCompany: boolean,
  isStaff = false,
  agencySide = false
): NavContext {
  return {
    workspaceType: mode === 'expert' ? 'expert' : 'company',
    capabilities: [
      ...(canManageCompany ? [CAPABILITIES.MANAGE_MEMBERS] : []),
      ...(isStaff ? [PLATFORM_CAPABILITIES.VIEW_PLATFORM_ADMIN] : []),
    ],
    agencySide,
  };
}

function renderSidebar(opts: {
  mode: 'client' | 'expert';
  canManageCompany: boolean;
  checklistCompletedCount?: number;
  checklistAllComplete?: boolean;
  workspaces?: readonly Workspace[];
  activeWorkspaceKey?: string;
  isCollapsed?: boolean;
  isStaff?: boolean;
  agencySide?: boolean;
  agencyPayoutDetailsNeeded?: boolean;
  liveStatus?: LiveStatusView | null;
}): ReturnType<typeof render> {
  sidebarValue = {
    activeMode: opts.mode,
    userName: 'Jane Doe',
    userInitials: 'JD',
    userAvatarUrl: null,
    checklistCompletedCount: opts.checklistCompletedCount ?? 0,
    checklistAllComplete: opts.checklistAllComplete ?? false,
    agencyPayoutDetailsNeeded: opts.agencyPayoutDetailsNeeded ?? false,
    navContext: navContextFor(
      opts.mode,
      opts.canManageCompany,
      opts.isStaff ?? false,
      opts.agencySide ?? false
    ),
    workspaces: opts.workspaces ?? [SINGLE_COMPANY_WORKSPACE],
    activeWorkspaceKey: opts.activeWorkspaceKey ?? SINGLE_COMPANY_WORKSPACE.key,
    isCollapsed: opts.isCollapsed ?? false,
    liveStatus: opts.liveStatus ?? null,
    // Stateful by construction: mutates the module-level `sidebarValue` so a subsequent
    // `rerender(<Sidebar />)` observes the flip. `useSidebar` is mocked as `() => sidebarValue`,
    // so this closure reassigning the outer binding is what makes the collapse toggle testable.
    toggleCollapsed: () => {
      sidebarValue = { ...sidebarValue, isCollapsed: !sidebarValue.isCollapsed };
    },
  };
  return render(<Sidebar />);
}

function primaryNav(): HTMLElement {
  return screen.getByRole('navigation');
}

describe('Sidebar (BAL-495 pinning test — pre/post refactor identical)', () => {
  it('renders the top items in exact order for both modes', () => {
    // Calendar (BAL-498) is expert-only and Find experts (BAL-497) is company-only, so the two
    // modes now diverge in BOTH directions: client gains Find experts in position 2, expert
    // gains Calendar between Projects and Messages.
    const client = renderSidebar({ mode: 'client', canManageCompany: false });
    const clientLinks = within(primaryNav()).getAllByRole('link');
    expect(clientLinks.map((l) => l.textContent?.trim())).toEqual([
      'Dashboard',
      'Find experts',
      'Cases',
      'Projects',
      'Messages',
    ]);
    expect(clientLinks.map((l) => l.getAttribute('href'))).toEqual([
      '/dashboard',
      '/experts',
      '/cases',
      '/projects',
      '/messages',
    ]);
    client.unmount();

    const expert = renderSidebar({ mode: 'expert', canManageCompany: false });
    const expertLinks = within(primaryNav()).getAllByRole('link');
    expect(expertLinks.map((l) => l.textContent?.trim())).toEqual([
      'Dashboard',
      'Cases',
      'Projects',
      'Calendar',
      'Messages',
    ]);
    expect(expertLinks.map((l) => l.getAttribute('href'))).toEqual([
      '/dashboard',
      '/cases',
      '/projects',
      '/expert/calendar',
      '/messages',
    ]);
    expert.unmount();
  });

  it('bottom gating matrix — client, cannot manage company → Settings + Account + Help', () => {
    renderSidebar({ mode: 'client', canManageCompany: false });
    const allLinks = screen.getAllByRole('link');
    // BAL-497 — '/experts' added to the denylist: the primary section gained a fifth href, and
    // this array's job is to name every PRIMARY href so the subtraction below isolates the
    // bottom section. The expectation, title and intent are unchanged.
    const bottomHrefs = allLinks
      .map((l) => l.getAttribute('href'))
      .filter(
        (href) =>
          href &&
          !['/dashboard', '/experts', '/cases', '/projects', '/messages', '/'].includes(href)
      );
    expect(bottomHrefs).toEqual(['/settings', '/settings/account', '/help?for=clients']);
  });

  it('bottom gating matrix — client, can manage company → Settings + Account + Help (identical to the no-manage case)', () => {
    renderSidebar({ mode: 'client', canManageCompany: true });
    const allLinks = screen.getAllByRole('link');
    // BAL-497 — '/experts' added to the denylist (see the no-manage case above for why).
    const bottomHrefs = allLinks
      .map((l) => l.getAttribute('href'))
      .filter(
        (href) =>
          href &&
          !['/dashboard', '/experts', '/cases', '/projects', '/messages', '/'].includes(href)
      );
    expect(bottomHrefs).toEqual(['/settings', '/settings/account', '/help?for=clients']);
  });

  it('bottom gating matrix — expert, cannot manage company → Expert Settings + Account + Help', () => {
    renderSidebar({ mode: 'expert', canManageCompany: false });
    const allLinks = screen.getAllByRole('link');
    const bottomHrefs = allLinks
      .map((l) => l.getAttribute('href'))
      .filter(
        (href) =>
          href &&
          !['/dashboard', '/cases', '/projects', '/expert/calendar', '/messages', '/'].includes(
            href
          )
      );
    expect(bottomHrefs).toEqual(['/expert/settings', '/settings/account', '/help?for=experts']);
  });

  it('bottom gating matrix — expert, can manage company → Expert Settings + Team + Account + Help', () => {
    renderSidebar({ mode: 'expert', canManageCompany: true });
    const allLinks = screen.getAllByRole('link');
    const bottomHrefs = allLinks
      .map((l) => l.getAttribute('href'))
      .filter(
        (href) =>
          href &&
          !['/dashboard', '/cases', '/projects', '/expert/calendar', '/messages', '/'].includes(
            href
          )
      );
    expect(bottomHrefs).toEqual([
      '/expert/settings',
      '/settings/team',
      '/settings/account',
      '/help?for=experts',
    ]);
  });

  it('checklist badge, incomplete: shows N/6 on the Expert Settings link only', () => {
    renderSidebar({
      mode: 'expert',
      canManageCompany: false,
      checklistCompletedCount: 3,
      checklistAllComplete: false,
    });
    const expertSettingsLink = screen.getByRole('link', { name: /Expert Settings/ });
    expect(within(expertSettingsLink).getByText('3/6')).toBeInTheDocument();

    const dashboardLink = screen.getByRole('link', { name: /^Dashboard/ });
    expect(within(dashboardLink).queryByText('3/6')).not.toBeInTheDocument();
  });

  it('checklist badge, complete: N/6 text is gone, check glyph is present', () => {
    renderSidebar({
      mode: 'expert',
      canManageCompany: false,
      checklistCompletedCount: 6,
      checklistAllComplete: true,
    });
    const expertSettingsLink = screen.getByRole('link', { name: /Expert Settings/ });
    expect(within(expertSettingsLink).queryByText(/\/6/)).not.toBeInTheDocument();
    expect(expertSettingsLink.querySelector('.bg-success\\/10')).toBeInTheDocument();
  });

  it('collapsed path: labels stay mounted but clipped and aria-hidden, badges hide, toggle relabels to Expand sidebar', async () => {
    const user = userEvent.setup();
    const { rerender } = renderSidebar({
      mode: 'expert',
      canManageCompany: false,
      checklistCompletedCount: 3,
      checklistAllComplete: false,
    });
    await user.click(screen.getByRole('button', { name: 'Collapse sidebar' }));
    rerender(<Sidebar />);

    // D6 — INVERTED from "not.toBeInTheDocument". The span must stay MOUNTED for `max-width` to
    // animate; it is removed from the ACCESSIBILITY tree instead of from the DOM.
    const dashboardLabel = screen.getByText('Dashboard');
    expect(dashboardLabel).toHaveAttribute('aria-hidden', 'true');
    expect(dashboardLabel.className).toContain('max-w-0');
    expect(dashboardLabel.className).toContain('opacity-0');
    expect(screen.getByText('Cases')).toHaveAttribute('aria-hidden', 'true');

    // …and the collapsed link therefore names itself, exactly ONCE, via aria-label.
    expect(screen.getByRole('link', { name: 'Dashboard' })).toBe(dashboardLabel.closest('a'));

    // Badges still hide entirely when collapsed (unchanged).
    expect(screen.queryByText('3/6')).not.toBeInTheDocument();
    expect(screen.getAllByRole('link').length).toBeGreaterThan(0);
    expect(screen.getByRole('button', { name: 'Expand sidebar' })).toBeInTheDocument();
  });

  // BAL-496 fix-round S2 — D10/A1's collapsed-header branch (`sidebar.tsx:107`, `showLogo`) had
  // zero coverage: both suites pinned `isCollapsed: false`. These two cases exercise both arms.
  it('collapsed + multi-workspace: the switcher avatar renders, the Logo mark does not', () => {
    renderSidebar({
      mode: 'client',
      canManageCompany: false,
      isCollapsed: true,
      workspaces: [SINGLE_COMPANY_WORKSPACE, EXPERT_WORKSPACE],
      activeWorkspaceKey: SINGLE_COMPANY_WORKSPACE.key,
    });
    // D10 — the Logo mark yields the collapsed rail to the switcher once there is one.
    expect(document.querySelector('a[href="/"]')).not.toBeInTheDocument();
    // D11 — length >= 2 renders the full dropdown, avatar-only when collapsed.
    expect(screen.getByRole('button', { name: /Switch workspace/ })).toBeInTheDocument();
    expect(screen.queryByText(SINGLE_COMPANY_WORKSPACE.name)).not.toBeInTheDocument();
  });

  it('collapsed + zero workspaces: the Logo mark returns (A1 exception)', () => {
    renderSidebar({
      mode: 'client',
      canManageCompany: false,
      isCollapsed: true,
      workspaces: [],
    });
    expect(document.querySelector('a[href="/"]')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Switch workspace/ })).not.toBeInTheDocument();
  });

  it('presentation survivors: expert mode shows Expert badge/subtitle, client mode shows Client', () => {
    const { unmount } = renderSidebar({ mode: 'expert', canManageCompany: false });
    expect(screen.getAllByText('Expert').length).toBeGreaterThan(0);
    unmount();

    renderSidebar({ mode: 'client', canManageCompany: false });
    expect(screen.getByText('Client')).toBeInTheDocument();
  });

  // BAL-496 / D7 — THE AC-5 GATE. The pre-existing assertion above stays GREEN after the badge
  // is deleted, because the user pill still emits the word "Expert" — so the AC had no gate at
  // all. This pins the BADGE, not the word.
  it('AC5: the Logo expert badge no longer renders in expert mode', () => {
    // ⚠ `checklistAllComplete: false` is LOAD-BEARING. `ChecklistBadge`'s all-complete branch
    // uses the SAME `bg-success/10 text-success` pair as the deleted logo badge, so a complete
    // checklist would make the class query below false-positive.
    renderSidebar({ mode: 'expert', canManageCompany: false, checklistAllComplete: false });

    // (a) class gate — nothing carries the deleted badge's exact class pair (`logo.tsx`).
    expect(document.querySelectorAll('.bg-success\\/10.text-success')).toHaveLength(0);

    // (b) structural gate that survives a class rename — the Logo link has no "Expert" inside it.
    const logo = screen.getByRole('link', { name: /balo/i });
    expect(within(logo).queryByText('Expert')).toBeNull();
  });

  it('active state: the PILL carries the active background, Dashboard carries text-primary, Projects carries neither (pathname /dashboard)', () => {
    renderSidebar({ mode: 'client', canManageCompany: false });
    const dashboardLink = screen.getByRole('link', { name: /^Dashboard/ });
    const projectsLink = screen.getByRole('link', { name: /^Projects/ });

    // D7 — the background moved OFF the link. Neither link paints it; double-painting would
    // render the same token at 20%.
    expect(dashboardLink.className).not.toContain('bg-primary/10');
    expect(projectsLink.className).not.toContain('bg-primary/10');
    expect(dashboardLink.className).toContain('text-primary');
    expect(projectsLink.className).not.toContain('text-primary');

    // …and the primary pill paints it, parked on row 0 (Dashboard is index 0).
    const pill = within(primaryNav()).getByTestId('sidebar-nav-pill-primary');
    expect(pill.className).toContain('bg-primary/10');
    expect(pill.className).toContain('opacity-100');
    expect(pill.style.transform).toBe('translateY(0px)');
  });

  // ⚠ Decision rule: if this fails against the UNMODIFIED sidebar, that is a pre-existing a11y
  // defect, out of scope for a pure refactor. Drop this assertion and file a follow-up ticket —
  // do not fix the markup here.
  it('has no accessibility violations', async () => {
    const { container } = renderSidebar({ mode: 'client', canManageCompany: true });
    expect(await axe(container)).toHaveNoViolations();
  });

  // BAL-534 fix round F9 — the assertion above renders a NON-staff context, so the `<span>`-as-
  // heading "Balo admin" label and the shield admin group are never accessibility-scanned. This
  // one carries `VIEW_PLATFORM_ADMIN` so that markup is actually present in `container`.
  it('has no accessibility violations — staff context with the Balo admin group', async () => {
    const { container } = renderSidebar({ mode: 'client', canManageCompany: true, isStaff: true });
    expect(screen.getByTestId('sidebar-admin-group')).toBeInTheDocument();
    expect(await axe(container)).toHaveNoViolations();
  });

  it('BAL-534/BAL-548/BAL-549/BAL-550/BAL-561: a staff context renders the labelled "Balo admin" group with its eight rows, in both modes', () => {
    for (const mode of ['client', 'expert'] as const) {
      const view = renderSidebar({ mode, canManageCompany: false, isStaff: true });
      const group = screen.getByTestId('sidebar-admin-group');
      expect(within(group).getByText('Balo admin')).toBeInTheDocument();
      expect(
        within(group)
          .getAllByRole('link')
          .map((l) => l.getAttribute('href'))
      ).toEqual([
        '/admin',
        '/admin/applications',
        '/engagements',
        '/promo-codes',
        '/admin/catalogue',
        '/admin/health/capture',
        '/admin/lookup',
        '/admin/staff-access',
      ]);
      expect(within(group).getByTestId('sidebar-nav-pill-admin')).toBeInTheDocument();
      view.unmount();
    }
  });

  it('BAL-534: a non-staff context renders no admin group, no label and no third pill', () => {
    renderSidebar({ mode: 'client', canManageCompany: true });
    expect(screen.queryByTestId('sidebar-admin-group')).not.toBeInTheDocument();
    expect(screen.queryByText('Balo admin')).not.toBeInTheDocument();
    expect(screen.queryByTestId('sidebar-nav-pill-admin')).not.toBeInTheDocument();
    expect(screen.getAllByRole('link').map((l) => l.getAttribute('href'))).not.toContain(
      '/admin/catalogue'
    );
    expect(screen.getAllByRole('link').map((l) => l.getAttribute('href'))).not.toContain(
      '/admin/lookup'
    );
    expect(screen.getAllByRole('link').map((l) => l.getAttribute('href'))).not.toContain(
      '/admin/staff-access'
    );
  });

  describe('BAL-603 — live status', () => {
    const LIVE: LiveStatusView = {
      state: 'live',
      fixItem: null,
      publicProfileHref: '/experts/dana',
    };

    it('renders the pill with zero workspaces (it does not depend on the switcher)', () => {
      renderSidebar({ mode: 'expert', canManageCompany: false, workspaces: [], liveStatus: LIVE });
      expect(screen.getByRole('button', { name: 'Live' })).toBeInTheDocument();
    });

    it('renders no pill or dot when a company workspace is active', () => {
      renderSidebar({
        mode: 'expert',
        canManageCompany: false,
        workspaces: [SINGLE_COMPANY_WORKSPACE, EXPERT_WORKSPACE],
        activeWorkspaceKey: SINGLE_COMPANY_WORKSPACE.key,
        liveStatus: LIVE,
      });
      expect(document.querySelector('[data-live-state]')).toBeNull();
      expect(document.querySelector('[data-live-dot]')).toBeNull();
    });

    it('renders no pill when an unmatched key falls back to a company first', () => {
      renderSidebar({
        mode: 'expert',
        canManageCompany: false,
        workspaces: [SINGLE_COMPANY_WORKSPACE, EXPERT_WORKSPACE],
        activeWorkspaceKey: 'stale',
        liveStatus: LIVE,
      });
      expect(document.querySelector('[data-live-state]')).toBeNull();
    });

    it('renders no pill without a live status', () => {
      renderSidebar({ mode: 'expert', canManageCompany: false });
      expect(document.querySelector('[data-live-state]')).toBeNull();
    });

    it('hides the pill when collapsed but keeps the avatar dot', () => {
      renderSidebar({
        mode: 'expert',
        canManageCompany: false,
        isCollapsed: true,
        workspaces: [EXPERT_WORKSPACE],
        activeWorkspaceKey: EXPERT_WORKSPACE.key,
        liveStatus: LIVE,
      });
      expect(document.querySelector('[data-live-state]')).toBeNull();
      expect(document.querySelector('[data-live-dot="live"]')).not.toBeNull();
    });

    it('shows the dot beside the pill when expanded', () => {
      renderSidebar({
        mode: 'expert',
        canManageCompany: false,
        workspaces: [EXPERT_WORKSPACE],
        activeWorkspaceKey: EXPERT_WORKSPACE.key,
        liveStatus: LIVE,
      });
      expect(document.querySelector('[data-live-dot="live"]')).not.toBeNull();
      expect(screen.getByRole('button', { name: 'Live' })).toBeInTheDocument();
    });
  });
});

describe('Sidebar — the agency side (BAL-699)', () => {
  it('lists Dashboard on top and Agency settings, Account and Help below — no consulting entries', () => {
    renderSidebar({ mode: 'expert', canManageCompany: false, agencySide: true });
    const labels = screen
      .getAllByRole('link')
      .map((l) => l.textContent?.trim())
      .filter((label) => label !== '');
    expect(labels).toEqual(['Dashboard', 'Agency settings', 'Account', 'Help']);
  });

  it('labels the user pill "Agency" on the agency side and "Expert" otherwise', () => {
    const { unmount } = renderSidebar({
      mode: 'expert',
      canManageCompany: false,
      agencySide: true,
    });
    expect(screen.getByText('Agency')).toBeInTheDocument();
    unmount();

    renderSidebar({ mode: 'expert', canManageCompany: false });
    expect(screen.queryByText('Agency')).not.toBeInTheDocument();
  });

  it('shows the payout-details dot on Agency settings only when it is needed', () => {
    const { unmount } = renderSidebar({
      mode: 'expert',
      canManageCompany: false,
      agencySide: true,
      agencyPayoutDetailsNeeded: true,
    });
    expect(screen.getByRole('img', { name: 'Payout details needed' })).toBeInTheDocument();
    unmount();

    renderSidebar({ mode: 'expert', canManageCompany: false, agencySide: true });
    expect(screen.queryByRole('img', { name: 'Payout details needed' })).not.toBeInTheDocument();
  });
});
