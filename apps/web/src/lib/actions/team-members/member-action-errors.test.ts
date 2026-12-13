import { describe, expect, it } from 'vitest';
import {
  HANDOVER_CLOSED_ERROR,
  HANDOVER_EXPERT_ON_TEAM_ERROR,
  HANDOVER_STALE_ERROR,
} from './member-action-errors';

describe('handover refusal copy', () => {
  it('tells the viewer the list has been updated instead of asking for a refresh', () => {
    expect(HANDOVER_CLOSED_ERROR).toBe('This work has closed or moved. The list has been updated.');
    expect(HANDOVER_STALE_ERROR).toBe(
      'Someone just changed who has this. The list has been updated.'
    );
  });

  it('names the work, not the expert, when the expert is still on the team', () => {
    expect(HANDOVER_EXPERT_ON_TEAM_ERROR).toBe(
      "That work's expert is still on the team, so it can't be handed over here."
    );
  });
});
