import type { COMPANY_TYPE_KEY, USER_TYPE_KEY } from './captions';

export type BubbleAccountType = typeof USER_TYPE_KEY | typeof COMPANY_TYPE_KEY;

/** Exception kinds the pure plan reports; the apply step adds its own. */
export const PLAN_EXCEPTION_KINDS = [
  'user_no_email',
  'user_duplicate_email',
  'user_company_missing',
  'company_no_member',
  'company_excluded',
  'company_admin_not_member',
  'company_staff_mismatch',
  'company_name_missing',
  'org_domain_blocked',
  'org_domain_shared_lost',
  'domain_unproven',
] as const;

export type PlanExceptionKind = (typeof PLAN_EXCEPTION_KINDS)[number];

/** Bubble ids only: an exception never carries a name, an email or a phone. */
export interface PlanException {
  kind: PlanExceptionKind;
  bubbleType: BubbleAccountType;
  bubbleId: string;
}

export interface MappedUser {
  bubbleId: string;
  email: string;
  emailVerified: boolean;
  firstName: string | null;
  lastName: string | null;
  phone: string | null;
  timezone: string | null;
  currency: string | null;
  countryCode: string | null;
  status: 'active';
  signupIntent: 'client' | 'expert' | null;
  createdAt: Date;
  /** The raw `Role: Active` value, kept to tell a client admin from a client member. */
  roleActive: string | null;
  companyBubbleId: string | null;
  hasExpertProfile: boolean;
  phoneDropped: boolean;
  timezoneNulled: boolean;
}

export type MemberRole = 'owner' | 'admin' | 'member';
export type MemberJoinMethod = 'personal_workspace' | 'invite' | 'domain_match';

export interface PlannedMember {
  userBubbleId: string;
  role: MemberRole;
  joinMethod: MemberJoinMethod;
  joinedAt: Date;
  setActiveWhenUnset: boolean;
}

export interface PlannedCompany {
  /** `company` is keyed by the Bubble company id; `personal_workspace` by the owner's Bubble user id. */
  entity: 'company' | 'personal_workspace';
  bubbleId: string;
  name: string;
  isPersonal: boolean;
  createdAt: Date;
  members: readonly PlannedMember[];
  claimDomain: { domain: string; actorBubbleId: string } | null;
}

export interface PlanCounts {
  usersRead: number;
  usersToLoad: number;
  usersExcluded: number;
  usersDuplicateEmail: number;
  usersNoEmail: number;
  phonesDropped: number;
  timezonesNulled: number;
  companiesRead: number;
  organisations: number;
  personalCompanies: number;
  extraWorkspaces: number;
  companiesNoMember: number;
  companiesExcluded: number;
  membershipsByRole: Record<MemberRole, number>;
  domainsClaimed: number;
  domainsBlocked: number;
  domainsSharedLost: number;
  /** Organisations whose owner's verified email does not sit on the Company Domain. */
  domainsUnproven: number;
}

export interface AccountPlan {
  users: readonly MappedUser[];
  companies: readonly PlannedCompany[];
  exceptions: readonly PlanException[];
  counts: PlanCounts;
}
