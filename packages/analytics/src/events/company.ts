// BAL-712 — a company's country, the input to the client's tax preview (ADR-1066). Server-only:
// every write happens in a Server Action or a repository-backed flow, never the browser. No
// company name or contact detail goes in the properties; `distinct_id` is the acting user,
// required by `trackServer`.
export const COMPANY_SERVER_EVENTS = {
  COUNTRY_SET: 'company_country_set',
} as const;

/** Which surface wrote the country. */
export type CompanyCountrySource =
  | 'onboarding'
  | 'staff_setup'
  | 'settings'
  | 'proposal_prompt'
  | 'billing_details';

export interface CompanyServerEventMap {
  [COMPANY_SERVER_EVENTS.COUNTRY_SET]: {
    source: CompanyCountrySource;
    country_code: string;
    company_id: string;
    distinct_id: string;
  };
}
