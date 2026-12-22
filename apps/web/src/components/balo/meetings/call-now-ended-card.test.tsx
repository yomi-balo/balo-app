import { createRef } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { CALL_NOW_EVENTS } from '@balo/analytics/events';
import { track } from '@/lib/analytics';
import { axe } from '@/test/axe';
import { CALL_NOW_COPY } from '@/lib/call-now/call-now-copy';
import { MISSED_CALL_COPY } from '@/lib/call-now/missed-call-copy';

const { mockPostCaseMessage, mockToastSuccess, mockToastError, mockCaptureException } = vi.hoisted(
  () => ({
    mockPostCaseMessage: vi.fn(),
    mockToastSuccess: vi.fn(),
    mockToastError: vi.fn(),
    mockCaptureException: vi.fn(),
  })
);

vi.mock('@/lib/call-now/use-call-now-surface', () => ({
  useCallNowSurface: () => 'mobile',
}));
vi.mock('@/app/(dashboard)/cases/[engagementId]/_actions/post-case-message', () => ({
  postCaseMessageAction: mockPostCaseMessage,
}));
vi.mock('sonner', () => ({ toast: { success: mockToastSuccess, error: mockToastError } }));
vi.mock('@sentry/nextjs', () => ({ captureException: mockCaptureException }));

import { CallNowEndedCard, type CallNowEndedCardProps } from './call-now-ended-card';

const ENGAGEMENT_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const RING_ID = '9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d';
const ATTEMPT_ID = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';

const BASE: CallNowEndedCardProps = {
  outcome: 'unanswered',
  calleeLabel: 'Dana',
  copyArm: 'client',
  bookInPage: true,
  engagementId: ENGAGEMENT_ID,
  ringId: RING_ID,
  attemptId: ATTEMPT_ID,
};

beforeEach(() => {
  vi.clearAllMocks();
});

function renderCard(overrides: Partial<CallNowEndedCardProps> = {}): HTMLElement {
  return render(<CallNowEndedCard {...BASE} {...overrides} />).container;
}

describe('CallNowEndedCard', () => {
  it('unanswered: "No answer from {name}" and the client’s reply-time line', () => {
    renderCard();

    expect(
      screen.getByRole('heading', { name: CALL_NOW_COPY.noAnswerTitle('Dana') })
    ).toBeVisible();
    expect(screen.getByText(CALL_NOW_COPY.noAnswerClient('Dana'))).toBeVisible();
  });

  it('declined: "{name} can’t talk right now"', () => {
    renderCard({ outcome: 'declined' });

    expect(
      screen.getByRole('heading', { name: CALL_NOW_COPY.declinedTitle('Dana') })
    ).toBeVisible();
  });

  it('⚠ declined says nothing about being seen — no missed-call item follows "Not now"', () => {
    const { container } = render(
      <CallNowEndedCard {...BASE} outcome="declined" calleeLabel="Dana" />
    );
    expect(screen.getByText(CALL_NOW_COPY.declinedClient('Dana'))).toBeVisible();
    expect(container.textContent ?? '').not.toMatch(/will see that you called/);

    const expert = render(
      <CallNowEndedCard {...BASE} outcome="declined" copyArm="expert" bookInPage={false} />
    );
    expect(expert.container.textContent ?? '').not.toMatch(/will see that you called/);
  });

  it('unanswered still tells the caller the other side will see the call', () => {
    const container = renderCard({
      copyArm: 'expert',
      calleeLabel: 'Northwind',
      bookInPage: false,
    });

    expect(container.textContent ?? '').toMatch(/will see that you called/);
  });

  it('expert arm: names the company and has no message box', () => {
    renderCard({ copyArm: 'expert', calleeLabel: 'Northwind', bookInPage: false });

    expect(screen.getByText(CALL_NOW_COPY.noAnswerExpert('Northwind'))).toBeVisible();
    expect(screen.queryByText(CALL_NOW_COPY.noAnswerClient('Northwind'))).toBeNull();
    expect(screen.queryByRole('textbox')).toBeNull();
  });

  it('expert arm, declined: renders no body at all', () => {
    renderCard({ outcome: 'declined', copyArm: 'expert', calleeLabel: 'Northwind' });

    expect(screen.queryByRole('status')).toBeNull();
  });

  it('client with a bookable expert: Book a time (filled) and Back to the case', () => {
    renderCard();

    expect(screen.getByRole('link', { name: CALL_NOW_COPY.bookInstead })).toHaveAttribute(
      'href',
      `/cases/${ENGAGEMENT_ID}?book=1`
    );
    expect(screen.getByRole('link', { name: CALL_NOW_COPY.backToCase })).toHaveAttribute(
      'href',
      `/cases/${ENGAGEMENT_ID}`
    );
  });

  it('⚠ Book a time tracks the book-instead event as no_answer, for declined and unanswered alike', async () => {
    const user = userEvent.setup();
    const { unmount } = render(<CallNowEndedCard {...BASE} />);
    await user.click(screen.getByRole('link', { name: CALL_NOW_COPY.bookInstead }));
    expect(track).toHaveBeenCalledWith(CALL_NOW_EVENTS.BOOK_INSTEAD_CLICKED, {
      attempt_id: ATTEMPT_ID,
      lens: 'client',
      from: 'no_answer',
      surface: 'mobile',
    });
    unmount();

    render(<CallNowEndedCard {...BASE} outcome="declined" />);
    await user.click(screen.getByRole('link', { name: CALL_NOW_COPY.bookInstead }));
    expect(track).toHaveBeenCalledTimes(2);
  });

  it('a ring with no persisted attempt id tracks nothing on Book a time', async () => {
    render(<CallNowEndedCard {...BASE} attemptId={null} />);

    await userEvent.setup().click(screen.getByRole('link', { name: CALL_NOW_COPY.bookInstead }));

    expect(track).not.toHaveBeenCalled();
  });

  it('⚠ no Book a time when the expert is not bookable, or on the expert arm', () => {
    const { unmount } = render(<CallNowEndedCard {...BASE} bookInPage={false} />);
    expect(screen.queryByRole('link', { name: CALL_NOW_COPY.bookInstead })).toBeNull();
    expect(screen.getByRole('link', { name: CALL_NOW_COPY.backToCase })).toBeVisible();
    unmount();

    render(<CallNowEndedCard {...BASE} copyArm="expert" bookInPage />);
    expect(screen.queryByRole('link', { name: CALL_NOW_COPY.bookInstead })).toBeNull();
  });

  it('⚠ has no Cancel, carries no money, and passes axe', async () => {
    const container = renderCard();

    expect(screen.queryByRole('button', { name: /cancel/i })).toBeNull();
    expect(container.textContent ?? '').not.toMatch(/A\$|\/min/);
    expect(await axe(container)).toHaveNoViolations();
  });

  it('exposes the heading for focus', () => {
    const headingRef = createRef<HTMLHeadingElement>();
    render(<CallNowEndedCard {...BASE} headingRef={headingRef} />);

    expect(headingRef.current).toBe(
      screen.getByRole('heading', { name: CALL_NOW_COPY.noAnswerTitle('Dana') })
    );
  });

  describe.each(['unanswered', 'declined'] as const)('message box, %s', (outcome) => {
    it('shows the label, placeholder and Send for the client caller', () => {
      renderCard({ outcome });

      expect(screen.getByLabelText(MISSED_CALL_COPY.leaveLabel('Dana'))).toBeVisible();
      expect(screen.getByPlaceholderText(MISSED_CALL_COPY.leavePlaceholder)).toBeVisible();
      expect(screen.getByRole('button', { name: MISSED_CALL_COPY.send })).toBeVisible();
    });

    it('an empty Send shows the inline error, keeps focus and posts nothing', async () => {
      renderCard({ outcome });
      const user = userEvent.setup();

      await user.click(screen.getByRole('button', { name: MISSED_CALL_COPY.send }));

      const field = screen.getByLabelText(MISSED_CALL_COPY.leaveLabel('Dana'));
      expect(screen.getByText(MISSED_CALL_COPY.emptyError)).toBeVisible();
      expect(field).toHaveAttribute('aria-invalid', 'true');
      expect(field).toHaveFocus();
      expect(mockPostCaseMessage).not.toHaveBeenCalled();
    });

    it('sends with the ring id, then shows the sent block, a toast and the event', async () => {
      mockPostCaseMessage.mockResolvedValue({ success: true, message: {} });
      renderCard({ outcome });
      const user = userEvent.setup();

      await user.type(screen.getByLabelText(MISSED_CALL_COPY.leaveLabel('Dana')), 'Call me back');
      await user.click(screen.getByRole('button', { name: MISSED_CALL_COPY.send }));

      expect(mockPostCaseMessage).toHaveBeenCalledWith({
        engagementId: ENGAGEMENT_ID,
        body: 'Call me back',
        missedCallRingId: RING_ID,
      });
      expect(await screen.findByText(MISSED_CALL_COPY.sent('Dana'))).toBeVisible();
      expect(screen.getByText('“Call me back”')).toBeVisible();
      expect(
        screen.getByText(MISSED_CALL_COPY.sent('Dana')).closest('[role="status"]')
      ).toHaveFocus();
      expect(screen.queryByRole('textbox')).toBeNull();
      expect(mockToastSuccess).toHaveBeenCalledWith('Message sent');
      expect(track).toHaveBeenCalledWith(CALL_NOW_EVENTS.MESSAGE_LEFT, {
        outcome: outcome === 'unanswered' ? 'no_answer' : 'declined',
        attempt_id: ATTEMPT_ID,
      });
    });

    it('a failed send toasts the error and keeps the draft', async () => {
      mockPostCaseMessage.mockResolvedValue({ success: false, error: 'This case is closed.' });
      renderCard({ outcome });
      const user = userEvent.setup();

      await user.type(screen.getByLabelText(MISSED_CALL_COPY.leaveLabel('Dana')), 'Hello');
      await user.click(screen.getByRole('button', { name: MISSED_CALL_COPY.send }));

      expect(await screen.findByLabelText(MISSED_CALL_COPY.leaveLabel('Dana'))).toHaveValue(
        'Hello'
      );
      expect(mockToastError).toHaveBeenCalledWith('This case is closed.');
      expect(mockToastSuccess).not.toHaveBeenCalled();
      expect(track).not.toHaveBeenCalled();
    });
  });

  it('a thrown send reports to Sentry, toasts and keeps the draft', async () => {
    mockPostCaseMessage.mockRejectedValue(new Error('network'));
    renderCard();
    const user = userEvent.setup();

    await user.type(screen.getByLabelText(MISSED_CALL_COPY.leaveLabel('Dana')), 'Hello');
    await user.click(screen.getByRole('button', { name: MISSED_CALL_COPY.send }));

    await vi.waitFor(() => expect(mockToastError).toHaveBeenCalled());
    expect(mockCaptureException).toHaveBeenCalled();
    expect(screen.getByLabelText(MISSED_CALL_COPY.leaveLabel('Dana'))).toHaveValue('Hello');
  });
});
