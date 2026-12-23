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
    const progress = clientProgressFor(status, null, true);
    if (at === null) {
      expect(progress).toBeNull();
      return;
    }
    expect(progress?.at).toBe(at);
    expect(progress?.steps.map((s) => s.label)).toEqual([...CLIENT_STEP_LABELS]);
  });

  it('marks every step done at kickoff_approved', () => {
    const progress = clientProgressFor('kickoff_approved', null, true);
    expect(progress?.at).toBe(progress?.steps.length);
  });
});

describe('clientProgressFor — no live expert', () => {
  it.each<ProjectRequestStatus>(['eoi_submitted', 'proposal_requested', 'proposal_submitted'])(
    '%s → held at Under review',
    (status) => {
      const progress = clientProgressFor(status, null, false);
      expect(progress?.at).toBe(1);
      expect(progress?.steps[1]?.label).toBe('Under review');
    }
  );

  it.each<[ProjectRequestStatus, number]>([
    ['accepted', 4],
    ['kickoff_approved', 5],
  ])('%s is not held back', (status, at) => {
    expect(clientProgressFor(status, null, false)?.at).toBe(at);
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
    const progress = clientProgressFor(status, 'Priya', true);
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
    const progress = clientProgressFor('kickoff_approved', 'Priya', true);
    expect(progress?.at).toBe(progress?.steps.length);
  });

  it('never names Balo in a step label', () => {
    const labels = clientProgressFor('requested', 'Priya', true)?.steps.map((s) => s.label) ?? [];
    expect(labels.join(' ')).not.toMatch(/Balo/);
  });
});
