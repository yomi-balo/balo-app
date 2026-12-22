import { describe, expect, it } from 'vitest';
import { planBookableNotices, type BookableNoticeCandidate } from './bookable-notice';

function candidate(overrides: Partial<BookableNoticeCandidate> = {}): BookableNoticeCandidate {
  return {
    engagementId: 'e1',
    recipientId: 'u1',
    caseTitle: 'Flow audit',
    reason: 'missed_call',
    ...overrides,
  };
}

function counter(): () => string {
  let n = 0;
  return () => `id-${++n}`;
}

describe('planBookableNotices', () => {
  it('returns nothing for no candidates', () => {
    expect(
      planBookableNotices({ expertFirstName: 'Priya', candidates: [], mintId: counter() })
    ).toEqual({ payloads: [], analytics: [] });
  });

  it('builds one payload per candidate with a minted correlation id', () => {
    const plan = planBookableNotices({
      expertFirstName: 'Priya',
      candidates: [
        candidate(),
        candidate({ engagementId: 'e2', recipientId: 'u2', reason: 'opened_by_message' }),
      ],
      mintId: counter(),
    });
    expect(plan.payloads).toEqual([
      {
        correlationId: 'id-1',
        engagementId: 'e1',
        recipientId: 'u1',
        expertFirstName: 'Priya',
        caseTitle: 'Flow audit',
        reason: 'missed_call',
      },
      {
        correlationId: 'id-2',
        engagementId: 'e2',
        recipientId: 'u2',
        expertFirstName: 'Priya',
        caseTitle: 'Flow audit',
        reason: 'opened_by_message',
      },
    ]);
  });

  it('groups analytics per reason with nonzero counts only', () => {
    const plan = planBookableNotices({
      expertFirstName: 'Priya',
      candidates: [
        candidate({ engagementId: 'e1' }),
        candidate({ engagementId: 'e2' }),
        candidate({ engagementId: 'e3', reason: 'opened_by_message' }),
      ],
      mintId: counter(),
    });
    expect(plan.analytics).toEqual([
      { reason: 'missed_call', case_count: 2 },
      { reason: 'opened_by_message', case_count: 1 },
    ]);

    const single = planBookableNotices({
      expertFirstName: 'Priya',
      candidates: [candidate()],
      mintId: counter(),
    });
    expect(single.analytics).toEqual([{ reason: 'missed_call', case_count: 1 }]);
  });

  it('caps a 300-character case title at 200', () => {
    const plan = planBookableNotices({
      expertFirstName: 'Priya',
      candidates: [candidate({ caseTitle: 'x'.repeat(300) })],
      mintId: counter(),
    });
    expect(plan.payloads[0]?.caseTitle).toHaveLength(200);
  });

  it.each([null, undefined, '', '   '])('falls back to "Your expert" for %j', (name) => {
    const plan = planBookableNotices({
      expertFirstName: name,
      candidates: [candidate()],
      mintId: counter(),
    });
    expect(plan.payloads[0]?.expertFirstName).toBe('Your expert');
  });
});
