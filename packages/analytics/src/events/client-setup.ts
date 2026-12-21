// BAL-693 — Balo staff setting up a client company that isn't on Balo yet, then raising its first
// request. Server-only and staff-only: both events fire from apps/web Server Actions, `completed`
// only after the single provisioning transaction commits. No company id, name, domain or contact
// detail goes in the properties; `distinct_id` is the acting staff user, required by `trackServer`.
export const CLIENT_SETUP_SERVER_EVENTS = {
  COMPLETED: 'client_setup_completed',
  BLOCKED_EXISTING_COMPANY: 'client_setup_blocked_existing_company',
} as const;

export interface ClientSetupServerEventMap {
  [CLIENT_SETUP_SERVER_EVENTS.COMPLETED]: {
    domain_check: 'new' | 'unclaimed_existing' | 'personal';
    has_job_title: boolean;
    project_request_id: string;
    /** Files attached to the request (ticked "Share with the expert and client"). */
    documents_shared: number;
    /** Files used for the brief only; never attached and deleted after 60 days. */
    documents_private: number;
    distinct_id: string;
  };
  [CLIENT_SETUP_SERVER_EVENTS.BLOCKED_EXISTING_COMPANY]: {
    party_type: 'company' | 'agency';
    distinct_id: string;
  };
}
