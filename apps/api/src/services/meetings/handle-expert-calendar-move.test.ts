import { describe, expect, it } from 'vitest';
import { handleExpertCalendarMove } from './handle-expert-calendar-move.js';

describe('handleExpertCalendarMove', () => {
  it('answers not_requestable for every move', async () => {
    const verdict = await handleExpertCalendarMove({
      meetingId: 'meeting-1',
      expertProfileId: 'expert-1',
      observedStart: new Date('2026-12-23T01:00:00Z'),
      observedEnd: new Date('2026-12-23T02:00:00Z'),
    });
    expect(verdict).toEqual({ kind: 'not_requestable' });
  });
});
