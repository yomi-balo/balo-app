import { redirect } from 'next/navigation';
import { getCurrentUser } from '@/lib/auth/session';
import { deriveWorkspacesForUser } from '@/lib/workspaces/derive-workspaces';

/**
 * The expert side. Admitted by holding the expert workspace (BAL-699): an approved expert, a
 * member of an agency with no expert profile (the agency side), or an owner or admin whose own
 * application is in review. `holdsExpertWorkspace` decides that in one place, and the derivation
 * is cached for the request, so the dashboard layout and this one share a single read.
 *
 * An expert profile is no longer required to be here, which is the point: an agency owner who
 * does not consult has none. Pages that do need a profile (the calendar) check for one themselves.
 */
export default async function ExpertLayout({
  children,
}: {
  children: React.ReactNode;
}): Promise<React.JSX.Element> {
  const user = await getCurrentUser();

  if (user?.activeMode !== 'expert') {
    redirect('/dashboard');
  }

  const derived = await deriveWorkspacesForUser(user.id);
  if (!derived?.workspaces.some((workspace) => workspace.type === 'expert')) {
    redirect('/dashboard');
  }

  return <>{children}</>;
}
