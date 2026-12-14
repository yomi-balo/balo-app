import { describe, it, expect, vi, beforeEach } from 'vitest';
import { log } from '@/lib/logging';

// BAL-568 — the seams re-read the LIVE `users` row; this suite is not about that gate.
vi.mock('@/lib/auth/live-user', async () => (await import('@/test/live-user-double')).mock);

vi.mock('server-only', () => ({}));

const mockDelete = vi.fn();
vi.mock('@/lib/storage/project-document', () => ({
  deleteProjectDocumentFromR2: (...args: unknown[]) => mockDelete(...args),
  PROJECT_DOCUMENT_PREFIX: 'project-documents/',
}));

let mockSessionObj: Record<string, unknown>;
vi.mock('@/lib/auth/session', () => ({
  getSession: vi.fn(() => Promise.resolve(mockSessionObj)),
}));

import { removeProjectDocumentAction } from './remove-project-document';

const USER_ID = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const COMPANY_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const DOC_ID = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const OTHER_COMPANY_ID = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
const OTHER_USER_ID = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';
const OWN_KEY = `project-documents/${COMPANY_ID}/${USER_ID}/${DOC_ID}`;

describe('removeProjectDocumentAction', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockSessionObj = { user: { id: USER_ID, onboardingCompleted: true, companyId: COMPANY_ID } };
    mockDelete.mockResolvedValue(undefined);
  });

  it('throws when unauthenticated', async () => {
    mockSessionObj = {};
    await expect(removeProjectDocumentAction({ key: OWN_KEY })).rejects.toThrow('Unauthorized');
  });

  it('deletes a key owned by the session company + user', async () => {
    const result = await removeProjectDocumentAction({ key: OWN_KEY });
    expect(mockDelete).toHaveBeenCalledWith(OWN_KEY);
    expect(result).toEqual({ success: true });
  });

  it('refuses a key scoped to another company/user', async () => {
    const result = await removeProjectDocumentAction({
      key: `project-documents/${OTHER_COMPANY_ID}/${OTHER_USER_ID}/${DOC_ID}`,
    });
    expect(result).toEqual({ success: false, error: 'Invalid upload key.' });
    expect(mockDelete).not.toHaveBeenCalled();
  });

  it('refuses a ..-traversal key under the session’s own prefix', async () => {
    const result = await removeProjectDocumentAction({
      key: `project-documents/${COMPANY_ID}/${USER_ID}/../../${OTHER_COMPANY_ID}/${OTHER_USER_ID}/${DOC_ID}`,
    });
    expect(result).toEqual({ success: false, error: 'Invalid upload key.' });
    expect(mockDelete).not.toHaveBeenCalled();
  });

  // BAL-708 — an R2 object key is never logged (BAL-254 plan §12.10); the ids go in their own fields.
  function loggedText(): string {
    return JSON.stringify([
      ...vi.mocked(log.info).mock.calls,
      ...vi.mocked(log.warn).mock.calls,
      ...vi.mocked(log.error).mock.calls,
    ]);
  }

  it('logs the user and company but never the key on success', async () => {
    await removeProjectDocumentAction({ key: OWN_KEY });
    expect(log.info).toHaveBeenCalledWith('Project document removed', {
      userId: USER_ID,
      companyId: COMPANY_ID,
    });
    expect(loggedText()).not.toContain(OWN_KEY);
    expect(loggedText()).not.toContain(DOC_ID);
  });

  it('never logs the key on failure either, even when the error text echoes it', async () => {
    mockDelete.mockRejectedValue(new Error(`NoSuchKey: ${OWN_KEY}`));
    await removeProjectDocumentAction({ key: OWN_KEY });
    expect(log.error).toHaveBeenCalledTimes(1);
    expect(loggedText()).not.toContain(OWN_KEY);
    expect(loggedText()).not.toContain(DOC_ID);
  });

  it('returns a friendly error and logs when delete throws', async () => {
    mockDelete.mockRejectedValue(new Error('R2 down'));
    const result = await removeProjectDocumentAction({ key: OWN_KEY });
    expect(result).toEqual({
      success: false,
      error: 'Failed to remove document. Please try again.',
    });
    expect(log.error).toHaveBeenCalledWith(
      'Failed to remove project document',
      expect.objectContaining({ errorName: 'Error' })
    );
  });
});
