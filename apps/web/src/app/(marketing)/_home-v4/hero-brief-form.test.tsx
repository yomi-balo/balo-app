import { describe, expect, it, vi, beforeEach } from 'vitest';
import userEvent from '@testing-library/user-event';
import { render, screen } from '@/test/utils';
import { axe } from '@/test/axe';
import { track, MARKETING_HOME_EVENTS } from '@/lib/analytics';
import { HeroBriefForm } from './hero-brief-form';

const mockTrack = vi.mocked(track);
const { mockOpen, mockPrefetch, panelState } = vi.hoisted(() => ({
  mockOpen: vi.fn(),
  mockPrefetch: vi.fn(),
  panelState: { isLoggedIn: false },
}));

vi.mock('../_shared/home-panel-provider', () => ({
  useHomePanel: () => ({ open: mockOpen, isLoggedIn: panelState.isLoggedIn }),
}));
vi.mock('../_home/use-home-project-panel', () => ({
  prefetchHomeProjectPanel: mockPrefetch,
}));

beforeEach(() => {
  vi.clearAllMocks();
  panelState.isLoggedIn = false;
});

const LABEL = 'What do you need done?';

describe('HeroBriefForm — markup', () => {
  it('is a no-JS GET form to /experts with a labelled q input', () => {
    render(<HeroBriefForm />);
    const input = screen.getByLabelText(LABEL);
    const form = input.closest('form');
    expect(form).toHaveAttribute('action', '/experts');
    expect(form).toHaveAttribute('method', 'get');
    expect(input).toHaveAttribute('name', 'q');
    expect(screen.getByRole('button', { name: /Get proposals/ })).toHaveAttribute('type', 'submit');
  });

  it('has no accessibility violations', async () => {
    const { container } = render(<HeroBriefForm />);
    expect(await axe(container)).toHaveNoViolations();
  });
});

describe('HeroBriefForm — submit seeds the shared panel', () => {
  it('seeds the describe text from a short query', async () => {
    const user = userEvent.setup();
    render(<HeroBriefForm />);
    const query = 'a'.repeat(120);
    await user.type(screen.getByLabelText(LABEL), query);
    await user.click(screen.getByRole('button', { name: /Get proposals/ }));

    expect(mockOpen).toHaveBeenCalledTimes(1);
    expect(mockOpen).toHaveBeenCalledWith({ describeText: query });
    expect(mockTrack).toHaveBeenCalledWith(MARKETING_HOME_EVENTS.HERO_PROJECT_CTA_CLICKED, {
      query_length: 120,
      product_count: 0,
      signed_in: false,
      seeded_into: 'describe',
      source: 'submit',
      home_version: 'v4',
    });
  });

  it('seeds the describe text from a longer query too', async () => {
    const user = userEvent.setup();
    render(<HeroBriefForm />);
    const query = 'b'.repeat(121);
    await user.click(screen.getByLabelText(LABEL));
    await user.paste(query);
    await user.click(screen.getByRole('button', { name: /Get proposals/ }));

    expect(mockOpen).toHaveBeenCalledWith({ describeText: query });
    expect(mockTrack).toHaveBeenCalledWith(
      MARKETING_HOME_EVENTS.HERO_PROJECT_CTA_CLICKED,
      expect.objectContaining({ query_length: 121, seeded_into: 'describe' })
    );
  });

  it('opens an unseeded panel for a blank query', async () => {
    const user = userEvent.setup();
    render(<HeroBriefForm />);
    await user.click(screen.getByRole('button', { name: /Get proposals/ }));

    expect(mockOpen).toHaveBeenCalledWith(undefined);
    expect(mockTrack).toHaveBeenCalledWith(
      MARKETING_HOME_EVENTS.HERO_PROJECT_CTA_CLICKED,
      expect.objectContaining({ query_length: 0, seeded_into: 'none' })
    );
  });

  it('reports signed_in from the panel context', async () => {
    panelState.isLoggedIn = true;
    const user = userEvent.setup();
    render(<HeroBriefForm />);
    await user.click(screen.getByRole('button', { name: /Get proposals/ }));

    expect(mockTrack).toHaveBeenCalledWith(
      MARKETING_HOME_EVENTS.HERO_PROJECT_CTA_CLICKED,
      expect.objectContaining({ signed_in: true })
    );
  });

  it('never sends the query text in the event', async () => {
    const user = userEvent.setup();
    render(<HeroBriefForm />);
    await user.type(screen.getByLabelText(LABEL), 'secret brief');
    await user.click(screen.getByRole('button', { name: /Get proposals/ }));

    expect(JSON.stringify(mockTrack.mock.calls)).not.toContain('secret brief');
  });

  it('submits with Enter from the input', async () => {
    const user = userEvent.setup();
    render(<HeroBriefForm />);
    await user.type(screen.getByLabelText(LABEL), 'Get Agentforce live{Enter}');

    expect(mockOpen).toHaveBeenCalledWith({ describeText: 'Get Agentforce live' });
  });
});

describe('HeroBriefForm — warm-up', () => {
  it('prefetches the panel chunk when the input takes focus', async () => {
    const user = userEvent.setup();
    render(<HeroBriefForm />);
    await user.click(screen.getByLabelText(LABEL));

    expect(mockPrefetch).toHaveBeenCalled();
  });
});
