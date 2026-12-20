import { and, desc, eq, inArray, isNull } from 'drizzle-orm';
import {
  BILLING_CONFIG_AUDIT_ACTIONS,
  BILLING_CONFIG_AUDIT_ENTITY_TYPES,
  BILLING_REGIONS,
  LOCKED_BILLING_REGION,
  TAX_CLIENT_SCOPES,
  TAX_ID_CONDITIONS,
  entityActivationBlockers,
  type ActivationBlocker,
  type BillingConfigAuditAction,
  type BillingConfigAuditMetadata,
  type BillingEntityCode,
  type BillingEntityStatus,
  type BillingRegion,
  type InvoiceCurrency,
  type TaxClientScope,
  type TaxIdCondition,
} from '@balo/shared/tax';
import { db } from '../client';
import { auditEvents, billingEntities, billingEntityRouting, taxRules, users } from '../schema';
import type { DbExecutor } from './_shared/db-executor';
import { auditEventsRepository } from './audit-events';

// ── Row shapes ─────────────────────────────────────────────────────────

/**
 * One live billing company. `xero_tenant_id` is deliberately NOT projected: nothing reads it
 * until BAL-200 v2, and leaving it out keeps it off the staff page.
 */
export interface BillingEntityRow {
  id: string;
  code: BillingEntityCode;
  displayName: string;
  legalName: string | null;
  taxNumber: string | null;
  address: string | null;
  countryCode: string;
  invoiceCurrency: string;
  status: BillingEntityStatus;
  activatedAt: Date | null;
  activatedByUserId: string | null;
}

/** One live routing row, with the code of the company it points at. */
export interface RoutingRow {
  id: string;
  region: BillingRegion;
  billingEntityId: string;
  billingEntityCode: BillingEntityCode;
}

/** One live tax rule, with its company's code. Assignable to `TaxRuleForResolution`. */
export interface TaxRuleRow {
  id: string;
  billingEntityId: string;
  billingEntityCode: BillingEntityCode;
  clientScope: TaxClientScope;
  taxIdCondition: TaxIdCondition;
  taxLabel: string;
  rateBps: number | null;
  invoiceNote: string | null;
  enabled: boolean;
}

/** Everything the resolver and the staff page read, in display order. */
export interface BillingConfigSnapshot {
  entities: BillingEntityRow[];
  routing: RoutingRow[];
  rules: TaxRuleRow[];
}

/** One `billing_config.*` audit row for "Recent changes". `metadata` is parsed by the reader. */
export interface BillingConfigChangeRow {
  id: string;
  action: string;
  createdAt: Date;
  metadata: unknown;
  actorFirstName: string | null;
  actorLastName: string | null;
}

// ── Write inputs and outcomes ──────────────────────────────────────────

/** Every write names the staff member and the reason they gave; both land on the audit row. */
interface BillingConfigWriteBase {
  actorUserId: string;
  reason: string;
}

export interface UpdateTaxRuleInput extends BillingConfigWriteBase {
  ruleId: string;
  taxLabel: string;
  /** Required: a rate, once set, can never be cleared back to "not set". */
  rateBps: number;
  invoiceNote: string | null;
}

export type UpdateTaxRuleResult =
  | { outcome: 'not_found' }
  | { outcome: 'unchanged'; rule: TaxRuleRow }
  | { outcome: 'updated'; before: TaxRuleRow; after: TaxRuleRow };

export interface SetTaxRuleEnabledInput extends BillingConfigWriteBase {
  ruleId: string;
  enabled: boolean;
}

export type SetTaxRuleEnabledResult =
  | { outcome: 'not_found' }
  | { outcome: 'unchanged'; rule: TaxRuleRow }
  | { outcome: 'changed'; before: TaxRuleRow; after: TaxRuleRow };

export interface SetBillingRoutingInput extends BillingConfigWriteBase {
  region: BillingRegion;
  billingEntityCode: BillingEntityCode;
}

export type SetBillingRoutingResult =
  | { outcome: 'region_locked' }
  | { outcome: 'not_found' }
  | { outcome: 'entity_inactive'; billingEntityCode: BillingEntityCode }
  | { outcome: 'unchanged' }
  | {
      outcome: 'changed';
      /** The `billing_entity_routing` row that moved (the audit row's entity id). */
      routingId: string;
      region: BillingRegion;
      fromCode: BillingEntityCode;
      toCode: BillingEntityCode;
    };

export interface UpdateBillingEntityDetailsInput extends BillingConfigWriteBase {
  entityId: string;
  /** Non-null: once set, details cannot be cleared, so an active company stays complete. */
  legalName: string;
  taxNumber: string;
  address: string;
  invoiceCurrency: InvoiceCurrency;
}

export type UpdateBillingEntityDetailsResult =
  | { outcome: 'not_found' }
  | { outcome: 'unchanged'; entity: BillingEntityRow }
  | { outcome: 'updated'; before: BillingEntityRow; after: BillingEntityRow };

export interface ActivateBillingEntityInput extends BillingConfigWriteBase {
  entityId: string;
}

export type ActivateBillingEntityResult =
  | { outcome: 'not_found' }
  | { outcome: 'already_active'; entity: BillingEntityRow }
  | { outcome: 'incomplete'; entity: BillingEntityRow; blockers: ActivationBlocker[] }
  | { outcome: 'activated'; entity: BillingEntityRow };

// ── Internals ──────────────────────────────────────────────────────────

/** The default "Recent changes" page size. */
const RECENT_CHANGES_DEFAULT_LIMIT = 20;

const ENTITY_COLUMNS = {
  id: billingEntities.id,
  code: billingEntities.code,
  displayName: billingEntities.displayName,
  legalName: billingEntities.legalName,
  taxNumber: billingEntities.taxNumber,
  address: billingEntities.address,
  countryCode: billingEntities.countryCode,
  invoiceCurrency: billingEntities.invoiceCurrency,
  status: billingEntities.status,
  activatedAt: billingEntities.activatedAt,
  activatedByUserId: billingEntities.activatedByUserId,
};

const RULE_COLUMNS = {
  id: taxRules.id,
  billingEntityId: taxRules.billingEntityId,
  billingEntityCode: billingEntities.code,
  clientScope: taxRules.clientScope,
  taxIdCondition: taxRules.taxIdCondition,
  taxLabel: taxRules.taxLabel,
  rateBps: taxRules.rateBps,
  invoiceNote: taxRules.invoiceNote,
  enabled: taxRules.enabled,
};

/** Ascending by position in a closed vocabulary tuple. */
function byVocabulary<T extends string>(order: readonly T[]): (a: T, b: T) => number {
  return (a, b) => order.indexOf(a) - order.indexOf(b);
}

const byRegion = byVocabulary(BILLING_REGIONS);
const byScope = byVocabulary(TAX_CLIENT_SCOPES);
const byCondition = byVocabulary(TAX_ID_CONDITIONS);

function compareRules(a: TaxRuleRow, b: TaxRuleRow): number {
  return (
    a.billingEntityCode.localeCompare(b.billingEntityCode) ||
    byScope(a.clientScope, b.clientScope) ||
    byCondition(a.taxIdCondition, b.taxIdCondition)
  );
}

/** Lock one live rule `FOR UPDATE`, joined to its live company for the code. */
async function lockRule(exec: DbExecutor, ruleId: string): Promise<TaxRuleRow | undefined> {
  const [rule] = await exec
    .select(RULE_COLUMNS)
    .from(taxRules)
    .innerJoin(billingEntities, eq(billingEntities.id, taxRules.billingEntityId))
    .where(
      and(eq(taxRules.id, ruleId), isNull(taxRules.deletedAt), isNull(billingEntities.deletedAt))
    )
    .for('update', { of: taxRules });
  return rule;
}

/** Lock one live company `FOR UPDATE`. */
async function lockEntity(
  exec: DbExecutor,
  entityId: string
): Promise<BillingEntityRow | undefined> {
  const [entity] = await exec
    .select(ENTITY_COLUMNS)
    .from(billingEntities)
    .where(and(eq(billingEntities.id, entityId), isNull(billingEntities.deletedAt)))
    .for('update');
  return entity;
}

type BillingConfigAuditEntityType =
  (typeof BILLING_CONFIG_AUDIT_ENTITY_TYPES)[keyof typeof BILLING_CONFIG_AUDIT_ENTITY_TYPES];

/** The ADR-1030 audit row for one billing-config write, on the write's own transaction. */
async function recordChange(
  exec: DbExecutor,
  input: {
    actorUserId: string;
    action: BillingConfigAuditAction;
    entityType: BillingConfigAuditEntityType;
    entityId: string;
    metadata: BillingConfigAuditMetadata;
  }
): Promise<void> {
  if (input.metadata.reason.trim() === '') {
    throw new Error('A billing config change needs a reason');
  }
  await auditEventsRepository.record(
    {
      actorUserId: input.actorUserId,
      action: input.action,
      entityType: input.entityType,
      entityId: input.entityId,
      metadata: input.metadata,
    },
    exec
  );
}

// ── Repository ─────────────────────────────────────────────────────────

/**
 * billingConfigRepository (BAL-711, ADR-1066) — the only access path to `billing_entities`,
 * `billing_entity_routing` and `tax_rules`.
 *
 * Every write is ONE transaction: lock the row `FOR UPDATE`, return `unchanged` (no write, no
 * audit row) when nothing differs, otherwise UPDATE and record the `billing_config.*` audit row
 * in the same transaction (ADR-1030), with `{ before, after, reason }` in its metadata
 * (`billingConfigAuditMetadataSchema`). A business outcome is returned, never thrown; a DB fault
 * (including a CHECK the caller failed to pre-validate) throws and rolls back.
 */
export const billingConfigRepository = {
  /**
   * Every live company, routing row and rule. Entities by code; routing in `BILLING_REGIONS`
   * order; rules by code, then `TAX_CLIENT_SCOPES` order, then `TAX_ID_CONDITIONS` order.
   *
   * The three reads are not one snapshot. A torn read still fails closed: each write touches a
   * single table, a company is never switched back off, and routing only ever points at an
   * active company, so mixing old and new rows can only resolve to "no rule".
   *
   * Pass a transaction to read on it: the kickoff tax lock resolves inside the gate's own
   * transaction (`lockRequestTaxTx`), so it sees exactly the rules that transaction sees.
   */
  loadConfig: async (exec: DbExecutor = db): Promise<BillingConfigSnapshot> => {
    const [entities, routing, rules] = await Promise.all([
      exec.select(ENTITY_COLUMNS).from(billingEntities).where(isNull(billingEntities.deletedAt)),
      exec
        .select({
          id: billingEntityRouting.id,
          region: billingEntityRouting.region,
          billingEntityId: billingEntityRouting.billingEntityId,
          billingEntityCode: billingEntities.code,
        })
        .from(billingEntityRouting)
        .innerJoin(billingEntities, eq(billingEntities.id, billingEntityRouting.billingEntityId))
        .where(and(isNull(billingEntityRouting.deletedAt), isNull(billingEntities.deletedAt))),
      exec
        .select(RULE_COLUMNS)
        .from(taxRules)
        .innerJoin(billingEntities, eq(billingEntities.id, taxRules.billingEntityId))
        .where(and(isNull(taxRules.deletedAt), isNull(billingEntities.deletedAt))),
    ]);

    return {
      entities: entities.sort((a, b) => a.code.localeCompare(b.code)),
      routing: routing.sort((a, b) => byRegion(a.region, b.region)),
      rules: rules.sort(compareRules),
    };
  },

  /**
   * The newest `billing_config.*` audit rows, with the actor's name (null for a system actor).
   * Ordered `created_at DESC, seq DESC` (the BAL-426 contract). `limit <= 0` answers `[]`.
   */
  listRecentChanges: async (
    limit: number = RECENT_CHANGES_DEFAULT_LIMIT
  ): Promise<BillingConfigChangeRow[]> => {
    if (limit <= 0) {
      return [];
    }
    return db
      .select({
        id: auditEvents.id,
        action: auditEvents.action,
        createdAt: auditEvents.createdAt,
        metadata: auditEvents.metadata,
        actorFirstName: users.firstName,
        actorLastName: users.lastName,
      })
      .from(auditEvents)
      .leftJoin(users, eq(users.id, auditEvents.actorUserId))
      .where(inArray(auditEvents.action, Object.values(BILLING_CONFIG_AUDIT_ACTIONS)))
      .orderBy(desc(auditEvents.createdAt), desc(auditEvents.seq))
      .limit(limit);
  },

  /** Edit a rule's tax name, rate and invoice note. → `billing_config.tax_rule_updated`. */
  updateRule: async (input: UpdateTaxRuleInput): Promise<UpdateTaxRuleResult> => {
    return db.transaction(async (tx) => {
      const before = await lockRule(tx, input.ruleId);
      if (before === undefined) {
        return { outcome: 'not_found' };
      }
      if (
        before.taxLabel === input.taxLabel &&
        before.rateBps === input.rateBps &&
        before.invoiceNote === input.invoiceNote
      ) {
        return { outcome: 'unchanged', rule: before };
      }

      await tx
        .update(taxRules)
        .set({
          taxLabel: input.taxLabel,
          rateBps: input.rateBps,
          invoiceNote: input.invoiceNote,
          updatedAt: new Date(),
        })
        .where(eq(taxRules.id, before.id));

      const after: TaxRuleRow = {
        ...before,
        taxLabel: input.taxLabel,
        rateBps: input.rateBps,
        invoiceNote: input.invoiceNote,
      };

      await recordChange(tx, {
        actorUserId: input.actorUserId,
        action: BILLING_CONFIG_AUDIT_ACTIONS.RULE_UPDATED,
        entityType: BILLING_CONFIG_AUDIT_ENTITY_TYPES.TAX_RULE,
        entityId: before.id,
        metadata: {
          before: {
            taxLabel: before.taxLabel,
            rateBps: before.rateBps,
            invoiceNote: before.invoiceNote,
          },
          after: {
            taxLabel: after.taxLabel,
            rateBps: after.rateBps,
            invoiceNote: after.invoiceNote,
          },
          reason: input.reason,
          billingEntityCode: before.billingEntityCode,
          clientScope: before.clientScope,
          taxIdCondition: before.taxIdCondition,
        },
      });

      return { outcome: 'updated', before, after };
    });
  },

  /** Switch a rule on or off. → `billing_config.tax_rule_enabled_changed`. */
  setRuleEnabled: async (input: SetTaxRuleEnabledInput): Promise<SetTaxRuleEnabledResult> => {
    return db.transaction(async (tx) => {
      const before = await lockRule(tx, input.ruleId);
      if (before === undefined) {
        return { outcome: 'not_found' };
      }
      if (before.enabled === input.enabled) {
        return { outcome: 'unchanged', rule: before };
      }

      await tx
        .update(taxRules)
        .set({ enabled: input.enabled, updatedAt: new Date() })
        .where(eq(taxRules.id, before.id));

      const after: TaxRuleRow = { ...before, enabled: input.enabled };

      await recordChange(tx, {
        actorUserId: input.actorUserId,
        action: BILLING_CONFIG_AUDIT_ACTIONS.RULE_ENABLED_CHANGED,
        entityType: BILLING_CONFIG_AUDIT_ENTITY_TYPES.TAX_RULE,
        entityId: before.id,
        metadata: {
          before: { enabled: before.enabled },
          after: { enabled: after.enabled },
          reason: input.reason,
          billingEntityCode: before.billingEntityCode,
          clientScope: before.clientScope,
          taxIdCondition: before.taxIdCondition,
        },
      });

      return { outcome: 'changed', before, after };
    });
  },

  /**
   * Point a region at a billing company. → `billing_config.routing_changed`.
   *
   * `AU` is refused first (`region_locked`), even when the target is already Balo AU. The target
   * company is locked `FOR SHARE` and must be active, so routing can never point at a company
   * that cannot issue invoices.
   */
  setRouting: async (input: SetBillingRoutingInput): Promise<SetBillingRoutingResult> => {
    if (input.region === LOCKED_BILLING_REGION) {
      return { outcome: 'region_locked' };
    }

    return db.transaction(async (tx) => {
      const [current] = await tx
        .select({
          id: billingEntityRouting.id,
          billingEntityId: billingEntityRouting.billingEntityId,
          billingEntityCode: billingEntities.code,
        })
        .from(billingEntityRouting)
        .innerJoin(billingEntities, eq(billingEntities.id, billingEntityRouting.billingEntityId))
        .where(
          and(eq(billingEntityRouting.region, input.region), isNull(billingEntityRouting.deletedAt))
        )
        .for('update', { of: billingEntityRouting });
      if (current === undefined) {
        return { outcome: 'not_found' };
      }

      const [target] = await tx
        .select({ id: billingEntities.id, status: billingEntities.status })
        .from(billingEntities)
        .where(
          and(eq(billingEntities.code, input.billingEntityCode), isNull(billingEntities.deletedAt))
        )
        .for('share');
      if (target === undefined) {
        return { outcome: 'not_found' };
      }
      if (target.status !== 'active') {
        return { outcome: 'entity_inactive', billingEntityCode: input.billingEntityCode };
      }
      if (target.id === current.billingEntityId) {
        return { outcome: 'unchanged' };
      }

      await tx
        .update(billingEntityRouting)
        .set({ billingEntityId: target.id, updatedAt: new Date() })
        .where(eq(billingEntityRouting.id, current.id));

      await recordChange(tx, {
        actorUserId: input.actorUserId,
        action: BILLING_CONFIG_AUDIT_ACTIONS.ROUTING_CHANGED,
        entityType: BILLING_CONFIG_AUDIT_ENTITY_TYPES.ROUTING,
        entityId: current.id,
        metadata: {
          before: { billingEntityCode: current.billingEntityCode },
          after: { billingEntityCode: input.billingEntityCode },
          reason: input.reason,
          billingEntityCode: input.billingEntityCode,
          region: input.region,
        },
      });

      return {
        outcome: 'changed',
        routingId: current.id,
        region: input.region,
        fromCode: current.billingEntityCode,
        toCode: input.billingEntityCode,
      };
    });
  },

  /** Set a company's legal details and invoice currency. → `billing_config.entity_updated`. */
  updateEntityDetails: async (
    input: UpdateBillingEntityDetailsInput
  ): Promise<UpdateBillingEntityDetailsResult> => {
    return db.transaction(async (tx) => {
      const before = await lockEntity(tx, input.entityId);
      if (before === undefined) {
        return { outcome: 'not_found' };
      }
      if (
        before.legalName === input.legalName &&
        before.taxNumber === input.taxNumber &&
        before.address === input.address &&
        before.invoiceCurrency === input.invoiceCurrency
      ) {
        return { outcome: 'unchanged', entity: before };
      }

      await tx
        .update(billingEntities)
        .set({
          legalName: input.legalName,
          taxNumber: input.taxNumber,
          address: input.address,
          invoiceCurrency: input.invoiceCurrency,
          updatedAt: new Date(),
        })
        .where(eq(billingEntities.id, before.id));

      const after: BillingEntityRow = {
        ...before,
        legalName: input.legalName,
        taxNumber: input.taxNumber,
        address: input.address,
        invoiceCurrency: input.invoiceCurrency,
      };

      await recordChange(tx, {
        actorUserId: input.actorUserId,
        action: BILLING_CONFIG_AUDIT_ACTIONS.ENTITY_UPDATED,
        entityType: BILLING_CONFIG_AUDIT_ENTITY_TYPES.BILLING_ENTITY,
        entityId: before.id,
        metadata: {
          before: {
            legalName: before.legalName,
            taxNumber: before.taxNumber,
            address: before.address,
            invoiceCurrency: before.invoiceCurrency,
          },
          after: {
            legalName: after.legalName,
            taxNumber: after.taxNumber,
            address: after.address,
            invoiceCurrency: after.invoiceCurrency,
          },
          reason: input.reason,
          billingEntityCode: before.code,
        },
      });

      return { outcome: 'updated', before, after };
    });
  },

  /**
   * Switch a company on. → `billing_config.entity_activated`.
   *
   * The company's live rules are locked `FOR SHARE` and checked with `entityActivationBlockers`,
   * the same predicate the staff page uses to enable "Switch on". Refused (`incomplete`) while
   * any blocker remains. Never switches a company off.
   */
  activateEntity: async (
    input: ActivateBillingEntityInput
  ): Promise<ActivateBillingEntityResult> => {
    return db.transaction(async (tx) => {
      const entity = await lockEntity(tx, input.entityId);
      if (entity === undefined) {
        return { outcome: 'not_found' };
      }
      if (entity.status === 'active') {
        return { outcome: 'already_active', entity };
      }

      const rules = await tx
        .select({ rateBps: taxRules.rateBps })
        .from(taxRules)
        .where(and(eq(taxRules.billingEntityId, entity.id), isNull(taxRules.deletedAt)))
        .for('share');
      const blockers = entityActivationBlockers(entity, rules);
      if (blockers.length > 0) {
        return { outcome: 'incomplete', entity, blockers };
      }

      const now = new Date();
      await tx
        .update(billingEntities)
        .set({
          status: 'active',
          activatedAt: now,
          activatedByUserId: input.actorUserId,
          updatedAt: now,
        })
        .where(eq(billingEntities.id, entity.id));

      const activated: BillingEntityRow = {
        ...entity,
        status: 'active',
        activatedAt: now,
        activatedByUserId: input.actorUserId,
      };

      await recordChange(tx, {
        actorUserId: input.actorUserId,
        action: BILLING_CONFIG_AUDIT_ACTIONS.ENTITY_ACTIVATED,
        entityType: BILLING_CONFIG_AUDIT_ENTITY_TYPES.BILLING_ENTITY,
        entityId: entity.id,
        metadata: {
          before: { status: entity.status },
          after: { status: activated.status },
          reason: input.reason,
          billingEntityCode: entity.code,
        },
      });

      return { outcome: 'activated', entity: activated };
    });
  },
};
