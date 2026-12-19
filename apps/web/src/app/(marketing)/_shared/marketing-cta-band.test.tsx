import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@/test/utils';
import { MarketingCtaBand } from './marketing-cta-band';

vi.mock('./featured-faces', () => ({
  FeaturedFaces: () => <div data-testid="faces" className="mk4-faces" />,
}));

describe('MarketingCtaBand', () => {
  it('renders the title as an h2, the subtitle, and the actions inside .mk4-final-actions', () => {
    const { container } = render(
      <MarketingCtaBand
        id="final"
        title="Ready when you are."
        subtitle="Proposals in about two days."
        actions={<button type="button">Do it</button>}
      />
    );

    expect(screen.getByRole('heading', { level: 2, name: 'Ready when you are.' })).toBeVisible();
    expect(screen.getByText('Proposals in about two days.')).toBeVisible();
    expect(
      container.querySelector('section#final > .mk4-wrap > .mk4-final-card > .mk4-final-actions')
    ).not.toBeNull();
    expect(screen.getByRole('button', { name: 'Do it' }).parentElement).toHaveClass(
      'mk4-final-actions'
    );
  });

  it('renders no id attribute when none is given', () => {
    const { container } = render(
      <MarketingCtaBand title="T" subtitle="S" actions={<span>a</span>} />
    );
    expect(container.querySelector('section')).not.toHaveAttribute('id');
  });

  it('always mounts the faces row first inside the card', () => {
    const { container } = render(
      <MarketingCtaBand title="T" subtitle="S" actions={<span>a</span>} />
    );
    expect(container.querySelector('.mk4-final-card')?.firstElementChild).toBe(
      screen.getByTestId('faces')
    );
  });
});
