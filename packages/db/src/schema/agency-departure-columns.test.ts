import { describe, expect, it } from 'vitest';
import { getTableName } from 'drizzle-orm';
import { getTableConfig } from 'drizzle-orm/pg-core';
import { agencyMembers } from './agencies';
import {
  expertCertifications,
  expertCompetency,
  expertIndustries,
  expertLanguages,
  expertProfiles,
  workHistory,
} from './experts';

/**
 * The two agency-departure columns (ADR-1062), read from the LIVE table metadata so a hand-edit
 * to the schema or a regenerated migration that changes their shape fails here.
 *
 * Both are expand-only additions: nullable, no default. `departed_expert_profile_id` is
 * ON DELETE SET NULL — a profile hard-delete drops the band attribution, never the ended
 * membership row (which carries the audit-bearing `deleted_by_user_id`).
 */

describe('agency_members.departed_expert_profile_id', () => {
  const config = getTableConfig(agencyMembers);

  it('is a nullable uuid with no default', () => {
    const column = config.columns.find((c) => c.name === 'departed_expert_profile_id');
    expect(column?.getSQLType()).toBe('uuid');
    expect(column?.notNull).toBe(false);
    expect(column?.hasDefault).toBe(false);
  });

  it('references expert_profiles ON DELETE SET NULL', () => {
    const fk = config.foreignKeys.find((f) =>
      f.reference().columns.some((c) => c.name === 'departed_expert_profile_id')
    );
    expect(fk).toBeDefined();
    expect(getTableName(fk?.reference().foreignTable ?? agencyMembers)).toBe('expert_profiles');
    expect(fk?.onDelete).toBe('set null');
  });

  it('has a partial index over the non-null rows only', () => {
    const index = config.indexes.find(
      (i) => i.config.name === 'agency_members_departed_expert_profile_idx'
    );
    expect(index).toBeDefined();
    expect(index?.config.unique).toBe(false);
    expect(index?.config.where).toBeDefined();
  });

  it('keeps the live-membership and single-owner partial uniques', () => {
    const uniques = config.indexes
      .filter((i) => i.config.unique)
      .map((i) => i.config.name)
      .sort((a, b) => (a ?? '').localeCompare(b ?? ''));
    expect(uniques).toEqual(['agency_owner_unique_idx', 'agency_user_idx']);
  });
});

describe('expert_profiles.agency_departed_at', () => {
  const config = getTableConfig(expertProfiles);

  it('is a nullable timestamptz with no default', () => {
    const column = config.columns.find((c) => c.name === 'agency_departed_at');
    expect(column?.getSQLType()).toBe('timestamp with time zone');
    expect(column?.notNull).toBe(false);
    expect(column?.hasDefault).toBe(false);
  });

  it('keeps the table-level indexes and checks', () => {
    expect(config.indexes.map((i) => i.config.name)).toContain('expert_profiles_agency_id_idx');
    expect(config.checks.map((c) => c.name)).toContain('expert_profiles_rating_average_range');
  });
});

describe('expert child tables keep their indexes', () => {
  it.each([
    [expertCompetency, ['expert_competency_unique_idx']],
    [expertCertifications, ['expert_cert_unique_idx']],
    [
      expertLanguages,
      ['expert_lang_language_idx', 'expert_lang_profile_idx', 'expert_lang_unique_idx'],
    ],
    [
      expertIndustries,
      ['expert_industry_industry_idx', 'expert_industry_profile_idx', 'expert_industry_unique_idx'],
    ],
    [workHistory, ['work_history_profile_idx', 'work_history_sort_idx']],
  ] as const)('%#', (table, names) => {
    const actual = getTableConfig(table)
      .indexes.map((i) => i.config.name ?? '')
      .sort((a, b) => a.localeCompare(b));
    expect(actual).toEqual(names);
  });
});
