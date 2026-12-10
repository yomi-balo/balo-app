import { describe, it, expect } from 'vitest';
import { render, screen } from '@/test/utils';
import { Button } from './button';

describe('Button', () => {
  it('renders the default (primary) variant as solid primary blue, not a gradient', () => {
    render(<Button>Get started</Button>);
    const button = screen.getByRole('button', { name: 'Get started' });
    expect(button).toHaveClass('bg-primary', 'text-primary-foreground', 'hover:bg-primary/90');
    expect(button.className).not.toContain('bg-gradient');
    expect(button).toHaveAttribute('data-variant', 'default');
  });

  it('has no gradient variant', () => {
    // @ts-expect-error — `gradient` was removed (2026-12-10): primary buttons are solid blue.
    render(<Button variant="gradient">Book</Button>);
    const button = screen.getByRole('button', { name: 'Book' });
    expect(button.className).not.toContain('bg-gradient');
    expect(button.className).not.toContain('to-violet');
  });

  it('leaves an existing variant unchanged', () => {
    render(<Button variant="outline">Cancel</Button>);
    const button = screen.getByRole('button', { name: 'Cancel' });
    expect(button.className).toContain('border');
    expect(button.className).toContain('bg-background');
    expect(button).toHaveAttribute('data-variant', 'outline');
  });
});
