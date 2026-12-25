import { describe, it, expect } from 'vitest';
import {
  buildProjectBriefParseCompletedProperties,
  NO_INJECTION_ANALYTICS,
  type ProjectBriefParseCompletionRow,
} from './project-brief-parse';

const CREATED = new Date('2026-12-01T10:00:00.000Z');

function makeRow(
  overrides: Partial<ProjectBriefParseCompletionRow> = {}
): ProjectBriefParseCompletionRow {
  return {
    companyId: 'company-1',
    requestedByUserId: 'user-1',
    sourceEngagementId: null,
    sourceDocuments: [{ name: 'a' }, { name: 'b' }],
    sourceText: null,
    result: { tagIds: ['t1', 't2', 't3'], productIds: ['p1'] },
    failureReason: null,
    modelId: 'model-x',
    promptVersion: 'v4',
    inputTokens: 100,
    outputTokens: 50,
    createdAt: CREATED,
    completedAt: new Date(CREATED.getTime() + 2500),
    ...overrides,
  };
}

describe('buildProjectBriefParseCompletedProperties (BAL-708)', () => {
  it('maps a documents success, counting from the result', () => {
    expect(buildProjectBriefParseCompletedProperties(makeRow())).toEqual({
      status: 'succeeded',
      failure_reason: null,
      source: 'documents',
      text_length: 0,
      document_count: 2,
      text_document_count: 0,
      tag_count: 3,
      product_count: 1,
      model_id: 'model-x',
      prompt_version: 'v4',
      input_tokens: 100,
      output_tokens: 50,
      latency_ms: 2500,
      suspected_injection: false,
      injection_signals: [],
      company_id: 'company-1',
      distinct_id: 'user-1',
    });
  });

  it('maps a case failure with zero counts and the reason passed through', () => {
    const props = buildProjectBriefParseCompletedProperties(
      makeRow({
        sourceEngagementId: 'eng-1',
        sourceDocuments: [],
        result: null,
        failureReason: 'no_project_content',
      })
    );
    expect(props).toMatchObject({
      status: 'failed',
      failure_reason: 'no_project_content',
      source: 'case',
      text_length: 0,
      document_count: 0,
      text_document_count: 0,
      tag_count: 0,
      product_count: 0,
    });
  });

  it('reports a typed description with no documents as text, by length', () => {
    const props = buildProjectBriefParseCompletedProperties(
      makeRow({ sourceDocuments: [], sourceText: 'Move our pipeline' })
    );
    expect(props).toMatchObject({ source: 'text', text_length: 17, document_count: 0 });
  });

  it('reports a typed description alongside documents as text_and_documents', () => {
    const props = buildProjectBriefParseCompletedProperties(
      makeRow({ sourceText: 'Move our pipeline' })
    );
    expect(props).toMatchObject({
      source: 'text_and_documents',
      text_length: 17,
      document_count: 2,
    });
  });

  it('never carries the typed description itself', () => {
    const props = buildProjectBriefParseCompletedProperties(
      makeRow({ sourceText: 'Move our pipeline' })
    );
    expect(JSON.stringify(props)).not.toContain('Move our pipeline');
  });

  it('counts text/plain and text/vtt documents, ignoring PDFs and malformed entries', () => {
    const props = buildProjectBriefParseCompletedProperties(
      makeRow({
        sourceDocuments: [
          { contentType: 'text/plain' },
          { contentType: 'text/vtt' },
          { contentType: 'application/pdf' },
          { contentType: 42 },
          { name: 'no type' },
          null,
          'text/plain',
        ],
      })
    );
    expect(props.document_count).toBe(7);
    expect(props.text_document_count).toBe(2);
  });

  it('reports no text documents for the case arm', () => {
    const props = buildProjectBriefParseCompletedProperties(
      makeRow({ sourceEngagementId: 'eng-1', sourceDocuments: [] })
    );
    expect(props.text_document_count).toBe(0);
  });

  it('narrows an unrecognised stored reason to null', () => {
    const props = buildProjectBriefParseCompletedProperties(
      makeRow({ result: null, failureReason: 'something_old' })
    );
    expect(props.failure_reason).toBeNull();
    expect(props.status).toBe('failed');
  });

  it('passes a null model and null tokens through', () => {
    const props = buildProjectBriefParseCompletedProperties(
      makeRow({ modelId: null, promptVersion: null, inputTokens: null, outputTokens: null })
    );
    expect(props).toMatchObject({
      model_id: null,
      prompt_version: null,
      input_tokens: null,
      output_tokens: null,
    });
  });

  it('computes latency from the two timestamps, and 0 when not completed', () => {
    expect(buildProjectBriefParseCompletedProperties(makeRow()).latency_ms).toBe(2500);
    expect(
      buildProjectBriefParseCompletedProperties(makeRow({ completedAt: null })).latency_ms
    ).toBe(0);
  });

  it('never emits a title, description, file name or label key', () => {
    const keys = Object.keys(buildProjectBriefParseCompletedProperties(makeRow()));
    expect(keys.filter((k) => /title|description|name|label/.test(k))).toEqual([]);
  });

  it('defaults to no injection when no scan result is passed', () => {
    expect(NO_INJECTION_ANALYTICS).toEqual({ suspected_injection: false, injection_signals: [] });
    const props = buildProjectBriefParseCompletedProperties(makeRow());
    expect(props.suspected_injection).toBe(false);
    expect(props.injection_signals).toEqual([]);
  });

  it('carries the scan result it is given, copying the signal list', () => {
    const signals: ('canary' | 'hidden_text_tiny')[] = ['canary', 'hidden_text_tiny'];
    const props = buildProjectBriefParseCompletedProperties(makeRow(), {
      suspected_injection: true,
      injection_signals: signals,
    });
    expect(props.suspected_injection).toBe(true);
    expect(props.injection_signals).toEqual(['canary', 'hidden_text_tiny']);
    expect(props.injection_signals).not.toBe(signals);
  });
});
