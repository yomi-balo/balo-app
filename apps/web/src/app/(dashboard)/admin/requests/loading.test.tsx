import { describe, it, expect } from 'vitest';
import { render, screen } from '@/test/utils';
import AdminRequestsLoading from './loading';
import AdminNewRequestLoading from './new/loading';

describe('requests loading skeletons', () => {
  it('the Requests page skeleton is an aria-busy status region', () => {
    render(<AdminRequestsLoading />);
    expect(screen.getByRole('status')).toHaveAttribute('aria-busy', 'true');
    expect(screen.getByText('Loading requests…')).toBeInTheDocument();
  });

  it('the setup form skeleton is an aria-busy status region with four field blocks', () => {
    const { container } = render(<AdminNewRequestLoading />);
    expect(screen.getByRole('status')).toHaveAttribute('aria-busy', 'true');
    expect(screen.getByText('Loading the setup form…')).toBeInTheDocument();
    expect(container.querySelectorAll('.grid > div')).toHaveLength(4);
  });
});
