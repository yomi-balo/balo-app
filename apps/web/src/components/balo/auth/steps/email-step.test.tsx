import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@/test/utils';
import { EmailStep } from './email-step';

vi.mock('../social-auth-buttons', () => ({ SocialAuthButtons: () => null }));

function renderStep(): void {
  render(
    <EmailStep
      email=""
      formError={null}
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

  it('keeps the create-account prompt', () => {
    renderStep();
    expect(screen.getByRole('button', { name: 'Create one' })).toBeInTheDocument();
  });
});
