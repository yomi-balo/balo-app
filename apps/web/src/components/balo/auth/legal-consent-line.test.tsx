import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@/test/utils';
import userEvent from '@testing-library/user-event';
import { track, LEGAL_EVENTS } from '@/lib/analytics';
import { LegalConsentLine } from './legal-consent-line';

beforeEach(() => {
  vi.clearAllMocks();
});

describe('LegalConsentLine', () => {
  it('states the consent sentence', () => {
    const { container } = render(<LegalConsentLine />);
    expect(container.textContent).toBe(
      'By continuing, you agree to the Terms & Conditions (opens in a new tab) and Privacy Policy (opens in a new tab).'
    );
  });

  it('links the client terms and the privacy policy in a new tab', () => {
    render(<LegalConsentLine />);
    const terms = screen.getByRole('link', { name: /Terms & Conditions/ });
    const privacy = screen.getByRole('link', { name: /Privacy Policy/ });
    expect(terms).toHaveAttribute('href', '/terms-client');
    expect(privacy).toHaveAttribute('href', '/privacy');
    for (const link of [terms, privacy]) {
      expect(link).toHaveAttribute('target', '_blank');
      expect(link).toHaveAttribute('rel', 'noopener noreferrer');
    }
  });

  it('tracks a click on the terms link', async () => {
    render(<LegalConsentLine />);
    await userEvent.click(screen.getByRole('link', { name: /Terms & Conditions/ }));
    expect(track).toHaveBeenCalledTimes(1);
    expect(track).toHaveBeenCalledWith(LEGAL_EVENTS.LEGAL_DOCUMENT_OPENED, {
      document: 'user-terms',
      surface: 'auth_modal',
    });
  });

  it('tracks a click on the privacy link', async () => {
    render(<LegalConsentLine />);
    await userEvent.click(screen.getByRole('link', { name: /Privacy Policy/ }));
    expect(track).toHaveBeenCalledTimes(1);
    expect(track).toHaveBeenCalledWith(LEGAL_EVENTS.LEGAL_DOCUMENT_OPENED, {
      document: 'privacy-policy',
      surface: 'auth_modal',
    });
  });
});
