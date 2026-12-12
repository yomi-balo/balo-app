import { htmlToPlainText } from '../rich-text';

/**
 * The longest sanitised note HTML the `proposal.sent_to_contact` payload accepts. The API's event
 * schema and the web send action both read it; the action checks it before saving anything.
 */
export const CONTACT_NOTE_MAX_HTML_CHARS = 20000;

const ATTACHED_SUFFIX = ' Full PDF attached.';
const NO_NOTE_PREVIEW = 'Your proposal is ready to review.';
// Anchored and bounded: the negated class cannot overlap the terminator, so the scan is linear.
const FIRST_SENTENCE = /^[^.!?]*[.!?]/;

/** The subject of the proposal email sent to the client's contact. */
export function proposalContactEmailSubject(proposalTitle: string): string {
  return `Proposal: ${proposalTitle}`;
}

/**
 * The inbox preview line: the first sentence of the note's plain text, then " Full PDF attached."
 * when the PDF rides along. With no note it is "Your proposal is ready to review.". A note with
 * no sentence terminator is used whole.
 */
export function proposalContactEmailPreviewLine(
  noteHtml: string | null,
  pdfAttached: boolean
): string {
  const suffix = pdfAttached ? ATTACHED_SUFFIX : '';
  const text = noteHtml === null ? '' : htmlToPlainText(noteHtml);
  if (text === '') return `${NO_NOTE_PREVIEW}${suffix}`;
  const first = FIRST_SENTENCE.exec(text)?.[0] ?? text;
  return `${first}${suffix}`;
}
