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

type Owner = { id: string; firstName: string | null; lastName: string | null };
async function loadOwner(tx: DbExecutor, input: MigratedExpertInput): Promise<Owner> {
  const [owner] = await tx
    .select({
      id: users.id,
      firstName: users.firstName,
      lastName: users.lastName,
      phone: users.phone,
      verified: users.phoneVerifiedAt,
      avatar: users.avatarUrl,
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
  if (
    (owner.avatar && owner.avatar !== input.avatarUrl) ||
    (owner.phone && owner.phone !== input.phone) ||
    (input.phone !== null && !/^\+[1-9]\d{7,14}$/.test(input.phone))
  )
    throw new Refusal('owner_data_conflict');
  if (owner.avatar !== input.avatarUrl || owner.phone !== input.phone) {
    await tx
      .update(users)
      .set({ avatarUrl: input.avatarUrl, phone: input.phone, phoneVerifiedAt: null })
      .where(eq(users.id, owner.id));
  }
  return owner;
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
): Promise<{ id: string; verticalId: string }> {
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
  return { id, verticalId: vertical.id };
}

// The interactive editor deletes and reinserts rows. Migration keeps the source IDs stable.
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
    else if (
      prev.sortOrder !== sortOrder ||
      prev.company !== fields.company ||
      prev.role !== fields.role ||
      prev.startedAt.getTime() !== fields.startedAt.getTime() ||
      prev.endedAt?.getTime() !== fields.endedAt?.getTime() ||
      prev.isCurrent !== fields.isCurrent ||
      prev.responsibilities !== fields.responsibilities
    )
      throw new Refusal('history_conflict');
    rows.delete(rowId);
  }
  if (rows.size) throw new Refusal('history_conflict');
}

async function writeWeekly(tx: DbExecutor, id: string, input: MigratedExpertInput): Promise<void> {
  const current = await tx
    .select()
    .from(availabilityRules)
    .where(eq(availabilityRules.expertProfileId, id))
    .for('update');
  const rows = new Map(current.map((r) => [r.id, r]));
  for (const slot of input.slots) {
    const ruleId = await resolveMappedId(tx, 'availability_rule', slot.bubbleId);
    const previous = rows.get(ruleId);
    const { dayOfWeek, startTime, endTime } = slot;
    if (!previous) {
      await tx
        .insert(availabilityRules)
        .values({ id: ruleId, expertProfileId: id, dayOfWeek, startTime, endTime });
    } else if (
      previous.deletedAt ||
      previous.dayOfWeek !== dayOfWeek ||
      previous.startTime !== startTime ||
      previous.endTime !== endTime
    ) {
      throw new Refusal('schedule_conflict');
    }
    rows.delete(ruleId);
  }
  // No blind schedule replacement. Extra live slots may be edits made in the target.
  if ([...rows.values()].some((r) => !r.deletedAt)) throw new Refusal('schedule_conflict');
}

type Taxonomy = MigratedExpertInput['taxonomy'];

function requiredId(rows: readonly { id: string; key: string }[], key: string): string {
  const row = rows.find((r) => r.key === key);
  if (!row) throw new Refusal('taxonomy_reference_missing');
  return row.id;
}

// Composite unique keys on these four junction tables are the replay identity.
// Preserve retained rows and refuse drift (including staff-adjusted or staff-added ratings).
function additions<T>(expected: readonly T[], current: readonly T[], key: (row: T) => string): T[] {
  const pending = new Map(expected.map((row) => [key(row), row]));
  if (pending.size !== expected.length) throw new Refusal('taxonomy_conflict');
  for (const row of current) {
    if (!pending.delete(key(row))) throw new Refusal('taxonomy_conflict');
  }
  return [...pending.values()];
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
    selfProficiency: proficiency,
  }));
  const current = await tx
    .select({
      productId: expertCompetency.productId,
      supportTypeId: expertCompetency.supportTypeId,
      proficiency: expertCompetency.proficiency,
      selfProficiency: expertCompetency.selfProficiency,
    })
    .from(expertCompetency)
    .where(eq(expertCompetency.expertProfileId, expertProfileId))
    .for('update');
  const missing = additions(expected, current, (r) =>
    [r.productId, r.supportTypeId, r.proficiency, r.selfProficiency].join('/')
  );
  if (missing.length) {
    await tx.insert(expertCompetency).values(
      missing.map(({ productId, supportTypeId, proficiency }) => ({
        expertProfileId,
        productId,
        supportTypeId,
        proficiency,
        selfProficiency: proficiency,
      }))
    );
  }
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
    .select({ certificationId: expertCertifications.certificationId })
    .from(expertCertifications)
    .where(eq(expertCertifications.expertProfileId, expertProfileId))
    .for('update');
  const missing = additions(expected, current, (r) => r.certificationId);
  if (missing.length)
    await tx.insert(expertCertifications).values(missing.map((r) => ({ ...r, expertProfileId })));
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
    .select({ languageId: expertLanguages.languageId, proficiency: expertLanguages.proficiency })
    .from(expertLanguages)
    .where(eq(expertLanguages.expertProfileId, expertProfileId))
    .for('update');
  const missing = additions(expected, current, (r) => r.languageId + '/' + r.proficiency);
  if (missing.length)
    await tx.insert(expertLanguages).values(missing.map((r) => ({ ...r, expertProfileId })));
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
    .select({ industryId: expertIndustries.industryId })
    .from(expertIndustries)
    .where(eq(expertIndustries.expertProfileId, expertProfileId))
    .for('update');
  const missing = additions(expected, current, (r) => r.industryId);
  if (missing.length)
    await tx.insert(expertIndustries).values(missing.map((r) => ({ ...r, expertProfileId })));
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
        const { id, verticalId } = await writeProfile(tx, input, owner, agency);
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
