import { z } from 'zod';

import {
  BILLING_ENTITY_CODES,
  BILLING_ENTITY_STATUSES,
  BILLING_REGIONS,
  TAX_CLIENT_SCOPES,
  TAX_ID_CONDITIONS,
} from './vocabulary';

/**
 * The slice of a setting captured in `before` / `after`. Every field is optional because each
 * audited write records only the fields it can change.
 */
const billingConfigSnapshotSchema = z.object({
  taxLabel: z.string().optional(),
  rateBps: z.number().int().nullable().optional(),
  invoiceNote: z.string().nullable().optional(),
  enabled: z.boolean().optional(),
  billingEntityCode: z.enum(BILLING_ENTITY_CODES).nullable().optional(),
  legalName: z.string().nullable().optional(),
  taxNumber: z.string().nullable().optional(),
  address: z.string().nullable().optional(),
  invoiceCurrency: z.string().optional(),
  status: z.enum(BILLING_ENTITY_STATUSES).optional(),
});

export type BillingConfigAuditSnapshot = z.infer<typeof billingConfigSnapshotSchema>;

/**
 * `audit_events.metadata` for every `billing_config.*` row. The DB writer satisfies this shape;
 * the staff page parses rows with `safeParse` and falls back to generic wording on a mismatch.
 */
export const billingConfigAuditMetadataSchema = z.object({
  before: billingConfigSnapshotSchema,
  after: billingConfigSnapshotSchema,
  reason: z.string(),
  billingEntityCode: z.enum(BILLING_ENTITY_CODES),
  clientScope: z.enum(TAX_CLIENT_SCOPES).optional(),
  taxIdCondition: z.enum(TAX_ID_CONDITIONS).optional(),
  region: z.enum(BILLING_REGIONS).optional(),
});

export type BillingConfigAuditMetadata = z.infer<typeof billingConfigAuditMetadataSchema>;
