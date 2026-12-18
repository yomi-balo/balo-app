import { CreditCard, History, MessageSquare, ShieldCheck } from 'lucide-react';
import type { MarketingPageMode } from '@/lib/analytics';
import type { FeatureTile } from '../../_shared/feature-tiles';
import type { FaqItem } from '../../_shared/faq-accordion';

/**
 * BAL-716 — the /how-it-works copy, verbatim from `.claude/design-references/marketing-how-it-works.html`.
 * Data only: the sections import it and own no strings of their own. Payment terms are set by each
 * expert in their proposal, so nothing here promises pay-per-milestone.
 */

export const HERO_COPY = {
  chip: 'How Balo works',
  headlineLead: 'From brief to ',
  headlineAccent: 'delivered.',
  sub: 'Describe the job. Vetted experts send proposals. You pay for outcomes, not meetings about meetings.',
  ticks: ['Free to send a brief', 'Free intro calls', 'Nothing to sign until you accept'],
} as const;

export const MODE_LABELS: Readonly<Record<MarketingPageMode, string>> = {
  projects: 'Run a project',
  quick: 'Ask a quick question',
};

export const MODE_HINTS: Readonly<Record<MarketingPageMode, string>> = {
  projects:
    'For scoped work: a rollout, a migration, a clean-up. Five steps from brief to delivered.',
  quick: 'For a question you need answered today. Three steps, billed to the minute.',
};

export const JOURNEY_TITLE = 'Two ways to work with an expert';
export const MODES_ARIA_LABEL = 'Ways to work with an expert';

export type StepMockKey =
  | 'brief'
  | 'match'
  | 'proposals'
  | 'accepted'
  | 'milestones'
  | 'search'
  | 'book'
  | 'session';

export interface JourneyStep {
  readonly title: string;
  readonly body: string;
  readonly chips: readonly string[];
  readonly mock: StepMockKey;
}

export const PROJECT_STEPS: readonly JourneyStep[] = [
  {
    title: 'Describe the job',
    body: 'Type it the way you’d tell a colleague, or upload your project docs and we’ll draft the brief for you. Sending it is free.',
    chips: ['Free to send', 'Brief drafted from your docs'],
    mock: 'brief',
  },
  {
    title: 'Meet your experts',
    body: 'Our team introduces matched experts, usually within a day. Talk it through on a free intro call before you go any further.',
    chips: ['Usually within a day', 'Free intro calls'],
    mock: 'match',
  },
  {
    title: 'Compare proposals',
    body: 'Each proposal sets out the scope, the milestones, the price and the payment terms, so you can compare them side by side before you commit.',
    chips: ['In about 2 days', 'Fixed price or T&M', 'Payment terms up front'],
    mock: 'proposals',
  },
  {
    title: 'Accept and get going',
    body: 'Nothing to sign until you accept, and you pay on the terms in that proposal. From then on, messages, calls, recordings and files all live in one project space.',
    chips: ['Nothing to sign until you accept', 'One project space'],
    mock: 'accepted',
  },
  {
    title: 'Review as milestones land',
    body: 'Your expert marks each milestone ready and you review it. Take your time: if a review slips past 7 days, we close it out as delivered so nothing is left hanging.',
    chips: ['Track every milestone', '7 days to review'],
    mock: 'milestones',
  },
];

export const QUICK_STEPS: readonly JourneyStep[] = [
  {
    title: 'Find your expert',
    body: 'Search by product or problem. Every expert you see is rated highly for it, with their availability up front.',
    chips: ['Top 1% only', 'Availability up front'],
    mock: 'search',
  },
  {
    title: 'Book a time',
    body: 'Pick a slot that suits you. Plans change, so you can reschedule any time before the call starts.',
    chips: ['Reschedule any time'],
    mock: 'book',
  },
  {
    title: 'Pay to the minute',
    body: 'The timer starts when you both join and stops when you leave. Pay per session, or from your team’s credits.',
    chips: ['Billed to the minute', 'Team credits'],
    mock: 'session',
  },
];

export const BIGGER_JOB_COPY = {
  title: 'Found a bigger job on the call?',
  body: 'Turn the conversation into a project brief and get proposals.',
} as const;

export const COUNT_ON_TITLE = 'What you can count on';

export const COUNT_ON_TILES: readonly FeatureTile[] = [
  {
    icon: ShieldCheck,
    title: 'Top 1% only',
    body: 'Certification checks, a technical interview and a live scenario.',
  },
  {
    icon: MessageSquare,
    title: 'Free to start',
    body: 'Sending a brief and meeting experts costs nothing.',
  },
  {
    icon: CreditCard,
    title: 'Pay for outcomes',
    body: 'Price and payment terms are in the proposal, before you accept.',
  },
  {
    icon: History,
    title: 'Never start from zero',
    body: 'Calls, files and decisions stay with your team for next time.',
  },
];

export const TESTIMONIAL_ID = 'leap-legal-software';

export const FAQ_COPY = {
  title: 'Questions, answered',
  sub: 'Something else on your mind?',
  contact: 'Talk to our team',
} as const;

export const FAQ: readonly FaqItem[] = [
  {
    question: 'How do you vet experts?',
    answer:
      'Every expert passes certification checks, a technical interview and a live scenario before they can take work on Balo. Only the top 1% of applicants get in.',
  },
  {
    question: 'What does it cost to get started?',
    answer:
      'Nothing. Sending a brief, meeting experts on an intro call and getting proposals are all free. Payment only starts once you book a call or accept a proposal, on the terms it sets out.',
  },
  {
    question: 'How is a project priced?',
    answer:
      'Your expert prices it in their proposal, as a fixed price or as time and materials, and sets the payment terms: anything from paying in full up front to nothing until the work is done. You see all of it before you accept, and the price you see is the price you pay.',
  },
  // TODO(MJ): confirm the answers to the next three questions.
  {
    question: 'What if a milestone isn’t right?',
    answer:
      'Raise it with your expert when you review it, before you accept it. If a review slips past 7 days after the milestone is marked ready, we close it out as delivered.',
  },
  {
    question: 'Can I work with an agency?',
    answer:
      'Yes. Some experts deliver through a Salesforce agency. Either way, you see who will do the work before you accept a proposal.',
  },
  {
    question: 'Do I have to sign a contract?',
    answer:
      'Each project runs under Balo’s Project Terms, which you agree to when you accept a proposal. There’s no minimum spend to use Balo.',
  },
];

export const BAND_COPY = {
  title: 'Ready when you are.',
  subtitle: 'Tell us what you need. Proposals from vetted experts in about two days.',
  contact: 'Talk to our team',
} as const;
