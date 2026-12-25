import { and, eq, inArray, isNull, like } from 'drizzle-orm';
import { deriveExpertChecklist } from '@balo/shared/experts';
import { soloAgencyName } from '@balo/shared/parties';
import { db } from '../client';
import {
  agencies,
  agencyMembers,
  availabilityRules,
  expertProfiles,
  expertCompetency,
  expertLanguages,
  expertCertifications,
  expertIndustries,
  products,
  supportTypes,
  certifications,
  certificationCategories,
  languages,
  industries,
  users,
  verticals,
  workHistory,
} from '../schema';
import type { DbExecutor } from './_shared/db-executor';
import { expertProfileIsPublic } from './_shared/expert-profile-public';
import { idMap, resolveMappedId } from './bubble-migration-accounts';
import { expertSearchabilityRepository } from './expert-searchability';
import { generateBaseUsername, pickNextAvailable } from './username-utils';

export interface MigratedExpertInput {
  bubbleId: string;
  userBubbleId: string;
  agencyBubbleId: string | null;
  createdAt: Date;
  headline: string;
  bio: string;
  timezone: string;
  rateCents: number;
  phone: string | null;
  avatarUrl: string;
  linkedinUrl: string | null;
  trailheadUrl: string | null;
  history: readonly {
    bubbleId: string;
    company: string;
    role: string;
    startedAt: Date;
    endedAt: Date | null;
    isCurrent: boolean;
    responsibilities: string | null;
  }[];
  yearStartedSalesforce: number | null;
  projectCountMin: number | null;
  projectLeadCountMin: number | null;
  isSalesforceMvp: boolean;
  isSalesforceCta: boolean;
  isCertifiedTrainer: boolean;
  taxonomy: {
    competencies: readonly { productSlug: string; supportSlug: string; proficiency: number }[];
    certificationSlugs: readonly string[];
    languages: readonly {
      code: string;
      proficiency: typeof expertLanguages.$inferInsert.proficiency;
    }[];
    industrySlugs: readonly string[];
  };
  slots: readonly { bubbleId: string; dayOfWeek: number; startTime: string; endTime: string }[];
}

type Reason =
  | 'migration_actor_unavailable'
  | 'owner_unavailable'
  | 'owner_already_verified'
  | 'owner_data_conflict'
  | 'agency_unresolved'
  | 'vertical_missing'
  | 'profile_conflict'
  | 'taxonomy_conflict'
  | 'taxonomy_reference_missing'
  | 'history_conflict'
  | 'schedule_conflict'
  | 'listing_mismatch'
  | 'username_missing'
  | 'target_error';
class Refusal extends Error {
  constructor(readonly reason: Reason) {
    super(reason);
  }
}

type Owner = Awaited<ReturnType<typeof loadOwner>>;
async function loadOwner(tx: DbExecutor, input: MigratedExpertInput) {
  const [owner] = await tx
    .select({
      id: users.id,
      firstName: users.firstName,
      lastName: users.lastName,
      phone: users.phone,
      verified: users.phoneVerifiedAt,
      avatar: users.avatarUrl,
      activeMode: users.activeMode,
    })
    .from(users)
    .where(
      and(
        eq(users.legacyBubbleId, input.userBubbleId),
        eq(users.status, 'active'),
        isNull(users.deletedAt)
      )
    )
    .for('update');
  if (!owner) throw new Refusal('owner_unavailable');
  if (owner.verified) throw new Refusal('owner_already_verified');
  return owner;
}

// Only a verified prior profile mapping permits refreshing a populated avatar.
// The account loader owns the phone too. Never replace an independently verified number.
async function syncOwner(
  tx: DbExecutor,
  owner: Owner,
  input: MigratedExpertInput,
  replay: boolean
) {
  if (!replay && owner.avatar && owner.avatar !== input.avatarUrl)
    throw new Refusal('owner_data_conflict');
  if (owner.phone && owner.phone !== input.phone) throw new Refusal('owner_data_conflict');
  if (input.phone !== null && !/^\+[1-9]\d{7,14}$/.test(input.phone))
    throw new Refusal('owner_data_conflict');
  if (
    owner.activeMode !== 'expert' ||
    owner.avatar !== input.avatarUrl ||
    owner.phone !== input.phone
  ) {
    await tx
      .update(users)
      .set({
        activeMode: 'expert',
        avatarUrl: input.avatarUrl,
        phone: input.phone,
        phoneVerifiedAt: null,
      })
      .where(eq(users.id, owner.id));
  }
}

// Shared agency membership is authority, never inferred from a profile caption or email domain.
async function resolveAgency(
  tx: DbExecutor,
  input: MigratedExpertInput,
  owner: Owner
): Promise<string> {
  if (input.agencyBubbleId !== null) {
    const [mapped] = await tx
      .select({ id: agencies.id })
      .from(idMap)
      .innerJoin(agencies, eq(agencies.id, idMap.baloId))
      .innerJoin(agencyMembers, eq(agencyMembers.agencyId, agencies.id))
      .where(
        and(
          eq(idMap.entity, 'agency'),
          eq(idMap.bubbleId, input.agencyBubbleId),
          eq(agencyMembers.userId, owner.id),
          isNull(agencyMembers.deletedAt)
        )
      )
      .for('share');
    if (!mapped) throw new Refusal('agency_unresolved');
    return mapped.id;
  }
  const id = await resolveMappedId(tx, 'solo_agency', input.userBubbleId);
  const [existing] = await tx.select({ id: agencies.id }).from(agencies).where(eq(agencies.id, id));
  const memberships = await tx
    .select({
      agencyId: agencyMembers.agencyId,
      role: agencyMembers.role,
      deletedAt: agencyMembers.deletedAt,
    })
    .from(agencyMembers)
    .where(eq(agencyMembers.userId, owner.id))
    .for('share');
  if (existing) {
    if (!memberships.some((m) => m.agencyId === id && m.role === 'owner' && !m.deletedAt))
      throw new Refusal('agency_unresolved');
  } else {
    if (memberships.length) throw new Refusal('agency_unresolved');
    await tx.insert(agencies).values({ id, name: soloAgencyName(owner.firstName, owner.lastName) });
    await tx
      .insert(agencyMembers)
      .values({ agencyId: id, userId: owner.id, role: 'owner', joinMethod: 'personal_workspace' });
  }
  return id;
}

async function writeProfile(
  tx: DbExecutor,
  input: MigratedExpertInput,
  owner: Owner,
  agencyId: string
): Promise<{ id: string; verticalId: string; replay: boolean }> {
  const [vertical] = await tx
    .select({ id: verticals.id })
    .from(verticals)
    .where(and(eq(verticals.slug, 'salesforce'), eq(verticals.isActive, true)));
  if (!vertical) throw new Refusal('vertical_missing');
  const id = await resolveMappedId(tx, 'expert_profile', input.bubbleId);
  const [existing] = await tx
    .select()
    .from(expertProfiles)
    .where(and(eq(expertProfiles.userId, owner.id), eq(expertProfiles.verticalId, vertical.id)))
    .for('update');
  const type = input.agencyBubbleId ? 'agency' : 'freelancer';
  const fields = {
    headline: input.headline,
    bio: input.bio,
    rateCents: input.rateCents,
    timezone: input.timezone,
    linkedinUrl: input.linkedinUrl,
    trailheadUrl: input.trailheadUrl,
    yearStartedSalesforce: input.yearStartedSalesforce,
    projectCountMin: input.projectCountMin,
    projectLeadCountMin: input.projectLeadCountMin,
    isSalesforceCta: input.isSalesforceCta,
    isSalesforceMvp: input.isSalesforceMvp,
    isCertifiedTrainer: input.isCertifiedTrainer,
  };
  if (existing) {
    if (
      existing.id !== id ||
      existing.agencyId !== agencyId ||
      existing.type !== type ||
      existing.agencyDepartedAt ||
      !existing.username ||
      !existing.approvedAt ||
      existing.applicationStatus !== 'approved'
    )
      throw new Refusal('profile_conflict');
    const keys = Object.keys(fields) as (keyof typeof fields)[];
    if (keys.some((key) => existing[key] !== fields[key]))
      await tx.update(expertProfiles).set(fields).where(eq(expertProfiles.id, id));
  } else {
    const base = generateBaseUsername(owner.firstName, owner.lastName);
    if (!base) throw new Refusal('username_missing');
    const taken = await tx
      .select({ username: expertProfiles.username })
      .from(expertProfiles)
      .where(like(expertProfiles.username, base.slice(0, 20) + '%'));
    const username = pickNextAvailable(
      base,
      taken.flatMap((row) => (row.username ? [row.username] : []))
    );
    // Carry a legacy approval forward effective on import. Never invent a historical staff decision.
    await tx.insert(expertProfiles).values({
      ...fields,
      id,
      userId: owner.id,
      verticalId: vertical.id,
      agencyId,
      type,
      username,
      createdAt: input.createdAt,
      applicationStatus: 'approved',
      approvedAt: new Date(),
      skillsLocked: true,
    });
  }
  return { id, verticalId: vertical.id, replay: existing !== undefined };
}

// A disappeared source item is actionable only if its target ID came from this loader.
// The caller holds the profile and child row locks. Keep the map when retiring a row.
async function requireMappedRows(
  tx: DbExecutor,
  entity: 'work_history' | 'availability_rule',
  ids: string[]
) {
  if (!ids.length) return;
  const mapped = await tx
    .select({ id: idMap.baloId })
    .from(idMap)
    .where(and(eq(idMap.entity, entity), inArray(idMap.baloId, ids)))
    .for('share');
  const owned = new Set(mapped.map((row) => row.id));
  if (ids.some((id) => !owned.has(id)))
    throw new Refusal(entity === 'work_history' ? 'history_conflict' : 'schedule_conflict');
}

function historyChanged(
  prev: typeof workHistory.$inferSelect,
  fields: Omit<MigratedExpertInput['history'][number], 'bubbleId'>,
  sortOrder: number
) {
  return (
    prev.sortOrder !== sortOrder ||
    prev.company !== fields.company ||
    prev.role !== fields.role ||
    prev.startedAt.getTime() !== fields.startedAt.getTime() ||
    prev.endedAt?.getTime() !== fields.endedAt?.getTime() ||
    prev.isCurrent !== fields.isCurrent ||
    prev.responsibilities !== fields.responsibilities
  );
}

async function writeHistory(tx: DbExecutor, id: string, input: MigratedExpertInput): Promise<void> {
  const existing = await tx
    .select()
    .from(workHistory)
    .where(eq(workHistory.expertProfileId, id))
    .for('update');
  const rows = new Map(existing.map((r) => [r.id, r]));
  for (const [sortOrder, { bubbleId, ...fields }] of input.history.entries()) {
    const rowId = await resolveMappedId(tx, 'work_history', bubbleId);
    const prev = rows.get(rowId);
    if (!prev)
      await tx.insert(workHistory).values({ id: rowId, expertProfileId: id, sortOrder, ...fields });
    else if (historyChanged(prev, fields, sortOrder))
      await tx
        .update(workHistory)
        .set({ sortOrder, ...fields })
        .where(eq(workHistory.id, rowId));
    rows.delete(rowId);
  }
  const retired = [...rows.keys()];
  await requireMappedRows(tx, 'work_history', retired);
  if (retired.length)
    await tx
      .delete(workHistory)
      .where(and(eq(workHistory.expertProfileId, id), inArray(workHistory.id, retired)));
}

async function writeWeekly(tx: DbExecutor, id: string, input: MigratedExpertInput): Promise<void> {
  const current = await tx
    .select()
    .from(availabilityRules)
    .where(eq(availabilityRules.expertProfileId, id))
    .for('update');
  const rows = new Map(current.map((r) => [r.id, r]));
  for (const { bubbleId, ...slot } of input.slots) {
    const ruleId = await resolveMappedId(tx, 'availability_rule', bubbleId);
    const previous = rows.get(ruleId);
    if (!previous) {
      await tx.insert(availabilityRules).values({ id: ruleId, expertProfileId: id, ...slot });
    } else if (
      previous.deletedAt ||
      previous.dayOfWeek !== slot.dayOfWeek ||
      previous.startTime !== slot.startTime ||
      previous.endTime !== slot.endTime
    ) {
      await tx
        .update(availabilityRules)
        .set({ ...slot, deletedAt: null })
        .where(eq(availabilityRules.id, ruleId));
    }
    rows.delete(ruleId);
  }
  const retired = [...rows.values()].filter((r) => !r.deletedAt).map((r) => r.id);
  await requireMappedRows(tx, 'availability_rule', retired);
  if (retired.length)
    await tx
      .update(availabilityRules)
      .set({ deletedAt: new Date() })
      .where(
        and(eq(availabilityRules.expertProfileId, id), inArray(availabilityRules.id, retired))
      );
}

type Taxonomy = MigratedExpertInput['taxonomy'];

function requiredId(rows: readonly { id: string; key: string }[], key: string): string {
  const row = rows.find((r) => r.key === key);
  if (!row) throw new Refusal('taxonomy_reference_missing');
  return row.id;
}

type Association =
  | 'expert_competency'
  | 'expert_certification'
  | 'expert_language'
  | 'expert_industry';

// These Bubble lists have no row ID. Use the mapped profile and immutable reference
// IDs, never mutable scores, as the composite key. Do not adopt a target row just
// because its natural key matches. Even a removal must prove the exact prior row ID.
async function associationChanges<T, R extends T & { id: string }>(
  tx: DbExecutor,
  entity: Association,
  profileId: string,
  expected: readonly T[],
  current: readonly R[],
  identity: (row: T) => string
) {
  const key = (row: T) => profileId + '/' + identity(row);
  const pending = new Map(expected.map((row) => [key(row), row]));
  if (pending.size !== expected.length) throw new Refusal('taxonomy_conflict');
  const mappings = current.length
    ? await tx
        .select()
        .from(idMap)
        .where(and(eq(idMap.entity, entity), inArray(idMap.bubbleId, current.map(key))))
        .for('share')
    : [];
  const owned = new Map(mappings.map((r) => [r.bubbleId, r.baloId]));
  const kept: { row: R; next: T }[] = [];
  const removed: R[] = [];
  for (const row of current) {
    const k = key(row);
    if (owned.get(k) !== row.id) throw new Refusal('taxonomy_conflict');
    const next = pending.get(k);
    if (next === undefined) removed.push(row);
    else kept.push({ row, next });
    pending.delete(k);
  }
  const added: (T & { id: string; expertProfileId: string })[] = [];
  for (const [k, value] of pending) {
    const id = await resolveMappedId(tx, entity, k);
    added.push({ ...value, id, expertProfileId: profileId });
  }
  return { added, kept, removed };
}

async function writeCompetencies(
  tx: DbExecutor,
  expertProfileId: string,
  verticalId: string,
  plan: Taxonomy
): Promise<void> {
  const productSlugs = [...new Set(plan.competencies.map((r) => r.productSlug))];
  const supportSlugs = [...new Set(plan.competencies.map((r) => r.supportSlug))];
  const productRows = productSlugs.length
    ? await tx
        .select({ id: products.id, key: products.slug })
        .from(products)
        .where(
          and(
            eq(products.verticalId, verticalId),
            eq(products.isActive, true),
            inArray(products.slug, productSlugs)
          )
        )
        .for('share')
    : [];
  const supportRows = supportSlugs.length
    ? await tx
        .select({ id: supportTypes.id, key: supportTypes.slug })
        .from(supportTypes)
        .where(
          and(
            eq(supportTypes.verticalId, verticalId),
            eq(supportTypes.isActive, true),
            inArray(supportTypes.slug, supportSlugs)
          )
        )
        .for('share')
    : [];
  const expected = plan.competencies.map(({ productSlug, supportSlug, proficiency }) => ({
    productId: requiredId(productRows, productSlug),
    supportTypeId: requiredId(supportRows, supportSlug),
    proficiency,
  }));
  const current = await tx
    .select()
    .from(expertCompetency)
    .where(eq(expertCompetency.expertProfileId, expertProfileId))
    .for('update');
  // Staff-added and adjusted ratings carry information Bubble cannot reproduce.
  if (current.some((r) => r.selfProficiency !== r.proficiency))
    throw new Refusal('taxonomy_conflict');
  const { added, kept, removed } = await associationChanges(
    tx,
    'expert_competency',
    expertProfileId,
    expected,
    current,
    (r) => r.productId + '/' + r.supportTypeId
  );
  if (removed.length)
    await tx.delete(expertCompetency).where(
      inArray(
        expertCompetency.id,
        removed.map((r) => r.id)
      )
    );
  for (const { row, next } of kept) {
    if (row.proficiency !== next.proficiency)
      await tx
        .update(expertCompetency)
        .set({ proficiency: next.proficiency, selfProficiency: next.proficiency })
        .where(eq(expertCompetency.id, row.id));
  }
  if (added.length)
    await tx
      .insert(expertCompetency)
      .values(added.map((r) => ({ ...r, selfProficiency: r.proficiency })));
}

async function writeCredentials(
  tx: DbExecutor,
  expertProfileId: string,
  verticalId: string,
  plan: Taxonomy
): Promise<void> {
  const refs = plan.certificationSlugs.length
    ? await tx
        .select({ id: certifications.id, key: certifications.slug })
        .from(certifications)
        .innerJoin(
          certificationCategories,
          eq(certificationCategories.id, certifications.categoryId)
        )
        .where(
          and(
            eq(certifications.verticalId, verticalId),
            eq(certifications.isActive, true),
            eq(certificationCategories.isActive, true),
            inArray(certifications.slug, [...plan.certificationSlugs])
          )
        )
        .for('share')
    : [];
  const expected = plan.certificationSlugs.map((slug) => ({
    certificationId: requiredId(refs, slug),
  }));
  const current = await tx
    .select()
    .from(expertCertifications)
    .where(eq(expertCertifications.expertProfileId, expertProfileId))
    .for('update');
  const { added, removed } = await associationChanges(
    tx,
    'expert_certification',
    expertProfileId,
    expected,
    current,
    (r) => r.certificationId
  );
  if (removed.some((r) => r.credentialUrl !== null || r.earnedAt !== null || r.expiresAt !== null))
    throw new Refusal('taxonomy_conflict');
  if (removed.length)
    await tx.delete(expertCertifications).where(
      inArray(
        expertCertifications.id,
        removed.map((r) => r.id)
      )
    );
  if (added.length) await tx.insert(expertCertifications).values(added);
}

async function writeLanguages(
  tx: DbExecutor,
  expertProfileId: string,
  plan: Taxonomy
): Promise<void> {
  const codes = plan.languages.map((l) => l.code);
  const refs = codes.length
    ? await tx
        .select({ id: languages.id, key: languages.code })
        .from(languages)
        .where(and(eq(languages.isActive, true), inArray(languages.code, codes)))
        .for('share')
    : [];
  const expected = plan.languages.map((l) => ({
    languageId: requiredId(refs, l.code),
    proficiency: l.proficiency,
  }));
  const current = await tx
    .select()
    .from(expertLanguages)
    .where(eq(expertLanguages.expertProfileId, expertProfileId))
    .for('update');
  const { added, kept, removed } = await associationChanges(
    tx,
    'expert_language',
    expertProfileId,
    expected,
    current,
    (r) => r.languageId
  );
  for (const { row, next } of kept) {
    if (row.proficiency !== next.proficiency)
      await tx
        .update(expertLanguages)
        .set({ proficiency: next.proficiency })
        .where(eq(expertLanguages.id, row.id));
  }
  if (removed.length)
    await tx.delete(expertLanguages).where(
      inArray(
        expertLanguages.id,
        removed.map((r) => r.id)
      )
    );
  if (added.length) await tx.insert(expertLanguages).values(added);
}

async function writeTaxonomy(
  tx: DbExecutor,
  expertProfileId: string,
  verticalId: string,
  plan: Taxonomy
): Promise<void> {
  await writeCompetencies(tx, expertProfileId, verticalId, plan);
  await writeCredentials(tx, expertProfileId, verticalId, plan);
  await writeLanguages(tx, expertProfileId, plan);
  const refs = plan.industrySlugs.length
    ? await tx
        .select({ id: industries.id, key: industries.slug })
        .from(industries)
        .where(
          and(eq(industries.isActive, true), inArray(industries.slug, [...plan.industrySlugs]))
        )
        .for('share')
    : [];
  const expected = plan.industrySlugs.map((slug) => ({ industryId: requiredId(refs, slug) }));
  const current = await tx
    .select()
    .from(expertIndustries)
    .where(eq(expertIndustries.expertProfileId, expertProfileId))
    .for('update');
  const { added, removed } = await associationChanges(
    tx,
    'expert_industry',
    expertProfileId,
    expected,
    current,
    (r) => r.industryId
  );
  if (removed.length)
    await tx.delete(expertIndustries).where(
      inArray(
        expertIndustries.id,
        removed.map((r) => r.id)
      )
    );
  if (added.length) await tx.insert(expertIndustries).values(added);
}

async function reconcile(tx: DbExecutor, id: string, migrationActorId: string): Promise<void> {
  const snapshot = await expertSearchabilityRepository.loadInputs(id, tx);
  if (!snapshot || snapshot.inputs.phoneVerifiedAt || snapshot.inputs.calendarConnections.length)
    throw new Refusal('listing_mismatch');
  const { searchable, bookable, failingItems } = deriveExpertChecklist(snapshot.inputs);
  if (!searchable || bookable) throw new Refusal('listing_mismatch');
  // Dedicated migration actor and existing listing backfill vocabulary. Do not call the API emit path.
  await expertSearchabilityRepository.applySearchable(
    {
      expertProfileId: id,
      actorUserId: migrationActorId,
      source: 'listing_flags_backfill',
      searchable,
      bookable,
      failingItems,
    },
    tx
  );
  const [visible] = await tx
    .select({ bookable: expertProfiles.bookable })
    .from(expertProfiles)
    .where(and(eq(expertProfiles.id, id), expertProfileIsPublic));
  if (!visible || visible.bookable) throw new Refusal('listing_mismatch');
}

export const bubbleMigrationExpertsRepository = {
  /** Requires BAL-682's id_map. Any refusal rolls back the whole expert, including new map entries. */
  async loadOne(
    input: MigratedExpertInput,
    migrationActorId: string
  ): Promise<'reconciled' | Reason> {
    try {
      await db.transaction(async (tx) => {
        const [actor] = await tx
          .select({ id: users.id })
          .from(users)
          .where(
            and(
              eq(users.id, migrationActorId),
              isNull(users.legacyBubbleId),
              isNull(users.deletedAt),
              eq(users.status, 'active')
            )
          )
          .for('share');
        if (!actor) throw new Refusal('migration_actor_unavailable');
        const owner = await loadOwner(tx, input);
        const agency = await resolveAgency(tx, input, owner);
        const { id, verticalId, replay } = await writeProfile(tx, input, owner, agency);
        await syncOwner(tx, owner, input, replay);
        await writeTaxonomy(tx, id, verticalId, input.taxonomy);
        await writeHistory(tx, id, input);
        await writeWeekly(tx, id, input);
        await reconcile(tx, id, actor.id);
      });
      return 'reconciled';
    } catch (error) {
      return error instanceof Refusal ? error.reason : 'target_error';
    }
  },
};
