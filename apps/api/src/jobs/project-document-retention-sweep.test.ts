import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const {
  mockFindStoredDocumentKeys,
  mockHardDeleteCreatedBefore,
  mockListPage,
  mockDeleteDocument,
  mockLogger,
  mockQueueAdd,
  capturedWorker,
} = vi.hoisted(() => ({
  mockFindStoredDocumentKeys: vi.fn(),
  mockHardDeleteCreatedBefore: vi.fn(),
  mockListPage: vi.fn(),
  mockDeleteDocument: vi.fn(),
  mockLogger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
  mockQueueAdd: vi.fn(),
  capturedWorker: { fn: undefined as undefined | ((job: { log: unknown }) => Promise<void>) },
}));

vi.mock('@balo/db', () => ({
  projectRequestsRepository: { findStoredDocumentKeys: mockFindStoredDocumentKeys },
  projectBriefParsesRepository: { hardDeleteCreatedBefore: mockHardDeleteCreatedBefore },
}));
vi.mock('@balo/shared/logging', () => ({ createLogger: () => mockLogger }));
vi.mock('../lib/storage/project-document.js', () => ({
  listProjectDocumentPage: mockListPage,
  deleteProjectDocument: mockDeleteDocument,
}));
vi.mock('../lib/redis.js', () => ({ createRedisConnection: () => ({}) }));
vi.mock('../lib/queue.js', () => ({ getQueue: vi.fn(() => ({ add: mockQueueAdd })) }));
vi.mock('bullmq', () => ({
  Worker: class {
    constructor(_name: string, processor: (job: { log: unknown }) => Promise<void>) {
      capturedWorker.fn = processor;
    }
  },
}));

import {
  PROJECT_DOCUMENT_RETENTION_SWEEP_CRON,
  PROJECT_DOCUMENT_RETENTION_SWEEP_QUEUE,
  registerProjectDocumentRetentionSweepCron,
  runProjectDocumentRetentionSweep,
  startProjectDocumentRetentionSweepWorker,
} from './project-document-retention-sweep.js';

const NOW = new Date('2026-12-19T04:00:00.000Z');
const DAY_MS = 24 * 60 * 60 * 1000;
const daysAgo = (days: number): Date => new Date(NOW.getTime() - days * DAY_MS);
const KEY_PREFIX = 'project-documents/';

function onePage(objects: { key: string; lastModified: Date }[]): void {
  mockListPage.mockResolvedValue({ objects, nextContinuationToken: undefined });
}

afterEach(() => {
  vi.unstubAllEnvs();
});

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv('NODE_ENV', 'production');
  mockFindStoredDocumentKeys.mockResolvedValue(new Set());
  mockHardDeleteCreatedBefore.mockResolvedValue(0);
  mockDeleteDocument.mockResolvedValue(undefined);
  onePage([]);
});

describe('runProjectDocumentRetentionSweep — documents pass', () => {
  it('deletes an unreferenced object older than 60 days', async () => {
    const aged = { key: `${KEY_PREFIX}a/b/old`, lastModified: daysAgo(61) };
    onePage([aged]);

    const result = await runProjectDocumentRetentionSweep(NOW);

    expect(mockFindStoredDocumentKeys).toHaveBeenCalledWith([aged.key]);
    expect(mockDeleteDocument).toHaveBeenCalledWith(aged.key);
    expect(result).toMatchObject({ documentsDeleted: 1, documentsKept: 0, documentsFailed: 0 });
  });

  it('keeps an aged object a document row still names', async () => {
    const aged = { key: `${KEY_PREFIX}a/b/referenced`, lastModified: daysAgo(90) };
    onePage([aged]);
    mockFindStoredDocumentKeys.mockResolvedValue(new Set([aged.key]));

    const result = await runProjectDocumentRetentionSweep(NOW);

    expect(mockDeleteDocument).not.toHaveBeenCalled();
    expect(result).toMatchObject({ documentsDeleted: 0, documentsKept: 1 });
  });

  it('keeps an unreferenced object younger than 60 days and never queries for it', async () => {
    onePage([{ key: `${KEY_PREFIX}a/b/fresh`, lastModified: daysAgo(59) }]);

    const result = await runProjectDocumentRetentionSweep(NOW);

    expect(mockFindStoredDocumentKeys).not.toHaveBeenCalled();
    expect(mockDeleteDocument).not.toHaveBeenCalled();
    expect(result).toMatchObject({ documentsDeleted: 0, documentsKept: 0 });
  });

  it('walks every page, passing the continuation token to the next call', async () => {
    mockListPage
      .mockResolvedValueOnce({
        objects: [{ key: `${KEY_PREFIX}a/b/one`, lastModified: daysAgo(70) }],
        nextContinuationToken: 'page-2',
      })
      .mockResolvedValueOnce({
        objects: [{ key: `${KEY_PREFIX}a/b/two`, lastModified: daysAgo(70) }],
        nextContinuationToken: undefined,
      });

    const result = await runProjectDocumentRetentionSweep(NOW);

    expect(mockListPage).toHaveBeenNthCalledWith(1, undefined);
    expect(mockListPage).toHaveBeenNthCalledWith(2, 'page-2');
    expect(result.documentsDeleted).toBe(2);
  });

  it('keeps page-1 counts when a later page listing throws', async () => {
    mockListPage
      .mockResolvedValueOnce({
        objects: [{ key: `${KEY_PREFIX}a/b/one`, lastModified: daysAgo(70) }],
        nextContinuationToken: 'page-2',
      })
      .mockRejectedValueOnce(new Error('AccessDenied'));

    const result = await runProjectDocumentRetentionSweep(NOW);

    expect(result).toMatchObject({ documentsDeleted: 1, failedPasses: ['documents'] });
  });

  it('counts a failed delete and keeps deleting the rest', async () => {
    const keys = ['one', 'two', 'three'].map((leaf) => `${KEY_PREFIX}a/b/${leaf}`);
    onePage(keys.map((key) => ({ key, lastModified: daysAgo(80) })));
    mockDeleteDocument.mockImplementation(async (key: string) => {
      if (key.endsWith('two')) throw new Error(`boom ${key}`);
    });

    const result = await runProjectDocumentRetentionSweep(NOW);

    expect(mockDeleteDocument).toHaveBeenCalledTimes(3);
    expect(result).toMatchObject({ documentsDeleted: 2, documentsFailed: 1 });
    expect(mockLogger.warn).toHaveBeenCalledWith(
      { errorName: 'Error' },
      'Project document retention delete failed'
    );
  });
});

describe('runProjectDocumentRetentionSweep — environment guard', () => {
  it.each(['development', 'test'])(
    'skips the documents pass (no list call, nothing failed) when NODE_ENV is %s',
    async (env) => {
      vi.stubEnv('NODE_ENV', env);
      mockHardDeleteCreatedBefore.mockResolvedValue(2);

      const result = await runProjectDocumentRetentionSweep(NOW);

      expect(mockListPage).not.toHaveBeenCalled();
      expect(mockDeleteDocument).not.toHaveBeenCalled();
      expect(result).toMatchObject({
        documentsDeleted: 0,
        documentsFailed: 0,
        briefParsesDeleted: 2,
        failedPasses: [],
      });
      expect(mockLogger.info).toHaveBeenCalledWith(
        'Project document retention documents pass skipped outside production'
      );
    }
  );

  it('runs the documents pass when NODE_ENV is production', async () => {
    await runProjectDocumentRetentionSweep(NOW);

    expect(mockListPage).toHaveBeenCalledTimes(1);
  });
});

describe('runProjectDocumentRetentionSweep — brief parse pass', () => {
  it('hard-deletes parses created before now minus 60 days', async () => {
    mockHardDeleteCreatedBefore.mockResolvedValue(4);

    const result = await runProjectDocumentRetentionSweep(NOW);

    expect(mockHardDeleteCreatedBefore).toHaveBeenCalledWith(daysAgo(60));
    expect(result.briefParsesDeleted).toBe(4);
    expect(result.failedPasses).toEqual([]);
  });

  it('still runs when the documents pass throws, and records the failed pass', async () => {
    mockListPage.mockRejectedValue(new Error(`AccessDenied ${KEY_PREFIX}secret`));
    mockHardDeleteCreatedBefore.mockResolvedValue(2);

    const result = await runProjectDocumentRetentionSweep(NOW);

    expect(result).toMatchObject({ briefParsesDeleted: 2, failedPasses: ['documents'] });
    expect(mockLogger.error).toHaveBeenCalledWith(
      { pass: 'documents', errorName: 'Error' },
      'Retention pass failed'
    );
  });

  it('records the brief_parses pass when the repository throws', async () => {
    mockHardDeleteCreatedBefore.mockRejectedValue(new Error('db down'));

    const result = await runProjectDocumentRetentionSweep(NOW);

    expect(result.failedPasses).toEqual(['brief_parses']);
  });
});

describe('logging', () => {
  it('logs counts only and never an R2 key', async () => {
    const aged = { key: `${KEY_PREFIX}company/user/object`, lastModified: daysAgo(70) };
    onePage([aged]);
    mockDeleteDocument.mockRejectedValue(new Error(`failed ${aged.key}`));
    mockHardDeleteCreatedBefore.mockResolvedValue(1);

    await runProjectDocumentRetentionSweep(NOW);

    const logged = JSON.stringify([
      ...mockLogger.info.mock.calls,
      ...mockLogger.warn.mock.calls,
      ...mockLogger.error.mock.calls,
    ]);
    expect(logged).not.toContain(KEY_PREFIX);
    expect(mockLogger.info).toHaveBeenCalledWith(
      {
        documentsDeleted: 0,
        documentsKept: 0,
        documentsFailed: 1,
        briefParsesDeleted: 1,
        failedPasses: [],
      },
      'Project document retention sweep complete'
    );
  });
});

describe('startProjectDocumentRetentionSweepWorker (processor)', () => {
  async function runProcessor(): Promise<{ jobLog: ReturnType<typeof vi.fn> }> {
    startProjectDocumentRetentionSweepWorker();
    const processor = capturedWorker.fn;
    if (processor === undefined) throw new Error('Worker processor was never captured');
    const jobLog = vi.fn().mockResolvedValue(undefined);
    await processor({ log: jobLog });
    return { jobLog };
  }

  it('resolves and logs counts only when every pass succeeds', async () => {
    mockHardDeleteCreatedBefore.mockResolvedValue(3);

    const { jobLog } = await runProcessor();

    expect(jobLog).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(jobLog.mock.calls)).not.toContain(KEY_PREFIX);
    expect(jobLog.mock.calls[0]?.[0]).toContain('3 brief parses deleted');
  });

  it('rejects so BullMQ marks the run failed when a pass failed', async () => {
    mockListPage.mockRejectedValue(new Error('AccessDenied'));

    await expect(runProcessor()).rejects.toThrow(
      'Project document retention sweep incomplete: documents'
    );
  });
});

describe('registerProjectDocumentRetentionSweepCron', () => {
  it('registers the daily cron with no custom jobId', async () => {
    await registerProjectDocumentRetentionSweepCron();

    expect(mockQueueAdd).toHaveBeenCalledTimes(1);
    const [name, , opts] = mockQueueAdd.mock.calls[0] ?? [];
    expect(name).toBe('sweep');
    expect(opts).toEqual({
      repeat: { pattern: PROJECT_DOCUMENT_RETENTION_SWEEP_CRON },
      removeOnComplete: true,
    });
    expect(opts).not.toHaveProperty('jobId');
    expect(PROJECT_DOCUMENT_RETENTION_SWEEP_QUEUE).toBe('project-document-retention-sweep');
  });
});
