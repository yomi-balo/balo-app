import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@/test/utils';
import userEvent from '@testing-library/user-event';
import { axe } from '@/test/axe';
import { track, AUTH_EVENTS, ONBOARDING_EVENTS, DOMAIN_JOIN_EVENTS } from '@/lib/analytics';
import type { AuthMethodSignal } from '@/lib/auth/auth-method';
import {
  rememberPendingHomeProject,
  hasPendingHomeProject,
} from '@/lib/marketing/pending-home-project';

// ── Mocks ───────────────────────────────────────────────────────

const mockPush = vi.fn();
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: mockPush }),
}));

const {
  mockResolve,
  mockComplete,
  mockJoinMatched,
  mockRequestJoin,
  mockCompleteOnboarding,
  mockJoinInvited,
} = vi.hoisted(() => ({
  mockResolve: vi.fn(),
  mockComplete: vi.fn(),
  mockJoinMatched: vi.fn(),
  mockRequestJoin: vi.fn(),
  mockCompleteOnboarding: vi.fn(),
  mockJoinInvited: vi.fn(),
}));

vi.mock('sonner', () => ({ toast: { success: vi.fn() } }));

// Radix Select needs pointer-capture APIs JSDOM lacks; a native select exercises the step's wiring.
vi.mock('@/components/balo/company/company-country-select', () => ({
  CompanyCountrySelect: ({
    id,
    value,
    onValueChange,
    disabled,
  }: {
    id?: string;
    value: string;
    onValueChange: (code: string) => void;
    disabled?: boolean;
  }) => (
    <select
      id={id}
      value={value}
      disabled={disabled}
      onChange={(event) => onValueChange(event.target.value)}
    >
      <option value="">Select a country</option>
      <option value="AU">Australia</option>
      <option value="GB">United Kingdom</option>
    </select>
  ),
}));

vi.mock('@/lib/auth/actions', () => ({
  resolveOnboardingCompanyAction: mockResolve,
  nameWorkspaceAndCompleteAction: mockComplete,
  joinMatchedCompanyAction: mockJoinMatched,
  requestJoinCompanyAction: mockRequestJoin,
  completeOnboardingAction: mockCompleteOnboarding,
  joinInvitedCompanyAction: mockJoinInvited,
}));

import { CompanyStep } from './company-step';

// ── Helpers ─────────────────────────────────────────────────────

async function chooseCountry(user: ReturnType<typeof userEvent.setup>, code = 'GB'): Promise<void> {
  await user.selectOptions(await screen.findByLabelText(/country/i), code);
}

function renderStep(authMethod: AuthMethodSignal = 'email', returnTo: string | null = null) {
  return render(
    <CompanyStep
      authMethod={authMethod}
      timezone="Europe/London"
      stepNumber={5}
      onBack={vi.fn()}
      resolveReturnTo={() => returnTo}
    />
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  sessionStorage.clear();
  mockComplete.mockResolvedValue({ success: true, data: { redirectTo: '/dashboard' } });
  mockJoinMatched.mockResolvedValue({ success: true, data: { redirectTo: '/dashboard' } });
  mockRequestJoin.mockResolvedValue({ success: true, data: { status: 'pending' } });
  mockCompleteOnboarding.mockResolvedValue({ success: true, data: { redirectTo: '/dashboard' } });
  mockJoinInvited.mockResolvedValue({
    success: true,
    data: { redirectTo: '/dashboard', companyName: 'Northwind' },
  });
});

// ── Tests ───────────────────────────────────────────────────────

describe('CompanyStep', () => {
  it('shows the resolving spinner while the workspace identity resolves', () => {
    mockResolve.mockReturnValue(new Promise(() => {})); // never settles
    renderStep();
    expect(screen.getByText(/setting up your workspace/i)).toBeInTheDocument();
  });

  it('renders the create form prefilled with the email-derived suggestion', async () => {
    mockResolve.mockResolvedValue({ status: 'new', suggestion: 'Acme' });
    renderStep();

    await screen.findByRole('heading', { name: /what is your company name/i });
    expect(screen.getByLabelText(/company name/i)).toHaveValue('Acme');
    expect(screen.getByText(/we suggested this from your email/i)).toBeInTheDocument();
  });

  it('uses the ask copy, not the suggestion claim, when a new domain yields an empty suggestion', async () => {
    mockResolve.mockResolvedValue({ status: 'new', suggestion: '' });
    renderStep();

    await screen.findByRole('heading', { name: /what is your company name/i });
    expect(screen.getByLabelText(/company name/i)).toHaveValue('');
    expect(screen.getByText(/tell us your company or team name/i)).toBeInTheDocument();
    expect(screen.queryByText(/we suggested this from your email/i)).not.toBeInTheDocument();
  });

  it('renders the blocked-domain helper copy and an empty field', async () => {
    mockResolve.mockResolvedValue({ status: 'blocked', suggestion: '' });
    renderStep();

    await screen.findByRole('heading', { name: /what is your company name/i });
    expect(screen.getByLabelText(/company name/i)).toHaveValue('');
    expect(screen.getByText(/tell us your company or team name/i)).toBeInTheDocument();
  });

  it('shows a required error and does not submit when the name is empty', async () => {
    const user = userEvent.setup();
    mockResolve.mockResolvedValue({ status: 'blocked', suggestion: '' });
    renderStep();

    await screen.findByRole('heading', { name: /what is your company name/i });
    await user.click(screen.getByRole('button', { name: /continue/i }));

    expect(await screen.findByText(/enter a name for your workspace/i)).toBeInTheDocument();
    expect(mockComplete).not.toHaveBeenCalled();
  });

  it('requires a country: names the workspace only after one is chosen', async () => {
    const user = userEvent.setup();
    mockResolve.mockResolvedValue({ status: 'new', suggestion: 'Acme' });
    renderStep();

    await screen.findByRole('heading', { name: /what is your company name/i });
    await user.click(screen.getByRole('button', { name: /continue/i }));

    expect(await screen.findByText(/choose your company's country/i)).toBeInTheDocument();
    expect(mockComplete).not.toHaveBeenCalled();
  });

  it('marks the Country label with the same required marker as its sibling fields', async () => {
    mockResolve.mockResolvedValue({ status: 'new', suggestion: 'Acme' });
    renderStep();

    await screen.findByRole('heading', { name: /what is your company name/i });
    const label = screen.getByText('Country', { selector: 'label' });
    expect(label).toHaveTextContent('Country *');
    expect(label.querySelector('[aria-hidden="true"]')).not.toBeNull();
  });

  it('leaves the country empty and required for a non-Australian time zone', async () => {
    mockResolve.mockResolvedValue({ status: 'new', suggestion: 'Acme' });
    renderStep();

    await screen.findByRole('heading', { name: /what is your company name/i });
    expect(screen.getByLabelText(/country/i)).toHaveValue('');
    expect(screen.getByText(/used to work out tax on your invoices/i)).toBeInTheDocument();
  });

  it('preselects Australia from an Australian time zone and submits it', async () => {
    const user = userEvent.setup();
    mockResolve.mockResolvedValue({ status: 'new', suggestion: 'Acme' });
    render(
      <CompanyStep
        authMethod="email"
        timezone="Australia/Sydney"
        stepNumber={5}
        onBack={vi.fn()}
        resolveReturnTo={() => null}
      />
    );

    await screen.findByRole('heading', { name: /what is your company name/i });
    expect(screen.getByLabelText(/country/i)).toHaveValue('AU');
    await user.click(screen.getByRole('button', { name: /continue/i }));

    await waitFor(() => expect(mockComplete).toHaveBeenCalledWith('Acme', 'AU'));
  });

  it('keeps a chosen country when the form is reset by escaping the join interstitial', async () => {
    const user = userEvent.setup();
    mockResolve.mockResolvedValue({
      status: 'matched',
      company: { name: 'Northwind', memberCount: 42, joinMode: 'auto' },
      suggestion: 'Northwind',
    });
    render(
      <CompanyStep
        authMethod="email"
        timezone="Australia/Perth"
        stepNumber={5}
        onBack={vi.fn()}
        resolveReturnTo={() => null}
      />
    );

    await user.click(await screen.findByRole('button', { name: /this isn't my company/i }));

    expect(await screen.findByLabelText(/country/i)).toHaveValue('AU');
  });

  it.each<AuthMethodSignal>(['email', 'oauth_google'])(
    'completes the create branch and fires analytics for auth_method=%s',
    async (authMethod) => {
      const user = userEvent.setup();
      mockResolve.mockResolvedValue({ status: 'new', suggestion: 'Acme' });
      renderStep(authMethod);

      await screen.findByRole('heading', { name: /what is your company name/i });
      await chooseCountry(user);
      await user.click(screen.getByRole('button', { name: /continue/i }));

      await waitFor(() => expect(mockPush).toHaveBeenCalledWith('/dashboard'));
      expect(mockComplete).toHaveBeenCalledWith('Acme', 'GB');
      expect(track).toHaveBeenCalledWith(AUTH_EVENTS.SIGNUP_COMPANY_NAME_CAPTURED, {
        domain_type: 'new',
        prefill_used: true,
        prefill_edited: false,
        auth_method: authMethod,
      });
      expect(track).toHaveBeenCalledWith(
        ONBOARDING_EVENTS.COMPLETED,
        expect.objectContaining({ intent: 'client', timezone: 'Europe/London' })
      );
    }
  );

  // HIGH 3 (BAL-502 FIX round) — the create-branch terminal honours a pending
  // apply-intent, and ordinary (non-applicant) signups are unaffected.
  it('applicant-with-pending-intent: returnTo overrides the create-branch redirect to /expert/apply', async () => {
    const user = userEvent.setup();
    mockResolve.mockResolvedValue({ status: 'new', suggestion: 'Acme' });
    renderStep('email', '/expert/apply');

    await screen.findByRole('heading', { name: /what is your company name/i });
    await chooseCountry(user);
    await user.click(screen.getByRole('button', { name: /continue/i }));

    await waitFor(() => expect(mockPush).toHaveBeenCalledWith('/expert/apply'));
    expect(mockPush).not.toHaveBeenCalledWith('/dashboard');
  });

  it('ordinary signup: with no returnTo, the create branch is unaffected (still /dashboard)', async () => {
    const user = userEvent.setup();
    mockResolve.mockResolvedValue({ status: 'new', suggestion: 'Acme' });
    renderStep('email', null);

    await screen.findByRole('heading', { name: /what is your company name/i });
    await chooseCountry(user);
    await user.click(screen.getByRole('button', { name: /continue/i }));

    await waitFor(() => expect(mockPush).toHaveBeenCalledWith('/dashboard'));
  });

  // D6 — the home-return exclusion is explore-only; the create terminal keeps the
  // home marker return unchanged.
  it('create branch still returns to / with the home marker set (D6 exclusion is explore-only)', async () => {
    const user = userEvent.setup();
    mockResolve.mockResolvedValue({ status: 'new', suggestion: 'Acme' });
    render(
      <CompanyStep
        authMethod="email"
        timezone="Europe/London"
        stepNumber={5}
        onBack={vi.fn()}
        resolveReturnTo={({ includeHome }) => (includeHome ? '/' : null)}
      />
    );

    await screen.findByRole('heading', { name: /what is your company name/i });
    await chooseCountry(user);
    await user.click(screen.getByRole('button', { name: /continue/i }));

    await waitFor(() => expect(mockPush).toHaveBeenCalledWith('/'));
  });

  // resolveReturnTo is a callback so its result can change between mount and the click that
  // pushes (a TTL-backed marker expiring mid-wizard).
  it('resolveReturnTo is evaluated at push time, not captured once at render', async () => {
    const user = userEvent.setup();
    mockResolve.mockResolvedValue({ status: 'new', suggestion: 'Acme' });
    let value: string | null = '/expert/apply';
    render(
      <CompanyStep
        authMethod="email"
        timezone="Europe/London"
        stepNumber={5}
        onBack={vi.fn()}
        resolveReturnTo={() => value}
      />
    );

    await screen.findByRole('heading', { name: /what is your company name/i });
    value = null; // simulates the marker expiring between mount and the click
    await chooseCountry(user);
    await user.click(screen.getByRole('button', { name: /continue/i }));

    await waitFor(() => expect(mockPush).toHaveBeenCalledWith('/dashboard'));
    expect(mockPush).not.toHaveBeenCalledWith('/expert/apply');
  });

  it('marks prefill_edited when the user changes the suggested name', async () => {
    const user = userEvent.setup();
    mockResolve.mockResolvedValue({ status: 'new', suggestion: 'Acme' });
    renderStep();

    const input = await screen.findByLabelText(/company name/i);
    await user.clear(input);
    await user.type(input, 'Acme Corp');
    await chooseCountry(user);
    await user.click(screen.getByRole('button', { name: /continue/i }));

    await waitFor(() => expect(mockComplete).toHaveBeenCalledWith('Acme Corp', 'GB'));
    expect(track).toHaveBeenCalledWith(
      AUTH_EVENTS.SIGNUP_COMPANY_NAME_CAPTURED,
      expect.objectContaining({ prefill_used: true, prefill_edited: true })
    );
  });

  it('reports domain_type blocked with prefill_used false for a blocked domain', async () => {
    const user = userEvent.setup();
    mockResolve.mockResolvedValue({ status: 'blocked', suggestion: '' });
    renderStep();

    const input = await screen.findByLabelText(/company name/i);
    await user.type(input, 'My Team');
    await chooseCountry(user);
    await user.click(screen.getByRole('button', { name: /continue/i }));

    await waitFor(() => expect(mockComplete).toHaveBeenCalledWith('My Team', 'GB'));
    expect(track).toHaveBeenCalledWith(
      AUTH_EVENTS.SIGNUP_COMPANY_NAME_CAPTURED,
      expect.objectContaining({
        domain_type: 'blocked',
        prefill_used: false,
        prefill_edited: false,
      })
    );
  });

  it('shows a retryable error banner when the save fails and keeps the form editable', async () => {
    const user = userEvent.setup();
    mockResolve.mockResolvedValue({ status: 'new', suggestion: 'Acme' });
    mockComplete.mockResolvedValue({
      success: false,
      error: "We couldn't save that just now. Please try again.",
    });
    renderStep();

    await screen.findByRole('heading', { name: /what is your company name/i });
    await chooseCountry(user);
    await user.click(screen.getByRole('button', { name: /continue/i }));

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent(/couldn't save that just now/i);
    // Form stays editable (retryable).
    expect(screen.getByLabelText(/company name/i)).toBeInTheDocument();
    expect(mockPush).not.toHaveBeenCalled();
  });

  describe('JOIN branch (driven via a matched resolve)', () => {
    function matched(joinMode: 'auto' | 'request') {
      return {
        status: 'matched',
        company: { name: 'Northwind', memberCount: 42, joinMode },
        suggestion: 'Northwind',
      };
    }

    it('renders the auto interstitial with the member count and fires INTERSTITIAL_VIEWED', async () => {
      mockResolve.mockResolvedValue(matched('auto'));
      renderStep();

      await screen.findByRole('heading', { name: /join northwind\?/i });
      expect(screen.getByText(/42 teammates already on balo/i)).toBeInTheDocument();
      expect(screen.queryByLabelText(/country/i)).not.toBeInTheDocument();
      // Fired from an effect, which can flush after the heading is already in the DOM.
      await waitFor(() =>
        expect(track).toHaveBeenCalledWith(DOMAIN_JOIN_EVENTS.INTERSTITIAL_VIEWED, {
          mode: 'auto',
          party_type: 'company',
        })
      );
    });

    it('auto-joins on the primary action and fires the completion analytics', async () => {
      const user = userEvent.setup();
      mockResolve.mockResolvedValue(matched('auto'));
      renderStep('oauth_google');

      await screen.findByRole('heading', { name: /join northwind\?/i });
      await user.click(screen.getByRole('button', { name: /^join northwind$/i }));

      await waitFor(() => expect(mockPush).toHaveBeenCalledWith('/dashboard'));
      expect(mockJoinMatched).toHaveBeenCalledOnce();
      expect(track).toHaveBeenCalledWith(DOMAIN_JOIN_EVENTS.INTERSTITIAL_CONTINUED, {
        mode: 'auto',
        party_type: 'company',
      });
      expect(track).toHaveBeenCalledWith(AUTH_EVENTS.SIGNUP_COMPANY_JOINED, {
        party_type: 'company',
        auth_method: 'oauth_google',
      });
      expect(track).toHaveBeenCalledWith(
        ONBOARDING_EVENTS.COMPLETED,
        expect.objectContaining({ intent: 'client', timezone: 'Europe/London' })
      );
    });

    // D6 — the home-return exclusion is explore-only; the auto-join terminal keeps
    // the home marker return unchanged.
    it('auto-join branch still returns to / with the home marker set (D6 exclusion is explore-only)', async () => {
      const user = userEvent.setup();
      mockResolve.mockResolvedValue(matched('auto'));
      render(
        <CompanyStep
          authMethod="email"
          timezone="Europe/London"
          stepNumber={5}
          onBack={vi.fn()}
          resolveReturnTo={({ includeHome }) => (includeHome ? '/' : null)}
        />
      );

      await screen.findByRole('heading', { name: /join northwind\?/i });
      await user.click(screen.getByRole('button', { name: /^join northwind$/i }));

      await waitFor(() => expect(mockPush).toHaveBeenCalledWith('/'));
    });

    it('shows an inline banner and does not navigate when the auto-join write fails', async () => {
      const user = userEvent.setup();
      mockResolve.mockResolvedValue(matched('auto'));
      mockJoinMatched.mockResolvedValue({
        success: false,
        error: "We couldn't add you to that workspace just now. Please try again.",
      });
      renderStep();

      await screen.findByRole('heading', { name: /join northwind\?/i });
      await user.click(screen.getByRole('button', { name: /^join northwind$/i }));

      const alert = await screen.findByRole('alert');
      expect(alert).toHaveTextContent(/couldn't add you to that workspace/i);
      expect(mockPush).not.toHaveBeenCalled();
    });

    it('files a request and transitions to the pending screen in request mode', async () => {
      const user = userEvent.setup();
      mockResolve.mockResolvedValue(matched('request'));
      renderStep();

      await screen.findByRole('heading', { name: /join northwind\?/i });
      expect(screen.getByText(/an admin will review your request/i)).toBeInTheDocument();
      await user.click(screen.getByRole('button', { name: /request to join northwind/i }));

      expect(
        await screen.findByRole('heading', { name: /request sent to northwind/i })
      ).toBeInTheDocument();
      expect(mockRequestJoin).toHaveBeenCalledOnce();
      expect(track).toHaveBeenCalledWith(DOMAIN_JOIN_EVENTS.INTERSTITIAL_CONTINUED, {
        mode: 'request',
        party_type: 'company',
      });
      expect(mockPush).not.toHaveBeenCalled();
    });

    // D6 — "Explore Balo while you wait" is EXCLUDED from the home return: it keeps its
    // pre-BAL-582 destination (redirectTo, here /dashboard) and drops the marker so a
    // later visit to `/` doesn't auto-open the panel.
    it('explore ignores the home marker: goes to /dashboard and removes the marker', async () => {
      const user = userEvent.setup();
      rememberPendingHomeProject();
      mockResolve.mockResolvedValue(matched('request'));
      render(
        <CompanyStep
          authMethod="email"
          timezone="Europe/London"
          stepNumber={5}
          onBack={vi.fn()}
          resolveReturnTo={({ includeHome }) => (includeHome ? '/' : null)}
        />
      );

      await screen.findByRole('heading', { name: /join northwind\?/i });
      await user.click(screen.getByRole('button', { name: /request to join northwind/i }));
      await screen.findByRole('heading', { name: /request sent to northwind/i });

      await user.click(screen.getByRole('button', { name: /explore balo while you wait/i }));

      await waitFor(() => expect(mockPush).toHaveBeenCalledWith('/dashboard'));
      expect(mockPush).not.toHaveBeenCalledWith('/');
      expect(hasPendingHomeProject()).toBe(false);
    });

    it('explore still honours the pending apply-intent override (unaffected by D6)', async () => {
      const user = userEvent.setup();
      mockResolve.mockResolvedValue(matched('request'));
      render(
        <CompanyStep
          authMethod="email"
          timezone="Europe/London"
          stepNumber={5}
          onBack={vi.fn()}
          resolveReturnTo={() => '/expert/apply'}
        />
      );

      await screen.findByRole('heading', { name: /join northwind\?/i });
      await user.click(screen.getByRole('button', { name: /request to join northwind/i }));
      await screen.findByRole('heading', { name: /request sent to northwind/i });

      await user.click(screen.getByRole('button', { name: /explore balo while you wait/i }));

      await waitFor(() => expect(mockPush).toHaveBeenCalledWith('/expert/apply'));
    });

    it('shows an inline banner and stays on the interstitial when the request write fails', async () => {
      const user = userEvent.setup();
      mockResolve.mockResolvedValue(matched('request'));
      mockRequestJoin.mockResolvedValue({
        success: false,
        error: "We couldn't send your request just now. Nothing was changed — please try again.",
      });
      renderStep();

      await screen.findByRole('heading', { name: /join northwind\?/i });
      await user.click(screen.getByRole('button', { name: /request to join northwind/i }));

      const alert = await screen.findByRole('alert');
      expect(alert).toHaveTextContent(/nothing was changed/i);
      expect(
        screen.queryByRole('heading', { name: /request sent to northwind/i })
      ).not.toBeInTheDocument();
    });

    it('escaping a match that carries no suggestion shows the ask copy under an empty field', async () => {
      const user = userEvent.setup();
      mockResolve.mockResolvedValue({ ...matched('auto'), suggestion: '' });
      renderStep();

      await screen.findByRole('heading', { name: /join northwind\?/i });
      await user.click(screen.getByRole('button', { name: /this isn't my company/i }));

      await screen.findByRole('heading', { name: /what is your company name/i });
      expect(screen.getByLabelText(/company name/i)).toHaveValue('');
      expect(screen.getByText(/tell us your company or team name/i)).toBeInTheDocument();
      expect(screen.queryByText(/we suggested this from your email/i)).not.toBeInTheDocument();
    });

    it('escapes to a create form prefilled with the matched suggestion and fires OPTED_OUT', async () => {
      const user = userEvent.setup();
      mockResolve.mockResolvedValue(matched('auto'));
      renderStep();

      await screen.findByRole('heading', { name: /join northwind\?/i });
      await user.click(screen.getByRole('button', { name: /this isn't my company/i }));

      expect(
        await screen.findByRole('heading', { name: /what is your company name/i })
      ).toBeInTheDocument();
      expect(screen.getByLabelText(/company name/i)).toHaveValue('Northwind');
      expect(screen.getByText(/we suggested this from your email/i)).toBeInTheDocument();
      expect(track).toHaveBeenCalledWith(DOMAIN_JOIN_EVENTS.INTERSTITIAL_OPTED_OUT, {
        mode: 'auto',
        party_type: 'company',
      });
    });
  });

  describe('INVITED branch (driven via an invited resolve)', () => {
    const invited = {
      status: 'invited',
      suggestion: 'Northwind',
      invite: {
        inviteId: '0b8f6c52-6f0d-4a8e-9a43-7a2f3f6f0c11',
        companyName: 'Northwind',
        inviterName: 'Priya Shah',
        teammateCount: 4,
        expiresAt: new Date(Date.now() + 5 * 24 * 60 * 60 * 1000).toISOString(),
      },
    };

    it('renders the invited card, not the domain-match or create screens', async () => {
      mockResolve.mockResolvedValue(invited);
      renderStep();

      expect(await screen.findByRole('heading', { name: 'Join Northwind?' })).toBeInTheDocument();
      expect(screen.getByText(/with 4 teammates already on Balo/)).toBeInTheDocument();
      expect(screen.queryByText(/your email domain is managed by/i)).not.toBeInTheDocument();
      expect(screen.queryByLabelText(/company name/i)).not.toBeInTheDocument();
      expect(track).not.toHaveBeenCalledWith(
        DOMAIN_JOIN_EVENTS.INTERSTITIAL_VIEWED,
        expect.anything()
      );
    });

    it('joins through the invited action and completes onboarding', async () => {
      const user = userEvent.setup();
      mockResolve.mockResolvedValue(invited);
      renderStep();

      await user.click(await screen.findByRole('button', { name: 'Join Northwind' }));

      await waitFor(() => expect(mockPush).toHaveBeenCalledWith('/dashboard'));
      expect(mockJoinInvited).toHaveBeenCalledWith(invited.invite.inviteId);
      expect(track).toHaveBeenCalledWith(AUTH_EVENTS.SIGNUP_COMPANY_JOINED, {
        party_type: 'company',
        auth_method: 'email',
      });
    });

    it('"Not now" carries on to the create form, prefilled, without an opt-out event', async () => {
      const user = userEvent.setup();
      mockResolve.mockResolvedValue(invited);
      renderStep();

      await user.click(await screen.findByRole('button', { name: 'Not now' }));

      expect(
        await screen.findByRole('heading', { name: /what is your company name/i })
      ).toBeInTheDocument();
      expect(screen.getByLabelText(/company name/i)).toHaveValue('Northwind');
      expect(mockJoinInvited).not.toHaveBeenCalled();
      expect(track).not.toHaveBeenCalledWith(
        DOMAIN_JOIN_EVENTS.INTERSTITIAL_OPTED_OUT,
        expect.anything()
      );
    });
  });

  it('fails open to an empty create form when the resolve RPC rejects', async () => {
    mockResolve.mockRejectedValue(new Error('rpc down'));
    renderStep();

    await screen.findByRole('heading', { name: /what is your company name/i });
    expect(screen.getByLabelText(/company name/i)).toHaveValue('');
    expect(screen.getByText(/tell us your company or team name/i)).toBeInTheDocument();
    expect(screen.queryByText(/we suggested this from your email/i)).not.toBeInTheDocument();
  });

  it('has no accessibility violations in the create state', async () => {
    mockResolve.mockResolvedValue({ status: 'new', suggestion: 'Acme' });
    const { container } = renderStep();

    await screen.findByRole('heading', { name: /what is your company name/i });
    expect(await axe(container)).toHaveNoViolations();
  });
});
