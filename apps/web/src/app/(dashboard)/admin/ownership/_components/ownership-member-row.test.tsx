import { describe, it, expect, vi } from 'vitest';
import { fireEvent, render, screen } from '@/test/utils';
import { axe } from '@/test/axe';
import type { OwnershipMemberDto } from '../_lib/ownership-types';
import { OwnershipMemberRow, makeOwnerButtonId } from './ownership-member-row';

const MEMBER: OwnershipMemberDto = {
  userId: 'u2',
  name: 'Priya Nair',
  email: 'priya@acme.com',
  role: 'member',
  consults: true,
  applying: false,
};

describe('OwnershipMemberRow', () => {
  it('shows the initials, name, muted base role and email', () => {
    render(<OwnershipMemberRow member={MEMBER} />);

    expect(screen.getByText('PN')).toBeInTheDocument();
    expect(screen.getByText('Priya Nair')).toBeInTheDocument();
    expect(screen.getByText('Member')).toBeInTheDocument();
    expect(screen.getByText('priya@acme.com')).toBeInTheDocument();
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });

  it('labels the owner row with an Owner badge, whatever the role string reads', () => {
    render(<OwnershipMemberRow member={{ ...MEMBER, role: 'owner' }} isOwner />);
    expect(screen.getByText('Owner')).toBeInTheDocument();
  });

  it('reads an agency member with no expert profile as Member, and an admin as Admin', () => {
    const { rerender } = render(
      <OwnershipMemberRow member={{ ...MEMBER, role: 'expert', consults: false }} />
    );
    expect(screen.getByText('Member')).toBeInTheDocument();

    rerender(<OwnershipMemberRow member={{ ...MEMBER, role: 'admin' }} />);
    expect(screen.getByText('Admin')).toBeInTheDocument();
  });

  it('flags an application in review without hiding the row action', () => {
    render(
      <OwnershipMemberRow
        member={{ ...MEMBER, role: 'expert', applying: true }}
        canMakeOwner
        onMakeOwner={vi.fn()}
      />
    );
    expect(screen.getByText('Application in review')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Make owner — Priya Nair' })).toBeInTheDocument();
  });

  it('fires onMakeOwner with the member', () => {
    const onMakeOwner = vi.fn();
    render(<OwnershipMemberRow member={MEMBER} canMakeOwner onMakeOwner={onMakeOwner} />);

    fireEvent.click(screen.getByRole('button', { name: 'Make owner — Priya Nair' }));
    expect(onMakeOwner).toHaveBeenCalledWith(MEMBER);
  });

  it('gives the button a visible-label-first name, a 44px target and a stable id', () => {
    render(<OwnershipMemberRow member={MEMBER} canMakeOwner onMakeOwner={vi.fn()} />);

    const button = screen.getByRole('button', { name: 'Make owner — Priya Nair' });
    expect(button).not.toHaveAttribute('aria-label');
    expect(button).toHaveClass('min-h-11');
    expect(button).toHaveAttribute('id', makeOwnerButtonId('u2'));
  });

  it('disables the action while keeping it visible', () => {
    const onMakeOwner = vi.fn();
    render(
      <OwnershipMemberRow
        member={MEMBER}
        canMakeOwner
        makeOwnerDisabled
        onMakeOwner={onMakeOwner}
      />
    );

    const button = screen.getByRole('button', { name: 'Make owner — Priya Nair' });
    expect(button).toBeDisabled();
    fireEvent.click(button);
    expect(onMakeOwner).not.toHaveBeenCalled();
  });

  it('has no accessibility violations', async () => {
    const { container } = render(<OwnershipMemberRow member={MEMBER} canMakeOwner />);
    expect(await axe(container)).toHaveNoViolations();
  });
});
