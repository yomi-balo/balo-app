import { ExtractError } from '../contract';

/**
 * Bubble option-set values the account loader maps, keyed by the option set id as it appears in
 * the snapshot field type (`option.<set>`) and then by the stored display value.
 */
export const OPTION_VALUES = {
  ___user_status: { active: 'active', invited: 'active' },
  ___user_role: {
    'freelance-expert': 'expert',
    'agency-expert': 'expert',
    'agency-admin': 'expert',
    'client-admin': 'client',
    'client-staff': 'client',
    admin: 'client',
  },
  ___currency: { AUD: 'AUD', GBP: 'GBP', USD: 'USD', EUR: 'EUR' },
} as const satisfies Record<string, Record<string, string>>;

export type OptionSet = keyof typeof OPTION_VALUES;

type ValuesOf<S extends OptionSet> = (typeof OPTION_VALUES)[S][keyof (typeof OPTION_VALUES)[S]];

/**
 * The Balo value for a Bubble option value. An absent or empty value is `undefined` (the caller
 * applies the default); a value outside the map fails the run, naming the set and the value.
 */
export function mapOption<S extends OptionSet>(set: S, value: unknown): ValuesOf<S> | undefined {
  if (value === undefined || value === null || value === '') return undefined;
  const table: Record<string, string> = OPTION_VALUES[set];
  const mapped =
    typeof value === 'string' && Object.hasOwn(table, value) ? table[value] : undefined;
  if (mapped === undefined) {
    throw new ExtractError(`Unmapped value for option set ${set}: ${JSON.stringify(value)}`);
  }
  return mapped as ValuesOf<S>;
}
