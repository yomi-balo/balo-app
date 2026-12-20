import { describe, it, expect } from 'vitest';
import { render, screen } from '@/test/utils';
import Loading from './loading';

describe('CompanySettingsPage loading skeleton', () => {
  it('renders a pulsing card-shaped skeleton', () => {
    const { container } = render(<Loading />);
    expect(screen.getByTestId('company-profile-skeleton')).toBeInTheDocument();
    expect(container.querySelectorAll('.animate-pulse').length).toBeGreaterThan(0);
  });
});
