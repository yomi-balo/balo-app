import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('server-only', () => ({}));

const mocks = vi.hoisted(() => ({ loadInputs: vi.fn(), logWarn: vi.fn() }));

vi.mock('@balo/db', () => ({
  expertSearchabilityRepository: { loadInputs: (...a: unknown[]) => mocks.loadInputs(...a) },
}));
vi.mock('@/lib/logging', () => ({
  log: { warn: mocks.logWarn, error: vi.fn(), info: vi.fn() },
}));

import { resolveEoiBookableRefusal } from './eoi-bookable-gate';

const BOOKABLE_INPUTS = {
  headline: 'Salesforce architect',
  bio: 'Ten years of delivery.',
  avatarUrl: 'https://example.com/a.png',
  rateCents: 5000,
  phoneVerifiedAt: new Date('2026-01-01T00:00:00Z'),
  userDeletedAt: null,
  agencyDepartedAt: null,
  calendarConnections: [{ credentialStatus: 'ACTIVE' }],
  hasActiveAvailabilityRules: true,
  hasPayoutDetails: false,
};

function snapshot(inputs: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    inputs: { ...BOOKABLE_INPUTS, ...inputs },
    currentSearchable: true,
    currentBookable: true,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.loadInputs.mockResolvedValue(snapshot());
});

describe('resolveEoiBookableRefusal', () => {
  it('returns null when the expert is bookable', async () => {
    expect(await resolveEoiBookableRefusal('profile-1', true)).toBeNull();
    expect(mocks.loadInputs).toHaveBeenCalledWith('profile-1');
  });

  it('names the phone first when several steps are missing', async () => {
    mocks.loadInputs.mockResolvedValue(
      snapshot({
        phoneVerifiedAt: null,
        calendarConnections: [],
        hasActiveAvailabilityRules: false,
      })
    );
    const refusal = await resolveEoiBookableRefusal('profile-1', true);
    expect(refusal).toEqual({
      reason: 'Verify your mobile number to send',
      missing: ['phone', 'calendar', 'availability'],
      blockedBeyondSteps: null,
    });
  });

  it('names the calendar when only the phone is done', async () => {
    mocks.loadInputs.mockResolvedValue(snapshot({ calendarConnections: [] }));
    const refusal = await resolveEoiBookableRefusal('profile-1', true);
    expect(refusal?.reason).toBe('Connect a calendar to send');
    expect(refusal?.missing).toEqual(['calendar']);
  });

  it('uses the third-person copy for a covering admin', async () => {
    mocks.loadInputs.mockResolvedValue(snapshot({ phoneVerifiedAt: null }));
    const refusal = await resolveEoiBookableRefusal('profile-1', false);
    expect(refusal?.reason).toBe('Your teammate needs a verified mobile first');
  });

  it('reports an incomplete profile when only the profile fails', async () => {
    mocks.loadInputs.mockResolvedValue(snapshot({ headline: '', bio: '' }));
    const refusal = await resolveEoiBookableRefusal('profile-1', true);
    expect(refusal).toEqual({
      reason: 'Finish your profile to send',
      missing: [],
      blockedBeyondSteps: 'profile',
    });
  });

  it('reports held when the expert has left their agency', async () => {
    mocks.loadInputs.mockResolvedValue(snapshot({ agencyDepartedAt: new Date() }));
    const refusal = await resolveEoiBookableRefusal('profile-1', true);
    expect(refusal?.reason).toBe('You can no longer send interest for this request.');
    expect(refusal?.blockedBeyondSteps).toBe('held');
  });

  it('treats a missing snapshot as held and warns', async () => {
    mocks.loadInputs.mockResolvedValue(undefined);
    const refusal = await resolveEoiBookableRefusal('profile-1', true);
    expect(refusal).toEqual({
      reason: 'You can no longer send interest for this request.',
      missing: [],
      blockedBeyondSteps: 'held',
    });
    expect(mocks.logWarn).toHaveBeenCalledWith('EOI bookable gate: expert profile not found', {
      expertProfileId: 'profile-1',
    });
  });

  it('words the held refusal for a covering admin in the third person', async () => {
    mocks.loadInputs.mockResolvedValue(undefined);
    const refusal = await resolveEoiBookableRefusal('profile-1', false);
    expect(refusal?.reason).toBe('Your teammate can no longer send interest for this request.');
  });
});
