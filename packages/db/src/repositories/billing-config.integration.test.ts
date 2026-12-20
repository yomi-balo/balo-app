import { describe, it, expect, vi } from 'vitest';
import { randomUUID } from 'node:crypto';
import { and, asc, eq, isNull, like, sql } from 'drizzle-orm';
import {
  BILLING_CONFIG_AUDIT_ACTIONS,
  BILLING_CONFIG_AUDIT_ENTITY_TYPES,
  billingConfigAuditMetadataSchema,
} from '@balo/shared/tax';
import { db } from '../client';
import { auditEvents, billingEntities, billingEntityRouting, taxRules } from '../schema';
import { userFactory } from '../test/factories';
import {
  expectCheckViolation,
  expectConstraintViolation,
} from '../test/helpers/expect-check-violation';
import { auditEventsRepository } from './audit-events';
import { billingConfigRepository, type TaxRuleRow } from './billing-config';

const REASON = 'Confirmed with our accountant.';

/** Every `billing_config.*` audit row, oldest first (the BAL-426 `created_at, seq` order). */
async function billingConfigAudits(): Promise<(typeof auditEvents.$inferSelect)[]> {
  return db
    .select()
    .from(auditEvents)
    .where(like(auditEvents.action, 'billing\\_config.%'))
    .orderBy(asc(auditEvents.createdAt), asc(auditEvents.seq));
}

/** The live seeded entity id for a code. */
async function entityIdFor(code: 'AU' | 'IE'): Promise<string> {
  const [row] = await db
    .select({ id: billingEntities.id })
    .from(billingEntities)
    .where(and(eq(billingEntities.code, code), isNull(billingEntities.deletedAt)));
  if (row === undefined) {
    throw new Error(`seeded billing entity ${code} missing`);
  }
  return row.id;
}

/** The live seeded rule for (code, scope, condition). */
async function ruleFor(
  code: 'AU' | 'IE',
  scope: TaxRuleRow['clientScope'],
  condition: TaxRuleRow['taxIdCondition']
): Promise<TaxRuleRow> {
  const { rules } = await billingConfigRepository.loadConfig();
  const rule = rules.find(
    (r) => r.billingEntityCode === code && r.clientScope === scope && r.taxIdCondition === condition
  );
  if (rule === undefined) {
    throw new Error(`seeded rule ${code}:${scope}:${condition} missing`);
  }
  return rule;
}

/** Give Balo IE everything activation needs: legal details and a rate on every rule. */
async function completeIe(actorUserId: string): Promise<string> {
  const ieId = await entityIdFor('IE');
  await billingConfigRepository.updateEntityDetails({
    entityId: ieId,
    legalName: 'Balo Technologies Ireland Ltd',
    taxNumber: 'IE 1234567TA',
    address: '1 Sample Street, Dublin 2, Ireland',
    invoiceCurrency: 'EUR',
    actorUserId,
    reason: REASON,
  });
  for (const rule of [
    await ruleFor('IE', 'domestic', 'any'),
    await ruleFor('IE', 'eu_other', 'invalid_or_missing'),
  ]) {
    await billingConfigRepository.updateRule({
      ruleId: rule.id,
      taxLabel: 'VAT',
      rateBps: 2300,
      invoiceNote: null,
      actorUserId,
      reason: REASON,
    });
  }
  return ieId;
}

describe('billing config seeds (migration 0146)', () => {
  it('seeds Balo AU active and Balo IE inactive, with no legal details', async () => {
    const { entities } = await billingConfigRepository.loadConfig();

    expect(entities).toHaveLength(2);
    const [au, ie] = entities;
    expect(au).toMatchObject({
      code: 'AU',
      displayName: 'Balo AU',
      legalName: null,
      taxNumber: null,
      address: null,
      countryCode: 'AU',
      invoiceCurrency: 'AUD',
      status: 'active',
      activatedByUserId: null,
    });
    expect(au?.activatedAt).toBeInstanceOf(Date);
    expect(ie).toEqual({
      id: expect.any(String),
      code: 'IE',
      displayName: 'Balo IE',
      legalName: null,
      taxNumber: null,
      address: null,
      countryCode: 'IE',
      invoiceCurrency: 'EUR',
      status: 'inactive',
      activatedAt: null,
      activatedByUserId: null,
    });
  });

  it('routes every region to Balo AU, in BILLING_REGIONS order', async () => {
    const { routing } = await billingConfigRepository.loadConfig();

    expect(routing.map((r) => [r.region, r.billingEntityCode])).toEqual([
      ['AU', 'AU'],
      ['EU', 'AU'],
      ['EUROPE_OTHER', 'AU'],
      ['ROW', 'AU'],
    ]);
    const auId = await entityIdFor('AU');
    expect(routing.every((r) => r.billingEntityId === auId)).toBe(true);
  });

  it('seeds exactly the six ADR-1066 rules, in display order', async () => {
    const { rules } = await billingConfigRepository.loadConfig();

    const auId = await entityIdFor('AU');
    const ieId = await entityIdFor('IE');
    expect(
      rules.every((r) => r.billingEntityId === (r.billingEntityCode === 'AU' ? auId : ieId))
    ).toBe(true);
    expect(
      rules.map((r) => ({
        billingEntityCode: r.billingEntityCode,
        clientScope: r.clientScope,
        taxIdCondition: r.taxIdCondition,
        taxLabel: r.taxLabel,
        rateBps: r.rateBps,
        invoiceNote: r.invoiceNote,
        enabled: r.enabled,
      }))
    ).toEqual([
      {
        billingEntityCode: 'AU',
        clientScope: 'domestic',
        taxIdCondition: 'any',
        taxLabel: 'GST',
        rateBps: 1000,
        invoiceNote: null,
        enabled: true,
      },
      {
        billingEntityCode: 'AU',
        clientScope: 'foreign',
        taxIdCondition: 'any',
        taxLabel: 'None',
        rateBps: 0,
        invoiceNote: 'GST-free: export of services',
        enabled: true,
      },
      {
        billingEntityCode: 'IE',
        clientScope: 'domestic',
        taxIdCondition: 'any',
        taxLabel: 'VAT',
        rateBps: null,
        invoiceNote: null,
        enabled: true,
      },
      {
        billingEntityCode: 'IE',
        clientScope: 'eu_other',
        taxIdCondition: 'valid',
        taxLabel: 'None',
        rateBps: 0,
        invoiceNote: 'Reverse charge: customer accounts for VAT',
        enabled: true,
      },
      {
        billingEntityCode: 'IE',
        clientScope: 'eu_other',
        taxIdCondition: 'invalid_or_missing',
        taxLabel: 'VAT',
        rateBps: null,
        invoiceNote: null,
        enabled: true,
      },
      {
        billingEntityCode: 'IE',
        clientScope: 'foreign',
        taxIdCondition: 'any',
        taxLabel: 'None',
        rateBps: 0,
        invoiceNote: 'Outside the scope of EU VAT',
        enabled: true,
      },
    ]);
  });
});

describe('billing config constraints', () => {
  it('rejects a rate above 10000 bps', async () => {
    const rule = await ruleFor('AU', 'domestic', 'any');
    await expectCheckViolation(
      sql`UPDATE tax_rules SET rate_bps = 10001 WHERE id = ${rule.id}`,
      'tax_rules_rate_bps_range'
    );
  });

  it('rejects a negative rate', async () => {
    const rule = await ruleFor('AU', 'domestic', 'any');
    await expectCheckViolation(
      sql`UPDATE tax_rules SET rate_bps = -1 WHERE id = ${rule.id}`,
      'tax_rules_rate_bps_range'
    );
  });

  it('rejects a positive rate with a blank label, and allows a blank label at 0', async () => {
    const rule = await ruleFor('AU', 'domestic', 'any');
    await expectCheckViolation(
      sql`UPDATE tax_rules SET tax_label = '  ' WHERE id = ${rule.id}`,
      'tax_rules_positive_rate_has_label'
    );

    const zeroRated = await ruleFor('AU', 'foreign', 'any');
    await db.update(taxRules).set({ taxLabel: '' }).where(eq(taxRules.id, zeroRated.id));
    expect((await ruleFor('AU', 'foreign', 'any')).taxLabel).toBe('');
  });

  it('rejects a blank legal name, tax number or address', async () => {
    const ieId = await entityIdFor('IE');
    await expectCheckViolation(
      sql`UPDATE billing_entities SET legal_name = ' ' WHERE id = ${ieId}`,
      'billing_entities_legal_name_not_blank'
    );
    await expectCheckViolation(
      sql`UPDATE billing_entities SET tax_number = '' WHERE id = ${ieId}`,
      'billing_entities_tax_number_not_blank'
    );
    await expectCheckViolation(
      sql`UPDATE billing_entities SET address = '' WHERE id = ${ieId}`,
      'billing_entities_address_not_blank'
    );
  });

  it('rejects an invoice currency other than AUD or EUR', async () => {
    const ieId = await entityIdFor('IE');
    await expectCheckViolation(
      sql`UPDATE billing_entities SET invoice_currency = 'USD' WHERE id = ${ieId}`,
      'billing_entities_invoice_currency_allowed'
    );
  });

  it('rejects an active company with no activated_at', async () => {
    const ieId = await entityIdFor('IE');
    await expectCheckViolation(
      sql`UPDATE billing_entities SET status = 'active' WHERE id = ${ieId}`,
      'billing_entities_active_has_activated_at'
    );
  });

  it('rejects a second live row for a code, and allows one beside a soft-deleted row', async () => {
    await expectConstraintViolation(
      '23505',
      (tx) =>
        tx.insert(billingEntities).values({
          code: 'IE',
          displayName: 'Balo IE (duplicate)',
          countryCode: 'IE',
          invoiceCurrency: 'EUR',
        }),
      'billing_entities_code_live_uidx'
    );

    await db
      .update(billingEntities)
      .set({ deletedAt: new Date() })
      .where(eq(billingEntities.id, await entityIdFor('IE')));
    await db.insert(billingEntities).values({
      code: 'IE',
      displayName: 'Balo IE (replacement)',
      countryCode: 'IE',
      invoiceCurrency: 'EUR',
    });
    const { entities } = await billingConfigRepository.loadConfig();
    expect(entities.find((e) => e.code === 'IE')?.displayName).toBe('Balo IE (replacement)');
  });

  it('rejects a second live routing row for a region', async () => {
    const auId = await entityIdFor('AU');
    await expectConstraintViolation(
      '23505',
      (tx) => tx.insert(billingEntityRouting).values({ region: 'EU', billingEntityId: auId }),
      'billing_entity_routing_region_live_uidx'
    );
  });

  it('rejects a second live rule for the same company, scope and condition', async () => {
    const auId = await entityIdFor('AU');
    await expectConstraintViolation(
      '23505',
      (tx) =>
        tx.insert(taxRules).values({
          billingEntityId: auId,
          clientScope: 'domestic',
          taxIdCondition: 'any',
          taxLabel: 'GST',
          rateBps: 1000,
        }),
      'tax_rules_entity_scope_condition_live_uidx'
    );
  });
});

describe('billingConfigRepository.loadConfig', () => {
  it('leaves out soft-deleted rules and routing rows', async () => {
    const rule = await ruleFor('IE', 'foreign', 'any');
    await db.update(taxRules).set({ deletedAt: new Date() }).where(eq(taxRules.id, rule.id));
    await db
      .update(billingEntityRouting)
      .set({ deletedAt: new Date() })
      .where(eq(billingEntityRouting.region, 'ROW'));

    const { rules, routing } = await billingConfigRepository.loadConfig();

    expect(rules).toHaveLength(5);
    expect(rules.some((r) => r.id === rule.id)).toBe(false);
    expect(routing.map((r) => r.region)).toEqual(['AU', 'EU', 'EUROPE_OTHER']);
  });

  it('reads on a supplied transaction, seeing a rule that transaction edited', async () => {
    const rule = await ruleFor('AU', 'domestic', 'any');

    const seen = await db.transaction(async (tx) => {
      await tx.update(taxRules).set({ enabled: false }).where(eq(taxRules.id, rule.id));
      // The harness runs every statement on one connection, so visibility alone can't tell
      // `tx` from the base client. Spying on the executor pins all three reads to `tx`.
      const select = vi.spyOn(tx, 'select');
      const snapshot = await billingConfigRepository.loadConfig(tx);
      const calls = select.mock.calls.length;
      select.mockRestore();
      return { calls, enabled: snapshot.rules.find((r) => r.id === rule.id)?.enabled };
    });

    expect(seen).toEqual({ calls: 3, enabled: false });
  });
});

describe('billingConfigRepository.updateRule', () => {
  it('sets a rate and writes exactly one tax_rule_updated audit row', async () => {
    const actor = await userFactory();
    const rule = await ruleFor('IE', 'domestic', 'any');

    const result = await billingConfigRepository.updateRule({
      ruleId: rule.id,
      taxLabel: 'VAT',
      rateBps: 2300,
      invoiceNote: 'Irish VAT',
      actorUserId: actor.id,
      reason: REASON,
    });

    expect(result).toEqual({
      outcome: 'updated',
      before: rule,
      after: { ...rule, rateBps: 2300, invoiceNote: 'Irish VAT' },
    });
    expect(await ruleFor('IE', 'domestic', 'any')).toEqual({
      ...rule,
      rateBps: 2300,
      invoiceNote: 'Irish VAT',
    });

    const audits = await billingConfigAudits();
    expect(audits).toHaveLength(1);
    const [audit] = audits;
    expect(audit).toMatchObject({
      actorUserId: actor.id,
      action: BILLING_CONFIG_AUDIT_ACTIONS.RULE_UPDATED,
      entityType: BILLING_CONFIG_AUDIT_ENTITY_TYPES.TAX_RULE,
      entityId: rule.id,
    });
    expect(audit?.metadata).toEqual({
      before: { taxLabel: 'VAT', rateBps: null, invoiceNote: null },
      after: { taxLabel: 'VAT', rateBps: 2300, invoiceNote: 'Irish VAT' },
      reason: REASON,
      billingEntityCode: 'IE',
      clientScope: 'domestic',
      taxIdCondition: 'any',
    });
    expect(billingConfigAuditMetadataSchema.safeParse(audit?.metadata).success).toBe(true);
  });

  it('returns unchanged with no write and no audit row when nothing differs', async () => {
    const actor = await userFactory();
    const rule = await ruleFor('AU', 'domestic', 'any');

    const result = await billingConfigRepository.updateRule({
      ruleId: rule.id,
      taxLabel: 'GST',
      rateBps: 1000,
      invoiceNote: null,
      actorUserId: actor.id,
      reason: REASON,
    });

    expect(result).toEqual({ outcome: 'unchanged', rule });
    await expect(billingConfigAudits()).resolves.toHaveLength(0);
  });

  it('returns not_found for an unknown or soft-deleted rule', async () => {
    const actor = await userFactory();
    const input = {
      taxLabel: 'GST',
      rateBps: 1000,
      invoiceNote: null,
      actorUserId: actor.id,
      reason: REASON,
    };

    await expect(
      billingConfigRepository.updateRule({ ...input, ruleId: randomUUID() })
    ).resolves.toEqual({ outcome: 'not_found' });

    const rule = await ruleFor('AU', 'domestic', 'any');
    await db.update(taxRules).set({ deletedAt: new Date() }).where(eq(taxRules.id, rule.id));
    await expect(
      billingConfigRepository.updateRule({ ...input, ruleId: rule.id, rateBps: 900 })
    ).resolves.toEqual({ outcome: 'not_found' });
    await expect(billingConfigAudits()).resolves.toHaveLength(0);
  });

  it('throws on a rate the CHECK refuses and leaves no audit row', async () => {
    const actor = await userFactory();
    const rule = await ruleFor('AU', 'domestic', 'any');

    await expect(
      billingConfigRepository.updateRule({
        ruleId: rule.id,
        taxLabel: 'GST',
        rateBps: 10_001,
        invoiceNote: null,
        actorUserId: actor.id,
        reason: REASON,
      })
    ).rejects.toMatchObject({ code: '23514' });

    expect((await ruleFor('AU', 'domestic', 'any')).rateBps).toBe(1000);
    await expect(billingConfigAudits()).resolves.toHaveLength(0);
  });
});

describe('billingConfigRepository reason guard', () => {
  it.each(['', '   '])('throws on the blank reason %j and rolls the write back', async (reason) => {
    const actor = await userFactory();
    const rule = await ruleFor('AU', 'domestic', 'any');

    await expect(
      billingConfigRepository.updateRule({
        ruleId: rule.id,
        taxLabel: 'GST',
        rateBps: 1100,
        invoiceNote: null,
        actorUserId: actor.id,
        reason,
      })
    ).rejects.toThrow('needs a reason');

    expect((await ruleFor('AU', 'domestic', 'any')).rateBps).toBe(1000);
    await expect(billingConfigAudits()).resolves.toHaveLength(0);
  });
});

describe('billingConfigRepository.setRuleEnabled', () => {
  it('switches a rule off and writes exactly one tax_rule_enabled_changed audit row', async () => {
    const actor = await userFactory();
    const rule = await ruleFor('AU', 'foreign', 'any');

    const result = await billingConfigRepository.setRuleEnabled({
      ruleId: rule.id,
      enabled: false,
      actorUserId: actor.id,
      reason: REASON,
    });

    expect(result).toEqual({
      outcome: 'changed',
      before: rule,
      after: { ...rule, enabled: false },
    });
    expect((await ruleFor('AU', 'foreign', 'any')).enabled).toBe(false);

    const audits = await billingConfigAudits();
    expect(audits).toHaveLength(1);
    expect(audits[0]).toMatchObject({
      actorUserId: actor.id,
      action: BILLING_CONFIG_AUDIT_ACTIONS.RULE_ENABLED_CHANGED,
      entityType: BILLING_CONFIG_AUDIT_ENTITY_TYPES.TAX_RULE,
      entityId: rule.id,
      metadata: {
        before: { enabled: true },
        after: { enabled: false },
        reason: REASON,
        billingEntityCode: 'AU',
        clientScope: 'foreign',
        taxIdCondition: 'any',
      },
    });
    expect(billingConfigAuditMetadataSchema.safeParse(audits[0]?.metadata).success).toBe(true);
  });

  it('returns unchanged with no audit row when the rule is already in that state', async () => {
    const actor = await userFactory();
    const rule = await ruleFor('AU', 'foreign', 'any');

    await expect(
      billingConfigRepository.setRuleEnabled({
        ruleId: rule.id,
        enabled: true,
        actorUserId: actor.id,
        reason: REASON,
      })
    ).resolves.toEqual({ outcome: 'unchanged', rule });
    await expect(billingConfigAudits()).resolves.toHaveLength(0);
  });

  it('returns not_found for an unknown rule', async () => {
    const actor = await userFactory();

    await expect(
      billingConfigRepository.setRuleEnabled({
        ruleId: randomUUID(),
        enabled: false,
        actorUserId: actor.id,
        reason: REASON,
      })
    ).resolves.toEqual({ outcome: 'not_found' });
  });
});

describe('billingConfigRepository.setRouting', () => {
  it('refuses to change Australia, even to Balo AU', async () => {
    const actor = await userFactory();

    for (const code of ['AU', 'IE'] as const) {
      await expect(
        billingConfigRepository.setRouting({
          region: 'AU',
          billingEntityCode: code,
          actorUserId: actor.id,
          reason: REASON,
        })
      ).resolves.toEqual({ outcome: 'region_locked' });
    }
    await expect(billingConfigAudits()).resolves.toHaveLength(0);
  });

  it('refuses to route to Balo IE while it is off', async () => {
    const actor = await userFactory();

    await expect(
      billingConfigRepository.setRouting({
        region: 'EU',
        billingEntityCode: 'IE',
        actorUserId: actor.id,
        reason: REASON,
      })
    ).resolves.toEqual({ outcome: 'entity_inactive', billingEntityCode: 'IE' });

    const { routing } = await billingConfigRepository.loadConfig();
    expect(routing.find((r) => r.region === 'EU')?.billingEntityCode).toBe('AU');
    await expect(billingConfigAudits()).resolves.toHaveLength(0);
  });

  it('returns unchanged with no audit row when the region already points there', async () => {
    const actor = await userFactory();

    await expect(
      billingConfigRepository.setRouting({
        region: 'ROW',
        billingEntityCode: 'AU',
        actorUserId: actor.id,
        reason: REASON,
      })
    ).resolves.toEqual({ outcome: 'unchanged' });
    await expect(billingConfigAudits()).resolves.toHaveLength(0);
  });

  it('returns not_found when the region has no live routing row', async () => {
    const actor = await userFactory();
    await db
      .update(billingEntityRouting)
      .set({ deletedAt: new Date() })
      .where(eq(billingEntityRouting.region, 'EUROPE_OTHER'));

    await expect(
      billingConfigRepository.setRouting({
        region: 'EUROPE_OTHER',
        billingEntityCode: 'AU',
        actorUserId: actor.id,
        reason: REASON,
      })
    ).resolves.toEqual({ outcome: 'not_found' });
  });

  it('returns not_found when the target company has no live row', async () => {
    const actor = await userFactory();
    await db
      .update(billingEntities)
      .set({ deletedAt: new Date() })
      .where(eq(billingEntities.id, await entityIdFor('IE')));

    await expect(
      billingConfigRepository.setRouting({
        region: 'EU',
        billingEntityCode: 'IE',
        actorUserId: actor.id,
        reason: REASON,
      })
    ).resolves.toEqual({ outcome: 'not_found' });
  });

  it('routes a region to an active Balo IE and writes exactly one routing_changed row', async () => {
    const actor = await userFactory();
    const ieId = await completeIe(actor.id);
    await billingConfigRepository.activateEntity({
      entityId: ieId,
      actorUserId: actor.id,
      reason: REASON,
    });
    const auditsBefore = (await billingConfigAudits()).length;
    const euRow = (await billingConfigRepository.loadConfig()).routing.find(
      (r) => r.region === 'EU'
    );

    const result = await billingConfigRepository.setRouting({
      region: 'EU',
      billingEntityCode: 'IE',
      actorUserId: actor.id,
      reason: REASON,
    });

    expect(result).toEqual({
      outcome: 'changed',
      routingId: euRow?.id,
      region: 'EU',
      fromCode: 'AU',
      toCode: 'IE',
    });
    const { routing } = await billingConfigRepository.loadConfig();
    expect(routing.find((r) => r.region === 'EU')).toEqual({
      id: euRow?.id,
      region: 'EU',
      billingEntityId: ieId,
      billingEntityCode: 'IE',
    });

    const audits = (await billingConfigAudits()).slice(auditsBefore);
    expect(audits).toHaveLength(1);
    expect(audits[0]).toMatchObject({
      actorUserId: actor.id,
      action: BILLING_CONFIG_AUDIT_ACTIONS.ROUTING_CHANGED,
      entityType: BILLING_CONFIG_AUDIT_ENTITY_TYPES.ROUTING,
      entityId: euRow?.id,
      metadata: {
        before: { billingEntityCode: 'AU' },
        after: { billingEntityCode: 'IE' },
        reason: REASON,
        billingEntityCode: 'IE',
        region: 'EU',
      },
    });
    expect(billingConfigAuditMetadataSchema.safeParse(audits[0]?.metadata).success).toBe(true);
  });
});

describe('billingConfigRepository.updateEntityDetails', () => {
  it('sets the legal details and writes exactly one entity_updated audit row', async () => {
    const actor = await userFactory();
    const ieId = await entityIdFor('IE');

    const result = await billingConfigRepository.updateEntityDetails({
      entityId: ieId,
      legalName: 'Balo Technologies Ireland Ltd',
      taxNumber: 'IE 1234567TA',
      address: '1 Sample Street, Dublin 2, Ireland',
      invoiceCurrency: 'EUR',
      actorUserId: actor.id,
      reason: REASON,
    });

    expect(result).toMatchObject({
      outcome: 'updated',
      before: { id: ieId, legalName: null, taxNumber: null, address: null },
      after: {
        id: ieId,
        legalName: 'Balo Technologies Ireland Ltd',
        taxNumber: 'IE 1234567TA',
        address: '1 Sample Street, Dublin 2, Ireland',
        invoiceCurrency: 'EUR',
        status: 'inactive',
      },
    });
    const { entities } = await billingConfigRepository.loadConfig();
    expect(entities.find((e) => e.id === ieId)).toEqual(
      result.outcome === 'updated' ? result.after : undefined
    );

    const audits = await billingConfigAudits();
    expect(audits).toHaveLength(1);
    expect(audits[0]).toMatchObject({
      actorUserId: actor.id,
      action: BILLING_CONFIG_AUDIT_ACTIONS.ENTITY_UPDATED,
      entityType: BILLING_CONFIG_AUDIT_ENTITY_TYPES.BILLING_ENTITY,
      entityId: ieId,
      metadata: {
        before: { legalName: null, taxNumber: null, address: null, invoiceCurrency: 'EUR' },
        after: {
          legalName: 'Balo Technologies Ireland Ltd',
          taxNumber: 'IE 1234567TA',
          address: '1 Sample Street, Dublin 2, Ireland',
          invoiceCurrency: 'EUR',
        },
        reason: REASON,
        billingEntityCode: 'IE',
      },
    });
    expect(billingConfigAuditMetadataSchema.safeParse(audits[0]?.metadata).success).toBe(true);
  });

  it('returns unchanged with no audit row when the details already match', async () => {
    const actor = await userFactory();
    const ieId = await completeIe(actor.id);
    const auditsBefore = (await billingConfigAudits()).length;

    const result = await billingConfigRepository.updateEntityDetails({
      entityId: ieId,
      legalName: 'Balo Technologies Ireland Ltd',
      taxNumber: 'IE 1234567TA',
      address: '1 Sample Street, Dublin 2, Ireland',
      invoiceCurrency: 'EUR',
      actorUserId: actor.id,
      reason: REASON,
    });

    expect(result).toMatchObject({ outcome: 'unchanged', entity: { id: ieId } });
    await expect(billingConfigAudits()).resolves.toHaveLength(auditsBefore);
  });

  it('returns not_found for an unknown company', async () => {
    const actor = await userFactory();

    await expect(
      billingConfigRepository.updateEntityDetails({
        entityId: randomUUID(),
        legalName: 'X',
        taxNumber: 'Y',
        address: 'Z',
        invoiceCurrency: 'EUR',
        actorUserId: actor.id,
        reason: REASON,
      })
    ).resolves.toEqual({ outcome: 'not_found' });
  });
});

describe('billingConfigRepository.activateEntity', () => {
  it('refuses Balo IE with every blocker while nothing is set', async () => {
    const actor = await userFactory();
    const ieId = await entityIdFor('IE');

    const result = await billingConfigRepository.activateEntity({
      entityId: ieId,
      actorUserId: actor.id,
      reason: REASON,
    });

    expect(result).toMatchObject({
      outcome: 'incomplete',
      entity: { id: ieId, status: 'inactive' },
      blockers: ['legal_name', 'tax_number', 'address', 'rule_rate_not_set'],
    });
    await expect(billingConfigAudits()).resolves.toHaveLength(0);
  });

  it('still refuses with only the rate blocker once the details are set', async () => {
    const actor = await userFactory();
    const ieId = await entityIdFor('IE');
    await billingConfigRepository.updateEntityDetails({
      entityId: ieId,
      legalName: 'Balo Technologies Ireland Ltd',
      taxNumber: 'IE 1234567TA',
      address: '1 Sample Street, Dublin 2, Ireland',
      invoiceCurrency: 'EUR',
      actorUserId: actor.id,
      reason: REASON,
    });

    await expect(
      billingConfigRepository.activateEntity({
        entityId: ieId,
        actorUserId: actor.id,
        reason: REASON,
      })
    ).resolves.toMatchObject({ outcome: 'incomplete', blockers: ['rule_rate_not_set'] });
  });

  it('ignores a soft-deleted rule with no rate', async () => {
    const actor = await userFactory();
    const ieId = await completeIe(actor.id);
    await db.insert(taxRules).values({
      billingEntityId: ieId,
      clientScope: 'domestic',
      taxIdCondition: 'valid',
      taxLabel: 'VAT',
      rateBps: null,
      deletedAt: new Date(),
    });

    await expect(
      billingConfigRepository.activateEntity({
        entityId: ieId,
        actorUserId: actor.id,
        reason: REASON,
      })
    ).resolves.toMatchObject({ outcome: 'activated' });
  });

  it('switches Balo IE on once complete and writes exactly one entity_activated row', async () => {
    const actor = await userFactory();
    const ieId = await completeIe(actor.id);
    const auditsBefore = (await billingConfigAudits()).length;

    const result = await billingConfigRepository.activateEntity({
      entityId: ieId,
      actorUserId: actor.id,
      reason: REASON,
    });

    expect(result).toMatchObject({
      outcome: 'activated',
      entity: { id: ieId, status: 'active', activatedByUserId: actor.id },
    });
    const { entities } = await billingConfigRepository.loadConfig();
    const stored = entities.find((e) => e.id === ieId);
    expect(stored).toMatchObject({ status: 'active', activatedByUserId: actor.id });
    expect(stored?.activatedAt).toBeInstanceOf(Date);
    expect(result.outcome === 'activated' ? result.entity : undefined).toEqual(stored);

    const audits = (await billingConfigAudits()).slice(auditsBefore);
    expect(audits).toHaveLength(1);
    expect(audits[0]).toMatchObject({
      actorUserId: actor.id,
      action: BILLING_CONFIG_AUDIT_ACTIONS.ENTITY_ACTIVATED,
      entityType: BILLING_CONFIG_AUDIT_ENTITY_TYPES.BILLING_ENTITY,
      entityId: ieId,
      metadata: {
        before: { status: 'inactive' },
        after: { status: 'active' },
        reason: REASON,
        billingEntityCode: 'IE',
      },
    });
    expect(billingConfigAuditMetadataSchema.safeParse(audits[0]?.metadata).success).toBe(true);
  });

  it('returns already_active with no audit row for Balo AU', async () => {
    const actor = await userFactory();
    const auId = await entityIdFor('AU');

    await expect(
      billingConfigRepository.activateEntity({
        entityId: auId,
        actorUserId: actor.id,
        reason: REASON,
      })
    ).resolves.toMatchObject({ outcome: 'already_active', entity: { id: auId, status: 'active' } });
    await expect(billingConfigAudits()).resolves.toHaveLength(0);
  });

  it('returns not_found for an unknown company', async () => {
    const actor = await userFactory();

    await expect(
      billingConfigRepository.activateEntity({
        entityId: randomUUID(),
        actorUserId: actor.id,
        reason: REASON,
      })
    ).resolves.toEqual({ outcome: 'not_found' });
  });
});

describe('billingConfigRepository.listRecentChanges', () => {
  it('returns billing_config rows newest first, with the actor name', async () => {
    const actor = await userFactory({ firstName: 'Dana', lastName: 'Reyes' });
    const rule = await ruleFor('AU', 'foreign', 'any');
    const ieId = await entityIdFor('IE');
    await billingConfigRepository.setRuleEnabled({
      ruleId: rule.id,
      enabled: false,
      actorUserId: actor.id,
      reason: 'first',
    });
    await billingConfigRepository.updateEntityDetails({
      entityId: ieId,
      legalName: 'Balo Technologies Ireland Ltd',
      taxNumber: 'IE 1234567TA',
      address: '1 Sample Street, Dublin 2, Ireland',
      invoiceCurrency: 'EUR',
      actorUserId: actor.id,
      reason: 'second',
    });

    const changes = await billingConfigRepository.listRecentChanges();

    expect(changes.map((c) => c.action)).toEqual([
      BILLING_CONFIG_AUDIT_ACTIONS.ENTITY_UPDATED,
      BILLING_CONFIG_AUDIT_ACTIONS.RULE_ENABLED_CHANGED,
    ]);
    expect(changes[0]).toMatchObject({
      id: expect.any(String),
      createdAt: expect.any(Date),
      metadata: { reason: 'second' },
      actorFirstName: 'Dana',
      actorLastName: 'Reyes',
    });
  });

  it('leaves out other actions, including an unlisted one under the same prefix', async () => {
    const actor = await userFactory();
    const ieId = await entityIdFor('IE');
    await auditEventsRepository.record(
      {
        actorUserId: actor.id,
        action: 'billingXconfig.entity_updated',
        entityType: 'billing_entity',
        entityId: ieId,
      },
      db
    );
    await auditEventsRepository.record(
      {
        actorUserId: actor.id,
        action: 'billing_config.not_a_known_action',
        entityType: 'billing_entity',
        entityId: ieId,
      },
      db
    );
    await auditEventsRepository.record(
      {
        actorUserId: actor.id,
        action: 'company.industry_set',
        entityType: 'company',
        entityId: ieId,
      },
      db
    );
    await auditEventsRepository.record(
      {
        actorUserId: null,
        action: BILLING_CONFIG_AUDIT_ACTIONS.ENTITY_UPDATED,
        entityType: 'billing_entity',
        entityId: ieId,
        metadata: { not: 'the schema' },
      },
      db
    );

    const changes = await billingConfigRepository.listRecentChanges();

    expect(changes).toHaveLength(1);
    expect(changes[0]).toMatchObject({
      action: BILLING_CONFIG_AUDIT_ACTIONS.ENTITY_UPDATED,
      metadata: { not: 'the schema' },
      actorFirstName: null,
      actorLastName: null,
    });
  });

  it('returns at most 20 rows by default, and honours a smaller limit', async () => {
    const actor = await userFactory();
    const rule = await ruleFor('AU', 'foreign', 'any');
    for (let i = 0; i < 21; i++) {
      await billingConfigRepository.setRuleEnabled({
        ruleId: rule.id,
        enabled: i % 2 === 1,
        actorUserId: actor.id,
        reason: `toggle ${i}`,
      });
    }

    const changes = await billingConfigRepository.listRecentChanges();
    expect(changes).toHaveLength(20);
    expect(changes[0]?.metadata).toMatchObject({ reason: 'toggle 20' });
    expect(changes[19]?.metadata).toMatchObject({ reason: 'toggle 1' });

    const two = await billingConfigRepository.listRecentChanges(2);
    expect(two.map((c) => c.metadata)).toMatchObject([
      { reason: 'toggle 20' },
      { reason: 'toggle 19' },
    ]);
    await expect(billingConfigRepository.listRecentChanges(0)).resolves.toEqual([]);
  });
});
