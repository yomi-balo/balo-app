import { describe, it, expect, vi, beforeEach } from 'vitest';
import { log } from '@/lib/logging';

vi.mock('server-only', () => ({}));

const { mockFindWithRelations, mockRaise, mockTrack } = vi.hoisted(() => ({
  mockFindWithRelations: vi.fn(),
  mockRaise: vi.fn(),
  mockTrack: vi.fn(),
}));

vi.mock('@balo/db', () => ({
  projectRequestsRepository: {
    findByIdWithRelations: (...a: unknown[]) => mockFindWithRelations(...a),
  },
}));
vi.mock('@/lib/admin-alerts/raise-admin-alert', () => ({
  raiseAdminAlert: (...a: unknown[]) => mockRaise(...a),
}));
vi.mock('@/lib/analytics/server', () => ({
  PROJECT_SERVER_EVENTS: { REQUEST_FLAGGED: 'project_request_flagged' },
  trackServerAndFlush: (...a: unknown[]) => mockTrack(...a),
}));

import { flagRiskyProjectRequest } from './flag-risky-project-request';

const REQUEST_ID = 'req-1';
const USER_ID = 'user-1';
const RISKY_HTML = '<p>Contact dana@example.com or pay by bank transfer. See https://bit.ly/x</p>';

const baseInput = {
  projectRequestId: REQUEST_ID,
  title: 'CRM rollout',
  safeHtml: RISKY_HTML,
  sendTo: 'match' as const,
  userId: USER_ID,
};

function loadedRequest(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    company: { id: 'co-1', name: 'Northwind' },
    createdByUser: { id: USER_ID, firstName: 'Dana', lastName: 'Lee' },
    relationships: [],
    ...overrides,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  mockRaise.mockResolvedValue(undefined);
  mockFindWithRelations.mockResolvedValue(loadedRequest());
});

describe('flagRiskyProjectRequest', () => {
  it('does nothing for a clean request', async () => {
    await flagRiskyProjectRequest({
      ...baseInput,
      safeHtml: '<p>Rebuild lead routing in Flow.</p>',
    });

    expect(mockRaise).not.toHaveBeenCalled();
    expect(mockTrack).not.toHaveBeenCalled();
    expect(mockFindWithRelations).not.toHaveBeenCalled();
    expect(log.info).not.toHaveBeenCalled();
  });

  it('raises a project_request alert and tracks the event on a hit', async () => {
    await flagRiskyProjectRequest(baseInput);

    expect(mockRaise).toHaveBeenCalledTimes(1);
    expect(mockRaise).toHaveBeenCalledWith({
      kind: 'project.request_flagged',
      entityType: 'project_request',
      entityId: REQUEST_ID,
      detail: expect.objectContaining({
        title: 'Project request flagged for review',
        entityLabel: 'Dana Lee @ Northwind',
        evidence:
          'Dana Lee @ Northwind submitted it with an email address, a shortened link and off-platform payment wording.',
        facts: [
          ['Signals', 'an email address, a shortened link, off-platform payment wording'],
          ['Routing', 'Match'],
          ['Company', 'Northwind'],
        ],
      }),
    });
    expect(mockTrack).toHaveBeenCalledWith('project_request_flagged', {
      request_id: REQUEST_ID,
      signals: ['contact_email', 'link_shortened', 'payment_offplatform'],
      send_to: 'match',
      distinct_id: USER_ID,
    });
    expect(JSON.stringify(mockRaise.mock.calls)).not.toContain('CRM rollout');
  });

  it('puts the expert on a direct request and reads a single-signal evidence line', async () => {
    mockFindWithRelations.mockResolvedValue(
      loadedRequest({
        relationships: [
          { expertProfile: { user: { id: 'u-2', firstName: 'Sam', lastName: 'Ng' } } },
        ],
      })
    );

    await flagRiskyProjectRequest({
      ...baseInput,
      sendTo: 'direct',
      safeHtml: '<p>Please pay by bank transfer.</p>',
    });

    const detail = mockRaise.mock.calls[0]?.[0].detail;
    expect(detail.evidence).toBe(
      'Dana Lee @ Northwind submitted it with off-platform payment wording.'
    );
    expect(detail.facts).toEqual([
      ['Signals', 'off-platform payment wording'],
      ['Routing', 'Direct'],
      ['Expert', 'Sam Ng'],
      ['Company', 'Northwind'],
    ]);
  });

  it('omits the expert for a match request even when a relationship exists', async () => {
    mockFindWithRelations.mockResolvedValue(
      loadedRequest({
        relationships: [{ expertProfile: { user: { firstName: 'Sam', lastName: 'Ng' } } }],
      })
    );

    await flagRiskyProjectRequest(baseInput);

    const facts: [string, string][] = mockRaise.mock.calls[0]?.[0].detail.facts;
    expect(facts.map(([label]) => label)).not.toContain('Expert');
  });

  it('logs and emits only the id and the closed signal vocabulary', async () => {
    await flagRiskyProjectRequest(baseInput);

    expect(log.info).toHaveBeenCalledWith('Project request flagged for review', {
      projectRequestId: REQUEST_ID,
      signals: ['contact_email', 'link_shortened', 'payment_offplatform'],
    });
    const props = mockTrack.mock.calls[0]?.[1] as Record<string, unknown>;
    expect(Object.keys(props).sort()).toEqual(['distinct_id', 'request_id', 'send_to', 'signals']);
    const serialised = JSON.stringify([
      vi.mocked(log.info).mock.calls,
      vi.mocked(log.warn).mock.calls,
      vi.mocked(log.error).mock.calls,
      mockTrack.mock.calls,
    ]);
    expect(serialised).not.toContain('dana@example.com');
    expect(serialised).not.toContain('bit.ly');
    expect(serialised).not.toContain('CRM rollout');
  });

  it('still raises with fallback labels when the parties lookup throws', async () => {
    mockFindWithRelations.mockRejectedValue(new TypeError('db down'));

    await expect(flagRiskyProjectRequest(baseInput)).resolves.toBeUndefined();

    expect(log.warn).toHaveBeenCalledWith('Flagged project request parties lookup failed', {
      projectRequestId: REQUEST_ID,
      error: 'TypeError',
    });
    expect(mockRaise).toHaveBeenCalledTimes(1);
    const detail = mockRaise.mock.calls[0]?.[0].detail;
    expect(detail.evidence).toContain('A client @ Unknown company submitted it with');
    expect(detail.entityLabel).toBe('A client @ Unknown company');
  });

  it('falls back when the request row is gone or has no company or creator', async () => {
    mockFindWithRelations.mockResolvedValueOnce(undefined);
    await flagRiskyProjectRequest(baseInput);
    expect(mockRaise.mock.calls[0]?.[0].detail.facts).toContainEqual([
      'Company',
      'Unknown company',
    ]);

    mockFindWithRelations.mockResolvedValueOnce(
      loadedRequest({ company: null, createdByUser: null })
    );
    await flagRiskyProjectRequest(baseInput);
    expect(mockRaise.mock.calls[1]?.[0].detail.evidence).toContain('A client @ Unknown company');
  });

  it('never throws when raising or tracking fails', async () => {
    mockTrack.mockImplementationOnce(() => {
      throw new Error('posthog down');
    });

    await expect(flagRiskyProjectRequest(baseInput)).resolves.toBeUndefined();

    expect(log.error).toHaveBeenCalledWith(
      'Flagging a project request failed',
      expect.objectContaining({ projectRequestId: REQUEST_ID, error: 'posthog down' })
    );
  });

  it('logs a non-Error failure as a string', async () => {
    mockTrack.mockImplementationOnce(() => {
      throw 'boom';
    });

    await flagRiskyProjectRequest(baseInput);

    expect(log.error).toHaveBeenCalledWith(
      'Flagging a project request failed',
      expect.objectContaining({ error: 'boom', stack: undefined })
    );
  });
});
