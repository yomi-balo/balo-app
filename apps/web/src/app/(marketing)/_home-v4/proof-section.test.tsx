import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { ProofSection } from './proof-section';
import { CLIENT_LOGOS, TESTIMONIALS } from './proof-data';

vi.mock('@/hooks/use-mobile', () => ({ useIsMobile: () => false }));

beforeEach(() => {
  vi.clearAllMocks();
});

describe('ProofSection', () => {
  it('renders the proof section anchor', () => {
    render(<ProofSection />);
    expect(document.querySelector('section#proof')).not.toBeNull();
  });

  it('renders the "trusted by" strip with all six client logos', () => {
    render(<ProofSection />);
    expect(screen.getByText('TRUSTED BY TEAMS AT')).toBeTruthy();
    const strip = document.querySelector('.mk4-logo-row');
    expect(strip?.querySelectorAll('img')).toHaveLength(CLIENT_LOGOS.length);
    for (const logo of CLIENT_LOGOS) {
      expect(strip?.querySelector(`img[alt="${logo.alt}"]`)).not.toBeNull();
    }
  });

  it('sizes each strip logo from its display height', () => {
    render(<ProofSection />);
    const first = CLIENT_LOGOS[0];
    const img = document.querySelector<HTMLImageElement>(`.mk4-logo-row img[alt="${first?.alt}"]`);
    expect(img?.style.height).toBe(`${first?.displayHeight}px`);
  });

  it('renders the testimonial carousel with every quote', () => {
    render(<ProofSection />);
    expect(screen.getByRole('heading', { level: 2, name: 'What our clients say' })).toBeTruthy();
    expect(screen.getByRole('region', { name: 'Client testimonials' })).toBeTruthy();
    for (const t of TESTIMONIALS) expect(screen.getByText(t.quote)).toBeTruthy();
  });
});
