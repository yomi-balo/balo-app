import { partyDomainsStaffRepository, usersRepository } from '@balo/db';
import { isCompanyAwaitingClaim } from '@balo/shared/parties';
import { hasRevokedStaffLinks } from './rules.js';

/**
 * Decides, per event, whether the Balo-side `admin_users` fan-out applies. Returning `false`
 * leaves `data.adminUserIds` unset, so every `admin_users` rule on the event resolves to nobody.
 */
type OwnerElseAdminsGate = (
  payload: Record<string, unknown>,
  data: Record<string, unknown>
) => Promise<boolean>;

/**
 * BAL-720 (D3): the Balo alert on a proposal exists only while nobody has joined the company. The
 * gate reads the company's live membership through the one shared predicate and records the verdict
 * as `data.awaitingClientClaim`, which the `admin_users` rule conditions read. A payload with no
 * `companyId` (an in-flight job from before the field existed) is treated as not awaiting.
 */
async function companyAwaitsClaimGate(
  payload: Record<string, unknown>,
  data: Record<string, unknown>
): Promise<boolean> {
  const companyId = payload.companyId;
  if (typeof companyId !== 'string') {
    data.awaitingClientClaim = false;
    return false;
  }
  const party = await partyDomainsStaffRepository.getPartyForStaff('company', companyId);
  const awaiting = party !== undefined && isCompanyAwaitingClaim(party);
  data.awaitingClientClaim = awaiting;
  return awaiting;
}

/**
 * BAL-702: a handover needs Balo when it revoked staff-emailed proposal links, or when nobody has
 * joined the company. The claim verdict is recorded either way, for the rule and the copy.
 */
async function handoverNeedsBaloGate(
  payload: Record<string, unknown>,
  data: Record<string, unknown>
): Promise<boolean> {
  const awaiting = await companyAwaitsClaimGate(payload, data);
  return awaiting || hasRevokedStaffLinks(payload);
}

/** Events whose `admin_users` fan-out is the Balo owner, else every admin, and the gate on each. */
const OWNER_ELSE_ADMINS_GATES: Readonly<Record<string, OwnerElseAdminsGate>> = {
  // BAL-604: always alert (Balo can then invite someone else).
  'project.track_passed': () => Promise.resolve(true),
  // BAL-702: a handover left the client only reachable through Balo staff.
  'proposal.expert_reassigned': handoverNeedsBaloGate,
  // BAL-720: a proposal landed on a company nobody has joined.
  'project.proposal_submitted': companyAwaitsClaimGate,
  'project.proposal_resubmitted': companyAwaitsClaimGate,
};

/**
 * Resolve the `admin_users` fan-out for the events in `OWNER_ELSE_ADMINS_GATES` (BAL-604, BAL-720).
 * The publisher names only the Balo owner (`baloOwnerUserId`); this is the one home of the fallback
 * admin set, so web never spells a platform-role list. The owner is used only while they are STILL a
 * platform admin: a demoted or departed owner (or none) falls back to every admin, so the alert
 * never goes to someone who can no longer act on it.
 *
 * These events are deliberately NOT in the resolver's `ADMIN_FANOUT_EVENTS`: that set fills
 * `data.adminUserIds` with every admin, which would overwrite the owner. This hydrator is what
 * makes the `admin_users` arm resolve for them.
 */
export async function hydrateOwnerElseAdmins(
  event: string,
  payload: Record<string, unknown>,
  data: Record<string, unknown>
): Promise<void> {
  const gate = OWNER_ELSE_ADMINS_GATES[event];
  if (gate === undefined) return;
  if (!(await gate(payload, data))) return;
  const owner = payload.baloOwnerUserId;
  const admins = await usersRepository.findIdsByPlatformRoles(['admin', 'super_admin']);
  data.adminUserIds = typeof owner === 'string' && admins.includes(owner) ? [owner] : admins;
}
