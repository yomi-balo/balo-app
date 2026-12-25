import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@/test/utils';
import userEvent from '@testing-library/user-event';
import { QuickQuestionCard } from './quick-question-card';

const OPTIONS = [
  { value: 'under_10', label: 'Under 10' },
  { value: '10_to_50', label: '10 to 50' },
];

describe('QuickQuestionCard', () => {
  it('renders nothing when no question was ever queued', () => {
    const { container } = render(
      <QuickQuestionCard
        question={null}
        done={false}
        options={[]}
        onAnswer={vi.fn()}
        onSkip={vi.fn()}
      />
    );
    expect(container.querySelector('section')).toBeNull();
    expect(container.querySelector('[aria-live="polite"]')).toBeEmptyDOMElement();
  });

  it('shows one question with its choices and a polite live region', async () => {
    const user = userEvent.setup();
    const onAnswer = vi.fn();
    render(
      <QuickQuestionCard
        question="user_count"
        done={false}
        options={OPTIONS}
        onAnswer={onAnswer}
        onSkip={vi.fn()}
      />
    );
    expect(screen.getByText('One quick question')).toBeInTheDocument();
    expect(
      screen.getByRole('heading', { name: 'Roughly how many people will use Salesforce?' })
    ).toBeInTheDocument();
    expect(document.querySelector('[aria-live="polite"] section')).not.toBeNull();
    await user.click(screen.getByRole('button', { name: '10 to 50' }));
    expect(onAnswer).toHaveBeenCalledWith('10_to_50');
  });

  it('skips on request', async () => {
    const user = userEvent.setup();
    const onSkip = vi.fn();
    render(
      <QuickQuestionCard
        question="user_count"
        done={false}
        options={OPTIONS}
        onAnswer={vi.fn()}
        onSkip={onSkip}
      />
    );
    await user.click(screen.getByRole('button', { name: 'Skip' }));
    expect(onSkip).toHaveBeenCalledOnce();
  });

  it('offers a typed answer for the deadline only', () => {
    const { rerender } = render(
      <QuickQuestionCard
        question="deadline"
        done={false}
        options={[{ value: 'No fixed date', label: 'No fixed date' }]}
        onAnswer={vi.fn()}
        onSkip={vi.fn()}
      />
    );
    expect(screen.getByRole('button', { name: 'Type your own' })).toBeInTheDocument();
    rerender(
      <QuickQuestionCard
        question="user_count"
        done={false}
        options={OPTIONS}
        onAnswer={vi.fn()}
        onSkip={vi.fn()}
      />
    );
    expect(screen.queryByRole('button', { name: 'Type your own' })).not.toBeInTheDocument();
  });

  it("closes with That's all we need once the last question is answered", () => {
    render(
      <QuickQuestionCard question={null} done options={[]} onAnswer={vi.fn()} onSkip={vi.fn()} />
    );
    expect(screen.getByRole('heading', { name: "That's all we need" })).toBeInTheDocument();
    expect(screen.getByText('Your brief below is up to date.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Skip' })).not.toBeInTheDocument();
  });

  it('moves focus to the next question heading once one is answered or skipped', () => {
    const { rerender } = render(
      <QuickQuestionCard
        question="user_count"
        done={false}
        options={OPTIONS}
        onAnswer={vi.fn()}
        onSkip={vi.fn()}
      />
    );
    expect(document.body).toHaveFocus();
    rerender(
      <QuickQuestionCard
        question="records_to_move"
        done={false}
        options={OPTIONS}
        onAnswer={vi.fn()}
        onSkip={vi.fn()}
      />
    );
    expect(
      screen.getByRole('heading', { name: 'Roughly how many records need to move?' })
    ).toHaveFocus();
    rerender(
      <QuickQuestionCard question={null} done options={[]} onAnswer={vi.fn()} onSkip={vi.fn()} />
    );
    expect(screen.getByRole('heading', { name: "That's all we need" })).toHaveFocus();
  });
});
