import { describe, expect, it, vi, beforeEach } from 'vitest';
import userEvent from '@testing-library/user-event';
import { render, screen } from '@/test/utils';
import { track, MARKETING_HOME_EVENTS, MARKETING_PAGE_EVENTS } from '@/lib/analytics';
import { StartProjectButton } from './start-project-button';

const mockTrack = vi.mocked(track);
const { mockOpen, mockPrefetch } = vi.hoisted(() => ({
  mockOpen: vi.fn(),
  mockPrefetch: vi.fn(),
}));

vi.mock('./home-panel-provider', () => ({
  useHomePanel: () => ({ open: mockOpen, isLoggedIn: false }),
}));
vi.mock('../_home/use-home-project-panel', () => ({
  prefetchHomeProjectPanel: mockPrefetch,
}));

beforeEach(() => {
  vi.clearAllMocks();
});

describe('StartProjectButton — home surface', () => {
  it('opens the shared panel unseeded and tracks the placement on click', async () => {
    const user = userEvent.setup();
    render(<StartProjectButton cta={{ surface: 'home', placement: 'final' }} />);

    await user.click(screen.getByRole('button', { name: 'Start a project' }));

    expect(mockOpen).toHaveBeenCalledWith();
    expect(mockTrack).toHaveBeenCalledTimes(1);
    expect(mockTrack).toHaveBeenCalledWith(MARKETING_HOME_EVENTS.CTA_CLICKED, {
      placement: 'final',
      label: 'Start a project',
      home_version: 'v4',
    });
  });

  it('prefetches the panel chunk on pointer hover and on keyboard focus', async () => {
    const user = userEvent.setup();
    render(<StartProjectButton cta={{ surface: 'home', placement: 'how-it-works' }} />);
    const button = screen.getByRole('button', { name: 'Start a project' });

    await user.hover(button);
    expect(mockPrefetch).toHaveBeenCalledTimes(1);

    await user.tab();
    expect(button).toHaveFocus();
    expect(mockPrefetch).toHaveBeenCalledTimes(2);
  });
});

describe('StartProjectButton — page surface', () => {
  it('opens the shared panel unseeded and reports marketing_page_cta_clicked', async () => {
    const user = userEvent.setup();
    render(<StartProjectButton cta={{ surface: 'page', page: 'pricing', placement: 'final' }} />);

    await user.click(screen.getByRole('button', { name: 'Start a project' }));

    expect(mockOpen).toHaveBeenCalledWith();
    expect(mockTrack).toHaveBeenCalledTimes(1);
    expect(mockTrack).toHaveBeenCalledWith(MARKETING_PAGE_EVENTS.CTA_CLICKED, {
      page: 'pricing',
      placement: 'final',
      label: 'Start a project',
    });
  });

  it('reports the page and placement it was given', async () => {
    const user = userEvent.setup();
    render(
      <StartProjectButton cta={{ surface: 'page', page: 'how-it-works', placement: 'hero' }} />
    );

    await user.click(screen.getByRole('button', { name: 'Start a project' }));

    expect(mockTrack).toHaveBeenCalledWith(MARKETING_PAGE_EVENTS.CTA_CLICKED, {
      page: 'how-it-works',
      placement: 'hero',
      label: 'Start a project',
    });
  });

  it('prefetches the panel chunk on hover', async () => {
    const user = userEvent.setup();
    render(<StartProjectButton cta={{ surface: 'page', page: 'pricing', placement: 'final' }} />);

    await user.hover(screen.getByRole('button', { name: 'Start a project' }));
    expect(mockPrefetch).toHaveBeenCalledTimes(1);
  });
});

describe('StartProjectButton — arrow', () => {
  it('draws no arrow by default, so the accessible name is just the label', () => {
    const { container } = render(
      <StartProjectButton cta={{ surface: 'page', page: 'how-it-works', placement: 'hero' }} />
    );
    expect(container.querySelector('svg')).toBeNull();
  });

  it('draws a decorative arrow with withArrow, leaving the label and tracked text unchanged', async () => {
    const user = userEvent.setup();
    const { container } = render(
      <StartProjectButton
        withArrow
        cta={{ surface: 'page', page: 'how-it-works', placement: 'bigger-job' }}
      />
    );

    const svg = container.querySelector('svg');
    expect(svg).not.toBeNull();
    expect(svg).toHaveAttribute('aria-hidden', 'true');

    await user.click(screen.getByRole('button', { name: 'Start a project' }));
    expect(mockTrack).toHaveBeenCalledWith(MARKETING_PAGE_EVENTS.CTA_CLICKED, {
      page: 'how-it-works',
      placement: 'bigger-job',
      label: 'Start a project',
    });
  });
});
