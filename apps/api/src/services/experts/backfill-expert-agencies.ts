/**
 * backfill-expert-agencies (BAL-688 / ADR-1034) — the core of the one-off script that gives every
 * expert profile without an agency one, then moves any payout details the profile entered before
 * agencies owned them onto it, and stamps its engagement-less payout records with that agency.
 *
 * It resolves and links exactly as the application wizard does (`expertAgencyLinkRepository`),
 * but it is NOT the wizard path: it never publishes the join or provision notices. The affected
 * experts did nothing, so telling their new agency's admins would be noise, and a backfill that
 * mails people is not one an operator can safely dry-run and re-run.
 *
 * Two passes, in this order:
 * 1. `finish`: linked profiles a previous run left half done (linked, then adopting or stamping
 *    failed). Adopt and stamp are idempotent, so they simply run again.
 * 2. `link`: profiles with no agency, linked one at a time, then adopted and stamped.
 *
 * Dry-run by default: a dry run reads, resolves and calls no writer. It simulates the run: a
 * domain agency an earlier profile would provision is joined by later profiles on that domain,
 * and each profile's payout details outcome is predicted with the tie rule `adopt` applies
 * (`pickPayoutDetailsWinner`), against the details the agency would hold at that point.
 */
import {
  expertAgencyLinkRepository,
  expertPayoutRecordsRepository,
  payoutsRepository,
  pickPayoutDetailsWinner,
  type AdoptLegacyPayoutDetailsOutcome,
  type ExpertAgencyLinkOutcome,
  type ExpertAgencyResolution,
  type LinkedProfileWithUnadoptedPayouts,
  type PayoutDetailsTieCandidate,
  type ProfileMissingAgency,
} from '@balo/db';
import { extractEmailDomain } from '@balo/shared/domains';
import { createLogger } from '@balo/shared/logging';
import { mapWithConcurrency } from '../../lib/map-with-concurrency.js';

const log = createLogger('backfill-expert-agencies');

/** Application statuses whose profile is, or is about to be, a working expert. */
export const BACKFILL_STATUSES = ['submitted', 'under_review', 'approved'] as const;

/** `finish`: a linked profile left half done. `link`: a profile with no agency. */
export type BackfillPass = 'finish' | 'link';

/** What a dry run predicts the link step does; `already_linked` for the `finish` pass. */
export type DryRunResolution = ExpertAgencyResolution['kind'] | 'already_linked';

export interface DryRunPrediction {
  mode: 'dry_run';
  resolution: DryRunResolution;
  /**
   * The agency the profile ends up in: an existing agency's id, `domain:<domain>` for one this
   * run provisions, or `solo:<expertProfileId>` for an agency of one.
   */
  agencyKey: string;
  /** The existing or would-be agency's name; null for an agency of one. */
  agencyName: string | null;
  /** The email domain the resolution used; null for an agency of one or an already linked profile. */
  domain: string | null;
  /** `owner` when the profile provisions its agency; null when already linked (not re-read). */
  role: 'owner' | 'member' | null;
  /**
   * For an agency this run provisions: the profile that provisions it (the row's own id on the
   * provisioning row). Null for an existing agency or an agency of one.
   */
  provisionedBy: string | null;
  hasLegacyPayoutDetails: boolean;
  payoutDetails: AdoptLegacyPayoutDetailsOutcome;
  /**
   * The other side of the tie: the details this profile's row replaces (`replaced`) or is
   * superseded by (`superseded`). Null otherwise.
   */
  payoutDetailsAgainst: string | null;
}

export type BackfillRow = {
  pass: BackfillPass;
  expertProfileId: string;
  userId: string;
  applicationStatus: ProfileMissingAgency['applicationStatus'];
} & (
  | DryRunPrediction
  | {
      mode: 'applied';
      outcome: ExpertAgencyLinkOutcome;
      agencyId: string;
      payoutDetails: AdoptLegacyPayoutDetailsOutcome;
      payoutRecordsStamped: number;
    }
  | { mode: 'failed'; error: string }
);

type RowBase = Pick<BackfillRow, 'pass' | 'expertProfileId' | 'userId' | 'applicationStatus'>;

// ── Dry-run simulation ──────────────────────────────────────────

/** An agency as the simulated run would leave it so far. */
interface SimulatedAgency {
  provisionedBy: string | null;
  /** The live details the agency would hold, and a label naming whose they are. */
  details: { candidate: PayoutDetailsTieCandidate; label: string } | null;
}

/** Simulated agencies by `agencyKey`. One per run, mutated in profile order. */
type Simulation = Map<string, SimulatedAgency>;

/** Where a profile lands, before its payout details are considered. */
interface PlannedLink {
  resolution: DryRunResolution;
  agencyKey: string;
  agencyName: string | null;
  domain: string | null;
  role: 'owner' | 'member' | null;
  provisionedBy: string | null;
  /** The agency already in the database, whose owner and details are read from it. */
  existingAgencyId: string | null;
}

/** The agency `plan` lands in, loading an existing agency's live details on first use. */
async function simulatedAgency(
  simulation: Simulation,
  plan: PlannedLink
): Promise<SimulatedAgency> {
  const known = simulation.get(plan.agencyKey);
  if (known !== undefined) return known;

  const agency: SimulatedAgency = { provisionedBy: plan.provisionedBy, details: null };
  if (plan.existingAgencyId !== null) {
    const candidate = await payoutsRepository.findAgencyTieCandidate(plan.existingAgencyId);
    if (candidate !== undefined) {
      agency.details = { candidate, label: `existing details ${candidate.id}` };
    }
  }
  simulation.set(plan.agencyKey, agency);
  return agency;
}

type PayoutDetailsPrediction = Pick<
  DryRunPrediction,
  'hasLegacyPayoutDetails' | 'payoutDetails' | 'payoutDetailsAgainst'
>;

/** What `adoptLegacyProfileDetails` would do for the profile, given the simulated agency. */
async function predictPayoutDetails(
  simulation: Simulation,
  plan: PlannedLink,
  expertProfileId: string
): Promise<PayoutDetailsPrediction> {
  const agency = await simulatedAgency(simulation, plan);
  const found = await payoutsRepository.findLegacyTieCandidate(
    expertProfileId,
    plan.existingAgencyId
  );
  if (found === undefined) {
    return { hasLegacyPayoutDetails: false, payoutDetails: 'none', payoutDetailsAgainst: null };
  }

  // A profile that provisions its agency is its owner, though no membership row exists yet.
  const legacy = plan.role === 'owner' ? { ...found, isOwnerRow: true } : found;
  const mine = { candidate: legacy, label: `profile ${expertProfileId}` };
  const current = agency.details;
  if (current === null) {
    agency.details = mine;
    return { hasLegacyPayoutDetails: true, payoutDetails: 'adopted', payoutDetailsAgainst: null };
  }
  if (pickPayoutDetailsWinner(current.candidate, legacy) === 'current') {
    return {
      hasLegacyPayoutDetails: true,
      payoutDetails: 'superseded',
      payoutDetailsAgainst: current.label,
    };
  }
  agency.details = mine;
  return {
    hasLegacyPayoutDetails: true,
    payoutDetails: 'replaced',
    payoutDetailsAgainst: current.label,
  };
}

/** Where `link` would put the profile, joining a domain agency an earlier profile provisions. */
async function planLink(
  profile: ProfileMissingAgency,
  simulation: Simulation
): Promise<PlannedLink> {
  const resolved = await expertAgencyLinkRepository.resolve(profile.email, profile.emailVerified);
  const noAgencyYet = { provisionedBy: null, existingAgencyId: null };

  if (resolved.kind === 'solo') {
    return {
      ...noAgencyYet,
      resolution: 'solo',
      agencyKey: `solo:${profile.expertProfileId}`,
      agencyName: null,
      domain: null,
      role: 'owner',
    };
  }

  const domain = extractEmailDomain(profile.email);
  if (resolved.kind === 'join') {
    return {
      resolution: 'join',
      agencyKey: resolved.agency.id,
      agencyName: resolved.agency.name,
      domain,
      role: 'member',
      provisionedBy: null,
      existingAgencyId: resolved.agency.id,
    };
  }

  const agencyKey = `domain:${domain ?? profile.email}`;
  const inRun = simulation.get(agencyKey);
  return {
    ...noAgencyYet,
    resolution: inRun === undefined ? 'provision' : 'join',
    agencyKey,
    agencyName: resolved.name,
    domain,
    role: inRun === undefined ? 'owner' : 'member',
    provisionedBy: inRun?.provisionedBy ?? profile.expertProfileId,
  };
}

/** A linked profile stays where it is; only its payout details are predicted. */
function planFinish(profile: LinkedProfileWithUnadoptedPayouts): PlannedLink {
  return {
    resolution: 'already_linked',
    agencyKey: profile.agencyId,
    agencyName: null,
    domain: null,
    role: null,
    provisionedBy: null,
    existingAgencyId: profile.agencyId,
  };
}

async function predict(
  simulation: Simulation,
  plan: PlannedLink,
  expertProfileId: string
): Promise<DryRunPrediction> {
  const payout = await predictPayoutDetails(simulation, plan, expertProfileId);
  return {
    mode: 'dry_run',
    resolution: plan.resolution,
    agencyKey: plan.agencyKey,
    agencyName: plan.agencyName,
    domain: plan.domain,
    role: plan.role,
    provisionedBy: plan.provisionedBy,
    ...payout,
  };
}

// ── Apply ───────────────────────────────────────────────────────

/** Adopts the profile's legacy payout details and stamps its engagement-less payout records. */
async function adoptAndStamp(
  expertProfileId: string
): Promise<{ payoutDetails: AdoptLegacyPayoutDetailsOutcome; payoutRecordsStamped: number }> {
  const payoutDetails = await payoutsRepository.adoptLegacyProfileDetails(expertProfileId);
  const payoutRecordsStamped =
    await expertPayoutRecordsRepository.stampPayeeFromProfile(expertProfileId);
  return { payoutDetails, payoutRecordsStamped };
}

async function applyLink(profile: ProfileMissingAgency): Promise<BackfillRow> {
  const linked = await expertAgencyLinkRepository.link({
    userId: profile.userId,
    email: profile.email,
    emailVerified: profile.emailVerified,
    firstName: profile.firstName,
    lastName: profile.lastName,
    expertProfileId: profile.expertProfileId,
  });
  const adopted = await adoptAndStamp(profile.expertProfileId);
  return {
    ...rowBase('link', profile),
    mode: 'applied',
    outcome: linked.outcome,
    agencyId: linked.agencyId,
    ...adopted,
  };
}

async function applyFinish(profile: LinkedProfileWithUnadoptedPayouts): Promise<BackfillRow> {
  const adopted = await adoptAndStamp(profile.expertProfileId);
  return {
    ...rowBase('finish', profile),
    mode: 'applied',
    outcome: 'already_linked',
    agencyId: profile.agencyId,
    ...adopted,
  };
}

// ── Run ─────────────────────────────────────────────────────────

function rowBase(
  pass: BackfillPass,
  profile: Pick<ProfileMissingAgency, 'expertProfileId' | 'userId' | 'applicationStatus'>
): RowBase {
  return {
    pass,
    expertProfileId: profile.expertProfileId,
    userId: profile.userId,
    applicationStatus: profile.applicationStatus,
  };
}

/** Runs one profile's step, reporting a failure as a row so the rest continue. */
async function reportingFailure(
  base: RowBase,
  step: () => Promise<BackfillRow>
): Promise<BackfillRow> {
  try {
    return await step();
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    log.error(
      {
        expertProfileId: base.expertProfileId,
        pass: base.pass,
        error: message,
        stack: error instanceof Error ? error.stack : undefined,
      },
      'Expert agency backfill failed for a profile — continuing with the rest'
    );
    return { ...base, mode: 'failed', error: message };
  }
}

function finishOne(
  profile: LinkedProfileWithUnadoptedPayouts,
  apply: boolean,
  simulation: Simulation
): Promise<BackfillRow> {
  const base = rowBase('finish', profile);
  return reportingFailure(base, async () => {
    if (apply) return applyFinish(profile);
    return {
      ...base,
      ...(await predict(simulation, planFinish(profile), profile.expertProfileId)),
    };
  });
}

function linkOne(
  profile: ProfileMissingAgency,
  apply: boolean,
  simulation: Simulation
): Promise<BackfillRow> {
  const base = rowBase('link', profile);
  return reportingFailure(base, async () => {
    if (apply) return applyLink(profile);
    const plan = await planLink(profile, simulation);
    return { ...base, ...(await predict(simulation, plan, profile.expertProfileId)) };
  });
}

/**
 * Finishes every linked profile a previous run left half done, then backfills every profile in
 * {@link BACKFILL_STATUSES} that has no agency, approved first (the listing's order). Both passes
 * go one profile at a time: a later profile on the same email domain must see the agency an
 * earlier one provisioned and join it, not provision a second, and a dry run's simulation is
 * built in that same order. One profile's failure is reported and the rest continue.
 */
export async function runExpertAgencyBackfill({
  apply,
}: {
  apply: boolean;
}): Promise<BackfillRow[]> {
  const simulation: Simulation = new Map();

  const halfDone = await expertAgencyLinkRepository.listLinkedProfilesWithUnadoptedPayouts();
  // Limit 1 on purpose: the dry-run simulation is built in profile order.
  const finished = await mapWithConcurrency(halfDone, 1, (profile) =>
    finishOne(profile, apply, simulation)
  );

  const missing = await expertAgencyLinkRepository.listProfilesMissingAgency(BACKFILL_STATUSES);
  // Limit 1 on purpose: each profile's link reads the agencies the previous one created.
  const linked = await mapWithConcurrency(missing, 1, (profile) =>
    linkOne(profile, apply, simulation)
  );

  return [...finished, ...linked];
}
