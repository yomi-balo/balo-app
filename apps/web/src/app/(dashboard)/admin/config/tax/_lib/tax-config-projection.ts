import {
  billingConfigAuditMetadataSchema,
  entityActivationBlockers,
  type BillingEntityCode,
} from '@balo/shared/tax';
import type { BillingConfigChangeRow, BillingConfigSnapshot } from '@balo/db';
import type { ConfigChangeDto, TaxConfigDto } from './tax-config-types';
import { actorName, changeWhat } from './tax-config-view';

/**
 * Repository snapshot → the browser DTO. Each company's activation blockers come from its OWN
 * live rules, through the same shared predicate `activateEntity` runs, so the "Switch on" button
 * is enabled exactly when the write would succeed.
 */
export function toTaxConfigDto(snapshot: BillingConfigSnapshot): TaxConfigDto {
  return {
    entities: snapshot.entities.map((entity) => ({
      id: entity.id,
      code: entity.code,
      displayName: entity.displayName,
      legalName: entity.legalName,
      taxNumber: entity.taxNumber,
      address: entity.address,
      countryCode: entity.countryCode,
      invoiceCurrency: entity.invoiceCurrency,
      status: entity.status,
      activationBlockers: entityActivationBlockers(
        entity,
        snapshot.rules.filter((rule) => rule.billingEntityId === entity.id)
      ),
    })),
    routing: snapshot.routing.map((row) => ({
      id: row.id,
      region: row.region,
      billingEntityId: row.billingEntityId,
      billingEntityCode: row.billingEntityCode,
    })),
    rules: snapshot.rules.map((rule) => ({
      id: rule.id,
      billingEntityId: rule.billingEntityId,
      billingEntityCode: rule.billingEntityCode,
      clientScope: rule.clientScope,
      taxIdCondition: rule.taxIdCondition,
      taxLabel: rule.taxLabel,
      rateBps: rule.rateBps,
      invoiceNote: rule.invoiceNote,
      enabled: rule.enabled,
    })),
  };
}

/** Audit rows → worded "Recent changes" rows. Malformed metadata never throws. */
export function toConfigChangeDtos(
  rows: readonly BillingConfigChangeRow[],
  entities: readonly { code: BillingEntityCode; displayName: string }[]
): ConfigChangeDto[] {
  return rows.map((row) => {
    const parsed = billingConfigAuditMetadataSchema.safeParse(row.metadata);
    const reason = parsed.success && parsed.data.reason.trim() !== '' ? parsed.data.reason : null;
    return {
      id: row.id,
      what: changeWhat(row, entities),
      who: actorName(row.actorFirstName, row.actorLastName),
      whenIso: row.createdAt.toISOString(),
      reason,
    };
  });
}
