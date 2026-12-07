/**
 * The rich-text allow-lists live in `@balo/shared/rich-text` so the Bubble migration converter
 * reads the same source. Re-exported here so every existing import is unchanged.
 */
export {
  PROJECT_HTML_ALLOWED_TAGS,
  PROPOSAL_OVERVIEW_ALLOWED_TAGS,
  WORK_HISTORY_HTML_ALLOWED_TAGS,
} from '@balo/shared/rich-text';
export type { ProjectHtmlAllowedTag, ProposalOverviewAllowedTag } from '@balo/shared/rich-text';
