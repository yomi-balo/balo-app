import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('server-only', () => ({}));

const { mockFindByRequest, mockFindEngagement } = vi.hoisted(() => ({
  mockFindByRequest: vi.fn(),
  mockFindEngagement: vi.fn(),
}));
vi.mock('@balo/db', () => ({
  projectEngagementsRepository: { findByProjectRequestId: mockFindByRequest },
  engagementsRepository: { findById: mockFindEngagement },
}));

import { findKickoffEngagementId, loadRequestDelivery } from './request-delivery';

beforeEach(() => {
  mockFindByRequest.mockReset();
  mockFindEngagement.mockReset();
});

describe('loadRequestDelivery', () => {
  it('joins the request engagement with its expert and delivering agency pin', async () => {
    mockFindByRequest.mockResolvedValue({
      id: 'eng-1',
      status: 'active',
      relationshipId: 'rel-won',
    });
    mockFindEngagement.mockResolvedValue({
      id: 'eng-1',
      expertProfileId: 'expert-1',
      deliveringAgencyId: 'agency-a',
    });

    expect(await loadRequestDelivery('req-1')).toEqual({
      id: 'eng-1',
      status: 'active',
      expertProfileId: 'expert-1',
      deliveringAgencyId: 'agency-a',
      wonRelationshipId: 'rel-won',
    });
  });

  it('carries a null won relationship through when the relationship row is gone', async () => {
    mockFindByRequest.mockResolvedValue({ id: 'eng-1', status: 'active', relationshipId: null });
    mockFindEngagement.mockResolvedValue({
      id: 'eng-1',
      expertProfileId: 'expert-1',
      deliveringAgencyId: null,
    });

    expect((await loadRequestDelivery('req-1'))?.wonRelationshipId).toBeNull();
  });

  it('is undefined when the request has no engagement', async () => {
    mockFindByRequest.mockResolvedValue(undefined);
    expect(await loadRequestDelivery('req-2')).toBeUndefined();
    expect(mockFindEngagement).not.toHaveBeenCalled();
  });

  it('is undefined when the engagement row is gone', async () => {
    mockFindByRequest.mockResolvedValue({ id: 'eng-3', status: 'active' });
    mockFindEngagement.mockResolvedValue(undefined);
    expect(await loadRequestDelivery('req-3')).toBeUndefined();
  });
});

describe('findKickoffEngagementId', () => {
  it('reads nothing before kickoff', async () => {
    expect(await findKickoffEngagementId({ id: 'req-4', status: 'proposal_submitted' })).toBe(
      undefined
    );
    expect(mockFindByRequest).not.toHaveBeenCalled();
  });

  it('returns the engagement id once kicked off', async () => {
    mockFindByRequest.mockResolvedValue({ id: 'eng-5', status: 'active' });
    mockFindEngagement.mockResolvedValue({
      id: 'eng-5',
      expertProfileId: 'expert-1',
      deliveringAgencyId: null,
    });
    expect(await findKickoffEngagementId({ id: 'req-5', status: 'kickoff_approved' })).toBe(
      'eng-5'
    );
  });

  it('is undefined when kicked off but no engagement exists yet', async () => {
    mockFindByRequest.mockResolvedValue(undefined);
    expect(await findKickoffEngagementId({ id: 'req-6', status: 'kickoff_approved' })).toBe(
      undefined
    );
  });
});
