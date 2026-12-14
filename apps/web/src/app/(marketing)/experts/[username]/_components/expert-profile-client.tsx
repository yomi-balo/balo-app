'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import {
  track,
  EXPERT_PROFILE_EVENTS,
  type ExpertMessageComposerSource,
  type ExpertProfileSection,
} from '@/lib/analytics';
import type { ExpertProfileView, ProfileSectionKey } from '@/components/expert/profile';
import type { ProjectRequestTaxonomies } from '@/lib/project-request/load-project-taxonomy';
import type { ProductTaxonomy } from '@/lib/search/taxonomy';
import { useIsMobile } from '@/hooks/use-mobile';
import { useAuthModal } from '@/hooks/use-auth-modal';
import { BookingFlowDialog, type BookingContext } from '@/components/booking';
import type { BookingSource } from '@/lib/analytics';
import { Hero } from './hero';
import { StickyNav, type NavSection } from './sticky-nav';
import { AboutSection } from './about-section';
import { ExpertiseSection } from './expertise-section';
import { QuickStartsSection } from './quick-starts-section';
import { WorkSection } from './work-section';
import { ReviewsSection } from './reviews-section';
import { BookingCard } from './booking-card';
import { MessageComposerDialog } from './message-composer-dialog';
import { ExpertProfileAnalytics } from './expert-profile-analytics';
import {
  ProjectRequestPanel,
  type ProjectRequestEntryPoint,
  type ProjectRouting,
} from '@/components/balo/project-request/panel';
import { buildBookingFlowExpert } from '@/lib/booking/booking-flow-expert';

interface ExpertProfileClientProps {
  view: ExpertProfileView;
  portraitUrl: string | null;
  /** Resolved separately (thumbnail size) for the booking wrapper's compact header avatar. */
  bookingAvatarUrl: string | null;
  isLoggedIn: boolean;
  projectTaxonomies: ProjectRequestTaxonomies;
  productsTaxonomy: ProductTaxonomy;
  /** `null` when signed out — resolved server-side only for a signed-in visitor (D1a). */
  bookingContext: BookingContext | null;
  viewerEmailDomain: string | null;
  /** `?book=1` deep link (entry points 2 and 4, D4a) — auto-opens the booking wrapper. */
  autoOpenBooking: boolean;
  autoOpenBookingSource: BookingSource;
  /** `?project=1` deep link (a search card's Request a quote) — auto-opens the project panel. */
  autoOpenProject: boolean;
  /** Where the `?project=1` visitor came from (`?src=search` → `'search'`), for the panel funnel. */
  autoOpenProjectEntryPoint: ProjectRequestEntryPoint;
  /** `?message=1` deep link (a search card or the home spotlight's Message) — opens the composer. */
  autoOpenMessage: boolean;
}

/** The deep-link parameters this page acts on once. */
const DEEP_LINK_PARAMS = ['book', 'project', 'message', 'src'] as const;

/**
 * Drops the deep-link parameters from the address bar once the booking flow, the project panel or
 * the message composer has actually OPENED, so a reload, or Back to this page from a later one, does not open it again.
 *
 * ⚠ Never before then: a signed-out visitor who picks Google or Microsoft in the sign-in modal
 * leaves the page, and the OAuth round trip returns them to `pathname + search` as it stood at
 * the click. The parameters must still be there for the panel or booking to open on return. The
 * native `history.replaceState` keeps Next's router in sync without a server round trip.
 */
function stripDeepLinkParams(): void {
  if (globalThis.window === undefined) return;
  const url = new URL(globalThis.location.href);
  if (!DEEP_LINK_PARAMS.some((param) => url.searchParams.has(param))) return;
  for (const param of DEEP_LINK_PARAMS) url.searchParams.delete(param);
  globalThis.history.replaceState(globalThis.history.state, '', url.toString());
}

/**
 * BAL-502 — clears the sticky marketing header (h-14/md:h-16) + the in-page StickyNav.
 * ⚠ FIX round: this offset used to be duplicated as a bare `-72px` literal in the
 * IntersectionObserver `rootMargin` below, and the paired edit that moved the sections to
 * `scroll-mt-[128px]` never updated it — the scroll-spy pill would highlight a section still
 * hidden behind the header + in-page-nav stack. Both now derive from this ONE constant so they
 * cannot drift apart again. The `md:` value stays a CSS-only literal — `rootMargin` cannot be
 * responsive, so the base (smallest-viewport) offset is the correct shared value.
 */
const SECTION_SCROLL_OFFSET_PX = 128;
const SECTION_SCROLL_MT = `scroll-mt-[${SECTION_SCROLL_OFFSET_PX}px] md:scroll-mt-[136px]`;

const SECTION_LABELS: Record<ProfileSectionKey, string> = {
  about: 'About',
  expertise: 'Expertise',
  quickstarts: 'Quick Starts',
  work: 'Work',
  reviews: 'Reviews',
};

/**
 * Top-level client orchestrator: owns scroll-spy state + the computed
 * `sections[]` (data-driven so Work disappears cleanly when absent), the
 * stubbed CTA handlers, and mounts the analytics tracker. The grid↔stack switch
 * is CSS-only at the 820px breakpoint (single source of truth); `useIsMobile(820)`
 * is used solely for the analytics `viewport` value, NOT for layout. The
 * right-column `BookingCard` is a DIRECT child of the two-column grid so its
 * `sticky` works.
 */
export function ExpertProfileClient({
  view,
  portraitUrl,
  bookingAvatarUrl,
  isLoggedIn,
  projectTaxonomies,
  productsTaxonomy,
  bookingContext,
  viewerEmailDomain,
  autoOpenBooking,
  autoOpenBookingSource,
  autoOpenProject,
  autoOpenProjectEntryPoint,
  autoOpenMessage,
}: Readonly<ExpertProfileClientProps>): React.JSX.Element {
  const isMobile = useIsMobile(820);
  const router = useRouter();
  const authModal = useAuthModal();

  const sections = useMemo<NavSection[]>(() => {
    const keys: ProfileSectionKey[] = ['about', 'expertise', 'quickstarts'];
    if (view.workHistory.length > 0) keys.push('work');
    keys.push('reviews');
    return keys.map((key) => ({ key, label: SECTION_LABELS[key] }));
  }, [view.workHistory.length]);

  const firstSection = sections[0]?.key ?? 'about';
  const [activeNav, setActiveNav] = useState<ProfileSectionKey>(firstSection);

  // ProjectRequestPanel (BAL-253/BAL-264) — opened by the `project` CTA from both
  // the BookingCard and the QuickStarts empty-state. The trigger + analytics stay
  // here (profile-specific); the panel itself is a Projects-owned reusable module.
  const [projectOpen, setProjectOpen] = useState(false);
  // The routing the panel opens on: `match` from the paused card's "Get matched", otherwise its
  // own default (Direct).
  const [projectInitialRouting, setProjectInitialRouting] = useState<ProjectRouting | undefined>(
    undefined
  );
  // Where this open came from: `'profile'` for the profile's own buttons, or the deep link's
  // source. Only the funnel events read it — an expert-bound draft is keyed by expert alone.
  const [projectEntryPoint, setProjectEntryPoint] = useState<ProjectRequestEntryPoint>('profile');

  // Suppress scroll-spy updates briefly while a programmatic smooth-scroll runs.
  const jumpingRef = useRef(false);
  const jumpTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const handleJump = useCallback((key: ProfileSectionKey) => {
    setActiveNav(key);
    jumpingRef.current = true;
    if (jumpTimer.current) clearTimeout(jumpTimer.current);
    jumpTimer.current = setTimeout(() => {
      jumpingRef.current = false;
    }, 700);
    document
      .getElementById(`section-${key}`)
      ?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }, []);

  useEffect(
    () => () => {
      if (jumpTimer.current) clearTimeout(jumpTimer.current);
    },
    []
  );

  // Deep link `/experts/{u}#section-expertise`: this route has a loading.tsx, so the browser's
  // hash scroll lands on the skeleton and the hash is spent before these anchors exist. Honour
  // it once on mount through the same jump the nav uses.
  const hashJumpFiredRef = useRef(false);
  useEffect(() => {
    if (hashJumpFiredRef.current) return;
    hashJumpFiredRef.current = true;
    const hash = globalThis.location.hash;
    const target = sections.find((s) => hash === `#section-${s.key}`);
    if (target) handleJump(target.key);
  }, [sections, handleJump]);

  // Scroll-spy: observe only the mounted section anchors.
  useEffect(() => {
    if (typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (jumpingRef.current) return;
        const visible = entries
          .filter((e) => e.isIntersecting)
          .sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top);
        const top = visible[0];
        if (!top) return;
        const key = (top.target as HTMLElement).dataset.section as ProfileSectionKey | undefined;
        if (key) setActiveNav(key);
      },
      { rootMargin: `-${SECTION_SCROLL_OFFSET_PX}px 0px -55% 0px`, threshold: 0 }
    );

    for (const section of sections) {
      const el = document.getElementById(`section-${section.key}`);
      if (el) observer.observe(el);
    }
    return () => observer.disconnect();
  }, [sections]);

  // ── BAL-400 — booking wrapper (entry points 1/2/4, D4a) ──
  const [bookingOpen, setBookingOpen] = useState(false);
  const [bookingSource, setBookingSource] = useState<BookingSource>('profile');
  const [messageOpen, setMessageOpen] = useState(false);
  const [messageSource, setMessageSource] = useState<ExpertMessageComposerSource>('profile');
  /**
   * ⚠⚠ ONE ref for BOTH surfaces, not one each. A signed-out visitor can arm more than one
   * intent before authenticating — click Book, dismiss the modal, click Request a quote, sign
   * in — and neither ref is cleared on dismiss. Two independent booleans would both still be
   * set when `router.refresh()` flips `isLoggedIn`, so BookingFlowDialog and
   * ProjectRequestPanel would open on top of each other. A single slot makes the LAST intent
   * win, which is what the visitor actually asked for, and cures the stale-after-dismiss case
   * for both at once.
   */
  const pendingOpenRef = useRef<'book' | 'project' | 'message' | null>(null);
  const autoOpenFiredRef = useRef(false);

  // Opens booking without tracking: a profile button tracks its own click (`onBook`), while a
  // `?book=1` arrival was already counted where the visitor clicked (`booking_*` events carry
  // the source).
  const openBookingFlow = useCallback(
    (openSource: BookingSource) => {
      if (!isLoggedIn) {
        pendingOpenRef.current = 'book';
        setBookingSource(openSource);
        authModal.open({ onSuccess: () => router.refresh() });
        return;
      }
      setBookingSource(openSource);
      stripDeepLinkParams();
      setBookingOpen(true);
    },
    [isLoggedIn, authModal, router]
  );

  const onBook = useCallback(() => {
    track(EXPERT_PROFILE_EVENTS.PROFILE_CTA_CLICKED, { expert_id: view.expertId, cta: 'book' });
    openBookingFlow('profile');
  }, [view.expertId, openBookingFlow]);

  // A signed-out visitor who completes auth (via the CTA's `onSuccess`) lands back here once
  // `router.refresh()` re-resolves `isLoggedIn` + `bookingContext` server-side. ONE effect for
  // both surfaces — see `pendingOpenRef`: exactly one intent is armed, so exactly one opens.
  useEffect(() => {
    if (!isLoggedIn) return;
    const pending = pendingOpenRef.current;
    if (pending === null) return;
    pendingOpenRef.current = null;
    stripDeepLinkParams();
    if (pending === 'book') setBookingOpen(true);
    else if (pending === 'message') setMessageOpen(true);
    else setProjectOpen(true);
  }, [isLoggedIn]);

  // `?book=1` deep link (entry points 2/4) — auto-opens once bookingContext (or auth) resolves.
  useEffect(() => {
    // A paused expert takes no new bookings: the deep link opens nothing, and the card's
    // alternatives are what the visitor sees.
    if (!autoOpenBooking || autoOpenFiredRef.current || !view.availableForWork) return;
    autoOpenFiredRef.current = true;
    openBookingFlow(autoOpenBookingSource);
  }, [autoOpenBooking, autoOpenBookingSource, openBookingFlow, view.availableForWork]);

  const bookingExpert = useMemo(
    () => buildBookingFlowExpert(view, bookingAvatarUrl),
    [view, bookingAvatarUrl]
  );

  const chooserContext: BookingContext = bookingContext ?? { arm: 'onboarding_required' };

  // The message composer. Auth gate first, exactly like the project panel: the action behind it
  // needs a signed-in, onboarded user, and a signed-out visitor has nothing to lose yet. The deep
  // link parameters are stripped only once the composer opens, so an OAuth round trip that
  // returns to this URL still finds `?message=1`.
  const openMessageComposer = useCallback(
    (openSource: ExpertMessageComposerSource) => {
      setMessageSource(openSource);
      if (!isLoggedIn) {
        pendingOpenRef.current = 'message';
        authModal.open({ onSuccess: () => router.refresh() });
        return;
      }
      stripDeepLinkParams();
      setMessageOpen(true);
    },
    [isLoggedIn, authModal, router]
  );

  const onMessage = useCallback(() => {
    track(EXPERT_PROFILE_EVENTS.PROFILE_CTA_CLICKED, {
      expert_id: view.expertId,
      cta: 'message',
    });
    openMessageComposer(view.availableForWork ? 'profile' : 'paused');
  }, [view.expertId, view.availableForWork, openMessageComposer]);

  // `?message=1` deep link — opens the composer once, through the same auth gate as the button.
  // Not a profile click, so no `profile_cta_clicked`; the composer's own open event carries the
  // `search` source (a search card and the home spotlight both link here).
  const autoOpenMessageFiredRef = useRef(false);
  useEffect(() => {
    if (!autoOpenMessage || autoOpenMessageFiredRef.current) return;
    autoOpenMessageFiredRef.current = true;
    openMessageComposer('search');
  }, [autoOpenMessage, openMessageComposer]);

  // `project` is wired (BAL-253): keep the profile-level CTA event, then open
  // the ProjectRequestPanel.
  //
  // ⚠⚠ AUTH GATE — every server action behind this panel (`request-`/`confirm-project-document
  // -upload`, `start-`/`get-project-brief-parse`, `submit-project-request`) is `withAuth` with
  // no `allowUnonboarded`. This page is PUBLIC, so without the gate a signed-out visitor could
  // open the panel and fill it in, and the first action — the presign, fired the moment a file
  // is attached — threw `Error: Unauthorized` (Sentry BALO-WEB-19). Gate HERE, before the panel
  // opens, not inside it: there is no draft yet at this point, so auth costs the visitor
  // nothing. A gate placed after the panel opens would have to survive `router.refresh()`.
  const openProjectPanel = useCallback(
    (routing: ProjectRouting, entryPoint: ProjectRequestEntryPoint) => {
      setProjectInitialRouting(routing);
      setProjectEntryPoint(entryPoint);
      if (!isLoggedIn) {
        pendingOpenRef.current = 'project';
        authModal.open({ onSuccess: () => router.refresh() });
        return;
      }
      stripDeepLinkParams();
      setProjectOpen(true);
    },
    [isLoggedIn, authModal, router]
  );

  // Request a quote goes to THIS expert, so it always opens on Direct — even when the saved
  // draft was last switched to Match (the draft keeps that choice; the brief is untouched).
  const onStartProject = useCallback(() => {
    track(EXPERT_PROFILE_EVENTS.PROFILE_CTA_CLICKED, { expert_id: view.expertId, cta: 'project' });
    openProjectPanel('direct', 'profile');
  }, [view.expertId, openProjectPanel]);

  // `?project=1` deep link — opens the panel once, on Direct, through the same auth gate as the
  // button. Not a profile click, so no `profile_cta_clicked`: the card click was counted on
  // search, and the panel's funnel events carry the entry point. A paused expert still gets the
  // panel: it shows the "not taking on new work" note and offers Get matched instead.
  const autoOpenProjectFiredRef = useRef(false);
  useEffect(() => {
    if (!autoOpenProject || autoOpenProjectFiredRef.current) return;
    autoOpenProjectFiredRef.current = true;
    openProjectPanel('direct', autoOpenProjectEntryPoint);
  }, [autoOpenProject, autoOpenProjectEntryPoint, openProjectPanel]);

  // The paused card's "Get matched for a project": the panel opens already on Match.
  const onGetMatched = useCallback(() => {
    track(EXPERT_PROFILE_EVENTS.PROFILE_CTA_CLICKED, {
      expert_id: view.expertId,
      cta: 'match_project',
    });
    openProjectPanel('match', 'profile');
  }, [view.expertId, openProjectPanel]);

  const analyticsSections = useMemo<ExpertProfileSection[]>(
    () => sections.map((s) => s.key),
    [sections]
  );

  return (
    <div className="bg-background min-h-screen">
      <Hero view={view} portraitUrl={portraitUrl} />
      <StickyNav sections={sections} active={activeNav} onJump={handleJump} />

      <div className="mx-auto max-w-[1120px] px-5 pb-12 md:px-8 md:pb-16">
        <div className="grid grid-cols-1 items-start gap-4 pt-5 min-[820px]:grid-cols-[minmax(0,1fr)_360px] min-[820px]:gap-7 min-[820px]:pt-7">
          {/* Left column */}
          <div className="flex flex-col gap-4">
            <section id="section-about" data-section="about" className={SECTION_SCROLL_MT}>
              <AboutSection bio={view.bio} firstName={view.firstName} />
            </section>
            <section id="section-expertise" data-section="expertise" className={SECTION_SCROLL_MT}>
              <ExpertiseSection
                competencies={view.competencies}
                certifications={view.certifications}
              />
            </section>
            <section
              id="section-quickstarts"
              data-section="quickstarts"
              className={SECTION_SCROLL_MT}
            >
              <QuickStartsSection
                packages={[]}
                firstName={view.firstName}
                onStartProject={onStartProject}
              />
            </section>
            {view.workHistory.length > 0 && (
              <section id="section-work" data-section="work" className={SECTION_SCROLL_MT}>
                <WorkSection workHistory={view.workHistory} firstName={view.firstName} />
              </section>
            )}
            <section id="section-reviews" data-section="reviews" className={SECTION_SCROLL_MT}>
              <ReviewsSection
                expertId={view.expertId}
                firstName={view.firstName}
                ratingAverage={view.ratingAverage}
                ratingCount={view.ratingCount}
                reviews={view.reviews}
              />
            </section>
          </div>

          {/* Right column — DIRECT grid child (sticky context). */}
          <BookingCard
            expertId={view.expertId}
            rate={view.rate}
            availableForWork={view.availableForWork}
            bookable={view.bookable}
            firstName={view.firstName}
            verticalName={view.vertical.name}
            similarExpertsHref={bookingExpert.similarExpertsHref}
            onBook={onBook}
            onStartProject={onStartProject}
            onGetMatched={onGetMatched}
            onMessage={onMessage}
          />
        </div>
      </div>

      <ProjectRequestPanel
        open={projectOpen}
        onClose={() => setProjectOpen(false)}
        entryPoint={projectEntryPoint}
        expertProfileId={view.expertId}
        expert={{
          name: view.name,
          firstName: view.firstName,
          initials: view.initials,
          avatarKey: view.avatarKey,
          headline: view.headline,
          availableForWork: view.availableForWork,
        }}
        projectTaxonomies={projectTaxonomies}
        initialRouting={projectInitialRouting}
      />

      <BookingFlowDialog
        open={bookingOpen}
        onClose={() => setBookingOpen(false)}
        expert={bookingExpert}
        source={bookingSource}
        entry={{ mode: 'chooser', context: chooserContext }}
        viewerEmailDomain={viewerEmailDomain}
        onMessage={() => {
          setBookingOpen(false);
          openMessageComposer('profile');
        }}
        productsTaxonomy={productsTaxonomy}
      />

      <MessageComposerDialog
        open={messageOpen}
        onClose={() => setMessageOpen(false)}
        source={messageSource}
        bookable={view.bookable}
        expert={{
          expertProfileId: view.expertId,
          firstName: view.firstName,
          headline: view.headline,
          agencyName: view.agency?.name ?? null,
          avatarUrl: bookingAvatarUrl,
          initials: view.initials,
        }}
      />

      <ExpertProfileAnalytics
        expertId={view.expertId}
        agencyId={view.agencyId}
        viewport={isMobile ? 'mobile' : 'desktop'}
        isLoggedIn={isLoggedIn}
        sections={analyticsSections}
      />
    </div>
  );
}
