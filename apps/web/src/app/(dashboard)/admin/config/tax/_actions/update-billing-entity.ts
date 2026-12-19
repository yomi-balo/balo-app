'use server';
import 'server-only';

import { z } from 'zod';
import { billingConfigRepository } from '@balo/db';
import { INVOICE_CURRENCIES } from '@balo/shared/tax';
import type { TaxConfigActionResult } from '../_lib/tax-config-types';
import {
  ADDRESS_MAX,
  ADDRESS_REQUIRED,
  ENTITY_NAME,
  LEGAL_NAME_MAX,
  LEGAL_NAME_REQUIRED,
  TAX_NUMBER_MAX,
  TAX_NUMBER_REQUIRED,
} from '../_lib/tax-config-view';
import { requireBillingConfigManager } from './_shared/require-billing-config-manager';
import {
  INVALID_REQUEST,
  NOT_FOUND_ERROR,
  NO_CHANGE_MESSAGE,
  afterBillingConfigChange,
  denied,
  failure,
  fieldError,
  reasonRequired,
  reasonSchema,
  saveFailed,
} from './_shared/tax-config-action';

const inputSchema = z
  .object({
    entityId: z.uuid(),
    legalName: z.string().max(LEGAL_NAME_MAX),
    taxNumber: z.string().max(TAX_NUMBER_MAX),
    address: z.string().max(ADDRESS_MAX),
    invoiceCurrency: z.enum(INVOICE_CURRENCIES),
    reason: reasonSchema,
  })
  .strict();

/**
 * Balo staff save a billing company's legal details and invoice currency. Saving never switches
 * the company on or moves a client; the details are required, so an active company stays complete.
 */
export async function updateBillingEntityAction(
  input: z.infer<typeof inputSchema>
): Promise<TaxConfigActionResult> {
  const auth = await requireBillingConfigManager();
  if (!auth.ok) return denied(auth.error);

  const parsed = inputSchema.safeParse(input);
  if (!parsed.success) return failure(INVALID_REQUEST);
  const { entityId, invoiceCurrency } = parsed.data;

  const reason = parsed.data.reason.trim();
  if (reason === '') return reasonRequired();

  const legalName = parsed.data.legalName.trim();
  const taxNumber = parsed.data.taxNumber.trim();
  const address = parsed.data.address.trim();
  if (legalName === '') return fieldError('legalName', LEGAL_NAME_REQUIRED);
  // The form shows the company-specific prompt ("Add the ABN.") first; this is its backstop.
  if (taxNumber === '') return fieldError('taxNumber', TAX_NUMBER_REQUIRED);
  if (address === '') return fieldError('address', ADDRESS_REQUIRED);

  let outcome: Awaited<ReturnType<typeof billingConfigRepository.updateEntityDetails>>;
  try {
    outcome = await billingConfigRepository.updateEntityDetails({
      entityId,
      legalName,
      taxNumber,
      address,
      invoiceCurrency,
      actorUserId: auth.user.id,
      reason,
    });
  } catch (error) {
    return saveFailed(
      'Failed to update billing company details',
      { entityId, actorUserId: auth.user.id },
      error
    );
  }

  switch (outcome.outcome) {
    case 'not_found':
      return failure(NOT_FOUND_ERROR, 'not_found');
    case 'unchanged':
      return { success: true, message: NO_CHANGE_MESSAGE };
    case 'updated': {
      afterBillingConfigChange({
        change: 'entity_updated',
        billingEntityCode: outcome.after.code,
        actorUserId: auth.user.id,
        subjectId: entityId,
      });
      return { success: true, message: `${ENTITY_NAME[outcome.after.code]} details saved.` };
    }
    default:
      return outcome satisfies never;
  }
}
