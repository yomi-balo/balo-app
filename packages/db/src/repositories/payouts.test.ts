import { describe, it, expect } from 'vitest';
import { pickPayoutDetailsWinner, type PayoutDetailsTieCandidate } from './payouts';

/**
 * The tie rule between an agency's live payout details and a profile's legacy row (BAL-688):
 * the owner's row wins; without one, the most recently verified. Pure, so every branch is
 * pinned here; `payouts.integration.test.ts` proves `adoptLegacyProfileDetails` applies it.
 */

const OLD = new Date('2025-01-01T00:00:00Z');
const NEW = new Date('2026-06-01T00:00:00Z');

function candidate(overrides: Partial<PayoutDetailsTieCandidate> = {}): PayoutDetailsTieCandidate {
  return {
    id: '00000000-0000-4000-8000-000000000001',
    expertProfileId: 'profile-member',
    isOwnerRow: false,
    verifiedAt: null,
    beneficiaryRegisteredAt: null,
    createdAt: OLD,
    ...overrides,
  };
}

describe('pickPayoutDetailsWinner', () => {
  it('keeps a row saved through the agency path, even against a newer owner row', () => {
    const current = candidate({ expertProfileId: null });
    const legacy = candidate({ id: 'b', isOwnerRow: true, verifiedAt: NEW, createdAt: NEW });
    expect(pickPayoutDetailsWinner(current, legacy)).toBe('current');
  });

  it("keeps the current owner's row against a newer verified member row", () => {
    const current = candidate({ isOwnerRow: true });
    const legacy = candidate({ id: 'b', verifiedAt: NEW });
    expect(pickPayoutDetailsWinner(current, legacy)).toBe('current');
  });

  it("lets the owner's legacy row beat a newer verified member row", () => {
    const current = candidate({ verifiedAt: NEW, createdAt: NEW });
    const legacy = candidate({ id: 'b', isOwnerRow: true });
    expect(pickPayoutDetailsWinner(current, legacy)).toBe('legacy');
  });

  it('lets a verified old row beat an unverified recent one, on either side', () => {
    const verifiedOld = candidate({ verifiedAt: OLD, createdAt: OLD });
    const unverifiedNew = candidate({ id: 'b', createdAt: NEW });
    expect(pickPayoutDetailsWinner(verifiedOld, unverifiedNew)).toBe('current');
    expect(pickPayoutDetailsWinner(unverifiedNew, verifiedOld)).toBe('legacy');
  });

  it('counts a beneficiary registration as verification when verified_at is empty', () => {
    const registered = candidate({ beneficiaryRegisteredAt: NEW });
    const verifiedEarlier = candidate({ id: 'b', verifiedAt: OLD });
    expect(pickPayoutDetailsWinner(verifiedEarlier, registered)).toBe('legacy');
  });

  it('prefers verified_at over the registration time of the same row', () => {
    const current = candidate({ verifiedAt: OLD, beneficiaryRegisteredAt: NEW });
    const legacy = candidate({ id: 'b', verifiedAt: new Date('2026-01-01T00:00:00Z') });
    expect(pickPayoutDetailsWinner(current, legacy)).toBe('legacy');
  });

  it('breaks an equal verification time by the later created_at, then the lower id', () => {
    const older = candidate({ id: 'a', verifiedAt: OLD, createdAt: OLD });
    const newer = candidate({ id: 'b', verifiedAt: OLD, createdAt: NEW });
    expect(pickPayoutDetailsWinner(older, newer)).toBe('legacy');

    const lowId = candidate({ id: 'a' });
    const highId = candidate({ id: 'b' });
    expect(pickPayoutDetailsWinner(lowId, highId)).toBe('current');
    expect(pickPayoutDetailsWinner(highId, lowId)).toBe('legacy');
  });

  it('breaks two never-verified rows by the later created_at', () => {
    const current = candidate({ createdAt: OLD });
    const legacy = candidate({ id: 'b', createdAt: NEW });
    expect(pickPayoutDetailsWinner(current, legacy)).toBe('legacy');
  });
});
