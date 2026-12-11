import { describe, it, expect, vi, beforeEach } from 'vitest';

const mocks = vi.hoisted(() => ({
  findNameById: vi.fn(),
  getSummaryById: vi.fn(),
  revalidatePath: vi.fn(),
}));

vi.mock('@balo/db', () => ({
  companiesRepository: { findNameById: mocks.findNameById },
  agenciesRepository: { getSummaryById: mocks.getSummaryById },
}));
vi.mock('next/cache', () => ({ revalidatePath: (...a: unknown[]) => mocks.revalidatePath(...a) }));

import { partyNameOf, revalidateTeamSurface, scopeOf } from './party-scope';

const ID = '11111111-1111-4111-8111-111111111111';

beforeEach(() => {
  vi.clearAllMocks();
});

describe('scopeOf', () => {
  it('scopes a company by companyId and an agency by agencyId', () => {
    expect(scopeOf('company', ID)).toEqual({ companyId: ID });
    expect(scopeOf('agency', ID)).toEqual({ agencyId: ID });
  });
});

describe('partyNameOf', () => {
  it('reads a company’s name', async () => {
    mocks.findNameById.mockResolvedValue({ id: ID, name: 'Northwind' });
    expect(await partyNameOf('company', ID)).toBe('Northwind');
    expect(mocks.getSummaryById).not.toHaveBeenCalled();
  });

  it('reads an agency’s name', async () => {
    mocks.getSummaryById.mockResolvedValue({ id: ID, name: 'CloudPeak' });
    expect(await partyNameOf('agency', ID)).toBe('CloudPeak');
    expect(mocks.findNameById).not.toHaveBeenCalled();
  });

  it('is undefined when the party row is gone', async () => {
    mocks.findNameById.mockResolvedValue(undefined);
    expect(await partyNameOf('company', ID)).toBeUndefined();
  });
});

describe('revalidateTeamSurface', () => {
  it('busts the company Team page or the expert settings page', () => {
    revalidateTeamSurface('company');
    revalidateTeamSurface('agency');
    expect(mocks.revalidatePath.mock.calls).toEqual([['/settings/team'], ['/expert/settings']]);
  });
});
