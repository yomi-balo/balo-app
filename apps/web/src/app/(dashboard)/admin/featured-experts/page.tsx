import type { Metadata } from 'next';
import { notFound, redirect } from 'next/navigation';
import { homeFeaturedExpertsRepository } from '@balo/db';
import { getCurrentUser } from '@/lib/auth/session';
import { hasPlatformCapability, PLATFORM_CAPABILITIES } from '@/lib/authz/platform';
import { FeaturedExpertsWorkspace } from './_components/featured-experts-workspace';
import type { FeaturingCandidateDto } from './_lib/featured-experts-types';

/**
 * The Balo-staff page for choosing which approved experts the marketing home may feature.
 *
 * Reachability is gated on `VIEW_PLATFORM_ADMIN`; anyone else gets a 404. The switches are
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

function displayName(firstName: string | null, lastName: string | null, username: string): string {
  const name = [firstName, lastName].filter((part) => part !== null && part !== '').join(' ');
  return name === '' ? username : name;
}

export default async function AdminFeaturedExpertsPage(): Promise<React.JSX.Element> {
  const user = await getCurrentUser();
  if (!user) {
    redirect('/login');
  }
  if (!hasPlatformCapability(user, PLATFORM_CAPABILITIES.VIEW_PLATFORM_ADMIN)) {
    notFound();
  }

  const rows = await homeFeaturedExpertsRepository.listCandidates();
  const candidates: FeaturingCandidateDto[] = rows.map((row) => ({
    expertProfileId: row.expertProfileId,
    username: row.username,
    name: displayName(row.firstName, row.lastName, row.username),
    headline: row.headline,
    countryCode: row.countryCode,
    featured: row.featuredOnHomeAt !== null,
  }));

  return (
    <FeaturedExpertsWorkspace
      candidates={candidates}
      canManage={hasPlatformCapability(user, PLATFORM_CAPABILITIES.MANAGE_HOME_FEATURED_EXPERTS)}
    />
  );
}
