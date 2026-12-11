import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('server-only', () => ({}));

const mockFindProfileById = vi.fn();
const mockListLiveAgencyIds = vi.fn();
vi.mock('@balo/db', () => ({
  expertsRepository: { findProfileById: (...args: unknown[]) => mockFindProfileById(...args) },
  partyMembershipsRepository: {
    listLiveAgencyIds: (...args: unknown[]) => mockListLiveAgencyIds(...args),
  },
}));

import { log } from '@/lib/logging';
import { resolveViewerAgencyId } from './viewer-agency';

describe('resolveViewerAgencyId (BAL-699)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockListLiveAgencyIds.mockResolvedValue([]);
  });

  it("returns the expert profile's agency without reading memberships", async () => {
    mockFindProfileById.mockResolvedValue({ id: 'ep-1', agencyId: 'agency-profile' });
    mockListLiveAgencyIds.mockResolvedValue(['agency-membership']);

    await expect(resolveViewerAgencyId({ id: 'u-1', expertProfileId: 'ep-1' })).resolves.toBe(
      'agency-profile'
    );
    expect(mockFindProfileById).toHaveBeenCalledWith('ep-1');
    expect(mockListLiveAgencyIds).not.toHaveBeenCalled();
  });

  it('falls back to the oldest live membership when the viewer has no profile', async () => {
    mockListLiveAgencyIds.mockResolvedValue(['agency-a']);

    await expect(resolveViewerAgencyId({ id: 'u-2' })).resolves.toBe('agency-a');
    expect(mockFindProfileById).not.toHaveBeenCalled();
    expect(mockListLiveAgencyIds).toHaveBeenCalledWith('u-2');
  });

  it('falls back to the membership when the profile has no agency yet', async () => {
    mockFindProfileById.mockResolvedValue({ id: 'ep-3', agencyId: null });
    mockListLiveAgencyIds.mockResolvedValue(['agency-b']);

    await expect(resolveViewerAgencyId({ id: 'u-3', expertProfileId: 'ep-3' })).resolves.toBe(
      'agency-b'
    );
  });

  it('falls back to the membership when the profile row is gone', async () => {
    mockFindProfileById.mockResolvedValue(undefined);
    mockListLiveAgencyIds.mockResolvedValue(['agency-c']);

    await expect(resolveViewerAgencyId({ id: 'u-4', expertProfileId: 'ep-4' })).resolves.toBe(
      'agency-c'
    );
  });

  it('uses the oldest membership and warns when there is more than one', async () => {
    mockListLiveAgencyIds.mockResolvedValue(['agency-old', 'agency-new']);

    await expect(resolveViewerAgencyId({ id: 'u-5' })).resolves.toBe('agency-old');
    expect(log.warn).toHaveBeenCalledWith(
      'Viewer belongs to more than one agency; using the oldest',
      { userId: 'u-5', agencyCount: 2 }
    );
  });

  it('does not warn for a single membership', async () => {
    mockListLiveAgencyIds.mockResolvedValue(['agency-d']);

    await resolveViewerAgencyId({ id: 'u-6' });
    expect(log.warn).not.toHaveBeenCalled();
  });

  it('returns null when the viewer has no profile agency and no membership', async () => {
    await expect(resolveViewerAgencyId({ id: 'u-7' })).resolves.toBeNull();
  });

  it('propagates a read error', async () => {
    mockListLiveAgencyIds.mockRejectedValue(new Error('db down'));

    await expect(resolveViewerAgencyId({ id: 'u-8' })).rejects.toThrow('db down');
  });
});
