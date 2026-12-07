export type HtmlProfile = 'project' | 'proposal-overview' | 'work-history' | 'message';

export type TextWarningCode =
  | 'unknown_tag'
  | 'unbalanced_tag'
  | 'too_deep'
  | 'unsafe_link'
  | 'link_split'
  | 'stray_tag'
  | 'bracketed_text'
  | 'html_entity'
  | 'protocol_relative_link'
  | 'over_limit'
  | 'under_limit'
  | 'clause_too_long'
  | 'too_many_clauses'
  | 'amount_in_clause';

/** A warning carries a code and a count, never any of the source text. */
export interface TextWarning {
  code: TextWarningCode;
  count: number;
}

export interface TextLimits {
  minTextLength?: number;
  maxTextLength?: number;
}

export interface HtmlResult {
  html: string;
  textLength: number;
  images: string[];
  warnings: TextWarning[];
}

export interface PlainTextResult {
  text: string;
  images: string[];
  warnings: TextWarning[];
}

export interface ClauseResult {
  clauses: string[];
  skippedDefaults: number;
  images: string[];
  warnings: TextWarning[];
}
