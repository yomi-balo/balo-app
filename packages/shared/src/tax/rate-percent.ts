import { TAX_RATE_BPS_MAX } from './vocabulary';

const RATE_PERCENT_PATTERN = /^\d{1,3}(\.\d{1,2})?$/;

/**
 * Parses a percentage typed by staff ("10", "13.5", "0.05") to basis points using integer
 * string maths, no floats. Returns `null` for anything that is not 0 to 100 with at most two
 * decimals.
 */
export function parseRatePercent(input: string): number | null {
  const trimmed = input.trim();
  if (!RATE_PERCENT_PATTERN.test(trimmed)) {
    return null;
  }
  const [whole = '0', fraction = ''] = trimmed.split('.');
  const bps = Number(whole) * 100 + Number(fraction.padEnd(2, '0'));
  return bps > TAX_RATE_BPS_MAX ? null : bps;
}

/** Basis points as the text a staff member would type: 1000 → "10", 1350 → "13.5", 0 → "0". */
export function bpsToPercentInput(bps: number): string {
  const whole = Math.floor(bps / 100);
  const hundredths = bps % 100;
  if (hundredths === 0) {
    return String(whole);
  }
  const fraction = String(hundredths).padStart(2, '0');
  return `${whole}.${hundredths % 10 === 0 ? fraction.slice(0, 1) : fraction}`;
}

/** Basis points for display: 1000 → "10%". */
export function formatRatePercent(bps: number): string {
  return `${bpsToPercentInput(bps)}%`;
}
