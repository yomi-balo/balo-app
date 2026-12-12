'use client';

import { useState, useCallback, useEffect, useRef, useMemo } from 'react';
import Link from 'next/link';
import { motion } from 'motion/react';
import { CreditCard, AlertCircle, RefreshCw, Lock, ShieldCheck, Zap, Check } from 'lucide-react';
import { toast } from 'sonner';
import { possessive } from '@balo/shared/parties';
import { Card } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Checkbox } from '@/components/ui/checkbox';
import { Badge } from '@/components/ui/badge';
import { track, EXPERT_PAYOUT_EVENTS } from '@/lib/analytics';
import { PayoutCountrySelector } from './payout-country-selector';
import { PayoutDynamicForm } from './payout-dynamic-form';
import { PayoutSavedState } from './payout-saved-state';
import { SettingsPageHeader } from './settings-page-header';
import { PayoutsMemberNote } from './payouts-member-note';
import { SettingsEyebrow } from './settings-card';
import { applyPayoutFieldCopy } from '../_constants/payout-labels';
import type { NormalizedField } from '../_types/payout-schema';
import type { PayoutsViewer } from '../_types/payouts-viewer';
import type { BeneficiaryStatus } from '@balo/db';
import { savePayoutDetailsAction } from '../_actions/save-payout-details';
import {
  getPayoutFormSchemaAction,
  type PayoutFormSchemaFailureCode,
} from '../_actions/get-payout-form-schema';

// ── Types ───────────────────────────────────────────────────────

export interface PayoutDetailsSummary {
  countryCode: string;
  currency: string;
  transferMethod: string;
  entityType: string;
  tradingName: string | null;
  formValues: Record<string, string>;
  verifiedAt: string | null;
  beneficiaryStatus: BeneficiaryStatus | null;
}

type FormViewer = Exclude<PayoutsViewer, { kind: 'member' }>;
type ManagerViewer = Extract<PayoutsViewer, { kind: 'manager' }>;

interface PayoutsTabProps {
  initialPayoutDetails: PayoutDetailsSummary | null;
  viewer: PayoutsViewer;
}

interface PayoutsFormProps {
  initialPayoutDetails: PayoutDetailsSummary | null;
  /** Names whose details these are. Set only for an agency manager; a solo expert never sees it. */
  agencyLine: string | null;
  viewer: FormViewer;
}

type TabState = 'empty' | 'form' | 'saved';
type TransferMethod = 'LOCAL' | 'SWIFT';
type EntityType = 'PERSONAL' | 'COMPANY';

const SCHEMA_LOAD_ERROR = "We couldn't load the bank details form. Please try again.";

/** Failures a retry can fix; the rest (unsupported country, refused actor) repeat identically. */
const RETRYABLE_SCHEMA_FAILURES: ReadonlySet<PayoutFormSchemaFailureCode> = new Set([
  'request_failed',
  'session_expired',
]);

// ── Fields auto-populated from country selection (hide from form) ──

const HIDDEN_FIELD_KEYS = new Set([
  'beneficiary.entity_type',
  'beneficiary.bank_details.bank_country_code',
  'beneficiary.bank_details.account_currency',
  'beneficiary.bank_details.local_clearing_system',
  // Transfer method is auto-populated by the system — never shown in the form.
  // Include path variants since Airwallex nesting can differ by schema version.
  'beneficiary.bank_details.transfer_method',
  'transfer_method',
  // Address country is redundant — already chosen via the top-level country selector.
  // Auto-injected server-side in reconstructFormValues.
  'beneficiary.address.country_or_region',
  'beneficiary.address.country_code',
  // Hidden defaults auto-injected from schema (not user-facing)
  'beneficiary.bank_details.account_routing_type1',
]);

const PAYOUTS_ACCENT = '#4F6EF7';

const DEFAULT_SAVED_TOAST = 'Payout details saved successfully';
const SAVED_TOAST_BY_STATUS = new Map<BeneficiaryStatus | null, string>([
  ['verified', 'Payout details saved and verified'],
  ['pending_verification', 'Payout details saved — verification in progress'],
]);

function AgencyLine({ text }: Readonly<{ text: string }>): React.JSX.Element {
  return <p className="text-foreground/80 max-w-[540px] text-sm leading-relaxed">{text}</p>;
}

// ── Animation variants ──────────────────────────────────────────

const containerVariants = {
  hidden: { opacity: 0 },
  show: {
    opacity: 1,
    transition: { staggerChildren: 0.08 },
  },
} as const;

const itemVariants = {
  hidden: { opacity: 0, y: 12 },
  show: { opacity: 1, y: 0, transition: { duration: 0.3, ease: 'easeOut' as const } },
};

// ── Components ──────────────────────────────────────────────────

const MAX_PATTERN_LENGTH = 200;

/** The client-side validation message for one field, or `null` when the value is acceptable. */
function fieldError(field: NormalizedField, value: string): string | null {
  if (field.required && !value.trim()) return `${field.label} is required`;

  const pattern = field.validation?.pattern;
  if (!value || !pattern || pattern.length > MAX_PATTERN_LENGTH) return null;

  try {
    return new RegExp(pattern).test(value) ? null : `Invalid format for ${field.label}`;
  } catch {
    // Skip invalid regex patterns
    return null;
  }
}

const SOLO_SAVED_DESCRIPTION =
  'Your bank details are saved and will be used for payout disbursements.';
const SOLO_FORM_DESCRIPTION =
  'Where you want to receive your earnings. Balo admin disburses payouts manually after each payout cycle.';

/** The header description: the agency's name for a manager, today's copy for a solo expert. */
function headerDescription(viewer: FormViewer, saved: boolean): string {
  if (viewer.kind !== 'manager') return saved ? SOLO_SAVED_DESCRIPTION : SOLO_FORM_DESCRIPTION;
  const owner = possessive(viewer.agencyName);
  return saved
    ? `${owner} bank details are saved and will be used for payout disbursements.`
    : `Where Balo pays ${owner} earnings. Balo admin disburses payouts manually after each payout cycle.`;
}

function managerLine(agencyName: string): string {
  return `These are ${possessive(agencyName)} payout details. Balo pays ${agencyName} for all work its experts deliver.`;
}

const TEAM_TAB_HREF = '/expert/settings?tab=team';

/** The lock note's body and its link: how many applications are waiting, or an invitation. */
function lockedCopy(
  agencyName: string,
  inReviewCount: number
): { sentence: string; linkLabel: string } {
  if (inReviewCount === 0) {
    return {
      sentence: `Nobody from ${agencyName} has applied yet.`,
      linkLabel: 'Invite your consultants',
    };
  }
  const inReview =
    inReviewCount === 1
      ? `1 application from ${agencyName} is in review now.`
      : `${inReviewCount} applications from ${agencyName} are in review now.`;
  return { sentence: inReview, linkLabel: 'See your team' };
}

/**
 * A manager on an agency with no approved expert yet sees this in place of the form, under the
 * same header: Balo reviews every expert before it pays an agency, so the details open once one
 * is approved.
 */
function PayoutsLockedNote({
  viewer,
  locked,
}: Readonly<{ viewer: ManagerViewer; locked: { inReviewCount: number } }>): React.JSX.Element {
  const { sentence, linkLabel } = lockedCopy(viewer.agencyName, locked.inReviewCount);
  return (
    <motion.div variants={containerVariants} initial="hidden" animate="show">
      <motion.div variants={itemVariants} className="mb-8">
        <SettingsPageHeader
          icon={CreditCard}
          color={PAYOUTS_ACCENT}
          title="Payout Details"
          description={headerDescription(viewer, false)}
        >
          <AgencyLine text={managerLine(viewer.agencyName)} />
        </SettingsPageHeader>
      </motion.div>

      <motion.div variants={itemVariants}>
        <Card className="flex-row gap-3 px-6 py-5">
          <Lock className="text-muted-foreground mt-0.5 h-[18px] w-[18px] shrink-0" aria-hidden />
          <div>
            <p className="text-foreground text-[15px] font-semibold">
              You can add these once one of your experts is approved
            </p>
            <p className="text-muted-foreground mt-1.5 text-sm leading-relaxed">
              Balo reviews every expert before it pays an agency. {sentence}
            </p>
            <Link
              href={TEAM_TAB_HREF}
              className="text-primary focus-visible:ring-ring mt-3 inline-flex min-h-11 items-center rounded-sm text-sm font-medium hover:underline focus-visible:ring-2 focus-visible:outline-none"
            >
              {linkLabel}
            </Link>
          </div>
        </Card>
      </motion.div>
    </motion.div>
  );
}

/**
 * The Payouts tab (ADR-1034). Payout details belong to the agency: whoever manages its billing
 * gets the form (a solo expert sees today's tab unchanged) once the agency has an approved expert,
 * a lock note before that, and every other member gets a read-only note naming who is paid and
 * who manages it.
 */
export function PayoutsTab({
  initialPayoutDetails,
  viewer,
}: Readonly<PayoutsTabProps>): React.JSX.Element {
  const viewedRef = useRef(false);
  const agencyHasDetails =
    viewer.kind === 'member' ? viewer.agencyHasDetails : initialPayoutDetails !== null;

  useEffect(() => {
    if (viewedRef.current) return;
    viewedRef.current = true;
    track(EXPERT_PAYOUT_EVENTS.PAYOUTS_TAB_VIEWED, {
      viewer: viewer.kind,
      agency_has_details: agencyHasDetails,
    });
  }, [viewer.kind, agencyHasDetails]);

  if (viewer.kind === 'member') {
    return <PayoutsMemberNote viewer={viewer} />;
  }

  if (viewer.kind === 'manager' && viewer.locked !== null) {
    return <PayoutsLockedNote viewer={viewer} locked={viewer.locked} />;
  }

  return (
    <PayoutsForm
      initialPayoutDetails={initialPayoutDetails}
      agencyLine={viewer.kind === 'manager' ? managerLine(viewer.agencyName) : null}
      viewer={viewer}
    />
  );
}

function PayoutsForm({
  initialPayoutDetails,
  agencyLine,
  viewer,
}: Readonly<PayoutsFormProps>): React.JSX.Element {
  const [state, setState] = useState<TabState>(initialPayoutDetails ? 'saved' : 'empty');
  const [countryCode, setCountryCode] = useState(initialPayoutDetails?.countryCode ?? '');
  const [currency, setCurrency] = useState(initialPayoutDetails?.currency ?? '');
  const [transferMethod] = useState<TransferMethod>(
    (initialPayoutDetails?.transferMethod as TransferMethod | undefined) ?? 'LOCAL'
  );
  const [entityType] = useState<EntityType>(
    (initialPayoutDetails?.entityType as EntityType | undefined) ?? 'COMPANY'
  );

  const [tradingName, setTradingName] = useState(initialPayoutDetails?.tradingName ?? '');
  const [sameAsAccountName, setSameAsAccountName] = useState(() => {
    if (!initialPayoutDetails?.tradingName) return false;
    const accountName =
      initialPayoutDetails?.formValues['beneficiary.bank_details.account_name'] ?? '';
    return initialPayoutDetails.tradingName === accountName && accountName !== '';
  });

  const [schemaFields, setSchemaFields] = useState<NormalizedField[] | null>(null);
  const [formValues, setFormValues] = useState<Record<string, string>>(
    initialPayoutDetails?.formValues ?? {}
  );
  const [validationErrors, setValidationErrors] = useState<Record<string, string>>({});

  const [isFetchingSchema, setIsFetchingSchema] = useState(false);
  const [schemaError, setSchemaError] = useState<string | null>(null);
  const [schemaCanRetry, setSchemaCanRetry] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [formBannerError, setFormBannerError] = useState<string | null>(null);
  const [savedDetails, setSavedDetails] = useState<PayoutDetailsSummary | null>(
    initialPayoutDetails
  );

  const formStartedRef = useRef(false);

  const handleFormValuesChange = useCallback((values: Record<string, string>) => {
    setFormValues(values);
    setFormBannerError(null);
  }, []);

  const handleTradingNameChange = useCallback(
    (value: string) => {
      setTradingName(value);
      if (!value && sameAsAccountName) {
        // Auto-uncheck when business name is cleared to avoid stuck state
        setSameAsAccountName(false);
      } else if (sameAsAccountName) {
        setFormValues((prev) => ({
          ...prev,
          'beneficiary.bank_details.account_name': value,
        }));
      }
    },
    [sameAsAccountName]
  );

  const handleSameAsToggle = useCallback(
    (checked: boolean) => {
      setSameAsAccountName(checked);
      if (checked && tradingName) {
        setFormValues((prev) => ({
          ...prev,
          'beneficiary.bank_details.account_name': tradingName,
        }));
      }
    },
    [tradingName]
  );

  const disabledFields = useMemo(() => {
    const set = new Set<string>();
    if (sameAsAccountName) {
      set.add('beneficiary.bank_details.account_name');
    }
    return set;
  }, [sameAsAccountName]);

  // Visible fields: strip auto-populated metadata fields and single-option enums.
  // Also strip by label as a catch-all — Airwallex returns transfer_method in varying shapes.
  const visibleFields =
    schemaFields?.filter(
      (f) =>
        !HIDDEN_FIELD_KEYS.has(f.path) &&
        !(f.type === 'enum' && f.options && f.options.length <= 1) &&
        !f.label.toLowerCase().includes('transfer method')
    ) ?? null;

  // ── Schema fetching ─────────────────────────────────────────

  const fetchSchema = useCallback(
    async (
      country: string,
      curr?: string,
      method?: TransferMethod,
      entType?: EntityType,
      preserveValues?: Record<string, string>
    ) => {
      setIsFetchingSchema(true);
      setSchemaError(null);
      setSchemaCanRetry(false);
      setSchemaFields(null);

      try {
        const result = await getPayoutFormSchemaAction({
          country,
          ...(curr ? { currency: curr } : {}),
          ...(method ? { method } : {}),
          ...(entType ? { entityType: entType } : {}),
        });

        if (!result.ok) {
          setSchemaError(result.error);
          setSchemaCanRetry(RETRYABLE_SCHEMA_FAILURES.has(result.code));
          return;
        }

        const fields = applyPayoutFieldCopy(result.fields, result.hiddenDefaults);
        setSchemaFields(fields);

        // Populate defaults and preserve existing values
        const defaults: Record<string, string> = {};

        // Start with hidden defaults (disabled-but-required fields like account_routing_type1)
        Object.assign(defaults, result.hiddenDefaults);

        for (const field of fields) {
          if (preserveValues?.[field.path] != null) {
            defaults[field.path] = preserveValues[field.path] as string;
          } else if (field.defaultValue) {
            defaults[field.path] = field.defaultValue;
          }
        }
        setFormValues(defaults);
        setValidationErrors({});

        // Track form started (once per country selection)
        if (!formStartedRef.current) {
          formStartedRef.current = true;
          track(EXPERT_PAYOUT_EVENTS.PAYOUT_FORM_STARTED, { country_code: country });
        }
      } catch {
        setSchemaError(SCHEMA_LOAD_ERROR);
        setSchemaCanRetry(true);
      } finally {
        setIsFetchingSchema(false);
      }
    },
    []
  );

  // ── Handlers ────────────────────────────────────────────────

  const handleCountryChange = useCallback(
    (code: string, curr: string) => {
      setCountryCode(code);
      setCurrency(curr);
      setState('form');
      formStartedRef.current = false;
      track(EXPERT_PAYOUT_EVENTS.PAYOUT_COUNTRY_SELECTED, { country_code: code });
      void fetchSchema(code, curr, transferMethod, entityType);
    },
    [fetchSchema, transferMethod, entityType]
  );

  const handleEdit = useCallback(() => {
    setState('form');
    formStartedRef.current = false;
    if (countryCode) {
      void fetchSchema(countryCode, currency, transferMethod, entityType, formValues);
    }
  }, [fetchSchema, countryCode, currency, transferMethod, entityType, formValues]);

  // ── Client-side validation ──────────────────────────────────

  function validateForm(): boolean {
    if (!schemaFields) return false;

    const errors: Record<string, string> = {};

    for (const field of schemaFields) {
      const message = fieldError(field, formValues[field.path] ?? '');
      if (message !== null) errors[field.path] = message;
    }

    setValidationErrors(errors);
    return Object.keys(errors).length === 0;
  }

  // ── Submit ──────────────────────────────────────────────────

  async function handleSave(): Promise<void> {
    setFormBannerError(null);

    if (!validateForm()) {
      toast.error('Please fix the errors before saving.');
      return;
    }

    setIsSubmitting(true);

    try {
      const isUpdate = !!savedDetails;
      const result = await savePayoutDetailsAction({
        countryCode,
        currency,
        transferMethod,
        entityType,
        formValues,
        tradingName: tradingName || undefined,
      });

      // Handle Airwallex 4xx field errors — stay on form
      if (
        !result.success &&
        result.beneficiaryStatus === 'invalid' &&
        result.airwallexFieldErrors
      ) {
        const mergedErrors = { ...validationErrors };
        for (const [field, message] of Object.entries(result.airwallexFieldErrors)) {
          mergedErrors[field] = message;
        }
        setValidationErrors(mergedErrors);
        setFormBannerError(
          'Your bank rejected some details. Please review the highlighted fields and try again.'
        );
        toast.error('Bank details validation failed');
        return;
      }

      if (result.success) {
        const beneficiaryStatus = result.beneficiaryStatus ?? null;

        toast.success(SAVED_TOAST_BY_STATUS.get(beneficiaryStatus) ?? DEFAULT_SAVED_TOAST);

        const summary: PayoutDetailsSummary = {
          countryCode,
          currency,
          transferMethod,
          entityType,
          tradingName: tradingName || null,
          formValues: result.maskedFormValues ?? formValues,
          verifiedAt: null,
          beneficiaryStatus,
        };
        setSavedDetails(summary);
        setState('saved');

        if (isUpdate) {
          track(EXPERT_PAYOUT_EVENTS.PAYOUT_DETAILS_UPDATED, {
            country_code: countryCode,
            transfer_method: transferMethod,
            is_solo: viewer.kind === 'solo',
            agency_role: viewer.agencyRole,
          });
        } else {
          track(EXPERT_PAYOUT_EVENTS.PAYOUT_DETAILS_SAVED, {
            country_code: countryCode,
            transfer_method: transferMethod,
            is_initial_setup: true,
            is_solo: viewer.kind === 'solo',
            agency_role: viewer.agencyRole,
          });
        }
      } else {
        toast.error(result.error ?? 'Failed to save payout details');
      }
    } catch {
      toast.error('Failed to save payout details. Please try again.');
    } finally {
      setIsSubmitting(false);
    }
  }

  // ── Render: Saved state ─────────────────────────────────────

  if (state === 'saved' && savedDetails) {
    return (
      <div>
        <motion.div variants={containerVariants} initial="hidden" animate="show">
          <motion.div variants={itemVariants} className="mb-8">
            <SettingsPageHeader
              icon={CreditCard}
              color={PAYOUTS_ACCENT}
              title="Payout Details"
              description={headerDescription(viewer, true)}
            >
              {agencyLine && <AgencyLine text={agencyLine} />}
            </SettingsPageHeader>
          </motion.div>
        </motion.div>

        <PayoutSavedState details={savedDetails} onEdit={handleEdit} />
      </div>
    );
  }

  // ── Render: Empty / Form state ──────────────────────────────

  return (
    <motion.div variants={containerVariants} initial="hidden" animate="show">
      <motion.div variants={itemVariants} className="mb-8">
        <SettingsPageHeader
          icon={CreditCard}
          color={PAYOUTS_ACCENT}
          title="Payout Details"
          description={headerDescription(viewer, false)}
        >
          {agencyLine && <AgencyLine text={agencyLine} />}
        </SettingsPageHeader>
      </motion.div>

      {/* Card with country + bank details sections */}
      <motion.div variants={itemVariants}>
        <Card className="px-7 pt-6 pb-7">
          {/* Country section — wrapped so Card's gap-6 doesn't split label from selector */}
          <div className="flex flex-col gap-4">
            <SettingsEyebrow>Country</SettingsEyebrow>
            <PayoutCountrySelector
              value={countryCode}
              onCountryChange={handleCountryChange}
              disabled={isFetchingSchema}
            />
          </div>

          {/* Schema loading shimmer */}
          {isFetchingSchema && (
            <output className="block space-y-4" aria-label="Loading bank details form">
              <div className="bg-muted h-10 animate-pulse rounded-md" />
              <div className="grid grid-cols-2 gap-4">
                <div className="bg-muted h-10 animate-pulse rounded-md" />
                <div className="bg-muted h-10 animate-pulse rounded-md" />
              </div>
              <div className="bg-muted h-10 animate-pulse rounded-md" />
            </output>
          )}

          {/* Schema error */}
          {schemaError && (
            <div role="alert" className="flex flex-col items-center gap-3 py-6 text-center">
              <AlertCircle className="text-destructive h-8 w-8" />
              <p className="text-destructive text-sm">{schemaError}</p>
              {schemaCanRetry && (
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() =>
                    void fetchSchema(countryCode, currency, transferMethod, entityType)
                  }
                  className="gap-2"
                >
                  <RefreshCw className="h-3.5 w-3.5" />
                  Try again
                </Button>
              )}
            </div>
          )}

          {/* Business details section */}
          {visibleFields && !isFetchingSchema && (
            <div className="flex flex-col gap-4">
              <SettingsEyebrow>Business details</SettingsEyebrow>

              <div className="space-y-3">
                <div>
                  <div className="mb-1.5 flex items-center gap-2">
                    <Label htmlFor="tradingName" className="text-sm font-medium">
                      Business Name
                    </Label>
                    <Badge variant="secondary" className="px-1.5 py-0 text-[10px]">
                      Optional
                    </Badge>
                  </div>
                  <Input
                    id="tradingName"
                    value={tradingName}
                    onChange={(e) => handleTradingNameChange(e.target.value)}
                    placeholder="e.g. Acme Consulting"
                    className="h-10"
                  />
                  <p className="text-muted-foreground mt-1 text-xs">
                    Used on invoices sent to your clients
                  </p>
                </div>

                <div className="flex items-center gap-2">
                  <Checkbox
                    id="sameAsAccountName"
                    checked={sameAsAccountName}
                    onCheckedChange={(checked) => handleSameAsToggle(checked === true)}
                    disabled={!tradingName}
                  />
                  <Label
                    htmlFor="sameAsAccountName"
                    className="text-muted-foreground cursor-pointer text-sm font-normal"
                  >
                    Account is registered under this business name
                  </Label>
                </div>
              </div>
            </div>
          )}

          {/* Bank details section — wrapped so Card's gap-6 doesn't split label from form */}
          {visibleFields && !isFetchingSchema && (
            <div className="flex flex-col gap-4">
              <SettingsEyebrow>Bank details</SettingsEyebrow>

              {/* Form-level error banner */}
              {formBannerError && (
                <div className="flex items-center gap-2 rounded-md border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-200">
                  <AlertCircle className="h-4 w-4 shrink-0" />
                  <span>{formBannerError}</span>
                </div>
              )}

              <PayoutDynamicForm
                fields={visibleFields}
                formValues={formValues}
                onFormValuesChange={handleFormValuesChange}
                validationErrors={validationErrors}
                disabledFields={disabledFields}
              />

              {/* Save button — right-aligned */}
              <div className="mt-4 flex justify-end">
                <Button
                  onClick={handleSave}
                  disabled={isSubmitting || !countryCode}
                  className="gap-2"
                >
                  <Check className="h-4 w-4" />
                  {isSubmitting ? 'Saving...' : 'Save Details'}
                </Button>
              </div>
            </div>
          )}
        </Card>
      </motion.div>

      {/* Trust badges */}
      <motion.div variants={itemVariants}>
        <div className="text-muted-foreground mt-4 flex items-start justify-between gap-4 text-xs">
          <div className="flex items-center gap-1.5">
            <Lock className="h-3.5 w-3.5 shrink-0" />
            <span>Bank details encrypted at rest</span>
          </div>
          <div className="flex items-center gap-1.5">
            <ShieldCheck className="h-3.5 w-3.5 shrink-0" />
            <span>Never shared with third parties</span>
          </div>
          <div className="flex items-center gap-1.5">
            <Zap className="h-3.5 w-3.5 shrink-0" />
            <span>Used only for payout disbursements</span>
          </div>
        </div>
      </motion.div>
    </motion.div>
  );
}
