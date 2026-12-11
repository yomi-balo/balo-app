import type { Metadata } from 'next';
import { notFound, redirect } from 'next/navigation';
import { usersRepository } from '@balo/db';
import { getCurrentUser } from '@/lib/auth/session';
import { actorHoldsPlatformCapability } from '@/lib/authz/live-platform-capability';
import { hasPlatformCapability, PLATFORM_CAPABILITIES } from '@/lib/authz/platform';
import { canRaiseRequestForCompany } from '@/lib/authz/raise-request-for-company';
import { log } from '@/lib/logging';
import { ClientSetupScreen, type StaffOption } from '../_components/client-setup-screen';

/**
 * BAL-693 — Admin › Requests › New request: the staff setup form. Server Component:
 *  1. `getCurrentUser()` — null → `/login`.
 *  2. `canRaiseRequestForCompany(user, null)` — the one gate; a failure is a 404.
 *  3. Naming a Balo owner needs `ASSIGN_ANY_REQUEST_OWNER`, session AND live, exactly as
 *     `assign-request-owner.ts` does. Without it the roster is never loaded and the owner field
 *     renders locked on "Unassigned".
 */

export const metadata: Metadata = {
  title: 'New request — Balo',
  robots: { index: false, follow: false },
};

function displayName(person: {
  id: string;
  firstName: string | null;
  lastName: string | null;
}): StaffOption {
  const name = [person.firstName, person.lastName]
    .filter((part): part is string => part !== null && part !== '')
    .join(' ');
  return { id: person.id, name: name === '' ? 'Balo staff' : name };
}

export default async function AdminNewRequestPage(): Promise<React.JSX.Element> {
  const user = await getCurrentUser();
  if (!user) {
    redirect('/login');
  }
  if (!(await canRaiseRequestForCompany(user, null))) {
    notFound();
  }

  const canChooseOwner =
    hasPlatformCapability(user, PLATFORM_CAPABILITIES.ASSIGN_ANY_REQUEST_OWNER) &&
    (await actorHoldsPlatformCapability(user.id, PLATFORM_CAPABILITIES.ASSIGN_ANY_REQUEST_OWNER));

  let staff: StaffOption[] = [];
  if (canChooseOwner) {
    try {
      staff = (await usersRepository.listPlatformStaff()).map(displayName);
    } catch (error) {
      log.error('Client setup staff roster failed', {
        userId: user.id,
        error: error instanceof Error ? error.message : String(error),
        stack: error instanceof Error ? error.stack : undefined,
      });
      throw error; // let error.tsx render the boundary
    }
  }

  return <ClientSetupScreen staff={staff} canChooseOwner={canChooseOwner} actorUserId={user.id} />;
}
