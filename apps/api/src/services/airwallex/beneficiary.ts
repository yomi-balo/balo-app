import lodash from 'lodash';
const { set } = lodash;
import { expertsRepository, type ExpertPayoutDetails, type EntityType } from '@balo/db';
import { decryptValue } from '../../lib/encryption.js';
import { airwallexRequest } from './client.js';
import { AirwallexApiError } from './errors.js';

// ── Types ───────────────────────────────────────────────────────

interface CreateBeneficiaryRequest {
  nickname: string;
  payer_entity_type: EntityType;
  transfer_methods: string[];
  beneficiary: Record<string, unknown>;
}

interface AirwallexBeneficiaryResponse {
  id: string;
}

interface AirwallexErrorDetail {
  field?: string;
  message?: string;
}

export type RegisterResult =
  | { success: true; beneficiaryId: string }
  | {
      success: false;
      isValidationError: boolean;
      fieldErrors: Record<string, string>;
      error: string;
    };

// ── resolveBeneficiaryAgencyId ──────────────────────────────────

/**
 * What identifies the payee in a registration request: the agency and the name it is paid under
 * (ADR-1034), or the legacy per-expert shape the web build before BAL-688 sends, and jobs queued
 * by it carry, during deploy skew.
 */
export type BeneficiaryRegistrationTarget =
  | { agencyId: string; payeeName: string }
  | { expertProfileId: string; expertName: string };

/**
 * A registration target resolved to the agency that owns the payout details.
 * `legacyExpertProfileId` is set only for the legacy shape: the agency's live details row must
 * still belong to that profile, or the caller is acting on details that are not that expert's.
 */
export interface ResolvedBeneficiaryTarget {
  agencyId: string;
  payeeName: string;
  legacyExpertProfileId?: string;
}

/**
 * Resolves either request shape to the payee agency. The legacy shape resolves through the
 * profile's agency; `null` means the profile has no agency (or no longer exists), so there are
 * no agency details to register and the caller answers not-found. The legacy shape also carries
 * the profile id so the caller can confirm the agency's details row is that profile's.
 */
export async function resolveBeneficiaryAgencyId(
  target: BeneficiaryRegistrationTarget
): Promise<ResolvedBeneficiaryTarget | null> {
  if ('agencyId' in target) {
    return { agencyId: target.agencyId, payeeName: target.payeeName };
  }

  const profile = await expertsRepository.findProfileById(target.expertProfileId);
  if (!profile?.agencyId) return null;
  return {
    agencyId: profile.agencyId,
    payeeName: target.expertName,
    legacyExpertProfileId: target.expertProfileId,
  };
}

// ── buildBeneficiaryPayload ─────────────────────────────────────

/** Only paths under these prefixes are allowed through to the Airwallex payload. */
const ALLOWED_PATH_PREFIXES = ['beneficiary.'] as const;

/**
 * Converts flat dot-notation form paths to the nested Airwallex object.
 * Sets `transfer_methods` as an array before the loop and skips the `transfer_method` path.
 * Validates paths against an allowlist to prevent payload manipulation.
 */
export function buildBeneficiaryPayload(
  formValues: Record<string, string>,
  payeeName: string,
  entityType: EntityType = 'COMPANY'
): CreateBeneficiaryRequest {
  const transferMethod = formValues['transfer_method'] ?? 'LOCAL';

  const payload: Record<string, unknown> = {
    nickname: payeeName,
    payer_entity_type: entityType,
    transfer_methods: [transferMethod],
  };

  for (const [path, value] of Object.entries(formValues)) {
    if (!value) continue;
    if (path === 'transfer_method') continue; // already handled above
    // Only allow paths under known prefixes to prevent payload injection
    if (!ALLOWED_PATH_PREFIXES.some((prefix) => path.startsWith(prefix))) continue;
    set(payload, path, value);
  }

  return payload as unknown as CreateBeneficiaryRequest;
}

// ── reconstructFormValues ───────────────────────────────────────

/**
 * Takes ExpertPayoutDetails from DB and replaces masked values
 * with decrypted originals from the encrypted columns.
 */
export function reconstructFormValues(details: ExpertPayoutDetails): Record<string, string> {
  const formValues = { ...(details.formValues as Record<string, string>) };

  // Restore encrypted account number
  if (details.encryptedAccountNumber) {
    formValues['beneficiary.bank_details.account_number'] = decryptValue(
      details.encryptedAccountNumber
    );
  }

  // Restore encrypted IBAN
  if (details.encryptedIban) {
    formValues['beneficiary.bank_details.iban'] = decryptValue(details.encryptedIban);
  }

  // Restore encrypted routing number (covers routing_number, sort_code, bsb_number)
  if (details.encryptedRoutingNumber) {
    const decrypted = decryptValue(details.encryptedRoutingNumber);

    // Determine which field path to use based on existing keys
    if ('beneficiary.bank_details.bsb_number' in formValues) {
      formValues['beneficiary.bank_details.bsb_number'] = decrypted;
    } else if ('beneficiary.bank_details.sort_code' in formValues) {
      formValues['beneficiary.bank_details.sort_code'] = decrypted;
    } else if ('beneficiary.bank_details.routing_number' in formValues) {
      formValues['beneficiary.bank_details.routing_number'] = decrypted;
    } else {
      // Fallback: determine from country code
      if (details.countryCode === 'AU') {
        formValues['beneficiary.bank_details.bsb_number'] = decrypted;
      } else if (details.countryCode === 'GB') {
        formValues['beneficiary.bank_details.sort_code'] = decrypted;
      } else {
        formValues['beneficiary.bank_details.routing_number'] = decrypted;
      }
    }
  }

  // Inject beneficiary address country from stored countryCode
  // These fields are hidden from the form (HIDDEN_FIELD_KEYS) and auto-populated here
  formValues['beneficiary.address.country_or_region'] = details.countryCode;
  formValues['beneficiary.address.country_code'] = details.countryCode;

  // Ensure transfer_method is present (needed by buildBeneficiaryPayload)
  if (!formValues['transfer_method'] && details.transferMethod) {
    formValues['transfer_method'] = details.transferMethod;
  }

  return formValues;
}

// ── registerBeneficiary ─────────────────────────────────────────

/** Field-level validation errors from an Airwallex error body, `{}` when it is not JSON. */
function parseFieldErrors(detail: string): Record<string, string> {
  let details: AirwallexErrorDetail[] = [];
  try {
    const body = JSON.parse(detail) as { details?: AirwallexErrorDetail[] };
    details = Array.isArray(body.details) ? body.details : [];
  } catch {
    // detail is not JSON — no field-level errors to report
  }

  const fieldErrors: Record<string, string> = {};
  for (const d of details) {
    if (d.field && d.message) {
      fieldErrors[d.field] = d.message;
    }
  }
  return fieldErrors;
}

/**
 * Calls Airwallex POST /beneficiaries/create with idempotency key.
 * Returns a discriminated union — success or failure with parsed field errors.
 */
export async function registerBeneficiary(
  formValues: Record<string, string>,
  payeeName: string,
  agencyId: string,
  updatedAtMs: number,
  entityType: EntityType = 'COMPANY'
): Promise<RegisterResult> {
  const payload = buildBeneficiaryPayload(formValues, payeeName, entityType);
  const idempotencyKey = `balo-beneficiary-${agencyId}-${updatedAtMs}`;

  try {
    const result = await airwallexRequest<AirwallexBeneficiaryResponse>(
      'POST',
      '/beneficiaries/create',
      payload,
      { idempotencyKey }
    );

    return { success: true, beneficiaryId: result.id };
  } catch (error: unknown) {
    // 5xx and non-Airwallex failures re-throw so the caller can decide (retry / enqueue)
    if (!(error instanceof AirwallexApiError) || error.status < 400 || error.status >= 500) {
      throw error;
    }

    return {
      success: false,
      isValidationError: true,
      fieldErrors: parseFieldErrors(error.detail),
      error: error.message,
    };
  }
}
