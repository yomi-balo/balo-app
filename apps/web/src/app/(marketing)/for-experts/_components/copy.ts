import { Banknote, Briefcase, Clock, Users } from 'lucide-react';
import type { FeatureTile } from '../../_shared/feature-tiles';

/**
 * BAL-716 — /for-experts copy, verbatim from `marketing-for-experts.html` (data only). Expert-facing
 * page: no fee, margin, cut, commission or earnings language anywhere (pinned by
 * `copy-invariants.test.tsx`). "Payouts" is allowed here because the page is for experts alone.
 * TODO(MJ): confirm the page title and description, and the "Paid in your currency" payout wording.
 */
export const APPLY_HREF = '/expert/apply';
export const CONTACT_HREF = '/contact';
export const JOIN_ANCHOR = '#join';

export const HERO_COPY = {
  eyebrow: 'For Salesforce experts',
  headlineLead: 'Do the work you’re ',
  headlineAccent: 'best at.',
  sub: 'Pick your projects, set your own rate and terms, and get paid without chasing invoices.',
  applyLabel: 'Apply to join',
  howLabel: 'How joining works',
} as const;

/** The two decorative cards beside the hero copy (the whole wrapper is `aria-hidden`). */
export const HERO_MOCK = {
  requestTag: 'New request · matched to you',
  requestAge: '2 min ago',
  requestTitle: 'Agentforce go-live for a service team',
  requestChips: ['Agentforce', 'Service Cloud', 'Budget range set'],
  attachment: 'Brief and SOW attached',
  secondaryAction: 'Book intro call',
  primaryAction: 'Send proposal',
  termsCaption: 'Your proposal · payment terms',
  termsValue: '30% upfront, rest per milestone',
  termsNote: 'Set by you',
} as const;

export const WHY_HEADING = 'Why experts choose Balo';

export const WHY_TILES: readonly FeatureTile[] = [
  {
    icon: Clock,
    title: 'Your rate, your terms',
    body: 'Set your rate and schedule. On projects, you set the payment terms too.',
  },
  {
    icon: Users,
    title: 'Clients come pre-qualified',
    body: 'Every request is scoped before it reaches you, so you start with context.',
  },
  {
    icon: Briefcase,
    title: 'Projects, not just calls',
    body: 'Send proposals on scoped projects, or take quick calls when it suits you.',
  },
  {
    icon: Banknote,
    title: 'Paid in your currency',
    body: 'Payouts go to your local account. No invoicing, no chasing.',
  },
];

export const JOIN_COPY = {
  heading: 'Four steps to your first project.',
  note: 'Only the top 1% get in. A high bar, on purpose.',
  applyLabel: 'Apply to join',
} as const;

export const JOIN_STEPS = [
  {
    title: 'Apply',
    body: 'Your profile, work history, certifications and a quick self-assessment. Progress saves as you go.',
  },
  { title: 'We review', body: 'Our team checks your profile and certifications.' },
  {
    title: 'Interview',
    body: 'A technical interview and a live scenario, so clients know what you can do.',
  },
  {
    title: 'Start',
    body: 'Set your rate and schedule, connect your calendar and take your first request.',
  },
] as const;

export const WHO_COPY = {
  heading: 'Who we look for',
  sub: 'Senior, certified people who’ve led real Salesforce delivery.',
  productsLabel: 'Products',
  helpLabel: 'How you help',
} as const;

export const PRODUCTS = [
  'Sales Cloud',
  'Service Cloud',
  'Agentforce',
  'Data Cloud',
  'Marketing Cloud',
  'Experience Cloud',
  'Revenue Cloud & CPQ',
  'MuleSoft',
  'Tableau',
  'Field Service',
] as const;

export const HELP_AREAS = ['Architecture', 'Technical fixes', 'Advisory', 'Training'] as const;

export const AGENCY_COPY = {
  title: 'Run a Salesforce consultancy?',
  body: 'Bring your team. Add your consultants and deliver projects under your agency’s name.',
  linkLabel: 'Apply and add your team',
} as const;

export const FINAL_COPY = {
  title: 'Ready to join the top 1%?',
  subtitle: 'Your application saves as you go, so you can finish it later.',
  applyLabel: 'Apply to join',
  contactLabel: 'Talk to our team',
} as const;
