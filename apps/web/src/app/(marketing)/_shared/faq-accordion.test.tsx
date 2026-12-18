import { describe, expect, it, vi, beforeEach } from 'vitest';
import userEvent from '@testing-library/user-event';
import { render, screen } from '@/test/utils';
import { axe } from '@/test/axe';
import { track, MARKETING_PAGE_EVENTS } from '@/lib/analytics';
import { FaqAccordion } from './faq-accordion';

const mockTrack = vi.mocked(track);

const ITEMS = [
  { question: 'First question?', answer: 'First answer.' },
  { question: 'Second question?', answer: 'Second answer.' },
  { question: 'Third question?', answer: 'Third answer.' },
] as const;

beforeEach(() => {
  vi.clearAllMocks();
});

function questionButton(name: string): HTMLElement {
  return screen.getByRole('button', { name: new RegExp(name) });
}

describe('FaqAccordion', () => {
  it('opens the first item by default and leaves the others closed', () => {
    render(<FaqAccordion page="pricing" items={ITEMS} />);

    expect(questionButton('First question')).toHaveAttribute('aria-expanded', 'true');
    expect(questionButton('Second question')).toHaveAttribute('aria-expanded', 'false');
    expect(questionButton('Third question')).toHaveAttribute('aria-expanded', 'false');
    expect(screen.getByText('First answer.')).toBeVisible();
    expect(screen.getByText('Second answer.')).not.toBeVisible();
  });

  it('wraps each question button in an h3', () => {
    render(<FaqAccordion page="pricing" items={ITEMS} />);
    expect(screen.getAllByRole('heading', { level: 3 })).toHaveLength(3);
  });

  it('opening another item closes the first (one at a time)', async () => {
    const user = userEvent.setup();
    render(<FaqAccordion page="pricing" items={ITEMS} />);

    await user.click(questionButton('Second question'));

    expect(questionButton('Second question')).toHaveAttribute('aria-expanded', 'true');
    expect(questionButton('First question')).toHaveAttribute('aria-expanded', 'false');
    expect(screen.getByText('Second answer.')).toBeVisible();
    expect(screen.getByText('First answer.')).not.toBeVisible();
  });

  it('clicking the open item closes it, so every item can be closed', async () => {
    const user = userEvent.setup();
    render(<FaqAccordion page="pricing" items={ITEMS} />);

    await user.click(questionButton('First question'));

    for (const button of screen.getAllByRole('button')) {
      expect(button).toHaveAttribute('aria-expanded', 'false');
    }
  });

  it('keeps every answer in the DOM, and aria-controls resolves to its answer', () => {
    render(<FaqAccordion page="pricing" items={ITEMS} />);

    for (const [index, item] of ITEMS.entries()) {
      const button = screen.getAllByRole('button')[index];
      const panelId = button?.getAttribute('aria-controls') ?? '';
      const panel = document.getElementById(panelId);
      expect(panel).not.toBeNull();
      expect(panel).toHaveTextContent(item.answer);
    }
  });

  it('shows + on a closed item and − on the open one, both hidden from assistive tech', () => {
    render(<FaqAccordion page="pricing" items={ITEMS} />);
    const icons = document.querySelectorAll('.mk4-faq-icon');
    expect(icons[0]).toHaveTextContent('−');
    expect(icons[1]).toHaveTextContent('+');
    for (const icon of icons) {
      expect(icon).toHaveAttribute('aria-hidden', 'true');
    }
  });

  it('reports faq_toggled with the 0-based index and the state after the click', async () => {
    const user = userEvent.setup();
    render(<FaqAccordion page="how-it-works" items={ITEMS} />);

    await user.click(questionButton('Third question'));
    expect(mockTrack).toHaveBeenLastCalledWith(MARKETING_PAGE_EVENTS.FAQ_TOGGLED, {
      page: 'how-it-works',
      question_index: 2,
      expanded: true,
    });

    await user.click(questionButton('Third question'));
    expect(mockTrack).toHaveBeenLastCalledWith(MARKETING_PAGE_EVENTS.FAQ_TOGGLED, {
      page: 'how-it-works',
      question_index: 2,
      expanded: false,
    });
    expect(mockTrack).toHaveBeenCalledTimes(2);
  });

  it('has no axe violations', async () => {
    const { container } = render(<FaqAccordion page="pricing" items={ITEMS} />);
    expect(await axe(container)).toHaveNoViolations();
  });
});
