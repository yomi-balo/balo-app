/**
 * What Balo decides to do with a call the expert moved in their own calendar, beyond putting the
 * calendar event back.
 *
 * `not_requestable` is the only verdict today: no hand-off to a reschedule proposal exists yet, so
 * the job restores the event and tells the expert to propose a new time in Balo.
 */
export type ExpertCalendarMoveVerdict = { readonly kind: 'not_requestable' };

export interface HandleExpertCalendarMoveInput {
  readonly meetingId: string;
  readonly expertProfileId: string;
  readonly observedStart: Date;
  readonly observedEnd: Date;
}

/** The seam a later reschedule hand-off widens. It answers `not_requestable` for every move. */
export function handleExpertCalendarMove(
  _input: HandleExpertCalendarMoveInput
): Promise<ExpertCalendarMoveVerdict> {
  return Promise.resolve({ kind: 'not_requestable' });
}
