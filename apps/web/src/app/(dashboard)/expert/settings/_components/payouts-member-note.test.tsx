import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { PayoutsMemberNote } from './payouts-member-note';

type Viewer = Parameters<typeof PayoutsMemberNote>[0]['viewer'];

const BASE: Viewer = {
  kind: 'member',
  agencyName: 'Lattice',
  ownerName: 'Sam Okafor',
  soleManager: false,
  agencyHasDetails: true,
  hasApprovedExpert: true,
  consults: true,
};

describe('PayoutsMemberNote', () => {
  it('opens with the payouts header', () => {
    render(<PayoutsMemberNote viewer={BASE} />);
    expect(screen.getByRole('heading', { level: 1, name: 'Payout Details' })).toBeInTheDocument();
  });

  it('names the agency as the payee and the owner with the other admins', () => {
    render(<PayoutsMemberNote viewer={BASE} />);
    expect(
      screen.getByText(
        'Balo pays Lattice for your work. Sam Okafor and the other admins manage the payout details.'
      )
    ).toBeInTheDocument();
  });

  it('drops the other admins when the owner is the only manager', () => {
    render(<PayoutsMemberNote viewer={{ ...BASE, soleManager: true }} />);
    expect(
      screen.getByText('Balo pays Lattice for your work. Sam Okafor manages the payout details.')
    ).toBeInTheDocument();
    expect(screen.queryByText(/other admins/)).not.toBeInTheDocument();
  });

  it('names the owner and admins by role when the owner is unknown', () => {
    render(<PayoutsMemberNote viewer={{ ...BASE, ownerName: null }} />);
    expect(
      screen.getByText(
        "Balo pays Lattice for your work. Lattice's owner and admins manage the payout details."
      )
    ).toBeInTheDocument();
  });

  it('puts the possessive on a name ending in "s" with a bare apostrophe', () => {
    render(
      <PayoutsMemberNote viewer={{ ...BASE, agencyName: 'Cloudline Partners', ownerName: null }} />
    );
    expect(
      screen.getByText(
        "Balo pays Cloudline Partners for your work. Cloudline Partners' owner and admins manage the payout details."
      )
    ).toBeInTheDocument();
  });

  it("speaks of the agency's experts for a member who does not consult", () => {
    render(<PayoutsMemberNote viewer={{ ...BASE, consults: false, agencyHasDetails: false }} />);
    expect(
      screen.getByText(
        "Balo pays Lattice for its experts' work. Sam Okafor and the other admins manage the payout details."
      )
    ).toBeInTheDocument();
    expect(screen.getByText(/Who Balo pays for its experts' work/)).toBeInTheDocument();
    expect(
      screen.getByText(
        "Lattice hasn't added payout details yet, so its experts can't appear in search. Ask Sam Okafor to add them."
      )
    ).toBeInTheDocument();
    expect(screen.queryByText(/your work/)).not.toBeInTheDocument();
  });

  it('says the member cannot appear in search until the agency adds details, and who to ask', () => {
    render(<PayoutsMemberNote viewer={{ ...BASE, agencyHasDetails: false }} />);
    expect(
      screen.getByText(
        "Lattice hasn't added payout details yet, so you can't appear in search. Ask Sam Okafor to add them."
      )
    ).toBeInTheDocument();
  });

  it('asks the owner or an admin when the owner is unknown', () => {
    render(<PayoutsMemberNote viewer={{ ...BASE, ownerName: null, agencyHasDetails: false }} />);
    expect(
      screen.getByText(
        "Lattice hasn't added payout details yet, so you can't appear in search. Ask your agency's owner or an admin to add them."
      )
    ).toBeInTheDocument();
  });

  it('says details open once an expert is approved, and asks no one to add them, before then', () => {
    render(
      <PayoutsMemberNote
        viewer={{ ...BASE, agencyHasDetails: false, hasApprovedExpert: false, consults: false }}
      />
    );
    expect(
      screen.getByText("Payout details open once one of Lattice's experts is approved.")
    ).toBeInTheDocument();
    expect(screen.queryByText(/Ask /)).not.toBeInTheDocument();
    expect(screen.queryByText(/appear in search/)).not.toBeInTheDocument();
  });

  it('puts the possessive on a name ending in "s" in the awaiting-approval note', () => {
    render(
      <PayoutsMemberNote
        viewer={{
          ...BASE,
          agencyName: 'Cloudline Partners',
          agencyHasDetails: false,
          hasApprovedExpert: false,
        }}
      />
    );
    expect(
      screen.getByText("Payout details open once one of Cloudline Partners' experts is approved.")
    ).toBeInTheDocument();
  });

  it('says nothing about approval when the agency already has details', () => {
    render(<PayoutsMemberNote viewer={{ ...BASE, hasApprovedExpert: false }} />);
    expect(screen.queryByText(/open once/)).not.toBeInTheDocument();
  });

  it('adds no search line when the agency has details', () => {
    render(<PayoutsMemberNote viewer={BASE} />);
    expect(screen.queryByText(/appear in search/)).not.toBeInTheDocument();
  });

  it('enters with the same staggered motion as the other Payouts states', () => {
    const { container } = render(<PayoutsMemberNote viewer={BASE} />);
    // motion applies the hidden variant inline before the entrance runs
    expect(container.firstElementChild).toHaveStyle({ opacity: '0' });
  });

  it('has no form controls', () => {
    render(<PayoutsMemberNote viewer={BASE} />);
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
  });
});
