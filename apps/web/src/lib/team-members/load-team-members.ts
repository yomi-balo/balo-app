import 'server-only';

import { partyMembershipsRepository, type PartyType } from '@balo/db';
import { CAPABILITIES, hasCapability, type Capability, type CapabilityScope } from '@/lib/authz';
import { log } from '@/lib/logging';
import { toTeamMemberView } from './member-view';
import type { TeamMemberView, TeamViewer } from './types';

/** The capabilities the Members card branches on, in the order they are resolved. */
const VIEWER_CAPABILITIES: readonly Capability[] = [
  CAPABILITIES.MANAGE_MEMBERS,
  CAPABILITIES.MANAGE_ORG,
];

/**
 * Resolve what the viewer may do on this party's Team surface. Both capabilities are read
 * live through `hasCapability` (never from the session cookie), in parallel.
 */
export async function resolveTeamViewer(
  actor: { id: string },
  scope: CapabilityScope
): Promise<TeamViewer> {
  const held = await Promise.all(
    VIEWER_CAPABILITIES.map((capability) => hasCapability(actor, capability, scope))
  );
  return {
    userId: actor.id,
    capabilities: VIEWER_CAPABILITIES.filter((_capability, index) => held[index] === true),
  };
}

/**
 * Every live member of the party as the card renders them, or `null` when the read fails —
 * the failure stays inside the Members card (its own error state) instead of blanking the
 * whole surface.
 */
export async function loadTeamMembers(
  partyType: PartyType,
  partyId: string
): Promise<TeamMemberView[] | null> {
  try {
    const rows = await partyMembershipsRepository.listForSettings(partyType, partyId);
    return rows.map(toTeamMemberView);
  } catch (error) {
    log.error('Failed to load team members', {
      partyType,
      partyId,
      error: error instanceof Error ? error.message : String(error),
      stack: error instanceof Error ? error.stack : undefined,
    });
    return null;
  }
}
