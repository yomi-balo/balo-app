export const USAGE =
  'Usage: cli <snapshot | check-drift [--live=<path>] | extract [--run=<uuid>] | stripe-balance-report [--join-landing=<uuid>] | text-census --run=<uuid> | load-accounts --run=<uuid> [--apply --target-ref=<ref> --workos-env=live|test]>\n';

export const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
