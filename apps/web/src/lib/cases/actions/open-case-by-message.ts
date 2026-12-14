'use server';

import 'server-only';

import {
  caseEngagementsRepository,
  companiesRepository,
  conversationsRepository,
  expertsRepository,
  isUniqueViolation,
  partyMembershipsRepository,
} from '@balo/db';
import { expertHasSignedInToNewBalo } from '@balo/shared/experts';
import { requireOnboardedUser, type SessionUser } from '@/lib/auth/session';
import { isImpersonatedSession } from '@/lib/auth/impersonation';
import { CAPABILITIES } from '@/lib/authz';
import { CASE_MESSAGING_SERVER_EVENTS, trackServerAndFlush } from '@/lib/analytics/server';
import { deriveBookingIdempotencyKey } from '@/lib/booking/booking-idempotency';
import { enforceCaseCreateRateLimit } from '@/lib/booking/case-create-rate-limit';
import { sanitizeCaseDescription } from '@/lib/booking/sanitize-case-description';
import { errorMessage, log } from '@/lib/logging';
import { publishNotificationEvent } from '@/lib/notifications/publish';
import { checkSharedRateLimit } from '@/lib/rate-limit/shared-counter';
import { sanitizeProjectHtml } from '@/lib/sanitize/project-html';
import { plainMessageToHtml } from '@/lib/sanitize/plain-message-html';
import { htmlToPlainText } from '@/components/balo/rich-text/plain-text';
import {
  OPEN_CASE_MESSAGE_MAX,
  OPEN_CASE_MESSAGE_MIN,
  openCaseByMessageSchema,
  type OpenCaseByMessageFailureCode,
  type OpenCaseByMessageInput,
  type OpenCaseByMessageResult,
} from '../open-case-by-message-schema';

/** The expert-facing email and in-app preview: at most this many characters. */
const PREVIEW_MAX = 160;

function fail(code: OpenCaseByMessageFailureCode): OpenCaseByMessageResult {
  return { ok: false, code };
}

function fullName(first: string | null, last: string | null, fallback: string): string {
  return [first, last].filter(Boolean).join(' ').trim() || fallback;
}

/** Plain text cut to {@link PREVIEW_MAX} characters, with an ellipsis when it was longer. */
function previewOf(plainText: string): string {
  if (plainText.length <= PREVIEW_MAX) return plainText;
  return `${plainText.slice(0, PREVIEW_MAX - 3)}…`;
}

type CompanyChoice =
  | { ok: true; companyId: string }
  | { ok: false; code: 'no_company' | 'company_selection_required' };

/**
 * The company the message is sent for: one where the sender holds `participate`. Prefers the
 * session's active company when eligible, else the only eligible one.
 */
async function chooseCompany(user: SessionUser): Promise<CompanyChoice> {
  const eligible = await partyMembershipsRepository.listCapabilityEligibleCompanies(
    user.id,
    CAPABILITIES.PARTICIPATE
  );
  if (eligible.some((company) => company.id === user.companyId)) {
    return { ok: true, companyId: user.companyId };
  }
  const [only] = eligible;
  if (only === undefined) return { ok: false, code: 'no_company' };
  if (eligible.length > 1) return { ok: false, code: 'company_selection_required' };
  return { ok: true, companyId: only.id };
}

interface SanitizedMessage {
  html: string;
  plainText: string;
  descriptionHtml: string;
}

/** Plain text → escaped HTML → sanitiser, then the length bounds on the text that survives. */
function sanitizeMessage(message: string): SanitizedMessage | null {
  const html = sanitizeProjectHtml(plainMessageToHtml(message));
  const plainText = htmlToPlainText(html);
  if (plainText.length < OPEN_CASE_MESSAGE_MIN || plainText.length > OPEN_CASE_MESSAGE_MAX) {
    return null;
  }
  const description = sanitizeCaseDescription(plainMessageToHtml(message));
  if (!description.ok) return null;
  return { html, plainText, descriptionHtml: description.html };
}

/**
 * A retry that raced its own first submit: the idempotency key already names a case. It is a
 * replay only when that case belongs to a company the sender can still act for and names this
 * expert; anything else is not ours to hand back.
 */
async function resolveReplay(
  user: SessionUser,
  key: string,
  expertProfileId: string
): Promise<OpenCaseByMessageResult | null> {
  const existing = await caseEngagementsRepository.findByBookingIdempotencyKey(key);
  if (existing === undefined) return null;
  const eligible = await partyMembershipsRepository.listCapabilityEligibleCompanies(
    user.id,
    CAPABILITIES.PARTICIPATE
  );
  const sameCompany = eligible.some((company) => company.id === existing.companyId);
  if (!sameCompany || existing.expertProfileId !== expertProfileId) return null;
  const target = await expertsRepository.findMessageTarget(expertProfileId);
  return { ok: true, engagementId: existing.id, bookable: target?.bookable ?? false };
}

type MessageTarget = NonNullable<Awaited<ReturnType<typeof expertsRepository.findMessageTarget>>>;
type CompanyRow = Awaited<ReturnType<typeof companiesRepository.findSummariesByIds>>[number];

type Parties =
  | { ok: true; target: MessageTarget; companyRow: CompanyRow }
  | { ok: false; code: 'expert_unavailable' | 'cannot_message_self' | 'failed' };

/** The expert being messaged and the company's name, read together; refuses a missing party. */
async function loadParties(
  userId: string,
  companyId: string,
  expertProfileId: string
): Promise<Parties> {
  const [target, [companyRow]] = await Promise.all([
    expertsRepository.findMessageTarget(expertProfileId),
    companiesRepository.findSummariesByIds([companyId]),
  ]);
  if (target === null) return { ok: false, code: 'expert_unavailable' };
  if (companyRow === undefined) return { ok: false, code: 'failed' };
  if (target.userId === userId) return { ok: false, code: 'cannot_message_self' };
  return { ok: true, target, companyRow };
}

/**
 * The two budgets a new case spends: the sender's own case-creation cap (which fails closed when
 * it cannot be read, so a limiter outage cannot open unlimited cases) and the company's daily
 * message bucket. Returns the refusal, or null when both allow.
 */
async function checkOpenLimits(
  userId: string,
  companyId: string
): Promise<'rate_limited' | 'failed' | null> {
  const userLimit = await enforceCaseCreateRateLimit(userId);
  if (!userLimit.ok) return userLimit.code === 'rate_limited' ? 'rate_limited' : 'failed';

  const limit = await checkSharedRateLimit('case-message-open', { id: companyId });
  if (!limit.allowed) {
    log.warn('Open case by message rate-limited', { userId, companyId });
    return 'rate_limited';
  }
  return null;
}

/**
 * Everything that happens after the case and its first message have committed. Nothing here may
 * fail the result: the case exists, and a retry would only replay it.
 */
async function afterCommit(args: {
  user: SessionUser;
  clientName: string;
  clientCompanyName: string | null;
  companyId: string;
  expertProfileId: string;
  expertName: string;
  expertAgencyName: string | null;
  expertSignedIn: boolean;
  expertHasCalendar: boolean;
  engagementId: string;
  conversationId: string;
  messageCreatedAt: Date;
  caseTitle: string;
  plainText: string;
}): Promise<void> {
  const { user, engagementId, companyId, expertProfileId } = args;
  try {
    await conversationsRepository.markThreadRead({
      conversationId: args.conversationId,
      userId: user.id,
      at: args.messageCreatedAt,
    });
  } catch (error) {
    log.warn('Failed to advance read watermark after opening a case by message', {
      engagementId,
      userId: user.id,
      error: errorMessage(error),
    });
  }

  try {
    await publishNotificationEvent('case.opened_by_message', {
      correlationId: engagementId,
      engagementId,
      expertProfileId,
      companyId,
      clientUserId: user.id,
      clientName: args.clientName,
      clientCompanyName: args.clientCompanyName,
      expertName: args.expertName,
      expertAgencyName: args.expertAgencyName,
      caseTitle: args.caseTitle,
      messagePreview: previewOf(args.plainText),
      expertSignedIn: args.expertSignedIn,
      expertHasCalendar: args.expertHasCalendar,
    });
  } catch (error) {
    log.warn('Failed to publish case.opened_by_message after opening a case by message', {
      engagementId,
      error: errorMessage(error),
    });
  }

  try {
    trackServerAndFlush(CASE_MESSAGING_SERVER_EVENTS.CASE_OPENED_BY_MESSAGE, {
      expert_id: expertProfileId,
      company_id: companyId,
      expert_signed_in: args.expertSignedIn,
      engagement_id: engagementId,
      distinct_id: user.id,
    });
  } catch (error) {
    log.warn('Failed to track the open after opening a case by message', {
      engagementId,
      error: errorMessage(error),
    });
  }

  log.info('Case opened by message', { engagementId, companyId, expertProfileId });
}

/**
 * BAL-705 — a client messages an expert; the first message opens a case. One transaction writes
 * the case (no meeting, no credit hold), its thread and the message, then exactly one domain
 * event, `case.opened_by_message`, goes out after the commit.
 *
 * ⚠ DOES NOT CALL `postCaseMessageAction` or publish `conversation.message_posted`: the expert
 * gets one email for this first message, not two. Later replies take the ordinary path.
 *
 * ⚠ AUTHORIZATION is the membership axis: the sender must hold `participate` on the company the
 * case is opened for. The expert needs only a public profile, so a paused expert can be messaged.
 */
export async function openCaseByMessageAction(
  input: OpenCaseByMessageInput
): Promise<OpenCaseByMessageResult> {
  let user: SessionUser;
  try {
    user = await requireOnboardedUser();
  } catch {
    return fail('onboarding_required');
  }

  const parsed = openCaseByMessageSchema.safeParse(input);
  if (!parsed.success) return fail('invalid_request');
  const { expertProfileId, title, message, nonce } = parsed.data;

  // Under impersonation this would email a real expert as the customer.
  if (isImpersonatedSession(user)) {
    log.warn('Open case by message refused under impersonation', { userId: user.id });
    return fail('impersonation_refused');
  }

  try {
    const sanitized = sanitizeMessage(message);
    if (sanitized === null) return fail('invalid_request');

    const company = await chooseCompany(user);
    if (!company.ok) return fail(company.code);
    const { companyId } = company;

    const parties = await loadParties(user.id, companyId, expertProfileId);
    if (!parties.ok) return fail(parties.code);
    const { target, companyRow } = parties;

    // A replay writes nothing, so it must neither spend a rate-limit slot nor be refused by one.
    const key = deriveBookingIdempotencyKey(user.id, nonce);
    const replay = await resolveReplay(user, key, expertProfileId);
    if (replay !== null) return replay;

    const refused = await checkOpenLimits(user.id, companyId);
    if (refused !== null) return fail(refused);

    let created: Awaited<ReturnType<typeof caseEngagementsRepository.openWithFirstMessage>>;
    try {
      created = await caseEngagementsRepository.openWithFirstMessage({
        companyId,
        expertProfileId,
        title,
        description: sanitized.descriptionHtml,
        actorUserId: user.id,
        bookingIdempotencyKey: key,
        firstMessage: { senderUserId: user.id, body: sanitized.html },
      });
    } catch (error) {
      if (!isUniqueViolation(error)) throw error;
      const raced = await resolveReplay(user, key, expertProfileId);
      return raced ?? fail('failed');
    }

    await afterCommit({
      user,
      clientName: fullName(user.firstName ?? null, user.lastName ?? null, 'A client'),
      // A personal workspace is named for its owner, so the label is the person alone.
      clientCompanyName: companyRow.isPersonal ? null : companyRow.name,
      companyId,
      expertProfileId,
      expertName: fullName(target.firstName, target.lastName, 'the expert'),
      expertAgencyName: target.agencyName,
      expertSignedIn: expertHasSignedInToNewBalo(target),
      expertHasCalendar: target.hasActiveCalendar,
      engagementId: created.caseRow.id,
      conversationId: created.conversationId,
      messageCreatedAt: created.messageCreatedAt,
      caseTitle: title,
      plainText: sanitized.plainText,
    });

    return { ok: true, engagementId: created.caseRow.id, bookable: target.bookable };
  } catch (error) {
    log.error('Failed to open a case by message', {
      userId: user.id,
      expertProfileId,
      error: errorMessage(error),
      stack: error instanceof Error ? error.stack : undefined,
    });
    return fail('failed');
  }
}
