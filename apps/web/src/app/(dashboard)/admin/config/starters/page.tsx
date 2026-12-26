import type { Metadata } from 'next';
import { notFound, redirect } from 'next/navigation';
import { pinZoneDay } from '@balo/shared/project-requests';
import { EntityCrumb } from '@/components/layout/breadcrumb-context';
import { getCurrentUser } from '@/lib/auth/session';
import { hasPlatformCapability, PLATFORM_CAPABILITIES } from '@/lib/authz/platform';
import { log } from '@/lib/logging';
import { StartersWorkspace } from './_components/starters-workspace';
import { loadStartersAdmin } from './_lib/load-starters-admin';
import type { StartersAdminView } from './_lib/starters-admin-types';

/**
 * The Balo-staff Starter suggestions page (BAL-726): the four options clients can start a project
 * from, the new ones Balo learned from submitted requests, and the staff decisions on each.
 *
 * Reachability is gated on `VIEW_PLATFORM_ADMIN` (anyone else gets a 404). Write controls render
 * only for holders of `MANAGE_REQUEST_STARTERS`, and every Server Action re-checks that
 * capability against the live row, so this render-time read is cosmetic.
 */

export const metadata: Metadata = {
  title: 'Starter suggestions — Balo',
  robots: { index: false, follow: false },
};

async function loadView(): Promise<StartersAdminView | null> {
  try {
    return await loadStartersAdmin();
  } catch (error) {
    log.error('Failed to load starter suggestions for staff', {
      error: error instanceof Error ? error.message : String(error),
      stack: error instanceof Error ? error.stack : undefined,
    });
    return null;
  }
}

export default async function AdminStartersPage(): Promise<React.JSX.Element> {
  const user = await getCurrentUser();
  if (!user) {
    redirect('/login');
  }
  if (!hasPlatformCapability(user, PLATFORM_CAPABILITIES.VIEW_PLATFORM_ADMIN)) {
    notFound();
  }

  const view = await loadView();
  const canManage = hasPlatformCapability(user, PLATFORM_CAPABILITIES.MANAGE_REQUEST_STARTERS);

  return (
    <>
      <EntityCrumb label="Starter suggestions" />
      <StartersWorkspace
        view={view}
        canManage={canManage}
        todayInPinZone={pinZoneDay(new Date())}
      />
    </>
  );
}
