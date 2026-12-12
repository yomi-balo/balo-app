import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@/test/utils';
import userEvent from '@testing-library/user-event';
import { AcceptedWelcomeCard, type AcceptedWelcomeView } from './accepted-welcome-card';
import { ExpertCallBridgeProvider, useRegisterClientBookCall } from './expert-call-bridge';

const VIEW: AcceptedWelcomeView = {
  expertName: 'Priya Nair',
  expertFirstName: 'Priya',
  projectTitle: 'CPQ implementation',
  companyName: 'Northwind',
  invoiceAmount: 'A$1,500',
  signInMethod: 'google',
};

/** Stands in for the conversation stage: registers the book-call handler the card invokes. */
function StageStub({ onBook }: Readonly<{ onBook: (() => void) | null }>): null {
  useRegisterClientBookCall(onBook);
  return null;
}

function renderCard(view: AcceptedWelcomeView = VIEW, onBook: (() => void) | null = null): void {
  render(
    <ExpertCallBridgeProvider>
      <StageStub onBook={onBook} />
      <AcceptedWelcomeCard view={view} />
    </ExpertCallBridgeProvider>
  );
}

describe('AcceptedWelcomeCard', () => {
  beforeEach(() => {
    globalThis.history.replaceState(null, '', '/projects/req-1?welcome=accepted');
  });

  it("congratulates by the expert's first name and names the project and company", () => {
    renderCard();
    expect(
      screen.getByRole('heading', { name: /You've accepted Priya's proposal/ })
    ).toBeInTheDocument();
    expect(screen.getByText(/CPQ implementation\. Priya Nair and Balo both know/)).toBeVisible();
    expect(screen.getByText(/Northwind's workspace/)).toBeInTheDocument();
  });

  it('moves focus to the heading on arrival', () => {
    renderCard();
    expect(screen.getByRole('heading', { name: /You've accepted/ })).toHaveFocus();
  });

  it('lists the three next steps, opening with the invoice amount due on acceptance', () => {
    renderCard();
    const items = screen.getAllByRole('listitem');
    expect(items).toHaveLength(3);
    expect(items[0]).toHaveTextContent('Balo sends the first invoice');
    expect(items[0]).toHaveTextContent('A$1,500 is due on acceptance.');
    expect(items[1]).toHaveTextContent('Book your kickoff call with Priya');
    expect(items[2]).toHaveTextContent('Colleagues at Northwind');
  });

  it('promises no invoice when nothing is due upfront', () => {
    renderCard({ ...VIEW, invoiceAmount: null });
    const items = screen.getAllByRole('listitem');
    expect(items).toHaveLength(2);
    expect(items[0]).toHaveTextContent('Book your kickoff call with Priya');
    expect(screen.queryByText(/invoice/i)).not.toBeInTheDocument();
  });

  it('disables "Book kickoff call" while the stage has registered no handler', () => {
    renderCard();
    expect(screen.getByRole('button', { name: 'Book kickoff call' })).toBeDisabled();
  });

  it('runs the stage book-call handler from "Book kickoff call"', async () => {
    const user = userEvent.setup();
    const onBook = vi.fn();
    renderCard(VIEW, onBook);

    await user.click(screen.getByRole('button', { name: 'Book kickoff call' }));

    expect(onBook).toHaveBeenCalledTimes(1);
  });

  it('"Go to the project" dismisses the card and drops ?welcome from the URL', async () => {
    const user = userEvent.setup();
    renderCard();

    await user.click(screen.getByRole('button', { name: 'Go to the project' }));

    expect(screen.queryByRole('heading', { name: /You've accepted/ })).not.toBeInTheDocument();
    expect(globalThis.location.search).toBe('');
  });

  it.each([
    ['google', 'Google'],
    ['microsoft', 'Microsoft'],
  ] as const)('names the %s sign-in method', (signInMethod, label) => {
    renderCard({ ...VIEW, signInMethod });
    expect(
      screen.getByText(`You're signed in with ${label}. Next time, sign in the same way.`)
    ).toBeInTheDocument();
  });

  it('omits the method line when the sign-in method is unknown', () => {
    renderCard({ ...VIEW, signInMethod: null });
    expect(screen.queryByText(/You're signed in with/)).not.toBeInTheDocument();
  });
});
