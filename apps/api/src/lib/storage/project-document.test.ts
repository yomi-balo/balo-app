import { describe, it, expect, vi, beforeEach } from 'vitest';

const { mockSend } = vi.hoisted(() => ({ mockSend: vi.fn() }));

vi.mock('./r2.js', () => ({ r2Client: { send: mockSend }, R2_BUCKET: 'test-bucket' }));

import { listProjectDocumentPage, deleteProjectDocument } from './project-document.js';

const COMPANY = '11111111-1111-4111-8111-111111111111';
const USER = '22222222-2222-4222-8222-222222222222';
const OBJECT = '33333333-3333-4333-8333-333333333333';
const KEY = `project-documents/${COMPANY}/${USER}/${OBJECT}`;

beforeEach(() => {
  mockSend.mockReset();
});

describe('listProjectDocumentPage', () => {
  it('sends the fixed prefix, maps entries and drops incomplete or foreign ones', async () => {
    const lastModified = new Date('2026-01-01T00:00:00Z');
    mockSend.mockResolvedValue({
      Contents: [
        { Key: KEY, LastModified: lastModified },
        { Key: `project-documents/${COMPANY}/${USER}/${COMPANY}` },
        { Key: 'project-documents/no-date' },
        { Key: `project-documents/${COMPANY}/${USER}/../${OBJECT}`, LastModified: lastModified },
        { Key: 'project-documents/c/u/o', LastModified: lastModified },
        { LastModified: lastModified },
        { Key: 'inbound-email/x', LastModified: lastModified },
      ],
      IsTruncated: false,
    });

    const page = await listProjectDocumentPage();

    expect(page).toEqual({
      objects: [{ key: KEY, lastModified }],
      nextContinuationToken: undefined,
    });
    expect(mockSend.mock.calls[0]?.[0].input).toMatchObject({
      Bucket: 'test-bucket',
      Prefix: 'project-documents/',
    });
  });

  it('passes the continuation token through and returns the next one when truncated', async () => {
    mockSend.mockResolvedValue({ IsTruncated: true, NextContinuationToken: 'next' });

    const page = await listProjectDocumentPage('prev');

    expect(mockSend.mock.calls[0]?.[0].input).toMatchObject({ ContinuationToken: 'prev' });
    expect(page).toEqual({ objects: [], nextContinuationToken: 'next' });
  });
});

describe('deleteProjectDocument', () => {
  it('refuses a key outside the project-documents space without calling send', async () => {
    await expect(deleteProjectDocument('inbound-email/x')).rejects.toThrow(
      'Refusing to delete a key outside the project-documents space'
    );
    expect(mockSend).not.toHaveBeenCalled();
  });

  it.each([
    ['a prefix-only key', 'project-documents/'],
    ['a traversal key', `project-documents/${COMPANY}/${USER}/../../secret`],
    ['a non-uuid key', 'project-documents/c/u/o'],
  ])('refuses %s without calling send', async (_label, key) => {
    await expect(deleteProjectDocument(key)).rejects.toThrow(
      'Refusing to delete a key outside the project-documents space'
    );
    expect(mockSend).not.toHaveBeenCalled();
  });

  it('sends a DeleteObject with the bucket and key for an inside key', async () => {
    mockSend.mockResolvedValue({});

    await deleteProjectDocument(KEY);

    expect(mockSend.mock.calls[0]?.[0].input).toEqual({ Bucket: 'test-bucket', Key: KEY });
  });
});
