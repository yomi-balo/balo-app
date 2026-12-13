import type { Metadata } from 'next';
import { notFound, redirect } from 'next/navigation';
import { extractEmailDomain } from '@balo/shared/domains';
import { getCurrentUser } from '@/lib/auth/session';
import { isImpersonatedSession } from '@/lib/auth/impersonation';
import { loadCaseCallNow, readCallNowView } from '@/lib/call-now/load-case-call-now';
import { errorMessage, log } from '@/lib/logging';
import { trackServerAndFlush, RECAP_SERVER_EVENTS } from '@/lib/analytics/server';
import type { CaseSurfaceState } from '@/lib/analytics/server';
import type { CaseHeaderView, CaseSurfaceView } from '@/lib/cases/case-view-types';
import { EntityCrumb } from '@/components/layout/breadcrumb-context';
import { loadSearchTaxonomyCached } from '@/lib/search/load-taxonomy';
import { loadBookableStepsView } from '@/lib/expert/load-bookable-steps';
import type { BookableStepsView } from '@/lib/expert/bookable-steps';
import { EMPTY_TAXONOMY } from '@/lib/search/taxonomy';
import { loadCase } from './_lib/load-case';
import { CaseSurface } from './_components/case-surface';

interface CasePageProps {
  /** ⚠ NEXT 16 — `params` IS A PROMISE. It MUST be awaited. */
  params: Promise<{ engagementId: string }>;
}

/**
 * Generic, leak-free metadata for any viewer who is not an authorised participant of this case
 * (or when it is missing). It must not echo the real title or otherwise confirm the case
 * exists.
 */
const GENERIC_METADATA: Metadata = {
  title: 'Case — Balo',
  robots: { index: false, follow: false },
};

export async function generateMetadata({ params }: Readonly<CasePageProps>): Promise<Metadata> {
  const { engagementId } = await params;

  // ⚠ THE FULL GATE RUNS HERE TOO, BEFORE THE TITLE IS SPECIALISED. Next streams the document
  // title even when the body `notFound()`s, so authorising here is what stops a non-participant
  // learning the case's subject — or that it exists at all. `loadCase` is `cache()`d, so this
  // shares one set of reads with the page body; there is no extra DB cost.
  try {
    const user = await getCurrentUser();
    if (!user) return GENERIC_METADATA;

    const view = await loadCase(engagementId, user.id);
    if (view === null) return GENERIC_METADATA;

    return { title: view.header.title + ' — Balo', robots: { index: false, follow: false } };
  } catch {
    // Metadata is best-effort — the page itself surfaces load failures. Fall back to the
    // generic (leak-free) title rather than echoing anything.
    return GENERIC_METADATA;
  }
}

/**
 * BAL-421 — THE CASE SURFACE. One case: what it is about, what has happened on it, what is
 * still owed, and the one decision that ends it.
 *
 * ⚠ NEXT 16: `params` is a PROMISE and is awaited above.
 *
 * ⚠⚠ ONE `notFound()` WITH ONE COPY for missing, soft-deleted, cross-tenant, no-capability,
 * no-expert-profile, no-thread AND not-a-case. A distinct 403 would confirm the case exists,
 * which makes the page an existence oracle over every `engagements.id` on the platform —
 * readable by any self-serve signup. The DENIAL SHAPE is already in Axiom (the underlying gate
 * logs a distinct `reason`); only the wire is uniform.
 *
 * ⚠ THERE IS NO ADMIN LENS, DELIBERATELY. `authorizeEngagementConversation` has no admin arm,
 * so a platform admin who is neither a company member nor on the expert side gets the SAME
 * 404. A fourth lens is a separate authorization surface with its own money rules; platform
 * staff use the admin engagements list. There is no dead `admin` branch anywhere in this
 * feature, because a reserved arm nothing can reach reads as coverage that does not exist.
 *
 * ⚠ THE LENS BRANCH LIVES IN THE VIEW MODEL, NOT IN A FLAG. `CaseSurfaceView` is a
 * discriminated union, so the client arm cannot carry an earnings figure and the expert arm
 * cannot carry `canClose`.
 */
export default async function CasePage({
  params,
}: Readonly<CasePageProps>): Promise<React.JSX.Element> {
  const { engagementId } = await params;

  // The (dashboard) layout gates onboarding/drift; guard the unauthenticated case explicitly
  // so a missing session redirects rather than 500s.
  const user = await getCurrentUser();
  if (!user) {
    redirect('/login');
  }

  // Started beside `loadCase` so it adds no wait; used only where a new case can be booked
  // (below). It is cached, and degrades to an empty taxonomy rather than throwing.
  const productsTaxonomyRead = loadSearchTaxonomyCached();

  // BAL-651 — the api's own answer to "can this viewer call now", started beside `loadCase` for
  // the same reason. Skipped under impersonation: Call now commits real money and a real ring,
  // and an impersonated session holds no API credential. `readCallNowView` never rejects.
  const callNowRead = isImpersonatedSession(user) ? null : readCallNowView(engagementId);

  let view: Awaited<ReturnType<typeof loadCase>>;
  try {
    view = await loadCase(engagementId, user.id);
  } catch (error) {
    log.error('Failed to load case surface', {
      engagementId,
      userId: user.id,
      error: errorMessage(error),
      stack: error instanceof Error ? error.stack : undefined,
    });
    throw error; // let error.tsx render the boundary
  }

  if (view === null) {
    // The gate already logged the DENIAL SHAPE. One copy on the wire.
    notFound();
  }

  // ⚠ A SERVER EVENT, REGISTERED ON THE AUTHORISED PATH AND BEFORE ANY LATER THROW, so the
  // flush lands on serverless even if the render fails downstream. A CLIENT event would fire
  // before authorization was observable — a denied viewer could still register a view.
  trackServerAndFlush(RECAP_SERVER_EVENTS.CASE_SURFACE_VIEWED, {
    lens: view.lens,
    consultation_count: view.consultations.length,
    case_state: resolveCaseState(view.header),
    distinct_id: user.id,
  });

  // UX-2 (BAL-400 round 2) — SESSION-derived, never case-view PII (`load-case.ts` deliberately
  // excludes `users.email`). Threaded so the case-surface quick-pick's guest disclosure (entry
  // point 3) is honest about same-domain access, same as the profile-page entry points.
  const viewerEmailDomain = extractEmailDomain(user.email);
  // Only a client can book, only from an open case, and only an expert taking new work can be
  // offered "Start a new case" — the one path that shows the product picker.
  const productsTaxonomy =
    view.lens === 'client' && view.header.isOpen && view.party.availableForWork
      ? await productsTaxonomyRead
      : EMPTY_TAXONOMY;
  // BAL-706 — only the delivering expert themself, on an open case, is offered the steps to
  // become bookable. A covering agency admin and a client never reach the loader.
  const bookableSetup = await loadCaseBookableSetup(user, view);

  // NOT AWAITED: the surface renders at once and the Call now entry fills in when the read lands,
  // so a slow api read delays the entry, never the page. `loadCaseCallNow` never rejects.
  const callNowView = callNowRead === null ? null : loadCaseCallNow({ view, read: callNowRead });

  return (
    <>
      {/* BAL-499 — publishes the case's title into the top bar's breadcrumb trail. Safe here:
          this is the already-authorised return path, after every gate above and notFound(). */}
      <EntityCrumb label={view.header.title} />
      <CaseSurface
        view={view}
        viewerEmailDomain={viewerEmailDomain}
        productsTaxonomy={productsTaxonomy}
        callNowView={callNowView}
        bookableSetup={bookableSetup}
      />
    </>
  );
}

/**
 * BAL-706 — the live bookable-steps view for the expert's own open case, or `null` when the
 * viewer is not that expert, the case is closed, or the read fails (the strip is an offer, never
 * a reason to fail the page).
 */
async function loadCaseBookableSetup(
  user: NonNullable<Awaited<ReturnType<typeof getCurrentUser>>>,
  view: CaseSurfaceView
): Promise<BookableStepsView | null> {
  if (view.lens !== 'expert' || !view.header.isOpen) return null;
  if (user.expertProfileId !== view.expertProfileId) return null;
  try {
    return await loadBookableStepsView(user, view.expertProfileId);
  } catch (error) {
    log.error('Failed to load bookable steps for case', {
      engagementId: view.engagementId,
      userId: user.id,
      error: errorMessage(error),
      stack: error instanceof Error ? error.stack : undefined,
    });
    return null;
  }
}

/**
 * `open` / `resolved` / `auto_inactive`.
 *
 * ⚠ THE TWO CLOSED REASONS STAY DISTINCT rather than collapsing to one `closed`. Whether cases
 * are being deliberately resolved or merely going quiet is the most useful thing this
 * dimension can report, and it is unrecoverable once the two are merged.
 */
function resolveCaseState(header: CaseHeaderView): CaseSurfaceState {
  if (header.isOpen) return 'open';
  return header.closeReason === 'auto_inactive' ? 'auto_inactive' : 'resolved';
}
