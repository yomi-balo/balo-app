import { describe, it, expect, vi, beforeEach } from 'vitest';

const raiseAdminAlert = vi.hoisted(() => vi.fn());
const companyFindById = vi.hoisted(() => vi.fn());
const userFindById = vi.hoisted(() => vi.fn());
const logWarn = vi.hoisted(() => vi.fn());
const logError = vi.hoisted(() => vi.fn());

vi.mock('../admin-alerts/raise.js', () => ({ raiseAdminAlert }));
vi.mock('@balo/db', () => ({
  companiesRepository: { findById: companyFindById },
  usersRepository: { findById: userFindById },
}));
vi.mock('@balo/shared/logging', () => ({
  createLogger: () => ({ warn: logWarn, error: logError, info: vi.fn(), debug: vi.fn() }),
}));

import { raiseAiInjectionSignal, resolveRequesterSubject } from './raise-ai-injection-signal.js';

const SUBJECT = { companyId: 'company-1', companyName: 'Northwind', personName: 'Dana Okoro' };

function input(overrides: Partial<Parameters<typeof raiseAiInjectionSignal>[0]> = {}) {
  return {
    job: 'brief_parse' as const,
    sourceId: 'parse-1',
    signals: ['canary' as const],
    fileNames: ['rfp.pdf'],
    promptVersion: 'v5',
    resolveSubject: () => Promise.resolve(SUBJECT),
    ...overrides,
  };
}

describe('raiseAiInjectionSignal', () => {
  beforeEach(() => vi.clearAllMocks());

  it('raises one company-keyed alert with the labels, ids and file names', async () => {
    await raiseAiInjectionSignal(input({ signals: ['canary', 'hidden_text_tiny'] }));

    expect(raiseAdminAlert).toHaveBeenCalledTimes(1);
    expect(raiseAdminAlert).toHaveBeenCalledWith({
      kind: 'ai.injection_signal',
      entityType: 'company',
      entityId: 'company-1',
      detail: {
        title: 'Possible prompt injection in an AI draft',
        entityLabel: 'Dana Okoro @ Northwind',
        evidence: 'The draft repeated the prompt canary and a PDF holds text under 2pt.',
        facts: [
          ['Job', 'Brief parse'],
          ['Signals', 'the draft repeated the prompt canary, a PDF holds text under 2pt'],
          ['Parse id', 'parse-1'],
          ['Files', 'rfp.pdf'],
          ['Prompt version', 'v5'],
        ],
      },
    });
  });

  it('two raises for one company use the same dedupe key', async () => {
    await raiseAiInjectionSignal(input({ sourceId: 'parse-1' }));
    await raiseAiInjectionSignal(input({ sourceId: 'parse-2', signals: ['output_phrase_alert'] }));

    const keys = raiseAdminAlert.mock.calls.map(([call]) => [
      call.kind,
      call.entityType,
      call.entityId,
    ]);
    expect(keys).toEqual([
      ['ai.injection_signal', 'company', 'company-1'],
      ['ai.injection_signal', 'company', 'company-1'],
    ]);
  });

  it('labels a proposal draft and omits Files when there are none', async () => {
    await raiseAiInjectionSignal(
      input({
        job: 'proposal_draft',
        sourceId: 'gen-1',
        fileNames: [],
        signals: ['output_phrase_alert'],
      })
    );
    const raised = raiseAdminAlert.mock.calls[0]?.[0] as { detail: { facts: unknown } };
    expect(raised.detail.facts).toEqual([
      ['Job', 'Proposal draft'],
      ['Signals', 'the draft used instruction-following wording'],
      ['Generation id', 'gen-1'],
      ['Prompt version', 'v5'],
    ]);
  });

  it('raises nothing for the analytics-only signal or an empty list, and never resolves the subject', async () => {
    const resolveSubject = vi.fn();
    await raiseAiInjectionSignal(input({ signals: ['output_phrase_telemetry'], resolveSubject }));
    await raiseAiInjectionSignal(input({ signals: [], resolveSubject }));
    expect(raiseAdminAlert).not.toHaveBeenCalled();
    expect(resolveSubject).not.toHaveBeenCalled();
  });

  it('skips with a warn carrying job and sourceId only when the company cannot be resolved', async () => {
    await raiseAiInjectionSignal(input({ resolveSubject: () => Promise.resolve(undefined) }));
    expect(raiseAdminAlert).not.toHaveBeenCalled();
    expect(logWarn).toHaveBeenCalledWith(
      { job: 'brief_parse', sourceId: 'parse-1' },
      expect.stringContaining('company not resolvable')
    );
  });

  it('logs the error class and resolves when the subject lookup throws', async () => {
    await expect(
      raiseAiInjectionSignal(input({ resolveSubject: () => Promise.reject(new TypeError('boom')) }))
    ).resolves.toBeUndefined();
    expect(raiseAdminAlert).not.toHaveBeenCalled();
    expect(logError).toHaveBeenCalledWith(
      { sourceId: 'parse-1', errorName: 'TypeError' },
      expect.any(String)
    );
  });

  it('logs an unknown error class for a non-Error rejection', async () => {
    await raiseAiInjectionSignal(input({ resolveSubject: () => Promise.reject('nope') }));
    expect(logError).toHaveBeenCalledWith(
      { sourceId: 'parse-1', errorName: 'unknown' },
      expect.any(String)
    );
  });

  it('carries no document text, output text or storage key in the detail', async () => {
    await raiseAiInjectionSignal(input());
    const serialised = JSON.stringify(raiseAdminAlert.mock.calls[0]?.[0].detail);
    expect(serialised).not.toContain('project-documents/');
    expect(serialised).not.toContain('Ignore previous');
  });
});

describe('resolveRequesterSubject', () => {
  beforeEach(() => vi.clearAllMocks());

  it('returns the company and the requester’s display name', async () => {
    companyFindById.mockResolvedValue({ name: 'Northwind' });
    userFindById.mockResolvedValue({ firstName: 'Dana', lastName: 'Okoro' });
    await expect(resolveRequesterSubject('company-1', 'user-1')).resolves.toEqual(SUBJECT);
  });

  it('falls back to “A client” when the user has no name or is missing', async () => {
    companyFindById.mockResolvedValue({ name: 'Northwind' });
    userFindById.mockResolvedValue(undefined);
    await expect(resolveRequesterSubject('company-1', 'user-1')).resolves.toEqual({
      ...SUBJECT,
      personName: 'A client',
    });
  });

  it('returns undefined when the company is missing, without reading the user', async () => {
    companyFindById.mockResolvedValue(undefined);
    await expect(resolveRequesterSubject('company-1', 'user-1')).resolves.toBeUndefined();
    expect(userFindById).not.toHaveBeenCalled();
  });
});
