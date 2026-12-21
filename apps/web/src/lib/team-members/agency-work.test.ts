import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AgencyWorkRow } from '@balo/db';

const mocks = vi.hoisted(() => ({
  listLiveWorkByMember: vi.fn(),
  listAwaitingExpert: vi.fn(),
  logError: vi.fn(),
}));

vi.mock('server-only', () => ({}));
vi.mock('@balo/db', () => ({
  agencyWorkRepository: {
    listLiveWorkByMember: mocks.listLiveWorkByMember,
    listAwaitingExpert: mocks.listAwaitingExpert,
  },
}));
vi.mock('@/lib/logging', () => ({ log: { error: mocks.logError } }));

import { loadAgencyWork, toWorkItemView } from './agency-work';

const AGENCY_ID = 'agency-1';

function row(over: Partial<AgencyWorkRow>): AgencyWorkRow {
  return {
    kind: 'case',
    id: 'row-1',
    targetId: 'target-1',
    title: 'Sales Cloud audit',
    clientName: 'Northwind',
    expertUserId: 'user-a',
    expertFirstName: 'Sam',
    expertLastName: 'Lee',
    expertRateCents: 1000,
    createdAt: new Date('2026-01-01T00:00:00Z'),
    ...over,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.listLiveWorkByMember.mockResolvedValue([]);
  mocks.listAwaitingExpert.mockResolvedValue([]);
});

describe('toWorkItemView', () => {
  it.each([
    ['case', '/cases/target-1'],
    ['project', '/engagements/target-1'],
  ] as const)('links a %s row to %s', (kind, href) => {
    expect(toWorkItemView(row({ kind }))).toEqual({
      id: 'row-1',
      kind,
      title: 'Sales Cloud audit',
      clientName: 'Northwind',
      href,
    });
  });

  it('gives a proposal row no link, because a manager cannot open the departed expert’s request', () => {
    expect(toWorkItemView(row({ kind: 'proposal' }))).toMatchObject({
      kind: 'proposal',
      href: null,
    });
  });

  it('falls back when the title or the client name is missing', () => {
    expect(toWorkItemView(row({ title: null, clientName: null }))).toMatchObject({
      title: 'Untitled work',
      clientName: 'a client',
    });
  });
});

describe('loadAgencyWork — the awaiting band’s client rate', () => {
  it('derives a case’s client rate from the departed expert’s rate with the fee applied', async () => {
    mocks.listAwaitingExpert.mockResolvedValue([row({ kind: 'case', expertRateCents: 1000 })]);

    const data = await loadAgencyWork(AGENCY_ID, { userId: 'user-b', manages: true });

    expect(data.awaitingExpert?.[0]?.clientRatePerMinuteMinor).toBe(1250);
  });

  it('never carries the raw expert rate to the browser', async () => {
    mocks.listAwaitingExpert.mockResolvedValue([row({ kind: 'case', expertRateCents: 1000 })]);

    const data = await loadAgencyWork(AGENCY_ID, { userId: 'user-b', manages: true });

    expect(JSON.stringify(data.awaitingExpert)).not.toContain('1000');
    expect(data.awaitingExpert?.[0]).not.toHaveProperty('expertRateCents');
  });

  it.each([
    ['a project', { kind: 'project' as const, expertRateCents: 1000 }],
    ['a case with no rate', { kind: 'case' as const, expertRateCents: null }],
    ['a case with a zero rate', { kind: 'case' as const, expertRateCents: 0 }],
  ])('is null for %s', async (_label, over) => {
    mocks.listAwaitingExpert.mockResolvedValue([row(over)]);

    const data = await loadAgencyWork(AGENCY_ID, { userId: 'user-b', manages: true });

    expect(data.awaitingExpert?.[0]?.clientRatePerMinuteMinor).toBeNull();
  });
});

describe('loadAgencyWork', () => {
  const LIVE = [
    row({ id: 'e1', kind: 'case', targetId: 'e1', expertUserId: 'user-a' }),
    row({ id: 'e2', kind: 'project', targetId: 'e2', expertUserId: 'user-a' }),
    row({ id: 'e3', kind: 'case', targetId: 'e3', expertUserId: 'user-b' }),
  ];

  it('gives a manager every member’s work and counts it per member', async () => {
    mocks.listLiveWorkByMember.mockResolvedValue(LIVE);

    const data = await loadAgencyWork(AGENCY_ID, { userId: 'user-b', manages: true });

    expect(data.activeCounts).toEqual({ 'user-a': 2, 'user-b': 1 });
    expect(Object.keys(data.liveWork ?? {})).toEqual(['user-a', 'user-b']);
    expect(data.liveWork?.['user-a']?.map((item) => item.id)).toEqual(['e1', 'e2']);
    expect(mocks.listAwaitingExpert).toHaveBeenCalledWith(AGENCY_ID);
  });

  it('gives a non-manager every count but only their own work, and never reads the band', async () => {
    mocks.listLiveWorkByMember.mockResolvedValue(LIVE);

    const data = await loadAgencyWork(AGENCY_ID, { userId: 'user-b', manages: false });

    expect(data.activeCounts).toEqual({ 'user-a': 2, 'user-b': 1 });
    expect(Object.keys(data.liveWork ?? {})).toEqual(['user-b']);
    expect(data.awaitingExpert).toBeUndefined();
    expect(mocks.listAwaitingExpert).not.toHaveBeenCalled();
  });

  it('names the departed expert on each awaiting row, with a neutral fallback', async () => {
    mocks.listAwaitingExpert.mockResolvedValue([
      row({ id: 'e9', expertFirstName: 'Sam', expertLastName: 'Lee' }),
      row({ id: 'e10', expertFirstName: null, expertLastName: null }),
    ]);

    const data = await loadAgencyWork(AGENCY_ID, { userId: 'user-a', manages: true });

    expect(data.awaitingExpert?.map((item) => item.fromName)).toEqual([
      'Sam Lee',
      'A former teammate',
    ]);
  });

  it('nulls the live fields and logs when the live read fails, keeping the band', async () => {
    mocks.listLiveWorkByMember.mockRejectedValue(new Error('db down'));
    mocks.listAwaitingExpert.mockResolvedValue([row({ id: 'e9' })]);

    const data = await loadAgencyWork(AGENCY_ID, { userId: 'user-a', manages: true });

    expect(data.activeCounts).toBeNull();
    expect(data.liveWork).toBeNull();
    expect(data.awaitingExpert).toHaveLength(1);
    expect(mocks.logError).toHaveBeenCalledWith(
      'Failed to load agency live work',
      expect.objectContaining({ agencyId: AGENCY_ID, error: 'db down' })
    );
  });

  it('nulls the band and logs when the awaiting read fails, keeping live work', async () => {
    mocks.listLiveWorkByMember.mockResolvedValue(LIVE);
    mocks.listAwaitingExpert.mockRejectedValue('weird');

    const data = await loadAgencyWork(AGENCY_ID, { userId: 'user-a', manages: true });

    expect(data.awaitingExpert).toBeNull();
    expect(data.activeCounts).toEqual({ 'user-a': 2, 'user-b': 1 });
    expect(mocks.logError).toHaveBeenCalledWith(
      'Failed to load agency work awaiting an expert',
      expect.objectContaining({ agencyId: AGENCY_ID, error: 'weird' })
    );
  });

  it('returns empty records when there is no live work', async () => {
    const data = await loadAgencyWork(AGENCY_ID, { userId: 'user-a', manages: true });

    expect(data).toEqual({ activeCounts: {}, liveWork: {}, awaitingExpert: [] });
  });
});
