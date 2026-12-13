import { describe, it, expect } from 'vitest';
import { render, screen } from '@/test/utils';
import AdminExpertIdentityNotFound from './not-found';

describe('AdminExpertIdentityNotFound', () => {
  it('links back to Lookup', () => {
    render(<AdminExpertIdentityNotFound />);
    expect(
      screen.getByRole('heading', { name: /couldn't find that profile/i })
    ).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /back to lookup/i })).toHaveAttribute(
      'href',
      '/admin/lookup'
    );
  });
});
