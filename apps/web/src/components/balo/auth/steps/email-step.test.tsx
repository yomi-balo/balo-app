import { describe, it, expect, vi } from 'vitest';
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
