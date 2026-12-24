import { describe, it, expect, vi, beforeEach } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@/test/utils';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { axe } from '@/test/axe';
import { track, PROJECT_EVENTS } from '@/lib/analytics';
import type { DescribeStarter } from '@/lib/project-request/describe-starters';
import { DESCRIBE_COPY } from './constants';
import { DescribeStep, useFileDropTarget, type DescribeStepProps } from './describe-step';
import { BRIEF_RATE_LIMITED_ERROR } from '@/lib/project-request/brief-start-errors';

vi.mock('sonner', () => ({ toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }) }));

const { mockPresign, mockConfirm, mockRemove, mockPut } = vi.hoisted(() => ({
  mockPresign: vi.fn(),
  mockConfirm: vi.fn(),
  mockRemove: vi.fn(),
  mockPut: vi.fn(),
}));
vi.mock('@/lib/project-request/actions/request-project-document-upload', () => ({
  requestProjectDocumentUploadAction: mockPresign,
}));
vi.mock('@/lib/project-request/actions/confirm-project-document-upload', () => ({
  confirmProjectDocumentUploadAction: mockConfirm,
}));
vi.mock('@/lib/project-request/actions/remove-project-document', () => ({
  removeProjectDocumentAction: mockRemove,
}));
vi.mock('@/components/balo/document-uploader/upload-file', async () => ({
  ...(await vi.importActual<typeof import('@/components/balo/document-uploader/upload-file')>(
    '@/components/balo/document-uploader/upload-file'
  )),
  putWithProgress: mockPut,
}));

const { mockStarters } = vi.hoisted(() => ({ mockStarters: vi.fn() }));
vi.mock('./use-describe-starters', () => ({ useDescribeStarters: () => mockStarters() }));

const STARTERS: [DescribeStarter, DescribeStarter, DescribeStarter, DescribeStarter] = [
  { id: 's1', label: 'Move from HubSpot', text: 'We are moving off HubSpot', isPinned: true },
  { id: 's2', label: 'Fix or tidy our org', text: 'Our org is hard to use', isPinned: false },
  {
    id: 's3',
    label: 'Connect another system',
    text: 'We need Salesforce to talk to',
    isPinned: false,
  },
  { id: 's4', label: 'Automate manual work', text: 'We do this by hand', isPinned: false },
];

const DOCUMENT = {
  r2Key: 'project-documents/c/u/k0',
  fileName: 'rfp.pdf',
  contentType: 'application/pdf' as const,
  sizeBytes: 10,
};

const HANDLERS = {
  onDocumentsChange: vi.fn(),
  onUploadingChange: vi.fn(),
  onDraft: vi.fn(),
  onAnswer: vi.fn(),
  onEditAnswer: vi.fn(),
  onUseForm: vi.fn(),
  onRetry: vi.fn(),
  onBackToReview: vi.fn(),
  onRemoveAnswer: vi.fn(),
};

const BASE: Omit<DescribeStepProps, 'describeText' | 'onDescribeTextChange' | 'fileDrop'> = {
  ...HANDLERS,
  documents: [],
  uploading: false,
  isGenerating: false,
  headingIndex: 0,
  isFailed: false,
  failureReason: null,
  pendingFollowUp: null,
  keptAnswer: '',
  canReturnToReview: false,
};

/** The step with its text and drop target held outside it, as the panel holds them. */
function Harness({
  initialText = '',
  ...props
}: Readonly<Partial<DescribeStepProps> & { initialText?: string }>): React.JSX.Element {
  const [text, setText] = useState(initialText);
  const fileDrop = useFileDropTarget();
  return (
    <div {...fileDrop.handlers}>
      <DescribeStep
        {...BASE}
        {...props}
        fileDrop={props.fileDrop ?? fileDrop}
        describeText={text}
        onDescribeTextChange={setText}
      />
    </div>
  );
}

const box = (): HTMLElement => screen.getByLabelText(DESCRIBE_COPY.heading);
const draftButton = (): HTMLElement => screen.getByRole('button', { name: DESCRIBE_COPY.draft });
const overlay = (): HTMLElement | null => screen.queryByText(DESCRIBE_COPY.overlayTitle);
const pdf = (name: string): File => new File(['x'], name, { type: 'application/pdf' });
const fileDrag = (files: File[] = []): { dataTransfer: { types: string[]; files: File[] } } => ({
  dataTransfer: { types: ['Files'], files },
});

describe('DescribeStep', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockPresign.mockResolvedValue({ success: true, presignedUrl: 'u', key: DOCUMENT.r2Key });
    mockPut.mockResolvedValue(undefined);
    mockConfirm.mockResolvedValue({ success: true, document: DOCUMENT });
    mockRemove.mockResolvedValue({ success: true });
    mockStarters.mockReturnValue({ status: 'ready', starters: STARTERS });
  });

  it('names the expert above the heading only when the request is bound to one', () => {
    const { rerender } = render(<Harness quoteHeading="Request a quote from Priya Raman" />);
    const line = screen.getByText('Request a quote from Priya Raman');
    const heading = screen.getByRole('heading', { name: DESCRIBE_COPY.heading });
    expect(line.compareDocumentPosition(heading)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);

    rerender(<Harness />);
    expect(screen.queryByText(/request a quote from/i)).not.toBeInTheDocument();
  });

  it('focuses the text box, and keeps Draft disabled for blank text with no files', async () => {
    const user = userEvent.setup();
    render(<Harness />);
    expect(box()).toHaveFocus();
    expect(draftButton()).toBeDisabled();

    await user.type(box(), '   ');
    expect(draftButton()).toBeDisabled();

    await user.type(box(), 'Fix our org');
    await user.click(draftButton());
    expect(HANDLERS.onDraft).toHaveBeenCalledTimes(1);
  });

  it('enables Draft for files alone, and disables it while one is uploading', () => {
    const { rerender } = render(<Harness documents={[DOCUMENT]} />);
    expect(draftButton()).toBeEnabled();
    expect(screen.getByText('rfp.pdf')).toBeInTheDocument();

    rerender(<Harness documents={[DOCUMENT]} uploading />);
    expect(draftButton()).toBeDisabled();
  });

  it('fills the box from a starter with one trailing space, and then hides the starters', async () => {
    const user = userEvent.setup();
    render(<Harness />);
    const [starter] = STARTERS;

    await user.click(screen.getByRole('button', { name: starter.label }));

    expect(box()).toHaveValue(`${starter.text} `);
    expect(box()).toHaveFocus();
    expect(screen.queryByText(DESCRIBE_COPY.startersHeading)).not.toBeInTheDocument();
  });

  it('tracks the selected starter with its id, position and pin state', async () => {
    const user = userEvent.setup();
    render(<Harness />);

    await user.click(screen.getByRole('button', { name: STARTERS[2].label }));

    expect(track).toHaveBeenCalledWith(PROJECT_EVENTS.STARTER_SELECTED, {
      starter_id: 's3',
      position: 3,
      is_pinned: false,
    });
  });

  it('tracks a pinned starter as pinned', async () => {
    const user = userEvent.setup();
    render(<Harness />);

    await user.click(screen.getByRole('button', { name: STARTERS[0].label }));

    expect(track).toHaveBeenCalledWith(PROJECT_EVENTS.STARTER_SELECTED, {
      starter_id: 's1',
      position: 1,
      is_pinned: true,
    });
  });

  it('shows four hidden placeholder tiles, and no starter buttons, while loading', () => {
    mockStarters.mockReturnValue({ status: 'loading', starters: [] });
    const { container } = render(<Harness />);

    expect(screen.queryByRole('button', { name: STARTERS[0].label })).not.toBeInTheDocument();
    const tiles = container.querySelectorAll('[aria-hidden="true"].min-h-12');
    expect(tiles).toHaveLength(4);
  });

  it('shows the character count only near the cap', () => {
    const { unmount } = render(<Harness initialText={'a'.repeat(3599)} />);
    expect(screen.queryByText(/\/ 4000/)).not.toBeInTheDocument();
    unmount();

    render(<Harness initialText={'a'.repeat(3600)} />);
    expect(screen.getByText('3600 / 4000')).toBeInTheDocument();
  });

  it('shows the overlay while files are dragged over it and uploads a drop', async () => {
    render(<Harness />);

    fireEvent.dragEnter(box(), fileDrag());
    fireEvent.dragEnter(screen.getByText(DESCRIBE_COPY.intro), fileDrag());
    fireEvent.dragLeave(box(), fileDrag());
    expect(overlay()).toBeInTheDocument();
    expect(screen.getByText(DESCRIBE_COPY.dropLimits)).toBeInTheDocument();

    fireEvent.dragLeave(screen.getByText(DESCRIBE_COPY.intro), fileDrag());
    expect(overlay()).not.toBeInTheDocument();

    fireEvent.dragEnter(box(), fileDrag());
    fireEvent.drop(box(), fileDrag([pdf('rfp.pdf')]));
    expect(overlay()).not.toBeInTheDocument();
    await waitFor(() => expect(HANDLERS.onDocumentsChange).toHaveBeenCalledWith([DOCUMENT]));
  });

  it('shows the kept answer with a way to remove it, and keeps it out of replays', async () => {
    const user = userEvent.setup();
    const { rerender } = render(<Harness keptAnswer="Sales; Marketing" />);
    const answer = screen.getByText('Sales; Marketing', { exact: false });
    expect(answer).toHaveTextContent(`${DESCRIBE_COPY.yourAnswer}: Sales; Marketing`);
    expect(answer.closest('.ph-no-capture')).not.toBeNull();

    await user.click(screen.getByRole('button', { name: DESCRIBE_COPY.removeAnswerLabel }));
    expect(HANDLERS.onRemoveAnswer).toHaveBeenCalledTimes(1);
    expect(box()).toHaveFocus();

    rerender(<Harness />);
    expect(
      screen.queryByRole('button', { name: DESCRIBE_COPY.removeAnswerLabel })
    ).not.toBeInTheDocument();
  });

  it('ignores a text drag', () => {
    render(<Harness />);
    fireEvent.dragEnter(box(), { dataTransfer: { types: ['text/plain'], files: [] } });
    expect(overlay()).not.toBeInTheDocument();
  });

  it('signed out: a drop and Add files ask for sign-in and upload nothing', async () => {
    const onRequireAuth = vi.fn();
    const user = userEvent.setup();
    render(<Harness onRequireAuth={onRequireAuth} />);

    fireEvent.drop(box(), fileDrag([pdf('rfp.pdf')]));
    await user.click(screen.getByRole('button', { name: DESCRIBE_COPY.addFiles }));

    expect(onRequireAuth).toHaveBeenCalledTimes(2);
    expect(mockPresign).not.toHaveBeenCalled();
  });

  it('removes a file from its chip, and caps the list at 4', async () => {
    const user = userEvent.setup();
    const documents = [0, 1, 2, 3].map((n) => ({
      ...DOCUMENT,
      r2Key: `project-documents/c/u/${n}`,
      fileName: `file-${n}.pdf`,
    }));
    render(<Harness documents={documents} />);
    expect(screen.getByRole('button', { name: '4 of 4 attached' })).toBeDisabled();

    await user.click(screen.getByRole('button', { name: 'Remove file-0.pdf' }));

    expect(screen.queryByText('file-0.pdf')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: DESCRIBE_COPY.addFiles })).toBeEnabled();
  });

  it('offers Retry on a failed upload and lists a refused file', async () => {
    mockPresign.mockResolvedValueOnce({ success: false, error: 'nope' });
    const user = userEvent.setup({ applyAccept: false });
    render(<Harness />);
    const input = globalThis.document.querySelector<HTMLInputElement>('input[type="file"]');
    if (input === null) throw new Error('expected a file input');

    await user.upload(input, [pdf('rfp.pdf'), new File(['x'], 'virus.exe')]);
    expect(screen.getByRole('alert')).toHaveTextContent('virus.exe');

    await user.click(await screen.findByRole('button', { name: /retry/i }));
    await waitFor(() => expect(HANDLERS.onDocumentsChange).toHaveBeenCalledWith([DOCUMENT]));
  });

  it('keeps upload rows while generating, and words the wait for text-only input', () => {
    const { rerender } = render(<Harness documents={[DOCUMENT]} />);
    rerender(<Harness documents={[DOCUMENT]} isGenerating />);
    expect(screen.getByRole('heading', { name: 'Reading your documents…' })).toBeInTheDocument();
    expect(screen.getByText('rfp.pdf')).not.toBeVisible();
    expect(screen.queryByRole('button', { name: DESCRIBE_COPY.draft })).not.toBeInTheDocument();

    rerender(<Harness documents={[DOCUMENT]} />);
    expect(screen.getByText('rfp.pdf')).toBeVisible();
  });

  it('says it is reading what was typed when there are no files', () => {
    render(<Harness isGenerating initialText="Fix our org" />);
    expect(screen.getByRole('heading', { name: DESCRIBE_COPY.readingText })).toBeInTheDocument();
  });

  it('does not take a drop while generating', () => {
    render(<Harness isGenerating />);
    const heading = screen.getByRole('heading', { name: DESCRIBE_COPY.readingText });
    fireEvent.dragEnter(heading, fileDrag());
    fireEvent.drop(heading, fileDrag([pdf('rfp.pdf')]));
    expect(overlay()).not.toBeInTheDocument();
    expect(mockPresign).not.toHaveBeenCalled();
  });

  it('offers the form from the footer and, after a failure, from the banner', async () => {
    const user = userEvent.setup();
    render(<Harness isFailed failureReason="no_project_content" />);
    expect(screen.getByText("We couldn't find a project in what you added.")).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /try again/i })).not.toBeInTheDocument();

    for (const button of screen.getAllByRole('button', { name: DESCRIBE_COPY.useForm })) {
      await user.click(button);
    }
    expect(HANDLERS.onUseForm).toHaveBeenCalledTimes(2);
  });

  it.each<[string, DescribeStepProps['pendingFollowUp']]>([
    ['text box', null],
    ['question', { parseId: 'parse-1', followUp: null }],
  ])('holds the form back on the %s view while a file uploads', async (_view, pendingFollowUp) => {
    const user = userEvent.setup();
    const props = { isFailed: true, failureReason: 'unknown' as const, pendingFollowUp };
    const useFormButtons = (): HTMLElement[] =>
      screen.getAllByRole('button', { name: DESCRIBE_COPY.useForm });
    const { rerender } = render(<Harness {...props} uploading />);

    // The footer link and the failure banner's button.
    expect(useFormButtons()).toHaveLength(2);
    for (const button of useFormButtons()) {
      expect(button).toBeDisabled();
      await user.click(button);
    }
    expect(HANDLERS.onUseForm).not.toHaveBeenCalled();

    rerender(<Harness {...props} />);
    for (const button of useFormButtons()) {
      expect(button).toBeEnabled();
      await user.click(button);
    }
    expect(HANDLERS.onUseForm).toHaveBeenCalledTimes(2);
  });

  it('swaps the footer note for Back to review when a brief matches', async () => {
    const user = userEvent.setup();
    render(<Harness canReturnToReview />);
    expect(screen.queryByText(DESCRIBE_COPY.footerNote)).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: DESCRIBE_COPY.backToReview }));
    expect(HANDLERS.onBackToReview).toHaveBeenCalledTimes(1);
  });

  it('holds Back to review while a file uploads', () => {
    const { rerender } = render(<Harness canReturnToReview uploading />);
    const back = (): HTMLElement =>
      screen.getByRole('button', { name: DESCRIBE_COPY.backToReview });
    expect(back()).toBeDisabled();

    rerender(<Harness canReturnToReview />);
    expect(back()).toBeEnabled();
  });

  it('carries the question view answer through the footer link and the failure banner', async () => {
    const user = userEvent.setup();
    render(
      <Harness
        isFailed
        failureReason="unknown"
        pendingFollowUp={{ parseId: 'parse-1', followUp: null }}
      />
    );
    await user.type(screen.getByRole('textbox'), 'Lead routing');

    for (const button of screen.getAllByRole('button', { name: DESCRIBE_COPY.useForm })) {
      await user.click(button);
    }
    expect(HANDLERS.onUseForm.mock.calls).toEqual([['Lead routing'], ['Lead routing']]);
  });

  it('passes no click event to the form from the text box view', async () => {
    const user = userEvent.setup();
    render(<Harness isFailed failureReason="unknown" />);

    for (const button of screen.getAllByRole('button', { name: DESCRIBE_COPY.useForm })) {
      await user.click(button);
    }
    expect(HANDLERS.onUseForm.mock.calls).toEqual([[], []]);
  });

  it('shows the question view with the model options, "Something else" and free text', () => {
    render(
      <Harness
        initialText="Move off HubSpot"
        pendingFollowUp={{
          parseId: 'parse-1',
          followUp: {
            topic: 'current_tools',
            question: 'What do you use HubSpot for today?',
            options: ['Sales', 'Marketing'],
            allowMultiple: true,
          },
        }}
      />
    );
    expect(screen.getByRole('button', { name: 'Sales' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Something else' })).toBeInTheDocument();
    expect(screen.getByLabelText(DESCRIBE_COPY.freeTextLabel)).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: DESCRIBE_COPY.draft })).toHaveLength(1);
  });

  it('has no accessibility violations', async () => {
    const { container } = render(<Harness documents={[DOCUMENT]} />);
    expect(await axe(container)).toHaveNoViolations();
  });

  it('puts a failure above the text box and scrolls it into view', () => {
    const scrollIntoView = vi.spyOn(Element.prototype, 'scrollIntoView');
    render(<Harness isFailed failureReason="unknown" />);

    expect(screen.getByRole('alert').compareDocumentPosition(box())).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING
    );
    expect(scrollIntoView).toHaveBeenCalledWith({ block: 'nearest' });
    scrollIntoView.mockRestore();
  });

  it('returns a failed answer to the question, fields and banner intact', async () => {
    const user = userEvent.setup();
    const submittedAnswer = { selected: ['Sales'], text: '20 people' };
    render(
      <Harness
        isFailed
        failureReason="unknown"
        pendingFollowUp={{
          parseId: 'parse-1',
          followUp: {
            topic: 'current_tools',
            question: 'Which teams?',
            options: ['Sales', 'Marketing'],
            allowMultiple: true,
          },
        }}
        submittedAnswer={submittedAnswer}
      />
    );

    expect(screen.getAllByRole('alert')).toHaveLength(1);
    expect(screen.getByRole('button', { name: 'Sales' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByDisplayValue('20 people')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Try again' }));
    expect(HANDLERS.onRetry).toHaveBeenCalledTimes(1);
    await user.click(draftButton());
    expect(HANDLERS.onAnswer).toHaveBeenCalledWith(submittedAnswer);
  });

  it('shows the start action\u2019s own message and offers no retry on the hourly limit', () => {
    render(
      <Harness isFailed failureReason="enqueue_failed" startError={BRIEF_RATE_LIMITED_ERROR} />
    );

    expect(screen.getByRole('alert')).toHaveTextContent(BRIEF_RATE_LIMITED_ERROR);
    expect(screen.queryByRole('button', { name: 'Try again' })).not.toBeInTheDocument();
  });

  it('keeps Try again for any other refusal to start', () => {
    render(<Harness isFailed failureReason="enqueue_failed" startError="Not right now." />);

    expect(screen.getByRole('alert')).toHaveTextContent('Not right now.');
    expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument();
  });

  it('keeps the typed text and file names out of session replay', () => {
    render(<Harness documents={[DOCUMENT]} />);

    expect(box().closest('.ph-no-capture')).not.toBeNull();
    expect(screen.getByText(DOCUMENT.fileName).closest('.ph-no-capture')).not.toBeNull();
  });
});
