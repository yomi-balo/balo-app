import { CAPABILITIES, memberRoleRank, roleHasCapability } from '@balo/shared/authz';
import { PARTY_ADMIN_SCOPE } from '@balo/shared/parties';
import type { TeamMemberView } from '@/lib/team-members/types';
import type { OwnershipMemberDto, OwnershipPartyDto } from './ownership-types';

type PartyKind = OwnershipPartyDto['partyType'];

export function toOwnershipMemberDto(view: TeamMemberView): OwnershipMemberDto {
  return {
    userId: view.userId,
    name: view.name,
    email: view.email,
    role: view.role,
    consults: view.expert?.kind !== 'not_consulting',
    applying: view.expert?.kind === 'applying',
  };
}

/**
 * The live owner (null when the party has none on record) and everyone else, owners-then-admins
 * first and ties by name. The owner is whoever holds `manage_org`, never a role string compare.
 */
export function splitOwnership(members: readonly OwnershipMemberDto[]): {
  owner: OwnershipMemberDto | null;
  teammates: OwnershipMemberDto[];
} {
  const owner = members.find((m) => roleHasCapability(m.role, CAPABILITIES.MANAGE_ORG)) ?? null;
  const teammates = members
    .filter((m) => m !== owner)
    .sort(
      (a, b) => memberRoleRank(a.role) - memberRoleRank(b.role) || a.name.localeCompare(b.name)
    );
  return { owner, teammates };
}

export function firstName(name: string): string {
  return name.split(' ')[0] ?? name;
}

export const SELF_APPOINTMENT_ERROR =
  "Balo staff can't make themselves the owner of a customer team.";

/** What the new owner gains. The "already manages" arm follows the target's capability, not their role. */
function newOwnerGains(
  partyType: PartyKind,
  target: Pick<OwnershipMemberDto, 'name' | 'role'>
): string {
  const scope = PARTY_ADMIN_SCOPE[partyType];
  const to = firstName(target.name);
  const alreadyManages = roleHasCapability(target.role, CAPABILITIES.MANAGE_MEMBERS);
  return alreadyManages
    ? `Changing and removing admins. ${to} already manages ${scope}.`
    : `Everything an owner can do: managing ${scope}, and changing or removing admins.`;
}

/**
 * The three lines of the confirmation: what the new owner gains, what the previous owner keeps
 * and what they lose.
 */
export function transferChangeLines(
  partyType: PartyKind,
  owner: Pick<OwnershipMemberDto, 'name'>,
  target: Pick<OwnershipMemberDto, 'name' | 'role'>
): Array<[string, string]> {
  const scope = PARTY_ADMIN_SCOPE[partyType];
  const to = firstName(target.name);
  const from = firstName(owner.name);
  return [
    [`${to} gains`, newOwnerGains(partyType, target)],
    [`${from} keeps`, `Admin access: managing ${scope}.`],
    [
      `${from} loses`,
      `Changing or removing admins. ${to} can now change ${from}’s role or remove ${from} from the team.`,
    ],
  ];
}

/** Who gets told, as the confirmation words it. Other admins are anyone with `manage_members` bar the two. */
export function whoIsToldLine(
  partyName: string,
  owner: Pick<OwnershipMemberDto, 'name' | 'userId'>,
  target: Pick<OwnershipMemberDto, 'name' | 'userId'>,
  members: readonly OwnershipMemberDto[]
): string {
  const otherAdmins = members.filter(
    (m) =>
      m.userId !== owner.userId &&
      m.userId !== target.userId &&
      roleHasCapability(m.role, CAPABILITIES.MANAGE_MEMBERS)
  );
  return otherAdmins.length > 0
    ? `${owner.name}, ${target.name} and ${partyName}’s other admins will be notified.`
    : `${owner.name} and ${target.name} will be notified.`;
}

/** The one line of the assign confirmation: only the new owner gains anything. */
export function assignChangeLines(
  partyType: PartyKind,
  target: Pick<OwnershipMemberDto, 'name' | 'role'>
): Array<[string, string]> {
  return [[`${firstName(target.name)} gains`, newOwnerGains(partyType, target)]];
}

/** Who gets told on an assign. Other admins are anyone else with `manage_members`. */
export function assignWhoIsToldLine(
  partyName: string,
  target: Pick<OwnershipMemberDto, 'name' | 'userId'>,
  members: readonly OwnershipMemberDto[]
): string {
  const otherAdmins = members.filter(
    (m) => m.userId !== target.userId && roleHasCapability(m.role, CAPABILITIES.MANAGE_MEMBERS)
  );
  return otherAdmins.length > 0
    ? `${target.name} and ${partyName}’s admins will be notified.`
    : `${target.name} will be notified.`;
}

export interface ConfirmPanelCopy {
  heading: string;
  ariaLabel: string;
  lines: Array<[string, string]>;
  note: string;
  toldLine: string;
  keepLabel: string;
  submitLabel: string;
}

/**
 * Every string of the inline confirmation. A null `owner` is the assign arm (the party has no
 * owner on record); otherwise it is a transfer.
 */
export function confirmPanelCopy(
  party: Pick<OwnershipPartyDto, 'partyType' | 'name'>,
  owner: OwnershipMemberDto | null,
  target: OwnershipMemberDto,
  members: readonly OwnershipMemberDto[]
): ConfirmPanelCopy {
  if (owner === null) {
    return {
      heading: `Make ${target.name} the owner of ${party.name}?`,
      ariaLabel: `Make ${target.name} the owner`,
      lines: assignChangeLines(party.partyType, target),
      note: 'An owner can’t leave or be removed. Moving ownership later takes a transfer here. If an owner invite is still pending, it becomes a member invite.',
      toldLine: assignWhoIsToldLine(party.name, target, members),
      keepLabel: 'Cancel',
      submitLabel: 'Make owner',
    };
  }
  return {
    heading: `Transfer ownership of ${party.name} to ${target.name}?`,
    ariaLabel: `Transfer ownership to ${target.name}`,
    lines: transferChangeLines(party.partyType, owner, target),
    note: 'An owner can’t leave or be removed. Moving ownership again takes another transfer here.',
    toldLine: whoIsToldLine(party.name, owner, target, members),
    keepLabel: `Keep ${firstName(owner.name)} as owner`,
    submitLabel: 'Transfer ownership',
  };
}

export interface TeammatesCardCopy {
  title: string;
  description: string;
}

/** The teammates card heading. The assign arm is an ownerless party the staff member can act on. */
export function teammatesCardCopy(input: {
  canAct: boolean;
  owner: OwnershipMemberDto | null;
  partyName: string;
}): TeammatesCardCopy {
  const { canAct, owner, partyName } = input;
  if (!canAct) {
    return {
      title: 'Teammates',
      description:
        owner === null
          ? `The people on the ${partyName} team who could be made owner.`
          : `The people on the ${partyName} team that ownership could move to.`,
    };
  }
  if (owner === null) {
    return {
      title: 'Make a teammate the owner',
      description: `${partyName} has no owner on record. Ownership can only go to someone already on the team.`,
    };
  }
  return {
    title: 'Transfer ownership to a teammate',
    description: `Ownership can only move to someone already on the ${partyName} team. ${firstName(owner.name)} becomes an admin.`,
  };
}

export type OwnershipFooterKind =
  | 'personal'
  | 'no_owner'
  | 'agency_no_owner'
  | 'no_owner_view_only'
  | 'agency_of_one'
  | 'team_of_one'
  | 'view_only';

export interface FooterCopyContext {
  partyName: string;
  /** The owner's first name; unused by arms that have no owner. */
  ownerFirstName: string;
  /** The label of the platform capability that gates the transfer. */
  permissionName: string;
}

export const FOOTER_COPY: Readonly<
  Record<OwnershipFooterKind, (ctx: FooterCopyContext) => string>
> = {
  personal: ({ partyName }) =>
    `${partyName} is a personal workspace, so it has one person and no team to hand it to.`,
  no_owner: ({ partyName }) =>
    `${partyName} has no owner on record. Add someone to the team first, then make them the owner here.`,
  agency_no_owner: ({ partyName }) =>
    `${partyName} has no owner on record. Assigning an owner is only available for companies.`,
  no_owner_view_only: ({ partyName, permissionName }) =>
    `${partyName} has no owner on record. Making a teammate the owner needs the ${permissionName} permission.`,
  agency_of_one: ({ partyName }) =>
    `${partyName} is an agency of one, so there is no teammate to hand ownership to.`,
  team_of_one: ({ partyName, ownerFirstName }) =>
    `${ownerFirstName} is the only person on the ${partyName} team. Ownership can only move to someone already on it, so the new owner needs to join first.`,
  view_only: ({ partyName, permissionName }) =>
    `You can see who owns ${partyName} but not change it. Transferring ownership needs the ${permissionName} permission.`,
};

/** Which note, if any, replaces the "Make owner" controls. First match wins; null means transfer is possible. */
export function ownershipFooterKind(input: {
  party: Pick<OwnershipPartyDto, 'partyType' | 'isPersonal'>;
  owner: OwnershipMemberDto | null;
  teammates: readonly OwnershipMemberDto[];
  canTransfer: boolean;
}): OwnershipFooterKind | null {
  const { party, owner, teammates, canTransfer } = input;
  if (party.isPersonal) return 'personal';
  if (owner === null) {
    if (party.partyType === 'agency') return 'agency_no_owner';
    if (teammates.length === 0) return 'no_owner';
    return canTransfer ? null : 'no_owner_view_only';
  }
  if (teammates.length === 0) return party.partyType === 'agency' ? 'agency_of_one' : 'team_of_one';
  if (!canTransfer) return 'view_only';
  return null;
}

export const staleTeamError = (partyName: string): string =>
  `The ${partyName} team changed while you were here. Check who the owner is now, then try again.`;

export const assignSuccessToast = (
  partyName: string,
  target: Pick<OwnershipMemberDto, 'name'>
): string => `${target.name} is now the owner of ${partyName}`;

export const assignSuccessStatus = (
  partyName: string,
  target: Pick<OwnershipMemberDto, 'name'>
): string => `Owner assigned. ${target.name} now owns ${partyName}.`;

export const successToast = (target: Pick<OwnershipMemberDto, 'name'>): string =>
  `Ownership transferred to ${target.name}`;

export const successStatus = (
  partyName: string,
  owner: Pick<OwnershipMemberDto, 'name'>,
  target: Pick<OwnershipMemberDto, 'name'>
): string =>
  `Ownership transferred. ${target.name} owns ${partyName}, and ${owner.name} is now an admin.`;
