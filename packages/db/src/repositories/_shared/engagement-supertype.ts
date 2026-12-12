import { and, eq, isNull } from 'drizzle-orm';
import { db } from '../../client';
import {
  caseEngagements,
  engagements,
  expertProfiles,
  projectEngagements,
  type Engagement,
  type ProjectEngagement,
} from '../../schema';

/**
 * The SUPERTYPE seam (BAL-417 / ADR-1045 §1). Every shape shared by the concrete
 * engagement repositories lives here — the parent insert, the parent lock, the
 * status projection, the soft-delete mirror, and the type-mismatch error — so the
 * two sibling child repositories (`project-engagements.ts`, `case-engagements.ts`)
 * never grow parallel copies of it (the same motivation stated in
 * `_shared/engagement-lock.ts`, and what keeps the Sonar new-code duplication gate
 * green).
 *
 * LOCK ORDER (documented once, obeyed everywhere): parent `engagements` row FOR
 * UPDATE → THEN the child row. Never the reverse (deadlock hazard).
 *
 * This module imports ONLY `../../client` and `../../schema`, so
 * `_shared/engagement-lock.ts` can import it without a module cycle.
 */

/** Active transaction handle — declared ONCE here; `engagement-lock.ts` re-exports it. */
export type DbTx = Parameters<Parameters<typeof db.transaction>[0]>[0];

/** Engagement product type, derived from the schema column (single source of truth). */
export type EngagementType = Engagement['engagementType'];

/** Supertype lifecycle (3 labels), derived from the schema column. */
export type EngagementStatus = Engagement['status'];

/**
 * PROJECT delivery lifecycle (4 labels), derived from the schema column. Declared
 * HERE rather than in `project-engagements.ts` so `_shared/engagement-lock.ts` can
 * import it without a module cycle. Re-exported from `project-engagements.ts`.
 */
export type ProjectDeliveryStatus = ProjectEngagement['deliveryStatus'];

/**
 * Thrown when a concrete repository is handed an engagement of another type — e.g.
 * `projectEngagementsRepository.requestCompletion` called with a Case's id, or
 * `addMilestone` called on a Case. The friendly in-process message; the DB-level
 * enforcement is the composite FK + single-value CHECK on each child.
 */
export class EngagementTypeMismatchError extends Error {
  constructor(
    public readonly engagementId: string,
    public readonly expected: EngagementType,
    public readonly actual: EngagementType
  ) {
    super(`Engagement ${engagementId} is ${actual}, expected ${expected}`);
    this.name = 'EngagementTypeMismatchError';
  }
}

/**
 * The ONE place the project delivery status projects onto the supertype status.
 * The two terminals map 1:1; `pending_acceptance` folds into `active` because the
 * engagement still EXISTS and is not terminal.
 *
 * ⚠ THE PROJECTION IS LOSSY, AND THE LOSS MATTERS. `engagements.status = 'active'`
 * does NOT mean "mutable" for a project — a project awaiting client acceptance is
 * `active` here and MUST refuse milestone/action-item writes. That is why
 * `lockActiveEngagement` re-reads `delivery_status` for `engagement_type='project'`
 * instead of trusting this projection (see _shared/engagement-lock.ts).
 *
 * Every writer that changes `delivery_status` MUST write `engagements.status` from
 * this function in the SAME transaction — that invariant is the only thing keeping
 * the two columns from drifting, and it is asserted by an integration test after
 * every one of the five transitions.
 */
export function projectDeliveryToEngagementStatus(s: ProjectDeliveryStatus): EngagementStatus {
  if (s === 'completed') return 'completed';
  if (s === 'cancelled') return 'cancelled';
  return 'active';
}

/**
 * The delivering agency for a new engagement: the expert profile's `agency_id` as it
 * stands inside `tx`, or NULL for a profile with no agency link (a solo expert's
 * profile links an agency-of-one, so it is not NULL) and for a profile id that does not
 * exist (the insert then fails on the `expert_profile_id` FK).
 *
 * No lock is taken. Whatever committed value this read sees inside `tx` is the
 * profile's agency at the moment of insert, which is exactly what the pin records; a
 * link committing a moment later belongs to engagements created after it. `agency_id`
 * moves only through `expertsRepository.linkAgency` (NULL → agency, onboarding),
 * `expertsRepository.repointAgency` (a departure that keeps the login: the profile moves to
 * the person's agency-of-one) and `expertsRepository.detachFromAgencyOnDeparture` (a departure
 * that retires the login: agency → NULL, ADR-1062), and every way the pin reads the committed
 * value. A retired login's profile never reaches this read through the proposal path: accept
 * and kickoff refuse an expert who is not live (`assertExpertOwnerLiveTx`).
 */
export async function resolveDeliveringAgencyIdTx(
  tx: DbTx,
  expertProfileId: string
): Promise<string | null> {
  const [row] = await tx
    .select({ agencyId: expertProfiles.agencyId })
    .from(expertProfiles)
    .where(eq(expertProfiles.id, expertProfileId))
    .limit(1);
  return row?.agencyId ?? null;
}

/**
 * Insert the SUPERTYPE row. EVERY concrete engagement writer calls this FIRST, inside
 * its own transaction, then inserts its child row against the returned id. Extracted
 * so the parent insert exists exactly once (Sonar new-code duplication) and so
 * `engagement_type` can never be omitted — it is a required parameter with no default.
 *
 * `baloFeeBps` is accepted because PROJECT engagements snapshot it at kickoff. The
 * CASE path passes `null` EXPLICITLY (D3: `credit_sessions.balo_fee_bps` is the
 * case-margin SSOT), and `CaseEngagementRow` omits the column entirely.
 *
 * `delivering_agency_id` is not an input: it is read once from the expert profile
 * inside `tx` (`resolveDeliveringAgencyIdTx`) and written here, the only repository
 * write of the column. It is write-once: a later change to the profile's `agency_id`
 * never reaches it (`invariants/the-delivering-agency-pin-is-write-once.test.ts`).
 */
export async function insertEngagementRowTx(
  tx: DbTx,
  input: {
    engagementType: EngagementType;
    companyId: string;
    expertProfileId: string;
    /** Defaults to `'active'` at the column. */
    status?: EngagementStatus;
    currency?: string;
    /**
     * Balo margin snapshot (bps). THREE-WAY on purpose, and the CHECK
     * `engagement_balo_fee_bps_case_null` decides which is legal:
     *   · a number  — a project/package/retainer snapshot.
     *   · `undefined` (omitted) — falls through to the column DEFAULT (2500). Legal for
     *     every NON-case type; on a CASE it is a 23514, which is the point: a case path
     *     that forgets fails loudly rather than storing an uncharged 2500.
     *   · `null` — the CASE path, written EXPLICITLY. Required on a case, a 23514 on
     *     any other type.
     */
    baloFeeBps?: number | null;
    activatedAt?: Date;
  }
): Promise<Engagement> {
  const deliveringAgencyId = await resolveDeliveringAgencyIdTx(tx, input.expertProfileId);
  const [row] = await tx
    .insert(engagements)
    .values({
      engagementType: input.engagementType,
      companyId: input.companyId,
      expertProfileId: input.expertProfileId,
      deliveringAgencyId,
      status: input.status,
      currency: input.currency,
      baloFeeBps: input.baloFeeBps,
      activatedAt: input.activatedAt,
    })
    .returning();

  if (row === undefined) {
    throw new Error('Failed to create engagement');
  }
  return row;
}

/**
 * Lock the LIVE supertype row FOR UPDATE and assert its concrete type. LOCK ORDER
 * (documented once, obeyed everywhere): parent `engagements` row → THEN the child row.
 * Never the reverse (deadlock hazard) — the same order `lockActiveEngagement` uses.
 *
 * This asserts the TYPE only, NOT mutability — `advanceProjectDelivery` and
 * `caseEngagementsRepository.close` each apply their own state guard afterwards.
 * Throws `Error` (missing/soft-deleted) / `EngagementTypeMismatchError` (wrong type).
 */
export async function lockEngagementRowTx(
  tx: DbTx,
  engagementId: string,
  expectedType: EngagementType
): Promise<Engagement> {
  const [row] = await tx
    .select()
    .from(engagements)
    .where(and(eq(engagements.id, engagementId), isNull(engagements.deletedAt)))
    .for('update');

  if (row === undefined) {
    throw new Error(`Engagement not found: ${engagementId}`);
  }
  if (row.engagementType !== expectedType) {
    throw new EngagementTypeMismatchError(engagementId, expectedType, row.engagementType);
  }
  return row;
}

/**
 * The ONLY sanctioned soft-delete path for an engagement. Stamps the PARENT
 * and its concrete CHILD with the SAME timestamp in ONE transaction, under the parent
 * lock. Never `.set({ deletedAt })` an engagement directly: stamping the parent alone
 * leaves the child's `project_request_id` occupying
 * `project_engagement_request_unique_idx`, which silently blocks re-materialising a
 * project for that request (reference_softdelete_nonpartial_unique_recreate).
 *
 * No production caller exists yet — this ships in BAL-417 precisely so the FIRST
 * caller cannot invent a wrong one. Idempotent: already-deleted rows are untouched.
 */
export async function softDeleteEngagementTx(
  tx: DbTx,
  engagementId: string,
  now?: Date
): Promise<void> {
  const [parent] = await tx
    .select()
    .from(engagements)
    .where(and(eq(engagements.id, engagementId), isNull(engagements.deletedAt)))
    .for('update');

  // Idempotent: missing or already soft-deleted → nothing to do.
  if (parent === undefined) {
    return;
  }

  // ONE timestamp computed once so parent and child agree exactly.
  const deletedAt = now ?? new Date();

  await tx.update(engagements).set({ deletedAt }).where(eq(engagements.id, engagementId));

  // EXHAUSTIVE ON `engagement_type` BY CONSTRUCTION — a `switch` rather than an
  // if/else-if chain precisely so the childless types are an EXPLICIT arm and a
  // never-yet-seen label cannot fall through silently.
  switch (parent.engagementType) {
    case 'project':
      await tx
        .update(projectEngagements)
        .set({ deletedAt })
        .where(
          and(
            eq(projectEngagements.engagementId, engagementId),
            isNull(projectEngagements.deletedAt)
          )
        );
      break;
    case 'case':
      await tx
        .update(caseEngagements)
        .set({ deletedAt })
        .where(
          and(eq(caseEngagements.engagementId, engagementId), isNull(caseEngagements.deletedAt))
        );
      break;
    case 'package':
    case 'retainer':
      // DELIBERATE NO-OP, NOT A SILENT FALL-THROUGH. `package` and `retainer` are
      // DECLARED enum labels with NO child table today (see the gap docblock on
      // `engagements` in schema/engagements.ts): a row of either type is insertable as a
      // BARE PARENT, so there is no child row to mirror the stamp onto and stamping the
      // parent alone is the whole correct behaviour.
      //
      // It does NOT throw, on purpose: a bare `package`/`retainer` parent is a legal
      // insert, so throwing would reject a legal soft-delete for a shape the schema
      // permits.
      //
      // ⚠ THE MOMENT EITHER GETS A CHILD TABLE, THIS ARM BECOMES A BUG — the child would
      // keep `deleted_at IS NULL`, stay live under any partial UNIQUE index it carries,
      // and block re-materialisation with a `23505`
      // (reference_softdelete_nonpartial_unique_recreate). Adding the table and adding
      // the branch here are ONE change, never two.
      //
      // Note what this arm CANNOT catch: adding a child table is not an enum change, so
      // no compile error fires. The `default` below only catches a NEW LABEL. The
      // schema docblock is the other half of the guard.
      break;
    default: {
      // Compile-time exhaustiveness: a fifth `engagement_type` label stops typechecking
      // here until it is consciously handled above.
      const exhaustive: never = parent.engagementType;
      throw new Error(`Unhandled engagement type in softDeleteEngagementTx: ${String(exhaustive)}`);
    }
  }
}
