import { describe, expect, it } from 'vitest';
import {
  CONTACT_ACTIONS,
  CONTACT_LANDINGS,
  CONTACT_RESEND_WINDOW_MS,
  isRefreshableContactLink,
  type LiveContactLinkRef,
  type PresentedContactLink,
} from './proposal-contact-link';

const NOW = new Date('2026-12-12T00:00:00Z');
const PRESENTED_ID = 'presented-link';

const presented = (over: Partial<PresentedContactLink> = {}): PresentedContactLink => ({
  id: PRESENTED_ID,
  isContactLink: true,
  revokedAt: null,
  deletedAt: null,
  expiresAt: new Date('2026-12-11T00:00:00Z'),
  ...over,
});

const child = (over: Partial<LiveContactLinkRef> = {}): LiveContactLinkRef => ({
  id: 'child-link',
  refreshedFromLinkId: PRESENTED_ID,
  ...over,
});

describe('CONTACT_ACTIONS / CONTACT_LANDINGS', () => {
  it('lists the four contact actions in display order', () => {
    expect(CONTACT_ACTIONS).toEqual(['accept', 'changes', 'message', 'call']);
  });

  it('adds share and project as landings only', () => {
    expect(CONTACT_LANDINGS).toEqual(['accept', 'changes', 'message', 'call', 'share', 'project']);
  });
});

describe('isRefreshableContactLink', () => {
  it('allows the resend window to be 24 hours', () => {
    expect(CONTACT_RESEND_WINDOW_MS).toBe(24 * 60 * 60 * 1000);
  });

  it('refreshes a revoked link exactly at the end of the resend window', () => {
    expect(
      isRefreshableContactLink(
        presented({ revokedAt: new Date(NOW.getTime() - CONTACT_RESEND_WINDOW_MS) }),
        child(),
        NOW
      )
    ).toBe(true);
  });

  it('does not refresh a revoked link once the resend window has passed', () => {
    expect(
      isRefreshableContactLink(
        presented({ revokedAt: new Date(NOW.getTime() - CONTACT_RESEND_WINDOW_MS - 1) }),
        child(),
        NOW
      )
    ).toBe(false);
  });

  it('refreshes an expired, unrevoked contact link with no live child', () => {
    expect(isRefreshableContactLink(presented(), null, NOW)).toBe(true);
  });

  it('refreshes a contact link that expires exactly now', () => {
    expect(isRefreshableContactLink(presented({ expiresAt: NOW }), null, NOW)).toBe(true);
  });

  it('does not refresh a live, unexpired contact link', () => {
    expect(
      isRefreshableContactLink(
        presented({ expiresAt: new Date('2026-12-13T00:00:00Z') }),
        null,
        NOW
      )
    ).toBe(false);
  });

  it('refreshes a revoked link whose live child was refreshed from it', () => {
    expect(
      isRefreshableContactLink(
        presented({ revokedAt: new Date('2026-12-11T12:00:00Z') }),
        child(),
        NOW
      )
    ).toBe(true);
  });

  it('refreshes a revoked link with a live child even before the presented link would expire', () => {
    expect(
      isRefreshableContactLink(
        presented({
          revokedAt: new Date('2026-12-11T12:00:00Z'),
          expiresAt: new Date('2027-01-01T00:00:00Z'),
        }),
        child(),
        NOW
      )
    ).toBe(true);
  });

  it.each([
    ['a revoked link with no live contact link', null],
    [
      'a revoked link whose live link came from a staff resend',
      child({ refreshedFromLinkId: null }),
    ],
    [
      'a revoked link whose live link was refreshed from another link',
      child({ refreshedFromLinkId: 'another-link' }),
    ],
  ] as const)('does not refresh %s', (_label, live) => {
    expect(
      isRefreshableContactLink(
        presented({ revokedAt: new Date('2026-12-11T12:00:00Z') }),
        live,
        NOW
      )
    ).toBe(false);
  });

  it('does not refresh a colleague link, even when expired', () => {
    expect(isRefreshableContactLink(presented({ isContactLink: false }), null, NOW)).toBe(false);
  });

  it('does not refresh a soft-deleted contact link', () => {
    expect(
      isRefreshableContactLink(
        presented({ deletedAt: new Date('2026-12-11T00:00:00Z') }),
        null,
        NOW
      )
    ).toBe(false);
  });

  it('does not refresh a soft-deleted revoked link even with a matching child', () => {
    expect(
      isRefreshableContactLink(
        presented({
          revokedAt: new Date('2026-12-11T12:00:00Z'),
          deletedAt: new Date('2026-12-11T13:00:00Z'),
        }),
        child(),
        NOW
      )
    ).toBe(false);
  });
});
