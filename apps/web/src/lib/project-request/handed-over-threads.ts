import 'server-only';

import {
  conversationContextKey,
  conversationsRepository,
  expertsRepository,
  requestExpertRelationshipsRepository,
  usersRepository,
  type RequestExpertRelationship,
} from '@balo/db';
import { relationshipIsOpened } from '@balo/shared/project-requests';
import { mapWithConcurrency } from '@balo/shared/async';
import { log } from '@/lib/logging';
import { messagePreviewText, type ConversationThreadView } from './conversation-view-types';

/**
 * The client's read-only history with an expert whose open proposal an agency handed to a
 * teammate (BAL-702). The handover marks the old relationship `handed_over_at` rather than
 * deleting it, so its thread, files and earlier proposal versions stay readable; every live read
 * skips it. These reads are the ONLY ones that see it, and they are for the CLIENT lens alone:
 * the teammate who took over starts a fresh thread and never reaches the old one.
 *
 * Nothing here writes. A thread that was never provisioned is simply left out.
 */

const NAME_LOOKUP_CONCURRENCY = 4;
const FALLBACK_NAME = 'Former expert';

export interface RetiredExpertIdentity {
  userId: string;
  firstName: string | null;
  lastName: string | null;
}

export interface HandedOverThread {
  view: ConversationThreadView;
  /** The retired expert's identity, for attributing their messages and files. */
  expert: { userId: string; name: string };
}

function fullName(identity: RetiredExpertIdentity | undefined): string {
  const full = [identity?.firstName, identity?.lastName].filter(Boolean).join(' ').trim();
  return full.length > 0 ? full : FALLBACK_NAME;
}

function initialsOf(identity: RetiredExpertIdentity | undefined): string {
  const initials = [identity?.firstName, identity?.lastName]
    .map((part) => (part ?? '').trim().charAt(0).toUpperCase())
    .filter(Boolean)
    .join('');
  return initials.length > 0 ? initials : 'EX';
}

/** The retired expert's identity by profile id; a profile that can't be read is absent. */
async function loadIdentity(expertProfileId: string): Promise<RetiredExpertIdentity | undefined> {
  const profile = await expertsRepository.findDisplayProfileById(expertProfileId);
  if (profile === undefined) return undefined;
  const [person] = await usersRepository.findNamesByIds([profile.userId]);
  return {
    userId: profile.userId,
    firstName: person?.firstName ?? null,
    lastName: person?.lastName ?? null,
  };
}

/** The retired expert's `{ userId, name }`, or `undefined` when the profile no longer resolves. */
export async function loadRetiredExpert(
  expertProfileId: string
): Promise<{ userId: string; name: string } | undefined> {
  const identity = await loadIdentity(expertProfileId);
  return identity === undefined ? undefined : { userId: identity.userId, name: fullName(identity) };
}

/**
 * The handed-over relationship the client may read, or `undefined`. It must belong to the
 * request, be handed over (not merely live or withdrawn) and have opened: the client was blind to
 * an expert whose track never opened, so there is no thread to show.
 */
export async function findReadableHandedOverTrack(
  requestId: string,
  relationshipId: string
): Promise<RequestExpertRelationship | undefined> {
  const row = await requestExpertRelationshipsRepository.findRetainedById(relationshipId);
  if (
    row?.projectRequestId !== requestId ||
    row.handedOverAt === null ||
    !relationshipIsOpened(row)
  ) {
    return undefined;
  }
  return row;
}

/** The client's read-only threads for a request's handed-over tracks, earliest invite first. */
export async function loadHandedOverThreads(
  requestId: string,
  viewerUserId: string
): Promise<HandedOverThread[]> {
  const tracks = (await requestExpertRelationshipsRepository.listHandedOverByRequest(requestId))
    .filter((track) => relationshipIsOpened(track))
    .sort((a, b) => a.invitedAt.getTime() - b.invitedAt.getTime() || a.id.localeCompare(b.id));
  if (tracks.length === 0) return [];

  const refs = tracks.map((track) => ({
    contextType: 'relationship' as const,
    contextId: track.id,
  }));
  const [conversationIds, identities] = await Promise.all([
    conversationsRepository.conversationIdsForContexts(refs),
    mapWithConcurrency(tracks, NAME_LOOKUP_CONCURRENCY, (track) =>
      loadIdentity(track.expertProfileId)
    ),
  ]);
  const provisioned = tracks.flatMap((track, index) => {
    const conversationId = conversationIds.get(
      conversationContextKey({ contextType: 'relationship', contextId: track.id })
    );
    return conversationId === undefined
      ? []
      : [{ track, conversationId, identity: identities[index] }];
  });
  const summaries = await conversationsRepository.listThreadSummaries({
    conversationIds: provisioned.map((p) => p.conversationId),
    viewerUserId,
  });
  const summaryById = new Map(summaries.map((s) => [s.conversationId, s]));

  return provisioned.map(({ track, conversationId, identity }) => {
    const summary = summaryById.get(conversationId);
    const latest = summary?.latestMessage ?? null;
    const name = fullName(identity);
    const [firstWord] = name.split(' ');
    if (identity === undefined) {
      log.warn('Handed-over thread expert profile did not resolve', {
        requestId,
        relationshipId: track.id,
      });
    }
    return {
      expert: { userId: identity?.userId ?? '', name },
      view: {
        relationshipId: track.id,
        conversationId,
        expertProfileId: track.expertProfileId,
        expertUserId: identity?.userId ?? '',
        expertName: name,
        expertFirstName: firstWord ?? name,
        expertInitials: initialsOf(identity),
        expertUsername: null,
        relationshipStatus: track.status,
        stage: 'handed_over',
        invitedAtIso: track.invitedAt.toISOString(),
        // A record: nothing here is waiting on the client.
        unread: false,
        latestMessagePreview:
          latest === null ? null : messagePreviewText(latest.body, latest.requestSharedFileId),
        latestMessageAtIso: latest === null ? null : latest.createdAt.toISOString(),
        latestMessageFromViewer: latest !== null && latest.senderUserId === viewerUserId,
        latestMessageFromExpert:
          latest !== null && identity !== undefined && latest.senderUserId === identity.userId,
        viewerHasSentMessage: (summary?.latestOutboundMessageAt ?? null) !== null,
        latestInboundActivityAtIso: summary?.latestInboundActivityAt?.toISOString() ?? null,
        lastReadAtIso: summary?.lastReadAt?.toISOString() ?? null,
        fileCount: summary?.fileCount ?? 0,
        eoiHtml: null,
        eoiSubmittedAtIso: null,
        availabilitySharedAtIso: null,
        upcomingCalls: [],
        changeRequest: null,
      },
    };
  });
}
