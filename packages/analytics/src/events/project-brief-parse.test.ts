import { describe, it, expect } from 'vitest';
import {
  buildProjectBriefParseCompletedProperties,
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
      document_count: 2,
      tag_count: 3,
      product_count: 1,
      model_id: 'model-x',
      prompt_version: 'v4',
      input_tokens: 100,
      output_tokens: 50,
      latency_ms: 2500,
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
      document_count: 0,
      tag_count: 0,
      product_count: 0,
    });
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
});
