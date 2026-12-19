import 'server-only';

import { projectRequestsRepository } from '@balo/db';
import type { AdminAlertDetail } from '@balo/shared/admin-alerts';
import { personDisplayName, personWithOrgLabel } from '@balo/shared/parties';
import {
  REQUEST_RISK_SIGNAL_LABELS,
  detectRequestRiskSignals,
  type RequestRiskSignal,
} from '@balo/shared/project-requests';
import { PROJECT_SERVER_EVENTS, trackServerAndFlush } from '@/lib/analytics/server';
import { raiseAdminAlert } from '@/lib/admin-alerts/raise-admin-alert';
import { log } from '@/lib/logging';

interface FlagRiskyProjectRequestInput {
  projectRequestId: string;
  title: string;
  /** The sanitised description HTML, the same string that was persisted. */
  safeHtml: string;
  sendTo: 'direct' | 'match';
  userId: string;
}

interface FlaggedRequestParties {
  companyName: string;
  creatorName: string;
  expertName: string | undefined;
}

const FALLBACK_PARTIES: FlaggedRequestParties = {
  companyName: 'Unknown company',
  creatorName: 'A client',
  expertName: undefined,
};

function joinLabels(signals: readonly RequestRiskSignal[]): string {
  const labels = signals.map((signal) => REQUEST_RISK_SIGNAL_LABELS[signal]);
  const last = labels.at(-1);
  if (labels.length < 2 || last === undefined) return labels.join('');
  return `${labels.slice(0, -1).join(', ')} and ${last}`;
}

async function loadParties(input: FlagRiskyProjectRequestInput): Promise<FlaggedRequestParties> {
  try {
    const request = await projectRequestsRepository.findByIdWithRelations(input.projectRequestId);
    if (request === undefined) return FALLBACK_PARTIES;
    const expertUser =
      input.sendTo === 'direct' ? request.relationships[0]?.expertProfile?.user : undefined;
    return {
      companyName: request.company?.name ?? FALLBACK_PARTIES.companyName,
      creatorName: personDisplayName(
        request.createdByUser?.firstName ?? null,
        request.createdByUser?.lastName ?? null,
        FALLBACK_PARTIES.creatorName
      ),
      expertName:
        expertUser === undefined
          ? undefined
          : personDisplayName(expertUser.firstName, expertUser.lastName, 'An expert'),
    };
  } catch (error) {
    log.warn('Flagged project request parties lookup failed', {
      projectRequestId: input.projectRequestId,
      error: error instanceof Error ? error.name : 'UnknownError',
    });
    return FALLBACK_PARTIES;
  }
}

function buildDetail(
  input: FlagRiskyProjectRequestInput,
  signals: readonly RequestRiskSignal[],
  parties: FlaggedRequestParties
): AdminAlertDetail {
  const facts: [string, string][] = [
    ['Signals', signals.map((signal) => REQUEST_RISK_SIGNAL_LABELS[signal]).join(', ')],
    ['Routing', input.sendTo === 'direct' ? 'Direct' : 'Match'],
  ];
  if (parties.expertName !== undefined) facts.push(['Expert', parties.expertName]);
  facts.push(['Company', parties.companyName]);
  return {
    title: 'Project request flagged for review',
    entityLabel: personWithOrgLabel(parties.creatorName, parties.companyName),
    evidence: `${personWithOrgLabel(parties.creatorName, parties.companyName)} submitted it with ${joinLabels(signals)}.`,
    facts,
  };
}

/**
 * BAL-710 — runs the pure risk check over a just-submitted client request and, on a hit,
 * puts it in the admin queue. Never blocks or fails the submit: the whole body is guarded.
 * Logs and analytics carry the closed signal vocabulary only, never the title, the
 * description, a link or a contact detail.
 */
export async function flagRiskyProjectRequest(input: FlagRiskyProjectRequestInput): Promise<void> {
  try {
    const signals = detectRequestRiskSignals({
      title: input.title,
      descriptionHtml: input.safeHtml,
    });
    if (signals.length === 0) return;

    log.info('Project request flagged for review', {
      projectRequestId: input.projectRequestId,
      signals,
    });
    trackServerAndFlush(PROJECT_SERVER_EVENTS.REQUEST_FLAGGED, {
      request_id: input.projectRequestId,
      signals,
      send_to: input.sendTo,
      distinct_id: input.userId,
    });

    const parties = await loadParties(input);
    await raiseAdminAlert({
      kind: 'project.request_flagged',
      entityType: 'project_request',
      entityId: input.projectRequestId,
      detail: buildDetail(input, signals, parties),
    });
  } catch (error) {
    log.error('Flagging a project request failed', {
      projectRequestId: input.projectRequestId,
      error: error instanceof Error ? error.message : String(error),
      stack: error instanceof Error ? error.stack : undefined,
    });
  }
}
