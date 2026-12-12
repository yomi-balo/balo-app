import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ContactUnopenedCandidateRow } from '@balo/db';
import { PLATFORM_CAPABILITIES } from '@balo/shared/authz';

const { mockList, mockFindById, mockHasCapability } = vi.hoisted(() => ({
  mockList: vi.fn(),
  mockFindById: vi.fn(),
  mockHasCapability: vi.fn(),
}));

vi.mock('@balo/db', () => ({
  proposalShareLinksRepository: { listContactUnopenedCandidates: mockList },
  usersRepository: { findById: mockFindById },
}));

vi.mock('../../authz/platform.js', () => ({
  userHasPlatformCapability: mockHasCapability,
}));

import {
  proposalContactUnopenedEntities,
  proposalContactUnopenedSequence,
} from './proposal-contact-unopened.js';

const NOW = new Date('2026-12-10T00:00:00.000Z');
const LINK_CREATED_AT = new Date('2026-12-07T00:00:00.000Z');

function candidate(
  overrides: Partial<ContactUnopenedCandidateRow> = {}
): ContactUnopenedCandidateRow {
  return {
    linkId: 'link-1',
    relationshipId: 'rel-1',
    projectRequestId: 'req-1',
    companyId: 'co-1',
    proposalTitle: 'CPQ rollout',
    contactFirstName: 'Casey',
    pdfAttached: true,
    accessCount: 0,
    expiresAt: new Date('2026-12-20T00:00:00.000Z'),
    linkCreatedAt: LINK_CREATED_AT,
    proposalStatus: 'submitted',
    baloOwnerUserId: 'owner-1',
    ownerInvitePending: true,
    ...overrides,
  };
}

function firstEntity(rows: ContactUnopenedCandidateRow[] = [candidate()]) {
  const [entity] = proposalContactUnopenedEntities(rows, NOW);
  if (entity === undefined) {
    throw new Error('expected an entity');
  }
  return entity;
}

beforeEach(() => {
  vi.clearAllMocks();
  mockList.mockResolvedValue([candidate()]);
  mockFindById.mockResolvedValue({
    id: 'owner-1',
    platformRole: 'admin',
    platformCapabilities: null,
  });
  mockHasCapability.mockReturnValue(true);
});

describe('proposalContactUnopenedEntities', () => {
  it('maps an unopened contact link to an entity anchored on the link, for the Balo owner only', () => {
    expect(firstEntity()).toEqual({
      entityId: 'rel-1',
      anchor: LINK_CREATED_AT,
      companyId: 'co-1',
      candidateUserIds: ['owner-1'],
      fresh: {
        projectRequestId: 'req-1',
        contactFirstName: 'Casey',
        proposalTitle: 'CPQ rollout',
        pdfAttached: true,
      },
    });
  });

  it.each([
    ['an opened link', { accessCount: 1 }],
    ['an expired link', { expiresAt: new Date('2026-12-09T00:00:00.000Z') }],
    ['a proposal no longer submitted', { proposalStatus: 'accepted' }],
    ['a claimed or cancelled owner invite', { ownerInvitePending: false }],
    ['no Balo owner', { baloOwnerUserId: null }],
  ])('drops %s', (_label, override) => {
    expect(proposalContactUnopenedEntities([candidate(override)], NOW)).toEqual([]);
  });

  it('falls back to a neutral name and no PDF hint for a row written outside the send path', () => {
    const entity = firstEntity([candidate({ contactFirstName: null, pdfAttached: null })]);
    expect(entity.fresh).toMatchObject({ contactFirstName: 'The contact', pdfAttached: false });
  });
});

describe('proposalContactUnopenedSequence', () => {
  it('declares one in-app staff reminder that is exempt from the daily limit', () => {
    expect(proposalContactUnopenedSequence).toMatchObject({
      id: 'proposal_contact_unopened',
      event: 'proposal.contact_unopened_reminder',
      channels: ['in_app'],
      audience: 'staff',
      cadence: 'hourly',
      exemptFromDailyLimit: true,
    });
  });

  it('finds every unopened contact link as of now', async () => {
    const entities = await proposalContactUnopenedSequence.find(NOW);
    expect(mockList).toHaveBeenCalledWith();
    expect(entities.map((entity) => entity.entityId)).toEqual(['rel-1']);
  });

  it('evaluates one relationship, or null once it no longer waits', async () => {
    expect((await proposalContactUnopenedSequence.evaluate('rel-1'))?.entityId).toBe('rel-1');
    expect(mockList).toHaveBeenCalledWith({ relationshipIds: ['rel-1'] });
    mockList.mockResolvedValue([candidate({ accessCount: 2 })]);
    expect(await proposalContactUnopenedSequence.evaluate('rel-1')).toBeNull();
    mockList.mockResolvedValue([]);
    expect(await proposalContactUnopenedSequence.evaluate('rel-1')).toBeNull();
  });

  describe('resolveRecipients', () => {
    it('keeps the owner while they are a live user holding SEND_PROPOSAL_TO_CLIENT', async () => {
      expect(await proposalContactUnopenedSequence.resolveRecipients(firstEntity())).toEqual([
        'owner-1',
      ]);
      expect(mockFindById).toHaveBeenCalledWith('owner-1');
      expect(mockHasCapability).toHaveBeenCalledWith(
        expect.objectContaining({ id: 'owner-1' }),
        PLATFORM_CAPABILITIES.SEND_PROPOSAL_TO_CLIENT
      );
    });

    it('drops an owner who is gone', async () => {
      mockFindById.mockResolvedValue(undefined);
      expect(await proposalContactUnopenedSequence.resolveRecipients(firstEntity())).toEqual([]);
      expect(mockHasCapability).not.toHaveBeenCalled();
    });

    it('drops an owner who lost the capability', async () => {
      mockHasCapability.mockReturnValue(false);
      expect(await proposalContactUnopenedSequence.resolveRecipients(firstEntity())).toEqual([]);
    });
  });

  it('matches a stored payload to its relationship, and no other', () => {
    expect(
      proposalContactUnopenedSequence.payloadMatchesEntity({ relationshipId: 'rel-1' }, 'rel-1')
    ).toBe(true);
    expect(
      proposalContactUnopenedSequence.payloadMatchesEntity({ relationshipId: 'rel-2' }, 'rel-1')
    ).toBe(false);
    expect(
      proposalContactUnopenedSequence.payloadMatchesEntity({ projectRequestId: 'rel-1' }, 'rel-1')
    ).toBe(false);
  });

  it('builds a payload without the live display fields, an address or money', () => {
    const payload = proposalContactUnopenedSequence.buildPayload(
      firstEntity(),
      'day_3',
      'owner-1',
      'c-1'
    );
    expect(payload).toEqual({
      correlationId: 'c-1',
      sequenceId: 'proposal_contact_unopened',
      step: 'day_3',
      entityId: 'rel-1',
      anchorIso: LINK_CREATED_AT.toISOString(),
      recipientUserId: 'owner-1',
      relationshipId: 'rel-1',
      projectRequestId: 'req-1',
    });
  });

  it('builds an empty request id when the entity carries none', () => {
    const entity = { ...firstEntity(), fresh: {} };
    expect(
      proposalContactUnopenedSequence.buildPayload(entity, 'day_3', 'owner-1', 'c-1')
    ).toMatchObject({ projectRequestId: '' });
  });
});
