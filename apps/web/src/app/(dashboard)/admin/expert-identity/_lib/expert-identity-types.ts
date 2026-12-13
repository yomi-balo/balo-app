import type { ReattachRefusal, RestoreAgencyMembershipRefusal } from '@balo/db';

/** Whether the staff can put the expert back where they left. */
export type PutBackAvailability = 'available' | 'suspended' | 'unavailable';

/** One expert profile on the staff page, projected for the browser. Never a repository row. */
export interface ExpertIdentityPageDto {
  expertProfileId: string;
  state: 'dormant' | 'unfinished' | 'settled';
  name: string;
  firstName: string;
  username: string | null;
  ownerEmail: string;
  approved: boolean;
  applicationStatus: string;
  approvedAt: string | null;
  ratingAverage: string | null;
  ratingCount: number;
  agencyDepartedAt: string | null;
  currentAgencyName: string | null;
  departure: {
    agencyName: string;
    endedAt: string;
    how: 'removed' | 'left';
    actorName: string | null;
    loginRetired: boolean;
  } | null;
  liveWork: { cases: number; projects: number };
  openProposal: boolean;
  /** The owning account is suspended: a deliberate staff block that Carry over never lifts. */
  ownerSuspended: boolean;
  /** An unfinished profile that this tool carried to its current owner, so it can be finished here. */
  finishable: boolean;
  putBack: PutBackAvailability;
  /** `fromEmail` is null when the retired login's row is gone. */
  lastReattach: { at: string; fromEmail: string | null } | null;
}

/** Where step 2 put, or would put, the carried profile. */
export type CarryLandingDto =
  | { kind: 'solo' }
  | { kind: 'join'; agencyName: string | null }
  | { kind: 'provision'; agencyName: string | null };

/** Where Find account says step 2 would put the profile, as the repository worded it. */
export type FoundLandingDto =
  | { kind: 'solo'; why: 'personal' | 'company_domain' | 'existing' }
  | { kind: 'join'; agencyName: string; existingMembership: boolean }
  | { kind: 'provision'; agencyName: string; domain: string };

/** The reasons a carry-over stops. Each carries a plain next step in `stopCopy`. */
export type CarryStop = ReattachRefusal;

export interface FoundAccountDto {
  userId: string;
  accountName: string;
  email: string;
  /** ISO timestamp. */
  signedUpAt: string;
  draftWillBeDiscarded: boolean;
  landing: FoundLandingDto;
}

export type ExpertIdentityActionFailure = {
  success: false;
  error: string;
  field?: 'reason';
  code?: 'denied' | 'stale' | 'refused';
  /** The carry-over refusal behind a `refused` code, so the flow can show its explanation. */
  stop?: CarryStop;
};

export type FindCarryTargetActionResult =
  | { success: true; kind: 'found'; account: FoundAccountDto }
  | { success: true; kind: 'stopped'; stop: CarryStop }
  | ExpertIdentityActionFailure;

export type CarryProfileOverActionResult =
  | { success: true; phase: 'carried'; email: string; landing: CarryLandingDto }
  | { success: true; phase: 'unfinished'; email: string }
  | ExpertIdentityActionFailure;

export type FinishCarryOverActionResult =
  | { success: true; landing: CarryLandingDto }
  | ExpertIdentityActionFailure;

export type PutExpertBackActionResult = { success: true } | ExpertIdentityActionFailure;

export type PutBackRefusal = RestoreAgencyMembershipRefusal;
