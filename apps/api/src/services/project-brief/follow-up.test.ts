import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { ProjectBriefParse } from '@balo/db';
import { loadFollowUpContext, resolveBriefOutcome } from './follow-up.js';

const findById = vi.hoisted(() => vi.fn());
const logWarn = vi.hoisted(() => vi.fn());

vi.mock('@balo/db', () => ({ projectBriefParsesRepository: { findById } }));
vi.mock('@balo/shared/logging', () => ({
  createLogger: () => ({ warn: logWarn, info: vi.fn(), error: vi.fn(), debug: vi.fn() }),
}));

const FALLBACK = "What's the main thing you want to fix or change?";

function row(overrides: Record<string, unknown> = {}): ProjectBriefParse {
  return {
    id: 'child',
    companyId: 'company-1',
    requestedByUserId: 'user-1',
    parentParseId: 'parent',
    followUpAnswer: 'Not yet',
    followUp: null,
    ...overrides,
  } as unknown as ProjectBriefParse;
}

const STORED_QUESTION = {
  topic: 'deadline',
  question: 'When do you need it?',
  options: ['This month', 'Later'],
  allowMultiple: false,
};

describe('resolveBriefOutcome', () => {
  it.each([
    ['needs_detail', true, 'needs_detail'],
    ['needs_detail', false, 'insufficient_content'],
    ['drafted', false, 'drafted'],
    ['insufficient_content', true, 'insufficient_content'],
  ] as const)('%s with allowFollowUp %s is %s', (outcome, allow, expected) => {
    expect(resolveBriefOutcome(outcome, allow)).toBe(expected);
  });
});

describe('loadFollowUpContext', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    findById.mockResolvedValue(row({ id: 'parent', followUp: STORED_QUESTION }));
  });

  it('is null for a first draft, without reading a parent', async () => {
    await expect(loadFollowUpContext(row({ followUpAnswer: null }), 'child')).resolves.toBeNull();
    expect(findById).not.toHaveBeenCalled();
  });

  it("pairs the parent's stored question with the answer", async () => {
    await expect(loadFollowUpContext(row(), 'child')).resolves.toEqual({
      question: 'When do you need it?',
      answer: 'Not yet',
    });
    expect(findById).toHaveBeenCalledWith('parent');
  });

  it('uses the fallback question when the parent stored none', async () => {
    findById.mockResolvedValue(row({ id: 'parent', followUp: null }));

    await expect(loadFollowUpContext(row(), 'child')).resolves.toEqual({
      question: FALLBACK,
      answer: 'Not yet',
    });
  });

  it('has no question when the parent link was cleared', async () => {
    await expect(loadFollowUpContext(row({ parentParseId: null }), 'child')).resolves.toEqual({
      question: null,
      answer: 'Not yet',
    });
    expect(findById).not.toHaveBeenCalled();
  });

  it('has no question, and no warning, when the parent row is gone', async () => {
    findById.mockResolvedValue(undefined);

    await expect(loadFollowUpContext(row(), 'child')).resolves.toEqual({
      question: null,
      answer: 'Not yet',
    });
    expect(logWarn).not.toHaveBeenCalled();
  });

  it.each([
    ['company', { companyId: 'company-2' }],
    ['requester', { requestedByUserId: 'user-2' }],
  ])("never repeats another %s's question, and warns with the parse id only", async (_n, other) => {
    findById.mockResolvedValue(row({ id: 'parent', followUp: STORED_QUESTION, ...other }));

    await expect(loadFollowUpContext(row(), 'child')).resolves.toEqual({
      question: null,
      answer: 'Not yet',
    });
    expect(logWarn).toHaveBeenCalledWith(
      { parseId: 'child' },
      'Project brief parse — follow-up parent belongs to another owner'
    );
  });
});
