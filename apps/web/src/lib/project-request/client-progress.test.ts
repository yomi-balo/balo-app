import { describe, it, expect } from 'vitest';
import { CLIENT_STEP_LABELS, clientProgressFor } from './client-progress';
import type { ProjectRequestStatus } from './resolve-request-lens';

describe('clientProgressFor — five steps', () => {
  it.each<[ProjectRequestStatus, number | null]>([
    ['draft', 1],
    ['requested', 1],
    ['exploratory_meeting_requested', 1],
    ['experts_invited', 1],
    ['eoi_submitted', 2],
    ['proposal_requested', 3],
    ['proposal_submitted', 3],
    ['accepted', 4],
    ['kickoff_approved', 5],
    ['closed', null],
  ])('%s → at %s', (status, at) => {
    const progress = clientProgressFor(status, null);
    if (at === null) {
      expect(progress).toBeNull();
      return;
    }
    expect(progress?.at).toBe(at);
    expect(progress?.steps.map((s) => s.label)).toEqual([...CLIENT_STEP_LABELS]);
  });

  it('marks every step done at kickoff_approved', () => {
    const progress = clientProgressFor('kickoff_approved', null);
    expect(progress?.at).toBe(progress?.steps.length);
  });
});

describe('clientProgressFor — direct leg', () => {
  it.each<[ProjectRequestStatus, number | null]>([
    ['draft', 1],
    ['requested', 1],
    ['exploratory_meeting_requested', 1],
    ['experts_invited', 1],
    ['eoi_submitted', 1],
    ['proposal_requested', 2],
    ['proposal_submitted', 2],
    ['accepted', 3],
    ['kickoff_approved', 4],
    ['closed', null],
  ])('%s → at %s', (status, at) => {
    const progress = clientProgressFor(status, 'Priya');
    if (at === null) {
      expect(progress).toBeNull();
      return;
    }
    expect(progress?.at).toBe(at);
    expect(progress?.steps.map((s) => s.label)).toEqual([
      'Brief sent',
      'Priya is reviewing',
      'Proposal',
      'Project starts',
    ]);
  });

  it('marks every step done at kickoff_approved', () => {
    const progress = clientProgressFor('kickoff_approved', 'Priya');
    expect(progress?.at).toBe(progress?.steps.length);
  });

  it('never names Balo in a step label', () => {
    const labels = clientProgressFor('requested', 'Priya')?.steps.map((s) => s.label) ?? [];
    expect(labels.join(' ')).not.toMatch(/Balo/);
  });
});
