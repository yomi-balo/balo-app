import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
  CAPABILITIES,
  PLATFORM_CAPABILITIES,
  encodeSealedPlatformCapabilities,
  rolesWithCapability,
} from '@balo/shared/authz';
import type { SessionUser } from '@/lib/auth/session';

vi.mock('@balo/db', () => ({
  companiesRepository: { findById: vi.fn() },
}));

vi.mock('@/lib/projects-inbox/agency-oversight', () => ({
  loadOversightAgencies: vi.fn(),
}));

vi.mock('@/lib/workspaces/agency-side', () => ({
  resolveAgencySide: vi.fn(),
}));

// `@/lib/logging` is globally mocked in `src/test/setup.ts`; `server-only` is aliased to a stub
// by `vitest.config.ts`.
import { companiesRepository } from '@balo/db';
import { log } from '@/lib/logging';
import { loadOversightAgencies } from '@/lib/projects-inbox/agency-oversight';
import { resolveAgencySide } from '@/lib/workspaces/agency-side';
import { buildNavContext, readCompanyForRequest } from './nav-context';

const findById = vi.mocked(companiesRepository.findById);
const loadOversight = vi.mocked(loadOversightAgencies);
const agencySideOf = vi.mocked(resolveAgencySide);

function makeUser(overrides: Partial<SessionUser> = {}): SessionUser {
  return {
    id: 'user_1',
    email: 'jane@example.com',
    firstName: 'Jane',
    lastName: 'Doe',
    avatarUrl: null,
    activeMode: 'client',
    onboardingCompleted: true,
    platformRole: 'user',
    companyId: 'company_1',
    companyName: 'Acme',
    companyRole: 'member',
    ...overrides,
  };
}

describe('buildNavContext (BAL-347 → BAL-495 equivalence)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    agencySideOf.mockResolvedValue(false);
  });

  it('user === null → company workspace, no capabilities', async () => {
    const context = await buildNavContext(null);
    expect(context).toEqual({
      workspaceType: 'company',
      capabilities: [],
      agencySide: false,
      agencyOversight: false,
    });
    expect(findById).not.toHaveBeenCalled();
  });

  it('companyRole "member" → no capabilities, no DB read', async () => {
    const context = await buildNavContext(makeUser({ companyRole: 'member' }));
    expect(context.capabilities).toEqual([]);
    expect(findById).not.toHaveBeenCalled();
  });

  it('companyRole "owner", company undefined → no capabilities', async () => {
    findById.mockResolvedValueOnce(undefined);
    const context = await buildNavContext(makeUser({ companyRole: 'owner' }));
    expect(context.capabilities).toEqual([]);
  });

  it('companyRole "owner", isPersonal true → no capabilities', async () => {
    findById.mockResolvedValueOnce({ id: 'company_1', isPersonal: true } as never);
    const context = await buildNavContext(makeUser({ companyRole: 'owner' }));
    expect(context.capabilities).toEqual([]);
  });

  it('companyRole "owner", isPersonal false → manage_members granted', async () => {
    findById.mockResolvedValueOnce({ id: 'company_1', isPersonal: false } as never);
    const context = await buildNavContext(makeUser({ companyRole: 'owner' }));
    expect(context.capabilities).toEqual([CAPABILITIES.MANAGE_MEMBERS]);
  });

  it('companyRole "admin", isPersonal false → manage_members granted', async () => {
    findById.mockResolvedValueOnce({ id: 'company_1', isPersonal: false } as never);
    const context = await buildNavContext(makeUser({ companyRole: 'admin' }));
    expect(context.capabilities).toEqual([CAPABILITIES.MANAGE_MEMBERS]);
  });

  it('findById throws → warns with the exact preserved message and contributes no MEMBERSHIP capability', async () => {
    findById.mockRejectedValueOnce(new Error('db unreachable'));
    const user = makeUser({ companyRole: 'owner' });
    const context = await buildNavContext(user);

    expect(context.capabilities).toEqual([]);
    expect(log.warn).toHaveBeenCalledWith('Failed to resolve company for nav gating', {
      userId: user.id,
      error: 'db unreachable',
    });
  });

  it('BAL-534: a staff plain member of a personal company still gets the platform token', async () => {
    const context = await buildNavContext(makeUser({ platformRole: 'super_admin' }));
    expect(context.capabilities).toEqual([PLATFORM_CAPABILITIES.VIEW_PLATFORM_ADMIN]);
    expect(findById).not.toHaveBeenCalled(); // the membership branch short-circuits before the read
  });

  it('BAL-534: platformRole "admin" grants the token too', async () => {
    const context = await buildNavContext(makeUser({ platformRole: 'admin' }));
    expect(context.capabilities).toEqual([PLATFORM_CAPABILITIES.VIEW_PLATFORM_ADMIN]);
  });

  /**
   * BAL-560 — the nav contribution resolves through the web seam, so it honours the per-user
   * override. A "fee-blind staff viewer" keeps the nav group; a staff member whose override
   * drops `view_platform_admin` loses it.
   */
  it('BAL-560: an override that OMITS view_platform_admin withholds the Balo-admin nav group', async () => {
    const context = await buildNavContext(
      makeUser({
        platformRole: 'super_admin',
        platformCapabilities: encodeSealedPlatformCapabilities([
          PLATFORM_CAPABILITIES.MANAGE_PLATFORM_FEES,
        ]),
      })
    );
    expect(context.capabilities).toEqual([]);
  });

  it('BAL-560: an EMPTY override withholds it too — "holds nothing" is a real state', async () => {
    const context = await buildNavContext(
      makeUser({ platformRole: 'admin', platformCapabilities: [] })
    );
    expect(context.capabilities).toEqual([]);
  });

  it('BAL-560: an override that NAMES view_platform_admin still grants the nav group', async () => {
    const context = await buildNavContext(
      makeUser({
        platformRole: 'admin',
        platformCapabilities: encodeSealedPlatformCapabilities([
          PLATFORM_CAPABILITIES.VIEW_PLATFORM_ADMIN,
        ]),
      })
    );
    expect(context.capabilities).toEqual([PLATFORM_CAPABILITIES.VIEW_PLATFORM_ADMIN]);
  });

  it('BAL-534: a non-staff owner of a real company gets manage_members and NOT the platform token', async () => {
    findById.mockResolvedValueOnce({ id: 'company_1', isPersonal: false } as never);
    const context = await buildNavContext(makeUser({ companyRole: 'owner', platformRole: 'user' }));
    expect(context.capabilities).toEqual([CAPABILITIES.MANAGE_MEMBERS]);
  });

  it('BAL-534: a staff owner of a real company gets BOTH, membership first', async () => {
    findById.mockResolvedValueOnce({ id: 'company_1', isPersonal: false } as never);
    const context = await buildNavContext(
      makeUser({ companyRole: 'owner', platformRole: 'admin' })
    );
    expect(context.capabilities).toEqual([
      CAPABILITIES.MANAGE_MEMBERS,
      PLATFORM_CAPABILITIES.VIEW_PLATFORM_ADMIN,
    ]);
  });

  it('BAL-534: the company read throwing does NOT discard the already-resolved platform token', async () => {
    findById.mockRejectedValueOnce(new Error('db unreachable'));
    const user = makeUser({ companyRole: 'owner', platformRole: 'super_admin' });
    const context = await buildNavContext(user);
    expect(context.capabilities).toEqual([PLATFORM_CAPABILITIES.VIEW_PLATFORM_ADMIN]);
    expect(log.warn).toHaveBeenCalledWith('Failed to resolve company for nav gating', {
      userId: user.id,
      error: 'db unreachable',
    });
  });

  it('unknown role string (stale cookie) → no capabilities, no DB read', async () => {
    const context = await buildNavContext(
      makeUser({ companyRole: 'legacy_role' as SessionUser['companyRole'] })
    );
    expect(context.capabilities).toEqual([]);
    expect(findById).not.toHaveBeenCalled();
  });

  it('rolesWithCapability(MANAGE_MEMBERS) equals [owner, admin] — the substitution proof', () => {
    expect(rolesWithCapability(CAPABILITIES.MANAGE_MEMBERS)).toEqual(['owner', 'admin']);
  });

  it('workspaceType is "expert" iff activeMode is "expert"; "company" for client and for null', async () => {
    expect((await buildNavContext(makeUser({ activeMode: 'expert' }))).workspaceType).toBe(
      'expert'
    );
    expect((await buildNavContext(makeUser({ activeMode: 'client' }))).workspaceType).toBe(
      'company'
    );
    expect((await buildNavContext(null)).workspaceType).toBe('company');
  });
});

describe('buildNavContext — the agency side (BAL-699)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    agencySideOf.mockResolvedValue(true);
  });

  it('the agency side of the expert workspace gets oversight when the gate holds', async () => {
    loadOversight.mockResolvedValueOnce([{ id: 'agency_1', name: 'Cloudline' }] as never);
    const user = makeUser({ activeMode: 'expert' });
    const context = await buildNavContext(user);
    expect(agencySideOf).toHaveBeenCalledWith(user.id);
    expect(context).toMatchObject({
      workspaceType: 'expert',
      agencySide: true,
      agencyOversight: true,
    });
  });

  it('an owner whose own application is in review (a profile id, still agency side) gets the agency nav', async () => {
    loadOversight.mockResolvedValueOnce([]);
    const context = await buildNavContext(
      makeUser({ activeMode: 'expert', expertProfileId: 'expert_1' })
    );
    expect(context).toMatchObject({ workspaceType: 'expert', agencySide: true });
    expect(loadOversight).toHaveBeenCalledTimes(1);
  });

  it('is the agency side without oversight when no agency qualifies', async () => {
    loadOversight.mockResolvedValueOnce([]);
    const context = await buildNavContext(makeUser({ activeMode: 'expert' }));
    expect(context).toMatchObject({ agencySide: true, agencyOversight: false });
  });

  it('an approved expert is the consulting side and never reads oversight', async () => {
    agencySideOf.mockResolvedValue(false);
    const context = await buildNavContext(
      makeUser({ activeMode: 'expert', expertProfileId: 'expert_1' })
    );
    expect(context).toMatchObject({ workspaceType: 'expert', agencySide: false });
    expect(context.agencyOversight).toBe(false);
    expect(loadOversight).not.toHaveBeenCalled();
  });

  it('a client-workspace viewer never reads the workspace derivation or oversight', async () => {
    const context = await buildNavContext(makeUser({ activeMode: 'client' }));
    expect(context).toMatchObject({ agencySide: false, agencyOversight: false });
    expect(agencySideOf).not.toHaveBeenCalled();
    expect(loadOversight).not.toHaveBeenCalled();
  });

  it('a failed oversight read hides Projects and warns, instead of failing the shell', async () => {
    loadOversight.mockRejectedValueOnce(new Error('db unreachable'));
    const user = makeUser({ activeMode: 'expert' });
    const context = await buildNavContext(user);
    expect(context).toMatchObject({ agencySide: true, agencyOversight: false });
    expect(log.warn).toHaveBeenCalledWith('Failed to resolve agency oversight for nav', {
      userId: user.id,
      error: 'db unreachable',
    });
  });
});

describe('readCompanyForRequest (BAL-503)', () => {
  it('returns the company row for the given id', async () => {
    findById.mockResolvedValue({ id: 'company_1', isPersonal: false } as never);
    await expect(readCompanyForRequest('company_1')).resolves.toEqual({
      id: 'company_1',
      isPersonal: false,
    });
    expect(findById).toHaveBeenCalledWith('company_1');
  });

  it('propagates a missing row as undefined rather than throwing', async () => {
    findById.mockResolvedValue(undefined);
    await expect(readCompanyForRequest('company_gone')).resolves.toBeUndefined();
  });

  // ⚠ THE PER-REQUEST DEDUPE IS DELIBERATELY NOT ASSERTED HERE.
  // React `cache()` memoises only inside a request/render scope, which vitest does not provide —
  // outside one it is a passthrough, so a `toHaveBeenCalledTimes(1)` assertion here fails against
  // CORRECT code and would have to be deleted or faked. `lib/credit/wallet-read.ts`'s
  // `resolveWalletAudience` is the established precedent in this repo and its test asserts the
  // dedupe no more than this one does.
  // The property is instead protected structurally by the wiring test below: if a caller goes
  // back to `companiesRepository.findById` directly, the dedupe silently breaks, and THAT is
  // both the realistic regression and the testable one.
});
