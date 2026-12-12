/**
 * BAL-356 / ADR-1034 — client-safe expert→agency resolution types.
 *
 * ⚠️ CLIENT-BUNDLE FOOTGUN GUARD: this module is intentionally TYPE-ONLY and imports
 * NOTHING at runtime (no `@balo/db`, no server libs). It exists so the `'use client'`
 * `StepAgency` component can `import type { … }` the resolve/link contracts WITHOUT
 * dragging the `@balo/db` barrel (which pulls in `postgres` → `tls`) into the client
 * graph. The server-side resolver (`resolve-expert-agency.ts`) and orchestrator
 * (`link-expert-agency.ts`) re-import these same types, so there is a single source of
 * truth and no drift.
 */

/** The three determined resolution outcomes (advisory, decided by the read path). */
export type ExpertAgencyResolveKind = 'join' | 'provision' | 'solo';

/**
 * Why an email cannot join or provision an agency (BAL-699). Optional on the apply step's solo
 * arm, whose fail-open paths return a bare `solo`.
 */
export type ExpertAgencySoloReason = 'unverified' | 'personal_domain' | 'company_domain';

/** Minimal agency summary surfaced to the JOIN card (no PII, no full row). */
export interface ResolvedAgencySummary {
  id: string;
  name: string;
  memberCount: number;
}

/**
 * The read-only resolve result. `provision.name` is the suggested corporate name
 * (kept for audit/future use even though the design copy is generic).
 */
export type ResolveExpertAgencyResult =
  | {
      kind: 'join';
      agency: ResolvedAgencySummary;
      /**
       * The applicant already holds a live membership there, so the write links to it whatever
       * their email resolves to. Absent on an email-resolved join.
       */
      existingMembership?: boolean;
      /**
       * With `existingMembership`: they are the agency's only live member and have no profile
       * linked yet, so until approval they see the client side.
       */
      onlyLiveMember?: boolean;
    }
  | { kind: 'provision'; name: string }
  | { kind: 'solo'; reason?: ExpertAgencySoloReason };

/**
 * The authoritative write outcome — a superset of the resolve kinds plus the
 * idempotent `already_linked` no-op (resume / double-click).
 */
export type LinkExpertAgencyOutcome = 'join' | 'provision' | 'solo' | 'already_linked';

/** The write Server Action's discriminated result contract (fails closed). */
export type LinkExpertAgencyActionResult =
  | { success: true; outcome: LinkExpertAgencyOutcome; agencyId: string }
  | { success: false; error: string };

/**
 * BAL-699 — what the profile-less agency set-up step shows before it writes anything. The read
 * fails closed: `error` is its own arm, never a solo fallback.
 */
export type AgencySetupPreview =
  | { kind: 'provision'; agencyName: string; domain: string }
  | { kind: 'join'; agencyName: string; memberCount: number }
  | { kind: 'refused'; reason: ExpertAgencySoloReason; email: string; domain: string | null }
  | { kind: 'error' };

/** The set-up write's discriminated result. A refusal wrote nothing. */
export type SetUpAgencyActionResult =
  | {
      success: true;
      outcome: 'provision' | 'join' | 'already_member';
      agencyName: string;
      redirectTo: string;
    }
  | { success: false; refusal: ExpertAgencySoloReason }
  | { success: false; error: string };
