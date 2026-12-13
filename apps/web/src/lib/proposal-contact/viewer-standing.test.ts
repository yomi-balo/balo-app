import { describe, it, expect, vi, beforeEach } from 'vitest';
import { log } from '@/lib/logging';

const mocks = vi.hoisted(() => ({
  getMemberRole: vi.fn(),
  findPending: vi.fn(),
  domainStanding: vi.fn(),
  track: vi.fn(),
}));

vi.mock('@balo/db', () => ({
  partyMembershipsRepository: { getMemberRole: mocks.getMemberRole },
  partyJoinRequestsRepository: { findPendingByUserAndParty: mocks.findPending },
}));
vi.mock('@/lib/domain-join/resolve-actionable-company', () => ({
  resolveCompanyDomainStanding: mocks.domainStanding,
}));
vi.mock('@/lib/analytics/server', () => ({
  trackServerAndFlush: (...a: unknown[]) => mocks.track(...a),
  PROPOSAL_SHARING_SERVER_EVENTS: { OUTSIDER_BLOCKED: 'proposal_outsider_blocked' },
}));

import {
  classifyProposalViewer,
  refuseOutsider,
  resolveProposalViewerStanding,
  type ClassifyProposalViewerInput,
} from './viewer-standing';

const COMPANY_ID = 'company-1';

function classifyInput(
  over: Partial<ClassifyProposalViewerInput> = {}
): ClassifyProposalViewerInput {
  return {
    viewerEmail: 'sam@acme.io',
    recipientEmail: 'dana@gmail.com',
    requestCompanyId: COMPANY_ID,
    onboardingCompleted: true,
    isMember: false,
    domain: { partyId: COMPANY_ID, mode: 'auto', standDown: null },
    pendingRequest: false,
    ...over,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.getMemberRole.mockResolvedValue(undefined);
  mocks.findPending.mockResolvedValue(undefined);
  mocks.domainStanding.mockResolvedValue({ partyId: COMPANY_ID, mode: 'auto', standDown: null });
});

describe('classifyProposalViewer', () => {
  it('treats the bound address as the contact in any letter case, before any other fact', () => {
    expect(
      classifyProposalViewer(
        classifyInput({ viewerEmail: 'DANA@Gmail.com', isMember: true, domain: null })
      )
    ).toEqual({ kind: 'contact' });
  });

  it('reports a member of the request company', () => {
    expect(classifyProposalViewer(classifyInput({ isMember: true }))).toEqual({ kind: 'member' });
  });

  it('is an outsider when there is no verified domain company (unverified or freemail)', () => {
    expect(classifyProposalViewer(classifyInput({ domain: null }))).toEqual({ kind: 'outsider' });
  });

  it('is an outsider when the domain belongs to a different company', () => {
    expect(
      classifyProposalViewer(
        classifyInput({ domain: { partyId: 'company-2', mode: 'auto', standDown: null } })
      )
    ).toEqual({ kind: 'outsider' });
  });

  it('is read-only when the company stands down', () => {
    expect(
      classifyProposalViewer(
        classifyInput({ domain: { partyId: COMPANY_ID, mode: 'auto', standDown: 'mode_off' } })
      )
    ).toEqual({ kind: 'read_only' });
  });

  it('needs onboarding before it is a colleague', () => {
    expect(classifyProposalViewer(classifyInput({ onboardingCompleted: false }))).toEqual({
      kind: 'needs_onboarding',
    });
  });

  it.each([
    ['auto', false],
    ['request', true],
  ] as const)('is a %s colleague (pending request: %s)', (mode, pendingRequest) => {
    expect(
      classifyProposalViewer(
        classifyInput({ domain: { partyId: COMPANY_ID, mode, standDown: null }, pendingRequest })
      )
    ).toEqual({ kind: 'colleague', mode, pendingRequest });
  });
});

describe('resolveProposalViewerStanding', () => {
  const viewer = { id: 'user-1', email: 'sam@acme.io', onboardingCompleted: true };
  const facts = { recipientEmail: 'dana@gmail.com', companyId: COMPANY_ID };

  it('answers the contact without reading anything', async () => {
    const result = await resolveProposalViewerStanding(
      { ...viewer, email: 'Dana@Gmail.com' },
      facts
    );

    expect(result).toEqual({ kind: 'contact' });
    expect(mocks.getMemberRole).not.toHaveBeenCalled();
    expect(mocks.domainStanding).not.toHaveBeenCalled();
    expect(mocks.findPending).not.toHaveBeenCalled();
  });

  it('reads membership, domain and pending request, and classifies a colleague', async () => {
    mocks.findPending.mockResolvedValue({ id: 'req-1' });
    mocks.domainStanding.mockResolvedValue({
      partyId: COMPANY_ID,
      mode: 'request',
      standDown: null,
    });

    expect(await resolveProposalViewerStanding(viewer, facts)).toEqual({
      kind: 'colleague',
      mode: 'request',
      pendingRequest: true,
    });
    expect(mocks.getMemberRole).toHaveBeenCalledWith('company', COMPANY_ID, 'user-1');
    expect(mocks.domainStanding).toHaveBeenCalledWith('user-1', 'sam@acme.io');
    expect(mocks.findPending).toHaveBeenCalledWith('company', COMPANY_ID, 'user-1');
  });

  it('reports a member', async () => {
    mocks.getMemberRole.mockResolvedValue('member');

    expect(await resolveProposalViewerStanding(viewer, facts)).toEqual({ kind: 'member' });
  });

  it('reports an outsider when the domain read finds no company', async () => {
    mocks.domainStanding.mockResolvedValue(null);

    expect(await resolveProposalViewerStanding(viewer, facts)).toEqual({ kind: 'outsider' });
  });
});

describe('refuseOutsider', () => {
  it('refuses an outsider, counts it and logs it', () => {
    expect(refuseOutsider({ kind: 'outsider' }, 'message', 'user-1')).toBe(true);
    expect(mocks.track).toHaveBeenCalledWith('proposal_outsider_blocked', {
      action: 'message',
      distinct_id: 'user-1',
    });
    expect(log.warn).toHaveBeenCalledWith('Proposal link action refused for outsider', {
      userId: 'user-1',
      action: 'message',
    });
  });

  it.each([
    { kind: 'contact' },
    { kind: 'member' },
    { kind: 'colleague', mode: 'auto', pendingRequest: false },
    { kind: 'read_only' },
    { kind: 'needs_onboarding' },
  ] as const)('lets a $kind through without an event', (standing) => {
    expect(refuseOutsider(standing, 'accept', 'user-1')).toBe(false);
    expect(mocks.track).not.toHaveBeenCalled();
  });
});
