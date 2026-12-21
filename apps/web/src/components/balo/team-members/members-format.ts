import { CAPABILITIES, memberRoleRank, roleHasCapability } from '@balo/shared/authz';
import { formatCurrency } from '@/lib/utils/currency';
import type {
  ExpertStanding,
  HandoverCandidateView,
  PartyInviteView,
  TeamMembersDto,
  TeamMemberView,
} from '@/lib/team-members/types';

type Party = TeamMembersDto['party'];
type JoinMode = NonNullable<TeamMembersDto['joinMode']>;

/** Past this many members the card shows a filter and collapses to this many rows. */
export const FILTER_FROM = 8;

const ROLE_LABEL: Readonly<Record<string, string>> = {
  owner: 'Owner',
  admin: 'Admin',
  member: 'Member',
  expert: 'Expert',
};

/**
 * The base agency role reads "Member", not "Expert", for someone with no expert profile (BAL-699).
 * A display map only: no role is compared, and the stored role is unchanged.
 */
const NON_CONSULTING_ROLE_LABEL: Readonly<Record<string, string>> = {
  expert: 'Member',
};

/** What each assignable role can do, per party — display copy only. */
export const ROLE_HELP: Readonly<Record<Party, Readonly<Record<string, string>>>> = {
  company: {
    admin: 'Manages the team, billing and how people join.',
    member: 'Books consultations and works on projects.',
  },
  agency: {
    admin: 'Manages the team and can open all of its engagements.',
    expert: 'Delivers their own work and sees their own engagements.',
  },
};

/** The role's label. Pass `consults: false` for a member with no expert profile. */
export function roleLabel(role: string, consults = true): string {
  if (!consults) {
    const label = NON_CONSULTING_ROLE_LABEL[role];
    if (label !== undefined) return label;
  }
  return ROLE_LABEL[role] ?? role;
}

/** "an admin" / "a member" — the article follows the label's first letter. */
export function withArticle(role: string, consults = true): string {
  const label = roleLabel(role, consults).toLowerCase();
  return `${/^[aeiou]/.test(label) ? 'an' : 'a'} ${label}`;
}

/**
 * Whether the team is "just you": a company of one, or an agency the server found solo (one live
 * member who consults, `TeamMembersDto.soloAgency`). A lone agency owner with no expert profile
 * is NOT solo (BAL-699): they run an agency with no consultant in it, so they get the list and
 * the invite controls instead of the solo invitation.
 */
export function isSoloTeam(
  party: Party,
  members: readonly TeamMemberView[],
  soloAgency: boolean | undefined
): boolean {
  if (party === 'company') return members.length === 1;
  return soloAgency === true;
}

/** Owner first, then admins, then everyone else; ties by name. Returns a new array. */
export function sortMembers(members: readonly TeamMemberView[]): TeamMemberView[] {
  return [...members].sort(
    (a, b) => memberRoleRank(a.role) - memberRoleRank(b.role) || a.name.localeCompare(b.name)
  );
}

/** Members whose name or email contains the trimmed, case-insensitive query. */
export function filterMembers(members: readonly TeamMemberView[], query: string): TeamMemberView[] {
  const needle = query.trim().toLowerCase();
  if (needle === '') return [...members];
  return members.filter((m) => `${m.name} ${m.email}`.toLowerCase().includes(needle));
}

export interface VisibleMembers {
  /** The members the list renders now. */
  visible: TeamMemberView[];
  /** The filter and "Show all" are on offer. */
  long: boolean;
  /** A non-empty filter is active. */
  searching: boolean;
  /** The filter matched nobody. */
  noMatch: boolean;
}

/** Apply the filter, then collapse a long list to its first rows unless expanded. */
export function pickVisible(
  sorted: readonly TeamMemberView[],
  query: string,
  showAll: boolean
): VisibleMembers {
  const long = sorted.length > FILTER_FROM;
  const searching = query.trim() !== '';
  const matches = filterMembers(sorted, query);
  const collapsed = long && !showAll && !searching;
  return {
    visible: collapsed ? matches.slice(0, FILTER_FROM) : matches,
    long,
    searching,
    noMatch: searching && matches.length === 0,
  };
}

/** "Approved by Dana @ Northwind" on a name's first mention, the bare name afterwards. */
function attribute(name: string, partyName: string, seen: Set<string>): string {
  if (seen.has(name)) return name;
  seen.add(name);
  return `${name} @ ${partyName}`;
}

/** A "Joined …" line: the words, then the date — rendered by `<LocalDate>` in the viewer's zone. */
export interface JoinedLine {
  lead: string;
  iso: string;
}

/**
 * One "Joined …" line per member, in the order given — first mentions carry the party. Pass the
 * same `seen` set to {@link inviteLines} so a name is attributed once across members and invites.
 */
export function joinedLines(
  members: readonly TeamMemberView[],
  partyName: string,
  seen: Set<string> = new Set<string>()
): JoinedLine[] {
  return members.map(({ origin }) => {
    const iso = origin.at.toISOString();
    if (origin.kind === 'founded') return { lead: 'Set up the team,', iso };
    if (origin.kind === 'approved') {
      return { lead: `Approved by ${attribute(origin.byName, partyName, seen)},`, iso };
    }
    if (origin.kind === 'invited') {
      return { lead: `Invited by ${attribute(origin.byName, partyName, seen)},`, iso };
    }
    return { lead: 'Joined', iso };
  });
}

/** One "Invited by …" line per waiting invite, dated by its latest send. */
export function inviteLines(
  invites: readonly PartyInviteView[],
  partyName: string,
  seen: Set<string>
): JoinedLine[] {
  return invites.map(({ invitedByName, sentAt }) => ({
    lead: `Invited by ${attribute(invitedByName, partyName, seen)},`,
    iso: sentAt.toISOString(),
  }));
}

/** "Need a change? Ask A or B." — the first two members who can manage the team. */
export function askLine(sorted: readonly TeamMemberView[]): string {
  const names = sorted
    .filter((m) => roleHasCapability(m.role, CAPABILITIES.MANAGE_MEMBERS))
    .slice(0, 2)
    .map((m) => m.name);
  if (names.length === 0) return 'Need a change? Ask an owner or admin.';
  return `Need a change? Ask ${names.join(' or ')}.`;
}

export const CARD_TITLE = 'Members';

export function cardDescription(party: Party, partyName: string): string {
  return party === 'company'
    ? `Everyone who can book consultations and work on projects for ${partyName}.`
    : `Experts who deliver work as ${partyName}.`;
}

const NO_DOMAIN_BODY =
  "Add your team's email domain through Balo support, and people who sign up with it land here with you.";

/** A run of footer copy; `strong` marks the email domain. */
export interface LineSegment {
  text: string;
  strong?: boolean;
}

/** How people join, as the footer states it (the reference's Invites-off branch). */
export function joinLine(
  party: Party,
  mode: JoinMode | null,
  domain: string | null,
  invitesOn = false
): LineSegment[] {
  if (party === 'company' && (mode === null || mode === 'off')) {
    if (invitesOn) return [{ text: 'Joining by domain is off. People join by invitation only.' }];
    return [
      {
        text: 'Joining by domain is off, so the team stays as it is until you switch it back on.',
      },
    ];
  }
  if (domain === null) return [{ text: NO_DOMAIN_BODY }];
  const at = { text: `@${domain}`, strong: true };
  if (party === 'agency') {
    return [
      { text: 'Experts who sign up with a verified ' },
      at,
      { text: ' email join your team right away.' },
    ];
  }
  const tail = mode === 'auto' ? 'join right away.' : 'ask to join, and wait here for approval.';
  return [{ text: 'People who sign up with a verified ' }, at, { text: ` email ${tail}` }];
}

/** Whether people can arrive by email domain: always for an agency, unless a company's join mode is off. */
export function joiningByDomainIsOn(party: Party, mode: JoinMode | null): boolean {
  return party === 'agency' || (mode !== null && mode !== 'off');
}

const JOINING_OFF_BODY =
  'Joining by domain is off, so no one lands here on their own. Switch it on and colleagues who sign up with a verified email join you.';

/** A company viewer without `manage_members` is never sent the join mode, so it is unknown to them. */
const JOIN_MODE_UNKNOWN_BODY = 'Owners and admins choose how colleagues join the team.';

/** The body of the "just you" invitation. */
export function bringTeamBody(
  party: Party,
  domain: string | null,
  mode: JoinMode | null,
  invitesOn = false
): string {
  if (party === 'company' && mode === null) return JOIN_MODE_UNKNOWN_BODY;
  if (invitesOn) return inviteTeamBody(party, domain, mode);
  if (!joiningByDomainIsOn(party, mode)) return JOINING_OFF_BODY;
  if (domain === null) return NO_DOMAIN_BODY;
  const who = party === 'company' ? 'Colleagues' : 'Experts';
  return `${who} who sign up with a verified @${domain} email land here with you.`;
}

/**
 * The invitation when invites are on. A sign-up link only lands someone here while joining by
 * domain is on, so with it off the copy names the invite alone.
 */
function inviteTeamBody(party: Party, domain: string | null, mode: JoinMode | null): string {
  if (domain === null) return NO_DOMAIN_BODY;
  const who = party === 'company' ? 'colleagues' : 'experts';
  if (!joiningByDomainIsOn(party, mode)) {
    return `Invite ${who} by their @${domain} email and they land here with you.`;
  }
  return `Invite ${who} by their @${domain} email, or share the sign-up link. Either way they land here with you.`;
}

/** The composer's hint: what the invited person receives. */
export function inviteHint(party: Party, partyName: string, mode: JoinMode | null): string {
  if (party === 'agency') {
    return `They get an email with a link to sign up and apply as an expert with ${partyName}.`;
  }
  if (mode === 'request') {
    return `They get an email with a link to join ${partyName}, and skip the approval wait.`;
  }
  return `They get an email with a link to join ${partyName}.`;
}

/** The first word of a display name — "Sam" for "Sam Okafor". */
export function firstNameOf(name: string): string {
  const [first] = name.trim().split(/\s+/);
  return first === undefined || first === '' ? name : first;
}

/** The removal confirm's body (company). */
export function removeConfirmBody(first: string, partyName: string): string {
  return `${first} loses access to ${partyName}'s cases, projects and credits. Their Balo account stays open.`;
}

/** The removal confirm's caution about consultations the person booked. Call with `count > 0`. */
export function upcomingCaution(first: string, count: number, partyName: string): string {
  const noun = count === 1 ? 'upcoming consultation' : 'upcoming consultations';
  const stays = count === 1 ? 'It stays' : 'They stay';
  return `${first} has ${count} ${noun}. ${stays} booked, so someone else at ${partyName} will need to join.`;
}

/**
 * The teammates who can take awaiting work over: members whose expert standing is `rated` or
 * `new` (an approved profile linked to this agency), in the card's member order, the viewer
 * included. A member who is applying or does not consult is never offered.
 */
export function handoverCandidates(
  members: readonly TeamMemberView[],
  viewerUserId: string
): HandoverCandidateView[] {
  return sortMembers(members).flatMap((member) => {
    const standing = member.expert;
    if (standing?.kind !== 'rated' && standing?.kind !== 'new') return [];
    return [
      {
        userId: member.userId,
        name: member.name,
        isViewer: member.userId === viewerUserId,
        standing,
      },
    ];
  });
}

function ratedLine(rating: number, reviewCount: number): string {
  const noun = reviewCount === 1 ? 'review' : 'reviews';
  return `${rating.toFixed(1)} from ${reviewCount} ${noun}`;
}

/** "4.8 from 12 reviews, 2 active", or "New to Balo[, N active]" for an expert with no reviews. */
export function standingLine(
  standing: Extract<ExpertStanding, { kind: 'rated' | 'new' }>,
  activeCount: number
): string {
  const base =
    standing.kind === 'rated' ? ratedLine(standing.rating, standing.reviewCount) : 'New to Balo';
  return activeCount > 0 ? `${base}, ${activeCount} active` : base;
}

/** A client per-minute rate in AUD minor units as "A$12.50/min". */
export function ratePerMinute(rateMinor: number): string {
  return `${formatCurrency(rateMinor)}/min`;
}

/** The Assign menu's line for a case candidate: their standing, then the client rate they would bill. */
export function candidateLine(
  standing: Extract<ExpertStanding, { kind: 'rated' | 'new' }>,
  activeCount: number,
  rateMinor?: number
): string {
  const base = standingLine(standing, activeCount);
  return rateMinor === undefined ? base : `${base} · ${ratePerMinute(rateMinor)}`;
}

/**
 * The confirm's rate sentence for a case, naming the teammate (the sentence follows "{client} will
 * be told.", so a pronoun would read as the client), with the former figure when it is known and
 * differs. Call with the new expert's client rate.
 */
export function handoverRateLine(
  name: string,
  newRateMinor: number,
  previousRateMinor: number | null
): string {
  const lead = `${firstNameOf(name)}’s rate is ${ratePerMinute(newRateMinor)} from the next consultation`;
  if (previousRateMinor === null || previousRateMinor === newRateMinor) return `${lead}.`;
  return `${lead} (was ${ratePerMinute(previousRateMinor)}).`;
}

/**
 * The proposal handover confirm's consequences: what moves, what the client gets, what happens to
 * a booked call and that the client is told. Names, never pronouns, as the confirm's other lines do.
 */
export function handoverProposalLine(fromName: string, clientName: string, name: string): string {
  return `We’ll copy ${fromName}’s proposal to ${name} and let ${clientName} know. ${clientName} keeps the earlier conversation to read, and ${name} starts a fresh one. If ${clientName} had a call booked with ${fromName}, we’ll cancel it so they can book ${name} instead. Any link already shared to the proposal stops working.`;
}
