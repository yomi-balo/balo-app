import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { PayoutsTab, type PayoutDetailsSummary } from './payouts-tab';
import type { NormalizedField } from '../_types/payout-schema';
import type { PayoutsViewer } from '../_types/payouts-viewer';
import { track, EXPERT_PAYOUT_EVENTS } from '@/lib/analytics';

const mockGetSchema = vi.fn();
const mockSave = vi.fn();

vi.mock('../_actions/save-payout-details', () => ({
  savePayoutDetailsAction: (...args: unknown[]) => mockSave(...args),
}));
vi.mock('../_actions/get-payout-form-schema', () => ({
  getPayoutFormSchemaAction: (...args: unknown[]) => mockGetSchema(...args),
}));

const SAVED: PayoutDetailsSummary = {
  countryCode: 'AU',
  currency: 'AUD',
  transferMethod: 'LOCAL',
  entityType: 'PERSONAL',
  tradingName: null,
  formValues: {},
  verifiedAt: null,
  beneficiaryStatus: null,
};

const SOLO: PayoutsViewer = { kind: 'solo', agencyRole: 'owner' };
const MANAGER: PayoutsViewer = {
  kind: 'manager',
  agencyName: 'Lattice',
  agencyRole: 'admin',
  locked: null,
};
const MEMBER: PayoutsViewer = {
  kind: 'member',
  agencyName: 'Lattice',
  ownerName: 'Sam Okafor',
  soleManager: false,
  agencyHasDetails: true,
  hasApprovedExpert: true,
  consults: true,
};

/** The header row: the shared settings header that holds the h1. */
function headerFor(heading: HTMLElement): Element | null {
  return heading.closest('.items-start');
}

describe('PayoutsTab — header', () => {
  it('uses the shared settings header in the empty/form state', () => {
    render(<PayoutsTab initialPayoutDetails={null} viewer={SOLO} />);

    const heading = screen.getByRole('heading', { level: 1, name: 'Payout Details' });
    const header = headerFor(heading);
    expect(header?.querySelector('svg')).toHaveAttribute('aria-hidden', 'true');
    expect(header).toContainElement(screen.getByText(/Where you want to receive your earnings/));
  });

  it('uses the same shared header in the saved state', () => {
    render(<PayoutsTab initialPayoutDetails={SAVED} viewer={SOLO} />);

    const heading = screen.getByRole('heading', { level: 1, name: 'Payout Details' });
    const header = headerFor(heading);
    expect(header?.querySelector('svg')).toHaveAttribute('aria-hidden', 'true');
    expect(header).toContainElement(
      screen.getByText('Your bank details are saved and will be used for payout disbursements.')
    );
  });
});

const ROUTING_TYPE = 'beneficiary.bank_details.account_routing_type1';
const ROUTING_VALUE = 'beneficiary.bank_details.account_routing_value1';

const SAVED_US: PayoutDetailsSummary = {
  ...SAVED,
  countryCode: 'US',
  currency: 'USD',
  entityType: 'COMPANY',
  formValues: { [ROUTING_TYPE]: 'aba', [ROUTING_VALUE]: '*****6789' },
};

function field(overrides: Partial<NormalizedField> & Pick<NormalizedField, 'path' | 'label'>) {
  return {
    required: true,
    type: 'text' as const,
    refresh: false,
    ...overrides,
  };
}

const US_FIELDS: NormalizedField[] = [
  field({ path: ROUTING_VALUE, label: 'Routing code value' }),
  field({
    path: 'beneficiary.address.street_address',
    label: 'Address',
    description: 'Should not be a PO or GPO box address',
    wide: true,
  }),
  field({ path: 'beneficiary.address.postcode', label: 'ZIP code', refresh: true }),
];

const US_RESULT = { ok: true, fields: US_FIELDS, hiddenDefaults: { [ROUTING_TYPE]: 'aba' } };

async function openUsForm(): Promise<ReturnType<typeof userEvent.setup>> {
  const user = userEvent.setup();
  render(<PayoutsTab initialPayoutDetails={SAVED_US} viewer={SOLO} />);
  await user.click(screen.getByRole('button', { name: /edit payout details/i }));
  await screen.findByLabelText(/ACH routing number/);
  return user;
}

describe('PayoutsTab — schema loading and copy', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  beforeEach(() => {
    mockGetSchema.mockReset();
    mockGetSchema.mockResolvedValue(US_RESULT);
  });

  it('labels the routing code by its saved routing type in the saved view', () => {
    render(<PayoutsTab initialPayoutDetails={SAVED_US} viewer={SOLO} />);
    expect(screen.getByText('ACH routing number')).toBeInTheDocument();
  });

  it('loads the form through the Server Action, not a browser fetch', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    await openUsForm();

    expect(mockGetSchema).toHaveBeenCalledWith({
      country: 'US',
      currency: 'USD',
      method: 'LOCAL',
      entityType: 'COMPANY',
    });
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('shows the Balo routing label and the address hint', async () => {
    await openUsForm();
    expect(screen.getByLabelText(/ACH routing number/)).toBeInTheDocument();
    expect(screen.getByText('Must not be a PO box')).toBeInTheDocument();
    expect(screen.queryByText(/PO or GPO/)).not.toBeInTheDocument();
  });

  it('uses a placeholder without a Pty Ltd suffix for the business name', async () => {
    await openUsForm();
    const input = screen.getByLabelText('Business Name');
    expect(input).toHaveAttribute('placeholder', 'e.g. Acme Consulting');
  });

  it('renders no refresh icon inside the form grid, even on a refresh field', async () => {
    await openUsForm();
    const zip = screen.getByLabelText(/ZIP code/);
    const grid = zip.closest('.grid');
    expect(grid?.querySelector('.lucide-refresh-cw')).toBeNull();
  });

  it('renders the three section headings as muted eyebrows with no icon', async () => {
    await openUsForm();
    for (const name of ['Country', 'Business details', 'Bank details']) {
      const heading = screen.getByRole('heading', { name });
      expect(heading).toHaveClass('text-muted-foreground');
      expect(heading.querySelector('svg')).toBeNull();
    }
  });

  it('never reloads the schema while typing in a refresh field', async () => {
    const user = await openUsForm();
    expect(mockGetSchema).toHaveBeenCalledTimes(1);

    await user.type(screen.getByLabelText(/ZIP code/), '90210');

    expect(mockGetSchema).toHaveBeenCalledTimes(1);
  });

  it('shows the action error and no Try again button on a non-retryable failure', async () => {
    mockGetSchema.mockResolvedValue({
      ok: false,
      code: 'unsupported',
      error: "Payouts aren't available for this country and currency yet.",
    });
    const user = userEvent.setup();
    render(<PayoutsTab initialPayoutDetails={SAVED_US} viewer={SOLO} />);
    await user.click(screen.getByRole('button', { name: /edit payout details/i }));

    expect(await screen.findByRole('alert')).toHaveTextContent(/Payouts aren't available/);
    expect(screen.queryByRole('button', { name: /try again/i })).not.toBeInTheDocument();
  });

  it('offers Try again when the failure is retryable', async () => {
    mockGetSchema.mockResolvedValue({
      ok: false,
      code: 'request_failed',
      error: "We couldn't load the bank details form. Please try again.",
    });
    const user = userEvent.setup();
    render(<PayoutsTab initialPayoutDetails={SAVED_US} viewer={SOLO} />);
    await user.click(screen.getByRole('button', { name: /edit payout details/i }));

    expect(await screen.findByRole('button', { name: /try again/i })).toBeInTheDocument();
  });

  it('shows a fixed message when the action itself throws', async () => {
    mockGetSchema.mockRejectedValue(new Error('Unauthorized'));
    const user = userEvent.setup();
    render(<PayoutsTab initialPayoutDetails={SAVED_US} viewer={SOLO} />);
    await user.click(screen.getByRole('button', { name: /edit payout details/i }));

    await waitFor(() =>
      expect(
        screen.getByText("We couldn't load the bank details form. Please try again.")
      ).toBeInTheDocument()
    );
  });
});

describe('PayoutsTab — solo viewer', () => {
  it.each([
    ['the form', null],
    ['the saved state', SAVED],
  ])('shows today’s %s with no mention of an agency', (_label, details) => {
    const { container } = render(<PayoutsTab initialPayoutDetails={details} viewer={SOLO} />);

    expect(screen.getByRole('heading', { level: 1, name: 'Payout Details' })).toBeInTheDocument();
    expect(container.textContent).not.toMatch(/agency/i);
  });
});

describe('PayoutsTab — manager viewer', () => {
  const LINE =
    "These are Lattice's payout details. Balo pays Lattice for all work its experts deliver.";

  it('shows the agency line under the header in the form state', () => {
    render(<PayoutsTab initialPayoutDetails={null} viewer={MANAGER} />);

    const header = headerFor(screen.getByRole('heading', { level: 1, name: 'Payout Details' }));
    expect(header).toContainElement(screen.getByText(LINE));
    expect(screen.getByText('Country')).toBeInTheDocument();
  });

  it('shows the agency line in the saved state too', () => {
    render(<PayoutsTab initialPayoutDetails={SAVED} viewer={MANAGER} />);

    expect(screen.getByText(LINE)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /edit payout details/i })).toBeInTheDocument();
  });

  it('names the agency in the saved-state description, not "your"', () => {
    render(<PayoutsTab initialPayoutDetails={SAVED} viewer={MANAGER} />);

    expect(
      screen.getByText(
        "Lattice's bank details are saved and will be used for payout disbursements."
      )
    ).toBeInTheDocument();
    expect(screen.queryByText(/Your bank details/)).not.toBeInTheDocument();
  });

  it('names the agency in the form description, not "you"', () => {
    render(<PayoutsTab initialPayoutDetails={null} viewer={MANAGER} />);

    expect(
      screen.getByText(
        "Where Balo pays Lattice's earnings. Balo admin disburses payouts manually after each payout cycle."
      )
    ).toBeInTheDocument();
    expect(screen.queryByText(/Where you want to receive/)).not.toBeInTheDocument();
  });
});

describe('PayoutsTab — manager viewer, locked', () => {
  const lockedViewer = (inReviewCount: number): PayoutsViewer => ({
    ...MANAGER,
    agencyName: 'Cloudline Partners',
    locked: { inReviewCount },
  });

  it('shows the lock note in place of the form, under the same header', () => {
    render(<PayoutsTab initialPayoutDetails={null} viewer={lockedViewer(0)} />);

    const header = headerFor(screen.getByRole('heading', { level: 1, name: 'Payout Details' }));
    expect(header).toContainElement(
      screen.getByText(
        "Where Balo pays Cloudline Partners' earnings. Balo admin disburses payouts manually after each payout cycle."
      )
    );
    expect(
      screen.getByText('You can add these once one of your experts is approved')
    ).toBeInTheDocument();
    expect(
      screen.getByText(/Balo reviews every expert before it pays an agency\./)
    ).toBeInTheDocument();
    expect(screen.queryByText('Country')).not.toBeInTheDocument();
    expect(screen.queryByRole('combobox')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /save/i })).not.toBeInTheDocument();
  });

  it('names how many applications are in review and links to the team', () => {
    render(<PayoutsTab initialPayoutDetails={null} viewer={lockedViewer(3)} />);

    expect(
      screen.getByText(/3 applications from Cloudline Partners are in review now\./)
    ).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'See your team' })).toHaveAttribute(
      'href',
      '/expert/settings?tab=team'
    );
  });

  it('gives the team link a 44px touch target', () => {
    render(<PayoutsTab initialPayoutDetails={null} viewer={lockedViewer(3)} />);
    expect(screen.getByRole('link', { name: 'See your team' })).toHaveClass('min-h-11');
  });

  it('says "is" for a single application', () => {
    render(<PayoutsTab initialPayoutDetails={null} viewer={lockedViewer(1)} />);
    expect(
      screen.getByText(/1 application from Cloudline Partners is in review now\./)
    ).toBeInTheDocument();
  });

  it('invites them to bring consultants in when nobody has applied', () => {
    render(<PayoutsTab initialPayoutDetails={null} viewer={lockedViewer(0)} />);

    expect(
      screen.getByText(/Nobody from Cloudline Partners has applied yet\./)
    ).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Invite your consultants' })).toHaveAttribute(
      'href',
      '/expert/settings?tab=team'
    );
    expect(screen.queryByRole('link', { name: 'See your team' })).not.toBeInTheDocument();
  });

  it('still reports the tab as viewed by a manager', () => {
    vi.mocked(track).mockClear();
    render(<PayoutsTab initialPayoutDetails={null} viewer={lockedViewer(0)} />);
    expect(track).toHaveBeenCalledWith(EXPERT_PAYOUT_EVENTS.PAYOUTS_TAB_VIEWED, {
      viewer: 'manager',
      agency_has_details: false,
    });
  });

  it('puts the possessive on a name ending in "s" with a bare apostrophe in the agency line', () => {
    render(<PayoutsTab initialPayoutDetails={null} viewer={lockedViewer(0)} />);
    expect(
      screen.getByText(
        "These are Cloudline Partners' payout details. Balo pays Cloudline Partners for all work its experts deliver."
      )
    ).toBeInTheDocument();
  });
});

describe('PayoutsTab — member viewer', () => {
  it('renders the note with no country selector, no inputs and no Save button', () => {
    render(<PayoutsTab initialPayoutDetails={null} viewer={MEMBER} />);

    expect(
      screen.getByText(
        'Balo pays Lattice for your work. Sam Okafor and the other admins manage the payout details.'
      )
    ).toBeInTheDocument();
    expect(screen.queryByText('Country')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /save/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
    expect(screen.queryByRole('combobox')).not.toBeInTheDocument();
  });
});

describe('PayoutsTab — analytics', () => {
  beforeEach(() => {
    vi.mocked(track).mockClear();
  });

  it('fires the tab view once on mount, even across a re-render', () => {
    const { rerender } = render(<PayoutsTab initialPayoutDetails={SAVED} viewer={MANAGER} />);
    rerender(<PayoutsTab initialPayoutDetails={SAVED} viewer={MANAGER} />);

    const views = vi
      .mocked(track)
      .mock.calls.filter(([event]) => event === EXPERT_PAYOUT_EVENTS.PAYOUTS_TAB_VIEWED);
    expect(views).toEqual([
      [EXPERT_PAYOUT_EVENTS.PAYOUTS_TAB_VIEWED, { viewer: 'manager', agency_has_details: true }],
    ]);
  });

  it('reports a solo expert with no details yet', () => {
    render(<PayoutsTab initialPayoutDetails={null} viewer={SOLO} />);
    expect(track).toHaveBeenCalledWith(EXPERT_PAYOUT_EVENTS.PAYOUTS_TAB_VIEWED, {
      viewer: 'solo',
      agency_has_details: false,
    });
  });

  it('reports a member against whether the agency has details', () => {
    render(
      <PayoutsTab initialPayoutDetails={null} viewer={{ ...MEMBER, agencyHasDetails: false }} />
    );
    expect(track).toHaveBeenCalledWith(EXPERT_PAYOUT_EVENTS.PAYOUTS_TAB_VIEWED, {
      viewer: 'member',
      agency_has_details: false,
    });
  });

  it('adds is_solo and agency_role to the saved event', async () => {
    mockGetSchema.mockResolvedValue({
      ok: true,
      fields: [field({ path: ROUTING_VALUE, label: 'Routing code value', required: false })],
      hiddenDefaults: { [ROUTING_TYPE]: 'aba' },
    });
    mockSave.mockResolvedValue({
      success: true,
      beneficiaryStatus: 'verified',
      maskedFormValues: {},
    });
    const user = userEvent.setup();
    render(<PayoutsTab initialPayoutDetails={null} viewer={MANAGER} />);

    await user.click(screen.getByRole('combobox'));
    const [united] = await screen.findAllByRole('option', { name: /United States/ });
    if (united === undefined) throw new Error('United States option missing');
    await user.click(united);
    await screen.findByLabelText(/ACH routing number/);
    await user.click(screen.getByRole('button', { name: /save details/i }));

    await waitFor(() =>
      expect(track).toHaveBeenCalledWith(
        EXPERT_PAYOUT_EVENTS.PAYOUT_DETAILS_SAVED,
        expect.objectContaining({ is_solo: false, agency_role: 'admin', is_initial_setup: true })
      )
    );
  });

  it('adds is_solo and agency_role to the updated event', async () => {
    mockGetSchema.mockResolvedValue({
      ok: true,
      fields: US_FIELDS.map((f) => ({ ...f, required: false })),
      hiddenDefaults: { [ROUTING_TYPE]: 'aba' },
    });
    mockSave.mockResolvedValue({
      success: true,
      beneficiaryStatus: 'pending_verification',
      maskedFormValues: {},
    });
    const user = userEvent.setup();
    render(<PayoutsTab initialPayoutDetails={SAVED_US} viewer={SOLO} />);
    await user.click(screen.getByRole('button', { name: /edit payout details/i }));
    await screen.findByLabelText(/ACH routing number/);
    await user.click(screen.getByRole('button', { name: /save details/i }));

    await waitFor(() =>
      expect(track).toHaveBeenCalledWith(EXPERT_PAYOUT_EVENTS.PAYOUT_DETAILS_UPDATED, {
        country_code: 'US',
        transfer_method: 'LOCAL',
        is_solo: true,
        agency_role: 'owner',
      })
    );
  });
});

describe('PayoutsTab — client-side validation', () => {
  async function saveWithFields(fields: NormalizedField[]): Promise<void> {
    mockGetSchema.mockResolvedValue({ ok: true, fields, hiddenDefaults: {} });
    mockSave.mockReset();
    mockSave.mockResolvedValue({ success: true, beneficiaryStatus: 'verified' });
    const user = userEvent.setup();
    render(<PayoutsTab initialPayoutDetails={SAVED_US} viewer={SOLO} />);
    await user.click(screen.getByRole('button', { name: /edit payout details/i }));
    await screen.findByRole('button', { name: /save details/i });
    await user.click(screen.getByRole('button', { name: /save details/i }));
  }

  it('blocks the save and names a required field left empty', async () => {
    await saveWithFields([field({ path: 'beneficiary.address.postcode', label: 'ZIP code' })]);

    expect(await screen.findByText('ZIP code is required')).toBeInTheDocument();
    expect(mockSave).not.toHaveBeenCalled();
  });

  it('blocks the save when a value does not match the field pattern', async () => {
    await saveWithFields([
      field({
        path: ROUTING_VALUE,
        label: 'Routing code value',
        required: false,
        defaultValue: 'abc',
        validation: { pattern: '^\\d+$' },
      }),
    ]);

    expect(await screen.findByText(/^Invalid format for /)).toBeInTheDocument();
    expect(mockSave).not.toHaveBeenCalled();
  });

  it('skips an invalid or oversized pattern instead of blocking the save', async () => {
    await saveWithFields([
      field({
        path: ROUTING_VALUE,
        label: 'Routing code value',
        required: false,
        defaultValue: 'abc',
        validation: { pattern: '(' },
      }),
      field({
        path: 'beneficiary.address.postcode',
        label: 'ZIP code',
        required: false,
        defaultValue: 'abc',
        validation: { pattern: `^${'a'.repeat(250)}$` },
      }),
    ]);

    await waitFor(() => expect(mockSave).toHaveBeenCalledTimes(1));
  });
});
