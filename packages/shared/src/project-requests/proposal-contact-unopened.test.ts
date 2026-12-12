import { describe, expect, it } from 'vitest';
import { contactLinkUnopenedWait, type ContactLinkUnopenedRow } from './proposal-contact-unopened';

const NOW = new Date('2026-12-12T00:00:00Z');
const CREATED = new Date('2026-12-09T00:00:00Z');

const row = (over: Partial<ContactLinkUnopenedRow> = {}): ContactLinkUnopenedRow => ({
  accessCount: 0,
  expiresAt: new Date('2026-12-30T00:00:00Z'),
  proposalStatus: 'submitted',
  ownerInvitePending: true,
  baloOwnerUserId: 'owner-1',
  linkCreatedAt: CREATED,
  ...over,
});

describe('contactLinkUnopenedWait', () => {
  it('anchors on the link creation when unopened and still pending', () => {
    expect(contactLinkUnopenedWait(row(), NOW)).toEqual({ anchor: CREATED });
  });

  it.each([
    ['an opened link', { accessCount: 1 }],
    ['an expired link', { expiresAt: new Date('2026-12-11T00:00:00Z') }],
    ['a link expiring right now', { expiresAt: NOW }],
    ['an accepted proposal', { proposalStatus: 'accepted' }],
    ['no current proposal', { proposalStatus: null }],
    ['a claimed invite', { ownerInvitePending: false }],
    ['a missing owner', { baloOwnerUserId: null }],
  ] as const)('is null for %s', (_label, over) => {
    expect(contactLinkUnopenedWait(row(over), NOW)).toBeNull();
  });
});
