import type { Metadata } from 'next';
import { notFound, redirect } from 'next/navigation';
import {
  billingConfigRepository,
  type BillingConfigChangeRow,
  type BillingConfigSnapshot,
} from '@balo/db';
import { EntityCrumb } from '@/components/layout/breadcrumb-context';
import { getCurrentUser } from '@/lib/auth/session';
import { hasPlatformCapability, PLATFORM_CAPABILITIES } from '@/lib/authz/platform';
import { log } from '@/lib/logging';
import { TaxBillingWorkspace } from './_components/tax-billing-workspace';
import { toConfigChangeDtos, toTaxConfigDto } from './_lib/tax-config-projection';

/**
 * The Balo-staff Tax and billing page (BAL-711, ADR-1066): which Balo company invoices each
 * client region, each company's details, the tax rules and the recent changes.
 *
 * Reachability is gated on `VIEW_PLATFORM_ADMIN` (anyone else gets a 404). Write controls render
 * only for holders of `MANAGE_BILLING_CONFIG`, and every Server Action re-checks that capability
 * against the live row, so this render-time read is cosmetic.
 *
 * The settings and the change log load independently: one failing leaves the other usable.
 */

export const metadata: Metadata = {
  title: 'Tax and billing — Balo',
  robots: { index: false, follow: false },
};

function logLoadFailure(message: string, error: unknown): void {
  log.error(message, {
    error: error instanceof Error ? error.message : String(error),
    stack: error instanceof Error ? error.stack : undefined,
  });
}

async function loadSnapshot(): Promise<BillingConfigSnapshot | null> {
  try {
    return await billingConfigRepository.loadConfig();
  } catch (error) {
    logLoadFailure('Failed to load billing config for staff', error);
    return null;
  }
}

async function loadChangeRows(): Promise<BillingConfigChangeRow[] | null> {
  try {
    return await billingConfigRepository.listRecentChanges(20);
  } catch (error) {
    logLoadFailure('Failed to load recent billing config changes for staff', error);
    return null;
  }
}

export default async function AdminTaxBillingPage(): Promise<React.JSX.Element> {
  const user = await getCurrentUser();
  if (!user) {
    redirect('/login');
  }
  if (!hasPlatformCapability(user, PLATFORM_CAPABILITIES.VIEW_PLATFORM_ADMIN)) {
    notFound();
  }

  const [snapshot, changeRows] = await Promise.all([loadSnapshot(), loadChangeRows()]);
  const config = snapshot === null ? null : toTaxConfigDto(snapshot);
  const changes =
    changeRows === null ? null : toConfigChangeDtos(changeRows, snapshot?.entities ?? []);
  const canManage = hasPlatformCapability(user, PLATFORM_CAPABILITIES.MANAGE_BILLING_CONFIG);

  return (
    <>
      <EntityCrumb label="Tax and billing" />
      <TaxBillingWorkspace config={config} changes={changes} canManage={canManage} />
    </>
  );
}
