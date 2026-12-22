import 'server-only';

import { cache } from 'react';
import {
  actionItemsRepository,
  caseEngagementsRepository,
  engagementsRepository,
  companiesRepository,
  creditSessionsRepository,
  expertsRepository,
  meetingContextsRepository,
  meetingFilesRepository,
  meetingPresenceRepository,
  meetingRecordingsRepository,
  projectRequestsRepository,
  requestExpertRelationshipsRepository,
  reviewsRepository,
  transcriptArtifactsRepository,
  transcriptsRepository,
  type CaseEngagementRow,
  type Meeting,
} from '@balo/db';
import type { RecapContextType, RecapLens } from '@balo/analytics/events';
import { CASE_INACTIVITY_DAYS } from '@balo/shared/engagements';
import { formatLongUtc } from '@/lib/format/utc-date';
import { log } from '@/lib/logging';
import { fetchSessionMoneyBlock } from '@/lib/api/session-money-block';
import { mayToggleCaseActionItems } from '@/lib/cases/may-toggle-case-action-items';
import type { EndOfCallRatingView } from '@/lib/meetings/end-of-call-view-types';
import { readRatingCard } from '@/lib/reviews/read-rating-card';
import { counterpartyAgencySource } from '@/lib/meetings/expert-counterparty';
import { durationMinutesOf } from '@/lib/meetings/meeting-duration';
import { resolveRecapAccess, type RecapAccess } from '@/lib/meetings/resolve-recap-access';
import type {
  RecapHeaderView,
  RecapResolveView,
  RecapStatusView,
  RecapView,
} from '@/lib/meetings/recap-view-types';
import {
  deriveConsultationOrdinal,
  formatOrdinalLine,
} from '@/lib/meetings/derive-consultation-ordinal';
import {
  resolveCounterparty,
  resolveRequesterLabel,
  type CounterpartyLabels,
} from './resolve-counterparty';
import {
  contextIsCase,
  contextIsEngagementGrain,
  resolveCaseHref,
  resolveEyebrow,
} from './resolve-eyebrow';
import {
  resolveArtifacts,
  resolveMoneyView,
  resolveNotHeld,
  resolveRecapState,
  type TranscriptStatusLike,
} from './resolve-recap-state';
import { countOpenActionItems, mapRecapActionItems } from './map-recap-action-items';
import { mapRecapFiles } from './map-recap-files';
import { mapRecapRecordings } from './map-recap-recordings';

/**
 * BAL-388 — the recap's SINGLE loader. Assembles seven already-shipped primitives (meeting +
 * context seam, transcript artefacts, action items, meeting files, meeting recordings (BAL-440),
 * credit-session money block, and — on a `missed_call` meeting only — meeting presence) into ONE
 * lens-aware payload.
 *
 * ⚠ BAL-440 — `recordings` rides THIS SAME gate. `mapRecapRecordings` mints the poster URL
 * downstream of `resolveRecapAccess`, so there is no second authorization decision anywhere on
 * this read path; the on-demand playback mint (`getMeetingRecordingPlaybackAction`) re-runs the
 * identical `authorizeMeetingFileAccess` gate at click time.
 *
 * ⚠ `cache()`-WRAPPED so `generateMetadata` and the page body share ONE set of reads per
 * render (React dedupes within a single server request) — the precedent is
 * `engagements/[id]/page.tsx`. `generateMetadata` re-runs the FULL gate through this loader
 * before specialising the title, because Next streams the document title even when the body
 * `notFound()`s.
 *
 * ⚠ EVERY READ GOES THROUGH A REPOSITORY. No raw query lives here.
 *
 * ⚠⚠ EVERY COUNTERPARTY READ IS COLUMN-PROJECTED AT THE REPOSITORY, NOT NARROWED HERE.
 * `companiesRepository.findNameById` (id/name) and `expertsRepository.findDisplayProfileById`
 * (six display columns) exist precisely so this loader CANNOT hold `users.email`,
 * `users.workosId` or `expert_profiles.rate_cents` in the first place. THE COUNTERPARTY HALF
 * OF THAT RULE — and the reasoning behind it — NOW LIVES IN `./resolve-counterparty.ts`, which
 * BAL-389 hoisted out of this file so the end-of-call screen shares one definition rather than
 * re-deriving the same four reads. Read that module's docblock before touching either surface.
 * Uploader names come from `findNamesByIds`, the same posture. THE MONEY ROW IS THE SAME RULE:
 * `creditSessionsRepository.findIdByMeetingId` projects to `id` alone, so `balo_fee_bps` (the
 * literal margin), `expert_rate_minor_per_minute`, `expert_accrued_minor` and
 * `stripe_payment_intent_id` are structurally absent here — the figures the client is allowed
 * to see arrive already fee-concealed from the api money block. Concealment is enforced by what
 * the ROWS can hold, not by remembering to omit things downstream.
 *
 * ⚠ NO MEETING ROW CROSSES TO THE CLIENT. `listMeetingsForContext` returns full `Meeting`
 * rows including `dailyRoomName` and `joinUrl`; they are narrowed to five fields and reduced
 * to two NUMBERS by `deriveConsultationOrdinal` before anything is composed.
 *
 * ⚠ PRESENCE IS THE SAME RULE: `factsByMeetingIds` projects no identity column, and its facts
 * are reduced to ONE boolean in {@link readClientSideEverPresent} before anything is composed.
 */

/**
 * How long after a meeting ends a transcript may still legitimately be missing. Inside this
 * window the artefact sections render PROCESSING; outside it they render ABSENT.
 *
 * ⚠ A CONSTANT, NOT CONFIG. `platform_config` is not on `main` (its PR is unmerged), so a
 * typed constant is what configurable means today.
 */
const PIPELINE_GRACE_MS = 30 * 60 * 1000;

/** Humane fallback titles for contexts whose own title has no cheap single read. */
const FALLBACK_TITLE: Record<RecapContextType, string> = {
  case: 'Consultation',
  project_discovery: 'Discovery call',
  project_kickoff: 'Project kickoff',
  project_call: 'Call',
  package_session: 'Package session',
  retainer_checkin: 'Retainer check-in',
  request_interaction: 'Intro call',
};

/**
 * §R1 status chip. ⚠ CASE STATE WINS OVER MEETING STATE — a resolved case's recap should read
 * as resolved, not as completed. The chip NEVER names who was absent; that is R11's body
 * copy's job, once.
 *
 * ⚠⚠ ONLY A TERMINAL MEETING REACHES THIS. `loadRecap` returns `null` (→ one `notFound()`)
 * for `scheduled` / `waiting_for_participants` / `in_progress`, so there is deliberately NO
 * pre-`ended` arm here: a recap of a meeting that has not happened yet is not a recap. See
 * the guard in `loadRecap`, which is where the decision lives and where its test pins it.
 */
function resolveStatus(
  meeting: Meeting,
  caseRow: CaseEngagementRow | undefined,
  artifactsProcessing: boolean
): RecapStatusView {
  if (caseRow?.closedAt != null) {
    return caseRow.closeReason === 'auto_inactive'
      ? { label: 'Closed — inactive', tone: 'neutral', icon: 'ban' }
      : { label: 'Resolved', tone: 'success', icon: 'circle-check' };
  }
  if (meeting.status === 'cancelled') {
    return { label: 'Cancelled', tone: 'neutral', icon: 'ban' };
  }
  if (
    meeting.outcome === 'no_show_client' ||
    meeting.outcome === 'missed_call' ||
    meeting.outcome === 'venue_unavailable'
  ) {
    return { label: "Didn't take place", tone: 'neutral', icon: 'ban' };
  }
  if (artifactsProcessing) {
    return { label: 'Wrapping up', tone: 'warning', icon: 'clock' };
  }
  return { label: 'Completed', tone: 'success', icon: 'check' };
}

/** §R1 closed-case note. `null` while the case is open, or on a non-case context. */
function resolveClosedNote(caseRow: CaseEngagementRow | undefined): string | null {
  const closedAt = caseRow?.closedAt;
  if (closedAt == null) return null;
  if (caseRow?.closeReason === 'auto_inactive') {
    return `Closed automatically after ${CASE_INACTIVITY_DAYS} days with no consultations, bookings or messages. Everything stays available.`;
  }
  return 'Resolved on ' + formatLongUtc(closedAt) + '. Everything here stays available.';
}

/** The subject title, per the §R1 context table. */
async function resolveTitle(
  contextType: RecapContextType,
  contextId: string,
  caseRow: CaseEngagementRow | undefined
): Promise<string> {
  if (contextType === 'case') {
    return caseRow?.title ?? FALLBACK_TITLE.case;
  }
  if (contextType === 'project_discovery') {
    const request = await projectRequestsRepository.findById(contextId);
    return request?.title ?? FALLBACK_TITLE.project_discovery;
  }
  if (contextType === 'request_interaction') {
    // A history read: a past call on a handed-over track keeps its request's title. The recap
    // access gate has already admitted the viewer.
    const relationship = await requestExpertRelationshipsRepository.findRetainedById(contextId);
    if (relationship === undefined) return FALLBACK_TITLE.request_interaction;
    const request = await projectRequestsRepository.findById(relationship.projectRequestId);
    return request?.title ?? FALLBACK_TITLE.request_interaction;
  }
  // The three remaining ENGAGEMENT-grain contexts derive their title from a project graph this
  // page never otherwise loads. A humane label is stated instead of a second hydrate; none of
  // those context types has a live producer today.
  return FALLBACK_TITLE[contextType];
}

/**
 * §R4 / §R9 — which shape the resolve prompt takes, who asked, and (once the case is closed)
 * the IN-PLACE success state. CLIENT LENS ONLY.
 *
 * ⚠⚠ `resolved` IS NOT THE ABSENCE OF A PROMPT. A card that simply unmounts after the one
 * irreversible action on the page leaves the milestone unconfirmed and the rail jumping; the
 * dialog has just promised a review link and nothing would corroborate it. So a CLOSED case
 * keeps its rail slot and states the outcome, driven off `closed_at`.
 *
 * ⚠ `reviewLinkSent` / `reviewWillBeAsked` ARE HONEST, NOT DECORATIVE. `resolveReviewAsk`
 * SKIPS the token when this reviewer already rated this expert on this engagement, and an
 * `auto_inactive` close mints none at all — so both the dialog fact and the success line are
 * keyed on the same read rather than promising an email that will not come.
 *
 * ⚠⚠ `rating` IS GATED THE SAME WAY FOR **BOTH** CLOSE REASONS. The case-surface
 * `resolve-case.ts` closes a `resolved` case with no check that a consultation ever happened
 * (its button is offered on any open case — `canClose: isOpen` in `load-case.ts`). `readRatingCard` is called with `requireHeldConsultation: true`
 * on both branches of `closedAt != null`, reusing the sweep's own "consulted" check rather
 * than writing a second one.
 */
async function resolveResolveView(
  contextId: string,
  caseRow: CaseEngagementRow | undefined,
  isCase: boolean,
  labels: CounterpartyLabels,
  alreadyReviewed: boolean,
  rating: EndOfCallRatingView | null
): Promise<RecapResolveView> {
  const base = {
    engagementId: contextId,
    expertShortName: labels.expertShortName,
    reviewWillBeAsked: !alreadyReviewed,
    resolved: null,
  };
  if (!isCase || caseRow === undefined) {
    return { ...base, variant: 'none', requesterLabel: null };
  }
  if (caseRow.closedAt != null) {
    return {
      ...base,
      variant: 'none',
      requesterLabel: null,
      resolved: {
        // `rating` is read with `requireHeldConsultation: true`, so `null` also covers a
        // held consultation whose read degraded — either way it only hides the sentence.
        reviewLinkSent:
          caseRow.closeReason !== 'auto_inactive' && !alreadyReviewed && rating !== null,
        rating,
      },
    };
  }
  const requestedBy = caseRow.resolutionRequestedByUserId;
  if (caseRow.resolutionRequestedAt == null || requestedBy == null) {
    // ⚠ R4 AND R9 ARE MUTUALLY EXCLUSIVE. The page asks the resolve question exactly once, in
    // exactly one place: the banner when the expert asked, the quieter rail card otherwise.
    return { ...base, variant: 'offered', requesterLabel: null };
  }
  return {
    ...base,
    variant: 'requested',
    requesterLabel: await resolveRequesterLabel(
      requestedBy,
      labels.agencyLabel,
      labels.expertShortName
    ),
  };
}

/** Read the summary + cleaned-transcript artefacts for a transcript, or two nulls. */
async function readArtifactContents(
  transcriptId: string | undefined
): Promise<{ summary: string | null; transcript: string | null }> {
  if (transcriptId === undefined) {
    return { summary: null, transcript: null };
  }
  const [summary, cleaned] = await Promise.all([
    transcriptArtifactsRepository.findByTranscriptAndKind(transcriptId, 'summary'),
    transcriptArtifactsRepository.findByTranscriptAndKind(transcriptId, 'cleaned'),
  ]);
  return { summary: summary?.content ?? null, transcript: cleaned?.content ?? null };
}

/**
 * Fetch the fee-concealed money block for a session. NEVER throws — a failure is the
 * fragment's OWN muted fallback (`null`), never a second error state on the page.
 */
async function readMoneyBlock(
  sessionId: string,
  meetingId: string,
  userId: string
): Promise<Awaited<ReturnType<typeof fetchSessionMoneyBlock>>> {
  try {
    return await fetchSessionMoneyBlock(sessionId);
  } catch (error) {
    log.error('Recap money block fetch failed', {
      meetingId,
      userId,
      sessionId,
      error: error instanceof Error ? error.message : String(error),
      stack: error instanceof Error ? error.stack : undefined,
    });
    return null;
  }
}

/**
 * Has THIS client already rated THIS expert on THIS case? One indexed read, and it is what keeps
 * two pieces of copy true: the dialog's "we'll send you a short review link" and the post-resolve
 * confirmation. `resolveReviewAsk` skips the token in exactly this case, so promising the email
 * regardless would be a promise the platform does not keep. `undefined` for any other viewer.
 */
async function readExistingReview(input: {
  isCase: boolean;
  lens: RecapLens;
  engagementId: string;
  userId: string;
  expertProfileId: string | null;
}): Promise<Awaited<ReturnType<typeof reviewsRepository.findLive>> | undefined> {
  if (!input.isCase || input.lens !== 'client' || input.expertProfileId === null) {
    return undefined;
  }
  return reviewsRepository.findLive(input.engagementId, input.userId, input.expertProfileId);
}

/** The client's rating card on a CLOSED case only — the expert arm carries no `resolve`. */
async function readClosedCaseRating(input: {
  isCase: boolean;
  lens: RecapLens;
  closedAt: Date | null | undefined;
  engagementId: string;
  userId: string;
  now: Date;
}): ReturnType<typeof readRatingCard> {
  if (
    input.lens !== 'client' ||
    !input.isCase ||
    input.closedAt === null ||
    input.closedAt === undefined
  ) {
    return null;
  }
  return readRatingCard({
    engagementId: input.engagementId,
    viewerUserId: input.userId,
    requireHeldConsultation: true,
    now: input.now,
  });
}

/**
 * `'case'` when the done checkbox is live on this recap: a case context, still OPEN, with items,
 * and the viewer holds `mayToggleCaseActionItems`. Those cheap terms are checked first, so no
 * other recap resolves a capability read.
 */
async function resolveRecapToggleGrain(input: {
  isCase: boolean;
  closedAt: Date | null | undefined;
  itemCount: number;
  userId: string;
  lens: RecapLens;
  engagementId: string;
  companyId: string;
}): Promise<'case' | null> {
  if (!input.isCase || input.closedAt !== null || input.itemCount === 0) {
    return null;
  }
  const allowed = await mayToggleCaseActionItems(
    { id: input.userId },
    { lens: input.lens, engagementId: input.engagementId, companyId: input.companyId }
  );
  return allowed ? 'case' : null;
}

/**
 * Did anybody on the client side EVER join this meeting? `summarisePresence`'s
 * `clientSideEverPresent`, from the presence rows — the only reliable record. `missed_call` means
 * only that the delivering expert never joined, and a credit session is no proxy either way: it
 * opens when the call page mints a join grant (before any Daily connection), and a client-side
 * guest is present without one.
 *
 * Presence can only change the copy on a `missed_call` (the not-held body and the money line), so
 * every other outcome is `null` without a read. NOT gated on context type — every context renders
 * the not-held panel — nor on a credit session existing.
 *
 * NEVER throws. A failed read is `null` — UNKNOWN, never "absent" — so the page keeps the copy
 * that names the expert rather than telling a client who waited that nobody turned up. The
 * meeting id comes from the already-authorised access gate (`meeting_presence` has no RLS).
 */
async function readClientSideEverPresent(
  meeting: Pick<Meeting, 'id' | 'outcome'>,
  userId: string
): Promise<boolean | null> {
  if (meeting.outcome !== 'missed_call') {
    return null;
  }
  try {
    const facts = await meetingPresenceRepository.factsByMeetingIds([meeting.id]);
    return facts.get(meeting.id)?.clientSideEverPresent ?? null;
  } catch (error) {
    log.error('Recap presence read failed', {
      meetingId: meeting.id,
      userId,
      error: error instanceof Error ? error.message : String(error),
      stack: error instanceof Error ? error.stack : undefined,
    });
    return null;
  }
}

/**
 * Whether a meeting has a recap at all: it must be terminal (`ended` or `cancelled`; see the guard
 * in {@link loadRecap}), and an unanswered Call now ring (`no_answer`) has none either — it was
 * never a consultation, so it answers the same `null` ⇒ `notFound()` as a missing meeting.
 */
function hasRecap(meeting: Pick<Meeting, 'status' | 'outcome'>): boolean {
  if (meeting.status !== 'ended' && meeting.status !== 'cancelled') {
    return false;
  }
  return meeting.outcome !== 'no_answer';
}

/**
 * Load the whole recap, or `null`.
 *
 * ⚠ ONE `null` FOR EVERY DENIAL — missing, soft-deleted, unauthorised, declined, ADMIN-ONLY
 * and ambiguous. The caller answers ONE `notFound()` with one copy, so the page never
 * confirms a meeting exists to somebody who may not read it.
 */
export const loadRecap = cache(
  async (meetingId: string, userId: string, now: Date = new Date()): Promise<RecapView | null> => {
    const access: RecapAccess | null = await resolveRecapAccess(meetingId, userId);
    if (access === null) {
      return null;
    }

    const { meeting, subject, companyId, expertProfileId, lens } = access;

    // ⚠⚠ A MEETING THAT HAS NOT HAPPENED HAS NO RECAP, AND THE ANSWER IS `null`.
    // The read gate deliberately does NOT discharge lifecycle, so a participant can reach this
    // URL while the meeting is still `scheduled` / `waiting_for_participants` / `in_progress`.
    // Rendering the shell then states FOUR falsehoods at once: a green "Completed" chip over a
    // FUTURE date, "no consultation charge for this one", "this call was not written up", and a
    // resolve offer for a consultation nobody has had. A "Scheduled" chip would fix exactly one
    // of the four; the other three are absences this page has no honest copy for, and there is
    // no upcoming-meeting surface to redirect to (BAL-134 / BAL-421 own that). So the recap
    // simply does not exist yet, and it collapses into the SAME single `null` ⇒ `notFound()`
    // every other denial uses. Nothing links here before then: `recap.ready` publishes only
    // after the transcript pipeline runs. `cancelled` DOES render, as the R11 not-held panel.
    if (!hasRecap(meeting)) {
      return null;
    }

    const contextType: RecapContextType = subject.contextType;
    const isCase = contextIsCase(contextType);
    const isEngagementGrain = contextIsEngagementGrain(contextType);

    const [
      files,
      recordingRows,
      actionItems,
      transcript,
      session,
      company,
      profile,
      caseRow,
      pinRow,
      siblings,
      existingReview,
      clientSideEverPresent,
    ] = await Promise.all([
      meetingFilesRepository.listByMeeting(meetingId),
      meetingRecordingsRepository.listByMeeting(meetingId),
      actionItemsRepository.listByMeeting(meetingId),
      transcriptsRepository.findByMeetingId(meetingId),
      isCase ? creditSessionsRepository.findIdByMeetingId(meetingId) : Promise.resolve(undefined),
      companiesRepository.findNameById(companyId),
      expertProfileId === null
        ? Promise.resolve(undefined)
        : expertsRepository.findDisplayProfileById(expertProfileId),
      isCase
        ? caseEngagementsRepository.findByEngagementId(subject.contextId)
        : Promise.resolve(undefined),
      isEngagementGrain && !isCase
        ? engagementsRepository.findById(subject.contextId)
        : Promise.resolve(undefined),
      isCase
        ? meetingContextsRepository.listMeetingsForContext('case', subject.contextId)
        : Promise.resolve<Meeting[]>([]),
      readExistingReview({
        isCase,
        lens,
        engagementId: subject.contextId,
        userId,
        expertProfileId,
      }),
      readClientSideEverPresent(meeting, userId),
    ]);

    const clientCompanyName = company?.name ?? 'the client';
    const alreadyReviewed = existingReview !== undefined;

    // ⚠ THE SIBLING SET IS NARROWED **HERE**, not downstream: `dailyRoomName` and `joinUrl`
    // never leave this function, and the derivation returns two numbers. A `no_answer` sibling is
    // dropped, as the case page drops it, so both number the consultations identically.
    const { ordinal } = deriveConsultationOrdinal(
      siblings
        .filter((row) => row.outcome !== 'no_answer')
        .map((row) => ({
          id: row.id,
          scheduledStart: row.scheduledStart,
          startedAt: row.startedAt,
          status: row.status,
          outcome: row.outcome,
        })),
      meetingId
    );

    // Independent reads, run together — no waterfall.
    const [title, artifactContents, fileRows, recordings, labels, moneyBlock, rating, toggleGrain] =
      await Promise.all([
        resolveTitle(contextType, subject.contextId, caseRow),
        readArtifactContents(transcript?.id),
        mapRecapFiles(files, userId),
        mapRecapRecordings(recordingRows, meeting.endedAt, now),
        resolveCounterparty(
          lens,
          profile,
          clientCompanyName,
          isCase ? formatOrdinalLine(ordinal) : null,
          counterpartyAgencySource(isEngagementGrain, caseRow ?? pinRow)
        ),
        session === undefined
          ? Promise.resolve(null)
          : readMoneyBlock(session.id, meetingId, userId),
        readClosedCaseRating({
          isCase,
          lens,
          closedAt: caseRow?.closedAt,
          engagementId: subject.contextId,
          userId,
          now,
        }),
        resolveRecapToggleGrain({
          isCase,
          closedAt: caseRow?.closedAt,
          itemCount: actionItems.length,
          userId,
          lens,
          engagementId: subject.contextId,
          companyId,
        }),
      ]);

    const artifacts = resolveArtifacts({
      transcriptStatus: (transcript?.status ?? null) as TranscriptStatusLike | null,
      summaryContent: artifactContents.summary,
      transcriptContent: artifactContents.transcript,
      awaitingPipeline:
        meeting.endedAt !== null && now.getTime() - meeting.endedAt.getTime() < PIPELINE_GRACE_MS,
    });

    const notHeld = resolveNotHeld({
      status: meeting.status,
      outcome: meeting.outcome,
      lens,
      expertPersonLabel: labels.expertPersonLabel,
      clientCompanyName,
      clientSideEverPresent,
    });

    const durationMinutes = durationMinutesOf(meeting);

    // ⚠ RULE M — keyed on the PRESENCE of a `credit_sessions` row, never on a duration and
    // never on a policy. Non-case contexts carry no per-meeting money at all.
    const money = isCase
      ? resolveMoneyView({
          hasSession: session !== undefined,
          block: moneyBlock,
          elapsedMinutes: durationMinutes ?? 0,
          clientSideEverPresent,
        })
      : null;

    const header: RecapHeaderView = {
      eyebrow: resolveEyebrow(contextType),
      // BAL-421 — the recap's back link to its case. See `resolveCaseHref` for why only a
      // `case` context yields one, and why it carries no `?from` param.
      caseHref: resolveCaseHref(isCase, subject.contextId),
      title,
      status: resolveStatus(meeting, caseRow, artifacts.summary.state === 'processing'),
      closedNote: resolveClosedNote(caseRow),
      occurredAtIso: (meeting.startedAt ?? meeting.scheduledStart).toISOString(),
      durationMinutes,
      openActionItemCount: countOpenActionItems(actionItems),
      totalActionItemCount: actionItems.length,
    };

    const panel = isEngagementGrain
      ? mapRecapActionItems({
          engagementId: subject.contextId,
          actionItems,
          lens,
          clientCompanyName,
          expertPartyShort: labels.expertPartyShort,
          // Add / assign / edit / remove gate through the project-only
          // `gateEngagementParticipant`, so they stay off here; and the add row would write a
          // `meeting_id = NULL` item this MEETING-scoped list never shows. See
          // `mapRecapActionItems`. Only the done checkbox is live, on an open case.
          canWrite: false,
          toggleGrain,
          now,
        })
      : null;

    const base = {
      meetingId,
      contextType,
      state: resolveRecapState({ notHeld, artifacts }),
      header,
      money,
      artifacts,
      actionItems: panel,
      party: labels.party,
      files: fileRows,
      recordings,
      notHeld,
    };

    // ⚠⚠ THE LENS IS A DISCRIMINANT. The expert arm is CONSTRUCTED WITHOUT a `resolve` field,
    // so there is no optional property for a bug to populate — and `expert-recap.tsx` never
    // references the banner or the wrap-up card. Structural, not conditional.
    if (lens === 'expert') {
      return { ...base, lens: 'expert' };
    }
    return {
      ...base,
      lens: 'client',
      resolve: await resolveResolveView(
        subject.contextId,
        caseRow,
        isCase,
        labels,
        alreadyReviewed,
        rating
      ),
    };
  }
);
