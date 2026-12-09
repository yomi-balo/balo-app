import { describe, it, expect } from 'vitest';
import type { Capability } from '@balo/shared/authz';
import type { TeamViewer } from '@/lib/team-members/types';
import {
  ADMIN_LOCK_REASON,
  OWNER_LOCK_REASON,
  SELF_LOCK_REASON,
  memberRowPolicy,
} from './row-policy';

const MEMBERS: Capability = 'manage_members';
const ORG: Capability = 'manage_org';

const OWNER_VIEWER: TeamViewer = { userId: 'owner-1', capabilities: [MEMBERS, ORG] };
const ADMIN_VIEWER: TeamViewer = { userId: 'admin-1', capabilities: [MEMBERS] };
const PLAIN_VIEWER: TeamViewer = { userId: 'member-1', capabilities: [] };

describe('memberRowPolicy', () => {
  it('is read-only for a viewer who cannot manage members', () => {
    expect(
      memberRowPolicy({
        party: 'company',
        viewer: PLAIN_VIEWER,
        member: { userId: 'u-2', role: 'member' },
      })
    ).toEqual({ mode: 'read' });
    expect(
      memberRowPolicy({
        party: 'company',
        viewer: PLAIN_VIEWER,
        member: { userId: 'u-2', role: 'owner' },
      })
    ).toEqual({ mode: 'read' });
  });

  it('locks the owner row with the one-owner reason, for the owner too', () => {
    for (const viewer of [ADMIN_VIEWER, OWNER_VIEWER]) {
      expect(
        memberRowPolicy({ party: 'company', viewer, member: { userId: 'someone', role: 'owner' } })
      ).toEqual({ mode: 'locked', reason: OWNER_LOCK_REASON });
    }
  });

  it("locks the viewer's own row", () => {
    expect(
      memberRowPolicy({
        party: 'company',
        viewer: ADMIN_VIEWER,
        member: { userId: 'admin-1', role: 'admin' },
      })
    ).toEqual({ mode: 'locked', reason: SELF_LOCK_REASON });
  });

  it('lets an admin edit a base member, offering the assignable roles', () => {
    expect(
      memberRowPolicy({
        party: 'company',
        viewer: ADMIN_VIEWER,
        member: { userId: 'u-2', role: 'member' },
      })
    ).toEqual({ mode: 'edit', choices: ['admin', 'member'] });
    expect(
      memberRowPolicy({
        party: 'agency',
        viewer: ADMIN_VIEWER,
        member: { userId: 'u-2', role: 'expert' },
      })
    ).toEqual({ mode: 'edit', choices: ['admin', 'expert'] });
  });

  it('locks an admin row for an admin viewer with the owner-only reason', () => {
    expect(
      memberRowPolicy({
        party: 'company',
        viewer: ADMIN_VIEWER,
        member: { userId: 'u-3', role: 'admin' },
      })
    ).toEqual({ mode: 'locked', reason: ADMIN_LOCK_REASON });
  });

  it('lets the owner edit an admin', () => {
    expect(
      memberRowPolicy({
        party: 'agency',
        viewer: OWNER_VIEWER,
        member: { userId: 'u-3', role: 'admin' },
      })
    ).toEqual({ mode: 'edit', choices: ['admin', 'expert'] });
  });
});
