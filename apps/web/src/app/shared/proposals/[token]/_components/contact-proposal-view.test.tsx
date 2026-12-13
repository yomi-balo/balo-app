import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@/test/utils';

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock('@sentry/nextjs', () => ({ captureException: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock('../_actions/continue-signed-in-contact', () => ({
  continueSignedInContact: vi.fn(),
}));
vi.mock('../_actions/contact-sign-in', () => ({
  startContactOAuth: vi.fn(),
  sendContactSignInCode: vi.fn(),
  verifyContactSignInCode: vi.fn(),
}));
vi.mock('@/components/balo/project-request/proposal/proposal-doc', () => ({
  ProposalDoc: () => <div data-testid="proposal-doc" />,
}));

import { ContactProposalView } from './contact-proposal-view';
import type { ContactViewSummary } from './contact-copy';
import type { ProposalReviewDoc } from '@/components/balo/project-request/proposal/proposal-review-types';

const SUMMARY: ContactViewSummary = {
  token: 'tok-abc',
  version: 2,
  status: 'submitted',
  expertName: 'Priya Nair',
  expertFirstName: 'Priya',
  expertOrg: 'CloudPeak',
  additionalTermCount: 1,
  totalLabel: '$3,000',
  pricingLabel: 'Fixed price',
  companyName: 'Harbourline',
  recipientEmail: 'sam@harbourline.com',
  baloContactName: 'Alex Rivera',
  baloContactFirstName: 'Alex',
  contactFirstName: 'Sam',
};

function renderView(
  overrides: {
    summary?: Partial<ContactViewSummary>;
    signedIn?: boolean;
    acceptedOnIso?: string | null;
  } = {}
): void {
  render(
    <ContactProposalView
      summary={{ ...SUMMARY, ...overrides.summary }}
      signedIn={overrides.signedIn ?? false}
      doc={{} as ProposalReviewDoc}
      provenance="Alex Rivera @ Balo sent you this proposal"
      expiresOn="13 August 2026"
      acceptedOnIso={overrides.acceptedOnIso ?? null}
      expertOrgName="CloudPeak"
    />
  );
}

describe('ContactProposalView', () => {
  it('renders the document, the four actions and the Balo contact line', () => {
    renderView();
    expect(screen.getByTestId('proposal-doc')).toBeInTheDocument();
    expect(screen.getByText('Alex Rivera @ Balo sent you this proposal')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Accept proposal' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Ask for changes' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Message Priya' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Book a free call with Priya' })).toBeInTheDocument();
    expect(
      screen.getByText(/Your Balo contact is Alex Rivera\. Reply to Alex's email any time\./)
    ).toBeInTheDocument();
    expect(screen.getByText('CloudPeak. Salesforce expert, vetted by Balo.')).toBeInTheDocument();
  });

  it('has header tools: a token-gated PDF download and share with a colleague', () => {
    renderView();
    expect(screen.getByRole('link', { name: 'Download PDF' })).toHaveAttribute(
      'href',
      '/shared/proposals/tok-abc/pdf'
    );
    expect(screen.getByRole('button', { name: 'Share with a colleague' })).toBeInTheDocument();
  });

  it('says the contact is reading without signing in only when signed out', () => {
    renderView({ signedIn: false });
    expect(screen.getByText("You're reading version 2 without signing in.")).toBeInTheDocument();
  });

  it('keeps the link-expiry footer when signed in', () => {
    renderView({ signedIn: true });
    expect(screen.queryByText(/without signing in/)).not.toBeInTheDocument();
    expect(screen.getByText(/This link works until 13 August 2026/)).toBeInTheDocument();
  });

  it.each(['accepted', 'withdrawn', 'changes_requested', 'resubmitted'])(
    'offers no actions while the proposal is %s',
    (status) => {
      renderView({ summary: { status }, acceptedOnIso: '2026-07-12T00:00:00.000Z' });
      expect(screen.queryByRole('button', { name: 'Accept proposal' })).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Ask for changes' })).not.toBeInTheDocument();
      expect(screen.getByTestId('proposal-doc')).toBeInTheDocument();
    }
  );

  it('shows the accepted banner with the date', () => {
    renderView({ summary: { status: 'accepted' }, acceptedOnIso: '2026-07-12T00:00:00.000Z' });
    expect(
      screen.getByText('This proposal was accepted by Harbourline on 12 July 2026.')
    ).toBeInTheDocument();
  });

  it('offers only "Open the project" on an accepted proposal', () => {
    renderView({ summary: { status: 'accepted' }, acceptedOnIso: '2026-07-12T00:00:00.000Z' });
    expect(screen.getByRole('button', { name: 'Open the project' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Accept proposal' })).not.toBeInTheDocument();
  });

  it('offers no action on a withdrawn proposal', () => {
    renderView({ summary: { status: 'withdrawn' } });
    expect(screen.queryByRole('button', { name: 'Open the project' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Accept proposal' })).not.toBeInTheDocument();
  });

  it('omits the Balo contact line when the sender is unknown', () => {
    renderView({ summary: { baloContactName: null, baloContactFirstName: null } });
    expect(screen.queryByText(/Your Balo contact is/)).not.toBeInTheDocument();
  });

  it('shows the expert card without an org when there is none', () => {
    renderView({ summary: { expertOrg: null } });
    expect(screen.getByText('Salesforce expert, vetted by Balo.')).toBeInTheDocument();
  });
});
