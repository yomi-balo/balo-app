import { beforeEach, describe, expect, it, vi } from 'vitest';
import userEvent from '@testing-library/user-event';
import { render, screen } from '@/test/utils';
import { axe } from '@/test/axe';
import { track, MARKETING_PAGE_EVENTS } from '@/lib/analytics';
import { MODE_HINTS } from './copy';
import { ModeTabs } from './mode-tabs';

const mockTrack = vi.mocked(track);

function renderTabs(): ReturnType<typeof render> {
  return render(<ModeTabs projects={<p>Project steps</p>} quick={<p>Quick steps</p>} />);
}

const projectsTab = (): HTMLElement => screen.getByRole('tab', { name: 'Run a project' });
const quickTab = (): HTMLElement => screen.getByRole('tab', { name: 'Ask a quick question' });

beforeEach(() => {
  vi.clearAllMocks();
});

describe('ModeTabs', () => {
  it('renders a labelled tablist with two tabs, the projects tab selected', () => {
    renderTabs();
    expect(screen.getByRole('tablist', { name: 'Ways to work with an expert' })).toBeVisible();
    expect(projectsTab()).toHaveAttribute('aria-selected', 'true');
    expect(quickTab()).toHaveAttribute('aria-selected', 'false');
  });

  it('uses roving tabindex: only the selected tab is in the tab order', () => {
    renderTabs();
    expect(projectsTab()).toHaveAttribute('tabindex', '0');
    expect(quickTab()).toHaveAttribute('tabindex', '-1');
  });

  it('shows the selected panel, hides the other, and wires each panel to its tab', () => {
    const { container } = renderTabs();
    const panels = container.querySelectorAll('[role="tabpanel"]');
    expect(panels).toHaveLength(2);
    const [projectsPanel, quickPanel] = Array.from(panels) as HTMLElement[];
    expect(projectsPanel).toBeVisible();
    expect(quickPanel).not.toBeVisible();
    expect(quickPanel).toHaveAttribute('hidden');
    expect(projectsPanel).toHaveAttribute('aria-labelledby', projectsTab().id);
    expect(projectsTab()).toHaveAttribute('aria-controls', projectsPanel?.id);
    expect(quickPanel).toHaveAttribute('aria-labelledby', quickTab().id);
    expect(projectsPanel).toHaveAttribute('tabindex', '0');
    expect(quickPanel).toHaveAttribute('tabindex', '0');
  });

  it('keeps the hidden panel content in the DOM', () => {
    renderTabs();
    expect(screen.getByText('Quick steps', { selector: 'p' })).toBeInTheDocument();
  });

  it('swaps the hint, the selection and the visible panel on click', async () => {
    const user = userEvent.setup();
    renderTabs();
    expect(screen.getByText(MODE_HINTS.projects)).toBeVisible();

    await user.click(quickTab());

    expect(quickTab()).toHaveAttribute('aria-selected', 'true');
    expect(projectsTab()).toHaveAttribute('aria-selected', 'false');
    expect(quickTab()).toHaveAttribute('tabindex', '0');
    expect(screen.getByText(MODE_HINTS.quick)).toBeVisible();
    expect(screen.queryByText(MODE_HINTS.projects)).not.toBeInTheDocument();
    expect(screen.getByText('Quick steps')).toBeVisible();
    expect(screen.getByText('Project steps')).not.toBeVisible();
  });

  it('ArrowRight selects and focuses the next tab, wrapping from the last to the first', async () => {
    const user = userEvent.setup();
    renderTabs();
    projectsTab().focus();

    await user.keyboard('{ArrowRight}');
    expect(quickTab()).toHaveAttribute('aria-selected', 'true');
    expect(quickTab()).toHaveFocus();

    await user.keyboard('{ArrowRight}');
    expect(projectsTab()).toHaveAttribute('aria-selected', 'true');
    expect(projectsTab()).toHaveFocus();
  });

  it('ArrowLeft wraps from the first tab to the last', async () => {
    const user = userEvent.setup();
    renderTabs();
    projectsTab().focus();

    await user.keyboard('{ArrowLeft}');
    expect(quickTab()).toHaveAttribute('aria-selected', 'true');
    expect(quickTab()).toHaveFocus();

    await user.keyboard('{ArrowLeft}');
    expect(projectsTab()).toHaveAttribute('aria-selected', 'true');
  });

  it('End jumps to the last tab and Home back to the first', async () => {
    const user = userEvent.setup();
    renderTabs();
    projectsTab().focus();

    await user.keyboard('{End}');
    expect(quickTab()).toHaveAttribute('aria-selected', 'true');
    expect(quickTab()).toHaveFocus();

    await user.keyboard('{Home}');
    expect(projectsTab()).toHaveAttribute('aria-selected', 'true');
    expect(projectsTab()).toHaveFocus();
  });

  it('ignores keys that are not tab navigation', async () => {
    const user = userEvent.setup();
    renderTabs();
    projectsTab().focus();

    await user.keyboard('a');
    expect(projectsTab()).toHaveAttribute('aria-selected', 'true');
    expect(mockTrack).not.toHaveBeenCalled();
  });

  it('fires one mode_switched event per real change, with the new mode', async () => {
    const user = userEvent.setup();
    renderTabs();

    await user.click(quickTab());
    await user.click(projectsTab());

    expect(mockTrack).toHaveBeenCalledTimes(2);
    expect(mockTrack).toHaveBeenNthCalledWith(1, MARKETING_PAGE_EVENTS.MODE_SWITCHED, {
      page: 'how-it-works',
      mode: 'quick',
    });
    expect(mockTrack).toHaveBeenNthCalledWith(2, MARKETING_PAGE_EVENTS.MODE_SWITCHED, {
      page: 'how-it-works',
      mode: 'projects',
    });
  });

  it('fires nothing when the current tab is re-selected, by click or by Home', async () => {
    const user = userEvent.setup();
    renderTabs();

    await user.click(projectsTab());
    await user.keyboard('{Home}');

    expect(mockTrack).not.toHaveBeenCalled();
  });

  it('has no accessibility violations', async () => {
    const { container } = renderTabs();
    expect(await axe(container)).toHaveNoViolations();
  });
});
