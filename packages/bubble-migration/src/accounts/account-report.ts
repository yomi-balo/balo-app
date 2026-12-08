import { COMPANY_TYPE_KEY, USER_TYPE_KEY } from './captions';
import {
  PLAN_EXCEPTION_KINDS,
  type AccountPlan,
  type BubbleAccountType,
  type PlanExceptionKind,
} from './types';

/** Exception kinds only the apply step can see: each needs the target database or WorkOS. */
export const APPLY_EXCEPTION_KINDS = [
  'user_deleted_in_target',
  'user_email_in_target',
  'user_workos_external_id_conflict',
  'workos_user_not_ours',
  'user_failed',
  'company_owner_not_loaded',
  'org_domain_already_claimed',
  'membership_removed_in_target',
  'org_domain_released_in_target',
  'company_failed',
] as const;

export type ApplyExceptionKind = (typeof APPLY_EXCEPTION_KINDS)[number];

export const EXCEPTION_KINDS = [...PLAN_EXCEPTION_KINDS, ...APPLY_EXCEPTION_KINDS] as const;

export type ExceptionKind = PlanExceptionKind | ApplyExceptionKind;

/** Bubble ids only: an exception never carries a name, an email or a phone. */
export interface ReportException {
  kind: ExceptionKind;
  bubbleType: BubbleAccountType;
  bubbleId: string;
}

/** Kinds that make the run exit non-zero: a write that was attempted and did not land. */
const FAILURE_KINDS: ReadonlySet<ExceptionKind> = new Set(['user_failed', 'company_failed']);

export interface OutcomeCounts {
  created: number;
  updated: number;
  unchanged: number;
}

export interface ApplyResult {
  users: OutcomeCounts;
  /** WorkOS users this run created, and ones it found already there (by email) and reused. */
  workos: { created: number; reused: number };
  companies: OutcomeCounts;
  memberships: OutcomeCounts;
  domains: { captured: number; alreadyOwned: number; skipped: number };
  /** `safeErrorText` of each failed write, with how many times it happened. */
  failureReasons: Record<string, number>;
  exceptions: ReportException[];
}

function emptyOutcomes(): OutcomeCounts {
  return { created: 0, updated: 0, unchanged: 0 };
}

export function emptyApplyResult(): ApplyResult {
  return {
    users: emptyOutcomes(),
    workos: { created: 0, reused: 0 },
    companies: emptyOutcomes(),
    memberships: emptyOutcomes(),
    domains: { captured: 0, alreadyOwned: 0, skipped: 0 },
    failureReasons: {},
    exceptions: [],
  };
}

export function hasFailures(applied: ApplyResult): boolean {
  return applied.exceptions.some((exception) => FAILURE_KINDS.has(exception.kind));
}

export function allExceptions(
  plan: AccountPlan,
  applied: ApplyResult | undefined
): ReportException[] {
  return [...plan.exceptions, ...(applied?.exceptions ?? [])];
}

function csvField(value: string): string {
  return /[",\r\n]/.test(value) ? `"${value.replaceAll('"', '""')}"` : value;
}

/** `kind,bubble_type,bubble_id` and nothing else: it is the only file the run leaves behind. */
export function renderExceptionsCsv(exceptions: readonly ReportException[]): string {
  const rows = exceptions.map((e) => [e.kind, e.bubbleType, e.bubbleId].map(csvField).join(','));
  return `${['kind,bubble_type,bubble_id', ...rows].join('\n')}\n`;
}

function line(label: string, value: number): string {
  return `  ${label}: ${value}`;
}

function planLines(plan: AccountPlan): string[] {
  const { counts } = plan;
  return [
    'users',
    line('read', counts.usersRead),
    line('to load', counts.usersToLoad),
    line('excluded', counts.usersExcluded),
    line('duplicate email', counts.usersDuplicateEmail),
    line('no email', counts.usersNoEmail),
    line('phones dropped', counts.phonesDropped),
    line('timezones nulled', counts.timezonesNulled),
    'companies',
    line('read', counts.companiesRead),
    line('organisations', counts.organisations),
    line('personal', counts.personalCompanies),
    line('extra workspaces', counts.extraWorkspaces),
    line('no member', counts.companiesNoMember),
    line('excluded', counts.companiesExcluded),
    'memberships',
    line('owner', counts.membershipsByRole.owner),
    line('admin', counts.membershipsByRole.admin),
    line('member', counts.membershipsByRole.member),
    'domains',
    line('claim', counts.domainsClaimed),
    line('blocked', counts.domainsBlocked),
    line('shared, lost', counts.domainsSharedLost),
    line('unproven', counts.domainsUnproven),
  ];
}

function outcomeLine(label: string, counts: OutcomeCounts): string {
  return `  ${label}: ${counts.created} created / ${counts.updated} updated / ${counts.unchanged} unchanged`;
}

function applyLines(applied: ApplyResult): string[] {
  const reasons = Object.entries(applied.failureReasons).map(
    ([reason, count]) => `  failed (${reason}): ${count}`
  );
  return [
    'applied',
    outcomeLine('users', applied.users),
    line('workos users created', applied.workos.created),
    line('workos users reused', applied.workos.reused),
    outcomeLine('companies', applied.companies),
    outcomeLine('memberships', applied.memberships),
    line('domains captured', applied.domains.captured),
    line('domains already owned', applied.domains.alreadyOwned),
    line('domains skipped', applied.domains.skipped),
    ...reasons,
  ];
}

function exceptionLines(exceptions: readonly ReportException[]): string[] {
  const tallies = EXCEPTION_KINDS.map(
    (kind) => [kind, exceptions.filter((e) => e.kind === kind).length] as const
  ).filter(([, count]) => count > 0);
  if (tallies.length === 0) return ['exceptions: none'];
  return ['exceptions', ...tallies.map(([kind, count]) => line(kind, count))];
}

/** Counts only: no name, email, phone or id reaches the console. */
export function formatAccountsSummary(
  plan: AccountPlan,
  applied: ApplyResult | undefined,
  dir: string
): string {
  const lines = [
    `load-accounts (${applied === undefined ? 'dry run' : 'apply'})`,
    ...planLines(plan),
    ...(applied === undefined ? [] : applyLines(applied)),
    ...exceptionLines(allExceptions(plan, applied)),
    `report: ${dir}`,
  ];
  return `${lines.join('\n')}\n`;
}

/** The bubble type an apply-stage exception on this planned entity is filed under. */
export function bubbleTypeOfEntity(entity: 'company' | 'personal_workspace'): BubbleAccountType {
  return entity === 'company' ? COMPANY_TYPE_KEY : USER_TYPE_KEY;
}
