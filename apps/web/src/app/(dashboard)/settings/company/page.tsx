import { notFound, redirect } from 'next/navigation';
import { companiesRepository, companyBillingRepository } from '@balo/db';
import { getCurrentUser } from '@/lib/auth/session';
import { hasCapability, CAPABILITIES } from '@/lib/authz';
import { CompanyProfileForm } from './_components/company-profile-form';

/**
 * BAL-503 — the Company Settings section; BAL-712 gives it its first content: the company's name
 * (read-only — name editing is not built) and its country, which drives the proposal tax preview.
 * No `h1` — the breadcrumb owns it (`nav-registry.ts`'s `SUPPLEMENTAL_ROUTE_LABELS` entry for
 * `/settings/company`).
 *
 * The gate is here rather than inherited from `settings/layout.tsx` (a layout is not re-rendered
 * on navigation between sibling segments, so it is not a durable authorization boundary).
 * Gating order: sign-in → `PARTICIPATE` on the session company (`notFound()` otherwise, before
 * any company read — mirrors `settings/team/page.tsx`) → the company row. Editing the country
 * needs `MANAGE_BILLING` on the company (ADR-1029), resolved per request — the same capability
 * as the proposal's "Add country" button, so every post-onboarding edit has one rule. Everyone
 * else sees the effective country read-only: the billing details' country when billing details
 * exist (it wins over the company country for tax), else the company's own.
 */
export default async function CompanySettingsPage(): Promise<React.JSX.Element> {
  const user = await getCurrentUser();
  if (!user) {
    redirect('/login');
  }

  const companyId = user.companyId;
  const allowed = await hasCapability(user, CAPABILITIES.PARTICIPATE, { companyId });
  if (!allowed) {
    notFound();
  }

  const [company, billing, canEdit] = await Promise.all([
    companiesRepository.findById(companyId),
    companyBillingRepository.findByCompanyId(companyId),
    hasCapability(user, CAPABILITIES.MANAGE_BILLING, { companyId }),
  ]);
  if (company === undefined) {
    notFound();
  }

  return (
    <div className="mx-auto max-w-3xl">
      <CompanyProfileForm
        companyId={company.id}
        companyName={company.name}
        countryCode={company.countryCode}
        billingCountryCode={billing?.countryCode ?? null}
        canEdit={canEdit}
      />
    </div>
  );
}
