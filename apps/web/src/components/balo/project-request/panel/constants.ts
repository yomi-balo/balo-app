import { Pencil, Sparkles, type LucideIcon } from 'lucide-react';
import { MAX_TEXT_DOCUMENT_LABEL, type QuickQuestionFactKey } from '@balo/shared/project-requests';
import { MAX_DOCUMENTS } from '@/components/balo/document-uploader/upload-file';

/**
 * Entry paths shown on the `start` step (staff raise mode only). `manual` opens the shared
 * fields screen; `ai` routes to the `upload` step.
 */
export interface ProjectPath {
  readonly key: 'manual' | 'ai';
  readonly icon: LucideIcon;
  readonly title: string;
  readonly desc: string;
  readonly badge?: string;
  readonly disabled?: boolean;
  /**
   * Visible + announced reason a disabled path is unavailable. Drives both the
   * muted "Coming soon" cue next to the badge and the card's `aria-label` so the
   * reason is perceivable to sighted and AT users alike.
   */
  readonly comingSoonLabel?: string;
}

export const PROJECT_PATHS: readonly ProjectPath[] = [
  {
    key: 'manual',
    icon: Pencil,
    title: 'Describe it yourself',
    desc: 'A couple of sentences is all we need to capture your intent.',
  },
  {
    key: 'ai',
    icon: Sparkles,
    title: "Upload docs — we'll draft it",
    desc: 'Add an RFP, email, or notes. AI writes a short brief you approve.',
    badge: 'AI',
  },
] as const;

/**
 * A client mount's stepper: it opens on `describe`, and the hand-filled form (`manual`) lights the
 * same dot.
 */
export const PROJECT_STEPS_CLIENT = [
  { key: 'describe', label: 'Describe' },
  { key: 'review', label: 'Review' },
] as const;

/**
 * BAL-725 — a client's own AI draft: `describe` leads to a `refine` step (the editable brief and
 * its quick questions) and then a `send` check, in place of `review`.
 */
export const PROJECT_STEPS_CLIENT_AI = [
  { key: 'describe', label: 'Describe' },
  { key: 'refine', label: 'Refine' },
  { key: 'send', label: 'Send' },
] as const;

/** The staff raise stepper — the `done` state replaces the stepper with a plain title. */
export const PROJECT_STEPS = [
  { key: 'start', label: 'Start' },
  { key: 'manual', label: 'Describe' },
  { key: 'review', label: 'Review' },
] as const;

/**
 * BAL-254 — the AI branch's stepper: same three dots, middle one relabelled + rekeyed to
 * `upload`. Needs no `FlowStepper` change — `current` just has to match one of the keys it was
 * given (`components/flow/stepper.tsx`).
 */
export const PROJECT_STEPS_AI = [
  { key: 'start', label: 'Start' },
  { key: 'upload', label: 'Upload' },
  { key: 'review', label: 'Review' },
] as const;

/**
 * BAL-589 — the case-conversion mount's stepper: no `start` (it never offers a choice of entry
 * path — it IS the AI-from-case path) and no `upload` (there is nothing to upload; the brief is
 * drafted from the case's own history). `initialStepFor` always resolves a case mount to
 * `manual`, so this is the full stepper such a mount ever shows.
 */
export const PROJECT_STEPS_CASE = [
  { key: 'manual', label: 'Describe' },
  { key: 'review', label: 'Review' },
] as const;

/** The progressive wait-state heading, indexed by `useProjectBriefGeneration`'s `headingIndex`
 *  (0s / 5s / 15s). Caps at the last message past 15s. */
export const GENERATING_HEADINGS = [
  'Reading your documents…',
  'Drafting your brief…',
  'Almost there…',
] as const;

/** Prompts on the `describe` step: choosing one fills the text box. */
export const DESCRIBE_STARTERS = [
  {
    label: 'Move from HubSpot',
    text: "We're moving off HubSpot and onto Salesforce. The data we need to bring across is ",
  },
  {
    label: 'Fix or tidy our org',
    text: 'Our Salesforce org has become hard to use. The main problems are ',
  },
  { label: 'Connect another system', text: 'We need Salesforce to share data with ' },
  {
    label: 'I have an RFP or notes',
    text: "I'm adding a document that explains what we need. The most important part is ",
  },
] as const;

/** The `describe` step's copy, including its follow-up question view. */
export const DESCRIBE_COPY = {
  heading: 'What do you need done in Salesforce?',
  intro: "Write it however you like. We'll turn it into a brief for you to check.",
  placeholder:
    "For example: what's not working today, who it affects, and when you need it sorted.",
  footerNote: 'Nothing is sent until you approve it.',
  dragHint: 'You can also drag files anywhere onto this panel for more context.',
  overlayTitle: 'Drop files to add them',
  dropLimits: `PDF, PNG, JPEG, WEBP, TXT or VTT · up to ${MAX_DOCUMENTS} files · 5 MB each; TXT and VTT files up to ${MAX_TEXT_DOCUMENT_LABEL}`,
  startersHeading: 'Or start from one of these',
  addFiles: 'Add files',
  draft: 'Draft my brief',
  useForm: 'Use the form instead',
  backToReview: 'Back to your brief',
  readingText: 'Reading what you told us…',
  generatingSubline: 'Drafting a short brief you can check over and edit.',
  questionHeading: 'Tell us a little more first',
  questionIntro: 'One detail is enough for a first draft.',
  chooseMany: 'Choose all that apply.',
  chooseOne: 'Choose one.',
  edit: 'Edit',
  yourAnswer: 'Your answer',
  removeAnswer: 'Remove',
  removeAnswerLabel: 'Remove your answer',
  freeTextLabel: 'Anything else that would help?',
  freeTextPlaceholder: 'For example: how many people use it, or when you need to move.',
} as const;

/** The timeline text a client picks for "no deadline". Doubles as the saved `timeline`. */
export const NO_FIXED_DATE_TEXT = 'No fixed date';

/** The `refine` step's copy. Wording pending sign-off. */
export const REFINE_COPY = {
  heading: "Here's your draft brief",
  subline:
    "Change anything that isn't right. A quick answer or two makes your request easier to scope.",
  questionEyebrow: 'One quick question',
  questions: {
    deadline: 'When do you need this done?',
    user_count: 'Roughly how many people will use Salesforce?',
    records_to_move: 'Roughly how many records need to move?',
  } satisfies Record<QuickQuestionFactKey, string>,
  skip: 'Skip',
  doneHeading: "That's all we need",
  doneBody: 'Your brief below is up to date.',
  notAnswered: 'Not given yet',
  staleNote: 'Your description may still mention the old answer.',
  edit: 'Edit',
  editTitleAndDescription: 'Edit title and description',
  change: 'Change',
  add: 'Add',
  close: 'Close',
  noFixedDate: NO_FIXED_DATE_TEXT,
  typeYourOwn: 'Type your own',
  customDeadlineLabel: 'Your deadline',
  save: 'Save',
  budgetLabel: 'Budget',
  budgetMin: 'Min budget (A$)',
  budgetMax: 'Max budget (A$)',
  workHeading: 'Type of work and products',
  workSuggested: 'Suggested from your description',
  workNone: 'Nothing picked yet',
  addWork: 'Add type of work',
  closeWork: 'Close type of work',
  cta: 'Review and send',
} as const;

/**
 * Who a request is going to. A direct request never names Balo; `firstName` is `null` while the
 * expert cannot take it, so the copy turns neutral instead of naming them.
 */
export type SendRecipient = { kind: 'match' } | { kind: 'direct'; firstName: string | null };

/** The `send` step's copy. Wording pending sign-off. */
export const SEND_COPY = {
  heading: (to: SendRecipient): string => {
    if (to.kind === 'match') return 'Ready to send to Balo?';
    if (to.firstName === null) return 'Ready to send your request?';
    return `Ready to send to ${to.firstName}?`;
  },
  subline: (to: SendRecipient): string => {
    const reader = to.kind === 'match' ? 'our team' : (to.firstName ?? 'your expert');
    return `This is exactly what ${reader} will read.`;
  },
  cta: (to: SendRecipient): string => {
    if (to.kind === 'match') return 'Send to Balo';
    if (to.firstName === null) return 'Send request';
    return `Send to ${to.firstName}`;
  },
  deadlineNote: (quote: string, date: string): string =>
    `We read '${quote}' as ${date}. Is that right?`,
  nextHeading: 'What happens next',
  nextSteps: (to: SendRecipient): readonly string[] => {
    if (to.kind === 'match') {
      return [
        'Balo reviews your brief.',
        'We introduce you to a matched expert, usually within one business day.',
      ];
    }
    if (to.firstName === null) {
      return [
        'Your expert reads your brief.',
        "If it's a fit, they reply with a scoped proposal for you to review.",
      ];
    }
    return [
      `${to.firstName} reads your brief.`,
      `If it's a fit, ${to.firstName} replies with a scoped proposal for you to review.`,
    ];
  },
  editBrief: 'Edit brief',
} as const;
