import { describe, it, expect, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';

// ── Mocks ───────────────────────────────────────────────────────

// BAL-501 REMOVED the hamburger from `top-nav.tsx`, so this file no longer mocks
// `@/hooks/use-mobile` and no longer supplies `setMobileOpen` — nothing in TopNav's subtree reads
// either any more. The `useSidebar` mock survives for a DIFFERENT reason: BAL-500's ⌘K palette is
// a sibling in this row and reads the shell context ITSELF, because `top-nav.tsx` may never name
// `navContext` / `workspaceType` / `activeMode` (credits-chip-server-gated.test.ts).
vi.mock('./sidebar-context', () => {
  const shell = {
    navContext: { workspaceType: 'company', capabilities: [] },
    workspaces: [],
    activeWorkspaceKey: null,
    userName: 'Jane Doe',
  };
  return { useSidebar: () => shell, useSidebarOptional: () => shell };
});

vi.mock('next/navigation', () => ({
  usePathname: () => '/dashboard',
  // ⚠ `useRouter` REQUIRED — the palette pushes on navigate, and `useWorkspaceSwitch` refreshes.
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
}));

// `useWorkspaceSwitch` value-imports this `'use server'` module; stub it so the server graph is
// never loaded here.
vi.mock('@/lib/auth/actions/switch-workspace', () => ({ switchWorkspaceAction: vi.fn() }));

// Mock NotificationBell to avoid fetch calls
vi.mock('@/components/balo/notification-bell', () => ({
  NotificationBell: ({ realtimeUserId }: { realtimeUserId?: string | null }) => (
    <div data-testid="notification-bell" data-realtime-user-id={realtimeUserId ?? ''} />
  ),
}));

vi.mock('./call-pill/nav-call-pill', () => ({
  NavCallPill: () => <div data-testid="nav-call-pill" />,
}));

import { TopNav } from './top-nav';

// ── Tests ───────────────────────────────────────────────────────

describe('TopNav', () => {
  it('renders the breadcrumb trail for the pathname', () => {
    render(<TopNav />);
    expect(within(screen.getByLabelText('Breadcrumb')).getByText('Dashboard')).toBeInTheDocument();
  });

  it('renders the NotificationBell component', () => {
    render(<TopNav />);
    expect(screen.getByTestId('notification-bell')).toBeInTheDocument();
  });

  it('BAL-620: passes the realtime user id through to the bell', () => {
    render(<TopNav notificationsRealtimeUserId="user-1" />);
    expect(screen.getByTestId('notification-bell')).toHaveAttribute(
      'data-realtime-user-id',
      'user-1'
    );
  });

  it('BAL-620: gives the bell no realtime user id by default', () => {
    render(<TopNav />);
    expect(screen.getByTestId('notification-bell')).toHaveAttribute('data-realtime-user-id', '');
  });

  it('bare <TopNav /> renders no credits chip at all (D2 — no client-side re-decision)', () => {
    render(<TopNav />);
    expect(screen.queryByRole('link', { name: /credits/i })).not.toBeInTheDocument();
    expect(document.body.textContent).not.toContain('A$');
  });

  it('renders a supplied creditsChip before the notification bell (D9 — bell stays right-most)', () => {
    render(<TopNav creditsChip={<div data-testid="chip-stub">chip</div>} />);

    const chip = screen.getByTestId('chip-stub');
    const bell = screen.getByTestId('notification-bell');
    expect(chip).toBeInTheDocument();
    // chip precedes bell ⇒ bell FOLLOWS chip in document order.
    expect(chip.compareDocumentPosition(bell) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('BAL-499 F7: the chip renders with NO wrapper element around it — its own parent is the flex row', () => {
    render(<TopNav creditsChip={<div data-testid="chip-stub">chip</div>} />);

    const chip = screen.getByTestId('chip-stub');
    // A wrapper `<div>` (even a classless one) would still be a flex item contributing to the
    // row's `gap-3`, even when the chip inside it is `null` (the slot's error path) or
    // CSS-hidden below `sm`. The chip's parentElement must be the row itself, not an
    // intermediate wrapper.
    const row = screen.getByRole('banner').firstElementChild;
    expect(chip.parentElement).toBe(row);
  });

  it('BAL-636: renders exactly one call pill, after the ⌘K trigger and before the chip, unwrapped', () => {
    render(<TopNav creditsChip={<div data-testid="chip-stub">chip</div>} />);

    const pills = screen.getAllByTestId('nav-call-pill');
    expect(pills).toHaveLength(1);
    const [pill] = pills;
    const trigger = screen.getByRole('button', { name: 'Search' });
    const chip = screen.getByTestId('chip-stub');
    expect(trigger.compareDocumentPosition(pill as HTMLElement)).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING
    );
    expect((pill as HTMLElement).compareDocumentPosition(chip)).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING
    );
    expect(pill?.parentElement).toBe(screen.getByRole('banner').firstElementChild);
  });

  it('renders the ⌘K trigger after the spacer and before the credits chip', () => {
    render(<TopNav creditsChip={<div data-testid="chip-stub">chip</div>} />);

    const trigger = screen.getByRole('button', { name: 'Search' });
    const chip = screen.getByTestId('chip-stub');
    expect(trigger.compareDocumentPosition(chip) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    // Re-assert F7 in this test too, so a future refactor that wraps the trigger+chip pair
    // fails here as well as in the dedicated F7 test above.
    const row = screen.getByRole('banner').firstElementChild;
    expect(chip.parentElement).toBe(row);
  });
});
