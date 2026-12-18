import type { FaqItem } from '../../_shared/faq-accordion';

/** BAL-716 — /pricing copy, verbatim from the design reference. Data only: no JSX, no logic. */

export const HERO_COPY = {
  chip: 'Pricing',
  headlineLead: 'Pay for outcomes.',
  headlineAccent: 'Not the bench.',
  sub: 'Experts price each job in their proposal. Nobody on the invoice who isn’t doing the work.',
  ticks: ['Free to send a brief', 'Free intro calls', 'No minimum spend'],
} as const;

export const COMPARISON_HEADING = {
  title: 'Senior experts, without the agency overhead',
  sub: 'How Balo compares with a typical Salesforce agency.',
  caption: 'How Balo compares with a typical Salesforce agency',
} as const;

export interface ComparisonRow {
  readonly label: string;
  readonly agency: string;
  readonly balo: string;
}

export const COMPARISON = {
  columns: ['Compared', 'Typical agency', 'Balo'],
  rows: [
    {
      label: 'Who sets the price',
      agency: 'A rate card, then a blended rate',
      balo: 'The expert, in their proposal',
    },
    {
      label: 'What you pay for',
      agency: 'Hours, including the bench behind them',
      balo: 'Outcomes, on terms agreed up front',
    },
    {
      label: 'Who does the work',
      agency: 'Whoever is free that week',
      balo: 'The senior expert you chose',
    },
    {
      label: 'Time to start',
      agency: 'Weeks of scoping and contracts',
      balo: 'Proposals in about 2 days',
    },
    {
      label: 'Minimum commitment',
      agency: 'Retainers or minimum SOWs',
      balo: 'None',
    },
    {
      label: 'Surprises on the invoice',
      agency: 'Account management, travel, admin',
      balo: 'The price you see is the price you pay',
    },
  ],
} as const satisfies {
  readonly columns: readonly [string, string, string];
  readonly rows: readonly ComparisonRow[];
};

export type PayCardIcon = 'projects' | 'quick';

export interface PayCard {
  readonly icon: PayCardIcon;
  readonly title: string;
  readonly body: string;
  readonly chips: readonly string[];
}

export const PAY_HEADING = 'How you pay';

export const PAY_CARDS: readonly PayCard[] = [
  {
    icon: 'projects',
    title: 'Projects',
    body: 'Fixed price or time and materials. Your expert sets the price and payment terms in the proposal, and you see all of it before you accept.',
    chips: ['Fixed price', 'Time & materials', 'Retainers'],
  },
  {
    icon: 'quick',
    title: 'Quick questions',
    body: 'Billed to the minute at the rate on each expert’s profile. The timer only runs while you’re both on the call.',
    chips: ['Pay per session', 'Or use team credits'],
  },
];

export const FAQ_HEADING = 'Pricing questions';

export const FAQ: readonly FaqItem[] = [
  {
    question: 'Why don’t you list prices?',
    answer:
      'Every Salesforce org is different, so experts price the job once they’ve seen your brief. Sending a brief is free, and proposals usually arrive in about two days.',
  },
  {
    question: 'Can I set a budget?',
    answer:
      'Yes. Add a budget range to your brief and experts will shape their proposals around it.',
  },
  {
    // TODO(MJ): confirm the "Is there a subscription?" answer.
    question: 'Is there a subscription?',
    answer:
      'No. There’s no subscription and no minimum spend. You pay for the projects you accept and the calls you book.',
  },
  {
    question: 'How do team credits work?',
    answer:
      'Top up credits for your company and calls draw from them, or pay for each session as you go.',
  },
];

export const BAND_COPY = {
  title: 'See what your project would cost.',
  subtitle: 'Send a brief and get proposals in about two days. It’s free.',
  talkLabel: 'Talk to our team',
} as const;
