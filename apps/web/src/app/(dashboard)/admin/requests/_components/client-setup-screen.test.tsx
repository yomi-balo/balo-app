import { describe, it, expect, vi, beforeEach } from 'vitest';
import userEvent from '@testing-library/user-event';
import { render, screen, waitFor } from '@/test/utils';
import { axe } from '@/test/axe';
import type { ClientSetupDomainCheck } from '@/lib/client-setup/classify-domain';
import type { CheckClientDomainResult } from '@/lib/client-setup/types';

const { mockCheck, mockPush, mockClearDraft } = vi.hoisted(() => ({
  mockCheck: vi.fn(),
  mockPush: vi.fn(),
  mockClearDraft: vi.fn(),
}));

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: mockPush }) }));
vi.mock('../_actions/check-client-domain', () => ({ checkClientSetupDomainAction: mockCheck }));
// Radix Select needs pointer-capture APIs JSDOM lacks; a native select exercises the screen's wiring.
vi.mock('@/components/balo/company/company-country-select', () => ({
  CompanyCountrySelect: ({
    id,
    value,
    onValueChange,
    invalid,
    'aria-describedby': describedBy,
  }: {
    id?: string;
    value: string;
    onValueChange: (code: string) => void;
    invalid?: boolean;
    'aria-describedby'?: string;
  }) => (
    <select
      id={id}
      value={value}
      aria-invalid={invalid}
      aria-describedby={describedBy}
      onChange={(event) => onValueChange(event.target.value)}
    >
      <option value="">Select a country</option>
      <option value="AU">Australia</option>
      <option value="NZ">New Zealand</option>
    </select>
  ),
}));
vi.mock('@/components/balo/project-request/panel/use-project-draft', () => ({
  clearEntryPointDraft: mockClearDraft,
}));
// A data-attribute stub: the test reads exactly what the screen hands the panel without Tiptap.
vi.mock('@/components/balo/project-request/panel', () => ({
  ProjectRequestPanel: ({
    open,
    onClose,
    entryPoint,
    raiseFor,
    onSubmitted,
    onRaiseRefused,
  }: {
    open: boolean;
    onClose: () => void;
    entryPoint: string;
    raiseFor?: { setup: unknown; companyName: string; contactName: string };
    onSubmitted?: (id: string) => void;
    onRaiseRefused?: (recheck: boolean) => void;
  }): React.JSX.Element => (
    <div
      data-testid="panel-stub"
      data-open={String(open)}
      data-entry-point={entryPoint}
      data-raise-for={JSON.stringify(raiseFor)}
    >
      <button type="button" onClick={onClose}>
        stub close
      </button>
      <button type="button" onClick={() => onSubmitted?.('req-9')}>
        stub submitted
      </button>
      <button type="button" onClick={() => onRaiseRefused?.(true)}>
        stub refused recheck
      </button>
      <button type="button" onClick={() => onRaiseRefused?.(false)}>
        stub refused plain
      </button>
    </div>
  ),
}));

import { ClientSetupScreen, PanelLoading } from './client-setup-screen';

const STAFF = [
  { id: 'staff-1', name: 'Ada Lovelace' },
  { id: 'staff-2', name: 'Tom Delany' },
];

const NEW: ClientSetupDomainCheck = { state: 'new', domain: 'northwind.com' };
const UNCLAIMED: ClientSetupDomainCheck = {
  state: 'unclaimed',
  domain: 'northwind.com',
  companyId: 'co-1',
  companyName: 'Northwind Industrial',
  countryCode: null,
  contact: { name: 'Sam Lee', setUpOnIso: '2026-11-03T10:00:00.000Z' },
};
const ON_BALO: ClientSetupDomainCheck = {
  state: 'on_balo',
  domain: 'northwind.com',
  partyType: 'company',
  partyName: 'Northwind',
  memberCount: 2,
  lookupHref: '/admin/lookup?q=Northwind',
};

function ok(check: ClientSetupDomainCheck): CheckClientDomainResult {
  return { ok: true, check };
}

function setup(props: Partial<React.ComponentProps<typeof ClientSetupScreen>> = {}) {
  const user = userEvent.setup();
  const { container } = render(
    <ClientSetupScreen staff={STAFF} canChooseOwner actorUserId="staff-1" {...props} />
  );
  return Object.assign(user, { container });
}

async function fillForm(
  user: ReturnType<typeof userEvent.setup>,
  email = 'Dana@Northwind.com',
  withCompany = true
): Promise<void> {
  if (withCompany) await user.type(screen.getByLabelText(/^Company name/), 'Northwind');
  await user.selectOptions(screen.getByLabelText(/^Company country/), 'AU');
  await user.type(screen.getByLabelText(/^Contact's first name/), 'Dana');
  await user.type(screen.getByLabelText(/^Contact's last name/), 'Reyes');
  await user.type(screen.getByLabelText(/^Contact's work email/), email);
  await user.tab();
}

const continueButton = (): HTMLElement =>
  screen.getByRole('button', { name: 'Continue to the brief' });

beforeEach(() => {
  vi.clearAllMocks();
  mockCheck.mockResolvedValue(ok(NEW));
});

describe('ClientSetupScreen (BAL-693)', () => {
  it('renders the design: crumb, h1, fields, after-this block, Cancel link and a disabled Continue', () => {
    setup();
    expect(screen.getByText('Admin › Requests › New request')).toBeInTheDocument();
    expect(
      screen.getByRole('heading', {
        level: 1,
        name: "New request for a client who isn't on Balo yet",
      })
    ).toBeInTheDocument();
    expect(
      screen.getByText(/They hear nothing from Balo until you send them a proposal/)
    ).toBeInTheDocument();
    expect(screen.getByText('After this')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Cancel' })).toHaveAttribute('href', '/admin/requests');
    expect(continueButton()).toBeDisabled();
    expect(continueButton().className).toContain('bg-primary');
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('clears the admin_raise draft once on mount', () => {
    setup();
    expect(mockClearDraft).toHaveBeenCalledWith('admin_raise');
  });

  it('defaults the owner to the actor and lists staff', () => {
    setup();
    expect(screen.getByLabelText('Balo owner')).toHaveValue('staff-1');
    expect(screen.getByRole('option', { name: 'Unassigned' })).toBeInTheDocument();
  });

  it('locks the owner on Unassigned when the actor cannot choose one', () => {
    setup({ canChooseOwner: false, staff: [] });
    const owner = screen.getByLabelText('Balo owner');
    expect(owner).toBeDisabled();
    expect(owner).toHaveValue('');
  });

  it('runs the check on email blur and shows the new-company callout', async () => {
    const user = setup();
    await fillForm(user);
    expect(mockCheck).toHaveBeenCalledTimes(1);
    expect(mockCheck).toHaveBeenCalledWith({ email: 'dana@northwind.com' });
    expect(await screen.findByText('No company on Balo uses northwind.com')).toBeInTheDocument();
    await waitFor(() => expect(continueButton()).toBeEnabled());
  });

  it('shows a checking state with a polite live region while the check runs', async () => {
    let resolve: (value: CheckClientDomainResult) => void = () => {};
    mockCheck.mockReturnValue(new Promise<CheckClientDomainResult>((r) => (resolve = r)));
    const user = setup();
    await fillForm(user);
    expect(await screen.findByText('Checking northwind.com…')).toBeInTheDocument();
    expect(continueButton()).toBeDisabled();
    expect(document.querySelector('[aria-live="polite"]')).toBeInTheDocument();
    resolve(ok(NEW));
    expect(await screen.findByText('No company on Balo uses northwind.com')).toBeInTheDocument();
  });

  it('does not check again when blurring an unchanged, already-checked address', async () => {
    const user = setup();
    await fillForm(user);
    await screen.findByText('No company on Balo uses northwind.com');
    await user.click(screen.getByLabelText(/^Contact's work email/));
    await user.tab();
    expect(mockCheck).toHaveBeenCalledTimes(1);
  });

  it('does not check an address that is not shaped like an email', async () => {
    const user = setup();
    await user.type(screen.getByLabelText(/^Contact's work email/), 'not-an-email');
    await user.tab();
    expect(mockCheck).not.toHaveBeenCalled();
  });

  it.each(['a b@x.com', 'a@@x.com', '@x.com', 'a@x', 'a@x.', 'a@.com'])(
    'does not check %s',
    async (value) => {
      const user = setup();
      await user.type(screen.getByLabelText(/^Contact's work email/), value);
      await user.tab();
      expect(mockCheck).not.toHaveBeenCalled();
    }
  );

  it('blocks Continue and shows the alert for a domain already on Balo', async () => {
    mockCheck.mockResolvedValue(ok(ON_BALO));
    const user = setup();
    await fillForm(user);
    expect(await screen.findByRole('alert')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Open Northwind in Lookup' })).toHaveAttribute(
      'href',
      '/admin/lookup?q=Northwind'
    );
    expect(continueButton()).toBeDisabled();
  });

  it('makes the company name read-only and shows the existing name for an unclaimed company', async () => {
    mockCheck.mockResolvedValue(ok(UNCLAIMED));
    const user = setup();
    await fillForm(user, 'dana@northwind.com', false);
    await screen.findByText('Northwind Industrial is set up, but nobody has signed in yet');
    const company = screen.getByLabelText(/^Company name/);
    expect(company).toHaveValue('Northwind Industrial');
    expect(company).toHaveAttribute('readonly');
    await waitFor(() => expect(continueButton()).toBeEnabled());
  });

  it('shows the warning callout for a personal address and still allows Continue', async () => {
    mockCheck.mockResolvedValue(ok({ state: 'personal', domain: 'gmail.com' }));
    const user = setup();
    await fillForm(user, 'dana@gmail.com');
    expect(await screen.findByText("That's a personal address")).toBeInTheDocument();
    await waitFor(() => expect(continueButton()).toBeEnabled());
  });

  it.each([
    ['the action reports a failure', { ok: false as const, reason: 'failed' as const }],
    ['the action is denied', { ok: false as const, reason: 'denied' as const }],
  ])(
    'shows the neutral error callout with Retry when %s, and Retry re-runs the check',
    async (_n, result) => {
      mockCheck.mockResolvedValueOnce(result);
      const user = setup();
      await fillForm(user);
      expect(await screen.findByText("We couldn't check that domain.")).toBeInTheDocument();
      expect(continueButton()).toBeDisabled();

      mockCheck.mockResolvedValueOnce(ok(NEW));
      await user.click(screen.getByRole('button', { name: 'Retry' }));
      expect(await screen.findByText('No company on Balo uses northwind.com')).toBeInTheDocument();
      expect(mockCheck).toHaveBeenCalledTimes(2);
    }
  );

  it('shows the error state when the action itself throws', async () => {
    mockCheck.mockRejectedValueOnce(new Error('network'));
    const user = setup();
    await fillForm(user);
    expect(await screen.findByText("We couldn't check that domain.")).toBeInTheDocument();
  });

  it('treats the result as stale once the email changes: callout gone, Continue then re-checks', async () => {
    const user = setup();
    await fillForm(user);
    await screen.findByText('No company on Balo uses northwind.com');
    await user.type(screen.getByLabelText(/^Contact's work email/), 'x');
    expect(screen.queryByText('No company on Balo uses northwind.com')).not.toBeInTheDocument();
    expect(mockCheck).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId('panel-stub')).not.toBeInTheDocument();
  });

  it('ignores a slow answer for an address that is no longer in the field', async () => {
    let resolveFirst: (value: CheckClientDomainResult) => void = () => {};
    mockCheck
      .mockReturnValueOnce(new Promise<CheckClientDomainResult>((r) => (resolveFirst = r)))
      .mockResolvedValueOnce(ok({ state: 'personal', domain: 'gmail.com' }));
    const user = setup();
    await fillForm(user, 'dana@northwind.com');
    const email = screen.getByLabelText(/^Contact's work email/);
    await user.clear(email);
    await user.type(email, 'dana@gmail.com');
    await user.tab();
    expect(await screen.findByText("That's a personal address")).toBeInTheDocument();
    resolveFirst(ok(ON_BALO));
    await waitFor(() => expect(screen.queryByRole('alert')).not.toBeInTheDocument());
    expect(screen.getByText("That's a personal address")).toBeInTheDocument();
  });

  it('Continue calls no server write: it only mounts the raise-mode panel', async () => {
    const user = setup();
    expect(screen.queryByTestId('panel-stub')).not.toBeInTheDocument();
    await fillForm(user);
    await waitFor(() => expect(continueButton()).toBeEnabled());
    await user.click(continueButton());

    const panel = await screen.findByTestId('panel-stub');
    expect(panel).toHaveAttribute('data-open', 'true');
    expect(panel).toHaveAttribute('data-entry-point', 'admin_raise');
    const raiseFor = JSON.parse(panel.dataset.raiseFor ?? '{}') as {
      setup: Record<string, unknown>;
      companyName: string;
      contactName: string;
    };
    expect(raiseFor.companyName).toBe('Northwind');
    expect(raiseFor.contactName).toBe('Dana Reyes');
    expect(raiseFor.setup).toEqual({
      companyName: 'Northwind',
      contactFirstName: 'Dana',
      contactLastName: 'Reyes',
      contactJobTitle: '',
      contactEmail: 'dana@northwind.com',
      countryCode: 'AU',
      baloOwnerUserId: 'staff-1',
    });
    // The check is the only server call; nothing was created.
    expect(mockCheck).toHaveBeenCalledTimes(1);
  });

  it('sends a null owner when set to Unassigned and the job title when given', async () => {
    const user = setup();
    await fillForm(user);
    await user.type(screen.getByLabelText(/Job title/), 'Head of IT');
    await user.selectOptions(screen.getByLabelText('Balo owner'), '');
    await waitFor(() => expect(continueButton()).toBeEnabled());
    await user.click(continueButton());
    const panel = await screen.findByTestId('panel-stub');
    const raiseFor = JSON.parse(panel.dataset.raiseFor ?? '{}') as {
      setup: { baloOwnerUserId: string | null; contactJobTitle: string };
    };
    expect(raiseFor.setup.baloOwnerUserId).toBeNull();
    expect(raiseFor.setup.contactJobTitle).toBe('Head of IT');
  });

  it('uses the existing company name for an unclaimed raise', async () => {
    mockCheck.mockResolvedValue(ok(UNCLAIMED));
    const user = setup();
    await fillForm(user, 'dana@northwind.com', false);
    await waitFor(() => expect(continueButton()).toBeEnabled());
    await user.click(continueButton());
    const panel = await screen.findByTestId('panel-stub');
    expect(JSON.parse(panel.dataset.raiseFor ?? '{}')).toMatchObject({
      companyName: 'Northwind Industrial',
      setup: { companyName: 'Northwind Industrial' },
    });
  });

  it('closing the panel only closes it', async () => {
    const user = setup();
    await fillForm(user);
    await waitFor(() => expect(continueButton()).toBeEnabled());
    await user.click(continueButton());
    await user.click(await screen.findByRole('button', { name: 'stub close' }));
    expect(screen.getByTestId('panel-stub')).toHaveAttribute('data-open', 'false');
    expect(mockCheck).toHaveBeenCalledTimes(1);
    expect(mockPush).not.toHaveBeenCalled();
  });

  describe('brief draft belongs to one client', () => {
    const emailField = (): HTMLElement => screen.getByLabelText(/^Contact's work email/);

    async function openBriefFor(
      user: ReturnType<typeof userEvent.setup>,
      email: string
    ): Promise<void> {
      await user.clear(emailField());
      await user.type(emailField(), email);
      await user.tab();
      await waitFor(() => expect(continueButton()).toBeEnabled());
      await user.click(continueButton());
      await screen.findByTestId('panel-stub');
    }

    it('clears the draft when Continue opens the brief for a different email', async () => {
      const user = setup();
      await fillForm(user, 'dana@northwind.com');
      await user.click(continueButton());
      await screen.findByTestId('panel-stub');
      // Only the on-mount clear so far: the first open keeps whatever the mount left.
      expect(mockClearDraft).toHaveBeenCalledTimes(1);

      await user.click(screen.getByRole('button', { name: 'stub close' }));
      await openBriefFor(user, 'sam@contoso.com');

      expect(mockClearDraft).toHaveBeenCalledTimes(2);
      expect(mockClearDraft).toHaveBeenLastCalledWith('admin_raise');
    });

    it('clears the draft when the company changes for the same email', async () => {
      const user = setup();
      await fillForm(user, 'dana@northwind.com');
      await user.click(continueButton());
      await screen.findByTestId('panel-stub');
      await user.click(screen.getByRole('button', { name: 'stub close' }));

      await user.type(screen.getByLabelText(/^Company name/), ' Group');
      await user.click(continueButton());

      expect(mockClearDraft).toHaveBeenCalledTimes(2);
    });

    it('keeps the draft when Continue reopens the brief for the same email and company', async () => {
      const user = setup();
      await fillForm(user, 'dana@northwind.com');
      await user.click(continueButton());
      await screen.findByTestId('panel-stub');
      await user.click(screen.getByRole('button', { name: 'stub close' }));

      await user.type(screen.getByLabelText(/^Contact's first name/), 'h');
      await user.click(continueButton());

      expect(screen.getByTestId('panel-stub')).toHaveAttribute('data-open', 'true');
      expect(mockClearDraft).toHaveBeenCalledTimes(1);
    });

    it('treats the same email in a different case as the same client', async () => {
      const user = setup();
      await fillForm(user, 'dana@northwind.com');
      await user.click(continueButton());
      await screen.findByTestId('panel-stub');
      await user.click(screen.getByRole('button', { name: 'stub close' }));

      await user.clear(emailField());
      await user.type(emailField(), ' Dana@NORTHWIND.com ');
      await user.tab();
      await waitFor(() => expect(continueButton()).toBeEnabled());
      await user.click(continueButton());

      expect(mockClearDraft).toHaveBeenCalledTimes(1);
    });
  });

  it('opens the new request page once the panel reports a submit', async () => {
    const user = setup();
    await fillForm(user);
    await waitFor(() => expect(continueButton()).toBeEnabled());
    await user.click(continueButton());
    await user.click(await screen.findByRole('button', { name: 'stub submitted' }));
    expect(mockPush).toHaveBeenCalledWith('/projects/req-9');
  });

  it('keeps Continue disabled while a required field is empty', async () => {
    const user = setup();
    await user.type(screen.getByLabelText(/^Contact's first name/), 'Dana');
    await user.type(screen.getByLabelText(/^Contact's work email/), 'dana@northwind.com');
    await user.tab();
    await screen.findByText('No company on Balo uses northwind.com');
    expect(continueButton()).toBeDisabled();
  });

  it('Continue pressed before the email is blurred runs the check instead of opening the brief', async () => {
    const user = setup();
    await user.type(screen.getByLabelText(/^Company name/), 'Northwind');
    await user.selectOptions(screen.getByLabelText(/^Company country/), 'AU');
    await user.type(screen.getByLabelText(/^Contact's first name/), 'Dana');
    await user.type(screen.getByLabelText(/^Contact's last name/), 'Reyes');
    await user.type(screen.getByLabelText(/^Contact's work email/), 'dana@northwind.com');
    expect(mockCheck).not.toHaveBeenCalled();
    expect(continueButton()).toBeEnabled();

    await user.click(continueButton());
    expect(mockCheck).toHaveBeenCalledWith({ email: 'dana@northwind.com' });
    expect(await screen.findByText('No company on Balo uses northwind.com')).toBeInTheDocument();
    expect(screen.queryByTestId('panel-stub')).not.toBeInTheDocument();

    await user.click(continueButton());
    expect(await screen.findByTestId('panel-stub')).toBeInTheDocument();
  });

  it.each([
    [
      'company name',
      async (u: ReturnType<typeof userEvent.setup>) => {
        await u.type(screen.getByLabelText(/^Contact's first name/), 'Dana');
      },
      'Add the company name to continue.',
    ],
    [
      'contact name',
      async (u: ReturnType<typeof userEvent.setup>) => {
        await u.type(screen.getByLabelText(/^Company name/), 'Northwind');
        await u.selectOptions(screen.getByLabelText(/^Company country/), 'AU');
      },
      "Add the contact's first and last name to continue.",
    ],
    [
      'work email',
      async (u: ReturnType<typeof userEvent.setup>) => {
        await u.type(screen.getByLabelText(/^Company name/), 'Northwind');
        await u.selectOptions(screen.getByLabelText(/^Company country/), 'AU');
        await u.type(screen.getByLabelText(/^Contact's first name/), 'Dana');
        await u.type(screen.getByLabelText(/^Contact's last name/), 'Reyes');
      },
      "Enter the contact's work email to continue.",
    ],
  ])('shows why Continue is disabled when the %s is missing', async (_n, fill, reason) => {
    const user = setup();
    await fill(user);
    expect(continueButton()).toBeDisabled();
    expect(screen.getByText(reason)).toBeInTheDocument();
    expect(continueButton()).toHaveAccessibleDescription(reason);
  });

  describe('BAL-712 — company country', () => {
    it('marks the country required and blocks Continue until one is chosen', async () => {
      const user = setup();
      await user.type(screen.getByLabelText(/^Company name/), 'Northwind');
      expect(screen.getByLabelText(/^Company country/)).toBeInTheDocument();
      expect(screen.getByText("Choose the company's country to continue.")).toBeInTheDocument();
      expect(continueButton()).toBeDisabled();

      await user.selectOptions(screen.getByLabelText(/^Company country/), 'NZ');
      expect(
        screen.queryByText("Choose the company's country to continue.")
      ).not.toBeInTheDocument();
    });

    it('marks the country invalid, described by the reason, only while it is what blocks Continue', async () => {
      const user = setup();
      expect(screen.getByLabelText(/^Company country/)).not.toHaveAttribute('aria-invalid', 'true');

      await user.type(screen.getByLabelText(/^Company name/), 'Northwind');
      const reason = screen.getByText("Choose the company's country to continue.");
      const country = screen.getByLabelText(/^Company country/);
      expect(country).toHaveAttribute('aria-invalid', 'true');
      expect(country).toHaveAttribute('aria-describedby', reason.id);

      await user.selectOptions(country, 'NZ');
      expect(country).not.toHaveAttribute('aria-invalid', 'true');
      expect(country).not.toHaveAttribute('aria-describedby');
    });

    it('shows the field for an unclaimed company with no country and sends the choice', async () => {
      mockCheck.mockResolvedValue(ok(UNCLAIMED));
      const user = setup();
      await fillForm(user, 'dana@northwind.com', false);
      await screen.findByText('Northwind Industrial is set up, but nobody has signed in yet');
      expect(screen.getByLabelText(/^Company country/)).toHaveValue('AU');
      await user.selectOptions(screen.getByLabelText(/^Company country/), 'NZ');
      await user.click(continueButton());
      const panel = await screen.findByTestId('panel-stub');
      expect(JSON.parse(panel.dataset.raiseFor ?? '{}')).toMatchObject({
        setup: { countryCode: 'NZ' },
      });
    });

    it('hides the field for an unclaimed company that already has a country and sends null', async () => {
      mockCheck.mockResolvedValue(ok({ ...UNCLAIMED, countryCode: 'GB' }));
      const user = setup();
      await fillForm(user, 'dana@northwind.com', false);
      await screen.findByText('Northwind Industrial is set up, but nobody has signed in yet');
      expect(screen.queryByLabelText(/^Company country/)).not.toBeInTheDocument();
      await waitFor(() => expect(continueButton()).toBeEnabled());
      await user.click(continueButton());
      const panel = await screen.findByTestId('panel-stub');
      expect(JSON.parse(panel.dataset.raiseFor ?? '{}')).toMatchObject({
        setup: { countryCode: null },
      });
    });
  });

  it('explains the block for a domain already on Balo', async () => {
    mockCheck.mockResolvedValue(ok(ON_BALO));
    const user = setup();
    await fillForm(user);
    expect(
      await screen.findByText("This domain is already on Balo, so this form can't continue.")
    ).toBeInTheDocument();
  });

  it('marks the required fields and leaves the optional job title unmarked', () => {
    setup();
    for (const name of [
      /^Company name/,
      /^Contact's first name/,
      /^Contact's last name/,
      /^Contact's work email/,
    ]) {
      expect(screen.getByLabelText(name)).toHaveAttribute('aria-required', 'true');
    }
    expect(screen.getByLabelText(/Job title/)).not.toHaveAttribute('aria-required');
  });

  it('explains the locked owner select and the read-only company name', async () => {
    mockCheck.mockResolvedValue(ok(UNCLAIMED));
    const user = setup({ canChooseOwner: false, staff: [] });
    expect(screen.getByLabelText('Balo owner')).toHaveAccessibleDescription(
      'Only staff who can assign request owners can choose one.'
    );
    await fillForm(user, 'dana@northwind.com', false);
    await screen.findByText('Northwind Industrial is set up, but nobody has signed in yet');
    expect(screen.getByLabelText(/^Company name/)).toHaveAccessibleDescription(
      'Balo already set this company up, so its name is fixed.'
    );
  });

  it('"Check again" on a result callout re-runs the check for the same address', async () => {
    const user = setup();
    await fillForm(user);
    await screen.findByText('No company on Balo uses northwind.com');
    mockCheck.mockResolvedValueOnce(ok({ state: 'personal', domain: 'gmail.com' }));
    await user.click(screen.getByRole('button', { name: 'Check again' }));
    expect(mockCheck).toHaveBeenCalledTimes(2);
    expect(await screen.findByText("That's a personal address")).toBeInTheDocument();
  });

  it('a refused raise resets the check; a recheck refusal closes the panel and checks the email again', async () => {
    const user = setup();
    await fillForm(user);
    await waitFor(() => expect(continueButton()).toBeEnabled());
    await user.click(continueButton());
    mockCheck.mockResolvedValueOnce(ok(ON_BALO));
    await user.click(await screen.findByRole('button', { name: 'stub refused recheck' }));

    expect(mockCheck).toHaveBeenCalledTimes(2);
    expect(mockCheck).toHaveBeenLastCalledWith({ email: 'dana@northwind.com' });
    expect(await screen.findByRole('alert')).toHaveTextContent('Northwind is already on Balo');
    expect(screen.getByTestId('panel-stub')).toHaveAttribute('data-open', 'false');
    expect(continueButton()).toBeDisabled();
  });

  it('a refusal without a recheck flag drops the stale result but leaves the panel open', async () => {
    const user = setup();
    await fillForm(user);
    await waitFor(() => expect(continueButton()).toBeEnabled());
    await user.click(continueButton());
    await user.click(await screen.findByRole('button', { name: 'stub refused plain' }));

    expect(screen.queryByText('No company on Balo uses northwind.com')).not.toBeInTheDocument();
    expect(mockCheck).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('panel-stub')).toHaveAttribute('data-open', 'true');
    // Same email, idle again: Continue runs a fresh check.
    expect(continueButton()).toBeEnabled();
  });

  it("the panel chunk's loading fallback is a busy status that says the brief is opening", () => {
    render(<PanelLoading />);
    expect(screen.getByRole('status')).toHaveAttribute('aria-busy', 'true');
    expect(screen.getByText('Opening the brief…')).toBeInTheDocument();
  });

  it('has no accessibility violations', async () => {
    mockCheck.mockResolvedValue(ok(ON_BALO));
    const user = setup();
    await fillForm(user);
    await screen.findByRole('alert');
    expect(await axe(user.container)).toHaveNoViolations();
  });
});
