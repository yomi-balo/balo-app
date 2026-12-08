import {
  MAX_PROJECT_DESCRIPTION_TEXT_LENGTH,
  type ProposalClauseKind,
} from '@balo/shared/project-requests';
import { EXPERT_BIO_MAX, EXPERT_HEADLINE_MAX } from '@balo/shared/experts';
import {
  DESCRIPTION_MIN_TEXT,
  MESSAGE_MAX_TEXT,
  RESPONSIBILITIES_MAX_TEXT,
} from '@balo/shared/rich-text';
import { REVIEW_BODY_MAX } from '@balo/shared/reviews';
import { ExtractError } from './contract';
import { EXTRACT_TYPES } from './inventory';
import type { BubbleMeta } from './meta';
import type { HtmlProfile, TextLimits } from './text';

/** The two locked default terms Bubble adds to a project, by payment type. */
export const BUBBLE_DEFAULT_TERMS: readonly string[] = [
  "This is a fixed fee contract. Any increase in costs will only be charged if it's approved by the client.",
  "This is a time & materials contract. Any increase in costs will only be charged if it's approved by the client.",
];

export type TextFieldOutput =
  | { kind: 'html'; profile: HtmlProfile; limits?: TextLimits }
  | { kind: 'plain'; limits?: TextLimits }
  | { kind: 'clauses'; mode: 'list'; clauseKind: ProposalClauseKind }
  | {
      kind: 'clauses';
      mode: 'row';
      clauseKind: ProposalClauseKind;
      lockedCaption: string;
      projectCaption: string;
    };

export interface TextFieldEntry {
  typeKey: string;
  caption: string;
  targets: readonly string[];
  output: TextFieldOutput;
}

const PROFILE_HEADLINE_LIMITS: TextLimits = { maxTextLength: EXPERT_HEADLINE_MAX };
const PROFILE_BIO_LIMITS: TextLimits = { maxTextLength: EXPERT_BIO_MAX };
const REVIEW_LIMITS: TextLimits = { maxTextLength: REVIEW_BODY_MAX };
const WORK_HISTORY_LIMITS: TextLimits = { maxTextLength: RESPONSIBILITIES_MAX_TEXT };
const EOI_LIMITS: TextLimits = {
  minTextLength: DESCRIPTION_MIN_TEXT,
  maxTextLength: MAX_PROJECT_DESCRIPTION_TEXT_LENGTH,
};

const PROJECT_LIMITS: TextLimits = {
  minTextLength: DESCRIPTION_MIN_TEXT,
  maxTextLength: MAX_PROJECT_DESCRIPTION_TEXT_LENGTH,
};

function termRow(typeKey: string, clauseKind: ProposalClauseKind, target: string): TextFieldEntry {
  return {
    typeKey,
    caption: 'content',
    targets: [target],
    output: {
      kind: 'clauses',
      mode: 'row',
      clauseKind,
      lockedCaption: 'Locked',
      projectCaption: 'Project',
    },
  };
}

function termList(caption: string, clauseKind: ProposalClauseKind): TextFieldEntry {
  return {
    typeKey: '📄project',
    caption,
    targets: ['proposal_clauses'],
    output: { kind: 'clauses', mode: 'list', clauseKind },
  };
}

export const TEXT_FIELDS: readonly TextFieldEntry[] = [
  {
    typeKey: '📄project:request',
    caption: 'Description (Final)',
    targets: ['project_requests.description'],
    output: { kind: 'html', profile: 'project', limits: PROJECT_LIMITS },
  },
  {
    typeKey: '📦deliverable',
    caption: 'Description',
    targets: ['proposal_milestones.description_html', 'engagement_milestones.description_html'],
    output: { kind: 'html', profile: 'project' },
  },
  {
    typeKey: '📂case',
    caption: 'Description',
    targets: ['case_engagements.description'],
    output: { kind: 'html', profile: 'project' },
  },
  {
    typeKey: '📄project:eoi',
    caption: 'Pitch',
    targets: ['expressions_of_interest.message'],
    output: { kind: 'html', profile: 'project', limits: EOI_LIMITS },
  },
  {
    typeKey: '💬message',
    caption: 'Content',
    targets: ['conversation_messages.body'],
    output: { kind: 'html', profile: 'message', limits: { maxTextLength: MESSAGE_MAX_TEXT } },
  },
  {
    typeKey: '📄project',
    caption: 'Project description (RT)',
    targets: ['proposals.overview'],
    output: { kind: 'html', profile: 'proposal-overview' },
  },
  {
    typeKey: '💼workexperience',
    caption: 'Description',
    targets: ['work_history.responsibilities'],
    output: { kind: 'html', profile: 'work-history', limits: WORK_HISTORY_LIMITS },
  },
  {
    typeKey: '👤profile:expert',
    caption: 'Profile Description',
    targets: ['expert_profiles.bio'],
    output: { kind: 'plain', limits: PROFILE_BIO_LIMITS },
  },
  {
    typeKey: '👤profile:expert',
    caption: 'Profile Headline',
    targets: ['expert_profiles.headline'],
    output: { kind: 'plain', limits: PROFILE_HEADLINE_LIMITS },
  },
  {
    typeKey: '⭐review',
    caption: 'Expert review',
    targets: ['reviews.body'],
    output: { kind: 'plain', limits: REVIEW_LIMITS },
  },
  termList('Assumptions (RT)', 'assumption'),
  termList('Exclusions (RT)', 'exclusion'),
  termList('Additional terms (RT)', 'additional_term'),
  termRow('📄project:assumptions', 'assumption', 'proposal_clauses'),
  termRow('📄project:exclusions', 'exclusion', 'proposal_clauses'),
  termRow('📄project:terms', 'additional_term', 'proposal_clauses'),
];

function requiredCaptions(entry: TextFieldEntry): string[] {
  if (entry.output.kind === 'clauses' && entry.output.mode === 'row') {
    return [entry.caption, entry.output.lockedCaption, entry.output.projectCaption];
  }
  return [entry.caption];
}

/** Throws an ExtractError naming every mapped type or caption the snapshot does not carry. */
export function resolveTextFields(
  snapshot: BubbleMeta,
  entries: readonly TextFieldEntry[] = TEXT_FIELDS
): void {
  const extractable = new Set<string>(EXTRACT_TYPES.map((t) => t.key));
  const notExtracted = new Set<string>();
  const missing: string[] = [];
  for (const entry of entries) {
    if (!extractable.has(entry.typeKey)) notExtracted.add(entry.typeKey);
    const displays = new Set(snapshot.types[entry.typeKey]?.fields.map((f) => f.display));
    for (const caption of requiredCaptions(entry)) {
      if (!displays.has(caption)) missing.push(`${entry.typeKey} · ${caption}`);
    }
  }
  if (missing.length === 0 && notExtracted.size === 0) return;
  const parts: string[] = [];
  if (missing.length > 0) parts.push(`not in the snapshot: ${missing.join(', ')}`);
  if (notExtracted.size > 0) parts.push(`not extracted: ${[...notExtracted].join(', ')}`);
  throw new ExtractError(`text field map does not resolve (${parts.join('; ')})`);
}
