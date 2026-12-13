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

/**
 * The three lines of the confirmation: what the new owner gains, what the previous owner keeps
 * and what they lose. The "already manages" arm follows the target's capability, not their role.
 */
export function transferChangeLines(
  partyType: PartyKind,
  owner: Pick<OwnershipMemberDto, 'name'>,
  target: Pick<OwnershipMemberDto, 'name' | 'role'>
): Array<[string, string]> {
  const scope = PARTY_ADMIN_SCOPE[partyType];
  const to = firstName(target.name);
  const from = firstName(owner.name);
  const alreadyManages = roleHasCapability(target.role, CAPABILITIES.MANAGE_MEMBERS);
  const gains = alreadyManages
    ? `Changing and removing admins. ${to} already manages ${scope}.`
    : `Everything an owner can do: managing ${scope}, and changing or removing admins.`;
  return [
    [`${to} gains`, gains],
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

export type OwnershipFooterKind =
  | 'personal'
  | 'no_owner'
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
    `${partyName} has no owner on record, so there is no one to transfer from.`,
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
  if (owner === null) return 'no_owner';
  if (teammates.length === 0) return party.partyType === 'agency' ? 'agency_of_one' : 'team_of_one';
  if (!canTransfer) return 'view_only';
  return null;
}

export const staleTeamError = (partyName: string): string =>
  `The ${partyName} team changed while you were here. Check who the owner is now, then try again.`;

export const successToast = (target: Pick<OwnershipMemberDto, 'name'>): string =>
  `Ownership transferred to ${target.name}`;

export const successStatus = (
  partyName: string,
  owner: Pick<OwnershipMemberDto, 'name'>,
  target: Pick<OwnershipMemberDto, 'name'>
): string =>
  `Ownership transferred. ${target.name} owns ${partyName}, and ${owner.name} is now an admin.`;
