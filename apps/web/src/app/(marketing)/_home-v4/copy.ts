import {
  Activity,
  ArrowRightLeft,
  CirclePause,
  Inbox,
  Sparkle,
  Sparkles,
  Users,
  Wrench,
  type LucideIcon,
} from 'lucide-react';

/**
 * BAL-715 — the v4 home's static copy, verbatim from `.claude/design-references/marketing-home-v4.html`
 * (v2.1). Outcome-based wording throughout: nothing here promises payment per milestone, and no
 * rate or margin figure appears.
 */

export interface ValueCard {
  readonly icon: LucideIcon;
  readonly title: string;
  readonly body: string;
}

export const VALUE_CARDS: readonly ValueCard[] = [
  {
    icon: Sparkles,
    title: 'Licences on the shelf',
    body: 'Agentforce or Data Cloud, never switched on.',
  },
  { icon: Wrench, title: 'Tech debt', body: 'An org nobody wants to touch.' },
  { icon: CirclePause, title: 'Stalled rollout', body: "The partner left. The roadmap didn't." },
  { icon: Users, title: 'Low adoption', body: 'Teams back in spreadsheets.' },
  { icon: Inbox, title: 'Admin backlog', body: 'One admin, months of requests.' },
  { icon: ArrowRightLeft, title: 'Big migration', body: 'CPQ, Revenue Cloud, org merges.' },
];

export interface HowStep {
  readonly title: string;
  readonly body: string;
}

export const HOW_STEPS: readonly HowStep[] = [
  { title: 'Share your brief', body: 'Type it, or upload a doc.' },
  { title: 'Meet your experts', body: 'Intro calls are free.' },
  { title: 'Pick a proposal', body: 'Fixed price or time and materials, in about 2 days.' },
  { title: 'Get it delivered', body: 'Pay for the work, on the terms you agreed.' },
];

export interface WhyStat {
  readonly stat: string;
  readonly body: string;
}

export const WHY_STATS: readonly WhyStat[] = [
  { stat: 'Top 1%', body: 'Certified, interviewed and tested on a live scenario.' },
  { stat: '~2 days', body: 'From brief to proposals. No RFP marathon.' },
  { stat: 'Free', body: 'Intro calls. After that, you pay for the work, not the meetings.' },
];

export const WHY_BAND = {
  title: 'Never start from zero',
  body: 'Your calls, files and decisions stay with your team, so the next project starts where the last one left off.',
} as const;

export interface PackageCard {
  readonly title: string;
  readonly body: string;
  readonly href: string;
  /** `null` until MJ sets package prices (TODO(MJ)): the card then reads "Explore →". */
  readonly price: string | null;
  readonly startHere: boolean;
  readonly icon: LucideIcon | null;
}

// TODO(MJ): real package destinations and prices. Until then every card lands on the expert search.
export const PACKAGES: readonly PackageCard[] = [
  {
    title: 'Salesforce value audit',
    body: 'See where value is leaking.',
    href: '/experts',
    price: null,
    startHere: true,
    icon: null,
  },
  {
    title: 'Org health check',
    body: 'Risks and fixes, ranked.',
    href: '/experts',
    price: null,
    startHere: false,
    icon: Activity,
  },
  {
    title: 'Agentforce readiness',
    body: 'Start your pilot on solid ground.',
    href: '/experts',
    price: null,
    startHere: false,
    icon: Sparkle,
  },
  {
    title: 'CPQ to Revenue Cloud',
    body: 'Know the cost before you move.',
    href: '/experts',
    price: null,
    startHere: false,
    icon: ArrowRightLeft,
  },
];

export interface PathCard {
  readonly title: string;
  readonly body: string;
  readonly cta: string;
  readonly href: string;
  readonly tone: 'plain' | 'tint' | 'navy';
}

export const PATHS: readonly PathCard[] = [
  {
    title: 'Quick question?',
    body: 'Message an expert. Pay only for the minutes you use.',
    cta: 'Find an expert',
    href: '/experts',
    tone: 'plain',
  },
  {
    // TODO(MJ): the AE partner destination; `/contact` is a placeholder page until then.
    title: 'Salesforce AE?',
    body: 'Bring Balo to your customers and keep renewals healthy.',
    cta: 'Partner with us',
    href: '/contact',
    tone: 'tint',
  },
  {
    title: 'Salesforce expert?',
    body: 'Join the top 1%. Set your rate, pick your projects.',
    cta: 'Apply to join',
    href: '/expert/apply',
    tone: 'navy',
  },
];

export const HERO_COPY = {
  chip: 'Top 1% of Salesforce experts',
  headlineLead: 'Make your Salesforce investment ',
  headlineAccent: 'pay off.',
  sub: 'Senior, vetted experts. Proposals in about 2 days. Pay for outcomes, not meetings about meetings.',
  formLabel: 'What do you need done?',
  placeholder: 'e.g. Get Agentforce live for our service team',
  submit: 'Get proposals',
  ticks: ['Free intro calls with every expert', 'Nothing to sign until you accept'],
} as const;
