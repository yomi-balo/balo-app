import 'server-only';

import { partyInvitesRepository, type PartyType } from '@balo/db';
import { personDisplayName } from '@balo/shared/parties';
import { log } from '@/lib/logging';
import { loadInviteEligibility, type InviteEligibility } from '@/lib/party-invites/eligibility';
import type { PartyInviteView, TeamInvitesDto } from './types';

const INVITER_FALLBACK = 'A teammate';

function describeFailure(error: unknown): { error: string; stack: string | undefined } {
  return {
    error: error instanceof Error ? error.message : String(error),
    stack: error instanceof Error ? error.stack : undefined,
  };
}

async function readEligibility(
  partyType: PartyType,
  partyId: string
): Promise<InviteEligibility | null> {
  try {
    return await loadInviteEligibility(partyType, partyId);
  } catch (error) {
    log.error('Failed to read invite eligibility', {
      partyType,
      partyId,
      ...describeFailure(error),
    });
    return null;
  }
}

async function readWaiting(
  partyType: PartyType,
  partyId: string
): Promise<PartyInviteView[] | null> {
  try {
    const rows = await partyInvitesRepository.listWaitingForParty(partyType, partyId);
    return rows.map((row) => ({
      id: row.id,
      email: row.email,
      invitedByName: personDisplayName(row.inviterFirstName, row.inviterLastName, INVITER_FALLBACK),
      sentAt: row.lastSentAt,
    }));
  } catch (error) {
    log.error('Failed to load waiting party invites', {
      partyType,
      partyId,
      ...describeFailure(error),
    });
    return null;
  }
}

/**
 * The invite controls' data for a team surface, or null when there are none to show. Only a
 * manager reads anything: a viewer who cannot manage members gets null with no reads at all. A
 * party that may not invite (no live domain, a personal workspace, directory authority), or whose
 * eligibility read failed, also gets null. A failed read of the waiting list alone keeps the
 * controls and sends `waiting: null`, which the list renders as its own error state.
 */
export async function loadTeamInvites(
  partyType: PartyType,
  partyId: string,
  manages: boolean
): Promise<TeamInvitesDto | null> {
  if (!manages) return null;

  const eligibility = await readEligibility(partyType, partyId);
  if (!eligibility?.eligible) return null;

  return { domains: eligibility.domains, waiting: await readWaiting(partyType, partyId) };
}
