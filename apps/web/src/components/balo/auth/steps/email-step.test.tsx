import { describe, it, expect, vi } from 'vitest';
import userEvent from '@testing-library/user-event';
import { render, screen } from '@/test/utils';
import { EmailStep } from './email-step';

const { mockSocialButtons } = vi.hoisted(() => ({ mockSocialButtons: vi.fn() }));
vi.mock('../social-auth-buttons', () => ({
  SocialAuthButtons: (props: Record<string, unknown>) => {
    mockSocialButtons(props);
    return null;
  },
}));

function renderStep(returnTo?: string): void {
  render(
    <EmailStep
      email=""
      formError={null}
      returnTo={returnTo}
      onEmailChange={vi.fn()}
      onContinue={vi.fn()}
      onCreateAccount={vi.fn()}
    />
  );
}

describe('EmailStep — retired login notice', () => {
  it('shows the notice instead of the error line, and the create-account button opens signup', async () => {
    const onCreateAccount = vi.fn();
    render(
      <EmailStep
        email=""
        formError="Something broke"
        notice="retired_login"
        onEmailChange={vi.fn()}
        onContinue={vi.fn()}
        onCreateAccount={onCreateAccount}
      />
    );

    expect(screen.getByRole('status')).toHaveTextContent('That login has stopped working');
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Create an account' }));
    expect(onCreateAccount).toHaveBeenCalledTimes(1);
  });

  it('shows the error line and no notice when there is no notice', () => {
    render(
      <EmailStep
        email=""
        formError="Something broke"
        onEmailChange={vi.fn()}
        onContinue={vi.fn()}
        onCreateAccount={vi.fn()}
      />
    );

    expect(screen.getByRole('alert')).toHaveTextContent('Something broke');
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
  });
});

describe('EmailStep', () => {
  it('shows the legal consent line', () => {
    renderStep();
    expect(screen.getByRole('link', { name: /Terms & Conditions/ })).toHaveAttribute(
      'href',
      '/terms-client'
    );
    expect(screen.getByRole('link', { name: /Privacy Policy/ })).toHaveAttribute(
      'href',
      '/privacy'
    );
  });

  it('hands the returnTo to the social buttons (BAL-689)', () => {
    renderStep('/onboarding/invite/abc');
    expect(mockSocialButtons).toHaveBeenCalledWith({ returnTo: '/onboarding/invite/abc' });
  });

  it('keeps the create-account prompt', () => {
    renderStep();
    expect(screen.getByRole('button', { name: 'Create one' })).toBeInTheDocument();
  });
});
