import 'server-only';

import {
  requestSharedFilesRepository,
  requestExpertRelationshipsRepository,
  usersRepository,
  REQUEST_SHARED_FILE_LIST_LIMIT,
  type RequestSharedFile,
} from '@balo/db';
import {
  relationshipDeniesHosting,
  requestFileVisibleToClient,
  requestFileVisibleToTrack,
  resolveRequestFileAudience,
  resolveRequestTrackFileAccess,
  type RequestTrackFileAccess,
} from '@balo/shared/authz';
import type { SessionUser } from '@/lib/auth/session';
import { log } from '@/lib/logging';
import { loadRetiredExpert } from '@/lib/project-request/handed-over-threads';
import { authorizeRequestFileScope, type RequestFileScope } from './authorize-request-file-scope';
import {
  toClientRequestFileView,
  toExpertRequestFileView,
  toAdminRequestFileView,
  type ClientRequestFileView,
  type ExpertRequestFileView,
  type AdminRequestFileView,
  type RequestFileSerializerFile,
  type RequestFileSerializerTrack,
} from './request-file-audience-view';

/**
 * The server loader (BAL-431 §7.1) — resolves the scope gate, reads the request's shared
 * files, and serializes through the audience-keyed view for whichever lens the viewer holds.
 *
 * Returns `null` when the viewer has no file lens at all, so the panel is simply ABSENT, not an
 * error (§4.2 — deliberately ONE denial literal, so a stranger and a declined/removed expert
 * render identically: nothing).
 */
/** WHY a track is closed — a DISPLAY LABEL, never a liveness input. */
export type RequestTrackClosedReason = 'declined' | 'not_selected';

/**
 * How the request was routed: `matched` (Balo matched experts to it) or `direct` (the client
 * sent it to one named expert). Drives dialog copy only — never an authorization input.
 */
export type RequestFileRequestKind = 'matched' | 'direct';

export function requestKindOf(request: { sendTo: string }): RequestFileRequestKind {
  return request.sendTo === 'direct' ? 'direct' : 'matched';
}

export type RequestFilesView =
  | {
      lens: 'client';
      files: ClientRequestFileView[];
      /** Live tracks only — the share picker's offerable target list. */
      liveTracks: { relationshipId: string; trackName: string }[];
      requestKind: RequestFileRequestKind;
    }
  | {
      lens: 'expert';
      files: ExpertRequestFileView[];
      requestKind: RequestFileRequestKind;
      /**
       * The CLIENT PARTY's display name, for the "Visible to {Client} only" reassurance on the
       * expert's own uploads (ADR-1048 §1 — an expert upload is hard-fixed to its own track;
       * the UI is what tells the expert so). A LENS-level fact, not a per-file one: it says
       * nothing about audience, and it is already on screen everywhere else on this page.
       */
      clientPartyName: string;
      /**
       * ⚠ THE REASON, NOT A BOOLEAN. `RequestTrackFileAccess.kind === 'closed'` deliberately
       * collapses declined ∨ withdrawn ∨ not-selected into one instant — but the banner has to
       * name the right one, and per OSD-3 a genuinely DECLINED expert cannot load this page at
       * all (`resolveRequestLens` walls them off), so the only expert who reaches the banner is
       * a NOT-SELECTED one. A boolean here told them they had declined. `null` = live.
       */
      closedReason: RequestTrackClosedReason | null;
    }
  | { lens: 'admin'; files: AdminRequestFileView[] };

export function fullName(
  firstName: string | null | undefined,
  lastName: string | null | undefined,
  fallback: string
): string {
  const name = [firstName, lastName].filter(Boolean).join(' ').trim();
  return name.length > 0 ? name : fallback;
}

/**
 * THE ONE ATTRIBUTION FORM for a client-side upload, shared by the loader and the confirm
 * action so the same file reads identically before and after a reload (CLAUDE.md: retrospective
 * copy names the PERSON with "@ org"). Previously the confirm action emitted
 * "Sarah Chen @ Acme Corp" and the loader emitted a bare "Sarah Chen" for the same row.
 */
export function clientUploaderLabel(personName: string, clientCompanyName: string): string {
  return `${personName} @ ${clientCompanyName}`;
}

/**
 * THE ONE uploader attribution for a client/admin-facing file row: the person "@ company" for a
 * client-side upload, the track's display name for an expert-side one. Shared by the list loader
 * and the thread cards so a file reads identically in both.
 */
export function uploaderLabelOf(
  file: Pick<RequestSharedFile, 'side' | 'uploadedByUserId' | 'expertRelationshipId'>,
  tracks: readonly RequestFileSerializerTrack[],
  nameOf: ReadonlyMap<string, string>,
  clientCompanyName: string
): string {
  if (file.side === 'client') {
    return clientUploaderLabel(nameOf.get(file.uploadedByUserId) ?? 'Someone', clientCompanyName);
  }
  return tracks.find((t) => t.relationshipId === file.expertRelationshipId)?.trackName ?? 'Expert';
}

export function toSerializerFile(row: RequestSharedFile): RequestFileSerializerFile {
  return {
    id: row.id,
    fileName: row.fileName,
    contentType: row.contentType,
    sizeBytes: row.sizeBytes,
    side: row.side,
    audience: row.audience,
    expertRelationshipId: row.expertRelationshipId,
    createdAt: row.createdAt,
    deletedAt: row.deletedAt,
    deletedByUserId: row.deletedByUserId,
  };
}

/**
 * Distinguishes WHY a closed track is closed, for the client annotation copy (Ruling 2) — a
 * distinction the file-plane predicate (`resolveRequestTrackFileAccess`) deliberately collapses
 * into one `closedAt` instant. Reuses `relationshipDeniesHosting` — never a second "declined"
 * check — and reads `notSelectedAt` directly, the one column that names the other reason.
 */
export function closedReasonOf(row: {
  status: string;
  declinedAt: Date | null;
  notSelectedAt: Date | null;
}): RequestTrackClosedReason | null {
  if (relationshipDeniesHosting(row)) return 'declined';
  if (row.notSelectedAt !== null) return 'not_selected';
  return null;
}

/**
 * Every track's DISPLAY facts (BAL-431 §7.1's "pairs each track with its display name"),
 * joined from TWO reads: the gate's already-resolved `RequestTrackFileAccess` (never
 * re-derived here — reused verbatim) and a full relationship-row re-read for the display name
 * and the closed-reason distinction the file-plane predicate collapses away.
 */
export async function loadTrackDisplays(
  scope: Extract<RequestFileScope, { ok: true; side: 'client' | 'admin' }>
): Promise<RequestFileSerializerTrack[]> {
  const relationships = await requestExpertRelationshipsRepository.listByRequest(scope.request.id);
  const nameByRelationship = new Map(
    scope.request.relationships.map((r) => [
      r.id,
      fullName(r.expertProfile.user.firstName, r.expertProfile.user.lastName, 'Expert'),
    ])
  );
  const accessByRelationship = new Map<string, RequestTrackFileAccess>(
    scope.tracks.map((t) => [t.relationshipId, t.access])
  );

  // The client arm's scope already excludes unopened tracks; this second read must not
  // re-admit them. The admin lens keeps every track.
  const visible =
    scope.side === 'client'
      ? relationships.filter((r) => resolveRequestTrackFileAccess(r).kind !== 'unopened')
      : relationships;

  const live = visible.map((r) => {
    const trackName = nameByRelationship.get(r.id);
    // ⚠ TWO SOURCES, ONE ITERATION. The names come from `scope.request.relationships` but the
    // rows come from `listByRequest`. Both reads filter `deleted_at IS NULL` over the same
    // request, so in practice they cannot diverge — but "cannot diverge" asserted in a comment
    // is not the same as detectable. A miss here silently collapses the track to the generic
    // 'Expert', and TWO such tracks become INDISTINGUISHABLE in the share picker and the
    // audience badges — the client would be granting to a name they cannot tell apart. The
    // fallback stays (a nameless track must still render); the silence does not.
    if (trackName === undefined) {
      log.warn('Request file track has no resolved display name', {
        requestId: scope.request.id,
        relationshipId: r.id,
      });
    }
    return {
      relationshipId: r.id,
      expertProfileId: r.expertProfileId,
      trackName: trackName ?? 'Expert',
      // ⚠ Reused from the gate when present; falls back to a fresh resolve for a relationship
      // the gate's own read might have missed (same two-source caveat as the name above, but
      // the fallback here RE-DERIVES the true value rather than degrading it, so it is safe
      // and silent).
      access: accessByRelationship.get(r.id) ?? resolveRequestTrackFileAccess(r),
      closedReason: closedReasonOf(r),
    };
  });
  return [...live, ...(await loadHandedOverDisplays(scope))];
}

/**
 * BAL-702 — the display facts of the handed-over tracks the client scope carries, which neither
 * `listByRequest` nor the request's render graph returns. Named by the retired expert, never
 * labelled declined or not selected: the track did neither.
 */
async function loadHandedOverDisplays(
  scope: Extract<RequestFileScope, { ok: true; side: 'client' | 'admin' }>
): Promise<RequestFileSerializerTrack[]> {
  const retired = scope.tracks.filter((t) => t.handedOver === true);
  return Promise.all(
    retired.map(async (track) => {
      const expert = await loadRetiredExpert(track.expertProfileId);
      return {
        relationshipId: track.relationshipId,
        expertProfileId: track.expertProfileId,
        trackName: expert?.name ?? 'Former expert',
        access: track.access,
        closedReason: null,
      };
    })
  );
}

export async function loadRequestFiles(
  user: SessionUser,
  requestId: string
): Promise<RequestFilesView | null> {
  const scope = await authorizeRequestFileScope(user, requestId);
  if (!scope.ok) return null;

  const rows = await requestSharedFilesRepository.listForRequest(scope.request.id, {
    includeDeleted: scope.side === 'admin',
  });
  if (rows.length === REQUEST_SHARED_FILE_LIST_LIMIT) {
    // A cap, not pagination (`REQUEST_SHARED_FILE_LIST_LIMIT`'s docblock) — silent truncation
    // on the ADMIN oversight lens especially would be a defect.
    log.warn('Request shared file list truncated at cap', {
      requestId: scope.request.id,
      side: scope.side,
      limit: REQUEST_SHARED_FILE_LIST_LIMIT,
    });
  }

  const uploaderIds = new Set<string>();
  const deleterIds = new Set<string>();
  for (const { file } of rows) {
    uploaderIds.add(file.uploadedByUserId);
    if (file.deletedByUserId !== null) deleterIds.add(file.deletedByUserId);
  }
  const namedUsers = await usersRepository.findNamesByIds([...uploaderIds, ...deleterIds]);
  const nameOf = new Map(
    namedUsers.map((u) => [u.id, fullName(u.firstName, u.lastName, 'Someone')])
  );

  const clientCompanyName = scope.request.company?.name ?? 'the client';

  if (scope.side === 'expert') {
    // An expert whose track has not opened has no file plane at all — the panel does not render.
    if (scope.viewer.access.kind === 'unopened') return null;
    // Every opened track carries `openedAt`; the fallback only narrows the type.
    const joinedAt = scope.viewer.standing.openedAt ?? new Date(0);
    const files = rows
      .filter(({ file, grants }) =>
        requestFileVisibleToTrack(
          toSerializerFile(file),
          scope.viewer,
          new Set(grants.map((g) => g.relationshipId))
        )
      )
      .map(({ file }) =>
        toExpertRequestFileView(toSerializerFile(file), clientCompanyName, {
          relationshipId: scope.viewer.relationshipId,
          joinedAt,
          access: scope.viewer.access,
        })
      );
    // ⚠ THE REASON, NOT `access.kind === 'closed'`. Derived from the gate's already-carried
    // standing columns — no second relationship read, and no second liveness definition.
    return {
      lens: 'expert',
      files,
      requestKind: requestKindOf(scope.request),
      clientPartyName: clientCompanyName,
      closedReason: closedReasonOf(scope.viewer.standing),
    };
  }

  const tracks = await loadTrackDisplays(scope);

  if (scope.side === 'client') {
    // The same rule the download gate enforces — an upload from a track the client cannot see
    // is neither listed nor fetchable.
    const visibleRows = rows.filter(({ file }) => requestFileVisibleToClient(file, tracks));
    const files = visibleRows.map(({ file, grants }) =>
      toClientRequestFileView(
        toSerializerFile(file),
        new Set(grants.map((g) => g.relationshipId)),
        tracks,
        uploaderLabelOf(file, tracks, nameOf, clientCompanyName)
      )
    );
    const liveTracks = tracks
      .filter((t) => t.access.kind === 'live')
      .map((t) => ({ relationshipId: t.relationshipId, trackName: t.trackName }));
    return { lens: 'client', files, liveTracks, requestKind: requestKindOf(scope.request) };
  }

  // scope.side === 'admin' — the read-only, all-files, tombstones-included lens.
  const files = rows.map(({ file, grants }) => {
    const serialized = toSerializerFile(file);
    const grantedIds = new Set(grants.map((g) => g.relationshipId));
    const visibleTo = resolveRequestFileAudience(serialized, tracks, grantedIds).map((entry) => ({
      relationshipId: entry.relationshipId,
      trackName:
        tracks.find((t) => t.relationshipId === entry.relationshipId)?.trackName ?? 'Expert',
      via: entry.via,
    }));
    const uploaderName = uploaderLabelOf(file, tracks, nameOf, clientCompanyName);
    const deletedByName =
      file.deletedByUserId === null ? null : (nameOf.get(file.deletedByUserId) ?? 'Someone');
    return toAdminRequestFileView(serialized, uploaderName, visibleTo, deletedByName);
  });
  return { lens: 'admin', files };
}
