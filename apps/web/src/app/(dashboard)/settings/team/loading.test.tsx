import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import Loading from './loading';

describe('Team loading skeleton', () => {
  it('renders only the Members card, since loading cannot know the viewer can manage', () => {
    render(<Loading />);
    const headings = screen.getAllByRole('heading').map((heading) => heading.textContent);
    expect(headings).toEqual(['Members']);
    expect(screen.getAllByRole('status', { name: /loading/i })).toHaveLength(1);
  });

  it('does not render manager-only or folded-in cards', () => {
    render(<Loading />);
    for (const name of ['Domains', 'Join mode', 'Join requests']) {
      expect(screen.queryByRole('heading', { name })).not.toBeInTheDocument();
    }
  });
});
