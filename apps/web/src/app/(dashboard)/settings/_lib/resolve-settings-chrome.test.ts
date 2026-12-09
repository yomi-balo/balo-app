import { readFileSync } from 'node:fs';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { codeLinesOf, resolveRouteDir } from '@/invariants/_source-scan';
import { log } from '@/lib/logging';
import type { SessionUser } from '@/lib/auth/session';

const { mockNavWorkspaceTypeOf, mockHasCapability, mockFindById } = vi.hoisted(() => ({
  mockNavWorkspaceTypeOf: vi.fn(),
  mockHasCapability: vi.fn(),
  mockFindById: vi.fn(),
}));

vi.mock('@/lib/navigation/nav-context', async () => ({
  navWorkspaceTypeOf: mockNavWorkspaceTypeOf,
  readCompanyForRequest: mockFindById,
}));
vi.mock('@/lib/authz', () => ({
  hasCapability: mockHasCapability,
  CAPABILITIES: { PARTICIPATE: 'participate' },
}));

import { resolveSettingsChrome } from './resolve-settings-chrome';

const USER = { id: 'user-1', companyId: 'company-1' } as SessionUser;

beforeEach(() => {
  vi.clearAllMocks();
});

describe('resolveSettingsChrome', () => {
  // A missing company row is the case where failing OPEN would be worst, so it gets its own row.
  it.each([
    { label: 'capable + non-personal', capable: true, company: { isPersonal: false }, team: true },
    { label: 'capable + personal', capable: true, company: { isPersonal: true }, team: false },
    { label: 'not capable', capable: false, company: { isPersonal: false }, team: false },
    { label: 'capable + a MISSING company row', capable: true, company: undefined, team: false },
  ])(
    'company + $label → showSectionNav true, showTeamSection $team',
    async ({ capable, company, team }) => {
      mockNavWorkspaceTypeOf.mockReturnValue('company');
      mockHasCapability.mockResolvedValue(capable);
      mockFindById.mockResolvedValue(
        company === undefined ? undefined : { id: 'company-1', ...company }
      );

      await expect(resolveSettingsChrome(USER)).resolves.toEqual({
        showSectionNav: true,
        showTeamSection: team,
      });
    }
  );

  it('gates the Team tab on PARTICIPATE (every live member), never on a manager capability', async () => {
    mockNavWorkspaceTypeOf.mockReturnValue('company');
    mockHasCapability.mockResolvedValue(true);
    mockFindById.mockResolvedValue({ id: 'company-1', isPersonal: false });

    await resolveSettingsChrome(USER);

    expect(mockHasCapability).toHaveBeenCalledWith(USER, 'participate', {
      companyId: 'company-1',
    });
  });

  it('expert workspace → showSectionNav false, and NO database read is made', async () => {
    // ⚠ The expert branch returns before the reads. `team` is expert-scoped after BAL-503, so
    // `/settings/team` is precisely where expert traffic lands — resolving a `showTeamSection`
    // nothing renders would be pure waste on the hottest expert path.
    mockNavWorkspaceTypeOf.mockReturnValue('expert');

    await expect(resolveSettingsChrome(USER)).resolves.toEqual({
      showSectionNav: false,
      showTeamSection: false,
    });
    expect(mockHasCapability).not.toHaveBeenCalled();
    expect(mockFindById).not.toHaveBeenCalled();
  });

  it('a repo throw fails closed: log.error is called and showTeamSection is false, showSectionNav is preserved', async () => {
    mockNavWorkspaceTypeOf.mockReturnValue('company');
    mockHasCapability.mockRejectedValue(new Error('db down'));
    mockFindById.mockResolvedValue({ id: 'company-1', isPersonal: false });

    await expect(resolveSettingsChrome(USER)).resolves.toEqual({
      showSectionNav: true,
      showTeamSection: false,
    });
    expect(log.error).toHaveBeenCalledWith(
      'Failed to resolve settings chrome',
      expect.objectContaining({ userId: 'user-1', companyId: 'company-1' })
    );
  });
});

describe('the company read goes through the shared cached reader (BAL-503)', () => {
  // ⚠ The per-request dedupe itself is not observable under vitest (React `cache()` memoises only
  // inside a request scope — see `nav-context.test.ts`). What IS observable, and what would
  // actually regress, is the WIRING: a future edit reaching for `companiesRepository.findById`
  // directly here would silently reintroduce a second read of the same row on every
  // `/settings/*` render, with every behavioural test still green.
  const source = codeLinesOf(
    readFileSync(
      resolveRouteDir([
        'src/app/(dashboard)/settings/_lib/resolve-settings-chrome.ts',
        'apps/web/src/app/(dashboard)/settings/_lib/resolve-settings-chrome.ts',
      ]),
      'utf8'
    )
  );

  it('guards the guard: the scanned source is non-empty', () => {
    expect(source.length).toBeGreaterThan(0);
    expect(source).toContain('resolveSettingsChrome');
  });

  it('never calls companiesRepository directly — it uses readCompanyForRequest', () => {
    expect(source).not.toContain('companiesRepository');
    expect(source).toContain('readCompanyForRequest');
  });
});
