import { companiesRepository, usersRepository } from '@balo/db';
import { createLogger } from '@balo/shared/logging';
import { personDisplayName, personWithOrgLabel } from '@balo/shared/parties';
import {
  AI_INJECTION_ALERT_SIGNALS,
  AI_INJECTION_SIGNAL_LABELS,
  type AiInjectionSignal,
} from '@balo/shared/project-requests';
import { raiseAdminAlert } from '../admin-alerts/raise.js';

const log = createLogger('ai-injection-signal');

export interface AiAlertSubject {
  companyId: string;
  companyName: string;
  personName: string;
}

type AlertableSignal = keyof typeof AI_INJECTION_SIGNAL_LABELS;

const JOB_LABELS = {
  brief_parse: { job: 'Brief parse', idLabel: 'Parse id' },
  proposal_draft: { job: 'Proposal draft', idLabel: 'Generation id' },
} as const;

function isAlertable(signal: AiInjectionSignal): signal is AlertableSignal {
  return AI_INJECTION_ALERT_SIGNALS.includes(signal) && signal in AI_INJECTION_SIGNAL_LABELS;
}

function joinWithAnd(labels: readonly string[]): string {
  if (labels.length <= 1) return labels.join('');
  return `${labels.slice(0, -1).join(', ')} and ${labels.at(-1)}`;
}

function capitalise(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/**
 * BAL-710 — the ONE place `ai.injection_signal` is raised. One row per client company: the
 * entity is the company, so a second hit from the same company bumps `occurrences` on the open
 * row instead of adding another.
 *
 * Best effort by construction (`raiseAdminAlert` swallows its own failure) and never carries the
 * document text, the model output, a title or a storage key: only the signal labels, the
 * sanitised file names and the ids.
 */
export async function raiseAiInjectionSignal(input: {
  job: 'brief_parse' | 'proposal_draft';
  sourceId: string;
  signals: readonly AiInjectionSignal[];
  fileNames: readonly string[];
  promptVersion: string;
  resolveSubject: () => Promise<AiAlertSubject | undefined>;
}): Promise<void> {
  const alertable = input.signals.filter(isAlertable);
  if (alertable.length === 0) return;

  let subject: AiAlertSubject | undefined;
  try {
    subject = await input.resolveSubject();
  } catch (error) {
    log.error(
      { sourceId: input.sourceId, errorName: error instanceof Error ? error.name : 'unknown' },
      'AI injection alert skipped — subject lookup failed'
    );
    return;
  }
  if (subject === undefined) {
    log.warn(
      { job: input.job, sourceId: input.sourceId },
      'AI injection alert skipped — company not resolvable'
    );
    return;
  }

  const labels = alertable.map((signal) => AI_INJECTION_SIGNAL_LABELS[signal]);
  const { job, idLabel } = JOB_LABELS[input.job];
  const facts: [string, string][] = [
    ['Job', job],
    ['Signals', labels.join(', ')],
    [idLabel, input.sourceId],
  ];
  if (input.fileNames.length > 0) facts.push(['Files', input.fileNames.join(', ')]);
  facts.push(['Prompt version', input.promptVersion]);

  await raiseAdminAlert({
    kind: 'ai.injection_signal',
    entityType: 'company',
    entityId: subject.companyId,
    detail: {
      title: 'Possible prompt injection in an AI draft',
      entityLabel: personWithOrgLabel(subject.personName, subject.companyName),
      evidence: `${capitalise(joinWithAnd(labels))}.`,
      facts,
    },
  });
}

/** The requester's company and display name, or `undefined` when the company is gone. */
export async function resolveRequesterSubject(
  companyId: string,
  userId: string
): Promise<AiAlertSubject | undefined> {
  const company = await companiesRepository.findById(companyId);
  if (company === undefined) return undefined;
  const user = await usersRepository.findById(userId);
  return {
    companyId,
    companyName: company.name,
    personName: personDisplayName(user?.firstName ?? null, user?.lastName ?? null, 'A client'),
  };
}
