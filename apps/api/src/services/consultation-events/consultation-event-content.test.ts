import { describe, it, expect, vi, beforeEach } from 'vitest';

const { mockResolveSubject, mockResolveFacts } = vi.hoisted(() => ({
  mockResolveSubject: vi.fn(),
  mockResolveFacts: vi.fn(),
}));

vi.mock('./resolve-meeting-calendar-subject.js', () => ({
  resolveMeetingCalendarSubject: mockResolveSubject,
}));
vi.mock('./resolve-calendar-facts.js', () => ({
  resolveExpertCalendarFacts: mockResolveFacts,
}));

const {
  managePathFor,
  manageCallUrl,
  buildConsultationDescription,
  resolveConsultationEventContent,
} = await import('./consultation-event-content.js');

const LOG = { info: vi.fn(), error: vi.fn() };

describe('managePathFor', () => {
  const base = { contextId: 'ctx-1', meetingId: 'm-1', relationshipRequestId: 'req-1' };

  it.each([
    ['case', '/cases/ctx-1'],
    ['project_kickoff', '/engagements/ctx-1'],
    ['project_call', '/engagements/ctx-1'],
    ['project_discovery', '/projects/ctx-1'],
    ['request_interaction', '/projects/req-1'],
    ['package_session', '/meetings/m-1'],
  ] as const)('%s -> %s', (contextType, expected) => {
    expect(managePathFor({ ...base, contextType })).toBe(expected);
  });

  it('falls back to the meeting when a request_interaction has no relationship request', () => {
    expect(
      managePathFor({ ...base, contextType: 'request_interaction', relationshipRequestId: null })
    ).toBe('/meetings/m-1');
  });
});

describe('manageCallUrl', () => {
  it('prefixes the web origin', () => {
    expect(manageCallUrl('/cases/c-1')).toMatch(/^https?:\/\/.+\/cases\/c-1$/);
  });
});

describe('buildConsultationDescription', () => {
  it('is exactly the join link when nothing else is given', () => {
    expect(buildConsultationDescription({ joinUrl: 'https://x/call' })).toBe('https://x/call');
  });

  it('puts the subject above the join link', () => {
    expect(buildConsultationDescription({ caseTitle: 'CPQ', joinUrl: 'https://x/call' })).toBe(
      'CPQ\n\nhttps://x/call'
    );
  });

  it('ends with the manage line', () => {
    expect(
      buildConsultationDescription({
        caseTitle: 'CPQ',
        joinUrl: 'https://x/call',
        manageUrl: 'https://x/cases/1',
      })
    ).toBe('CPQ\n\nhttps://x/call\n\nManage this call in Balo: https://x/cases/1');
  });
});

describe('resolveConsultationEventContent', () => {
  beforeEach(() => vi.clearAllMocks());

  it('returns undefined when the subject is unresolvable, without reading facts', async () => {
    mockResolveSubject.mockResolvedValue(null);

    await expect(resolveConsultationEventContent('m-1', LOG)).resolves.toBeUndefined();
    expect(mockResolveFacts).not.toHaveBeenCalled();
  });

  it('returns undefined when the facts are unresolvable', async () => {
    mockResolveSubject.mockResolvedValue({ contextType: 'case', contextId: 'c-1' });
    mockResolveFacts.mockResolvedValue(undefined);

    await expect(resolveConsultationEventContent('m-1', LOG)).resolves.toBeUndefined();
  });

  it('assembles facts, subject and a description ending in the manage line', async () => {
    const subject = { contextType: 'case', contextId: 'c-1' };
    const facts = {
      clientCompanyName: 'Northwind',
      title: 'CPQ rollout',
      eventLabel: 'Consultation',
      managePath: '/cases/c-1',
    };
    mockResolveSubject.mockResolvedValue(subject);
    mockResolveFacts.mockResolvedValue(facts);

    const result = await resolveConsultationEventContent('m-1', LOG);

    expect(mockResolveFacts).toHaveBeenCalledWith({ meetingId: 'm-1', ...subject }, LOG);
    expect(result?.facts).toBe(facts);
    expect(result?.subject).toBe(subject);
    expect(result?.description).toContain('CPQ rollout');
    expect(result?.description).toContain('/meetings/m-1/call');
    expect(result?.description.split('\n\n').at(-1)).toMatch(
      /^Manage this call in Balo: https?:\/\/.+\/cases\/c-1$/
    );
  });
});
