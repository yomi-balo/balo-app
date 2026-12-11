import type { ApplicationWithRelations } from '@balo/db';

/** The wizard step to send the applicant back to; matches a `STEP_CONFIG` key. */
export type SubmitFailingStep = 'profile' | 'agency' | 'products' | 'assessment';

export interface SubmitBlocker {
  failingStep: SubmitFailingStep;
  /** The server-log reason; never shown to the applicant. */
  reason: string;
  /** The user-facing refusal. */
  error: string;
}

interface SubmitCheck extends SubmitBlocker {
  fails: (application: ApplicationWithRelations) => boolean;
}

/** True when some product's ratings are all zero: the applicant has not rated that product. */
function hasUnratedProduct(application: ApplicationWithRelations): boolean {
  const proficienciesByProduct = new Map<string, number[]>();
  for (const competency of application.competencies) {
    const proficiencies = proficienciesByProduct.get(competency.productId) ?? [];
    proficiencies.push(competency.proficiency);
    proficienciesByProduct.set(competency.productId, proficiencies);
  }
  return [...proficienciesByProduct.values()].some((proficiencies) =>
    proficiencies.every((p) => p <= 0)
  );
}

/**
 * What an application must have before it can be submitted, in wizard order (`STEP_CONFIG` in
 * `schemas.ts`), so the first failure is the earliest step the applicant should revisit.
 *
 * The agency check is BAL-688's: payouts belong to the agency (ADR-1034), so an application with
 * no agency would be approved into a profile that can never be paid. The wizard's Get Started
 * step links the agency, and it is skipped only by a stale or hand-built request.
 */
const SUBMIT_CHECKS: readonly SubmitCheck[] = [
  {
    failingStep: 'profile',
    reason: 'No languages',
    error: 'At least one language is required',
    fails: (application) => application.languages.length === 0,
  },
  {
    failingStep: 'profile',
    reason: 'No industries',
    error: 'At least one industry is required',
    fails: (application) => application.industries.length === 0,
  },
  {
    failingStep: 'agency',
    reason: 'No agency linked',
    error: 'Finish the Get Started step before you submit.',
    fails: (application) => !application.profile.agencyId,
  },
  {
    failingStep: 'products',
    reason: 'No products selected',
    error: 'At least one product is required',
    fails: (application) => application.competencies.length === 0,
  },
  {
    failingStep: 'assessment',
    reason: 'Product with all zero proficiencies',
    error: 'All products must have at least one rated dimension',
    fails: hasUnratedProduct,
  },
];

/** The first reason this application cannot be submitted, or `null` when it can. */
export function findSubmitBlocker(application: ApplicationWithRelations): SubmitBlocker | null {
  const failed = SUBMIT_CHECKS.find((check) => check.fails(application));
  if (failed === undefined) return null;
  const { failingStep, reason, error } = failed;
  return { failingStep, reason, error };
}
