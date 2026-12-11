/**
 * resolve-payee-agency (BAL-688 / ADR-1034) — the agency a session's expert payout is booked
 * for. Payouts belong to the agency, so `expert_payout_records.agency_id` names the payee at
 * booking time and never moves afterwards.
 */
import { engagementsRepository, expertsRepository, type CreditSession } from '@balo/db';
import { deliveringAgencyIdFor } from '@balo/shared/parties';

/**
 * The payee agency of a finalized session.
 *
 * - A session with an engagement reads that engagement's pinned delivering agency. A `null` pin
 *   stays `null`: it records "no agency at creation" and is never filled from the profile.
 * - A session with no engagement (opened without a meeting, or booked before engagements were
 *   linked) reads the delivering profile's current agency.
 *
 * `null` means neither names an agency; the caller books the payout with a null payee rather
 * than inventing one.
 */
export async function resolvePayeeAgencyId(
  session: Pick<CreditSession, 'engagementId' | 'expertProfileId'>
): Promise<string | null> {
  if (session.engagementId !== null) {
    const engagement = await engagementsRepository.findById(session.engagementId);
    return deliveringAgencyIdFor(
      { from: 'engagement', deliveringAgencyId: engagement?.deliveringAgencyId ?? null },
      null
    );
  }

  const profile = await expertsRepository.findProfileById(session.expertProfileId);
  return profile?.agencyId ?? null;
}
