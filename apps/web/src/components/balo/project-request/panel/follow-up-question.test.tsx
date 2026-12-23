import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@/test/utils';
import userEvent from '@testing-library/user-event';
import { axe } from '@/test/axe';
import {
  PROJECT_BRIEF_FALLBACK_FOLLOW_UP_QUESTION,
  type ProjectBriefFollowUp,
} from '@balo/shared/project-requests';
import { DESCRIBE_COPY } from './constants';
import { FollowUpQuestion, type FollowUpQuestionProps } from './follow-up-question';

const FOLLOW_UP: ProjectBriefFollowUp = {
  topic: 'teams_and_headcount',
  question: 'Which teams will use it?',
  options: ['Sales', 'Marketing'],
  allowMultiple: true,
};

const HANDLERS = { onEdit: vi.fn(), onSubmit: vi.fn(), onUseForm: vi.fn() };

function renderQuestion(overrides: Partial<FollowUpQuestionProps> = {}) {
  return render(
    <FollowUpQuestion
      describeText="Move off HubSpot"
      documentCount={0}
      followUp={FOLLOW_UP}
      {...HANDLERS}
      {...overrides}
    />
  );
}

const draftButton = (): HTMLElement => screen.getByRole('button', { name: DESCRIBE_COPY.draft });

describe('FollowUpQuestion', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('focuses the heading and summarises the typed text', () => {
    renderQuestion();
    expect(screen.getByRole('heading', { name: DESCRIBE_COPY.questionHeading })).toHaveFocus();
    expect(screen.getByText('Move off HubSpot')).toBeInTheDocument();
  });

  it.each([
    [1, '1 file'],
    [2, '2 files'],
  ])('summarises %i attached and no text as "%s"', (documentCount, summary) => {
    renderQuestion({ describeText: '  ', documentCount });
    expect(screen.getByText(summary)).toBeInTheDocument();
  });

  it('toggles several options and submits them with the free text', async () => {
    const user = userEvent.setup();
    renderQuestion();
    expect(screen.getByText(DESCRIBE_COPY.chooseMany)).toBeInTheDocument();
    expect(draftButton()).toBeDisabled();

    const sales = screen.getByRole('button', { name: 'Sales' });
    await user.click(sales);
    expect(sales).toHaveAttribute('aria-pressed', 'true');
    await user.click(sales);
    expect(sales).toHaveAttribute('aria-pressed', 'false');
    expect(draftButton()).toBeDisabled();

    await user.click(sales);
    await user.click(screen.getByRole('button', { name: 'Something else' }));
    await user.type(screen.getByLabelText(DESCRIBE_COPY.freeTextLabel), '12 people');
    await user.click(draftButton());

    expect(HANDLERS.onSubmit).toHaveBeenCalledWith({
      selected: ['Sales', 'Something else'],
      text: '12 people',
    });
  });

  it('does not draft from "Something else" alone', async () => {
    const user = userEvent.setup();
    renderQuestion();

    await user.click(screen.getByRole('button', { name: 'Something else' }));

    expect(draftButton()).toBeDisabled();
  });

  it('keeps the question, its summary and the answer out of session replay', () => {
    renderQuestion();

    for (const element of [
      screen.getByText('Move off HubSpot'),
      screen.getByRole('button', { name: 'Sales' }),
      screen.getByLabelText(DESCRIBE_COPY.freeTextLabel),
    ]) {
      expect(element.closest('.ph-no-capture')).not.toBeNull();
    }
  });

  it('offers radios when only one option can apply', async () => {
    const user = userEvent.setup();
    renderQuestion({ followUp: { ...FOLLOW_UP, allowMultiple: false } });
    expect(screen.getByRole('radiogroup', { name: FOLLOW_UP.question })).toBeInTheDocument();
    expect(screen.getByText(DESCRIBE_COPY.chooseOne)).toBeInTheDocument();
    expect(screen.getAllByRole('radio')).toHaveLength(3);

    await user.click(screen.getByRole('radio', { name: 'Sales' }));
    await user.click(screen.getByRole('radio', { name: 'Marketing' }));

    expect(screen.getByRole('radio', { name: 'Sales' })).not.toBeChecked();
    expect(screen.getByRole('radio', { name: 'Marketing' })).toBeChecked();
    await user.click(draftButton());
    expect(HANDLERS.onSubmit).toHaveBeenCalledWith({ selected: ['Marketing'], text: '' });
  });

  it('asks the fallback question with a text box and no options', async () => {
    const user = userEvent.setup();
    renderQuestion({ followUp: null });

    expect(screen.queryByRole('radio')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Something else' })).not.toBeInTheDocument();
    await user.type(
      screen.getByRole('textbox', { name: PROJECT_BRIEF_FALLBACK_FOLLOW_UP_QUESTION }),
      'Lead routing'
    );
    await user.click(draftButton());

    expect(HANDLERS.onSubmit).toHaveBeenCalledWith({ selected: [], text: 'Lead routing' });
  });

  it('wires Edit and "Use the form instead"', async () => {
    const user = userEvent.setup();
    renderQuestion();
    await user.click(screen.getByRole('button', { name: DESCRIBE_COPY.edit }));
    await user.click(screen.getByRole('button', { name: DESCRIBE_COPY.useForm }));
    expect(HANDLERS.onEdit).toHaveBeenCalledTimes(1);
    expect(HANDLERS.onUseForm).toHaveBeenCalledTimes(1);
  });

  it('hands "Use the form instead" the picked options and typed text', async () => {
    const user = userEvent.setup();
    renderQuestion();
    await user.click(screen.getByRole('button', { name: 'Sales' }));
    await user.click(screen.getByRole('button', { name: 'Something else' }));
    await user.type(screen.getByRole('textbox'), 'Service too');
    await user.click(screen.getByRole('button', { name: DESCRIBE_COPY.useForm }));

    expect(HANDLERS.onUseForm).toHaveBeenCalledWith('Sales\nService too');
  });

  it.each([[[]], [['Something else']]])(
    'hands "Use the form instead" an empty answer when only %j is picked',
    async (picked) => {
      const user = userEvent.setup();
      renderQuestion();
      for (const name of picked) {
        await user.click(screen.getByRole('button', { name }));
      }
      await user.click(screen.getByRole('button', { name: DESCRIBE_COPY.useForm }));

      expect(HANDLERS.onUseForm).toHaveBeenCalledWith('');
    }
  );

  it.each([true, false])('has no accessibility violations (allowMultiple %s)', async (allow) => {
    const { container } = renderQuestion({ followUp: { ...FOLLOW_UP, allowMultiple: allow } });
    expect(await axe(container)).toHaveNoViolations();
  });
});
