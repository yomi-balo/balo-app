import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('server-only', () => ({}));

const mockListForRequest = vi.fn();
vi.mock('@balo/db', () => ({
  inboundEmailRepliesRepository: {
    listForRequest: (...args: unknown[]) => mockListForRequest(...args),
  },
}));

const mockHasPlatformCapability = vi.fn();
vi.mock('@/lib/authz/platform', async () => {
  const actual =
    await vi.importActual<typeof import('@/lib/authz/platform')>('@/lib/authz/platform');
  return {
    ...actual,
    hasPlatformCapability: (...args: unknown[]) => mockHasPlatformCapability(...args),
  };
});

import type { SessionUser } from '@/lib/auth/session';
import { PLATFORM_CAPABILITIES } from '@/lib/authz/platform';
import { loadEmailReplies } from './load-email-replies';

const REQUEST_ID = 'a0000000-0000-4000-8000-000000000001';
const STAFF = { id: 'staff-1', platformRole: 'admin' } as SessionUser;

function storedReply(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: 'reply-1',
    senderAddress: 'dana@northwind.test',
    senderName: 'Dana Lee',
    senderClass: 'contact',
    status: 'filed',
    subject: 'Re: Proposal',
    body: 'Looks good.',
    sentAt: null,
    receivedAt: new Date('2026-12-01T03:00:00.000Z'),
    attachments: [],
    ...overrides,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  mockHasPlatformCapability.mockReturnValue(true);
  mockListForRequest.mockResolvedValue([]);
});

describe('loadEmailReplies', () => {
  it('returns null without the capability and never reads the repository', async () => {
    mockHasPlatformCapability.mockReturnValue(false);

    const result = await loadEmailReplies(STAFF, REQUEST_ID);

    expect(result).toBeNull();
    expect(mockListForRequest).not.toHaveBeenCalled();
  });

  it('gates on VIEW_REQUEST_EMAIL_REPLIES specifically', async () => {
    await loadEmailReplies(STAFF, REQUEST_ID);

    expect(mockHasPlatformCapability).toHaveBeenCalledWith(
      STAFF,
      PLATFORM_CAPABILITIES.VIEW_REQUEST_EMAIL_REPLIES
    );
  });

  it('returns an empty list when the request has no replies', async () => {
    expect(await loadEmailReplies(STAFF, REQUEST_ID)).toEqual([]);
    expect(mockListForRequest).toHaveBeenCalledWith(REQUEST_ID);
  });

  it('projects a reply into the view shape', async () => {
    mockListForRequest.mockResolvedValue([storedReply()]);

    expect(await loadEmailReplies(STAFF, REQUEST_ID)).toEqual([
      {
        id: 'reply-1',
        senderName: 'Dana Lee',
        senderAddress: 'dana@northwind.test',
        held: false,
        subject: 'Re: Proposal',
        body: 'Looks good.',
        sentAtIso: null,
        receivedAtIso: '2026-12-01T03:00:00.000Z',
        attachments: [],
      },
    ]);
  });

  it('projects the sender-supplied sent time next to the received time', async () => {
    mockListForRequest.mockResolvedValue([
      storedReply({ sentAt: new Date('2026-12-01T02:58:00.000Z') }),
    ]);

    const [view] = (await loadEmailReplies(STAFF, REQUEST_ID)) ?? [];

    expect(view?.sentAtIso).toBe('2026-12-01T02:58:00.000Z');
    expect(view?.receivedAtIso).toBe('2026-12-01T03:00:00.000Z');
  });

  it('falls back to the address when the sender has no display name', async () => {
    mockListForRequest.mockResolvedValue([storedReply({ senderName: null })]);

    const [view] = (await loadEmailReplies(STAFF, REQUEST_ID)) ?? [];

    expect(view?.senderName).toBe('dana@northwind.test');
  });

  it('marks a held reply', async () => {
    mockListForRequest.mockResolvedValue([storedReply({ status: 'held' })]);

    const [view] = (await loadEmailReplies(STAFF, REQUEST_ID)) ?? [];

    expect(view?.held).toBe(true);
  });

  it('projects attachments without any object key or token, preferring the stored size', async () => {
    mockListForRequest.mockResolvedValue([
      storedReply({
        attachments: [
          {
            id: 'att-1',
            fileName: 'scope.pdf',
            contentType: 'application/pdf',
            declaredSizeBytes: 900,
            sizeBytes: 1000,
            status: 'stored',
            r2Key: 'inbound-email/x/y',
            providerDownloadToken: 'secret',
          },
          {
            id: 'att-2',
            fileName: 'notes.txt',
            contentType: 'text/plain',
            declaredSizeBytes: 50,
            sizeBytes: null,
            status: 'pending',
          },
        ],
      }),
    ]);

    const [view] = (await loadEmailReplies(STAFF, REQUEST_ID)) ?? [];

    expect(view?.attachments).toEqual([
      { id: 'att-1', fileName: 'scope.pdf', sizeBytes: 1000, status: 'stored' },
      { id: 'att-2', fileName: 'notes.txt', sizeBytes: 50, status: 'pending' },
    ]);
    expect(JSON.stringify(view)).not.toContain('inbound-email/x/y');
    expect(JSON.stringify(view)).not.toContain('secret');
  });

  it('lets a repository failure propagate', async () => {
    mockListForRequest.mockRejectedValue(new Error('db down'));

    await expect(loadEmailReplies(STAFF, REQUEST_ID)).rejects.toThrow('db down');
  });
});
