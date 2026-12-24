import { SALESFORCE_SEED_REQUEST_STARTERS } from '@balo/shared/project-requests';

/** One tile on the Describe step, already reduced to what the client component needs. */
export interface DescribeStarter {
  id: string;
  label: string;
  /** Stored trimmed; the Describe step appends one trailing space when it fills the box. */
  text: string;
  isPinned: boolean;
}

/**
 * What the Describe step shows when the starters can't be loaded, or fewer than four are live. The
 * seed four, so the step never renders an empty grid. The `fallback-` ids are never real rows.
 */
export const FALLBACK_DESCRIBE_STARTERS: readonly DescribeStarter[] =
  SALESFORCE_SEED_REQUEST_STARTERS.map((seed) => ({
    id: `fallback-${seed.key}`,
    label: seed.label,
    text: seed.text,
    isPinned: false,
  }));
