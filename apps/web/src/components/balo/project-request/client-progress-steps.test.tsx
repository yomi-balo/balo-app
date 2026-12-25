import { describe, it, expect } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import { axe } from '@/test/axe';
import { ClientStatusStepper, ProgressSteps } from './client-progress-steps';

const STEPS = [{ label: 'Brief sent' }, { label: 'Under review' }, { label: 'Project starts' }];

describe('ProgressSteps', () => {
  it('names the list and renders one item per step', () => {
    render(<ProgressSteps label="Project progress" steps={STEPS} at={1} />);
    const list = screen.getByRole('list', { name: 'Project progress' });
    expect(within(list).getAllByRole('listitem')).toHaveLength(3);
  });

  it('marks only the current step with aria-current and reads earlier steps as done', () => {
    render(<ProgressSteps label="Project progress" steps={STEPS} at={1} />);
    const [first, second, third] = screen.getAllByRole('listitem');
    expect(first).not.toHaveAttribute('aria-current');
    expect(first).toHaveTextContent('Done');
    expect(second).toHaveAttribute('aria-current', 'step');
    expect(second).not.toHaveTextContent('Done');
    expect(third).not.toHaveAttribute('aria-current');
    expect(third).not.toHaveTextContent('Done');
  });

  it('reads every step as done, with no current step, once at equals the step count', () => {
    render(<ProgressSteps label="Project progress" steps={STEPS} at={STEPS.length} />);
    const items = screen.getAllByRole('listitem');
    for (const item of items) {
      expect(item).toHaveTextContent('Done');
      expect(item).not.toHaveAttribute('aria-current');
    }
  });

  it('renders an optional hint under the label', () => {
    render(
      <ProgressSteps
        label="What happens next"
        steps={[
          { label: 'Brief sent' },
          { label: 'Meet', hint: 'Usually within one business day' },
        ]}
        at={1}
      />
    );
    expect(screen.getByText('Usually within one business day')).toBeInTheDocument();
  });

  it('has no axe violations', async () => {
    const { container } = render(<ProgressSteps label="Project progress" steps={STEPS} at={1} />);
    expect(await axe(container)).toHaveNoViolations();
  });
});

describe('ClientStatusStepper', () => {
  it('renders the five steps for a match request', () => {
    render(
      <ClientStatusStepper status="eoi_submitted" directExpertFirstName={null} hasLiveExpert />
    );
    const list = screen.getByRole('list', { name: 'Project progress' });
    expect(within(list).getAllByRole('listitem')).toHaveLength(5);
    expect(screen.getByText('Meet your experts').closest('li')).toHaveAttribute(
      'aria-current',
      'step'
    );
  });

  it('renders the four direct steps, naming the expert', () => {
    render(<ClientStatusStepper status="requested" directExpertFirstName="Priya" hasLiveExpert />);
    expect(screen.getAllByRole('listitem')).toHaveLength(4);
    expect(screen.getByText('Priya is reviewing')).toBeInTheDocument();
  });

  it('renders nothing for a closed request', () => {
    const { container } = render(
      <ClientStatusStepper status="closed" directExpertFirstName={null} hasLiveExpert />
    );
    expect(container).toBeEmptyDOMElement();
  });
});
