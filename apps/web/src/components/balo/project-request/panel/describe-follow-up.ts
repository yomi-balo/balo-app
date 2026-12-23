/**
 * BAL-724 — pure helpers for the `describe` step and its one follow-up question.
 */

import {
  MAX_FOLLOW_UP_ANSWER_LENGTH,
  MAX_PROJECT_DESCRIPTION_TEXT_LENGTH,
} from '@balo/shared/project-requests';
import type { ProjectDraft } from './use-project-draft';

/** The option the app always adds after the model's own. */
export const FOLLOW_UP_SOMETHING_ELSE = 'Something else';

/** What the client picked and typed on the question view. */
export interface FollowUpAnswer {
  selected: string[];
  text: string;
}

/** The answer as one string for the second draft: the picked options, then the free text. */
export function composeFollowUpAnswer(answer: FollowUpAnswer): string {
  return [answer.selected.join('; '), answer.text.trim()]
    .filter((part) => part !== '')
    .join('\n')
    .slice(0, MAX_FOLLOW_UP_ANSWER_LENGTH);
}

/** One of the model's options or some text is enough; "Something else" alone says nothing. */
export function canSubmitFollowUp(answer: FollowUpAnswer): boolean {
  return (
    answer.text.trim() !== '' ||
    answer.selected.some((option) => option !== FOLLOW_UP_SOMETHING_ELSE)
  );
}

/**
 * The typed text with an answer folded in, for a draft that can no longer send the answer on its
 * own. The text is what gives way at the cap.
 */
export function textWithAnswer(text: string, answer: string): string {
  if (answer === '') return text;
  const room = MAX_PROJECT_DESCRIPTION_TEXT_LENGTH - answer.length - 2;
  return [text.slice(0, Math.max(0, room)), answer]
    .filter((part) => part !== '')
    .join('\n\n')
    .slice(0, MAX_PROJECT_DESCRIPTION_TEXT_LENGTH);
}

/**
 * Identity of what a brief is drafted from — "is this the brief for what is on screen?".
 * Document order and surrounding whitespace in the text do not count.
 */
export function requesterSourceKey(
  documents: ProjectDraft['documents'],
  describeText: string
): string {
  const documentKeys = documents
    .map((doc) => doc.r2Key)
    .sort((a, b) => a.localeCompare(b))
    .join('\n');
  return `${documentKeys}\u0000${describeText.trim()}`;
}
