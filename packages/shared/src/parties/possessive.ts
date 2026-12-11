/**
 * possessive — the possessive form of a name in user-facing copy.
 *
 * A name ending in "s" takes a bare apostrophe ("Cloudline Partners' payout details"); every other
 * name takes "'s" ("Acme's"). The apostrophe is ASCII, to match the rest of the product copy.
 * Pure: a string in, a string out.
 */
export function possessive(name: string): string {
  const trimmed = name.trim();
  return /s$/i.test(trimmed) ? `${trimmed}'` : `${trimmed}'s`;
}
