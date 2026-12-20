export type ActivationBlocker = 'legal_name' | 'tax_number' | 'address' | 'rule_rate_not_set';

function isBlank(value: string | null | undefined): boolean {
  return value === null || value === undefined || value.trim() === '';
}

/**
 * What stops a billing company being switched on: a blank legal name, tax number or address, or
 * any of its tax rules still without a rate. The ONE predicate behind both `activateEntity` and
 * the page's checklist and "Switch on" button, so the button is enabled exactly when the write
 * would succeed.
 */
export function entityActivationBlockers(
  entity: {
    legalName: string | null | undefined;
    taxNumber: string | null | undefined;
    address: string | null | undefined;
  },
  rules: readonly { rateBps: number | null }[]
): ActivationBlocker[] {
  const blockers: ActivationBlocker[] = [];
  if (isBlank(entity.legalName)) {
    blockers.push('legal_name');
  }
  if (isBlank(entity.taxNumber)) {
    blockers.push('tax_number');
  }
  if (isBlank(entity.address)) {
    blockers.push('address');
  }
  if (rules.some((rule) => rule.rateBps === null)) {
    blockers.push('rule_rate_not_set');
  }
  return blockers;
}
