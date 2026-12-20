import { extractEmailDomain, isBlockedDomain } from '@balo/shared/domains';

/** BAL-693 — the four results of the staff domain check (screen 1 of the design). */
export type ClientSetupDomainCheck =
  | { state: 'new' | 'personal'; domain: string }
  | {
      state: 'unclaimed';
      domain: string;
      companyId: string;
      companyName: string;
      /** BAL-712 — null until a country is set; staff then supply it (it fills the null only). */
      countryCode: string | null;
      contact: { name: string; setUpOnIso: string } | null;
    }
  | {
      state: 'on_balo';
      domain: string;
      partyType: 'company' | 'agency';
      partyName: string;
      memberCount: number;
      lookupHref: string;
    };

/** The domain an address belongs to, and whether it is a personal (freemail/disposable) one. */
export function classifyEmailDomain(email: string): { domain: string; personal: boolean } | null {
  const domain = extractEmailDomain(email);
  if (domain === null) return null;
  return { domain, personal: isBlockedDomain(domain) };
}

export interface DomainOwnerFacts {
  partyType: 'company' | 'agency';
  partyId: string;
  partyName: string;
  memberCount: number;
  /** The owning company's country (BAL-712); always null for an agency. */
  countryCode: string | null;
}

/** Link to the party in Admin › Lookup. */
export function lookupHrefFor(partyName: string): string {
  return `/admin/lookup?q=${encodeURIComponent(partyName)}`;
}

/**
 * Classify a live domain owner. Only a company with no members is claimable; a company with
 * members, or ANY agency (an agency-owned domain can't be a client company), blocks setup.
 */
export function classifyDomainOwner(
  domain: string,
  owner: DomainOwnerFacts | undefined,
  contact: { name: string; setUpOnIso: string } | null
): ClientSetupDomainCheck {
  if (owner === undefined) return { state: 'new', domain };
  if (owner.partyType === 'company' && owner.memberCount === 0) {
    return {
      state: 'unclaimed',
      domain,
      companyId: owner.partyId,
      companyName: owner.partyName,
      countryCode: owner.countryCode,
      contact,
    };
  }
  return {
    state: 'on_balo',
    domain,
    partyType: owner.partyType,
    partyName: owner.partyName,
    memberCount: owner.memberCount,
    lookupHref: lookupHrefFor(owner.partyName),
  };
}
