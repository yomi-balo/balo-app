import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('server-only', () => ({}));

const mockFindByIdWithRelations = vi.fn();
const mockEnsureForContext = vi.fn();
const mockFindByContext = vi.fn();
const mockResolveClientRecipient = vi.fn();
vi.mock('@balo/db', () => ({
  clientPartyRecipientsRepository: {
    resolveRequestClientRecipient: (...args: unknown[]) => mockResolveClientRecipient(...args),
  },
  projectRequestsRepository: {
    findByIdWithRelations: (...args: unknown[]) => mockFindByIdWithRelations(...args),
  },
  conversationsRepository: {
    ensureForContext: (...args: unknown[]) => mockEnsureForContext(...args),
    findByContext: (...args: unknown[]) => mockFindByContext(...args),
  },
}));

const { mockHolds, mockFindTrack, mockLoadExpert } = vi.hoisted(() => ({
  mockHolds: vi.fn(),
  mockFindTrack: vi.fn(),
  mockLoadExpert: vi.fn(),
}));
vi.mock('./relationship-delivery', () => ({ holdsRelationshipDelivery: mockHolds }));
vi.mock('./handed-over-threads', () => ({
  findReadableHandedOverTrack: mockFindTrack,
  loadRetiredExpert: mockLoadExpert,
}));

import { readHandedOverThreadAccess } from './resolve-handed-over-thread-access';
import type { SessionUser } from '@/lib/auth/session';

const REQUEST_ID = 'a0000000-0000-4000-8000-000000000001';
const REL_ID = 'b0000000-0000-4000-8000-000000000002';
const OTHER_REL_ID = 'b0000000-0000-4000-8000-000000000099';
const EXPERT_PROFILE_ID = 'c0000000-0000-4000-8000-000000000003';
const CLIENT_USER_ID = 'user-client';
const CONVERSATION_ID = 'd0000000-0000-4000-8000-000000000004';
const DENIED = 'You do not have access to this conversation.';

function relationship(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: REL_ID,
    expertProfileId: EXPERT_PROFILE_ID,
    status: 'proposal_submitted',
    invitedAt: new Date(),
    updatedAt: new Date(),
    expertProfile: {
      id: EXPERT_PROFILE_ID,
      user: { id: 'user-expert', firstName: 'Priya', lastName: 'Nair' },
    },
    expressionsOfInterest: [],
    conversationMessages: [],
    ...overrides,
  };
}

function requestGraph(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: REQUEST_ID,
    companyId: 'company-1',
    createdByUserId: CLIENT_USER_ID,
    status: 'proposal_submitted',
    title: 'CPQ implementation',
    relationships: [relationship()],
    ...overrides,
  };
}

function user(overrides: Partial<SessionUser> = {}): SessionUser {
  return {
    id: CLIENT_USER_ID,
    email: 'dana@example.com',
    firstName: 'Dana',
    lastName: 'Whitfield',
    avatarUrl: null,
    activeMode: 'client',
    onboardingCompleted: true,
    platformRole: 'user',
    companyId: 'company-1',
    companyName: 'Northwind',
    companyRole: 'owner',
    ...overrides,
  };
}

const EXPERT_USER = user({
  id: 'user-expert',
  companyId: 'company-expert',
  expertProfileId: EXPERT_PROFILE_ID,
});

describe('readHandedOverThreadAccess', () => {
  const TRACK = { id: REL_ID, expertProfileId: EXPERT_PROFILE_ID };

  beforeEach(() => {
    vi.clearAllMocks();
    mockResolveClientRecipient.mockResolvedValue({ userId: CLIENT_USER_ID, via: 'creator' });
    mockFindByIdWithRelations.mockResolvedValue(requestGraph({ relationships: [] }));
    mockFindByContext.mockResolvedValue({ id: CONVERSATION_ID });
    mockFindTrack.mockResolvedValue(TRACK);
    mockLoadExpert.mockResolvedValue({ userId: 'user-former', name: 'Sam Okafor' });
    mockHolds.mockReset();
    mockHolds.mockResolvedValue(false);
  });

  it('lets the client read the thread of a handed-over track, naming the retired expert', async () => {
    const result = await readHandedOverThreadAccess(user(), REQUEST_ID, REL_ID);

    expect(result).toMatchObject({
      ok: true,
      conversationId: CONVERSATION_ID,
      expert: { userId: 'user-former', name: 'Sam Okafor' },
    });
    expect(mockFindTrack).toHaveBeenCalledWith(REQUEST_ID, REL_ID);
    expect(mockFindByContext).toHaveBeenCalledWith({
      contextType: 'relationship',
      contextId: REL_ID,
    });
  });

  it('reads a thread that was never provisioned as empty, and writes nothing', async () => {
    mockFindByContext.mockResolvedValue(undefined);

    const result = await readHandedOverThreadAccess(user(), REQUEST_ID, REL_ID);

    expect(result).toMatchObject({ ok: true, conversationId: undefined });
    expect(mockEnsureForContext).not.toHaveBeenCalled();
  });

  it('falls back to a neutral name when the retired expert no longer resolves', async () => {
    mockLoadExpert.mockResolvedValue(undefined);

    const result = await readHandedOverThreadAccess(user(), REQUEST_ID, REL_ID);

    expect(result).toMatchObject({ ok: true, expert: { name: 'Former expert' } });
  });

  it('denies the expert who took the proposal over: their lens is the expert one', async () => {
    mockFindByIdWithRelations.mockResolvedValue(
      requestGraph({ relationships: [relationship({ id: 'rel-new' })] })
    );

    expect(await readHandedOverThreadAccess(EXPERT_USER, REQUEST_ID, REL_ID)).toEqual({
      ok: false,
      error: DENIED,
    });
    expect(mockFindTrack).not.toHaveBeenCalled();
  });

  it.each([
    ['an admin observer', user({ platformRole: 'admin', companyId: 'other-co' })],
    ['a stranger', user({ companyId: 'unrelated-co' })],
  ])('denies %s', async (_label, viewer) => {
    expect(await readHandedOverThreadAccess(viewer, REQUEST_ID, REL_ID)).toEqual({
      ok: false,
      error: DENIED,
    });
    expect(mockFindTrack).not.toHaveBeenCalled();
  });

  it('denies a request that does not exist', async () => {
    mockFindByIdWithRelations.mockResolvedValue(undefined);

    expect(await readHandedOverThreadAccess(user(), REQUEST_ID, REL_ID)).toEqual({
      ok: false,
      error: DENIED,
    });
  });

  it('denies a relationship that is not a readable handed-over track of this request', async () => {
    mockFindTrack.mockResolvedValue(undefined);

    expect(await readHandedOverThreadAccess(user(), REQUEST_ID, OTHER_REL_ID)).toEqual({
      ok: false,
      error: DENIED,
    });
    expect(mockFindByContext).not.toHaveBeenCalled();
  });
});
