import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('server-only', () => ({}));

const { mockSend, mockGetSignedUrl, mockWarn } = vi.hoisted(() => ({
  mockSend: vi.fn(),
  mockGetSignedUrl: vi.fn(),
  mockWarn: vi.fn(),
}));

vi.mock('@/lib/storage/r2', () => ({
  r2Client: { send: mockSend },
  R2_BUCKET: 'test-bucket',
  R2_PUBLIC_URL: 'https://cdn.test',
}));

vi.mock('@aws-sdk/client-s3', () => ({
  PutObjectCommand: class {
    input: Record<string, unknown>;
    constructor(input: Record<string, unknown>) {
      this.input = input;
    }
  },
  GetObjectCommand: class {
    input: Record<string, unknown>;
    constructor(input: Record<string, unknown>) {
      this.input = input;
    }
  },
  DeleteObjectCommand: class {
    input: Record<string, unknown>;
    constructor(input: Record<string, unknown>) {
      this.input = input;
    }
  },
  HeadObjectCommand: class {
    input: Record<string, unknown>;
    constructor(input: Record<string, unknown>) {
      this.input = input;
    }
  },
  CopyObjectCommand: class {
    input: Record<string, unknown>;
    constructor(input: Record<string, unknown>) {
      this.input = input;
    }
  },
}));

vi.mock('@aws-sdk/s3-request-presigner', () => ({
  getSignedUrl: (...args: unknown[]) => mockGetSignedUrl(...args),
}));

vi.mock('@/lib/logging', () => ({
  log: { info: vi.fn(), warn: mockWarn, error: vi.fn() },
}));

vi.mock('@/lib/storage/conversation-file', () => ({
  CONVERSATION_FILE_PREFIX: 'conversation-files/',
}));

vi.mock('@/lib/storage/meeting-file', () => ({
  MEETING_FILE_PREFIX: 'meeting-files/',
}));

import {
  generateProjectDocumentKey,
  createPresignedProjectDocumentUpload,
  createPresignedProjectDocumentDownload,
  deleteProjectDocumentFromR2,
  copyCaseFileIntoProjectDocuments,
  headProjectDocument,
  MAX_DOCUMENT_BYTES,
  PROJECT_DOCUMENT_PREFIX,
} from './project-document';

const COMPANY = 'company-1';
const USER = 'user-1';

describe('project-document storage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe('generateProjectDocumentKey', () => {
    it('scopes the key to company + user under the project-documents prefix', () => {
      const key = generateProjectDocumentKey(COMPANY, USER);
      expect(key.startsWith(`${PROJECT_DOCUMENT_PREFIX}${COMPANY}/${USER}/`)).toBe(true);
    });

    it('generates a unique suffix per call', () => {
      const a = generateProjectDocumentKey(COMPANY, USER);
      const b = generateProjectDocumentKey(COMPANY, USER);
      expect(a).not.toBe(b);
    });
  });

  describe('createPresignedProjectDocumentUpload', () => {
    it('presigns an allowed content type and returns url + key', async () => {
      mockGetSignedUrl.mockResolvedValue('https://signed.example/put');
      const result = await createPresignedProjectDocumentUpload(COMPANY, USER, 'application/pdf');
      expect(result.presignedUrl).toBe('https://signed.example/put');
      expect(result.key.startsWith(`${PROJECT_DOCUMENT_PREFIX}${COMPANY}/${USER}/`)).toBe(true);
      expect(mockGetSignedUrl).toHaveBeenCalledOnce();
    });

    it('rejects a disallowed content type without presigning', async () => {
      await expect(
        createPresignedProjectDocumentUpload(COMPANY, USER, 'text/html')
      ).rejects.toThrow(/Invalid content type/);
      expect(mockGetSignedUrl).not.toHaveBeenCalled();
    });

    it('accepts every allow-listed image and text type', async () => {
      mockGetSignedUrl.mockResolvedValue('https://signed');
      for (const type of ['image/png', 'image/jpeg', 'image/webp', 'text/plain', 'text/vtt']) {
        await expect(
          createPresignedProjectDocumentUpload(COMPANY, USER, type)
        ).resolves.toHaveProperty('key');
      }
    });
  });

  describe('createPresignedProjectDocumentDownload', () => {
    it('presigns a GET with an attachment disposition naming the stored file', async () => {
      mockGetSignedUrl.mockResolvedValue('https://r2.test/get');

      const url = await createPresignedProjectDocumentDownload(
        'project-documents/c/u/k',
        'NDC "brief"\n.pdf'
      );

      expect(url).toBe('https://r2.test/get');
      const [, command, options] = mockGetSignedUrl.mock.calls[0] as [
        unknown,
        { input: Record<string, unknown> },
        { expiresIn: number },
      ];
      expect(command.input).toEqual({
        Bucket: 'test-bucket',
        Key: 'project-documents/c/u/k',
        ResponseContentDisposition: 'attachment; filename="NDC _brief__.pdf"',
      });
      expect(options).toEqual({ expiresIn: 300 });
    });

    it('serves a text file as an attachment, never inline', async () => {
      mockGetSignedUrl.mockResolvedValue('https://r2.test/get');

      await createPresignedProjectDocumentDownload('project-documents/c/u/k', 'call.vtt');

      const [, command] = mockGetSignedUrl.mock.calls[0] as [
        unknown,
        { input: Record<string, unknown> },
      ];
      expect(String(command.input.ResponseContentDisposition)).toMatch(/^attachment/);
      expect(command.input.ResponseContentDisposition).toContain('call.vtt');
    });

    it('refuses a key outside the project-documents space', async () => {
      await expect(
        createPresignedProjectDocumentDownload('request-files/r/u/k', 'x.pdf')
      ).rejects.toThrow('outside the project-documents space');
      expect(mockGetSignedUrl).not.toHaveBeenCalled();
    });
  });

  describe('deleteProjectDocumentFromR2', () => {
    it('deletes a key under the project-documents prefix', async () => {
      mockSend.mockResolvedValue({});
      await deleteProjectDocumentFromR2(`${PROJECT_DOCUMENT_PREFIX}${COMPANY}/${USER}/abc`);
      expect(mockSend).toHaveBeenCalledOnce();
    });

    it('refuses to delete a key outside the prefix (guard)', async () => {
      await deleteProjectDocumentFromR2('avatars/user-1/x.webp');
      expect(mockSend).not.toHaveBeenCalled();
    });

    it('swallows + warns on R2 failure (best-effort)', async () => {
      mockSend.mockRejectedValue(new Error('R2 down'));
      await expect(
        deleteProjectDocumentFromR2(`${PROJECT_DOCUMENT_PREFIX}${COMPANY}/${USER}/abc`)
      ).resolves.toBeUndefined();
      expect(mockWarn).toHaveBeenCalled();
    });

    // BAL-708 — neither the key nor the vendor message (which can echo it) may reach the logs.
    it('logs only the S3 code and status on failure, never the key or the vendor message', async () => {
      const key = `${PROJECT_DOCUMENT_PREFIX}${COMPANY}/${USER}/abc`;
      const failure = Object.assign(new Error(`AccessDenied: ${key}`), {
        name: 'AccessDenied',
        $metadata: { httpStatusCode: 403 },
      });
      mockSend.mockRejectedValue(failure);

      await deleteProjectDocumentFromR2(key);

      expect(mockWarn).toHaveBeenCalledWith('Failed to delete project document from R2', {
        errorName: 'AccessDenied',
        httpStatus: 403,
      });
      expect(JSON.stringify(mockWarn.mock.calls)).not.toContain(key);
      expect(JSON.stringify(mockWarn.mock.calls)).not.toContain('abc');
    });

    it('logs "unknown" for a non-Error rejection', async () => {
      mockSend.mockRejectedValue('boom');
      await deleteProjectDocumentFromR2(`${PROJECT_DOCUMENT_PREFIX}${COMPANY}/${USER}/abc`);
      expect(mockWarn).toHaveBeenCalledWith('Failed to delete project document from R2', {
        errorName: 'unknown',
        httpStatus: null,
      });
    });
  });

  it('exposes the documented size limit', () => {
    expect(MAX_DOCUMENT_BYTES).toBe(5 * 1024 * 1024);
  });

  describe('copyCaseFileIntoProjectDocuments', () => {
    const SRC_CONVERSATION = `conversation-files/conv-1/${USER}/stored-object`;
    const SRC_MEETING = `meeting-files/meeting-1/${USER}/stored-object`;
    const DEST = `${PROJECT_DOCUMENT_PREFIX}${COMPANY}/${USER}/copied-object`;

    it('copies a conversation file into the project-documents prefix', async () => {
      mockSend.mockResolvedValue({});
      await copyCaseFileIntoProjectDocuments(SRC_CONVERSATION, DEST);
      expect(mockSend).toHaveBeenCalledOnce();
    });

    it('copies a meeting file into the project-documents prefix', async () => {
      mockSend.mockResolvedValue({});
      await copyCaseFileIntoProjectDocuments(SRC_MEETING, DEST);
      expect(mockSend).toHaveBeenCalledOnce();
    });

    it('refuses a source outside the case-files space (guard)', async () => {
      await expect(
        copyCaseFileIntoProjectDocuments(`${PROJECT_DOCUMENT_PREFIX}other/x/y`, DEST)
      ).rejects.toThrow(/case-files space/);
      expect(mockSend).not.toHaveBeenCalled();
    });

    it('refuses a destination outside the project-documents space (guard)', async () => {
      await expect(
        copyCaseFileIntoProjectDocuments(SRC_CONVERSATION, 'conversation-files/other/x/y')
      ).rejects.toThrow(/project-documents space/);
      expect(mockSend).not.toHaveBeenCalled();
    });

    it('rethrows (does not swallow) on R2 failure, unlike the delete path', async () => {
      mockSend.mockRejectedValue(new Error('R2 down'));
      await expect(copyCaseFileIntoProjectDocuments(SRC_CONVERSATION, DEST)).rejects.toThrow(
        'R2 down'
      );
      expect(mockWarn).toHaveBeenCalled();
    });

    // Never log or throw the R2 key, only the source origin + message.
    it('logs the source origin and error message on failure, never the keys', async () => {
      mockSend.mockRejectedValue(new Error('R2 down'));
      await expect(copyCaseFileIntoProjectDocuments(SRC_CONVERSATION, DEST)).rejects.toThrow(
        'R2 down'
      );
      expect(mockWarn).toHaveBeenCalledWith('Failed to copy case file into project documents', {
        sourceOrigin: 'conversation',
        errorName: 'Error',
        httpStatus: null,
      });
      const [, context] = mockWarn.mock.calls[0] as [string, Record<string, unknown>];
      expect(context).not.toHaveProperty('srcKey');
      expect(context).not.toHaveProperty('destKey');
    });

    it('tags a meeting-sourced failure with the meeting origin', async () => {
      mockSend.mockRejectedValue(new Error('R2 down'));
      await expect(copyCaseFileIntoProjectDocuments(SRC_MEETING, DEST)).rejects.toThrow('R2 down');
      expect(mockWarn).toHaveBeenCalledWith('Failed to copy case file into project documents', {
        sourceOrigin: 'meeting',
        errorName: 'Error',
        httpStatus: null,
      });
    });

    it('the guard errors never include the key', async () => {
      const badSrc = `${PROJECT_DOCUMENT_PREFIX}other/x/y`;
      let srcError: unknown;
      try {
        await copyCaseFileIntoProjectDocuments(badSrc, DEST);
      } catch (error) {
        srcError = error;
      }
      expect(srcError).toBeInstanceOf(Error);
      expect((srcError as Error).message).not.toContain(badSrc);

      const badDest = 'conversation-files/other/x/y';
      let destError: unknown;
      try {
        await copyCaseFileIntoProjectDocuments(SRC_CONVERSATION, badDest);
      } catch (error) {
        destError = error;
      }
      expect(destError).toBeInstanceOf(Error);
      expect((destError as Error).message).not.toContain(badDest);
    });
  });

  describe('headProjectDocument', () => {
    const KEY = `${PROJECT_DOCUMENT_PREFIX}${COMPANY}/${USER}/obj`;

    it('returns present when HEAD succeeds', async () => {
      mockSend.mockResolvedValue({});
      expect(await headProjectDocument(KEY)).toBe('present');
      expect(mockSend.mock.calls[0]?.[0].input).toEqual({ Bucket: 'test-bucket', Key: KEY });
    });

    it.each([
      ['NoSuchKey name', { name: 'NoSuchKey' }],
      ['NotFound name', { name: 'NotFound' }],
      ['404 status', { name: 'Other', $metadata: { httpStatusCode: 404 } }],
    ])('returns missing for a %s', async (_label, error) => {
      mockSend.mockRejectedValue(error);
      expect(await headProjectDocument(KEY)).toBe('missing');
    });

    it('rethrows any other failure', async () => {
      const error = { name: 'InternalError', $metadata: { httpStatusCode: 500 } };
      mockSend.mockRejectedValue(error);
      await expect(headProjectDocument(KEY)).rejects.toBe(error);
    });

    it('refuses a key outside the space without calling send, never naming the key', async () => {
      const bad = 'conversation-files/other/x/y';
      await expect(headProjectDocument(bad)).rejects.toThrow(
        'Refusing to check a key outside the project-documents space'
      );
      expect(mockSend).not.toHaveBeenCalled();
    });
  });
});
