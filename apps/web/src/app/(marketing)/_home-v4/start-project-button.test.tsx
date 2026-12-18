import { describe, expect, it, vi, beforeEach } from 'vitest';
import userEvent from '@testing-library/user-event';
import { render, screen } from '@/test/utils';
import { track, MARKETING_HOME_EVENTS } from '@/lib/analytics';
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

describe('StartProjectButton', () => {
  it('opens the shared panel unseeded and tracks the placement on click', async () => {
    const user = userEvent.setup();
    render(<StartProjectButton placement="final" />);

    await user.click(screen.getByRole('button', { name: 'Start a project' }));

    expect(mockOpen).toHaveBeenCalledWith();
    expect(mockTrack).toHaveBeenCalledWith(
      MARKETING_HOME_EVENTS.CTA_CLICKED,
      expect.objectContaining({ placement: 'final', label: 'Start a project', home_version: 'v4' })
    );
  });

  it('prefetches the panel chunk on pointer hover and on keyboard focus', async () => {
    const user = userEvent.setup();
    render(<StartProjectButton placement="how-it-works" />);
    const button = screen.getByRole('button', { name: 'Start a project' });

    await user.hover(button);
    expect(mockPrefetch).toHaveBeenCalledTimes(1);

    await user.tab();
    expect(button).toHaveFocus();
    expect(mockPrefetch).toHaveBeenCalledTimes(2);
  });
});
