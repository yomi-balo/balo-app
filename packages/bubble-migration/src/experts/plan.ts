import type { MappedUser } from '../accounts/types';
import type { MigratedExpertInput } from '@balo/db';
import {
  PROJECT_COUNT_RANGES,
  deriveExpertChecklist,
  EXPERT_BIO_MAX,
  EXPERT_HEADLINE_MAX,
} from '@balo/shared/experts';
import { canonicalTimezone } from '@balo/shared/timezone';
import { planAccounts } from '../accounts/plan-accounts';
import type { LandedRecord } from '../contract';
import { toPlainText } from '../text';
import { agencyEvidence } from './agency';
import { historyIndex, profileLink } from './history';
import { taxonomyIndex } from './taxonomy';
import { planWeekly } from './weekly';

export const TYPES = {
  agencies: '👥profile:agency',
  history: '💼workexperience',
  expertise: '💼productexpertise',
  languages: "🔤user'slanguage",
  users: 'user',
  experts: '👤profile:expert',
  rules: '🕐cfavailabilityrule',
  slots: '🕐cfavailabilityruleslot',
  images: '🏞️image',
  applications: '📥application',
} as const;
export type Source = Record<keyof typeof TYPES, LandedRecord[]>;
export type RateUnit = 'aud';

export interface ExpertPlan {
  ready: MigratedExpertInput[];
  previewCompetencies: number;
  read: number;
  skipped: number;
  blocked: number;
  issues: Map<string, number>;
}

function text(v: unknown): string {
  return typeof v === 'string' ? v.trim() : '';
}

// Only explicit AUD unit selections. Reject fractional cents, rounding and overflow.
export function baseRateCents(v: unknown, unit: RateUnit | undefined): number | null {
  if (typeof v !== 'number' || !Number.isFinite(v) || v <= 0 || unit !== 'aud') return null;
  const [whole, fraction = ''] = String(v).split('.');
  if (!whole || !/^\d+$/.test(whole) || fraction.length > 2) return null;
  const cents = Number(whole + fraction.padEnd(2, '0'));
  return Number.isSafeInteger(cents) && cents > 0 && cents <= 2147483647 ? cents : null;
}

// Never fetch an asset, persist a signed URL or copy a token from the landing record.
function avatar(value: unknown): string | null {
  const raw = text(value);
  if (!raw || /[?#]/.test(raw)) return null;
  try {
    const url = new URL(raw.startsWith('//') ? 'https:' + raw : raw);
    return url.protocol === 'https:' && !url.username && !url.password && url.pathname !== '/'
      ? url.href
      : null;
  } catch {
    return null;
  }
}

function add(counts: Map<string, number>, kind: string, n = 1): void {
  counts.set(kind, (counts.get(kind) ?? 0) + n);
}

function projectRange(value: unknown, failures: string[], code: string): number | null {
  if (value == null || value === '') return null;
  const key = text(value).replaceAll('-', '–').toLowerCase();
  const range = PROJECT_COUNT_RANGES.find((r) => r.label.toLowerCase() === key);
  if (!range) failures.push(code);
  return range?.min ?? null;
}

function status(v: unknown): string {
  return text(v).toLowerCase();
}

type Payload = LandedRecord['payload'];

function indexProfiles(source: Source, excludedEmails: ReadonlySet<string>) {
  const { users, exceptions } = planAccounts({
    users: source.users,
    companies: [],
    excludedEmails,
  });
  const invalidUsers = new Map(
    exceptions
      .filter((e) => e.kind === 'user_no_email' || e.kind === 'user_duplicate_email')
      .map((e) => [e.bubbleId, e.kind])
  );
  const accounts = new Map(users.map((u) => [u.bubbleId, u]));
  const rawUsers = new Map(source.users.map((u) => [u.bubbleId, u.payload]));
  const images = new Map(source.images.map((i) => [i.bubbleId, i.payload]));
  const weekly = planWeekly(source.rules, source.slots, new Set(rawUsers.keys()));
  const checkAgency = agencyEvidence(source);
  const work = historyIndex(source.history);
  const owners = new Map<string, number>();
  for (const e of source.experts) add(owners, text(e.payload.User));
  const applicationStatuses = new Map<string, Set<string>>();
  for (const { payload: p } of source.applications) {
    const id = text(p.Expert);
    const states = applicationStatuses.get(id) ?? new Set<string>();
    states.add(status(p.Status));
    applicationStatuses.set(id, states);
  }
  const issues = new Map<string, number>();
  const taxonomyFor = taxonomyIndex(source, (kind) => add(issues, kind));
  return {
    accounts,
    invalidUsers,
    rawUsers,
    images,
    weekly,
    checkAgency,
    work,
    owners,
    applicationStatuses,
    issues,
    taxonomyFor,
  };
}
type ProfileIndex = ReturnType<typeof indexProfiles>;

function identity(e: LandedRecord, ctx: ProfileIndex, plan: ExpertPlan) {
  const { accounts, rawUsers, invalidUsers, applicationStatuses, issues } = ctx;
  const p = e.payload;
  const uid = text(p.User);
  const account = accounts.get(uid);
  const user = rawUsers.get(uid);
  if (user && !account && !invalidUsers.has(uid)) {
    add(issues, 'account_excluded');
    plan.skipped++;
    return;
  }
  const state = status(p['Application: Status']);
  const states = applicationStatuses.get(e.bubbleId);
  if (states && (states.size !== 1 || !states.has(state))) {
    add(issues, 'application_conflict');
    plan.blocked++;
    return;
  }
  if (['started', 'submitted', 'rejected', 'waitlisted'].includes(state)) {
    add(issues, 'not_approved');
    plan.skipped++;
    return;
  }
  if (!account || !user) {
    add(issues, invalidUsers.get(uid) ?? 'missing_user');
    plan.blocked++;
    return;
  }

  return { account, user, uid, state };
}

function checkAffiliation(e: LandedRecord, user: Payload, ctx: ProfileIndex, failures: string[]) {
  const { owners, checkAgency } = ctx;
  const p = e.payload;
  const uid = text(p.User);
  if (owners.get(uid) !== 1 || (user['Profile: Expert'] && user['Profile: Expert'] !== e.bubbleId))
    failures.push('owner_conflict');
  const kind = status(p['Expert type']);
  const agencyId = text(p.Agency);
  if (!['agency', 'freelancer'].includes(kind) || (kind === 'agency') !== Boolean(agencyId))
    failures.push('expert_type_or_agency_unmapped');
  failures.push(...checkAgency(e, user, agencyId));

  return agencyId;
}

function profileText(p: Payload, issues: Map<string, number>, failures: string[]) {
  const headline = toPlainText(text(p['Profile Headline']), {
    maxTextLength: EXPERT_HEADLINE_MAX,
  });
  const bio = toPlainText(text(p['Profile Description']), { maxTextLength: EXPERT_BIO_MAX });
  for (const w of [...headline.warnings, ...bio.warnings]) {
    add(issues, 'text_' + w.code, w.count);
    if (w.code === 'over_limit') failures.push('profile_too_long');
  }
  if (!headline.text || !bio.text) failures.push('incomplete_text');

  return { headline, bio };
}

function profileDetails(
  p: Payload,
  user: Payload,
  account: MappedUser,
  ctx: ProfileIndex,
  unit: RateUnit | undefined,
  failures: string[]
) {
  const { images, issues } = ctx;
  const image = images.get(text(p['Image DT: Profile']));
  const avatarUrl =
    avatar(p['Image: Profile']) ?? avatar(image?.['Image (100)']) ?? avatar(user['Image: Profile']);
  const rateCents = baseRateCents(p['Rate (per min)'], unit);
  const timezone = text(p['⚙️ Timezone ID'])
    ? canonicalTimezone(text(p['⚙️ Timezone ID']))
    : account.timezone;
  if (!timezone) failures.push('timezone_unmapped');
  if (!avatarUrl) failures.push('missing_safe_avatar');
  if (!rateCents) failures.push(unit ? 'invalid_rate' : 'rate_unit_required');
  if (!account.firstName || !account.lastName) failures.push('missing_username_source');
  const phone = account.phone && /^\+[1-9]\d{7,14}$/.test(account.phone) ? account.phone : null;
  if (account.phoneDropped || (account.phone && !phone)) add(issues, 'invalid_phone');
  if (p.Resume) add(issues, 'deferred_resume');

  return { avatarUrl, rateCents, timezone, phone };
}

function projects(p: Payload, failures: string[]) {
  const projectCountMin = projectRange(
    p['No. Salesforce projects involved'],
    failures,
    'project_range_unmapped'
  );
  const projectLeadCountMin = projectRange(
    p['No. Salesforce projects lead'],
    failures,
    'lead_range_unmapped'
  );
  if (
    projectCountMin !== null &&
    projectLeadCountMin !== null &&
    projectLeadCountMin > projectCountMin
  )
    failures.push('project_ranges_inconsistent');

  return { projectCountMin, projectLeadCountMin };
}

function startYear(e: LandedRecord, issues: Map<string, number>) {
  const p = e.payload;
  const year = p['Started at Salesforce (Year)'];
  const yearStartedSalesforce =
    typeof year === 'number' &&
    Number.isInteger(year) &&
    year >= 2000 &&
    year <= (e.modifiedDate ?? e.createdDate).getUTCFullYear()
      ? year
      : null;
  if (year != null && yearStartedSalesforce === null) add(issues, 'year_unmapped');

  return yearStartedSalesforce;
}

function planProfile(e: LandedRecord, ctx: ProfileIndex, plan: ExpertPlan, unit?: RateUnit) {
  const matched = identity(e, ctx, plan);
  if (!matched) return;
  const { account, user, uid, state } = matched;
  const p = e.payload;
  const { weekly, issues, taxonomyFor, work } = ctx;
  const failures: string[] = [];
  if (state !== 'approved') failures.push('approval_unmapped');
  const agencyId = checkAffiliation(e, user, ctx, failures);
  const { headline, bio } = profileText(p, issues, failures);
  const { avatarUrl, rateCents, timezone, phone } = profileDetails(
    p,
    user,
    account,
    ctx,
    unit,
    failures
  );
  const slots = weekly.byUser.get(uid) ?? [];
  if (weekly.invalid.has(uid)) failures.push('invalid_weekly_schedule');

  const { projectCountMin, projectLeadCountMin } = projects(p, failures);
  const taxonomy = taxonomyFor(e, uid, (kind) => failures.push(kind));
  if (taxonomy.competencies.length) {
    // Current option displays support a preview, not a historical write. Keep
    // these cells out of ready until export fidelity and rating provenance are known.
    plan.previewCompetencies += taxonomy.competencies.length;
    failures.push('product_history_unverified');
  }
  const history = work(e);
  if (!history) failures.push('invalid_work_history');
  const linkedinUrl = profileLink(p['Linkedin URL'], 'linkedin');
  const trailheadUrl = profileLink(p['Trailblazer profile URL'], 'trailhead');
  if (p['Linkedin URL'] && !linkedinUrl) add(issues, 'linkedin_unmapped');
  if (p['Trailblazer profile URL'] && !trailheadUrl) add(issues, 'trailhead_unmapped');
  const listing = deriveExpertChecklist({
    headline: headline.text,
    bio: bio.text,
    avatarUrl,
    rateCents,
    userDeletedAt: null,
    agencyDepartedAt: null,
    phoneVerifiedAt: null,
    calendarConnections: [],
    hasActiveAvailabilityRules: slots.length > 0,
    hasPayoutDetails: false,
  });
  if (!listing.searchable || listing.bookable) failures.push('listing_mismatch');
  if (failures.length || !timezone || !rateCents || !avatarUrl || !history) {
    plan.blocked++;
    for (const reason of new Set(failures)) add(issues, reason);
    return;
  }

  const yearStartedSalesforce = startYear(e, issues);
  plan.ready.push({
    bubbleId: e.bubbleId,
    userBubbleId: uid,
    agencyBubbleId: agencyId || null,
    createdAt: e.createdDate,
    timezone,
    headline: headline.text,
    bio: bio.text,
    rateCents,
    avatarUrl,
    phone,
    slots,
    history,
    taxonomy,
    linkedinUrl,
    trailheadUrl,
    yearStartedSalesforce,
    projectCountMin,
    projectLeadCountMin,
    isSalesforceMvp: p['Salesforce MVP?'] === true,
    isSalesforceCta: p['Salesforce CTA?'] === true,
    isCertifiedTrainer: p['Certified Salesforce Trainer?'] === true,
  });
}

/** No target dependency. Account exclusions, duplicate-email handling and phone parsing are
 * identical to BAL-682. Do not infer approval from an active login, a role or a search flag. */
export function planExperts(
  source: Source,
  excludedEmails: ReadonlySet<string>,
  unit?: RateUnit
): ExpertPlan {
  const ctx = indexProfiles(source, excludedEmails);
  const { weekly, issues } = ctx;
  const plan: ExpertPlan = {
    previewCompetencies: 0,
    read: source.experts.length,
    ready: [],
    blocked: 0,
    skipped: 0,
    issues,
  };
  if (weekly.orphaned) add(issues, 'orphan_weekly_reference', weekly.orphaned);
  for (const e of source.experts) planProfile(e, ctx, plan, unit);
  return plan;
}
