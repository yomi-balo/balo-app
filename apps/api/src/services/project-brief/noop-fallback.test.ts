import { describe, it, expect } from 'vitest';
import {
  projectBriefNoopResult,
  projectBriefCaseNoopResult,
  PROJECT_BRIEF_NOOP_TITLE,
  PROJECT_BRIEF_NOOP_DISCLAIMER,
  PROJECT_BRIEF_NOOP_TEXT_DISCLAIMER,
} from './noop-fallback.js';
import { briefParseOutputSchema } from './prompts.js';
import { PROJECT_BRIEF_CANARY, scanAiOutput } from '../ai/injection-signals.js';

/**
 * BAL-254 fix round F10 — `noop-fallback.ts` had 0% coverage: its thunk is only ever invoked
 * inside `NoopAiClient`, which no test reached. So NOTHING pinned the one property that matters
 * about a dev/CI stub — that it is VISIBLY SYNTHETIC and never claims to have read the documents.
 *
 * The literals below are written out in full, not derived from the module's own constants, so an
 * edit to the copy has to be looked at here rather than silently re-deriving itself green (the
 * `feedback_monitor_strings_need_verbatim_pin` discipline).
 */
describe('projectBriefNoopResult', () => {
  it('the synthetic marker is present — verbatim', () => {
    expect(PROJECT_BRIEF_NOOP_TITLE).toBe('Draft brief (development placeholder)');
    expect(PROJECT_BRIEF_NOOP_DISCLAIMER).toBe(
      'Development placeholder — no model was called, so the attached documents were not read.'
    );
  });

  it('reports the drafted outcome, so the dev/CI path is never a no-content failure', () => {
    expect(projectBriefNoopResult(['rfp.pdf']).outcome).toBe('drafted');
    expect(projectBriefCaseNoopResult('Case').outcome).toBe('drafted');
  });

  it('reports no suspected injection', () => {
    expect(projectBriefNoopResult(['rfp.pdf']).suspectedInjection).toBe(false);
    expect(projectBriefCaseNoopResult('Case').suspectedInjection).toBe(false);
  });

  it('its disclaimer trips only the analytics-only phrase list, never an alert', () => {
    const { descriptionMarkdown } = projectBriefNoopResult(['rfp.pdf']);
    expect(scanAiOutput({ canary: PROJECT_BRIEF_CANARY, texts: [descriptionMarkdown] })).toEqual([
      'output_phrase_telemetry',
    ]);
  });

  it('the result carries the marker, so a stub can never be mistaken for a real draft', () => {
    const result = projectBriefNoopResult(['rfp.pdf']);
    expect(result.title).toBe('Draft brief (development placeholder)');
    expect(result.descriptionMarkdown).toContain(
      'Development placeholder — no model was called, so the attached documents were not read.'
    );
  });

  it('⚠ it never claims to have read anything', () => {
    const markdown = projectBriefNoopResult(['rfp.pdf']).descriptionMarkdown;
    expect(markdown).toContain('no model was called');
    expect(markdown).toContain('were not read');
  });

  it('lists the attached filenames as bullets, and nothing else', () => {
    const result = projectBriefNoopResult(['rfp.pdf', 'notes.png']);
    expect(result.descriptionMarkdown).toContain('- rfp.pdf');
    expect(result.descriptionMarkdown).toContain('- notes.png');
  });

  it('with no files it says the typed description was not read, and mentions no documents', () => {
    const markdown = projectBriefNoopResult([]).descriptionMarkdown;
    expect(PROJECT_BRIEF_NOOP_TEXT_DISCLAIMER).toBe(
      'Development placeholder — no model was called, so the typed description was not read.'
    );
    expect(markdown).toBe(
      'Development placeholder — no model was called, so the typed description was not read.\n\n(typed description)'
    );
  });

  it('reports no facts and no quick questions', () => {
    for (const result of [
      projectBriefNoopResult(['rfp.pdf']),
      projectBriefCaseNoopResult('Case'),
    ]) {
      expect(result.facts).toEqual([]);
      expect(result.quickQuestions).toEqual([]);
    }
  });

  it('never asks a question', () => {
    expect(projectBriefNoopResult(['rfp.pdf']).followUp.question).toBe('');
    expect(projectBriefCaseNoopResult('Case').followUp.options).toEqual([]);
  });

  it('⚠ emits NO taxonomy signal — a stub must never populate slugs or unmatched labels', () => {
    const result = projectBriefNoopResult(['rfp.pdf']);
    expect(result.tagSlugs).toEqual([]);
    expect(result.productSlugs).toEqual([]);
    expect(result.unmatchedTagLabels).toEqual([]);
    expect(result.unmatchedProductLabels).toEqual([]);
  });

  it('satisfies the real output schema, so the dev/CI path exercises the same contract', () => {
    expect(briefParseOutputSchema.safeParse(projectBriefNoopResult(['rfp.pdf'])).success).toBe(
      true
    );
  });

  it('clears the usable-output floor even with no filenames (dev/CI completes, never fails)', () => {
    // `parse.ts` rejects `title.trim().length < 3 || descriptionMarkdown.trim().length === 0`.
    const result = projectBriefNoopResult([]);
    expect(result.title.trim().length).toBeGreaterThanOrEqual(3);
    expect(result.descriptionMarkdown.trim().length).toBeGreaterThan(0);
  });
});

/** BAL-589 — the case-source sibling of {@link projectBriefNoopResult}. */
describe('projectBriefCaseNoopResult', () => {
  it('the title carries both the synthetic marker and the case title', () => {
    const result = projectBriefCaseNoopResult('Sandbox refresh keeps failing');
    expect(result.title).toContain(PROJECT_BRIEF_NOOP_TITLE);
    expect(result.title).toContain('Sandbox refresh keeps failing');
  });

  it('⚠ it never claims to have read anything', () => {
    const markdown = projectBriefCaseNoopResult('A case').descriptionMarkdown;
    expect(markdown).toContain(PROJECT_BRIEF_NOOP_DISCLAIMER);
  });

  it('carries the same four headings a real from-case draft would', () => {
    const markdown = projectBriefCaseNoopResult('A case').descriptionMarkdown;
    expect(markdown).toContain('## Problem');
    expect(markdown).toContain('## Resolved in the case');
    expect(markdown).toContain("## What's left");
    expect(markdown).toContain('## Likely scope');
  });

  it('⚠ emits NO taxonomy signal — a stub must never populate slugs or unmatched labels', () => {
    const result = projectBriefCaseNoopResult('A case');
    expect(result.tagSlugs).toEqual([]);
    expect(result.productSlugs).toEqual([]);
    expect(result.unmatchedTagLabels).toEqual([]);
    expect(result.unmatchedProductLabels).toEqual([]);
  });

  it('satisfies the real output schema', () => {
    expect(briefParseOutputSchema.safeParse(projectBriefCaseNoopResult('A case')).success).toBe(
      true
    );
  });

  it('clears the usable-output floor', () => {
    const result = projectBriefCaseNoopResult('A case');
    expect(result.title.trim().length).toBeGreaterThanOrEqual(3);
    expect(result.descriptionMarkdown.trim().length).toBeGreaterThan(0);
  });
});
