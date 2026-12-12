import 'server-only';

import { cache } from 'react';
import { deriveWorkspacesForUser } from './derive-workspaces';

/**
 * BAL-699 — whether the viewer's ACTIVE workspace is the agency side of the expert workspace.
 * The ONE read of that flag for nav, the dashboard and Expert Settings: it comes from the
 * workspace derivation (`expertWorkspaceFor`), which emits it for anyone who holds the expert
 * workspace without an approved profile. Never re-derive it from `!user.expertProfileId`, which
 * is wrong for an owner or admin whose own application is not approved (draft, in review or rejected).
 *
 * UX scoping only, like the workspace type: it decides which surfaces to show, never whether the
 * viewer may act. `cache()` is keyed on the user id string, and the derivation it reads is itself
 * cached for the request, so the shell, the page and the settings loaders share one read.
 */
export const resolveAgencySide = cache(async (userId: string): Promise<boolean> => {
  const derived = await deriveWorkspacesForUser(userId);
  const active = derived?.activeWorkspace;
  return active?.type === 'expert' && active.agencySide;
});
