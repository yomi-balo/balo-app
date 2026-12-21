import type { PartyType } from '@balo/db';

/** One teammate (or the owner) on the staff ownership page, projected for the browser. */
export interface OwnershipMemberDto {
  userId: string;
  name: string;
  email: string;
  role: string;
  /** False for an agency member with no expert profile; drives the role label ("Member", not "Expert"). */
  consults: boolean;
  /** An agency member whose expert application is in review. Shown as a badge, never a blocker. */
  applying: boolean;
}

/** The party the page is about. */
export interface OwnershipPartyDto {
  partyType: PartyType;
  partyId: string;
  name: string;
  isPersonal: boolean;
  memberCount: number;
}

export type TransferOwnershipActionResult =
  | { success: true; message: string; statusMessage: string }
  | {
      success: false;
      error: string;
      field?: 'reason';
      code?: 'denied' | 'stale' | 'refused';
    };

export type AssignOwnerActionResult = TransferOwnershipActionResult;
