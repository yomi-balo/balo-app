import { redirect } from 'next/navigation';
import { getChecklistStatus, type ChecklistStatus } from '@/lib/actions/expert-checklist';
import { SettingsTabs, type AgencyTeamTabData } from './_components/settings-tabs';
import { SetupBanner } from './_components/setup-banner';
import { CHECKLIST_ITEMS } from '@/lib/constants/expert-checklist';
import { log } from '@/lib/logging';
import { getSession } from '@/lib/auth/session';
import { resolveViewerAgencyId } from '@/lib/agency/viewer-agency';
import { resolveAgencySide } from '@/lib/workspaces/agency-side';
import {
  expertsRepository,
  referenceDataRepository,
  usersRepository,
  type ProfileSettingsData,
  type CertificationsByCategory,
} from '@balo/db';
import { resolveAgencyTeamTab } from './_lib/resolve-agency-team-tab';
import { resolvePayoutsTab } from './_lib/resolve-payouts-tab';
import type { PayoutDetailsSummary } from './_components/payouts-tab';
import { DEFAULT_PAYOUTS_VIEWER, type PayoutsViewer } from './_types/payouts-viewer';

const VALID_TABS = new Set<string>([
  'profile',
  'expertise',
  'workHistory',
  'certifications',
  'rate',
  'schedule',
  'payouts',
  'team',
]);
const VALID_SETUP_KEYS = new Set<string>(CHECKLIST_ITEMS.map((item) => item.key));

interface ExpertSettingsData {
  initialPayoutDetails: PayoutDetailsSummary | null;
  payoutsViewer: PayoutsViewer;
  profileData: ProfileSettingsData | null;
  languages: Array<{ id: string; name: string; code: string; flagEmoji: string | null }>;
  industries: Array<{ id: string; name: string }>;
  certCategories: CertificationsByCategory[] | null;
  phone: string | null;
  phoneVerifiedAt: string | null;
  showTeamTab: boolean;
  agencyTeam: AgencyTeamTabData | null;
  /**
   * The viewer is on the agency side (BAL-699): an agency member with no approved expert profile,
   * so none or one that is not approved (draft, in review or rejected). They get the Team and Payouts tabs only. `agencyId` is their
   * agency, null when they belong to none.
   */
  agencyOnly: boolean;
  agencyId: string | null;
}

/** The session fields the settings loaders read. */
interface SettingsViewer {
  id: string;
  expertProfileId?: string;
  verticalId?: string;
}

const EMPTY_SETTINGS_DATA: ExpertSettingsData = {
  initialPayoutDetails: null,
  payoutsViewer: DEFAULT_PAYOUTS_VIEWER,
  profileData: null,
  languages: [],
  industries: [],
  certCategories: null,
  phone: null,
  phoneVerifiedAt: null,
  showTeamTab: false,
  agencyTeam: null,
  agencyOnly: false,
  agencyId: null,
};

/** What an agency-only viewer sees when their settings read fails: Payouts alone, no redirect. */
const AGENCY_ONLY_FALLBACK: ExpertSettingsData = { ...EMPTY_SETTINGS_DATA, agencyOnly: true };

/**
 * What an agency-side viewer sees: the Team and Payouts tabs, resolved for the agency they belong
 * to. No profile, reference data or phone is read: those tabs are not theirs yet.
 */
async function loadAgencySettingsData(user: SettingsViewer): Promise<ExpertSettingsData> {
  const agencyId = await resolveViewerAgencyId(user);
  const [agencyResult, payoutsResult] = await Promise.all([
    resolveAgencyTeamTab(user, agencyId),
    resolvePayoutsTab(user, agencyId),
  ]);
  return {
    ...EMPTY_SETTINGS_DATA,
    initialPayoutDetails: payoutsResult.initialPayoutDetails,
    payoutsViewer: payoutsResult.viewer,
    showTeamTab: agencyResult.showTeamTab,
    agencyTeam: agencyResult.agencyTeam,
    agencyOnly: true,
    agencyId,
  };
}

/**
 * Load everything the settings tabs need (payouts, profile + reference data, phone,
 * and the BAL-684 agency Team tab). Extracted from the page so the component stays
 * flat. An agency-side viewer gets the agency-only data; no viewer, defaults.
 */
async function loadExpertSettingsData(
  user: SettingsViewer | undefined,
  agencyOnlyViewer: boolean
): Promise<ExpertSettingsData> {
  if (user === undefined) {
    return EMPTY_SETTINGS_DATA;
  }
  if (agencyOnlyViewer || !user.expertProfileId) {
    return loadAgencySettingsData(user);
  }

  const [profile, languages, industries, certs, userData, agencyId] = await Promise.all([
    expertsRepository.findProfileForSettings(user.expertProfileId),
    referenceDataRepository.getLanguages(),
    referenceDataRepository.getIndustries(),
    user.verticalId
      ? referenceDataRepository.getCertificationsByVertical(user.verticalId)
      : Promise.resolve([]),
    usersRepository.findById(user.id),
    resolveViewerAgencyId(user),
  ]);

  const [agencyResult, payoutsResult] = await Promise.all([
    resolveAgencyTeamTab(user, agencyId),
    resolvePayoutsTab(user, agencyId),
  ]);

  return {
    initialPayoutDetails: payoutsResult.initialPayoutDetails,
    payoutsViewer: payoutsResult.viewer,
    profileData: profile ?? null,
    languages: languages.map((l) => ({
      id: l.id,
      name: l.name,
      code: l.code,
      flagEmoji: l.flagEmoji,
    })),
    industries: industries.map((i) => ({ id: i.id, name: i.name })),
    certCategories: certs,
    phone: userData?.phone ?? null,
    phoneVerifiedAt: userData?.phoneVerifiedAt?.toISOString() ?? null,
    showTeamTab: agencyResult.showTeamTab,
    agencyTeam: agencyResult.agencyTeam,
    agencyOnly: false,
    agencyId,
  };
}

/** The tab to open. A Team tab with nothing to show falls back to Profile, or Payouts agency-only. */
function coerceTab(activeTab: string, data: ExpertSettingsData): string {
  if (data.agencyOnly) {
    return activeTab === 'payouts' || !data.showTeamTab ? 'payouts' : 'team';
  }
  return activeTab === 'team' && !data.showTeamTab ? 'profile' : activeTab;
}

interface ExpertSettingsPageProps {
  searchParams: Promise<{ tab?: string; setup?: string }>;
}

/** The setup checklist for a consultant; an agency-side viewer has none, and a failed read is a warning. */
async function loadChecklist(agencyOnlyViewer: boolean): Promise<ChecklistStatus | null> {
  if (agencyOnlyViewer) return null;
  try {
    return await getChecklistStatus();
  } catch (error) {
    log.warn('Failed to fetch checklist status for settings', {
      error: error instanceof Error ? error.message : String(error),
    });
    return null;
  }
}

interface LoadedSettings {
  data: ExpertSettingsData;
  /** True when the read threw: the data is a fallback, not the viewer's real state. */
  failed: boolean;
}

/** The tabs' data, or the fallback for this kind of viewer when a read fails. */
async function loadSettings(
  user: SettingsViewer | undefined,
  agencyOnlyViewer: boolean
): Promise<LoadedSettings> {
  try {
    return { data: await loadExpertSettingsData(user, agencyOnlyViewer), failed: false };
  } catch (error) {
    log.warn('Failed to fetch settings data', {
      error: error instanceof Error ? error.message : String(error),
    });
    return {
      data: agencyOnlyViewer ? AGENCY_ONLY_FALLBACK : EMPTY_SETTINGS_DATA,
      failed: true,
    };
  }
}

export default async function ExpertSettingsPage({
  searchParams,
}: Readonly<ExpertSettingsPageProps>): Promise<React.JSX.Element> {
  const params = await searchParams;
  // `?tab=domains` is the pre-BAL-684 deep link: Domains now lives inside the Team tab.
  const requestedTab = params.tab === 'domains' ? 'team' : params.tab;
  const activeTab = requestedTab && VALID_TABS.has(requestedTab) ? requestedTab : 'profile';
  const setupStep = params.setup && VALID_SETUP_KEYS.has(params.setup) ? params.setup : null;

  const session = await getSession();
  const user = session?.user;
  // The agency side reads from the workspace derivation, never from `expertProfileId`: an owner
  // whose own application is not approved has a profile and is still agency-side. The checklist is
  // about an approved consultant's own profile, which an agency-side viewer does not have yet.
  const agencyOnlyViewer = user !== undefined && (await resolveAgencySide(user.id));

  const checklistStatus = await loadChecklist(agencyOnlyViewer);
  const initialRateCents = checklistStatus?.rateCents ?? null;
  const { data, failed } = await loadSettings(user, agencyOnlyViewer);

  // An agency-only viewer whose membership is gone has nothing here. A failed read is not that.
  if (data.agencyOnly && !failed && data.agencyId === null) {
    redirect('/dashboard');
  }
  const resolvedTab = coerceTab(activeTab, data);

  const hasReferenceData = data.languages.length > 0 || data.industries.length > 0;

  return (
    <div className="flex flex-col gap-7">
      {/* BAL-414 (D11) — the listing-status surface, derived from the same checklistStatus
          already fetched above. No second query, no shape change. */}
      {checklistStatus && (
        <SetupBanner status={checklistStatus} activeTab={resolvedTab} setupStep={setupStep} />
      )}
      <SettingsTabs
        defaultTab={resolvedTab}
        setupStep={setupStep}
        initialRateCents={initialRateCents}
        initialPayoutDetails={data.initialPayoutDetails}
        payoutsViewer={data.payoutsViewer}
        profileData={data.profileData}
        referenceData={
          hasReferenceData ? { languages: data.languages, industries: data.industries } : null
        }
        certCategories={data.certCategories}
        initialPhone={data.phone}
        phoneVerifiedAt={data.phoneVerifiedAt}
        bookable={checklistStatus?.bookable ?? false}
        showTeamTab={data.showTeamTab}
        agencyTeam={data.agencyTeam}
        agencyOnly={data.agencyOnly}
      />
    </div>
  );
}
