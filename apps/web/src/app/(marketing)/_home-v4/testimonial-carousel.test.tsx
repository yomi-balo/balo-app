import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { axe } from '@/test/axe';
import { track, MARKETING_HOME_EVENTS } from '@/lib/analytics';
import { TestimonialCarousel } from './testimonial-carousel';
import { TESTIMONIALS } from './proof-data';

const { mockIsMobile, mockReduced } = vi.hoisted(() => ({
  mockIsMobile: vi.fn<() => boolean>(),
  mockReduced: vi.fn<() => boolean>(),
}));

vi.mock('@/hooks/use-mobile', () => ({ useIsMobile: () => mockIsMobile() }));
vi.mock('@/components/marketing/motion/use-reduced-motion', () => ({
  useMarketingReducedMotion: () => mockReduced(),
}));

const trackMock = vi.mocked(track);

function renderCarousel(): ReturnType<typeof render> {
  return render(<TestimonialCarousel heading="What our clients say" testimonials={TESTIMONIALS} />);
}

function getTrack(): HTMLElement {
  const el = document.querySelector<HTMLElement>('.mk4-t-track');
  if (!el) throw new Error('track not rendered');
  return el;
}

beforeEach(() => {
  vi.clearAllMocks();
  mockIsMobile.mockReturnValue(false);
  mockReduced.mockReturnValue(false);
});

describe('TestimonialCarousel', () => {
  it('renders the heading and a labelled carousel region', () => {
    renderCarousel();
    expect(screen.getByRole('heading', { level: 2, name: 'What our clients say' })).toBeTruthy();
    const region = screen.getByRole('region', { name: 'Client testimonials' });
    expect(region.getAttribute('aria-roledescription')).toBe('carousel');
  });

  it('keeps all five quotes in the DOM, none aria-hidden', () => {
    renderCarousel();
    expect(document.querySelectorAll('figure')).toHaveLength(5);
    for (const t of TESTIMONIALS) {
      expect(screen.getByText(t.quote)).toBeTruthy();
      expect(screen.getByText(t.name)).toBeTruthy();
      expect(screen.getByText(t.chip)).toBeTruthy();
    }
    for (const figure of document.querySelectorAll('figure')) {
      expect(figure.closest('[aria-hidden="true"]')).toBeNull();
    }
  });

  it('hides only the decorative quote marks from assistive tech', () => {
    renderCarousel();
    const marks = document.querySelectorAll('.mk4-quote-mark');
    expect(marks).toHaveLength(5);
    for (const mark of marks) expect(mark.getAttribute('aria-hidden')).toBe('true');
  });

  it('renders a logo per card with its data alt text', () => {
    renderCarousel();
    for (const t of TESTIMONIALS) {
      expect(screen.getByAltText(t.logo.alt)).toBeTruthy();
    }
  });

  it('shows 3 dots on desktop (3 per view) and 5 on mobile (1 per view)', () => {
    const { unmount } = renderCarousel();
    expect(screen.getAllByRole('button', { name: /Show testimonials from/ })).toHaveLength(3);
    unmount();

    mockIsMobile.mockReturnValue(true);
    renderCarousel();
    expect(screen.getAllByRole('button', { name: /Show testimonials from/ })).toHaveLength(5);
  });

  it('exposes the position to CSS through --mk4-t-index and leaves cards-per-view to CSS', () => {
    renderCarousel();
    expect(getTrack().style.getPropertyValue('--mk4-t-index')).toBe('0');
    expect(getTrack().style.getPropertyValue('--mk4-t-per')).toBe('');
  });

  it('marks prev aria-disabled at the start and next at the end, keeping both focusable', async () => {
    const user = userEvent.setup();
    renderCarousel();
    const prev = screen.getByRole('button', { name: 'Previous testimonials' });
    const next = screen.getByRole('button', { name: 'Next testimonials' });
    expect(prev.getAttribute('aria-disabled')).toBe('true');
    expect(next.getAttribute('aria-disabled')).toBe('false');

    await user.click(next);
    await user.click(next);
    expect(prev.getAttribute('aria-disabled')).toBe('false');
    expect(next.getAttribute('aria-disabled')).toBe('true');
    expect((next as HTMLButtonElement).disabled).toBe(false);
    expect(getTrack().style.getPropertyValue('--mk4-t-index')).toBe('2');

    await user.click(next);
    expect(getTrack().style.getPropertyValue('--mk4-t-index')).toBe('2');
    expect(trackMock).toHaveBeenCalledTimes(2);
  });

  it('marks the active dot with aria-current and moves it when a dot is clicked', async () => {
    const user = userEvent.setup();
    renderCarousel();
    const dots = screen.getAllByRole('button', { name: /Show testimonials from/ });
    expect(dots[0]?.getAttribute('aria-current')).toBe('true');
    expect(dots[2]?.getAttribute('aria-current')).toBeNull();

    await user.click(dots[2] as HTMLElement);
    expect(dots[2]?.getAttribute('aria-current')).toBe('true');
    expect(dots[0]?.getAttribute('aria-current')).toBeNull();
    expect(getTrack().style.getPropertyValue('--mk4-t-index')).toBe('2');
  });

  it('moves with ArrowRight and ArrowLeft', async () => {
    const user = userEvent.setup();
    renderCarousel();
    const next = screen.getByRole('button', { name: 'Next testimonials' });
    next.focus();

    await user.keyboard('{ArrowRight}');
    expect(getTrack().style.getPropertyValue('--mk4-t-index')).toBe('1');
    await user.keyboard('{ArrowLeft}');
    expect(getTrack().style.getPropertyValue('--mk4-t-index')).toBe('0');
  });

  it('ignores arrow keys past either bound without emitting', async () => {
    const user = userEvent.setup();
    renderCarousel();
    screen.getByRole('button', { name: 'Next testimonials' }).focus();

    await user.keyboard('{ArrowLeft}');
    expect(getTrack().style.getPropertyValue('--mk4-t-index')).toBe('0');
    expect(trackMock).not.toHaveBeenCalled();
  });

  it('never advances on its own (no autoplay)', () => {
    vi.useFakeTimers();
    try {
      renderCarousel();
      act(() => {
        vi.advanceTimersByTime(30000);
      });
      expect(getTrack().style.getPropertyValue('--mk4-t-index')).toBe('0');
      expect(trackMock).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it('animates the track unless reduced motion is requested', () => {
    const { unmount } = renderCarousel();
    expect(getTrack().classList.contains('mk4-t-track--animated')).toBe(true);
    unmount();

    mockReduced.mockReturnValue(true);
    renderCarousel();
    expect(getTrack().classList.contains('mk4-t-track--animated')).toBe(false);
  });

  it('emits one testimonials_navigated event per move, tagged v4', async () => {
    const user = userEvent.setup();
    renderCarousel();

    await user.click(screen.getByRole('button', { name: 'Next testimonials' }));
    await user.click(screen.getByRole('button', { name: 'Show testimonials from 3' }));
    await user.click(screen.getByRole('button', { name: 'Previous testimonials' }));

    expect(trackMock).toHaveBeenCalledTimes(3);
    expect(trackMock).toHaveBeenNthCalledWith(1, MARKETING_HOME_EVENTS.TESTIMONIALS_NAVIGATED, {
      control: 'next',
      to_index: 1,
      home_version: 'v4',
    });
    expect(trackMock).toHaveBeenNthCalledWith(2, MARKETING_HOME_EVENTS.TESTIMONIALS_NAVIGATED, {
      control: 'dot',
      to_index: 2,
      home_version: 'v4',
    });
    expect(trackMock).toHaveBeenNthCalledWith(3, MARKETING_HOME_EVENTS.TESTIMONIALS_NAVIGATED, {
      control: 'prev',
      to_index: 1,
      home_version: 'v4',
    });
  });

  it('does not emit when the active dot is clicked again', async () => {
    const user = userEvent.setup();
    renderCarousel();
    await user.click(screen.getByRole('button', { name: 'Show testimonials from 1' }));
    expect(trackMock).not.toHaveBeenCalled();
  });

  it('pages one card at a time on mobile and reaches the last card', async () => {
    mockIsMobile.mockReturnValue(true);
    const user = userEvent.setup();
    renderCarousel();
    expect(getTrack().style.getPropertyValue('--mk4-t-per')).toBe('');

    const next = screen.getByRole('button', { name: 'Next testimonials' });
    for (let i = 0; i < 4; i += 1) {
      await user.click(next);
    }
    expect(getTrack().style.getPropertyValue('--mk4-t-index')).toBe('4');
    expect(next.getAttribute('aria-disabled')).toBe('true');
  });

  it('clamps the position when the viewport grows from 1-up to 3-up', async () => {
    mockIsMobile.mockReturnValue(true);
    const user = userEvent.setup();
    const { rerender } = renderCarousel();
    await user.click(screen.getByRole('button', { name: 'Show testimonials from 5' }));
    expect(getTrack().style.getPropertyValue('--mk4-t-index')).toBe('4');

    mockIsMobile.mockReturnValue(false);
    rerender(<TestimonialCarousel heading="What our clients say" testimonials={TESTIMONIALS} />);
    expect(getTrack().style.getPropertyValue('--mk4-t-index')).toBe('2');
    const region = screen.getByRole('region', { name: 'Client testimonials' });
    expect(within(region).getAllByRole('button', { name: /Show testimonials from/ })).toHaveLength(
      3
    );
  });

  it('has no axe violations', async () => {
    const { container } = renderCarousel();
    expect(await axe(container)).toHaveNoViolations();
  });
});
