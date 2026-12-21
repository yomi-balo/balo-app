import { describe, expect, it } from 'vitest';
import {
  HANDOVER_CLOSED_ERROR,
  HANDOVER_EXPERT_ON_TEAM_ERROR,
  HANDOVER_PROPOSAL_CALL_IN_PROGRESS_ERROR,
  HANDOVER_STALE_ERROR,
  HANDOVER_TEAMMATE_ON_REQUEST_ERROR,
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

describe('proposal handover refusal copy', () => {
  it('asks for another teammate when one is already on the request', () => {
    expect(HANDOVER_TEAMMATE_ON_REQUEST_ERROR).toBe(
      'That teammate is already on this request. Pick someone else.'
    );
  });

  it('asks to retry once the call on the proposal ends', () => {
    expect(HANDOVER_PROPOSAL_CALL_IN_PROGRESS_ERROR).toBe(
      'A call on this proposal is happening now. Try again once it ends.'
    );
  });
});
