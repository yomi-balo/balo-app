import type { Metadata } from 'next';
import { notFound, redirect } from 'next/navigation';
import { homeFeaturedExpertsRepository } from '@balo/db';
import { getCurrentUser } from '@/lib/auth/session';
import { hasPlatformCapability, PLATFORM_CAPABILITIES } from '@/lib/authz/platform';
import { FeaturedExpertsWorkspace } from './_components/featured-experts-workspace';
import { toFeaturedExpertDto } from './_lib/featured-experts-dto';

/**
 * The Balo-staff page for choosing which approved experts the marketing home may feature.
 *
 * Reachability is gated on `VIEW_PLATFORM_ADMIN`; anyone else gets a 404. Search and Remove are
 * disabled for anyone without `MANAGE_HOME_FEATURED_EXPERTS`, and the Server Action re-checks
 * that capability against the live row, so this render-time read is cosmetic.
 *
 * A failed read is not caught here: it reaches this segment's `error.tsx`, which offers a retry.
 * The browser receives projected DTOs, never repository rows.
 */

export const metadata: Metadata = {
  title: 'Home page experts — Balo',
  robots: { index: false, follow: false },
};

export default async function AdminFeaturedExpertsPage(): Promise<React.JSX.Element> {
  const user = await getCurrentUser();
  if (!user) {
    redirect('/login');
  }
  if (!hasPlatformCapability(user, PLATFORM_CAPABILITIES.VIEW_PLATFORM_ADMIN)) {
    notFound();
  }

  const rows = await homeFeaturedExpertsRepository.listFeatured();

  return (
    <FeaturedExpertsWorkspace
      featured={rows.map(toFeaturedExpertDto)}
      canManage={hasPlatformCapability(user, PLATFORM_CAPABILITIES.MANAGE_HOME_FEATURED_EXPERTS)}
    />
  );
}
