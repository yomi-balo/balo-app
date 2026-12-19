import { describe, expect, it, vi, beforeEach } from 'vitest';
import userEvent from '@testing-library/user-event';
import { render, screen } from '@/test/utils';
import { track, MARKETING_PAGE_EVENTS } from '@/lib/analytics';
import { MarketingPageLink } from './marketing-page-link';

const mockTrack = vi.mocked(track);

beforeEach(() => {
  mockTrack.mockClear();
});

describe('MarketingPageLink', () => {
  it('keeps the real href and fires marketing_page_cta_clicked once on click', async () => {
    const user = userEvent.setup();
    render(
      <MarketingPageLink
        page="for-experts"
        placement="hero"
        label="Apply to join"
        href="/expert/apply"
        className="mk4-btn"
      >
        Apply to join
      </MarketingPageLink>
    );

    const link = screen.getByRole('link', { name: 'Apply to join' });
    expect(link).toHaveAttribute('href', '/expert/apply');
    expect(link).toHaveClass('mk4-btn');

    await user.click(link);

    expect(mockTrack).toHaveBeenCalledTimes(1);
    expect(mockTrack).toHaveBeenCalledWith(MARKETING_PAGE_EVENTS.CTA_CLICKED, {
      page: 'for-experts',
      placement: 'hero',
      label: 'Apply to join',
    });
  });

  it('reports the label it is given, not the rendered children', async () => {
    const user = userEvent.setup();
    render(
      <MarketingPageLink page="pricing" placement="final" label="Talk to our team" href="/contact">
        Talk to our team →
      </MarketingPageLink>
    );

    await user.click(screen.getByRole('link'));

    expect(mockTrack).toHaveBeenCalledWith(MARKETING_PAGE_EVENTS.CTA_CLICKED, {
      page: 'pricing',
      placement: 'final',
      label: 'Talk to our team',
    });
  });

  it('does not fire before a click', () => {
    render(
      <MarketingPageLink page="pricing" placement="final" label="x" href="/contact">
        x
      </MarketingPageLink>
    );
    expect(mockTrack).not.toHaveBeenCalled();
  });
});
