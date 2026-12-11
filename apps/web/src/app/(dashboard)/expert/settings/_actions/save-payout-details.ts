'use server';
import 'server-only';

import crypto from 'crypto';
import { z } from 'zod';
import { revalidatePath } from 'next/cache';
import { withAuth } from '@/lib/auth/with-auth';
import { APPROVED_EXPERT_REQUIRED_ERROR } from '@/lib/auth/approved-expert';
import { payoutsRepository, type BeneficiaryStatus } from '@balo/db';
import { airwallexPayeeName } from '@balo/shared/parties';
import {
  resolvePayoutManagerAgency,
  type PayoutManagerRefusalCode,
} from '../_lib/resolve-payout-manager';
import { log } from '@/lib/logging';
import { loggedFetch } from '@/lib/logging/fetch-wrapper';

// ── Sensitive field paths ───────────────────────────────────────

type EncryptedColumn = 'encryptedAccountNumber' | 'encryptedIban' | 'encryptedRoutingNumber';

/** Each sensitive form path, and the dedicated column its encrypted original is stored in. */
const ENCRYPTED_COLUMN_BY_PATH = new Map<string, EncryptedColumn>([
  ['beneficiary.bank_details.account_number', 'encryptedAccountNumber'],
  ['beneficiary.bank_details.iban', 'encryptedIban'],
  ['beneficiary.bank_details.routing_number', 'encryptedRoutingNumber'],
  ['beneficiary.bank_details.sort_code', 'encryptedRoutingNumber'],
  ['beneficiary.bank_details.bsb_number', 'encryptedRoutingNumber'],
]);

function maskValue(value: string): string {
  if (value.length <= 4) return '****';
  if (value.length <= 8) return '*'.repeat(value.length - 2) + value.slice(-2);
  return '*'.repeat(value.length - 4) + value.slice(-4);
}

function encryptValue(value: string): string {
  // AES-256-GCM encryption using PAYOUT_ENCRYPTION_KEY
  // TODO: BAL-203 — migrate to pgcrypto for at-rest encryption in Postgres
  const key = process.env.PAYOUT_ENCRYPTION_KEY;
  if (!key) {
    throw new Error('PAYOUT_ENCRYPTION_KEY is not configured');
  }
  // Derive a 32-byte key from the env var
  const derivedKey = crypto.createHash('sha256').update(key).digest();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', derivedKey, iv);
  const encrypted = Buffer.concat([cipher.update(value, 'utf-8'), cipher.final()]);
  const authTag = cipher.getAuthTag();
  // Format: iv:authTag:ciphertext (all base64)
  return `${iv.toString('base64')}:${authTag.toString('base64')}:${encrypted.toString('base64')}`;
}

// ── Validation ──────────────────────────────────────────────────

const savePayoutDetailsSchema = z.object({
  countryCode: z.string().length(2, 'Country code must be 2 characters'),
  currency: z.string().length(3, 'Currency must be 3 characters'),
  transferMethod: z.string().min(1, 'Transfer method is required'),
  entityType: z.string().min(1, 'Entity type is required'),
  tradingName: z.string().trim().max(255).optional(),
  formValues: z
    .record(z.string(), z.string())
    .refine((val) => Object.keys(val).length > 0, 'Form values cannot be empty'),
});

// ── Types ───────────────────────────────────────────────────────

export interface SavePayoutDetailsInput {
  countryCode: string;
  currency: string;
  transferMethod: string;
  entityType: string;
  tradingName?: string;
  formValues: Record<string, string>;
}

export interface SavePayoutDetailsResult {
  success: boolean;
  error?: string;
  maskedFormValues?: Record<string, string>;
  tradingName?: string | null;
  beneficiaryStatus?: BeneficiaryStatus;
  airwallexFieldErrors?: Record<string, string>;
}

// ── Refusals ────────────────────────────────────────────────────

const SAVE_FAILED_RETRY =
  "We couldn't save your payout details just now. Please try again shortly.";

const REFUSAL_COPY: Record<PayoutManagerRefusalCode, string> = {
  not_approved_expert: APPROVED_EXPERT_REQUIRED_ERROR,
  impersonation_refused: "Bank details can't be changed while you're viewing as this expert.",
  no_agency: SAVE_FAILED_RETRY,
  not_payout_manager: "Only your agency's owner and admins can change payout details.",
};

// ── Form values ─────────────────────────────────────────────────

interface ProtectedFormValues {
  maskedFormValues: Record<string, string>;
  encryptedAccountNumber: string | null;
  encryptedIban: string | null;
  encryptedRoutingNumber: string | null;
}

/** Mask the sensitive fields for storage in `formValues`, and encrypt their originals. */
function protectFormValues(formValues: Record<string, string>): ProtectedFormValues {
  const result: ProtectedFormValues = {
    maskedFormValues: {},
    encryptedAccountNumber: null,
    encryptedIban: null,
    encryptedRoutingNumber: null,
  };

  for (const [path, value] of Object.entries(formValues)) {
    if (!value) continue;

    const column = ENCRYPTED_COLUMN_BY_PATH.get(path);
    if (column === undefined) {
      result.maskedFormValues[path] = value;
      continue;
    }
    result.maskedFormValues[path] = maskValue(value);
    result[column] = encryptValue(value);
  }

  return result;
}

// ── Beneficiary registration ────────────────────────────────────

const UNPROCESSABLE_STATUS = 422;

type BeneficiaryOutcome =
  | { kind: 'rejected'; airwallexFieldErrors: Record<string, string> | undefined }
  | { kind: 'registered'; beneficiaryStatus: BeneficiaryStatus };

interface BeneficiaryResponseBody {
  success?: boolean;
  beneficiaryStatus?: BeneficiaryStatus;
  airwallexFieldErrors?: Record<string, string>;
}

function interpretBeneficiaryResponse(
  response: { ok: boolean; status: number },
  body: BeneficiaryResponseBody
): BeneficiaryOutcome {
  if (response.ok && body.success) {
    return { kind: 'registered', beneficiaryStatus: 'verified' };
  }
  if (response.status === UNPROCESSABLE_STATUS) {
    return { kind: 'rejected', airwallexFieldErrors: body.airwallexFieldErrors };
  }
  // 202 (pending_verification) and any other status keep what the API reported.
  return {
    kind: 'registered',
    beneficiaryStatus: body.beneficiaryStatus ?? 'pending_verification',
  };
}

/** The API was unreachable: leave the agency's details pending, and never fail the save. */
async function markPendingAfterApiFailure(agencyId: string, fetchError: unknown): Promise<void> {
  log.warn('Fastify beneficiary endpoint unreachable — marking pending_verification', {
    agencyId,
    error: fetchError instanceof Error ? fetchError.message : String(fetchError),
  });

  try {
    await payoutsRepository.updateBeneficiaryStatus(agencyId, {
      beneficiaryStatus: 'pending_verification',
    });
  } catch (error) {
    log.error('Failed to update beneficiary status after Fastify failure', {
      agencyId,
      error: error instanceof Error ? error.message : String(error),
    });
  }
}

/** Ask the Fastify API to register the agency's beneficiary with Airwallex. */
async function registerBeneficiary(
  agencyId: string,
  payeeName: string
): Promise<BeneficiaryOutcome> {
  const internalSecret = process.env.INTERNAL_API_SECRET;

  if (!internalSecret) {
    log.error('INTERNAL_API_SECRET is not configured — cannot register beneficiary', { agencyId });
    await payoutsRepository.updateBeneficiaryStatus(agencyId, {
      beneficiaryStatus: 'pending_verification',
    });
    return { kind: 'registered', beneficiaryStatus: 'pending_verification' };
  }

  const apiUrl = process.env.API_URL ?? process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:3002';

  try {
    const response = await loggedFetch(`${apiUrl}/api/payouts/beneficiary`, {
      service: 'balo-api',
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-internal-api-key': internalSecret,
      },
      body: JSON.stringify({ agencyId, payeeName }),
    });
    if (!response.ok && response.status !== UNPROCESSABLE_STATUS) {
      // A build that predates the agency-keyed body answers 400; any non-2xx other than a field
      // rejection means registration did not happen, so the details stay pending for a retry.
      await markPendingAfterApiFailure(
        agencyId,
        new Error(`Beneficiary endpoint responded ${response.status}`)
      );
      return { kind: 'registered', beneficiaryStatus: 'pending_verification' };
    }
    const body = (await response.json()) as BeneficiaryResponseBody;
    return interpretBeneficiaryResponse(response, body);
  } catch (fetchError) {
    await markPendingAfterApiFailure(agencyId, fetchError);
    return { kind: 'registered', beneficiaryStatus: 'pending_verification' };
  }
}

// ── Action ──────────────────────────────────────────────────────

export const savePayoutDetailsAction = withAuth(
  async (session, input: SavePayoutDetailsInput): Promise<SavePayoutDetailsResult> => {
    try {
      // 1. Validate input
      const validated = savePayoutDetailsSchema.parse(input);

      // 2. Gate: approved expert, not impersonated, on an agency they manage billing for
      const gate = await resolvePayoutManagerAgency(session.user);
      if (!gate.ok) {
        return { success: false, error: REFUSAL_COPY[gate.code] };
      }
      const { agencyId, agencyName } = gate;

      // 3. Check if this is an update (details already exist)
      const existing = await payoutsRepository.findByAgencyId(agencyId);

      // 4. Mask sensitive fields, encrypt originals, and persist
      const { maskedFormValues, ...encrypted } = protectFormValues(validated.formValues);
      await payoutsRepository.upsertPayoutDetails(agencyId, {
        countryCode: validated.countryCode,
        currency: validated.currency,
        transferMethod: validated.transferMethod,
        entityType: validated.entityType,
        tradingName: validated.tradingName || null,
        formValues: maskedFormValues,
        ...encrypted,
      });

      log.info(existing ? 'Expert payout details updated' : 'Expert payout details saved', {
        agencyId,
        userId: session.user.id,
        countryCode: validated.countryCode,
        transferMethod: validated.transferMethod,
      });

      // 5. Register the beneficiary with Airwallex, paying the agency
      const payeeName = airwallexPayeeName(
        agencyName,
        session.user.firstName ?? null,
        session.user.lastName ?? null
      );
      const outcome = await registerBeneficiary(agencyId, payeeName);

      // 6. Revalidate so the page and checklist pick up the new details (even if invalid)
      revalidatePath('/expert/settings');

      if (outcome.kind === 'rejected') {
        return {
          success: false,
          airwallexFieldErrors: outcome.airwallexFieldErrors,
          beneficiaryStatus: 'invalid',
        };
      }

      return {
        success: true,
        maskedFormValues,
        tradingName: validated.tradingName || null,
        beneficiaryStatus: outcome.beneficiaryStatus,
      };
    } catch (error) {
      log.error('Failed to save payout details', {
        userId: session.user.id,
        expertProfileId: session.user.expertProfileId,
        error: error instanceof Error ? error.message : String(error),
        stack: error instanceof Error ? error.stack : undefined,
      });

      if (error instanceof z.ZodError) {
        return { success: false, error: error.issues[0]?.message ?? 'Invalid input' };
      }

      return { success: false, error: 'Failed to save payout details. Please try again.' };
    }
  }
);
