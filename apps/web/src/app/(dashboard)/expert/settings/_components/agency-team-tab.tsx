import { DomainsSection } from '@/components/balo/domain-join/domains-section';
import { AgencyMembersCard } from '@/components/balo/team-members/agency-members-card';
import type { AgencyTeamTabData } from './settings-tabs';

interface AgencyTeamTabProps {
  team: AgencyTeamTabData;
}

/**
 * The agency Team tab (BAL-684, replacing the BAL-347 Domains tab) — the Members card for
 * every live agency member, then the read-only Domains card for `MANAGE_MEMBERS` holders
 * (`domains` is `undefined` for everyone else, and the card is not rendered). Balo staff manage
 * domains (BAL-594). A manager with work whose expert has left also sees the "Needs an expert"
 * band above the list, with an Assign menu on each row (BAL-685, BAL-686). Structural party-type
 * guarantee: this tree imports ONLY `AgencyMembersCard` (which wraps `MembersSection` and its
 * band) and `DomainsSection` — it has NO import path to the company-only
 * join-mode / join-request components, so they cannot render for an agency.
 */
export function AgencyTeamTab({ team }: Readonly<AgencyTeamTabProps>): React.JSX.Element {
  const { domains, ...dto } = team;
  return (
    <div className="flex flex-col gap-5">
      <AgencyMembersCard dto={dto} />
      {domains !== undefined && (
        <DomainsSection party="agency" partyName={dto.partyName} domains={domains} />
      )}
    </div>
  );
}
