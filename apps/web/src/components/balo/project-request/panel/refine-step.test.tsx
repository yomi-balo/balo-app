import { describe, it, expect, vi } from 'vitest';
import { render, screen, within } from '@/test/utils';
import userEvent from '@testing-library/user-event';
import { axe } from '@/test/axe';
import type { ProjectBriefParseFacts } from '@balo/shared/project-requests';

vi.mock('@/components/balo/rich-text-editor', () => ({
  RichTextViewer: ({ value }: { value: string }) => <div data-testid="rt-viewer">{value}</div>,
}));

import { initialBriefRefine, type BriefRefineDraft } from './brief-refine';
import { RefineStep } from './refine-step';
import type { ProjectDraft } from './use-project-draft';

const DRAFT: ProjectDraft = {
  routing: 'direct',
  describeText: '',
  title: 'Lead routing rebuild',
  descriptionHtml: '<p>Rebuild lead routing in Flow.</p>',
  tagIds: ['t1'],
  productIds: ['p1'],
  documents: [
    {
      r2Key: 'project-documents/c/u/k',
      fileName: 'spec.pdf',
      contentType: 'application/pdf',
      sizeBytes: 2048,
    },
  ],
  sharedDocumentKeys: [],
  manualDocumentKeys: [],
  budgetMinCents: null,
  budgetMaxCents: null,
  timeline: 'Before 1 July 2027',
  caseFileSelections: {},
  caseBriefSnapshot: null,
  source: 'ai',
  seededFrom: null,
  briefRefine: null,
};

const PARSE: ProjectBriefParseFacts = {
  facts: {
    salesforce_status: { value: 'in_use', basis: 'assumed' },
    deadline: { basis: 'assumed' },
  },
  deadline: {
    date: '2027-07-01',
    noFixedDate: false,
    quote: 'new financial year',
    basis: 'assumed',
  },
  quickQuestions: ['user_count'],
};

function pickers() {
  return {
    taxonomies: {
      tags: {
        groups: [{ id: 'g1', name: 'Foundational', items: [{ id: 't1', name: 'Migration' }] }],
      },
      products: {
        groups: [{ id: 'c1', name: 'Clouds', items: [{ id: 'p1', name: 'Sales Cloud' }] }],
      },
    },
    tagIdSet: new Set(['t1']),
    productIdSet: new Set(['p1']),
    tagNameMap: { t1: 'Migration' },
    productNameMap: { p1: 'Sales Cloud' },
    onToggleTag: vi.fn(),
    onToggleProduct: vi.fn(),
    onClearTags: vi.fn(),
    onClearProducts: vi.fn(),
    tagsLoading: false,
    tagsError: false,
    productsLoading: false,
    productsError: false,
    onRetry: vi.fn(),
  };
}

function setup(
  overrides: Partial<React.ComponentProps<typeof RefineStep>> = {},
  refine: BriefRefineDraft = initialBriefRefine(PARSE)
) {
  const props: React.ComponentProps<typeof RefineStep> = {
    draft: DRAFT,
    refine,
    recordsVisible: false,
    question: 'user_count',
    questionsDone: false,
    onPickFact: vi.fn(),
    onSetDeadline: vi.fn(),
    onAnswerQuestion: vi.fn(),
    onSkipQuestion: vi.fn(),
    initialOpenFact: null,
    onEditBrief: vi.fn(),
    aiBanner: <div>AI banner</div>,
    generationError: undefined,
    isGenerating: false,
    pickers: pickers(),
    unmatchedTagLabels: [],
    unmatchedProductLabels: [],
    budget: {
      budgetDollarsValue: (cents) => (cents === null ? '' : String(cents / 100)),
      onBudgetChange: vi.fn(),
      rangeInvalid: false,
    },
    expertName: 'Priya Sharma',
    expertInitials: 'PS',
    uploading: false,
    error: null,
    ...overrides,
  };
  return { props, ...render(<RefineStep {...props} />) };
}

describe('RefineStep', () => {
  it('shows the facts with Assumed tags, and "Not given yet" for what is missing', () => {
    setup();
    expect(screen.getByRole('heading', { name: "Here's your draft brief" })).toBeInTheDocument();
    expect(screen.getByText('Already in use')).toBeInTheDocument();
    expect(screen.getByText('Before 1 July 2027')).toBeInTheDocument();
    expect(screen.getAllByText('Assumed')).toHaveLength(2);
    expect(screen.getAllByText('Not given yet')).toHaveLength(2);
    expect(screen.queryByText('Records to move')).not.toBeInTheDocument();
  });

  it('shows Records to move when it applies', () => {
    setup({ recordsVisible: true });
    expect(screen.getByText('Records to move')).toBeInTheDocument();
  });

  it('answers a fact in place', async () => {
    const user = userEvent.setup();
    const { props } = setup();
    await user.click(screen.getByRole('button', { name: 'Change Salesforce today' }));
    await user.click(screen.getByRole('button', { name: 'Not yet' }));
    expect(props.onPickFact).toHaveBeenCalledWith('salesforce_status', 'not_yet');
  });

  it('answers the deadline with the suggested date, No fixed date or typed text', async () => {
    const user = userEvent.setup();
    const { props } = setup();
    await user.click(screen.getByRole('button', { name: 'Change Deadline' }));
    expect(screen.getByRole('button', { name: 'Before 1 July 2027' })).toHaveAttribute(
      'aria-pressed',
      'true'
    );
    await user.click(screen.getByRole('button', { name: 'No fixed date' }));
    expect(props.onSetDeadline).toHaveBeenCalledWith('No fixed date');
  });

  it('opens one row at a time, and can arrive with one open', async () => {
    const user = userEvent.setup();
    setup({ initialOpenFact: 'deadline' });
    expect(screen.getByRole('button', { name: 'Close Deadline' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Change Salesforce today' }));
    expect(screen.getByRole('button', { name: 'Change Deadline' })).toHaveAttribute(
      'aria-expanded',
      'false'
    );
  });

  it('edits the budget, which is never assumed', async () => {
    const user = userEvent.setup();
    const { props } = setup();
    const row = screen.getByRole('button', { name: 'Add Budget' });
    await user.click(row);
    await user.type(screen.getByLabelText('Max budget (A$)'), '5');
    expect(props.budget.onBudgetChange).toHaveBeenCalledWith('budgetMaxCents', '5');
    expect(within(document.body).getAllByText('Assumed')).toHaveLength(2);
  });

  it('explains an invalid budget range', async () => {
    const user = userEvent.setup();
    setup({
      budget: {
        budgetDollarsValue: () => '',
        onBudgetChange: vi.fn(),
        rangeInvalid: true,
      },
    });
    await user.click(screen.getByRole('button', { name: 'Add Budget' }));
    expect(screen.getByRole('alert')).toHaveTextContent('Max budget must be at least the minimum.');
  });

  it('removes a chip in place and offers the pickers to add more', async () => {
    const user = userEvent.setup();
    const { props } = setup();
    await user.click(screen.getByRole('button', { name: 'Remove Migration' }));
    expect(props.pickers.onToggleTag).toHaveBeenCalledWith('t1');
    await user.click(screen.getByRole('button', { name: 'Remove Sales Cloud' }));
    expect(props.pickers.onToggleProduct).toHaveBeenCalledWith('p1');
    await user.click(screen.getByRole('button', { name: 'Add type of work' }));
    expect(screen.getByPlaceholderText('Filter project types…')).toBeInTheDocument();
    expect(screen.getByPlaceholderText('Filter products…')).toBeInTheDocument();
  });

  it('names and wires the type-of-work toggle, and words the suggestion neutrally', async () => {
    const user = userEvent.setup();
    setup();
    expect(screen.getByText('Suggested from your description')).toBeInTheDocument();
    const toggle = screen.getByRole('button', { name: 'Add type of work' });
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    await user.click(toggle);
    const close = screen.getByRole('button', { name: 'Close type of work' });
    const controlled = close.getAttribute('aria-controls');
    expect(controlled).not.toBeNull();
    expect(document.getElementById(controlled ?? '')).not.toBeNull();
  });

  it('keeps the unmatched-label note, the files and who it goes to', () => {
    setup({ unmatchedTagLabels: ['sandbox refresh'] });
    expect(
      screen.getByText(/Also mentioned but not in our list: sandbox refresh/)
    ).toBeInTheDocument();
    expect(screen.getByText('spec.pdf')).toBeInTheDocument();
    expect(screen.getByText('Going to Priya Sharma')).toBeInTheDocument();
  });

  it('renders the expert-unavailable notice, the generation error and the submit error', () => {
    setup({
      unavailableNotice: <p>Priya isn&apos;t taking on new work right now.</p>,
      generationError: <p>We couldn&apos;t redraft your brief.</p>,
      error: 'Something went wrong.',
      uploading: true,
    });
    expect(screen.getByText(/isn't taking on new work/)).toBeInTheDocument();
    expect(screen.getByText(/couldn't redraft/)).toBeInTheDocument();
    expect(screen.getByRole('alert')).toHaveTextContent('Something went wrong.');
    expect(screen.getByText('Finishing uploads…')).toBeInTheDocument();
  });

  it('notes that the description may be out of date after a stated fact changed', async () => {
    const user = userEvent.setup();
    const { props } = setup({}, { ...initialBriefRefine(PARSE), staleStated: ['user_count'] });
    expect(screen.getByText(/may still mention the old answer/)).toBeInTheDocument();
    await user.click(
      within(screen.getByText(/may still mention the old answer/)).getByRole('button', {
        name: 'Edit',
      })
    );
    expect(props.onEditBrief).toHaveBeenCalled();
  });

  it('swaps the description for a skeleton while a regenerate runs', () => {
    setup({ isGenerating: true });
    expect(screen.queryByTestId('rt-viewer')).not.toBeInTheDocument();
  });

  it('hides the question card when nothing was queued, and shows the closing card when done', () => {
    const { rerender, props } = setup({ question: null });
    expect(screen.queryByText('One quick question')).not.toBeInTheDocument();
    rerender(<RefineStep {...props} questionsDone />);
    expect(screen.getByText("That's all we need")).toBeInTheDocument();
  });

  it('has no axe violations', async () => {
    const { container } = setup();
    expect(await axe(container)).toHaveNoViolations();
  });

  it('lets long values and chips wrap at 375px', () => {
    const { container } = setup();
    expect(container.querySelector('.flex-wrap.min-w-0')).not.toBeNull();
    expect(container.querySelector('.min-w-0.break-words')).not.toBeNull();
  });
});
