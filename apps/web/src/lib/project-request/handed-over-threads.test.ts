import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

const mocks = vi.hoisted(() => ({
  findRetainedById: vi.fn(),
  listHandedOverByRequest: vi.fn(),
  conversationIdsForContexts: vi.fn(),
  listThreadSummaries: vi.fn(),
  findDisplayProfileById: vi.fn(),
  findNamesByIds: vi.fn(),
}));

vi.mock('@balo/db', () => ({
  conversationContextKey: (ref: { contextType: string; contextId: string }) =>
    `${ref.contextType}:${ref.contextId}`,
  conversationsRepository: {
    conversationIdsForContexts: (...a: unknown[]) => mocks.conversationIdsForContexts(...a),
    listThreadSummaries: (...a: unknown[]) => mocks.listThreadSummaries(...a),
  },
  expertsRepository: {
    findDisplayProfileById: (...a: unknown[]) => mocks.findDisplayProfileById(...a),
  },
  usersRepository: { findNamesByIds: (...a: unknown[]) => mocks.findNamesByIds(...a) },
  requestExpertRelationshipsRepository: {
    findRetainedById: (...a: unknown[]) => mocks.findRetainedById(...a),
    listHandedOverByRequest: (...a: unknown[]) => mocks.listHandedOverByRequest(...a),
  },
}));

import {
  findReadableHandedOverTrack,
  loadHandedOverThreads,
  loadRetiredExpert,
} from './handed-over-threads';
import { log } from '@/lib/logging';

const REQUEST_ID = 'req-1';
const VIEWER = 'user-client';
const OPENED = new Date('2026-12-01T00:00:00Z');
const HANDED_OVER = new Date('2026-12-10T00:00:00Z');

function track(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: 'rel-old',
    projectRequestId: REQUEST_ID,
    expertProfileId: 'profile-old',
    status: 'proposal_submitted',
    invitedAt: new Date('2026-11-28T00:00:00Z'),
    openedAt: OPENED,
    handedOverAt: HANDED_OVER,
    ...overrides,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.findDisplayProfileById.mockResolvedValue({ id: 'profile-old', userId: 'user-former' });
  mocks.findNamesByIds.mockResolvedValue([
    { id: 'user-former', firstName: 'Sam', lastName: 'Okafor' },
  ]);
  mocks.listHandedOverByRequest.mockResolvedValue([track()]);
  mocks.conversationIdsForContexts.mockResolvedValue(new Map([['relationship:rel-old', 'conv-1']]));
  mocks.listThreadSummaries.mockResolvedValue([]);
});

describe('loadRetiredExpert', () => {
  it('names the retired expert by user id and full name', async () => {
    expect(await loadRetiredExpert('profile-old')).toEqual({
      userId: 'user-former',
      name: 'Sam Okafor',
    });
  });

  it('is undefined when the profile no longer resolves', async () => {
    mocks.findDisplayProfileById.mockResolvedValue(undefined);

    expect(await loadRetiredExpert('profile-old')).toBeUndefined();
  });

  it('falls back to a neutral name when the user has none', async () => {
    mocks.findNamesByIds.mockResolvedValue([]);

    expect(await loadRetiredExpert('profile-old')).toEqual({
      userId: 'user-former',
      name: 'Former expert',
    });
  });
});

describe('findReadableHandedOverTrack', () => {
  it('returns a handed-over, opened track of the request', async () => {
    mocks.findRetainedById.mockResolvedValue(track());

    expect(await findReadableHandedOverTrack(REQUEST_ID, 'rel-old')).toMatchObject({
      id: 'rel-old',
    });
  });

  it.each([
    ['missing', undefined],
    ['on another request', track({ projectRequestId: 'req-other' })],
    ['still live', track({ handedOverAt: null })],
    ['never opened', track({ openedAt: null })],
  ])('refuses a track that is %s', async (_label, row) => {
    mocks.findRetainedById.mockResolvedValue(row);

    expect(await findReadableHandedOverTrack(REQUEST_ID, 'rel-old')).toBeUndefined();
  });
});

describe('loadHandedOverThreads', () => {
  it('builds a read-only thread per provisioned handed-over track', async () => {
    mocks.listThreadSummaries.mockResolvedValue([
      {
        conversationId: 'conv-1',
        latestMessage: {
          id: 'm1',
          body: '<p>Here is my proposal</p>',
          createdAt: new Date('2026-12-05T00:00:00Z'),
          senderUserId: 'user-former',
          senderFirstName: 'Sam',
          requestSharedFileId: null,
        },
        latestInboundActivityAt: new Date('2026-12-05T00:00:00Z'),
        latestOutboundMessageAt: new Date('2026-12-04T00:00:00Z'),
        fileCount: 2,
        lastReadAt: null,
      },
    ]);

    const [thread] = await loadHandedOverThreads(REQUEST_ID, VIEWER);

    expect(thread?.expert).toEqual({ userId: 'user-former', name: 'Sam Okafor' });
    expect(thread?.view).toMatchObject({
      relationshipId: 'rel-old',
      conversationId: 'conv-1',
      expertName: 'Sam Okafor',
      expertFirstName: 'Sam',
      expertInitials: 'SO',
      expertUsername: null,
      stage: 'handed_over',
      latestMessageFromExpert: true,
      latestMessageFromViewer: false,
      viewerHasSentMessage: true,
      fileCount: 2,
      upcomingCalls: [],
      changeRequest: null,
      availabilitySharedAtIso: null,
      eoiHtml: null,
    });
  });

  it('never marks the record unread, whatever the inbound activity', async () => {
    mocks.listThreadSummaries.mockResolvedValue([
      {
        conversationId: 'conv-1',
        latestMessage: null,
        latestInboundActivityAt: new Date('2026-12-05T00:00:00Z'),
        latestOutboundMessageAt: null,
        fileCount: 0,
        lastReadAt: null,
      },
    ]);

    const [thread] = await loadHandedOverThreads(REQUEST_ID, VIEWER);

    expect(thread?.view.unread).toBe(false);
  });

  it('returns nothing, and reads no conversation, when no track was handed over', async () => {
    mocks.listHandedOverByRequest.mockResolvedValue([]);

    expect(await loadHandedOverThreads(REQUEST_ID, VIEWER)).toEqual([]);
    expect(mocks.conversationIdsForContexts).not.toHaveBeenCalled();
  });

  it('leaves out a track that never opened and one with no conversation', async () => {
    mocks.listHandedOverByRequest.mockResolvedValue([
      track({ id: 'rel-unopened', openedAt: null }),
      track({ id: 'rel-no-thread', expertProfileId: 'profile-2' }),
      track(),
    ]);

    const threads = await loadHandedOverThreads(REQUEST_ID, VIEWER);

    expect(threads.map((t) => t.view.relationshipId)).toEqual(['rel-old']);
  });

  it('names an unresolvable expert neutrally and warns', async () => {
    mocks.findDisplayProfileById.mockResolvedValue(undefined);

    const [thread] = await loadHandedOverThreads(REQUEST_ID, VIEWER);

    expect(thread?.view).toMatchObject({ expertName: 'Former expert', expertInitials: 'EX' });
    expect(log.warn).toHaveBeenCalledWith(
      'Handed-over thread expert profile did not resolve',
      expect.objectContaining({ relationshipId: 'rel-old' })
    );
  });

  it('orders threads by invite time', async () => {
    mocks.listHandedOverByRequest.mockResolvedValue([
      track({ id: 'rel-late', invitedAt: new Date('2026-12-02T00:00:00Z') }),
      track({ id: 'rel-early', invitedAt: new Date('2026-11-20T00:00:00Z') }),
    ]);
    mocks.conversationIdsForContexts.mockResolvedValue(
      new Map([
        ['relationship:rel-late', 'conv-late'],
        ['relationship:rel-early', 'conv-early'],
      ])
    );

    const threads = await loadHandedOverThreads(REQUEST_ID, VIEWER);

    expect(threads.map((t) => t.view.relationshipId)).toEqual(['rel-early', 'rel-late']);
  });
});
