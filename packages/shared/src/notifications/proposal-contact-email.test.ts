import { describe, expect, it } from 'vitest';
import {
  proposalContactEmailPreviewLine,
  proposalContactEmailSubject,
} from './proposal-contact-email';

describe('proposalContactEmailSubject', () => {
  it('names the proposal', () => {
    expect(proposalContactEmailSubject('Order sync')).toBe('Proposal: Order sync');
  });
});

describe('proposalContactEmailPreviewLine', () => {
  it('uses the first sentence of the note plus the attachment suffix', () => {
    expect(
      proposalContactEmailPreviewLine('<p>Here is the plan. Happy to talk it through.</p>', true)
    ).toBe('Here is the plan. Full PDF attached.');
  });

  it('omits the suffix when no PDF is attached', () => {
    expect(proposalContactEmailPreviewLine('<p>Here is the plan! More.</p>', false)).toBe(
      'Here is the plan!'
    );
  });

  it('reads the plain text, not the markup', () => {
    expect(
      proposalContactEmailPreviewLine('<p><strong>Hello</strong> there? Yes.</p>', false)
    ).toBe('Hello there?');
  });

  it('uses the whole note when it has no sentence terminator', () => {
    expect(proposalContactEmailPreviewLine('<p>No terminator here</p>', true)).toBe(
      'No terminator here Full PDF attached.'
    );
  });

  it('falls back when there is no note', () => {
    expect(proposalContactEmailPreviewLine(null, true)).toBe(
      'Your proposal is ready to review. Full PDF attached.'
    );
    expect(proposalContactEmailPreviewLine(null, false)).toBe('Your proposal is ready to review.');
  });

  it('falls back when the note has no text', () => {
    expect(proposalContactEmailPreviewLine('<p> </p>', false)).toBe(
      'Your proposal is ready to review.'
    );
  });
});
