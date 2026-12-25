import { describe, it, expect, vi, beforeEach } from 'vitest';

// The seams re-read the LIVE `users` row; this suite is not about that gate.
vi.mock('@/lib/auth/live-user', async () => (await import('@/test/live-user-double')).mock);
vi.mock('server-only', () => ({}));

const mockCountCreatedSince = vi.fn();
const mockFindForOwner = vi.fn();
vi.mock('@balo/db', () => ({
  projectBriefParsesRepository: {
    findForOwner: (...args: unknown[]) => mockFindForOwner(...args),
    create: vi.fn(),
    countCreatedSince: (...args: unknown[]) => mockCountCreatedSince(...args),
    markFailed: vi.fn(),
  },
}));
vi.mock('@/lib/api/balo-api-client', () => ({ postBaloApiJson: vi.fn() }));
vi.mock('@/lib/auth/session', () => ({
  getSession: vi.fn(() =>
    Promise.resolve({
      user: {
        id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
        onboardingCompleted: true,
        companyId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
      },
    })
  ),
}));

import { startProjectBriefParseAction } from './actions/start-project-brief-parse';
import { BRIEF_FOLLOW_UP_REJECTED_ERROR, BRIEF_RATE_LIMITED_ERROR } from './brief-start-errors';

describe('brief start errors — the constants are what the action returns', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockCountCreatedSince.mockResolvedValue(0);
  });

  it('the hourly limit', async () => {
    mockCountCreatedSince.mockResolvedValue(1000);

    const result = await startProjectBriefParseAction({ text: 'Migrate from HubSpot' });

    expect(result).toEqual({ success: false, error: BRIEF_RATE_LIMITED_ERROR });
  });

  it('a follow-up whose question this requester cannot answer', async () => {
    mockFindForOwner.mockResolvedValue(undefined);

    const result = await startProjectBriefParseAction({
      text: 'Migrate from HubSpot',
      followUp: { parentParseId: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc', answer: 'Sales' },
    });

    expect(result).toEqual({ success: false, error: BRIEF_FOLLOW_UP_REJECTED_ERROR });
  });
});
