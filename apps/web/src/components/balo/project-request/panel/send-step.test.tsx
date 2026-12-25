import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@/test/utils';
import userEvent from '@testing-library/user-event';
import { axe } from '@/test/axe';
import type { ProjectBriefParseFacts } from '@balo/shared/project-requests';

vi.mock('@/components/balo/rich-text-editor', () => ({
  RichTextViewer: ({ value }: { value: string }) => <div data-testid="rt-viewer">{value}</div>,
}));

import { initialBriefRefine } from './brief-refine';
import { SendStep } from './send-step';
import type { ProjectDraft } from './use-project-draft';

const DRAFT: ProjectDraft = {
  routing: 'direct',
  describeText: '',
  title: 'Lead routing rebuild',
  descriptionHtml: '<p>Rebuild lead routing in Flow.</p>',
  tagIds: ['t1'],
  productIds: ['p1'],
  documents: [],
  sharedDocumentKeys: [],
  manualDocumentKeys: [],
  budgetMinCents: 4500000,
  budgetMaxCents: 7000000,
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
  quickQuestions: [],
};

function setup(overrides: Partial<React.ComponentProps<typeof SendStep>> = {}) {
  const props: React.ComponentProps<typeof SendStep> = {
    draft: DRAFT,
    refine: initialBriefRefine(PARSE),
    recordsVisible: false,
    recipient: { kind: 'match' },
    tagNameMap: { t1: 'Migration' },
    productNameMap: { p1: 'Sales Cloud' },
    onChangeDeadline: vi.fn(),
    onEditBrief: vi.fn(),
    onFixBlocker: vi.fn(),
    blocker: null,
    uploading: false,
    error: null,
    ...overrides,
  };
  return { props, ...render(<SendStep {...props} />) };
}

describe('SendStep', () => {
  it('addresses Balo for a match request', () => {
    setup();
    expect(screen.getByRole('heading', { name: 'Ready to send to Balo?' })).toBeInTheDocument();
    expect(screen.getByText('Balo reviews your brief.')).toBeInTheDocument();
  });

  it('names the expert for a direct request, and never says it is going to Balo', () => {
    const { container } = setup({ recipient: { kind: 'direct', firstName: 'Priya' } });
    expect(screen.getByRole('heading', { name: 'Ready to send to Priya?' })).toBeInTheDocument();
    expect(screen.getByText(/Priya reads your brief/)).toBeInTheDocument();
    expect(container).not.toHaveTextContent(/Balo/);
  });

  it('goes neutral, and still never says Balo, while the direct expert cannot take it', () => {
    const { container } = setup({ recipient: { kind: 'direct', firstName: null } });
    expect(
      screen.getByRole('heading', { name: 'Ready to send your request?' })
    ).toBeInTheDocument();
    expect(screen.getByText('Your expert reads your brief.')).toBeInTheDocument();
    expect(container).not.toHaveTextContent(/Balo/);
  });

  it('keeps the Assumed tag on a fact the client did not confirm', () => {
    setup();
    expect(screen.getByText('Already in use')).toBeInTheDocument();
    expect(screen.getAllByText('Assumed')).toHaveLength(2);
  });

  it('drops the tag once the client confirmed the fact', () => {
    const refine = initialBriefRefine({
      ...PARSE,
      facts: { salesforce_status: { value: 'in_use', basis: 'confirmed' } },
    });
    setup({ refine });
    expect(screen.queryByText('Assumed')).not.toBeInTheDocument();
  });

  it('shows the budget, the type of work and the products read-only', () => {
    setup();
    expect(screen.getByText('A$45,000 – A$70,000')).toBeInTheDocument();
    expect(screen.getByText('Migration')).toBeInTheDocument();
    expect(screen.getByText('Sales Cloud')).toBeInTheDocument();
  });

  it('asks whether a worked-out deadline is right, and Change goes back to it', async () => {
    const user = userEvent.setup();
    const { props } = setup();
    expect(
      screen.getByText("We read 'new financial year' as 1 July 2027. Is that right?")
    ).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Change deadline' }));
    expect(props.onChangeDeadline).toHaveBeenCalled();
  });

  it('asks nothing about a deadline the client confirmed', () => {
    setup({
      refine: initialBriefRefine({ ...PARSE, facts: { deadline: { basis: 'confirmed' } } }),
    });
    expect(screen.queryByText(/Is that right\?/)).not.toBeInTheDocument();
  });

  it('shows the blocker with an Edit brief link, plus the unavailable notice and the error', async () => {
    const user = userEvent.setup();
    const { props } = setup({
      blocker: 'Give your project a title (at least 3 characters).',
      unavailableNotice: <p>Priya isn&apos;t taking on new work right now.</p>,
      error: 'Something went wrong.',
      uploading: true,
    });
    expect(screen.getByText(/Give your project a title/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Edit brief' }));
    expect(props.onFixBlocker).toHaveBeenCalled();
    expect(screen.getByText(/isn't taking on new work/)).toBeInTheDocument();
    expect(screen.getByText('Something went wrong.')).toBeInTheDocument();
    expect(screen.getByText('Finishing uploads…')).toBeInTheDocument();
  });

  it('has no axe violations', async () => {
    const { container } = setup();
    expect(await axe(container)).toHaveNoViolations();
  });
});
