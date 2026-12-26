import { describe, it, expect, expectTypeOf } from 'vitest';
import type {
  AiInjectionSignal,
  ProjectBriefFactBasis,
  ProjectBriefFactKey,
  ProjectBriefFailureReason,
  QuickQuestionFactKey,
} from '@balo/shared/project-requests';
import {
  PROJECT_EVENTS,
  PROJECT_SERVER_EVENTS,
  PROJECT_TRACK_PASS_SURFACES,
  type ProjectEventMap,
  type ProjectServerEventMap,
  type ProjectTrackPassSurface,
} from './project';

describe('PROJECT_EVENTS.BILLING_REMINDER_SENT (BAL-324)', () => {
  it('maps to the feature-prefixed snake_case event name', () => {
    expect(PROJECT_EVENTS.BILLING_REMINDER_SENT).toBe('project_billing_reminder_sent');
  });

  it('follows the {feature}_{noun}_{past_tense_verb} convention', () => {
    expect(PROJECT_EVENTS.BILLING_REMINDER_SENT).toMatch(/^project_[a-z]+(_[a-z]+)*$/);
  });
});

describe('PROJECT_EVENTS.REQUEST_OWNER_ASSIGNED / INTERNAL_NOTE_CREATED (BAL-541)', () => {
  it('maps to the feature-prefixed snake_case event names', () => {
    expect(PROJECT_EVENTS.REQUEST_OWNER_ASSIGNED).toBe('project_request_owner_assigned');
    expect(PROJECT_EVENTS.INTERNAL_NOTE_CREATED).toBe('project_internal_note_created');
  });

  it('follows the {feature}_{noun}_{past_tense_verb} convention', () => {
    expect(PROJECT_EVENTS.REQUEST_OWNER_ASSIGNED).toMatch(/^project_[a-z]+(_[a-z]+)*$/);
    expect(PROJECT_EVENTS.INTERNAL_NOTE_CREATED).toMatch(/^project_[a-z]+(_[a-z]+)*$/);
  });
});

describe('PROJECT_EVENTS AI brief path (BAL-254)', () => {
  it('maps to the feature-prefixed snake_case event names', () => {
    expect(PROJECT_EVENTS.PROJECT_AI_GENERATE_STARTED).toBe('project_ai_generate_started');
    expect(PROJECT_EVENTS.PROJECT_AI_GENERATE_SUCCEEDED).toBe('project_ai_generate_succeeded');
    expect(PROJECT_EVENTS.PROJECT_AI_GENERATE_FAILED).toBe('project_ai_generate_failed');
    expect(PROJECT_EVENTS.PROJECT_AI_REGENERATE_CLICKED).toBe('project_ai_regenerate_clicked');
    expect(PROJECT_EVENTS.PROJECT_AI_FIELDS_EDITED).toBe('project_ai_fields_edited');
  });

  it('follows the {feature}_{noun}_{past_tense_verb} convention', () => {
    expect(PROJECT_EVENTS.PROJECT_AI_GENERATE_STARTED).toMatch(/^project_[a-z]+(_[a-z]+)*$/);
    expect(PROJECT_EVENTS.PROJECT_AI_GENERATE_SUCCEEDED).toMatch(/^project_[a-z]+(_[a-z]+)*$/);
    expect(PROJECT_EVENTS.PROJECT_AI_GENERATE_FAILED).toMatch(/^project_[a-z]+(_[a-z]+)*$/);
    expect(PROJECT_EVENTS.PROJECT_AI_REGENERATE_CLICKED).toMatch(/^project_[a-z]+(_[a-z]+)*$/);
    expect(PROJECT_EVENTS.PROJECT_AI_FIELDS_EDITED).toMatch(/^project_[a-z]+(_[a-z]+)*$/);
  });
});

describe('PROJECT_EVENTS follow-up question (BAL-724)', () => {
  it('maps to the feature-prefixed snake_case event names', () => {
    expect(PROJECT_EVENTS.PROJECT_AI_FOLLOW_UP_SHOWN).toBe('project_ai_follow_up_shown');
    expect(PROJECT_EVENTS.PROJECT_AI_FOLLOW_UP_ANSWERED).toBe('project_ai_follow_up_answered');
  });

  it('carries counts and flags only, never the question or the answer', () => {
    expectTypeOf<
      ProjectEventMap[typeof PROJECT_EVENTS.PROJECT_AI_FOLLOW_UP_SHOWN]
    >().toEqualTypeOf<{ option_count: number; used_fallback: boolean }>();
    expectTypeOf<
      ProjectEventMap[typeof PROJECT_EVENTS.PROJECT_AI_FOLLOW_UP_ANSWERED]
    >().toEqualTypeOf<{ selected_count: number; has_text: boolean }>();
  });

  it('includes the describe step', () => {
    expectTypeOf<'describe'>().toExtend<
      ProjectEventMap[typeof PROJECT_EVENTS.PROJECT_STEP_VIEWED]['step']
    >();
  });
});

describe('PROJECT_EVENTS new-request notice (BAL-582)', () => {
  it('maps to the feature-prefixed snake_case event names', () => {
    expect(PROJECT_EVENTS.PROJECT_NEW_REQUEST_NOTICE_SHOWN).toBe(
      'project_new_request_notice_shown'
    );
    expect(PROJECT_EVENTS.PROJECT_NEW_REQUEST_UNDO_CLICKED).toBe(
      'project_new_request_undo_clicked'
    );
    expect(PROJECT_EVENTS.PROJECT_NEW_REQUEST_DISMISSED).toBe('project_new_request_dismissed');
  });

  it('follows the {feature}_{noun}_{past_tense_verb} convention', () => {
    expect(PROJECT_EVENTS.PROJECT_NEW_REQUEST_NOTICE_SHOWN).toMatch(/^project_[a-z]+(_[a-z]+)*$/);
    expect(PROJECT_EVENTS.PROJECT_NEW_REQUEST_UNDO_CLICKED).toMatch(/^project_[a-z]+(_[a-z]+)*$/);
    expect(PROJECT_EVENTS.PROJECT_NEW_REQUEST_DISMISSED).toMatch(/^project_[a-z]+(_[a-z]+)*$/);
  });
});

describe('PROJECT_EVENTS routing switch / expert unavailable (BAL-588)', () => {
  it('maps to the feature-prefixed snake_case event names', () => {
    expect(PROJECT_EVENTS.PROJECT_ROUTING_SWITCHED).toBe('project_routing_switched');
    expect(PROJECT_EVENTS.PROJECT_EXPERT_UNAVAILABLE_SHOWN).toBe(
      'project_expert_unavailable_shown'
    );
  });

  it('follows the {feature}_{noun}_{past_tense_verb} convention', () => {
    expect(PROJECT_EVENTS.PROJECT_ROUTING_SWITCHED).toMatch(/^project_[a-z]+(_[a-z]+)*$/);
    expect(PROJECT_EVENTS.PROJECT_EXPERT_UNAVAILABLE_SHOWN).toMatch(/^project_[a-z]+(_[a-z]+)*$/);
  });

  it('expert_unavailable_shown carries which surface raised the notice', () => {
    expectTypeOf<
      ProjectEventMap[typeof PROJECT_EVENTS.PROJECT_EXPERT_UNAVAILABLE_SHOWN]['trigger']
    >().toEqualTypeOf<'profile_data' | 'submit_rejected'>();
  });
});

describe('PROJECT_EVENTS review blocked', () => {
  it('maps to the feature-prefixed snake_case event name', () => {
    expect(PROJECT_EVENTS.PROJECT_REVIEW_BLOCKED).toBe('project_review_blocked');
    expect(PROJECT_EVENTS.PROJECT_REVIEW_BLOCKED).toMatch(/^project_[a-z]+(_[a-z]+)*$/);
  });

  it('carries which check blocked and which path produced the draft', () => {
    type Props = ProjectEventMap[typeof PROJECT_EVENTS.PROJECT_REVIEW_BLOCKED];
    expectTypeOf<Props['reason']>().toEqualTypeOf<
      'title' | 'description_too_short' | 'description_too_long' | 'budget_range'
    >();
    expectTypeOf<Props['method']>().toEqualTypeOf<'manual' | 'ai'>();
  });
});

describe('PROJECT_EVENTS proposal composer v2 (BAL-610)', () => {
  it('maps to the feature-prefixed snake_case event names', () => {
    expect(PROJECT_EVENTS.PROPOSAL_MILESTONE_PRICING_TOGGLED).toBe(
      'project_proposal_milestone_pricing_toggled'
    );
    expect(PROJECT_EVENTS.PROPOSAL_CHECKLIST_JUMPED).toBe('project_proposal_checklist_jumped');
    expect(PROJECT_EVENTS.PROPOSAL_PREVIEW_OPENED).toBe('project_proposal_preview_opened');
  });

  it('follows the {feature}_{noun}_{past_tense_verb} convention', () => {
    expect(PROJECT_EVENTS.PROPOSAL_MILESTONE_PRICING_TOGGLED).toMatch(/^project_[a-z]+(_[a-z]+)*$/);
    expect(PROJECT_EVENTS.PROPOSAL_CHECKLIST_JUMPED).toMatch(/^project_[a-z]+(_[a-z]+)*$/);
    expect(PROJECT_EVENTS.PROPOSAL_PREVIEW_OPENED).toMatch(/^project_[a-z]+(_[a-z]+)*$/);
  });

  it('types the jump source, toggle and preview properties', () => {
    expectTypeOf<
      ProjectEventMap[typeof PROJECT_EVENTS.PROPOSAL_CHECKLIST_JUMPED]['source']
    >().toEqualTypeOf<'rail' | 'cta' | 'mobile_bar' | 'shortcut'>();
    expectTypeOf<
      ProjectEventMap[typeof PROJECT_EVENTS.PROPOSAL_MILESTONE_PRICING_TOGGLED]['enabled']
    >().toEqualTypeOf<boolean>();
    expectTypeOf<
      ProjectEventMap[typeof PROJECT_EVENTS.PROPOSAL_PREVIEW_OPENED]['pricing_method']
    >().toEqualTypeOf<'fixed' | 'tm'>();
  });
});

describe('AI-drafted proposal events (BAL-611)', () => {
  it('maps to the feature-prefixed snake_case event names', () => {
    expect(PROJECT_EVENTS.PROPOSAL_DRAFT_CLEARED).toBe('project_proposal_draft_cleared');
    expect(PROJECT_EVENTS.PROPOSAL_DRAFT_DISCARDED).toBe('project_proposal_draft_discarded');
    expect(PROJECT_SERVER_EVENTS.PROPOSAL_DRAFT_GENERATED).toBe('project_proposal_draft_generated');
  });

  it('follows the {feature}_{noun}_{past_tense_verb} convention', () => {
    expect(PROJECT_EVENTS.PROPOSAL_DRAFT_CLEARED).toMatch(/^project_[a-z]+(_[a-z]+)*$/);
    expect(PROJECT_EVENTS.PROPOSAL_DRAFT_DISCARDED).toMatch(/^project_[a-z]+(_[a-z]+)*$/);
    expect(PROJECT_SERVER_EVENTS.PROPOSAL_DRAFT_GENERATED).toMatch(/^project_[a-z]+(_[a-z]+)*$/);
  });

  it('types the cleared section, the discard, and the generation outcome', () => {
    expectTypeOf<ProjectEventMap[typeof PROJECT_EVENTS.PROPOSAL_DRAFT_CLEARED]>().toEqualTypeOf<{
      section: 'overview' | 'milestones';
      relationship_id: string;
    }>();
    expectTypeOf<ProjectEventMap[typeof PROJECT_EVENTS.PROPOSAL_DRAFT_DISCARDED]>().toEqualTypeOf<{
      relationship_id: string;
    }>();
    expectTypeOf<
      ProjectServerEventMap[typeof PROJECT_SERVER_EVENTS.PROPOSAL_DRAFT_GENERATED]
    >().toEqualTypeOf<{
      relationship_id: string;
      status: 'succeeded' | 'failed';
      latency_ms: number;
      milestone_count: number;
      suspected_injection: boolean;
      injection_signals: AiInjectionSignal[];
      distinct_id: string;
    }>();
  });

  it('records whether a draft was generated for a submitted proposal', () => {
    expectTypeOf<
      ProjectServerEventMap[typeof PROJECT_SERVER_EVENTS.PROJECT_PROPOSAL_SUBMITTED]['ai_draft_generated']
    >().toEqualTypeOf<boolean>();
    expectTypeOf<
      ProjectServerEventMap[typeof PROJECT_SERVER_EVENTS.PROJECT_PROPOSAL_SUBMITTED]
    >().not.toHaveProperty('used_ai_draft');
  });
});

describe('proposal clause events', () => {
  it('maps the client and server constants to their exact snake_case names', () => {
    expect(PROJECT_EVENTS.PROPOSAL_CLAUSES_PASTED).toBe('project_proposal_clauses_pasted');
    expect(PROJECT_EVENTS.PROPOSAL_CLAUSE_AMOUNT_WARNING_SHOWN).toBe(
      'project_proposal_clause_amount_warning_shown'
    );
    expect(PROJECT_SERVER_EVENTS.PROPOSAL_ATTACHMENT_DOWNLOADED).toBe(
      'project_proposal_attachment_downloaded'
    );
  });

  it('carries the three clause counts on resubmit and submit, and the term count on accept', () => {
    expectTypeOf<ProjectEventMap[typeof PROJECT_EVENTS.PROPOSAL_RESUBMITTED]>().toHaveProperty(
      'assumption_count'
    );
    expectTypeOf<ProjectEventMap[typeof PROJECT_EVENTS.PROPOSAL_RESUBMITTED]>().toHaveProperty(
      'exclusion_count'
    );
    expectTypeOf<ProjectEventMap[typeof PROJECT_EVENTS.PROPOSAL_RESUBMITTED]>().toHaveProperty(
      'additional_term_count'
    );
    expectTypeOf<
      ProjectServerEventMap[typeof PROJECT_SERVER_EVENTS.PROJECT_PROPOSAL_SUBMITTED]
    >().toHaveProperty('additional_term_count');
    expectTypeOf<
      ProjectServerEventMap[typeof PROJECT_SERVER_EVENTS.PROJECT_PROPOSAL_ACCEPTED]
    >().toHaveProperty('additional_term_count');
  });

  it('types the download lens as the three viewer sides', () => {
    expectTypeOf<
      ProjectServerEventMap[typeof PROJECT_SERVER_EVENTS.PROPOSAL_ATTACHMENT_DOWNLOADED]['lens']
    >().toEqualTypeOf<'client' | 'expert' | 'admin'>();
  });
});

describe('PROJECT_SERVER_EVENTS.BRIEF_PARSE_COMPLETED (BAL-708)', () => {
  it('maps to the feature-prefixed snake_case event name', () => {
    expect(PROJECT_SERVER_EVENTS.BRIEF_PARSE_COMPLETED).toBe('project_brief_parse_completed');
    expect(PROJECT_SERVER_EVENTS.BRIEF_PARSE_COMPLETED).toMatch(/^project_[a-z]+(_[a-z]+)*$/);
  });

  it('has exactly the documented property shape', () => {
    expectTypeOf<
      ProjectServerEventMap[typeof PROJECT_SERVER_EVENTS.BRIEF_PARSE_COMPLETED]
    >().toEqualTypeOf<{
      status: 'succeeded' | 'failed';
      failure_reason: ProjectBriefFailureReason | null;
      source: 'documents' | 'text' | 'text_and_documents' | 'case';
      text_length: number;
      document_count: number;
      text_document_count: number;
      tag_count: number;
      product_count: number;
      model_id: string | null;
      prompt_version: string | null;
      input_tokens: number | null;
      output_tokens: number | null;
      latency_ms: number;
      suspected_injection: boolean;
      injection_signals: AiInjectionSignal[];
      company_id: string;
      distinct_id: string;
    }>();
  });
});

describe('PROJECT_SERVER_EVENTS', () => {
  it('has the request-access-denied, server-emitted proposal, admin-fee, PDF-download, and share events (BAL-276 / BAL-357 / BAL-358 / BAL-385 / BAL-386 / BAL-604)', () => {
    expect(Object.keys(PROJECT_SERVER_EVENTS)).toEqual([
      'REQUEST_ACCESS_DENIED',
      'PROJECT_PROPOSAL_SUBMITTED',
      'PROJECT_PROPOSAL_ACCEPTED',
      'ADMIN_PROJECT_FEE_OVERRIDDEN',
      'PROJECT_PROPOSAL_PDF_DOWNLOADED',
      'PROPOSAL_SHARE_CREATED',
      'PROPOSAL_SHARE_OPENED',
      'PROPOSAL_SHARE_REVOKED',
      'PROJECT_TRACK_PASSED',
      'PROPOSAL_DRAFT_GENERATED',
      'PROPOSAL_ATTACHMENT_DOWNLOADED',
      'BRIEF_PARSE_COMPLETED',
      'REQUEST_FLAGGED',
      'PROJECT_TAX_LOCKED',
      'PROJECT_TAX_LOCK_BLOCKED',
      'PROPOSAL_EXPERT_REASSIGNED',
      'REQUEST_STARTER_MATCHED',
    ]);
  });

  it('uses the {feature}_{noun}_{past_tense_verb} snake_case convention', () => {
    // Values carry a feature prefix (`project_` for participant events, `admin_` for
    // the admin-audience fee override) — assert snake_case shape across all.
    for (const value of Object.values(PROJECT_SERVER_EVENTS)) {
      expect(value).toMatch(/^[a-z]+(_[a-z]+)*$/);
    }
  });

  it('maps PROJECT_TRACK_PASSED to project_track_passed (BAL-604)', () => {
    expect(PROJECT_SERVER_EVENTS.PROJECT_TRACK_PASSED).toBe('project_track_passed');
  });

  it('records which entry point the expert passed from (BAL-604)', () => {
    expect(PROJECT_TRACK_PASS_SURFACES).toEqual(['nudge', 'control']);
    expectTypeOf<
      ProjectServerEventMap[typeof PROJECT_SERVER_EVENTS.PROJECT_TRACK_PASSED]['surface']
    >().toEqualTypeOf<ProjectTrackPassSurface>();
  });

  it('maps the constants to their exact event names', () => {
    expect(PROJECT_SERVER_EVENTS.REQUEST_ACCESS_DENIED).toBe('project_request_access_denied');
    // BAL-357: kept identical to the former client-event values for analytics continuity.
    expect(PROJECT_SERVER_EVENTS.PROJECT_PROPOSAL_SUBMITTED).toBe('project_proposal_submitted');
    expect(PROJECT_SERVER_EVENTS.PROJECT_PROPOSAL_ACCEPTED).toBe('project_proposal_accepted');
    // BAL-358: the admin per-project fee override (admin-audience feature prefix).
    expect(PROJECT_SERVER_EVENTS.ADMIN_PROJECT_FEE_OVERRIDDEN).toBe('admin_project_fee_overridden');
    // BAL-385: server-side client-facing proposal PDF download.
    expect(PROJECT_SERVER_EVENTS.PROJECT_PROPOSAL_PDF_DOWNLOADED).toBe(
      'project_proposal_pdf_downloaded'
    );
    // BAL-386: server-side proposal share create/open/revoke.
    expect(PROJECT_SERVER_EVENTS.PROPOSAL_SHARE_CREATED).toBe('project_proposal_share_created');
    expect(PROJECT_SERVER_EVENTS.PROPOSAL_SHARE_OPENED).toBe('project_proposal_share_opened');
    expect(PROJECT_SERVER_EVENTS.PROPOSAL_SHARE_REVOKED).toBe('project_proposal_share_revoked');
  });
});

describe('PROJECT_SERVER_EVENTS tax lock events (BAL-713)', () => {
  it('maps the two tax lock events to their exact names', () => {
    expect(PROJECT_SERVER_EVENTS.PROJECT_TAX_LOCKED).toBe('project_tax_locked');
    expect(PROJECT_SERVER_EVENTS.PROJECT_TAX_LOCK_BLOCKED).toBe('project_tax_lock_blocked');
  });

  it('types the locked payload without any tax number or company detail', () => {
    expectTypeOf<
      ProjectServerEventMap[typeof PROJECT_SERVER_EVENTS.PROJECT_TAX_LOCKED]
    >().toEqualTypeOf<{
      request_id: string;
      billing_entity: string;
      rate_bps: number;
      preview_differed: boolean;
      delivered_to_australia: boolean;
      source: 'billing_confirmed' | 'staff_retry';
      distinct_id: string;
    }>();
  });

  it('types the blocked payload with the real no-rule reason and the lock source', () => {
    expectTypeOf<
      ProjectServerEventMap[typeof PROJECT_SERVER_EVENTS.PROJECT_TAX_LOCK_BLOCKED]['reason']
    >().toEqualTypeOf<
      | 'no_route'
      | 'unknown_country'
      | 'entity_inactive'
      | 'no_matching_rule'
      | 'rule_disabled'
      | 'rate_not_set'
      | 'no_billing_details'
    >();
    expectTypeOf<
      ProjectServerEventMap[typeof PROJECT_SERVER_EVENTS.PROJECT_TAX_LOCK_BLOCKED]['source']
    >().toEqualTypeOf<'billing_confirmed' | 'staff_retry'>();
  });
});

describe('PROJECT_SERVER_EVENTS.PROPOSAL_EXPERT_REASSIGNED (BAL-702)', () => {
  it('maps to the exact event name in the feature_noun_verb convention', () => {
    expect(PROJECT_SERVER_EVENTS.PROPOSAL_EXPERT_REASSIGNED).toBe(
      'project_proposal_expert_reassigned'
    );
    expect(PROJECT_SERVER_EVENTS.PROPOSAL_EXPERT_REASSIGNED).toMatch(/^project_[a-z]+(_[a-z]+)*$/);
  });

  it('types the payload with counts, a status and the actor only', () => {
    expectTypeOf<
      ProjectServerEventMap[typeof PROJECT_SERVER_EVENTS.PROPOSAL_EXPERT_REASSIGNED]
    >().toEqualTypeOf<{
      proposal_status: 'draft' | 'submitted' | 'changes_requested';
      hours_waiting: number;
      assigned_to_self: boolean;
      cancelled_call_count: number;
      direct_request: boolean;
      distinct_id: string;
    }>();
  });
});

describe('PROJECT_EVENTS terms events (BAL-662)', () => {
  it('maps the two terms events to their exact names', () => {
    expect(PROJECT_EVENTS.PROJECT_TERMS_OPENED).toBe('project_terms_opened');
    expect(PROJECT_EVENTS.PROJECT_TERMS_PDF_DOWNLOADED).toBe('project_terms_pdf_downloaded');
  });

  it('keeps the terms event constants in the project_ snake_case convention', () => {
    expect(PROJECT_EVENTS.PROJECT_TERMS_OPENED).toMatch(/^project_[a-z]+(_[a-z]+)*$/);
    expect(PROJECT_EVENTS.PROJECT_TERMS_PDF_DOWNLOADED).toMatch(/^project_[a-z]+(_[a-z]+)*$/);
  });

  it('pins the terms event key set so a new constant is a deliberate change', () => {
    expect(
      Object.keys(PROJECT_EVENTS)
        .filter((key) => key.startsWith('PROJECT_TERMS_'))
        .sort((a, b) => a.localeCompare(b))
    ).toEqual(['PROJECT_TERMS_OPENED', 'PROJECT_TERMS_PDF_DOWNLOADED']);
  });

  it('allows an anonymous lens for the signed-out viewer', () => {
    expectTypeOf<
      ProjectEventMap[typeof PROJECT_EVENTS.PROJECT_TERMS_OPENED]['lens']
    >().toEqualTypeOf<'client' | 'expert' | 'admin' | 'anonymous'>();
  });

  it('types the open and PDF surfaces', () => {
    expectTypeOf<
      ProjectEventMap[typeof PROJECT_EVENTS.PROJECT_TERMS_OPENED]['surface']
    >().toEqualTypeOf<'composer' | 'proposal' | 'accept_dialog' | 'delivery' | 'shared'>();
    expectTypeOf<
      ProjectEventMap[typeof PROJECT_EVENTS.PROJECT_TERMS_PDF_DOWNLOADED]['surface']
    >().toEqualTypeOf<'page' | 'proposal' | 'shared' | 'delivery'>();
  });

  it('records the terms version on the server-side accept event', () => {
    expectTypeOf<
      ProjectServerEventMap[typeof PROJECT_SERVER_EVENTS.PROJECT_PROPOSAL_ACCEPTED]['terms_version']
    >().toEqualTypeOf<string>();
  });
});

describe('PROJECT_EVENTS brief refine step (BAL-725)', () => {
  it('maps to the feature-prefixed snake_case event names', () => {
    expect(PROJECT_EVENTS.PROJECT_BRIEF_FACT_CHANGED).toBe('project_brief_fact_changed');
    expect(PROJECT_EVENTS.PROJECT_QUICK_QUESTION_SHOWN).toBe('project_quick_question_shown');
    expect(PROJECT_EVENTS.PROJECT_QUICK_QUESTION_ANSWERED).toBe('project_quick_question_answered');
    expect(PROJECT_EVENTS.PROJECT_QUICK_QUESTION_SKIPPED).toBe('project_quick_question_skipped');
  });

  it('pins the refine event key set so a new constant is a deliberate change', () => {
    expect(
      Object.keys(PROJECT_EVENTS)
        .filter(
          (key) => key.startsWith('PROJECT_QUICK_QUESTION_') || key === 'PROJECT_BRIEF_FACT_CHANGED'
        )
        .sort((a, b) => a.localeCompare(b))
    ).toEqual([
      'PROJECT_BRIEF_FACT_CHANGED',
      'PROJECT_QUICK_QUESTION_ANSWERED',
      'PROJECT_QUICK_QUESTION_SHOWN',
      'PROJECT_QUICK_QUESTION_SKIPPED',
    ]);
  });

  it('carries fact names, bases and flags only, never a value or quote', () => {
    expectTypeOf<
      ProjectEventMap[typeof PROJECT_EVENTS.PROJECT_BRIEF_FACT_CHANGED]
    >().toEqualTypeOf<{
      fact: ProjectBriefFactKey;
      previous_basis: ProjectBriefFactBasis | 'missing';
      same_value: boolean;
    }>();
    expectTypeOf<
      ProjectEventMap[typeof PROJECT_EVENTS.PROJECT_QUICK_QUESTION_SHOWN]
    >().toEqualTypeOf<{
      fact: QuickQuestionFactKey;
    }>();
  });

  it('adds the refine and send steps and the submit counts', () => {
    expectTypeOf<'refine' | 'send'>().toExtend<
      ProjectEventMap[typeof PROJECT_EVENTS.PROJECT_STEP_VIEWED]['step']
    >();
    expectTypeOf<ProjectEventMap[typeof PROJECT_EVENTS.PROJECT_REQUEST_SUBMITTED]>().toHaveProperty(
      'assumed_count'
    );
  });
});

describe('starter suggestion events (BAL-726)', () => {
  it('maps to the feature-prefixed snake_case event names', () => {
    expect(PROJECT_EVENTS.STARTER_SELECTED).toBe('project_starter_selected');
    expect(PROJECT_SERVER_EVENTS.REQUEST_STARTER_MATCHED).toBe('project_request_starter_matched');
  });

  it('pins the exact property keys so request text or a label cannot slip in', () => {
    expectTypeOf<ProjectEventMap[typeof PROJECT_EVENTS.STARTER_SELECTED]>().toEqualTypeOf<{
      starter_id: string;
      position: 1 | 2 | 3 | 4;
      is_pinned: boolean;
    }>();
    expectTypeOf<
      ProjectServerEventMap[typeof PROJECT_SERVER_EVENTS.REQUEST_STARTER_MATCHED]
    >().toEqualTypeOf<{
      outcome: 'matched' | 'suggested' | 'withheld' | 'failed';
      latency_ms: number;
      distinct_id: string;
    }>();
  });
});
