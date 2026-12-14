import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@/test/utils';
import { expertSettingsHrefFor } from '@/lib/constants/expert-checklist';
import type { BookableStepsView } from '@/lib/expert/bookable-steps';
import type { BookableStepsState } from '@/components/balo/bookable-steps/use-bookable-steps';

const mockUseBookableSteps = vi.fn();
vi.mock('@/components/balo/bookable-steps/use-bookable-steps', () => ({
  useBookableSteps: (...a: unknown[]) => mockUseBookableSteps(...a),
}));

const mockBookableSteps = vi.fn();
vi.mock('@/components/balo/bookable-steps/bookable-steps', () => ({
  BookableSteps: (props: unknown) => {
    mockBookableSteps(props);
    return <div data-testid="bookable-steps" />;
  },
}));

import { CaseBookableStrip } from './case-bookable-strip';

const ENGAGEMENT_ID = 'c0000000-0000-4000-8000-000000000001';

function view(overrides: Partial<BookableStepsView> = {}): BookableStepsView {
  return {
    bookable: false,
    missing: ['phone', 'calendar'],
    blockedBeyondSteps: null,
    viewerIsExpert: true,
    unverifiedPhone: null,
    calendarState: 'not_connected',
    ...overrides,
  };
}

function hookState(overrides: Partial<BookableStepsState> = {}): BookableStepsState {
  return {
    visible: true,
    justVerifiedPhone: null,
    justConnected: null,
    editingPhone: false,
    setEditingPhone: vi.fn(),
    markPhoneVerified: vi.fn(),
    ...overrides,
  };
}

function renderStrip(v: BookableStepsView): ReturnType<typeof render> {
  return render(
    <CaseBookableStrip view={v} companyName="Northwind" engagementId={ENGAGEMENT_ID} />
  );
}

describe('CaseBookableStrip', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockUseBookableSteps.mockReturnValue(hookState());
  });

  it('invites the expert to be bookable while a step is missing', () => {
    renderStrip(view());

    expect(screen.getByText('Let Northwind book a call with you')).toBeInTheDocument();
    expect(
      screen.getByText(
        "Verify your mobile and connect a calendar, and they can pick a time you're free, right here."
      )
    ).toBeInTheDocument();
    expect(screen.getByTestId('bookable-steps')).toBeInTheDocument();
  });

  it('names the case surface and returns a calendar connect to this case', () => {
    renderStrip(view());

    expect(mockUseBookableSteps).toHaveBeenCalledWith(expect.objectContaining({ surface: 'case' }));
    expect(mockBookableSteps).toHaveBeenCalledWith(
      expect.objectContaining({
        surface: 'case',
        companyName: 'Northwind',
        returnTo: `/cases/${ENGAGEMENT_ID}`,
      })
    );
  });

  it('confirms once the steps are done here and the refreshed view is bookable', () => {
    mockUseBookableSteps.mockReturnValue(hookState({ justVerifiedPhone: '+61400000000' }));
    renderStrip(view({ bookable: true, missing: [] }));

    expect(screen.getByText('Northwind can now book a call with you.')).toBeInTheDocument();
    expect(
      screen.getByText('Book a call now shows on your profile and in this case.')
    ).toBeInTheDocument();
    expect(screen.queryByText('Let Northwind book a call with you')).not.toBeInTheDocument();
  });

  it('renders nothing when the expert is already bookable and completed nothing here', () => {
    mockUseBookableSteps.mockReturnValue(hookState({ visible: false }));
    const { container } = renderStrip(view({ bookable: true, missing: [] }));

    expect(container).toBeEmptyDOMElement();
    expect(mockBookableSteps).not.toHaveBeenCalled();
  });

  it('points at the profile when a step was just completed but the profile still blocks booking', () => {
    mockUseBookableSteps.mockReturnValue(hookState({ justVerifiedPhone: '+61400000000' }));
    renderStrip(view({ missing: [], blockedBeyondSteps: 'profile' }));

    expect(
      screen.getByText('One more thing: finish your profile so Northwind can book a call with you.')
    ).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Finish your profile' })).toHaveAttribute(
      'href',
      expertSettingsHrefFor('profile')
    );
  });

  it('renders nothing when only the profile blocks booking and nothing was completed here', () => {
    mockUseBookableSteps.mockReturnValue(hookState({ visible: false }));
    const { container } = renderStrip(view({ missing: [], blockedBeyondSteps: 'profile' }));

    expect(container).toBeEmptyDOMElement();
  });

  it('renders nothing for a held expert even after a step completed here', () => {
    mockUseBookableSteps.mockReturnValue(hookState({ justVerifiedPhone: '+61400000000' }));
    const { container } = renderStrip(view({ missing: [], blockedBeyondSteps: 'held' }));

    expect(container).toBeEmptyDOMElement();
    expect(mockBookableSteps).not.toHaveBeenCalled();
  });

  it('labels the card by its title for assistive tech', () => {
    renderStrip(view());

    expect(
      screen.getByRole('region', { name: 'Let Northwind book a call with you' })
    ).toBeInTheDocument();
  });
});
