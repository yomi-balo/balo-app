import { z } from 'zod';
import type { ExpertIdentitySnapshot } from '@balo/db';
import { expertIdentityState } from '@balo/shared/experts';
import { formatStaffDate, personName } from '../../domains/_lib/staff-domain-view';
import type {
  CarryLandingDto,
  CarryStop,
  ExpertIdentityPageDto,
  FoundAccountDto,
  FoundLandingDto,
  PutBackAvailability,
} from './expert-identity-types';

/** Shown for any refusal that means the profile moved under the page. */
export const STALE_PROFILE_ERROR =
  'This profile changed while you were here. Check it again before trying.';

/** Shown when the address in Find account is not a full email address. */
export const EMAIL_FORMAT_ERROR = 'Enter the full email address, like name@example.com.';

const EMAIL_MAX_LENGTH = 254;
const emailSchema = z.string().max(EMAIL_MAX_LENGTH).pipe(z.email());

/** Whether `value` (trimmed) is a full email address. Shared by the form and the action. */
export function isPlausibleEmail(value: string): boolean {
  return emailSchema.safeParse(value.trim()).success;
}

// ── DTO projection ─────────────────────────────────────────────────────────────────────────

function putBackAvailability(
  snapshot: ExpertIdentitySnapshot,
  state: ExpertIdentityPageDto['state']
): PutBackAvailability {
  const { departure, owner } = snapshot;
  if (
    state !== 'dormant' ||
    departure === null ||
    !departure.loginRetired ||
    departure.userId !== owner.userId
  ) {
    return 'unavailable';
  }
  if (owner.status === 'inactive') return 'available';
  return owner.status === 'suspended' ? 'suspended' : 'unavailable';
}

function toIso(date: Date | null): string | null {
  return date === null ? null : date.toISOString();
}

/** The owner's first name, else their full name (or email). */
export function ownerFirstName(owner: {
  firstName: string | null;
  lastName: string | null;
  email: string;
}): string {
  const first = owner.firstName?.trim();
  return first === undefined || first === '' ? (personName(owner) ?? owner.email) : first;
}

/** Projects the repository snapshot to what the browser needs. */
export function toExpertIdentityPageDto(snapshot: ExpertIdentitySnapshot): ExpertIdentityPageDto {
  const { profile, owner, departure, lastReattach } = snapshot;
  const state =
    expertIdentityState({
      agencyId: profile.agencyId,
      agencyDepartedAt: profile.agencyDepartedAt,
      approvedAt: profile.approvedAt,
      ownerStatus: owner.status,
    }) ?? 'settled';
  const name = personName(owner) ?? owner.email;
  return {
    expertProfileId: profile.id,
    state,
    name,
    firstName: ownerFirstName(owner),
    username: profile.username,
    ownerEmail: owner.email,
    approved: profile.approvedAt !== null,
    applicationStatus: profile.applicationStatus,
    approvedAt: toIso(profile.approvedAt),
    ratingAverage: profile.ratingAverage === null ? null : profile.ratingAverage.toFixed(1),
    ratingCount: profile.ratingCount,
    agencyDepartedAt: toIso(profile.agencyDepartedAt),
    currentAgencyName: profile.agencyName,
    departure:
      departure === null
        ? null
        : {
            agencyName: departure.agencyName,
            endedAt: departure.endedAt.toISOString(),
            how: departure.how,
            actorName: personName({
              firstName: departure.actorFirstName,
              lastName: departure.actorLastName,
            }),
            loginRetired: departure.loginRetired,
          },
    liveWork: snapshot.liveWork,
    openProposal: snapshot.openProposal,
    ownerSuspended: owner.status === 'suspended',
    finishable: state === 'unfinished' && lastReattach?.toUserId === owner.userId,
    putBack: putBackAvailability(snapshot, state),
    lastReattach:
      lastReattach === null
        ? null
        : { at: lastReattach.at.toISOString(), fromEmail: lastReattach.fromEmail },
  };
}

// ── Phase and header ───────────────────────────────────────────────────────────────────────

export type ExpertIdentityPhase = 'dormant' | 'unfinished' | 'carried' | 'restored' | 'settled';

/** The old agency, or a neutral phrase for a profile whose departure row is gone. */
export function agencyLabel(dto: Pick<ExpertIdentityPageDto, 'departure'>): string {
  return dto.departure?.agencyName ?? 'the old agency';
}

export function pageTitle(phase: ExpertIdentityPhase, name: string): string {
  return phase === 'dormant' ? `${name}’s dormant profile` : `${name}’s profile`;
}

export function todayLabel(now: Date = new Date()): string {
  return formatStaffDate(now.toISOString());
}

/** The header's meta line. `today` is only read by the two phases a write can reach. */
export function metaLine(
  phase: ExpertIdentityPhase,
  dto: ExpertIdentityPageDto,
  today: string
): string {
  switch (phase) {
    case 'dormant':
      return dto.agencyDepartedAt === null
        ? 'Dormant'
        : `Dormant since ${formatStaffDate(dto.agencyDepartedAt)}`;
    case 'unfinished':
      return dto.lastReattach === null
        ? 'Carried over, not finished'
        : `Carried over ${formatStaffDate(dto.lastReattach.at)}, not finished`;
    case 'carried':
      return `Carried over ${today}`;
    case 'restored':
      return `Back at ${agencyLabel(dto)} since ${today}`;
    default:
      return dto.lastReattach === null
        ? `At ${dto.currentAgencyName ?? 'an agency'}`
        : `Carried over ${formatStaffDate(dto.lastReattach.at)}`;
  }
}

/** The Profile card's description: who ended the membership, when, and what that did to the login. */
export function departureLine(dto: ExpertIdentityPageDto): string | null {
  const { departure, firstName } = dto;
  if (departure === null) return null;
  const date = formatStaffDate(departure.endedAt);
  const { agencyName } = departure;
  const tail = `${firstName}’s login on ${agencyName}’s email stopped working then.`;
  if (departure.how === 'removed') {
    return `${departure.actorName ?? 'Someone'} @ ${agencyName} removed ${firstName} from the team on ${date}. ${tail}`;
  }
  return `${firstName} left ${agencyName} on ${date}. ${tail}`;
}

// ── Profile facts ──────────────────────────────────────────────────────────────────────────

const plural = (count: number, one: string, many: string): string =>
  `${count} ${count === 1 ? one : many}`;

/** "2 cases and 1 project", leaving out a part whose count is 0; null when both are 0. */
export function workPhrase(liveWork: ExpertIdentityPageDto['liveWork']): string | null {
  const parts = [
    liveWork.cases > 0 ? plural(liveWork.cases, 'case', 'cases') : null,
    liveWork.projects > 0 ? plural(liveWork.projects, 'project', 'projects') : null,
  ].filter((part): part is string => part !== null);
  return parts.length === 0 ? null : parts.join(' and ');
}

const NOT_APPROVED_STANDING: Readonly<Record<string, (first: string) => string>> = {
  submitted: (first) => `Application in review when ${first} left. Not approved.`,
  under_review: (first) => `Application in review when ${first} left. Not approved.`,
  draft: (first) => `Application not yet submitted when ${first} left. Not approved.`,
  rejected: () => 'Application declined. Not approved.',
};

function standingText(dto: ExpertIdentityPageDto): string {
  if (!dto.approved) {
    const build = NOT_APPROVED_STANDING[dto.applicationStatus];
    return build === undefined ? 'Not approved.' : build(dto.firstName);
  }
  const approvedOn = dto.approvedAt === null ? '' : ` ${formatStaffDate(dto.approvedAt)}`;
  const rated =
    dto.ratingCount === 0 || dto.ratingAverage === null
      ? 'Not rated yet.'
      : `Rated ${dto.ratingAverage} from ${plural(dto.ratingCount, 'review', 'reviews')}.`;
  return `Approved${approvedOn}. ${rated}`;
}

/** Where the profile's emails stand for the phase: the old login, and the account it now sits on. */
export interface IdentityEmails {
  /** The retired login; null when the page cannot say which it was. */
  oldEmail: string | null;
  /** The account that holds the profile now. */
  accountEmail: string;
}

export function resolveEmails(
  phase: ExpertIdentityPhase,
  dto: ExpertIdentityPageDto,
  carried: { fromEmail: string; toEmail: string } | null
): IdentityEmails {
  if (carried !== null) return { oldEmail: carried.fromEmail, accountEmail: carried.toEmail };
  const dormantOrRestored = phase === 'dormant' || phase === 'restored';
  return {
    oldEmail: dormantOrRestored ? dto.ownerEmail : (dto.lastReattach?.fromEmail ?? null),
    accountEmail: dto.ownerEmail,
  };
}

function publicPageText(dto: ExpertIdentityPageDto, phase: ExpertIdentityPhase): string | null {
  if (!dto.approved || dto.username === null) return null;
  const url = `balo.expert/experts/${dto.username}.`;
  return phase === 'dormant'
    ? `${url} Not found while the profile is dormant.`
    : `${url} Back once ${dto.firstName} is in search.`;
}

function accountRow(emails: IdentityEmails): [string, string] {
  const retired = emails.oldEmail === null ? '' : ` ${emails.oldEmail} stays retired.`;
  return ['Account', `${emails.accountEmail}.${retired}`];
}

function dormantRows(dto: ExpertIdentityPageDto, emails: IdentityEmails): Array<[string, string]> {
  const rows: Array<[string, string]> = [['Retired login', emails.accountEmail]];
  const work = workPhrase(dto.liveWork);
  if (dto.approved && work !== null) {
    rows.push([
      `Still in ${dto.firstName}’s name`,
      `${work} at ${agencyLabel(dto)}, waiting for another expert.`,
    ]);
  }
  return rows;
}

function loginRows(
  phase: ExpertIdentityPhase,
  dto: ExpertIdentityPageDto,
  emails: IdentityEmails
): Array<[string, string]> {
  if (phase === 'dormant') return dormantRows(dto, emails);
  if (phase === 'restored')
    return [['Login', `${emails.oldEmail ?? emails.accountEmail}, working again.`]];
  if (phase === 'settled') return [];
  return [accountRow(emails)];
}

/** The Profile card's fact rows, in the order the design draws them. */
export function factRows(
  phase: ExpertIdentityPhase,
  dto: ExpertIdentityPageDto,
  emails: IdentityEmails
): Array<[string, string]> {
  const rows: Array<[string, string]> = [['Standing', standingText(dto)]];
  const page = publicPageText(dto, phase);
  if (page !== null) rows.push(['Public page', page]);
  return [...rows, ...loginRows(phase, dto, emails)];
}

// ── Notes under the cards ──────────────────────────────────────────────────────────────────

export function nothingMoreNote(phase: ExpertIdentityPhase, dto: ExpertIdentityPageDto): string {
  const first = dto.firstName;
  if (phase === 'carried') {
    return `Nothing more to do here. ${first} appears in search once the setup checklist in expert settings is finished: calendar, availability, payout details and the rest.`;
  }
  if (phase === 'restored') {
    return dto.approved
      ? `Nothing more to do here. ${first} finishes the setup checklist in expert settings, starting with a calendar and availability, to appear in search again.`
      : `Nothing more to do here. ${first}’s application is as ${first} left it.`;
  }
  return 'Nothing more to do here. The profile has an agency again, so Lookup no longer links to this page.';
}

export function lockNote(permissionName: string): string {
  return `You can see this profile but not move it. Carrying a profile over or putting someone back needs the ${permissionName} permission.`;
}

export function notApprovedNote(first: string): string {
  return `${first}’s application wasn’t approved before they left, so there is no approval or reviews to carry. ${first} can apply from their own account.`;
}

/** Shown, and returned by the finish action, for an unfinished profile this tool did not carry. */
export const NOT_CARRIED_NOTE =
  'This profile has no agency, but it wasn’t carried over with this tool, so it can’t be finished here. Ask engineering to look at it.';

export function suspendedOwnerNote(first: string): string {
  return stopMessage('owner_suspended', { first, agency: '', email: '', putBackAvailable: false });
}

function openProposalParts(first: string, agency: string): { title: string; body: string } {
  return {
    title: `${first} still has an open proposal at ${agency}`,
    body: 'Carry over is available once it’s closed: the client can decline it, or Balo staff can close the track from the project.',
  };
}

export function openProposalNote(first: string, agency: string): string {
  const { title, body } = openProposalParts(first, agency);
  return `${title}. ${body}`;
}

export function putBackNote(
  putBack: PutBackAvailability,
  first: string,
  hasDeparture: boolean
): string | null {
  if (putBack === 'suspended') return suspendedCopy(first);
  if (putBack === 'unavailable' && hasDeparture) {
    return `This departure kept ${first}’s login, so there is nothing to put back here.`;
  }
  return null;
}

export function suspendedCopy(first: string): string {
  return `${first}’s login is suspended, so they can’t be put back here. Raise this one with engineering.`;
}

export function attentionCopy(first: string, ownerEmail: string): { title: string; body: string } {
  return {
    title: `Setting up where ${first} works didn’t finish`,
    body: `The profile moved to ${ownerEmail}. The last step, working out ${first}’s agency from that email, failed. Nothing is lost, and the profile can’t appear in search until it finishes.`,
  };
}

// ── Carry over: Find account ───────────────────────────────────────────────────────────────

export interface StopContext {
  first: string;
  agency: string;
  /** The address typed into Find account; unused by stops that do not name it. */
  email: string;
  /** Whether Put back is available on this page, so a stop only points at it when it works. */
  putBackAvailable: boolean;
}

type StopCopy = { title: string; body: string };

const STALE_PARTS: StopCopy = {
  title: 'This profile changed while you were here',
  body: 'Check it again before trying.',
};

const STOP_COPY: Readonly<Record<CarryStop, (ctx: StopContext) => StopCopy>> = {
  no_account: ({ first, email }) => ({
    title: `No Balo account uses ${email}`,
    body: `Ask ${first} to sign up with that address and confirm it, then find the account again.`,
  }),
  unverified: ({ first, email }) => ({
    title: 'This account hasn’t confirmed its email',
    body: `Until ${email} is confirmed, nothing shows it belongs to ${first}. Ask ${first} to confirm it, then find the account again.`,
  }),
  retired_login: ({ first, agency, putBackAvailable }) => ({
    title: `That is ${first}’s retired login`,
    body: putBackAvailable
      ? `A profile can’t be carried to the account it came from. To bring ${first} back to ${agency}, use Put back below.`
      : 'A profile can’t be carried to the account it came from.',
  }),
  owner_suspended: ({ first }) => ({
    title: `${first}’s account is suspended, so Carry over isn’t available`,
    body: 'Lift the suspension through the usual staff process first.',
  }),
  applied: () => ({
    title: 'This account already has its own expert application',
    body: 'It is past draft, so it can’t be replaced, and two profiles can’t be merged here. Nothing has changed. Raise this one with engineering.',
  }),
  not_live: ({ first }) => ({
    title: 'That account can’t sign in',
    body: `Only a live account can take the profile. Check the address with ${first}, then find the account again.`,
  }),
  same_agency: ({ agency, putBackAvailable }) => ({
    title: `This address is on ${agency}’s domain`,
    body: putBackAvailable
      ? 'It would rejoin the same team. Use Put back instead, or ask for a personal address.'
      : 'It would rejoin the same team. Ask for a personal address.',
  }),
  unpinned_history: ({ first }) => ({
    title: `Some of ${first}’s past work isn’t tied to an agency`,
    body: 'It would follow the profile to the new account. Nothing has changed. Raise this one with engineering.',
  }),
  calendar_connected: ({ first }) => ({
    title: `${first}’s old calendar is still connected`,
    body: 'The profile can’t move until it’s disconnected. Nothing has changed. Try again in a minute, or raise this one with engineering.',
  }),
  open_proposal: ({ first, agency }) => openProposalParts(first, agency),
  not_dormant: () => STALE_PARTS,
  not_approved: () => STALE_PARTS,
  not_found: () => STALE_PARTS,
};

/** The Attention title and body for a stop; each says what to do next. */
export function stopCopy(stop: CarryStop, ctx: StopContext): StopCopy {
  return STOP_COPY[stop](ctx);
}

/** The stops that mean the profile moved under the page, not a problem with the chosen account. */
export const STALE_STOPS: ReadonlySet<CarryStop> = new Set<CarryStop>([
  'not_dormant',
  'not_approved',
  'not_found',
]);

/** A stop as one line, for a toast. */
export function stopMessage(stop: CarryStop, ctx: StopContext): string {
  const { title, body } = stopCopy(stop, ctx);
  return `${title}. ${body}`;
}

export function foundHint(first: string): string {
  return `${first} needs to have signed up with it and confirmed the address. Finding the account changes nothing.`;
}

export function foundMeta(account: Pick<FoundAccountDto, 'email' | 'signedUpAt'>): string {
  return `${account.email} · Signed up ${formatStaffDate(account.signedUpAt)} · Email confirmed`;
}

/** Whether the account's name differs from the profile owner's (case-insensitive, trimmed). */
export function namesDiffer(accountName: string, profileName: string): boolean {
  return accountName.trim().toLowerCase() !== profileName.trim().toLowerCase();
}

export function landingSentence(landing: FoundLandingDto, email: string, first: string): string {
  switch (landing.kind) {
    case 'join':
      return landing.existingMembership
        ? `At ${landing.agencyName}. ${first} is already on the ${landing.agencyName} team, so the profile joins it and ${landing.agencyName} is paid for ${first}’s work.`
        : `At ${landing.agencyName}, as an expert. ${email} is on ${landing.agencyName}’s domain, so ${first} joins that team and ${landing.agencyName} is paid for ${first}’s work.`;
    case 'provision':
      return `At a new agency, ${landing.agencyName}, with ${first} as its owner. ${landing.domain} isn’t on Balo yet, so it becomes that agency’s domain and anyone who applies from it joins.`;
    default:
      return SOLO_SENTENCE[landing.why](email);
  }
}

const SOLO_SENTENCE: Readonly<
  Record<'personal' | 'company_domain' | 'existing', (email: string) => string>
> = {
  personal: (email) =>
    `Independently. ${email} is a personal address, so no agency’s domain matches it.`,
  company_domain: (email) =>
    `Independently. ${email.split('@')[1] ?? email} belongs to a client company on Balo, so no agency’s domain matches it.`,
  existing: () =>
    'Independently. This account already works on its own on Balo, and the profile joins it.',
};

function reviewsPhrase(ratingCount: number): string {
  if (ratingCount === 0) return '';
  return ratingCount === 1 ? ' and its 1 review' : ` and all ${ratingCount} reviews`;
}

/** The "what changes" rows under a found account. */
export function carryRows(
  dto: ExpertIdentityPageDto,
  account: FoundAccountDto,
  oldEmail: string
): Array<[string, string]> {
  const first = dto.firstName;
  const page = dto.username === null ? '' : `, the public page balo.expert/experts/${dto.username}`;
  return [
    [
      'Moves to this account',
      `Approval, expertise, certifications, work history, rate${page}${reviewsPhrase(dto.ratingCount)}.`,
    ],
    [
      `Stays with ${agencyLabel(dto)}`,
      `Its engagements, clients, earnings and payout details. ${first} sees none of them from the new account.`,
    ],
    [`Where ${first} works`, landingSentence(account.landing, account.email, first)],
    [
      'Before search',
      `${first} finishes the setup checklist in expert settings (calendar, availability, payout details and the rest). Nothing is listed until then.`,
    ],
    ['Old login', `${oldEmail} stays retired.`],
  ];
}

/** The line beside the buttons: who is told. */
export function carryToldLine(dto: ExpertIdentityPageDto, landing: FoundLandingDto): string {
  const first = dto.firstName;
  const joined =
    landing.kind === 'join' && !landing.existingMembership
      ? `, and ${landing.agencyName}’s owner and admins see ${first} join`
      : '';
  return `${first} is told on the new account${joined}. ${agencyLabel(dto)} is not notified.`;
}

// ── Carry over: results ────────────────────────────────────────────────────────────────────

export function landedShort(landing: CarryLandingDto, first: string): string {
  if (landing.kind === 'join') {
    return landing.agencyName === null
      ? `${first} is on an agency team.`
      : `${first} is on the ${landing.agencyName} team.`;
  }
  if (landing.kind === 'provision') {
    return landing.agencyName === null
      ? `${first} owns a new agency.`
      : `${first} owns a new agency, ${landing.agencyName}.`;
  }
  return `${first} works independently.`;
}

export const carriedStatus = (email: string, landing: CarryLandingDto, first: string): string =>
  `Profile carried over. It now belongs to ${email}. ${landedShort(landing, first)}`;

export const carriedToast = (email: string): string => `Profile carried over to ${email}`;

export const UNFINISHED_TOAST = 'The profile moved, but the last step didn’t finish';

export const finishedStatus = (landing: CarryLandingDto, first: string): string =>
  `Set up finished. ${landedShort(landing, first)}`;

export const finishedToast = (name: string): string => `Set up finished for ${name}`;

// ── Put back ───────────────────────────────────────────────────────────────────────────────

export function putBackRows(dto: ExpertIdentityPageDto, oldEmail: string): Array<[string, string]> {
  const first = dto.firstName;
  const agency = agencyLabel(dto);
  const rows: Array<[string, string]> = [
    ['Login', `${oldEmail} can sign in again.`],
    [
      'Team',
      `${first} is back on the ${agency} team as an expert, and the profile belongs to ${agency} again.`,
    ],
  ];
  if (!dto.approved) {
    rows.push(['Application', `As ${first} left it. Its status hasn’t changed.`]);
    return rows;
  }
  const work = workPhrase(dto.liveWork);
  if (work !== null) {
    const verb = dto.liveWork.cases + dto.liveWork.projects === 1 ? 'is' : 'are';
    rows.push([
      'Work',
      `The ${work} still in ${first}’s name ${verb} ${first}’s again. Anything already handed to another expert stays with them.`,
    ]);
  }
  rows.push([
    'Before search',
    `${first} finishes the setup checklist in expert settings again, starting with a calendar and availability. Nothing is listed until then.`,
  ]);
  return rows;
}

export const putBackToldLine = (first: string, agency: string): string =>
  `${first} gets an email, and ${agency}’s owner and admins are notified.`;

export const restoredStatus = (name: string, agency: string, oldEmail: string): string =>
  `${name} is back at ${agency}. ${oldEmail} can sign in again.`;

export const restoredToast = (name: string, agency: string): string =>
  `${name} is back at ${agency}`;

/** Shown when a Server Action call itself throws in the browser. */
export const UNEXPECTED_ERROR =
  'Something went wrong. Check where the profile stands before trying again.';
