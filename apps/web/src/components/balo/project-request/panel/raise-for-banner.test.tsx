import { describe, it, expect } from 'vitest';
import { render, screen } from '@/test/utils';
import { axe } from '@/test/axe';
import { RaiseForBanner } from './raise-for-banner';

describe('RaiseForBanner', () => {
  it('names the company and the contact', () => {
    render(<RaiseForBanner companyName="Northwind" contactName="Dana Reyes" />);
    const banner = screen.getByRole('status');
    expect(banner).toHaveTextContent('Raising this for Northwind');
    expect(banner).toHaveTextContent('Dana Reyes');
  });

  it('has no accessibility violations', async () => {
    const { container } = render(
      <RaiseForBanner companyName="Northwind" contactName="Dana Reyes" />
    );
    expect(await axe(container)).toHaveNoViolations();
  });
});
