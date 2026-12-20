import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor } from '@/test/utils';
import userEvent from '@testing-library/user-event';

// ── Mocks ───────────────────────────────────────────────────────

const mockReplace = vi.fn();
const mockPush = vi.fn();
// BAL-361: mutable so tests can simulate a gate-forced arrival (?forced=1&from=…).
let mockSearchParams = new URLSearchParams();
vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace: mockReplace, push: mockPush }),
  useSearchParams: () => mockSearchParams,
}));

vi.mock('@/lib/auth/actions/update-timezone', () => ({
  updateTimezoneAction: vi.fn().mockResolvedValue({ success: true }),
}));

// Intent step imports completeOnboardingAction from the individual module.
const { mockCompleteOnboarding } = vi.hoisted(() => ({
  mockCompleteOnboarding: vi
    .fn()
    .mockResolvedValue({ success: true, data: { redirectTo: '/expert/apply' } }),
}));
vi.mock('@/lib/auth/actions/complete-onboarding', () => ({
  completeOnboardingAction: mockCompleteOnboarding,
}));

// The agency set-up step imports its two actions from their own modules.
const { mockResolveAgencySetup, mockSetUpAgency } = vi.hoisted(() => ({
  mockResolveAgencySetup: vi.fn(),
  mockSetUpAgency: vi.fn(),
}));
vi.mock('@/lib/auth/actions/resolve-agency-setup', () => ({
  resolveAgencySetupAction: mockResolveAgencySetup,
}));
vi.mock('@/lib/auth/actions/set-up-agency-and-complete', () => ({
  setUpAgencyAndCompleteAction: mockSetUpAgency,
}));

// Name step + company step import their actions from the barrel.
const { mockUpdateName, mockResolveCompany, mockNameWorkspace, mockRequestJoin } = vi.hoisted(
  () => ({
    mockUpdateName: vi.fn().mockResolvedValue({ success: true }),
    mockRequestJoin: vi.fn().mockResolvedValue({ success: true, data: { status: 'pending' } }),
    mockResolveCompany: vi.fn().mockResolvedValue({ status: 'new', suggestion: 'Acme' }),
    mockNameWorkspace: vi
      .fn()
      .mockResolvedValue({ success: true, data: { redirectTo: '/dashboard' } }),
  })
);
vi.mock('@/lib/auth/actions', () => ({
  updateNameAction: mockUpdateName,
  resolveOnboardingCompanyAction: mockResolveCompany,
  nameWorkspaceAndCompleteAction: mockNameWorkspace,
  requestJoinCompanyAction: mockRequestJoin,
  completeOnboardingAction: mockCompleteOnboarding,
  joinMatchedCompanyAction: vi.fn(),
}));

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

// Stub motion to render plain divs — avoids animation timing issues in tests
const MOTION_PROPS = new Set([
  'initial',
  'animate',
  'exit',
  'variants',
  'transition',
  'whileHover',
  'whileTap',
  'custom',
  'layout',
]);

vi.mock('motion/react', async () => {
  const React = await import('react');
  return {
    motion: new Proxy(
      {},
      {
        get: (_target: unknown, prop: string) => {
          const Component = React.forwardRef(function MotionStub(
            props: Record<string, unknown>,
            ref: React.Ref<unknown>
          ) {
            const filtered: Record<string, unknown> = {};
            for (const [key, value] of Object.entries(props)) {
              if (!MOTION_PROPS.has(key)) filtered[key] = value;
            }
            return React.createElement(prop, { ...filtered, ref });
          });
          return Component;
        },
      }
    ),
    AnimatePresence: ({ children }: { children: React.ReactNode }) => children,
  };
});

import { OnboardingWizard } from './onboarding-wizard';
import { track, ONBOARDING_EVENTS } from '@/lib/analytics';
import { rememberPendingHomeProject } from '@/lib/marketing/pending-home-project';

// ── Helpers ─────────────────────────────────────────────────────

// Standard flow (firstName provided): Welcome → Timezone → Intent → Company.
async function advanceToIntent(user: ReturnType<typeof userEvent.setup>): Promise<void> {
  await user.click(screen.getByRole('button', { name: /get started/i })); // Welcome → Timezone
  await user.click(screen.getByRole('button', { name: /^continue$/i })); // Timezone → Intent
  await screen.findByRole('heading', { name: /what brings you to balo/i });
}

// The Company step requires a country; under TZ=UTC nothing is preselected.
async function chooseCountry(user: ReturnType<typeof userEvent.setup>, code = 'GB'): Promise<void> {
  await user.selectOptions(await screen.findByLabelText(/country/i), code);
}

// Picks "Become an Expert" and answers the consulting question "Yes", which completes as an expert.
async function consultAsExpert(user: ReturnType<typeof userEvent.setup>): Promise<void> {
  await user.click(screen.getByRole('button', { name: /become an expert/i }));
  await user.click(await screen.findByRole('button', { name: /yes, i'll consult/i }));
}

// Picks "Become an Expert" and answers "No, I'll manage my team", which opens the agency set-up.
async function manageATeam(user: ReturnType<typeof userEvent.setup>): Promise<void> {
  await user.click(screen.getByRole('button', { name: /become an expert/i }));
  await user.click(await screen.findByRole('button', { name: /no, i'll manage my team/i }));
}

// ── Tests ───────────────────────────────────────────────────────

describe('OnboardingWizard', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockResolveAgencySetup.mockResolvedValue({
      kind: 'provision',
      agencyName: 'Cloudline Partners',
      domain: 'cloudlinepartners.com',
    });
    mockSetUpAgency.mockResolvedValue({
      success: true,
      outcome: 'provision',
      agencyName: 'Cloudline Partners',
      redirectTo: '/dashboard',
    });
    mockSearchParams = new URLSearchParams();
    sessionStorage.clear();
    localStorage.clear();
    globalThis.history.replaceState(null, '', '/');
  });

  it('renders Step 1 (welcome) by default when firstName is provided', () => {
    render(<OnboardingWizard firstName="Sarah" />);
    expect(screen.getByText(/Welcome to Balo, Sarah!/i)).toBeInTheDocument();
  });

  it('renders Step 1 (name) when firstName is null', () => {
    render(<OnboardingWizard firstName={null} />);
    expect(screen.getByText(/What should we call you\?/i)).toBeInTheDocument();
  });

  it('advances to Step 2 when "Get Started" is clicked', async () => {
    const user = userEvent.setup();
    render(<OnboardingWizard firstName="Sarah" />);

    await user.click(screen.getByRole('button', { name: /get started/i }));
    expect(screen.getByText(/Set Your Timezone/i)).toBeInTheDocument();
  });

  it('goes back to Step 1 from Step 2 when "Back" is clicked', async () => {
    const user = userEvent.setup();
    render(<OnboardingWizard firstName="Sarah" />);

    await user.click(screen.getByRole('button', { name: /get started/i }));
    expect(screen.getByText(/Set Your Timezone/i)).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /back/i }));
    expect(screen.getByText(/Welcome to Balo, Sarah!/i)).toBeInTheDocument();
  });

  it('renders progress dots with base+1 steps (4) for the standard flow', () => {
    render(<OnboardingWizard firstName="Sarah" />);
    const progressbar = screen.getByRole('progressbar');
    expect(progressbar).toHaveAttribute('aria-valuenow', '1');
    expect(progressbar).toHaveAttribute('aria-valuemax', '4');
  });

  it('renders progress dots with base+1 steps (5) when firstName is null', () => {
    render(<OnboardingWizard firstName={null} />);
    const progressbar = screen.getByRole('progressbar');
    expect(progressbar).toHaveAttribute('aria-valuenow', '1');
    expect(progressbar).toHaveAttribute('aria-valuemax', '5');
  });

  it('client path advances from Intent to the Company step, then completes there', async () => {
    const user = userEvent.setup();
    render(<OnboardingWizard firstName="Sarah" authMethod="email" />);

    await advanceToIntent(user);

    // Selecting "Find an Expert" (client) advances — it does NOT complete onboarding.
    await user.click(screen.getByRole('button', { name: /find an expert/i }));
    expect(
      await screen.findByRole('heading', { name: /what is your company name/i })
    ).toBeInTheDocument();
    expect(mockCompleteOnboarding).not.toHaveBeenCalled();

    // The Company step is the client terminal — completing it renames + redirects.
    await chooseCountry(user);
    await user.click(screen.getByRole('button', { name: /^continue$/i }));
    await waitFor(() => expect(mockNameWorkspace).toHaveBeenCalledWith('Acme', 'GB'));
    await waitFor(() => expect(mockPush).toHaveBeenCalledWith('/dashboard'));
  });

  it('expert path asks the consulting question after Intent; "Yes" completes and never reaches the Company step', async () => {
    const user = userEvent.setup();
    render(<OnboardingWizard firstName="Sarah" authMethod="oauth_google" />);

    await advanceToIntent(user);

    await user.click(screen.getByRole('button', { name: /become an expert/i }));
    expect(
      await screen.findByRole('heading', { name: /will you take on client work yourself/i })
    ).toBeInTheDocument();
    // Picking the expert intent advances; it does not complete onboarding by itself.
    expect(mockCompleteOnboarding).not.toHaveBeenCalled();

    await user.click(screen.getByRole('button', { name: /yes, i'll consult/i }));
    await waitFor(() => expect(mockCompleteOnboarding).toHaveBeenCalledWith('expert'));
    await waitFor(() => expect(mockPush).toHaveBeenCalledWith('/expert/apply'));
    expect(mockNameWorkspace).not.toHaveBeenCalled();
    expect(
      screen.queryByRole('heading', { name: /what is your company name/i })
    ).not.toBeInTheDocument();
  });

  describe('BAL-699 — the consulting question and agency set-up', () => {
    it('"No" opens the agency set-up and completes there as an agency admin, never via the expert action', async () => {
      const user = userEvent.setup();
      render(<OnboardingWizard firstName="Sarah" authMethod="email" />);

      await advanceToIntent(user);
      await manageATeam(user);

      expect(
        await screen.findByRole('heading', { name: 'Set up Cloudline Partners on Balo' })
      ).toBeInTheDocument();
      expect(mockCompleteOnboarding).not.toHaveBeenCalled();

      await user.click(screen.getByRole('button', { name: 'Set up Cloudline Partners' }));

      await waitFor(() => expect(mockPush).toHaveBeenCalledWith('/dashboard'));
      expect(mockSetUpAgency).toHaveBeenCalledTimes(1);
      expect(track).toHaveBeenCalledWith(ONBOARDING_EVENTS.COMPLETED, {
        intent: 'agency_admin',
        timezone: expect.any(String),
      });
      expect(mockCompleteOnboarding).not.toHaveBeenCalled();
    });

    it('derives the step count from the branch: 4 (client) becomes 5 once the expert branch is picked', async () => {
      const user = userEvent.setup();
      render(<OnboardingWizard firstName="Sarah" />);
      expect(screen.getByRole('progressbar')).toHaveAttribute('aria-valuemax', '4');

      await advanceToIntent(user);
      expect(screen.getByRole('progressbar')).toHaveAttribute('aria-valuemax', '4');

      await user.click(screen.getByRole('button', { name: /become an expert/i }));
      await screen.findByRole('heading', { name: /will you take on client work yourself/i });

      const progressbar = screen.getByRole('progressbar');
      expect(progressbar).toHaveAttribute('aria-valuemax', '5');
      expect(progressbar).toHaveAttribute('aria-valuenow', '4');
    });

    it('with a name step the expert branch is 6 steps and the set-up is step 6', async () => {
      const user = userEvent.setup();
      render(<OnboardingWizard firstName={null} />);

      await user.type(screen.getByLabelText(/first name/i), 'Elena');
      await user.type(screen.getByLabelText(/last name/i), 'Morris');
      await user.click(screen.getByRole('button', { name: /continue/i }));
      await user.click(await screen.findByRole('button', { name: /get started/i }));
      await user.click(await screen.findByRole('button', { name: /^continue$/i }));
      await screen.findByRole('heading', { name: /what brings you to balo/i });
      await manageATeam(user);
      await screen.findByRole('heading', { name: 'Set up Cloudline Partners on Balo' });

      const progressbar = screen.getByRole('progressbar');
      expect(progressbar).toHaveAttribute('aria-valuemax', '6');
      expect(progressbar).toHaveAttribute('aria-valuenow', '6');
    });

    it('writes the step and the branch to the URL when it moves on, so a reload lands there', async () => {
      const user = userEvent.setup();
      render(<OnboardingWizard firstName="Sarah" />);

      await advanceToIntent(user);
      await user.click(screen.getByRole('button', { name: /become an expert/i }));

      await waitFor(() =>
        expect(mockReplace).toHaveBeenLastCalledWith('/onboarding?step=4&branch=expert', {
          scroll: false,
        })
      );
    });

    it('a reload at ?step=5&branch=expert renders the agency set-up', async () => {
      mockSearchParams = new URLSearchParams('step=5&branch=expert');
      render(<OnboardingWizard firstName="Sarah" />);

      expect(
        await screen.findByRole('heading', { name: 'Set up Cloudline Partners on Balo' })
      ).toBeInTheDocument();
    });

    it('a reload at ?step=4&branch=expert renders the consulting question', () => {
      mockSearchParams = new URLSearchParams('step=4&branch=expert');
      render(<OnboardingWizard firstName="Sarah" />);

      expect(
        screen.getByRole('heading', { name: /will you take on client work yourself/i })
      ).toBeInTheDocument();
    });

    it('?step=5 without the expert branch is clamped to the last client step', async () => {
      mockSearchParams = new URLSearchParams('step=5');
      render(<OnboardingWizard firstName="Sarah" authMethod="email" />);

      expect(
        await screen.findByRole('heading', { name: /what is your company name/i })
      ).toBeInTheDocument();
      expect(screen.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '4');
    });

    it('Back from the consulting question returns to Intent on the client count', async () => {
      const user = userEvent.setup();
      render(<OnboardingWizard firstName="Sarah" />);

      await advanceToIntent(user);
      await user.click(screen.getByRole('button', { name: /become an expert/i }));
      await screen.findByRole('heading', { name: /will you take on client work yourself/i });
      await user.click(screen.getByRole('button', { name: /back/i }));

      expect(
        await screen.findByRole('heading', { name: /what brings you to balo/i })
      ).toBeInTheDocument();
      expect(screen.getByRole('progressbar')).toHaveAttribute('aria-valuemax', '4');
      expect(mockReplace).toHaveBeenLastCalledWith('/onboarding?step=3', { scroll: false });
    });

    it('Back from the agency set-up returns to the consulting question on the expert branch', async () => {
      const user = userEvent.setup();
      render(<OnboardingWizard firstName="Sarah" />);

      await advanceToIntent(user);
      await manageATeam(user);
      await screen.findByRole('heading', { name: 'Set up Cloudline Partners on Balo' });
      await user.click(screen.getByRole('button', { name: /back/i }));

      expect(
        await screen.findByRole('heading', { name: /will you take on client work yourself/i })
      ).toBeInTheDocument();
      expect(screen.getByRole('progressbar')).toHaveAttribute('aria-valuemax', '5');
    });

    it('a pending apply-intent signup skips the consulting question and lands on /expert/apply', async () => {
      mockSearchParams = new URLSearchParams('returnTo=%2Fexpert%2Fapply');
      const user = userEvent.setup();
      render(<OnboardingWizard firstName="Sarah" authMethod="oauth_google" />);

      await advanceToIntent(user);
      await user.click(screen.getByRole('button', { name: /become an expert/i }));

      await waitFor(() => expect(mockPush).toHaveBeenCalledWith('/expert/apply'));
      expect(
        screen.queryByRole('heading', { name: /will you take on client work yourself/i })
      ).not.toBeInTheDocument();
    });

    it('keeps the pending apply-intent after a step change drops returnTo from the URL', async () => {
      mockSearchParams = new URLSearchParams('returnTo=%2Fexpert%2Fapply');
      const user = userEvent.setup();
      const { rerender } = render(<OnboardingWizard firstName="Sarah" authMethod="email" />);

      await user.click(screen.getByRole('button', { name: /get started/i }));
      // The router replaced the URL with `?step=2`, which no longer carries returnTo.
      mockSearchParams = new URLSearchParams('step=2');
      rerender(<OnboardingWizard firstName="Sarah" authMethod="email" />);
      await user.click(await screen.findByRole('button', { name: /^continue$/i }));
      await screen.findByRole('heading', { name: /what brings you to balo/i });
      await user.click(screen.getByRole('button', { name: /become an expert/i }));

      await waitFor(() => expect(mockPush).toHaveBeenCalledWith('/expert/apply'));
    });
  });

  // BAL-361: landing analytics on wizard mount.
  it('emits LANDING_REACHED (forced:false) on a normal mount', () => {
    render(<OnboardingWizard firstName="Sarah" />);
    expect(track).toHaveBeenCalledWith(ONBOARDING_EVENTS.LANDING_REACHED, {
      forced: false,
      from: undefined,
    });
    expect(track).not.toHaveBeenCalledWith(ONBOARDING_EVENTS.FORCED_ON_LOGIN, expect.anything());
  });

  it('does NOT show the forced-arrival explanation on a normal mount', () => {
    render(<OnboardingWizard firstName="Sarah" />);
    expect(
      screen.queryByText(/finish setting up your account to continue/i)
    ).not.toBeInTheDocument();
  });

  it('emits LANDING_REACHED (forced:true) and FORCED_ON_LOGIN when redirected by the gate', () => {
    mockSearchParams = new URLSearchParams('forced=1&from=/dashboard');
    render(<OnboardingWizard firstName="Sarah" />);
    expect(track).toHaveBeenCalledWith(ONBOARDING_EVENTS.LANDING_REACHED, {
      forced: true,
      from: '/dashboard',
    });
    expect(track).toHaveBeenCalledWith(ONBOARDING_EVENTS.FORCED_ON_LOGIN, {
      from: '/dashboard',
    });
  });

  it('shows the forced-arrival explanation when ?forced=1 is present', () => {
    mockSearchParams = new URLSearchParams('forced=1&from=/experts');
    render(<OnboardingWizard firstName="Sarah" />);
    expect(screen.getByText(/finish setting up your account to continue/i)).toBeInTheDocument();
  });

  // ── HIGH 3 (BAL-502 FIX round) — pending apply-intent threading ───

  describe('pending apply-intent (?returnTo=/expert/apply)', () => {
    it('applicant-with-pending-intent: the CLIENT path (picked "Find an Expert" by mistake) still lands back on /expert/apply, not /dashboard', async () => {
      mockSearchParams = new URLSearchParams('returnTo=%2Fexpert%2Fapply');
      const user = userEvent.setup();
      render(<OnboardingWizard firstName="Sarah" authMethod="email" />);

      await advanceToIntent(user);
      await user.click(screen.getByRole('button', { name: /find an expert/i }));
      await chooseCountry(user);
      await user.click(screen.getByRole('button', { name: /^continue$/i }));

      await waitFor(() => expect(mockNameWorkspace).toHaveBeenCalledWith('Acme', 'GB'));
      await waitFor(() => expect(mockPush).toHaveBeenCalledWith('/expert/apply'));
      expect(mockPush).not.toHaveBeenCalledWith('/dashboard');
    });

    it('applicant-with-pending-intent: the EXPERT path also lands on /expert/apply (already did — this pins it does not regress)', async () => {
      mockSearchParams = new URLSearchParams('returnTo=%2Fexpert%2Fapply');
      const user = userEvent.setup();
      render(<OnboardingWizard firstName="Sarah" authMethod="oauth_google" />);

      await advanceToIntent(user);
      await user.click(screen.getByRole('button', { name: /become an expert/i }));

      await waitFor(() => expect(mockPush).toHaveBeenCalledWith('/expert/apply'));
    });

    it('ordinary signup (no returnTo param): the CLIENT path is completely unaffected — still lands on /dashboard', async () => {
      mockSearchParams = new URLSearchParams(); // no returnTo
      const user = userEvent.setup();
      render(<OnboardingWizard firstName="Sarah" authMethod="email" />);

      await advanceToIntent(user);
      await user.click(screen.getByRole('button', { name: /find an expert/i }));
      await chooseCountry(user);
      await user.click(screen.getByRole('button', { name: /^continue$/i }));

      await waitFor(() => expect(mockPush).toHaveBeenCalledWith('/dashboard'));
      expect(mockPush).not.toHaveBeenCalledWith('/expert/apply');
    });

    describe('a contact proposal path in ?returnTo', () => {
      const REQUEST_ID = '11111111-1111-4111-8111-111111111111';
      const REL_ID = '22222222-2222-4222-8222-222222222222';
      const CONTACT_PATH = `/projects/${REQUEST_ID}/proposal/${REL_ID}?accept=1&from=contact`;

      it('the CLIENT path lands on it instead of /dashboard', async () => {
        mockSearchParams = new URLSearchParams({ returnTo: CONTACT_PATH });
        const user = userEvent.setup();
        render(<OnboardingWizard firstName="Sarah" authMethod="oauth_google" />);

        await advanceToIntent(user);
        await user.click(screen.getByRole('button', { name: /find an expert/i }));
        await chooseCountry(user);
        await user.click(screen.getByRole('button', { name: /^continue$/i }));

        await waitFor(() => expect(mockPush).toHaveBeenCalledWith(CONTACT_PATH));
        expect(mockPush).not.toHaveBeenCalledWith('/dashboard');
      });

      it('wins over a fresh home-project marker', async () => {
        rememberPendingHomeProject();
        mockSearchParams = new URLSearchParams({ returnTo: CONTACT_PATH });
        const user = userEvent.setup();
        render(<OnboardingWizard firstName="Sarah" authMethod="oauth_google" />);

        await advanceToIntent(user);
        await user.click(screen.getByRole('button', { name: /find an expert/i }));
        await chooseCountry(user);
        await user.click(screen.getByRole('button', { name: /^continue$/i }));

        await waitFor(() => expect(mockPush).toHaveBeenCalledWith(CONTACT_PATH));
        expect(mockPush).not.toHaveBeenCalledWith('/');
      });

      it('is not the expert shortcut: the EXPERT path still asks the consulting question', async () => {
        mockSearchParams = new URLSearchParams({ returnTo: CONTACT_PATH });
        const user = userEvent.setup();
        render(<OnboardingWizard firstName="Sarah" authMethod="oauth_google" />);

        await advanceToIntent(user);
        await user.click(screen.getByRole('button', { name: /become an expert/i }));

        expect(
          await screen.findByRole('heading', { name: /will you take on client work yourself/i })
        ).toBeInTheDocument();
        expect(mockPush).not.toHaveBeenCalledWith(CONTACT_PATH);
      });

      it('a near-miss path is dropped', async () => {
        mockSearchParams = new URLSearchParams({ returnTo: `${CONTACT_PATH}&x=1` });
        const user = userEvent.setup();
        render(<OnboardingWizard firstName="Sarah" authMethod="oauth_google" />);

        await advanceToIntent(user);
        await user.click(screen.getByRole('button', { name: /find an expert/i }));
        await chooseCountry(user);
        await user.click(screen.getByRole('button', { name: /^continue$/i }));

        await waitFor(() => expect(mockPush).toHaveBeenCalledWith('/dashboard'));
      });
    });

    describe('"Explore Balo while you wait" (request mode)', () => {
      const TOKEN = 'a'.repeat(43);
      const STANDING_PATH = `/shared/proposals/${TOKEN}?continue=accept`;
      const REQUEST_ID = '11111111-1111-4111-8111-111111111111';
      const REL_ID = '22222222-2222-4222-8222-222222222222';
      const LANDING_PATH = `/projects/${REQUEST_ID}/proposal/${REL_ID}?accept=1&from=contact`;

      async function exploreFromPending(user: ReturnType<typeof userEvent.setup>): Promise<void> {
        mockResolveCompany.mockResolvedValueOnce({
          status: 'matched',
          company: { name: 'Northwind', memberCount: 42, joinMode: 'request' },
          suggestion: 'Northwind',
        });
        mockCompleteOnboarding.mockResolvedValueOnce({
          success: true,
          data: { redirectTo: '/dashboard' },
        });
        await advanceToIntent(user);
        await user.click(screen.getByRole('button', { name: /find an expert/i }));
        await user.click(await screen.findByRole('button', { name: /request to join northwind/i }));
        await screen.findByRole('heading', { name: /request sent to northwind/i });
        await user.click(screen.getByRole('button', { name: /explore balo while you wait/i }));
      }

      it('lands a carried standing path on it instead of /dashboard', async () => {
        mockSearchParams = new URLSearchParams({ returnTo: STANDING_PATH });
        const user = userEvent.setup();
        render(<OnboardingWizard firstName="Sarah" authMethod="oauth_google" />);

        await exploreFromPending(user);

        await waitFor(() => expect(mockPush).toHaveBeenCalledWith(STANDING_PATH));
        expect(mockPush).not.toHaveBeenCalledWith('/dashboard');
      });

      it('does not carry a contact landing path: still lands on /dashboard', async () => {
        mockSearchParams = new URLSearchParams({ returnTo: LANDING_PATH });
        const user = userEvent.setup();
        render(<OnboardingWizard firstName="Sarah" authMethod="oauth_google" />);

        await exploreFromPending(user);

        await waitFor(() => expect(mockPush).toHaveBeenCalledWith('/dashboard'));
        expect(mockPush).not.toHaveBeenCalledWith(LANDING_PATH);
      });

      it('with no carried path: unchanged, lands on /dashboard', async () => {
        const user = userEvent.setup();
        render(<OnboardingWizard firstName="Sarah" authMethod="oauth_google" />);

        await exploreFromPending(user);

        await waitFor(() => expect(mockPush).toHaveBeenCalledWith('/dashboard'));
      });
    });

    it('an unrelated returnTo value is NOT treated as a pending apply-intent (narrow exact match only)', async () => {
      mockSearchParams = new URLSearchParams('returnTo=%2Fexperts');
      const user = userEvent.setup();
      render(<OnboardingWizard firstName="Sarah" authMethod="email" />);

      await advanceToIntent(user);
      await user.click(screen.getByRole('button', { name: /find an expert/i }));
      await chooseCountry(user);
      await user.click(screen.getByRole('button', { name: /^continue$/i }));

      await waitFor(() => expect(mockPush).toHaveBeenCalledWith('/dashboard'));
    });
  });

  // ── BAL-582 D1 — post-sign-up return path (pending home-project marker) ───

  describe('post-sign-up return path (home project panel marker)', () => {
    afterEach(() => {
      vi.useRealTimers();
    });

    it('with a fresh marker, the client path lands on / instead of /dashboard', async () => {
      rememberPendingHomeProject();
      const user = userEvent.setup();
      render(<OnboardingWizard firstName="Sarah" authMethod="email" />);

      await advanceToIntent(user);
      await user.click(screen.getByRole('button', { name: /find an expert/i }));
      await chooseCountry(user);
      await user.click(screen.getByRole('button', { name: /^continue$/i }));

      await waitFor(() => expect(mockNameWorkspace).toHaveBeenCalledWith('Acme', 'GB'));
      await waitFor(() => expect(mockPush).toHaveBeenCalledWith('/'));
      expect(mockPush).not.toHaveBeenCalledWith('/dashboard');
    });

    it('with a fresh marker, the expert path still lands on /expert/apply (the marker only overrides the client terminal)', async () => {
      rememberPendingHomeProject();
      const user = userEvent.setup();
      render(<OnboardingWizard firstName="Sarah" authMethod="oauth_google" />);

      await advanceToIntent(user);
      await consultAsExpert(user);

      await waitFor(() => expect(mockPush).toHaveBeenCalledWith('/expert/apply'));
    });

    it('an expired marker does not override the client terminal — still /dashboard', async () => {
      rememberPendingHomeProject(Date.now() - 31 * 60 * 1000);
      const user = userEvent.setup();
      render(<OnboardingWizard firstName="Sarah" authMethod="email" />);

      await advanceToIntent(user);
      await user.click(screen.getByRole('button', { name: /find an expert/i }));
      await chooseCountry(user);
      await user.click(screen.getByRole('button', { name: /^continue$/i }));

      await waitFor(() => expect(mockPush).toHaveBeenCalledWith('/dashboard'));
      expect(mockPush).not.toHaveBeenCalledWith('/');
    });

    it('?returnTo=/expert/apply still wins over a fresh home-project marker', async () => {
      rememberPendingHomeProject();
      mockSearchParams = new URLSearchParams('returnTo=%2Fexpert%2Fapply');
      const user = userEvent.setup();
      render(<OnboardingWizard firstName="Sarah" authMethod="email" />);

      await advanceToIntent(user);
      await user.click(screen.getByRole('button', { name: /find an expert/i }));
      await chooseCountry(user);
      await user.click(screen.getByRole('button', { name: /^continue$/i }));

      await waitFor(() => expect(mockPush).toHaveBeenCalledWith('/expert/apply'));
      expect(mockPush).not.toHaveBeenCalledWith('/');
    });

    it('a marker that expires between mount and click no longer overrides the client terminal', async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true });
      const user = userEvent.setup({ delay: null, advanceTimers: vi.advanceTimersByTime });
      rememberPendingHomeProject();
      render(<OnboardingWizard firstName="Sarah" authMethod="email" />);

      await advanceToIntent(user);
      // The marker was fresh at mount; it expires while the visitor is still on the wizard.
      vi.advanceTimersByTime(31 * 60 * 1000);

      await user.click(screen.getByRole('button', { name: /find an expert/i }));
      await chooseCountry(user);
      await user.click(screen.getByRole('button', { name: /^continue$/i }));

      await waitFor(() => expect(mockPush).toHaveBeenCalledWith('/dashboard'));
      expect(mockPush).not.toHaveBeenCalledWith('/');
    });
  });
});
