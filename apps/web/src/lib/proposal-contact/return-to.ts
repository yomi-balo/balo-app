import type { ContactLanding } from '@balo/shared/project-requests';

const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';

/** The proposal page: the accept modal, the changes request or the share dialog opens. */
const PROPOSAL_LANDING = new RegExp(
  `^/projects/${UUID}/proposal/${UUID}\\?(?:accept=1&from=contact|changes=1|share=1)$`,
  'i'
);

/** The request page on a proposal's conversation, with the composer or the call dialog open. */
const CONVERSATION_LANDING = new RegExp(
  `^/projects/${UUID}\\?thread=${UUID}&open=(?:message|call)$`,
  'i'
);

/** The request page on a proposal's conversation, nothing open: where an accepted proposal leads. */
const PROJECT_LANDING = new RegExp(`^/projects/${UUID}\\?thread=${UUID}$`, 'i');

/**
 * The in-app path a contact lands on after signing in, with the action they chose open. The only
 * builder of these paths; {@link isContactLandingPath} is its inverse.
 */
export function contactLandingPath(
  action: ContactLanding,
  requestId: string,
  relationshipId: string
): string {
  const proposal = `/projects/${requestId}/proposal/${relationshipId}`;
  const conversation = `/projects/${requestId}?thread=${relationshipId}`;
  switch (action) {
    case 'accept':
      return `${proposal}?accept=1&from=contact`;
    case 'changes':
      return `${proposal}?changes=1`;
    case 'share':
      return `${proposal}?share=1`;
    case 'message':
      return `${conversation}&open=message`;
    case 'call':
      return `${conversation}&open=call`;
    case 'project':
      return conversation;
  }
}

/**
 * Whether `path` is exactly one of the six shapes {@link contactLandingPath} builds, with UUID
 * ids. An exact-shape allowlist, so a carried return path is never an open redirect.
 */
export function isContactLandingPath(path: string): boolean {
  return (
    PROPOSAL_LANDING.test(path) || CONVERSATION_LANDING.test(path) || PROJECT_LANDING.test(path)
  );
}
