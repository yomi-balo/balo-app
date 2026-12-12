import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@/test/utils';
import userEvent from '@testing-library/user-event';
import { toast } from 'sonner';
import * as Sentry from '@sentry/nextjs';
import { track, ONBOARDING_EVENTS } from '@/lib/analytics';
import { HELP_SUPPORT_EMAIL } from '@/lib/help/support';
import {
  rememberPendingHomeProject,
  hasPendingHomeProject,
} from '@/lib/marketing/pending-home-project';
import { AgencySetupStep } from './agency-setup-step';

const mockPush = vi.fn();
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: mockPush }),
}));

const { mockResolve, mockSetUp, mockCompleteOnboarding, mockLogout } = vi.hoisted(() => ({
  mockResolve: vi.fn(),
  mockSetUp: vi.fn(),
  mockCompleteOnboarding: vi.fn(),
  mockLogout: vi.fn(),
}));
vi.mock('@/lib/auth/actions/resolve-agency-setup', () => ({
  resolveAgencySetupAction: mockResolve,
}));
vi.mock('@/lib/auth/actions/set-up-agency-and-complete', () => ({
  setUpAgencyAndCompleteAction: mockSetUp,
}));
vi.mock('@/lib/auth/actions/complete-onboarding', () => ({
  completeOnboardingAction: mockCompleteOnboarding,
}));
vi.mock('@/components/layout/use-logout', () => ({ useLogout: () => mockLogout }));
vi.mock('sonner', () => ({ toast: { error: vi.fn(), success: vi.fn() } }));
vi.mock('@sentry/nextjs', () => ({ captureException: vi.fn() }));

const PROVISION = {
  kind: 'provision',
  agencyName: 'Cloudline Partners',
  domain: 'cloudlinepartners.com',
} as const;
const JOIN = {
  kind: 'join',
  agencyName: 'Cloudline Partners',
  memberCount: 6,
} as const;

function renderStep(overrides: Partial<React.ComponentProps<typeof AgencySetupStep>> = {}): {
  onBack: ReturnType<typeof vi.fn>;
} {
  const onBack = vi.fn();
  render(
    <AgencySetupStep stepNumber={5} timezone="Australia/Sydney" onBack={onBack} {...overrides} />
  );
  return { onBack };
}

beforeEach(() => {
  vi.clearAllMocks();
  mockResolve.mockResolvedValue(PROVISION);
  mockSetUp.mockResolvedValue({
    success: true,
    outcome: 'provision',
    agencyName: 'Cloudline Partners',
    redirectTo: '/dashboard',
  });
  mockCompleteOnboarding.mockResolvedValue({
    success: true,
    data: { redirectTo: '/expert/apply' },
  });
  sessionStorage.clear();
  localStorage.clear();
});

describe('AgencySetupStep', () => {
  describe('loading', () => {
    it('shows a status while the preview resolves, and tracks the step view', async () => {
      let resolve: (value: unknown) => void = () => undefined;
      mockResolve.mockReturnValue(new Promise((r) => (resolve = r)));
      renderStep();

      expect(screen.getByRole('status')).toHaveTextContent(/checking your work email/i);
      expect(track).toHaveBeenCalledWith(ONBOARDING_EVENTS.STEP_VIEWED, {
        step: 'agency_setup',
        step_number: 5,
      });

      resolve(PROVISION);
      expect(
        await screen.findByRole('heading', { name: 'Set up Cloudline Partners on Balo' })
      ).toBeVisible();
    });
  });

  describe('provision', () => {
    it('summarises the agency, the domain, the owner role and no expert profile', async () => {
      renderStep();

      expect(
        await screen.findByRole('heading', { level: 1, name: 'Set up Cloudline Partners on Balo' })
      ).toBeVisible();
      expect(screen.getByText('cloudlinepartners.com', { selector: 'dd' })).toBeVisible();
      expect(screen.getByText('Owner')).toBeVisible();
      expect(screen.getByText("None — you won't consult")).toBeVisible();
      expect(screen.getByText(/what happens next/i)).toBeVisible();
      expect(
        screen.getByText(/add the bank details Balo pays Cloudline Partners into/i)
      ).toBeVisible();
    });

    it('confirms: writes, tracks the step and completion, toasts and goes to the dashboard', async () => {
      rememberPendingHomeProject();
      const user = userEvent.setup();
      renderStep();

      await user.click(await screen.findByRole('button', { name: 'Set up Cloudline Partners' }));

      await waitFor(() => expect(mockPush).toHaveBeenCalledWith('/dashboard'));
      expect(mockSetUp).toHaveBeenCalledTimes(1);
      expect(track).toHaveBeenCalledWith(ONBOARDING_EVENTS.STEP_COMPLETED, {
        step: 'agency_setup',
        step_number: 5,
        value: 'provision',
      });
      expect(track).toHaveBeenCalledWith(ONBOARDING_EVENTS.COMPLETED, {
        intent: 'agency_admin',
        timezone: 'Australia/Sydney',
      });
      expect(toast.success).toHaveBeenCalledWith('Cloudline Partners is ready');
      expect(hasPendingHomeProject()).toBe(false);
    });

    it('locks the actions and shows the busy label while writing', async () => {
      let resolve: (value: unknown) => void = () => undefined;
      mockSetUp.mockReturnValue(new Promise((r) => (resolve = r)));
      const user = userEvent.setup();
      renderStep();

      await user.click(await screen.findByRole('button', { name: 'Set up Cloudline Partners' }));

      expect(await screen.findByRole('button', { name: /setting up/i })).toBeDisabled();
      expect(screen.getByRole('button', { name: /back/i })).toBeDisabled();

      resolve({ success: true, outcome: 'provision', agencyName: 'X', redirectTo: '/dashboard' });
      await waitFor(() => expect(mockPush).toHaveBeenCalled());
    });

    it('submits once on a double click', async () => {
      const user = userEvent.setup();
      renderStep();

      await user.dblClick(await screen.findByRole('button', { name: 'Set up Cloudline Partners' }));

      await waitFor(() => expect(mockPush).toHaveBeenCalledTimes(1));
      expect(mockSetUp).toHaveBeenCalledTimes(1);
    });

    it('a write error shows inline copy and a toast, changes nothing, and allows a retry', async () => {
      mockSetUp.mockResolvedValueOnce({ success: false, error: 'Please try again.' });
      const user = userEvent.setup();
      renderStep();

      await user.click(await screen.findByRole('button', { name: 'Set up Cloudline Partners' }));

      expect(await screen.findByRole('alert')).toHaveTextContent(
        "We couldn't set up Cloudline Partners just now. Please try again."
      );
      expect(toast.error).toHaveBeenCalledWith('Please try again.');
      expect(mockPush).not.toHaveBeenCalled();
      expect(track).not.toHaveBeenCalledWith(ONBOARDING_EVENTS.COMPLETED, expect.anything());

      await user.click(screen.getByRole('button', { name: 'Set up Cloudline Partners' }));
      await waitFor(() => expect(mockPush).toHaveBeenCalledWith('/dashboard'));
    });

    it('a thrown action is reported, shown inline and retryable', async () => {
      mockSetUp.mockRejectedValueOnce(new Error('network'));
      const user = userEvent.setup();
      renderStep();

      await user.click(await screen.findByRole('button', { name: 'Set up Cloudline Partners' }));

      expect(await screen.findByRole('alert')).toBeVisible();
      expect(Sentry.captureException).toHaveBeenCalled();
      expect(mockPush).not.toHaveBeenCalled();
    });

    it('Back calls onBack', async () => {
      const user = userEvent.setup();
      const { onBack } = renderStep();

      await user.click(await screen.findByRole('button', { name: /back/i }));

      expect(onBack).toHaveBeenCalledTimes(1);
    });
  });

  describe('join', () => {
    beforeEach(() => {
      mockResolve.mockResolvedValue(JOIN);
    });

    it("names the agency's team with a possessive and counts colleagues", async () => {
      renderStep();

      expect(
        await screen.findByRole('heading', { name: "You're joining Cloudline Partners" })
      ).toBeVisible();
      expect(screen.getByText(/part of Cloudline Partners' team on Balo/)).toBeVisible();
      expect(screen.getByText(/6 colleagues are already here/)).toBeVisible();
    });

    it('names the agency, not a person, in the admin note', async () => {
      renderStep();

      expect(
        await screen.findByText(/An owner or admin at Cloudline Partners can make you an admin/)
      ).toBeVisible();
    });

    it('says "1 colleague" for one, and nothing for none', async () => {
      mockResolve.mockResolvedValue({ ...JOIN, memberCount: 1 });
      const { unmount } = render(
        <AgencySetupStep stepNumber={5} onBack={vi.fn()} />
      ) as unknown as { unmount: () => void };
      expect(await screen.findByText(/1 colleague is already here/)).toBeVisible();
      unmount();

      mockResolve.mockResolvedValue({ ...JOIN, memberCount: 0 });
      render(<AgencySetupStep stepNumber={5} onBack={vi.fn()} />);
      await screen.findByRole('heading', { name: /you're joining/i });
      expect(screen.queryByText(/already here/)).not.toBeInTheDocument();
    });

    it('Continue writes and tracks the join outcome', async () => {
      mockSetUp.mockResolvedValue({
        success: true,
        outcome: 'join',
        agencyName: 'Cloudline Partners',
        redirectTo: '/dashboard',
      });
      const user = userEvent.setup();
      renderStep();

      await user.click(await screen.findByRole('button', { name: 'Continue' }));

      await waitFor(() => expect(mockPush).toHaveBeenCalledWith('/dashboard'));
      expect(track).toHaveBeenCalledWith(ONBOARDING_EVENTS.STEP_COMPLETED, {
        step: 'agency_setup',
        step_number: 5,
        value: 'join',
      });
      expect(toast.success).toHaveBeenCalledWith("You've joined Cloudline Partners");
    });
  });

  describe('refusals', () => {
    it('personal domain: names the address, signs in again with a work email, offers consulting', async () => {
      mockResolve.mockResolvedValue({
        kind: 'refused',
        reason: 'personal_domain',
        email: 'elena.morris@gmail.com',
        domain: 'gmail.com',
      });
      const user = userEvent.setup();
      renderStep();

      expect(
        await screen.findByRole('heading', { name: 'Use your work email to set up an agency' })
      ).toBeVisible();
      expect(screen.getByText('elena.morris@gmail.com')).toBeVisible();

      await user.click(screen.getByRole('button', { name: 'Sign in with my work email' }));
      expect(mockLogout).toHaveBeenCalledWith({ returnTo: '/onboarding' });
      expect(
        screen.getByRole('button', { name: "I'll consult as an independent expert" })
      ).toBeVisible();
    });

    it('company domain: names the domain and links to support', async () => {
      mockResolve.mockResolvedValue({
        kind: 'refused',
        reason: 'company_domain',
        email: 'jo@acmeretail.com',
        domain: 'acmeretail.com',
      });
      renderStep();

      expect(
        await screen.findByRole('heading', { name: 'acmeretail.com is set up as a client company' })
      ).toBeVisible();
      expect(screen.getByRole('link', { name: 'Contact Balo support' })).toHaveAttribute(
        'href',
        `mailto:${HELP_SUPPORT_EMAIL}`
      );
      expect(
        screen.getByRole('button', { name: "I'll consult as an independent expert" })
      ).toBeVisible();
    });

    it('company domain with no parsable domain still reads sensibly', async () => {
      mockResolve.mockResolvedValue({
        kind: 'refused',
        reason: 'company_domain',
        email: 'jo',
        domain: null,
      });
      renderStep();

      expect(
        await screen.findByRole('heading', {
          name: 'Your email domain is set up as a client company',
        })
      ).toBeVisible();
    });

    it('unverified: asks to confirm, signs in again, and offers no consulting shortcut', async () => {
      mockResolve.mockResolvedValue({
        kind: 'refused',
        reason: 'unverified',
        email: 'elena@cloudlinepartners.com',
        domain: 'cloudlinepartners.com',
      });
      const user = userEvent.setup();
      renderStep();

      expect(
        await screen.findByRole('heading', { name: 'Confirm your email first' })
      ).toBeVisible();
      expect(
        screen.queryByRole('button', { name: "I'll consult as an independent expert" })
      ).not.toBeInTheDocument();

      await user.click(screen.getByRole('button', { name: 'Sign in again' }));
      expect(mockLogout).toHaveBeenCalledWith({ returnTo: '/onboarding' });
    });

    it('"I\'ll consult as an independent expert" completes as an expert and tracks consult', async () => {
      mockResolve.mockResolvedValue({
        kind: 'refused',
        reason: 'personal_domain',
        email: 'elena.morris@gmail.com',
        domain: 'gmail.com',
      });
      const user = userEvent.setup();
      renderStep();

      await user.click(
        await screen.findByRole('button', { name: "I'll consult as an independent expert" })
      );

      await waitFor(() => expect(mockPush).toHaveBeenCalledWith('/expert/apply'));
      expect(mockCompleteOnboarding).toHaveBeenCalledWith('expert');
      expect(track).toHaveBeenCalledWith(ONBOARDING_EVENTS.STEP_COMPLETED, {
        step: 'agency_setup',
        step_number: 5,
        value: 'consult',
      });
      expect(mockSetUp).not.toHaveBeenCalled();
    });

    it('a refusal that arrives on write re-reads the preview and shows it', async () => {
      mockSetUp.mockResolvedValue({ success: false, refusal: 'company_domain' });
      mockResolve.mockResolvedValueOnce(PROVISION).mockResolvedValueOnce({
        kind: 'refused',
        reason: 'company_domain',
        email: 'jo@acmeretail.com',
        domain: 'acmeretail.com',
      });
      const user = userEvent.setup();
      renderStep();

      await user.click(await screen.findByRole('button', { name: 'Set up Cloudline Partners' }));

      expect(
        await screen.findByRole('heading', { name: 'acmeretail.com is set up as a client company' })
      ).toBeVisible();
      expect(mockResolve).toHaveBeenCalledTimes(2);
      expect(mockPush).not.toHaveBeenCalled();
    });
  });

  describe('resolve failure', () => {
    it('shows an error card with Retry, and Retry re-reads', async () => {
      mockResolve.mockResolvedValueOnce({ kind: 'error' });
      const user = userEvent.setup();
      renderStep();

      expect(
        await screen.findByRole('heading', { name: /couldn't check your email just now/i })
      ).toBeVisible();

      await user.click(screen.getByRole('button', { name: 'Retry' }));

      expect(
        await screen.findByRole('heading', { name: 'Set up Cloudline Partners on Balo' })
      ).toBeVisible();
      expect(mockResolve).toHaveBeenCalledTimes(2);
    });

    it('a rejected read is reported and shows the error card', async () => {
      mockResolve.mockRejectedValueOnce(new Error('network'));
      renderStep();

      expect(
        await screen.findByRole('heading', { name: /couldn't check your email just now/i })
      ).toBeVisible();
      expect(Sentry.captureException).toHaveBeenCalled();
    });

    it('Back works from the error card', async () => {
      mockResolve.mockResolvedValueOnce({ kind: 'error' });
      const user = userEvent.setup();
      const { onBack } = renderStep();

      await user.click(await screen.findByRole('button', { name: /back/i }));

      expect(onBack).toHaveBeenCalledTimes(1);
    });
  });
});
