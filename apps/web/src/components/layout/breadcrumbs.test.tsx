import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import { axe } from '@/test/axe';

// A mutable module-level pathname the mocked `usePathname` reads live, so a test can flip the
// route mid-test (`pathname = '/next-route'`) and re-render to exercise a navigation.
let pathname = '/dashboard';
vi.mock('next/navigation', () => ({
  usePathname: () => pathname,
}));

import { Breadcrumbs } from './breadcrumbs';
import { BreadcrumbProvider, EntityCrumb } from './breadcrumb-context';
import { SidebarProvider } from './sidebar-context';
import type { NavContext } from './nav-registry';

beforeEach(() => {
  pathname = '/dashboard';
});

describe('Breadcrumbs', () => {
  it('a list route resolves to exactly one crumb, rendered as the current-page h1, with no link', () => {
    pathname = '/cases';
    render(
      <BreadcrumbProvider>
        <Breadcrumbs />
      </BreadcrumbProvider>
    );

    const nav = screen.getByLabelText('Breadcrumb');
    const heading = within(nav).getByRole('heading', { level: 1 });
    expect(heading).toHaveTextContent('Cases');
    expect(heading).toHaveAttribute('aria-current', 'page');
    expect(within(nav).queryAllByRole('link')).toHaveLength(0);
  });

  it('an entity route with a published label renders two crumbs; the parent crumb navigates', () => {
    pathname = '/cases/e-1';
    render(
      <BreadcrumbProvider>
        <EntityCrumb label="Case #1042" />
        <Breadcrumbs />
      </BreadcrumbProvider>
    );

    const nav = screen.getByLabelText('Breadcrumb');
    const parentLink = within(nav).getByRole('link', { name: 'Cases' });
    expect(parentLink).toHaveAttribute('href', '/cases');
    expect(within(nav).getByRole('heading', { level: 1 })).toHaveTextContent('Case #1042');
  });

  it('anti-staleness A (unmount path): a label is cleared when its publisher unmounts', () => {
    pathname = '/cases/e-1';
    function Harness({ showPublisher }: Readonly<{ showPublisher: boolean }>): React.JSX.Element {
      return (
        <BreadcrumbProvider>
          {showPublisher && <EntityCrumb label="Case #1042" />}
          <Breadcrumbs />
        </BreadcrumbProvider>
      );
    }

    const { rerender } = render(<Harness showPublisher />);
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Case #1042');

    pathname = '/cases';
    rerender(<Harness showPublisher={false} />);

    expect(screen.queryByText('Case #1042')).not.toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Cases');
  });

  it('anti-staleness B — THE GUARANTEE (D12): a stale label never leaks onto a new pathname, even with its publisher left mounted', () => {
    pathname = '/cases/e-1';
    function Harness(): React.JSX.Element {
      return (
        <BreadcrumbProvider>
          <EntityCrumb label="Case #1042" />
          <Breadcrumbs />
        </BreadcrumbProvider>
      );
    }

    const { rerender } = render(<Harness />);
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Case #1042');

    // The publisher is deliberately NOT removed from the tree on this rerender — the SAME
    // `EntityCrumb` instance is reconciled, never unmounted. This is the assertion that proves
    // the guarantee is the render-time pathname check, not cleanup ordering: it fails on any
    // effect-cleanup-only design, because cleanup never runs here.
    pathname = '/cases/e-2';
    rerender(<Harness />);

    expect(screen.queryByText('Case #1042')).not.toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Cases');
  });

  it('BAL-499 F2: an unmounting stale publisher does NOT clear a DIFFERENT entity that has since published (the `clear` guard is ordering-proof)', () => {
    // Proof this guard matters: replacing `clear`'s guard with an unconditional `setRecord(null)`
    // makes every OTHER test in this file still pass, because they only ever clear a record that
    // still matches. This test constructs the one interleaving the guard exists for: publisher B
    // publishes for a NEW pathname BEFORE stale publisher A's cleanup runs, so when A's cleanup
    // finally fires, the stored record is no longer A's — it must be left alone.
    pathname = '/cases/e-1';
    function Harness({
      showA,
      showB,
    }: Readonly<{ showA: boolean; showB: boolean }>): React.JSX.Element {
      return (
        <BreadcrumbProvider>
          {showA && <EntityCrumb label="Case A" />}
          {showB && <EntityCrumb label="Case B" />}
          <Breadcrumbs />
        </BreadcrumbProvider>
      );
    }

    // 1. Publisher A mounts at /cases/e-1 and publishes.
    const { rerender } = render(<Harness showA showB={false} />);
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Case A');

    // 2. Navigate to /cases/e-2: publisher B mounts and publishes BEFORE A unmounts — A is
    // deliberately kept in the tree on this rerender so its cleanup has not run yet.
    pathname = '/cases/e-2';
    rerender(<Harness showA showB />);
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Case B');

    // 3. NOW A unmounts. Its cleanup calls `clear('/cases/e-1')` — the pathname it was frozen
    // to. The stored record is B's (`/cases/e-2`), so the guard must refuse to clear it.
    rerender(<Harness showA={false} showB />);
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Case B');
    expect(screen.queryByText('Case A')).not.toBeInTheDocument();
  });

  it('BAL-499 F2: publish() bails out (no-op) when the record already matches — covers the true arm at :70', () => {
    // Two publishers agreeing on the identical pathname + label exercise the SECOND publish()
    // call's bail-out branch (`prev` already equals `next`, so the reducer returns `prev`
    // unchanged rather than constructing a new record) — the one branch the other tests in this
    // file never reach, since they only ever publish a pathname/label pair once.
    pathname = '/cases/e-1';
    render(
      <BreadcrumbProvider>
        <EntityCrumb label="Case #1042" />
        <EntityCrumb label="Case #1042" />
        <Breadcrumbs />
      </BreadcrumbProvider>
    );

    const nav = screen.getByLabelText('Breadcrumb');
    expect(within(nav).getByRole('heading', { level: 1 })).toHaveTextContent('Case #1042');
  });

  it.each(['', '   ', '\t\n'])(
    'BAL-499 F6: an empty or whitespace-only label (%j) does NOT publish — falls back to the parent crumb',
    (blankLabel) => {
      pathname = '/cases/e-1';
      render(
        <BreadcrumbProvider>
          <EntityCrumb label={blankLabel} />
          <Breadcrumbs />
        </BreadcrumbProvider>
      );

      const nav = screen.getByLabelText('Breadcrumb');
      // No empty <h1> + dangling chevron — exactly one crumb, the parent, as a link.
      const heading = within(nav).getByRole('heading', { level: 1 });
      expect(heading).toHaveTextContent('Cases');
      expect(within(heading).getByRole('link', { name: 'Cases' })).toHaveAttribute(
        'href',
        '/cases'
      );
      expect(within(nav).queryAllByRole('link')).toHaveLength(1);
    }
  );

  it('BAL-499 F6: a label with leading/trailing whitespace publishes TRIMMED', () => {
    pathname = '/cases/e-1';
    render(
      <BreadcrumbProvider>
        <EntityCrumb label="  Case #1042  " />
        <Breadcrumbs />
      </BreadcrumbProvider>
    );

    const nav = screen.getByLabelText('Breadcrumb');
    const heading = within(nav).getByRole('heading', { level: 1 });
    expect(heading.textContent).toBe('Case #1042');
  });

  it('an entity route with no publisher at all still shows the parent crumb as a link (the way back is never lost)', () => {
    pathname = '/cases/e-1';
    render(
      <BreadcrumbProvider>
        <Breadcrumbs />
      </BreadcrumbProvider>
    );

    const heading = screen.getByRole('heading', { level: 1 });
    expect(heading).toHaveTextContent('Cases');
    expect(within(heading).getByRole('link', { name: 'Cases' })).toHaveAttribute('href', '/cases');
  });

  it('an unrecognised route renders nothing', () => {
    pathname = '/nope';
    render(
      <BreadcrumbProvider>
        <Breadcrumbs />
      </BreadcrumbProvider>
    );

    expect(screen.queryByLabelText('Breadcrumb')).not.toBeInTheDocument();
  });

  it('renders the route trail even outside a BreadcrumbProvider (keeps sidebar.test.tsx green)', () => {
    pathname = '/dashboard';
    render(<Breadcrumbs />);
    expect(screen.getByLabelText('Breadcrumb')).toHaveTextContent('Dashboard');
  });

  it('has no accessibility violations', async () => {
    pathname = '/cases/e-1';
    const { container } = render(
      <BreadcrumbProvider>
        <EntityCrumb label="Case #1042" />
        <Breadcrumbs />
      </BreadcrumbProvider>
    );
    expect(await axe(container)).toHaveNoViolations();
  });

  // ── BAL-501 §2.2 — the internal responsive branch, one <h1> in both layouts ────────────────
  describe('BAL-501 — mobile responsive branch', () => {
    it('exactly one level-1 heading on a list route', () => {
      pathname = '/cases';
      render(
        <BreadcrumbProvider>
          <Breadcrumbs />
        </BreadcrumbProvider>
      );
      expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
    });

    it('exactly one level-1 heading on an entity route with a published label', () => {
      pathname = '/cases/e-1';
      render(
        <BreadcrumbProvider>
          <EntityCrumb label="Case #1042" />
          <Breadcrumbs />
        </BreadcrumbProvider>
      );
      expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
    });

    it('exactly one level-1 heading on an entity route with no published label', () => {
      pathname = '/cases/e-1';
      render(
        <BreadcrumbProvider>
          <Breadcrumbs />
        </BreadcrumbProvider>
      );
      expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
    });

    it('an entity route renders a "Back to {parent}" link carrying lg:hidden', () => {
      pathname = '/cases/e-1';
      render(
        <BreadcrumbProvider>
          <EntityCrumb label="Case #1042" />
          <Breadcrumbs />
        </BreadcrumbProvider>
      );
      const back = screen.getByRole('link', { name: 'Back to Cases' });
      expect(back).toHaveAttribute('href', '/cases');
      expect(back.className).toContain('lg:hidden');
    });

    it('/redeem renders a "Back to Dashboard" link, a Dashboard crumb and one current-page h1', async () => {
      pathname = '/redeem';
      const { container } = render(
        <BreadcrumbProvider>
          <Breadcrumbs />
        </BreadcrumbProvider>
      );
      const back = screen.getByRole('link', { name: 'Back to Dashboard' });
      expect(back).toHaveAttribute('href', '/dashboard');
      expect(back.className).toContain('lg:hidden');
      const earlier = screen.getByRole('link', { name: 'Dashboard' });
      expect(earlier).toHaveAttribute('href', '/dashboard');
      const headings = screen.getAllByRole('heading', { level: 1 });
      expect(headings).toHaveLength(1);
      expect(headings[0]).toHaveTextContent('Redeem a code');
      expect(headings[0]).toHaveAttribute('aria-current', 'page');
      expect(await axe(container)).toHaveNoViolations();
    });

    it('a list route (single crumb) renders no back link', () => {
      pathname = '/cases';
      render(
        <BreadcrumbProvider>
          <Breadcrumbs />
        </BreadcrumbProvider>
      );
      expect(screen.queryByRole('link', { name: /^Back to/ })).not.toBeInTheDocument();
    });

    it('the earlier-crumb <li> carries hidden and lg:flex (asserted on className, not visibility — jsdom loads no Tailwind)', () => {
      pathname = '/cases/e-1';
      render(
        <BreadcrumbProvider>
          <EntityCrumb label="Case #1042" />
          <Breadcrumbs />
        </BreadcrumbProvider>
      );
      const earlierLink = screen.getByRole('link', { name: 'Cases' });
      const earlierLi = earlierLink.closest('li');
      expect(earlierLi?.className).toContain('hidden');
      expect(earlierLi?.className).toContain('lg:flex');
    });

    it('crumbs.length === 0 still renders null — no "Balo" fallback (D18)', () => {
      pathname = '/nope';
      render(
        <BreadcrumbProvider>
          <Breadcrumbs />
        </BreadcrumbProvider>
      );
      expect(screen.queryByLabelText('Breadcrumb')).not.toBeInTheDocument();
      expect(screen.queryByText('Balo')).not.toBeInTheDocument();
    });
  });

  // ── BAL-533 — /engagements/[id] parents to Projects; the admin-only list would 404 members ──
  describe('BAL-533 — /engagements/[id] parents to Projects, never the admin-only list', () => {
    it('with a published label: Projects is the parent, the title is the h1, and nothing links to /engagements', async () => {
      pathname = '/engagements/eng-1';
      const { container } = render(
        <BreadcrumbProvider>
          <EntityCrumb label="Northwind CRM migration" />
          <Breadcrumbs />
        </BreadcrumbProvider>
      );

      const nav = screen.getByLabelText('Breadcrumb');
      const heading = within(nav).getByRole('heading', { level: 1 });
      expect(heading).toHaveTextContent('Northwind CRM migration');
      expect(heading).toHaveAttribute('aria-current', 'page');
      expect(within(nav).getByRole('link', { name: 'Projects' })).toHaveAttribute(
        'href',
        '/projects'
      );
      expect(within(nav).getByRole('link', { name: 'Back to Projects' })).toHaveAttribute(
        'href',
        '/projects'
      );
      const linksToTheAdminList = within(nav)
        .queryAllByRole('link')
        .filter((link) => link.getAttribute('href') === '/engagements');
      expect(linksToTheAdminList).toHaveLength(0);
      expect(await axe(container)).toHaveNoViolations();
    });

    it('before the label publishes: the h1 is the Projects link, so the way back is never lost', () => {
      pathname = '/engagements/eng-1';
      render(
        <BreadcrumbProvider>
          <Breadcrumbs />
        </BreadcrumbProvider>
      );

      const nav = screen.getByLabelText('Breadcrumb');
      const heading = within(nav).getByRole('heading', { level: 1 });
      expect(within(heading).getByRole('link', { name: 'Projects' })).toHaveAttribute(
        'href',
        '/projects'
      );
      // A single crumb has no parent, so no mobile back arrow — same as any list route.
      expect(within(nav).queryByRole('link', { name: /^Back to/ })).not.toBeInTheDocument();
      const linksToTheAdminList = within(nav)
        .queryAllByRole('link')
        .filter((link) => link.getAttribute('href') === '/engagements');
      expect(linksToTheAdminList).toHaveLength(0);
    });
  });

  // ── BAL-567 — /cases/[id] parents to Cases; the retired /consultations stub is unreachable ──
  describe('BAL-567 — /cases/[id] parents to Cases', () => {
    /**
     * ⚠ THE ZERO-`/consultations`-LINKS ASSERTION IS THE LOAD-BEARING ONE, exactly as BAL-533's
     * zero-`/engagements`-links assertion is. Every positive assertion here would stay green
     * against a registry that kept the OLD `ENTITY_PARENTS` row beside the new one — two parent
     * crumbs, one of them a link to a 308. Counting the offending hrefs is what rules that out.
     */
    it('an entity route parents to Cases, links nowhere near /consultations, and is axe clean', async () => {
      pathname = '/cases/e-1';
      const { container } = render(
        <BreadcrumbProvider>
          <EntityCrumb label="Salesforce flow review" />
          <Breadcrumbs />
        </BreadcrumbProvider>
      );

      const nav = screen.getByLabelText('Breadcrumb');
      const heading = within(nav).getByRole('heading', { level: 1 });
      expect(heading).toHaveTextContent('Salesforce flow review');
      expect(heading).toHaveAttribute('aria-current', 'page');
      expect(within(nav).getByRole('link', { name: 'Cases' })).toHaveAttribute('href', '/cases');
      expect(within(nav).getByRole('link', { name: 'Back to Cases' })).toHaveAttribute(
        'href',
        '/cases'
      );

      const linksToTheRetiredStub = within(nav)
        .queryAllByRole('link')
        .filter((link) => link.getAttribute('href')?.startsWith('/consultations') === true);
      expect(linksToTheRetiredStub).toHaveLength(0);
      // Non-vacuity: the nav really did render links, so the filter above ran over something.
      expect(within(nav).queryAllByRole('link').length).toBeGreaterThan(0);

      expect(await axe(container)).toHaveNoViolations();
    });

    it('the Cases list route itself renders one h1 reading "Cases", and no link at all', () => {
      pathname = '/cases';
      render(
        <BreadcrumbProvider>
          <Breadcrumbs />
        </BreadcrumbProvider>
      );

      const nav = screen.getByLabelText('Breadcrumb');
      expect(within(nav).getByRole('heading', { level: 1 })).toHaveTextContent('Cases');
      expect(within(nav).queryAllByRole('link')).toHaveLength(0);
    });

    /**
     * BAL-567 (D5) — `/meetings/[id]` NOW RENDERS **NO PARENT CRUMB**, because a meeting can
     * belong to a case OR a project and no static parent is honest for both. Pinned here, at the
     * component, so the disclosed cost is visible where a reader would look for it rather than
     * only in the registry's unit test.
     */
    it('BAL-567 (D5) — a meeting route has no parent crumb; its own published label is the whole trail', () => {
      pathname = '/meetings/m-1';
      render(
        <BreadcrumbProvider>
          <EntityCrumb label="Consultation" />
          <Breadcrumbs />
        </BreadcrumbProvider>
      );

      const nav = screen.getByLabelText('Breadcrumb');
      expect(within(nav).getByRole('heading', { level: 1 })).toHaveTextContent('Consultation');
      // No parent ⇒ no link, and no mobile back arrow. That IS the cost D5 accepted.
      expect(within(nav).queryAllByRole('link')).toHaveLength(0);
      expect(within(nav).queryByRole('link', { name: /^Back to/ })).not.toBeInTheDocument();
    });
  });

  describe("the settings crumb follows the viewer's nav (BAL-699)", () => {
    function renderInShell(navContext: NavContext): void {
      render(
        <SidebarProvider
          activeMode="expert"
          userName="Dana Lee"
          userInitials="DL"
          userAvatarUrl={null}
          checklistCompletedCount={0}
          checklistAllComplete={false}
          navContext={navContext}
          workspaces={[]}
          activeWorkspaceKey={null}
        >
          <BreadcrumbProvider>
            <Breadcrumbs />
          </BreadcrumbProvider>
        </SidebarProvider>
      );
    }

    it('reads "Agency settings" on the agency side', () => {
      pathname = '/expert/settings';
      renderInShell({ workspaceType: 'expert', capabilities: [], agencySide: true });
      expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Agency settings');
    });

    it('reads "Expert Settings" on the consulting side', () => {
      pathname = '/expert/settings';
      renderInShell({ workspaceType: 'expert', capabilities: [], agencySide: false });
      expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Expert Settings');
    });
  });
});
