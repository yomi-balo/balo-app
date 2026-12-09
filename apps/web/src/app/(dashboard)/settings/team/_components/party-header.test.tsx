import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { PartyHeader } from './party-header';

describe('PartyHeader', () => {
  it('shows the capability chip and the manager note for a viewer who can manage', () => {
    render(<PartyHeader companyName="Northwind" canManage />);

    expect(screen.getByRole('heading', { name: /members & access/i })).toBeInTheDocument();
    expect(screen.getByText(/northwind · company workspace/i)).toBeInTheDocument();
    expect(screen.getByText(/admin · manage members/i)).toBeInTheDocument();
    expect(
      screen.getByText(
        /Owners and admins with the Manage members permission can change this page\. Everyone at Northwind can see who is on the team\./
      )
    ).toBeInTheDocument();
  });

  it('hides the chip and the note from a plain member', () => {
    render(<PartyHeader companyName="Northwind" canManage={false} />);

    expect(screen.getByText(/northwind · company workspace/i)).toBeInTheDocument();
    expect(screen.queryByText(/admin · manage members/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/manage members permission/i)).not.toBeInTheDocument();
  });
});
