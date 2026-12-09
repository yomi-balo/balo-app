import { getChecklistStatus } from '@/lib/actions/expert-checklist';
import { SettingsTabs, type AgencyTeamTabData } from './_components/settings-tabs';
import { SetupBanner } from './_components/setup-banner';
import { CHECKLIST_ITEMS } from '@/lib/constants/expert-checklist';
import { log } from '@/lib/logging';
import { getSession } from '@/lib/auth/session';
import {
  payoutsRepository,
  expertsRepository,
  referenceDataRepository,
  usersRepository,
  type BeneficiaryStatus,
  type ProfileSettingsData,
  type CertificationsByCategory,
} from '@balo/db';
import { resolveAgencyTeamTab } from './_lib/resolve-agency-team-tab';
import type { PayoutDetailsSummary } from './_components/payouts-tab';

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
  profileData: ProfileSettingsData | null;
  languages: Array<{ id: string; name: string; code: string; flagEmoji: string | null }>;
  industries: Array<{ id: string; name: string }>;
  certCategories: CertificationsByCategory[] | null;
  phone: string | null;
  phoneVerifiedAt: string | null;
  showTeamTab: boolean;
  agencyTeam: AgencyTeamTabData | null;
}

const EMPTY_SETTINGS_DATA: ExpertSettingsData = {
  initialPayoutDetails: null,
  profileData: null,
  languages: [],
  industries: [],
  certCategories: null,
  phone: null,
  phoneVerifiedAt: null,
  showTeamTab: false,
  agencyTeam: null,
};

/**
 * Load everything the settings tabs need (payouts, profile + reference data, phone,
 * and the BAL-684 agency Team tab). Extracted from the page so the component stays
 * flat; returns defaults for a session without an expert profile.
 */
async function loadExpertSettingsData(): Promise<ExpertSettingsData> {
  const session = await getSession();
  const user = session?.user;
  if (!user?.expertProfileId) {
    return EMPTY_SETTINGS_DATA;
  }

  const [payoutDetails, profile, languages, industries, certs, userData] = await Promise.all([
    payoutsRepository.findByExpertProfileId(user.expertProfileId),
    expertsRepository.findProfileForSettings(user.expertProfileId),
    referenceDataRepository.getLanguages(),
    referenceDataRepository.getIndustries(),
    user.verticalId
      ? referenceDataRepository.getCertificationsByVertical(user.verticalId)
      : Promise.resolve([]),
    usersRepository.findById(user.id),
  ]);

  const agencyResult = await resolveAgencyTeamTab(user, profile?.agencyId ?? null);

  return {
    initialPayoutDetails: payoutDetails
      ? {
          countryCode: payoutDetails.countryCode,
          currency: payoutDetails.currency,
          transferMethod: payoutDetails.transferMethod,
          entityType: payoutDetails.entityType,
          tradingName: payoutDetails.tradingName ?? null,
          formValues: payoutDetails.formValues as Record<string, string>,
          verifiedAt: payoutDetails.verifiedAt?.toISOString() ?? null,
          beneficiaryStatus: (payoutDetails.beneficiaryStatus as BeneficiaryStatus) ?? null,
        }
      : null,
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
  };
}

interface ExpertSettingsPageProps {
  searchParams: Promise<{ tab?: string; setup?: string }>;
}

export default async function ExpertSettingsPage({
  searchParams,
}: Readonly<ExpertSettingsPageProps>): Promise<React.JSX.Element> {
  const params = await searchParams;
  // `?tab=domains` is the pre-BAL-684 deep link: Domains now lives inside the Team tab.
  const requestedTab = params.tab === 'domains' ? 'team' : params.tab;
  const activeTab = requestedTab && VALID_TABS.has(requestedTab) ? requestedTab : 'profile';
  const setupStep = params.setup && VALID_SETUP_KEYS.has(params.setup) ? params.setup : null;

  let checklistStatus = null;
  try {
    checklistStatus = await getChecklistStatus();
  } catch (error) {
    log.warn('Failed to fetch checklist status for settings', {
      error: error instanceof Error ? error.message : String(error),
    });
  }

  const initialRateCents = checklistStatus?.rateCents ?? null;

  let data = EMPTY_SETTINGS_DATA;
  try {
    data = await loadExpertSettingsData();
  } catch (error) {
    log.warn('Failed to fetch settings data', {
      error: error instanceof Error ? error.message : String(error),
    });
  }

  // A hidden Team tab can't be forced via the URL — coerce it back to profile.
  const resolvedTab = activeTab === 'team' && !data.showTeamTab ? 'profile' : activeTab;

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
        profileData={data.profileData}
        referenceData={
          hasReferenceData ? { languages: data.languages, industries: data.industries } : null
        }
        certCategories={data.certCategories}
        initialPhone={data.phone}
        phoneVerifiedAt={data.phoneVerifiedAt}
        showTeamTab={data.showTeamTab}
        agencyTeam={data.agencyTeam}
      />
    </div>
  );
}
