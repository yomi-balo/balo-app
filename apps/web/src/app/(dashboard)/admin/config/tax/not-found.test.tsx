import { describe, it, expect } from 'vitest';
import { render, screen } from '@/test/utils';
import AdminTaxBillingNotFound from './not-found';

describe('AdminTaxBillingNotFound', () => {
  it('links back to the catalogue', () => {
    render(<AdminTaxBillingNotFound />);
    expect(screen.getByRole('heading', { name: /couldn't find that page/i })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /back to catalogue/i })).toHaveAttribute(
      'href',
      '/admin/catalogue'
    );
  });
});
