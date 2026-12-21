import type { ProposalChangeSection } from '@balo/shared/project-requests';

/**
 * The sections a change request can name, with their friendly labels. Single-sourced for the
 * client's request-changes modal and the staff Ask-to-revise dialog; `general` is the default.
 */
export const PROPOSAL_CHANGE_SECTION_OPTIONS: ReadonlyArray<{
  value: ProposalChangeSection;
  label: string;
}> = [
  { value: 'general', label: 'General' },
  { value: 'milestones', label: 'Milestones / deliverables' },
  { value: 'assumptions_exclusions', label: 'Assumptions and exclusions' },
  { value: 'pricing', label: 'Pricing' },
  { value: 'payment_terms', label: 'Payment terms' },
  { value: 'timeline', label: 'Timeline' },
  { value: 'terms', label: 'Terms' },
];
