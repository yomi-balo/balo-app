import { describe, it, expect, beforeEach, vi } from 'vitest';

const { mockEngagementFindById, mockFindProfileById } = vi.hoisted(() => ({
  mockEngagementFindById: vi.fn(),
  mockFindProfileById: vi.fn(),
}));

vi.mock('@balo/db', () => ({
  engagementsRepository: { findById: mockEngagementFindById },
  expertsRepository: { findProfileById: mockFindProfileById },
}));

import { resolvePayeeAgencyId } from './resolve-payee-agency.js';

describe('resolvePayeeAgencyId', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("returns the engagement's pinned delivering agency and never reads the profile", async () => {
    mockEngagementFindById.mockResolvedValue({ deliveringAgencyId: 'agency_pin' });

    const result = await resolvePayeeAgencyId({
      engagementId: 'eng_1',
      expertProfileId: 'expert_1',
    });

    expect(result).toBe('agency_pin');
    expect(mockEngagementFindById).toHaveBeenCalledWith('eng_1');
    expect(mockFindProfileById).not.toHaveBeenCalled();
  });

  it('keeps a NULL pin NULL even when the profile has an agency now', async () => {
    mockEngagementFindById.mockResolvedValue({ deliveringAgencyId: null });
    mockFindProfileById.mockResolvedValue({ agencyId: 'agency_now' });

    const result = await resolvePayeeAgencyId({
      engagementId: 'eng_1',
      expertProfileId: 'expert_1',
    });

    expect(result).toBeNull();
    expect(mockFindProfileById).not.toHaveBeenCalled();
  });

  it('returns null when the engagement row cannot be read', async () => {
    mockEngagementFindById.mockResolvedValue(undefined);

    await expect(
      resolvePayeeAgencyId({ engagementId: 'eng_gone', expertProfileId: 'expert_1' })
    ).resolves.toBeNull();
  });

  it("falls back to the delivering profile's agency when the session has no engagement", async () => {
    mockFindProfileById.mockResolvedValue({ agencyId: 'agency_profile' });

    const result = await resolvePayeeAgencyId({ engagementId: null, expertProfileId: 'expert_1' });

    expect(result).toBe('agency_profile');
    expect(mockFindProfileById).toHaveBeenCalledWith('expert_1');
    expect(mockEngagementFindById).not.toHaveBeenCalled();
  });

  it('returns null when the profile has no agency or does not exist', async () => {
    mockFindProfileById.mockResolvedValueOnce({ agencyId: null });
    await expect(
      resolvePayeeAgencyId({ engagementId: null, expertProfileId: 'expert_1' })
    ).resolves.toBeNull();

    mockFindProfileById.mockResolvedValueOnce(undefined);
    await expect(
      resolvePayeeAgencyId({ engagementId: null, expertProfileId: 'expert_1' })
    ).resolves.toBeNull();
  });
});
