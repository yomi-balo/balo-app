import { formatAudMinor } from './credit-format.js';

/**
 * Shared wording for `engagement.expert_reassigned`, used by the email and in-app templates so the
 * two never drift. Prospective copy names the party (the agency, the client company); the new
 * expert is named because the client side is being told who now carries the work.
 */

export interface ReassignedFields {
  readonly agencyName: string;
  readonly expertName: string;
  readonly clientCompanyName: string;
  readonly title: string;
  /** The new CLIENT per-minute rate, formatted (e.g. `A$12.50`); present only on a case. */
  readonly clientRate?: string;
}

/**
 * The client per-minute rate in AUD minor units, only for a case and only when the publisher sent
 * a positive figure. A project, a missing or a malformed value yields `null`: no rate copy.
 */
export function reassignedClientRateMinor(data: Record<string, unknown>): number | null {
  const rate = data.clientRatePerMinuteMinor;
  if (data.engagementType !== 'case') return null;
  if (typeof rate !== 'number' || !Number.isFinite(rate) || rate <= 0) return null;
  return rate;
}

function textOr(value: unknown, fallback: string): string {
  const text = typeof value === 'string' ? value.trim() : '';
  return text.length > 0 ? text : fallback;
}

/** The payload's snapshotted names, with neutral fallbacks for a missing field. */
export function reassignedFields(data: Record<string, unknown>): ReassignedFields {
  const rateMinor = reassignedClientRateMinor(data);
  return {
    agencyName: textOr(data.agencyName, "Your expert's agency"),
    expertName: textOr(data.expertName, 'another expert'),
    clientCompanyName: textOr(data.clientCompanyName, 'your client'),
    title: textOr(data.title, 'your work'),
    ...(rateMinor === null ? {} : { clientRate: formatAudMinor(rateMinor) }),
  };
}

/** The deep link: a case opens on the case surface, a project on its delivery workspace. */
export function reassignedPath(data: Record<string, unknown>): string {
  const engagementId = typeof data.engagementId === 'string' ? data.engagementId : '';
  if (engagementId.length === 0) return '/dashboard';
  return data.engagementType === 'case' ? `/cases/${engagementId}` : `/engagements/${engagementId}`;
}

export function reassignedClientHeadline({
  agencyName,
  expertName,
  title,
}: Pick<ReassignedFields, 'agencyName' | 'expertName' | 'title'>): string {
  return `${agencyName} has assigned ${expertName} to ${title}`;
}

export function reassignedClientBody({
  expertName,
  clientRate,
}: Pick<ReassignedFields, 'expertName' | 'clientRate'>): string {
  const lead = `${expertName} will host your upcoming calls and carry the work on from here.`;
  if (clientRate === undefined) return lead;
  return `${lead} Their rate is ${clientRate}/min from your next consultation.`;
}

export function reassignedExpertHeadline({
  agencyName,
  title,
}: Pick<ReassignedFields, 'agencyName' | 'title'>): string {
  return `${agencyName} assigned you to ${title}`;
}

export function reassignedExpertBody({
  clientCompanyName,
}: Pick<ReassignedFields, 'clientCompanyName'>): string {
  return `This work is for ${clientCompanyName}. You can host its calls and log time from now on.`;
}
