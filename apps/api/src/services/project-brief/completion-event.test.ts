import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { ProjectBriefParse } from '@balo/db';

const trackServer = vi.hoisted(() => vi.fn());
vi.mock('@balo/analytics/server', () => ({
  trackServer,
  PROJECT_SERVER_EVENTS: { BRIEF_PARSE_COMPLETED: 'project_brief_parse_completed' },
}));

import { trackProjectBriefParseCompleted } from './completion-event.js';

const CREATED = new Date('2026-12-01T10:00:00.000Z');

function makeRow(): ProjectBriefParse {
  return {
    id: 'parse-1',
    companyId: 'company-1',
    requestedByUserId: 'user-1',
    sourceEngagementId: null,
    sourceDocuments: [{ fileName: 'a.pdf' }],
    sourceText: null,
    result: null,
    failureReason: 'no_project_content',
    modelId: 'model-x',
    promptVersion: 'v4',
    inputTokens: 10,
    outputTokens: 2,
    createdAt: CREATED,
    completedAt: new Date(CREATED.getTime() + 1000),
  } as unknown as ProjectBriefParse;
}

describe('trackProjectBriefParseCompleted', () => {
  beforeEach(() => vi.clearAllMocks());

  it('fires nothing when the compare-and-set was lost', () => {
    trackProjectBriefParseCompleted(undefined);
    expect(trackServer).not.toHaveBeenCalled();
  });

  it('fires one event built from the winning row', () => {
    trackProjectBriefParseCompleted(makeRow());
    expect(trackServer).toHaveBeenCalledTimes(1);
    expect(trackServer).toHaveBeenCalledWith('project_brief_parse_completed', {
      status: 'failed',
      failure_reason: 'no_project_content',
      source: 'documents',
      text_length: 0,
      document_count: 1,
      text_document_count: 0,
      tag_count: 0,
      product_count: 0,
      model_id: 'model-x',
      prompt_version: 'v4',
      input_tokens: 10,
      output_tokens: 2,
      latency_ms: 1000,
      suspected_injection: false,
      injection_signals: [],
      company_id: 'company-1',
      distinct_id: 'user-1',
    });
  });

  it('carries the injection analytics the caller passes', () => {
    trackProjectBriefParseCompleted(makeRow(), {
      suspected_injection: true,
      injection_signals: ['canary'],
    });
    expect(trackServer).toHaveBeenCalledWith(
      'project_brief_parse_completed',
      expect.objectContaining({ suspected_injection: true, injection_signals: ['canary'] })
    );
  });
});
