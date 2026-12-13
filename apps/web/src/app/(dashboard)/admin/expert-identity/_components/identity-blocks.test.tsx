import { describe, it, expect, vi } from 'vitest';
import { createRef } from 'react';
import { Undo2 } from 'lucide-react';
import { fireEvent, render, screen } from '@/test/utils';
import { axe } from '@/test/axe';
import { Attention, BusyButton, ChangeRows } from './identity-blocks';

describe('Attention', () => {
  it('names the group by its title and renders the next step', () => {
    render(
      <Attention title="Something to check">
        <p>Do this next.</p>
      </Attention>
    );
    expect(screen.getByRole('group', { name: 'Something to check' })).toBeVisible();
    expect(screen.getByRole('heading', { name: 'Something to check' })).not.toHaveAttribute(
      'tabindex'
    );
    expect(screen.getByText('Do this next.')).toBeInTheDocument();
  });

  it('makes the heading focusable when given a ref', () => {
    const ref = createRef<HTMLHeadingElement>();
    render(<Attention title="Focus me" headingRef={ref} />);
    expect(screen.getByRole('heading', { name: 'Focus me' })).toHaveAttribute('tabindex', '-1');
    expect(ref.current).not.toBeNull();
  });

  it('has no accessibility violations', async () => {
    const { container } = render(
      <Attention title="Check this">
        <p>Body</p>
      </Attention>
    );
    expect(await axe(container)).toHaveNoViolations();
  });
});

describe('ChangeRows', () => {
  it('renders each row as a term and a detail', () => {
    const { container } = render(
      <ChangeRows
        rows={[
          ['Login', 'a@x.io can sign in again.'],
          ['Team', 'Back on the team.'],
        ]}
      />
    );
    expect(container.querySelectorAll('dt')).toHaveLength(2);
    expect(screen.getByText('Login')).toBeInTheDocument();
    expect(screen.getByText('Back on the team.')).toBeInTheDocument();
  });
});

describe('BusyButton', () => {
  it('fires onClick and shows its icon when idle', () => {
    const onClick = vi.fn();
    const { container } = render(
      <BusyButton icon={Undo2} onClick={onClick}>
        Put back
      </BusyButton>
    );
    fireEvent.click(screen.getByRole('button', { name: 'Put back' }));
    expect(onClick).toHaveBeenCalledTimes(1);
    expect(container.querySelector('svg.animate-spin')).toBeNull();
    expect(container.querySelector('svg')).not.toBeNull();
  });

  it('ignores clicks while busy but stays focusable, with a spinner', () => {
    const onClick = vi.fn();
    const { container } = render(
      <BusyButton icon={Undo2} busy onClick={onClick}>
        Put back
      </BusyButton>
    );
    const button = screen.getByRole('button', { name: 'Put back' });
    expect(button).toHaveAttribute('aria-disabled', 'true');
    expect(button).not.toBeDisabled();
    fireEvent.click(button);
    expect(onClick).not.toHaveBeenCalled();
    expect(container.querySelector('svg.animate-spin')).not.toBeNull();
  });

  it('is inert while a sibling request runs', () => {
    render(
      <BusyButton disabled onClick={vi.fn()}>
        Carry over
      </BusyButton>
    );
    expect(screen.getByRole('button', { name: 'Carry over' })).toBeDisabled();
  });
});
