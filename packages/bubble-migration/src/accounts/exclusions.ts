import { extractEmailDomain } from '@balo/shared/domains';

/** Test-account domains that never come across. */
export const EXCLUDED_EMAIL_DOMAINS: readonly string[] = ['revido.io', 'revido.co'];

/** One email per line, trimmed and lower-cased; blank lines and `#` comments are skipped. */
export function parseExcludedEmails(text: string): Set<string> {
  const emails = new Set<string>();
  for (const line of text.split(/\r?\n/)) {
    const email = line.trim().toLowerCase();
    if (email !== '' && !email.startsWith('#')) emails.add(email);
  }
  return emails;
}

/** True for an excluded domain (exact match) or an exact listed email. */
export function isExcluded(email: string, excludedEmails: ReadonlySet<string>): boolean {
  const lowered = email.trim().toLowerCase();
  if (excludedEmails.has(lowered)) return true;
  const domain = extractEmailDomain(lowered);
  return domain !== null && EXCLUDED_EMAIL_DOMAINS.includes(domain);
}
