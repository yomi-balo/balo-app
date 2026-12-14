import { useEffect } from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor } from '@/test/utils';
import userEvent from '@testing-library/user-event';
import { toast } from 'sonner';
import { track, PROJECT_EVENTS } from '@/lib/analytics';

const REQUEST_ID = 'a0000000-0000-4000-8000-000000000001';
const RELATIONSHIP_ID = 'b0000000-0000-4000-8000-000000000002';
const EXPERT_PROFILE_ID = 'c0000000-0000-4000-8000-000000000003';

vi.mock('server-only', () => ({}));
vi.mock('sonner', () => ({
  toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }),
}));

// Controlled-textarea stand-in for the code-split TipTap editor, mirroring the
// project-drawer test. Emits the same HTML contract; `validateDescription` requires
// >= 10 chars (matches DESCRIPTION_MIN_TEXT) so the submit gate is exercised.
vi.mock('@/components/balo/rich-text-editor', () => ({
  RichTextEditor: ({
    value,
    onChange,
    placeholder,
    ariaLabel,
  }: {
    value: string;
    onChange: (html: string) => void;
    placeholder?: string;
    ariaLabel?: string;
  }) => {
    const plain = value.replace(/<[^<>]*>/g, '');
    return (
      <textarea
        aria-label={ariaLabel ?? 'editor'}
        placeholder={placeholder}
        value={plain}
        onChange={(e) => onChange(e.target.value ? `<p>${e.target.value}</p>` : '')}
      />
    );
  },
  RichTextViewer: ({ value }: { value: string }) => <div data-testid="rt-viewer">{value}</div>,
  validateDescription: (html: string) => {
    const text = html.replace(/<[^<>]*>/g, '').trim();
    if (text.length < 10) return 'Add a few words about why you’re a strong fit.';
    return null;
  },
  plainTextLength: (html: string) => html.replace(/<[^<>]*>/g, '').trim().length,
  DESCRIPTION_MAX_TEXT: 4000,
}));

const mockSubmitEoi = vi.fn();
const mockWithdrawEoi = vi.fn();
vi.mock('@/app/(dashboard)/projects/[requestId]/_actions/submit-eoi', () => ({
  submitEoiAction: (...args: unknown[]) => mockSubmitEoi(...args),
}));
vi.mock('@/app/(dashboard)/projects/[requestId]/_actions/withdraw-eoi', () => ({
  withdrawEoiAction: (...args: unknown[]) => mockWithdrawEoi(...args),
}));

const mockIsMobile = vi.fn(() => false);
vi.mock('@/hooks/use-mobile', () => ({ useIsMobile: () => mockIsMobile() }));

const mockUseBookableSteps = vi.fn();
vi.mock('@/components/balo/bookable-steps/use-bookable-steps', () => ({
  useBookableSteps: (...args: unknown[]) => mockUseBookableSteps(...args),
}));
vi.mock('@/components/balo/bookable-steps/bookable-steps', () => ({
  BookableSteps: ({
    heading,
    returnTo,
    surface,
    companyName,
  }: {
    heading?: string;
    returnTo: string | null;
    surface: string;
    companyName: string;
  }) => (
    <div data-testid="bookable-steps" data-return-to={returnTo} data-surface={surface}>
      <p>{heading}</p>
      <span>{companyName}</span>
    </div>
  ),
}));

import { EoiEntry } from './eoi-entry';
import type { BookableStepsView } from '@/lib/expert/bookable-steps';
import { expertSettingsHrefFor } from '@/lib/constants/expert-checklist';

const mockTrack = vi.mocked(track);
const mockToast = vi.mocked(toast);

beforeEach(() => {
  globalThis.sessionStorage.clear();
  mockUseBookableSteps.mockImplementation(({ onShown }: { onShown?: () => void }) => {
    useEffect(() => {
      onShown?.();
    }, [onShown]);
    return {
      visible: true,
      justVerifiedPhone: null,
      justConnected: null,
      editingPhone: false,
      setEditingPhone: vi.fn(),
      markPhoneVerified: vi.fn(),
    };
  });
});

const PITCH = 'I have led 5 CPQ migrations end to end.';
const COMPANY = 'Northwind';
const VIEWER_USER_ID = 'u0000000-0000-4000-8000-000000000009';
const DRAFT_KEY = `balo.eoi-draft.v2.${VIEWER_USER_ID}.${REQUEST_ID}`;

describe('EoiEntry — compose state', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockSubmitEoi.mockResolvedValue({
      success: true,
      transitioned: true,
      relationshipId: RELATIONSHIP_ID,
      expertProfileId: EXPERT_PROFILE_ID,
      timeToEoiMs: 1234,
    });
  });

  it('renders the editor with the invitation framing and a Send button', () => {
    render(
      <EoiEntry
        viewerUserId={VIEWER_USER_ID}
        companyName={COMPANY}
        requestId={REQUEST_ID}
        relationshipId={RELATIONSHIP_ID}
        initialHasEoi={false}
        initialMessageHtml={null}
      />
    );
    expect(screen.getByText('Express your interest')).toBeInTheDocument();
    expect(screen.getByLabelText('Your expression of interest')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /send interest/i })).toBeInTheDocument();
  });

  it('keeps the submit button disabled until the draft passes validation', async () => {
    const user = userEvent.setup();
    render(
      <EoiEntry
        viewerUserId={VIEWER_USER_ID}
        companyName={COMPANY}
        requestId={REQUEST_ID}
        relationshipId={RELATIONSHIP_ID}
        initialHasEoi={false}
        initialMessageHtml={null}
      />
    );
    const button = screen.getByRole('button', { name: /send interest/i });
    expect(button).toBeDisabled();

    await user.type(screen.getByLabelText('Your expression of interest'), 'too short'.slice(0, 5));
    expect(button).toBeDisabled();

    await user.clear(screen.getByLabelText('Your expression of interest'));
    await user.type(screen.getByLabelText('Your expression of interest'), PITCH);
    expect(button).toBeEnabled();
  });

  it('submit success → toast + flip to submitted + track(PROJECT_EOI_SUBMITTED) with timing', async () => {
    const user = userEvent.setup();
    render(
      <EoiEntry
        viewerUserId={VIEWER_USER_ID}
        companyName={COMPANY}
        requestId={REQUEST_ID}
        relationshipId={RELATIONSHIP_ID}
        initialHasEoi={false}
        initialMessageHtml={null}
      />
    );
    await user.type(screen.getByLabelText('Your expression of interest'), PITCH);
    await user.click(screen.getByRole('button', { name: /send interest/i }));

    await waitFor(() => {
      expect(mockSubmitEoi).toHaveBeenCalledWith({
        requestId: REQUEST_ID,
        message: `<p>${PITCH}</p>`,
      });
    });
    expect(mockTrack).toHaveBeenCalledWith(PROJECT_EVENTS.PROJECT_EOI_SUBMITTED, {
      request_id: REQUEST_ID,
      relationship_id: RELATIONSHIP_ID,
      expert_id: EXPERT_PROFILE_ID,
      time_to_eoi_ms: 1234,
      became_bookable_in_flow: false,
    });
    expect(mockToast.success).toHaveBeenCalled();
    // Flipped to submitted state.
    expect(await screen.findByText('Interest sent')).toBeInTheDocument();
  });

  it('submit error → toast.error and keeps the typed draft (no flip)', async () => {
    mockSubmitEoi.mockResolvedValue({ success: false, error: 'Could not submit your interest.' });
    const user = userEvent.setup();
    render(
      <EoiEntry
        viewerUserId={VIEWER_USER_ID}
        companyName={COMPANY}
        requestId={REQUEST_ID}
        relationshipId={RELATIONSHIP_ID}
        initialHasEoi={false}
        initialMessageHtml={null}
      />
    );
    await user.type(screen.getByLabelText('Your expression of interest'), PITCH);
    await user.click(screen.getByRole('button', { name: /send interest/i }));

    await waitFor(() =>
      expect(mockToast.error).toHaveBeenCalledWith('Could not submit your interest.')
    );
    expect(screen.queryByText('Interest sent')).not.toBeInTheDocument();
    // Draft preserved in the editor.
    expect(screen.getByLabelText('Your expression of interest')).toHaveValue(PITCH);
  });
});

describe('EoiEntry — submitted state + withdraw', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockWithdrawEoi.mockResolvedValue({
      success: true,
      relationshipId: RELATIONSHIP_ID,
      expertProfileId: EXPERT_PROFILE_ID,
    });
  });

  it('renders the submitted pitch (read-only) and a withdraw affordance', () => {
    render(
      <EoiEntry
        viewerUserId={VIEWER_USER_ID}
        companyName={COMPANY}
        requestId={REQUEST_ID}
        relationshipId={RELATIONSHIP_ID}
        initialHasEoi
        initialMessageHtml="<p>My existing pitch</p>"
      />
    );
    expect(screen.getByText('Interest sent')).toBeInTheDocument();
    expect(screen.getByTestId('rt-viewer')).toHaveTextContent('My existing pitch');
    expect(screen.getByRole('button', { name: /withdraw interest/i })).toBeInTheDocument();
  });

  it('withdraw confirm → action + toast + track(PROJECT_EOI_WITHDRAWN) + flips back to compose', async () => {
    const user = userEvent.setup();
    render(
      <EoiEntry
        viewerUserId={VIEWER_USER_ID}
        companyName={COMPANY}
        requestId={REQUEST_ID}
        relationshipId={RELATIONSHIP_ID}
        initialHasEoi
        initialMessageHtml="<p>My pitch</p>"
      />
    );
    await user.click(screen.getByRole('button', { name: /withdraw interest/i }));

    // Confirm dialog appears.
    expect(await screen.findByText('Withdraw your interest?')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /^withdraw$/i }));

    await waitFor(() => {
      expect(mockWithdrawEoi).toHaveBeenCalledWith({
        requestId: REQUEST_ID,
        relationshipId: RELATIONSHIP_ID,
      });
    });
    expect(mockTrack).toHaveBeenCalledWith(PROJECT_EVENTS.PROJECT_EOI_WITHDRAWN, {
      request_id: REQUEST_ID,
      relationship_id: RELATIONSHIP_ID,
      expert_id: EXPERT_PROFILE_ID,
    });
    expect(mockToast.success).toHaveBeenCalled();
    // Flipped back to compose.
    expect(await screen.findByText('Express your interest')).toBeInTheDocument();
  });

  it('withdraw error → toast.error and stays in submitted state', async () => {
    mockWithdrawEoi.mockResolvedValue({
      success: false,
      error: 'You have no active EOI to withdraw.',
    });
    const user = userEvent.setup();
    render(
      <EoiEntry
        viewerUserId={VIEWER_USER_ID}
        companyName={COMPANY}
        requestId={REQUEST_ID}
        relationshipId={RELATIONSHIP_ID}
        initialHasEoi
        initialMessageHtml="<p>My pitch</p>"
      />
    );
    await user.click(screen.getByRole('button', { name: /withdraw interest/i }));
    await user.click(await screen.findByRole('button', { name: /^withdraw$/i }));

    await waitFor(() =>
      expect(mockToast.error).toHaveBeenCalledWith('You have no active EOI to withdraw.')
    );
    expect(screen.getByText('Interest sent')).toBeInTheDocument();
  });
});

describe('EoiEntry — withdraw without a resolved relationship', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockWithdrawEoi.mockResolvedValue({
      success: true,
      relationshipId: RELATIONSHIP_ID,
      expertProfileId: EXPERT_PROFILE_ID,
    });
  });

  it('sends no relationshipId claim when the lens resolved none', async () => {
    const user = userEvent.setup();
    render(
      <EoiEntry
        viewerUserId={VIEWER_USER_ID}
        companyName={COMPANY}
        requestId={REQUEST_ID}
        relationshipId={null}
        initialHasEoi
        initialMessageHtml="<p>My pitch</p>"
      />
    );
    await user.click(screen.getByRole('button', { name: /withdraw interest/i }));
    await user.click(await screen.findByRole('button', { name: /^withdraw$/i }));

    await waitFor(() => {
      expect(mockWithdrawEoi).toHaveBeenCalledWith({
        requestId: REQUEST_ID,
        relationshipId: undefined,
      });
    });
  });
});

describe('EoiEntry — keyed remount across requests (BAL-280 state bleed)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  // The shell renders <EoiEntry viewerUserId={VIEWER_USER_ID} key={view.id} .../>; navigating /projects/A →
  // /projects/B keeps the same route but changes the key, which remounts the card.
  // This proves the remount discards request A's in-progress draft so B never
  // inherits stale EOI state.
  function Harness({ requestId }: { requestId: string }): React.JSX.Element {
    return (
      <EoiEntry
        viewerUserId={VIEWER_USER_ID}
        companyName={COMPANY}
        key={requestId}
        requestId={requestId}
        relationshipId={null}
        initialHasEoi={false}
        initialMessageHtml={null}
      />
    );
  }

  it('remounts on request-id change → a dirty draft on request A does not carry into request B', async () => {
    const user = userEvent.setup();
    const { rerender } = render(<Harness requestId="req-A" />);

    const draft = 'Strong fit — I led the Northwind CPQ rollout end to end.';
    await user.type(screen.getByLabelText('Your expression of interest'), draft);
    expect(screen.getByLabelText('Your expression of interest')).toHaveValue(draft);
    expect(screen.getByRole('button', { name: /send interest/i })).toBeEnabled();

    // Navigate A → B: same dynamic route, new param → new key → remount.
    rerender(<Harness requestId="req-B" />);

    // Fresh instance: clean compose state, submit gate re-disabled — no bleed from A.
    expect(screen.getByLabelText('Your expression of interest')).toHaveValue('');
    expect(screen.getByRole('button', { name: /send interest/i })).toBeDisabled();
  });
});

describe('EoiEntry — covering agency owner/admin copy', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockSubmitEoi.mockResolvedValue({
      success: true,
      transitioned: true,
      relationshipId: RELATIONSHIP_ID,
      expertProfileId: EXPERT_PROFILE_ID,
      timeToEoiMs: 1234,
    });
    mockWithdrawEoi.mockResolvedValue({
      success: true,
      relationshipId: RELATIONSHIP_ID,
      expertProfileId: EXPERT_PROFILE_ID,
    });
  });

  it('compose: refers to the teammate, never the viewer', () => {
    render(
      <EoiEntry
        viewerUserId={VIEWER_USER_ID}
        companyName={COMPANY}
        requestId={REQUEST_ID}
        relationshipId={RELATIONSHIP_ID}
        initialHasEoi={false}
        initialMessageHtml={null}
        isInvitedExpert={false}
      />
    );
    expect(screen.getByText('Express interest for your teammate')).toBeInTheDocument();
    expect(screen.getByLabelText('Expression of interest for your teammate')).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'Send interest for your teammate' })
    ).toBeInTheDocument();
    expect(screen.queryByLabelText('Your expression of interest')).not.toBeInTheDocument();
  });

  it('send: toasts the covering success copy', async () => {
    const user = userEvent.setup();
    render(
      <EoiEntry
        viewerUserId={VIEWER_USER_ID}
        companyName={COMPANY}
        requestId={REQUEST_ID}
        relationshipId={RELATIONSHIP_ID}
        initialHasEoi={false}
        initialMessageHtml={null}
        isInvitedExpert={false}
      />
    );
    await user.type(
      screen.getByLabelText('Expression of interest for your teammate'),
      'A strong pitch for the client.'
    );
    await user.click(screen.getByRole('button', { name: 'Send interest for your teammate' }));
    await waitFor(() =>
      expect(mockToast.success).toHaveBeenCalledWith(
        'Interest sent for your teammate — the client has been notified.'
      )
    );
  });

  it('submitted: confirms in the third person and asks to withdraw the teammate’s interest', async () => {
    const user = userEvent.setup();
    render(
      <EoiEntry
        viewerUserId={VIEWER_USER_ID}
        companyName={COMPANY}
        requestId={REQUEST_ID}
        relationshipId={RELATIONSHIP_ID}
        initialHasEoi
        initialMessageHtml={`<p>${PITCH}</p>`}
        isInvitedExpert={false}
      />
    );
    expect(screen.getByText('Interest sent for your teammate')).toBeInTheDocument();
    expect(
      screen.getByText(
        'Northwind can read the pitch, message your teammate and book a discovery call.'
      )
    ).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /withdraw interest/i }));
    expect(await screen.findByText('Withdraw your teammate’s interest?')).toBeInTheDocument();
  });

  it('the invited expert keeps the first-person copy', () => {
    render(
      <EoiEntry
        viewerUserId={VIEWER_USER_ID}
        companyName={COMPANY}
        requestId={REQUEST_ID}
        relationshipId={RELATIONSHIP_ID}
        initialHasEoi={false}
        initialMessageHtml={null}
        isInvitedExpert
      />
    );
    expect(screen.getByText('Express your interest')).toBeInTheDocument();
    expect(screen.queryByText(/your teammate/)).not.toBeInTheDocument();
  });
});

const MISSING_ALL: BookableStepsView = {
  bookable: false,
  missing: ['phone', 'calendar', 'availability'],
  blockedBeyondSteps: null,
  viewerIsExpert: true,
  unverifiedPhone: null,
  calendarState: 'not_connected',
};

function stepsView(overrides: Partial<BookableStepsView> = {}): BookableStepsView {
  return { ...MISSING_ALL, ...overrides };
}

function renderWithSteps(
  view: BookableStepsView | null,
  props: { isInvitedExpert?: boolean } = {}
): ReturnType<typeof render> {
  return render(
    <EoiEntry
      viewerUserId={VIEWER_USER_ID}
      companyName={COMPANY}
      requestId={REQUEST_ID}
      relationshipId={RELATIONSHIP_ID}
      initialHasEoi={false}
      initialMessageHtml={null}
      bookableSteps={view}
      {...props}
    />
  );
}

async function typePitch(user: ReturnType<typeof userEvent.setup>): Promise<void> {
  await user.type(screen.getByLabelText('Your expression of interest'), PITCH);
}

describe('EoiEntry — bookable gate and steps', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockSubmitEoi.mockResolvedValue({
      success: true,
      transitioned: true,
      relationshipId: RELATIONSHIP_ID,
      expertProfileId: EXPERT_PROFILE_ID,
      timeToEoiMs: 1234,
    });
  });

  it('shows the steps block under "Before you send" and returns to this request', () => {
    renderWithSteps(stepsView());
    const block = screen.getByTestId('bookable-steps');
    expect(screen.getByText('Before you send')).toBeInTheDocument();
    expect(block).toHaveAttribute('data-surface', 'eoi');
    expect(block).toHaveAttribute('data-return-to', `/projects/${REQUEST_ID}`);
    expect(screen.getByText(COMPANY)).toBeInTheDocument();
  });

  it('disables Send with the phone reason even when the pitch is valid', async () => {
    const user = userEvent.setup();
    renderWithSteps(stepsView());
    await typePitch(user);
    expect(screen.getByRole('button', { name: /send interest/i })).toBeDisabled();
    expect(screen.getByText('Verify your mobile number to send')).toBeInTheDocument();
  });

  it('names the calendar once the phone is done', () => {
    renderWithSteps(stepsView({ missing: ['calendar', 'availability'] }));
    expect(screen.getByText('Connect a calendar to send')).toBeInTheDocument();
  });

  it('names the profile when only the profile is failing', async () => {
    const user = userEvent.setup();
    renderWithSteps(stepsView({ missing: [], blockedBeyondSteps: 'profile' }));
    await typePitch(user);
    expect(screen.getByText('Finish your profile to send')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /send interest/i })).toBeDisabled();
  });

  it('links the first-person profile reason to Settings and describes Send by it', async () => {
    const user = userEvent.setup();
    renderWithSteps(stepsView({ missing: [], blockedBeyondSteps: 'profile' }));
    await typePitch(user);
    const link = screen.getByRole('link', { name: 'Finish your profile to send' });
    expect(link).toHaveAttribute('href', expertSettingsHrefFor('profile'));
    const reason = link.closest('[aria-live="polite"]');
    expect(reason).toHaveAttribute('id');
    expect(screen.getByRole('button', { name: /send interest/i })).toHaveAttribute(
      'aria-describedby',
      reason?.id
    );
  });

  it('keeps a step reason as plain text even when the profile also fails', () => {
    renderWithSteps(stepsView({ missing: ['phone'], blockedBeyondSteps: 'profile' }));
    expect(screen.getByText('Verify your mobile number to send')).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /to send$/ })).not.toBeInTheDocument();
  });

  it('keeps the held reason as plain text', () => {
    renderWithSteps(stepsView({ missing: [], blockedBeyondSteps: 'held' }));
    expect(screen.getByText('You can no longer send interest for this request.')).toBeVisible();
    expect(screen.queryByRole('link', { name: /send interest for this request/i })).toBeNull();
  });

  it('keeps the third-person profile reason as plain text', () => {
    renderWithSteps(
      stepsView({ missing: [], blockedBeyondSteps: 'profile', viewerIsExpert: false }),
      {
        isInvitedExpert: false,
      }
    );
    expect(screen.getByText('Your teammate needs to finish their profile first')).toBeVisible();
    expect(screen.queryByRole('link', { name: /finish their profile/i })).not.toBeInTheDocument();
  });

  it('gives Send no description when nothing blocks it', () => {
    renderWithSteps(stepsView({ bookable: true, missing: [] }));
    expect(screen.getByRole('button', { name: /send interest/i })).not.toHaveAttribute(
      'aria-describedby'
    );
  });

  it('enables Send once the view is bookable, with no reason shown', async () => {
    const user = userEvent.setup();
    renderWithSteps(stepsView({ bookable: true, missing: [] }));
    await typePitch(user);
    expect(screen.getByRole('button', { name: /send interest/i })).toBeEnabled();
    expect(screen.queryByText(/to send$/)).not.toBeInTheDocument();
  });

  it('a covering admin gets the third-person reason', () => {
    renderWithSteps(stepsView({ viewerIsExpert: false }), { isInvitedExpert: false });
    expect(screen.getByText('Your teammate needs a verified mobile first')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Send interest for your teammate' })).toBeDisabled();
  });

  it('renders no steps block and no reason when the card was given no view', async () => {
    const user = userEvent.setup();
    renderWithSteps(null);
    await typePitch(user);
    expect(screen.queryByTestId('bookable-steps')).not.toBeInTheDocument();
    expect(mockUseBookableSteps).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: /send interest/i })).toBeEnabled();
  });

  it('renders nothing for the block when the hook says it is not visible', () => {
    mockUseBookableSteps.mockReturnValue({ visible: false });
    renderWithSteps(stepsView({ bookable: true, missing: [] }));
    expect(screen.queryByTestId('bookable-steps')).not.toBeInTheDocument();
    expect(screen.queryByText('Before you send')).not.toBeInTheDocument();
  });

  it('thanks the client by name once sent, including the discovery call', async () => {
    const user = userEvent.setup();
    renderWithSteps(stepsView({ bookable: true, missing: [] }));
    await typePitch(user);
    await user.click(screen.getByRole('button', { name: /send interest/i }));
    expect(
      await screen.findByText(
        'Northwind can read the pitch, message you and book a discovery call.'
      )
    ).toBeInTheDocument();
  });

  it('marks the draft as a bookable flow once the steps are shown', async () => {
    const user = userEvent.setup();
    renderWithSteps(stepsView());
    await typePitch(user);
    expect(JSON.parse(globalThis.sessionStorage.getItem(DRAFT_KEY) ?? '{}')).toMatchObject({
      bookableFlow: true,
    });
  });

  it('sends became_bookable_in_flow: true when the flow was marked earlier', async () => {
    globalThis.sessionStorage.setItem(
      DRAFT_KEY,
      JSON.stringify({ html: `<p>${PITCH}</p>`, bookableFlow: true })
    );
    const user = userEvent.setup();
    renderWithSteps(stepsView({ bookable: true, missing: [] }));
    await user.click(await screen.findByRole('button', { name: /send interest/i }));
    await waitFor(() =>
      expect(mockTrack).toHaveBeenCalledWith(
        PROJECT_EVENTS.PROJECT_EOI_SUBMITTED,
        expect.objectContaining({ became_bookable_in_flow: true })
      )
    );
  });

  it('sends became_bookable_in_flow: false when the steps were never shown', async () => {
    const user = userEvent.setup();
    renderWithSteps(null);
    await typePitch(user);
    await user.click(screen.getByRole('button', { name: /send interest/i }));
    await waitFor(() =>
      expect(mockTrack).toHaveBeenCalledWith(
        PROJECT_EVENTS.PROJECT_EOI_SUBMITTED,
        expect.objectContaining({ became_bookable_in_flow: false })
      )
    );
  });
});

describe('EoiEntry — draft autosave', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockSubmitEoi.mockResolvedValue({
      success: true,
      transitioned: true,
      relationshipId: RELATIONSHIP_ID,
      expertProfileId: EXPERT_PROFILE_ID,
      timeToEoiMs: 1234,
    });
    mockWithdrawEoi.mockResolvedValue({
      success: true,
      relationshipId: RELATIONSHIP_ID,
      expertProfileId: EXPERT_PROFILE_ID,
    });
  });

  function renderPlain(initialHasEoi = false): ReturnType<typeof render> {
    return render(
      <EoiEntry
        viewerUserId={VIEWER_USER_ID}
        companyName={COMPANY}
        requestId={REQUEST_ID}
        relationshipId={RELATIONSHIP_ID}
        initialHasEoi={initialHasEoi}
        initialMessageHtml={initialHasEoi ? '<p>Live pitch</p>' : null}
      />
    );
  }

  it('writes the draft as it is typed and says so', async () => {
    const user = userEvent.setup();
    renderPlain();
    expect(screen.queryByText('Draft saved')).not.toBeInTheDocument();
    await typePitch(user);
    expect(screen.getByText('Draft saved')).toBeInTheDocument();
    expect(JSON.parse(globalThis.sessionStorage.getItem(DRAFT_KEY) ?? '{}').html).toBe(
      `<p>${PITCH}</p>`
    );
  });

  it('restores a stored draft on remount', async () => {
    const user = userEvent.setup();
    const first = renderPlain();
    await typePitch(user);
    first.unmount();

    renderPlain();
    await waitFor(() =>
      expect(screen.getByLabelText('Your expression of interest')).toHaveValue(PITCH)
    );
    expect(screen.getByText('Draft saved')).toBeInTheDocument();
  });

  it('drops a stored draft when a live EOI already exists', () => {
    globalThis.sessionStorage.setItem(
      DRAFT_KEY,
      JSON.stringify({ html: '<p>stale</p>', bookableFlow: false })
    );
    renderPlain(true);
    expect(globalThis.sessionStorage.getItem(DRAFT_KEY)).toBeNull();
    expect(screen.getByText('Interest sent')).toBeInTheDocument();
  });

  it('clears the draft after a successful send', async () => {
    const user = userEvent.setup();
    renderPlain();
    await typePitch(user);
    await user.click(screen.getByRole('button', { name: /send interest/i }));
    expect(await screen.findByText('Interest sent')).toBeInTheDocument();
    expect(globalThis.sessionStorage.getItem(DRAFT_KEY)).toBeNull();
  });

  it('keeps the draft when the send is refused', async () => {
    mockSubmitEoi.mockResolvedValue({ success: false, error: 'Connect a calendar to send' });
    const user = userEvent.setup();
    renderPlain();
    await typePitch(user);
    await user.click(screen.getByRole('button', { name: /send interest/i }));
    await waitFor(() => expect(mockToast.error).toHaveBeenCalledWith('Connect a calendar to send'));
    expect(globalThis.sessionStorage.getItem(DRAFT_KEY)).not.toBeNull();
  });

  it('clears the draft on withdraw', async () => {
    const user = userEvent.setup();
    renderPlain(true);
    globalThis.sessionStorage.setItem(
      DRAFT_KEY,
      JSON.stringify({ html: '<p>x</p>', bookableFlow: false })
    );
    await user.click(screen.getByRole('button', { name: /withdraw interest/i }));
    await user.click(await screen.findByRole('button', { name: /^withdraw$/i }));
    expect(await screen.findByText('Express your interest')).toBeInTheDocument();
    expect(globalThis.sessionStorage.getItem(DRAFT_KEY)).toBeNull();
  });

  it('shows no "Draft saved" when storage refuses the write', async () => {
    const spy = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('QuotaExceededError');
    });
    const user = userEvent.setup();
    renderPlain();
    await typePitch(user);
    expect(screen.queryByText('Draft saved')).not.toBeInTheDocument();
    expect(screen.getByLabelText('Your expression of interest')).toHaveValue(PITCH);
    spy.mockRestore();
  });
});

describe('EoiEntry — one steps instance per viewport (Phase-2 double mount)', () => {
  beforeEach(() => {
    mockUseBookableSteps.mockClear();
  });

  afterEach(() => {
    mockIsMobile.mockReturnValue(false);
  });

  function renderBoth(): void {
    render(
      <>
        {(['mobile', 'desktop'] as const).map((placement) => (
          <EoiEntry
            key={placement}
            viewerUserId={VIEWER_USER_ID}
            companyName={COMPANY}
            requestId={REQUEST_ID}
            relationshipId={RELATIONSHIP_ID}
            initialHasEoi={false}
            initialMessageHtml={null}
            bookableSteps={stepsView()}
            stepsPlacement={placement}
          />
        ))}
      </>
    );
  }

  it('mounts the steps only in the desktop instance on a desktop viewport', () => {
    mockIsMobile.mockReturnValue(false);
    renderBoth();
    expect(screen.getAllByTestId('bookable-steps')).toHaveLength(1);
    expect(mockUseBookableSteps).toHaveBeenCalledTimes(1);
  });

  it('mounts the steps only in the mobile instance on a narrow viewport', () => {
    mockIsMobile.mockReturnValue(true);
    renderBoth();
    expect(screen.getAllByTestId('bookable-steps')).toHaveLength(1);
    expect(mockUseBookableSteps).toHaveBeenCalledTimes(1);
  });

  it('still gates Send in both instances', () => {
    mockIsMobile.mockReturnValue(false);
    renderBoth();
    for (const button of screen.getAllByRole('button', { name: /send interest/i })) {
      expect(button).toBeDisabled();
    }
  });
});
