import { describe, it, expect } from 'vitest';
import type { ContactLanding } from '@balo/shared/project-requests';
import type { ContactViewSummary } from './contact-copy';
import {
  EMAIL_TOKEN,
  landingVerb,
  standingCopy,
  standingVariantOf,
  summaryLines,
  type StandingVariant,
} from './standing-copy';

const SUMMARY: ContactViewSummary = {
  token: 'tok-'.repeat(10),
  version: 2,
  status: 'submitted',
  expertName: 'Priya Nair',
  expertFirstName: 'Priya',
  expertOrg: 'CloudPeak',
  additionalTermCount: 1,
  totalLabel: '$3,000',
  pricingLabel: 'Fixed price',
  companyName: 'Harbourline',
  recipientEmail: 'sam@harbourline.com',
  baloContactName: 'Alex Rivera',
  baloContactFirstName: 'Alex',
  contactFirstName: 'Sam',
};

describe('landingVerb', () => {
  it.each<[ContactLanding, string]>([
    ['accept', 'accept'],
    ['changes', 'ask for changes'],
    ['message', 'message Priya'],
    ['call', 'book a call'],
    ['share', 'share this proposal'],
    ['project', 'open the project'],
  ])('words %s as "%s"', (landing, verb) => {
    expect(landingVerb(landing, 'Priya')).toBe(verb);
  });
});

describe('standingVariantOf', () => {
  it('maps an outsider and a read-only colleague to their own screens', () => {
    expect(standingVariantOf({ kind: 'outsider' }, 'accept', 'submitted')).toBe('outsider');
    expect(standingVariantOf({ kind: 'read_only' }, 'accept', 'submitted')).toBe('read_only');
  });

  it('maps a request-mode colleague to ask or wait', () => {
    const ask = { kind: 'colleague', mode: 'request', pendingRequest: false } as const;
    const wait = { kind: 'colleague', mode: 'request', pendingRequest: true } as const;
    expect(standingVariantOf(ask, 'accept', 'submitted')).toBe('request');
    expect(standingVariantOf(wait, 'accept', 'submitted')).toBe('request_pending');
  });

  it('offers join-and-accept only for an accept on an open proposal', () => {
    const auto = { kind: 'colleague', mode: 'auto', pendingRequest: false } as const;
    expect(standingVariantOf(auto, 'accept', 'submitted')).toBe('join_accept');
    expect(standingVariantOf(auto, 'accept', 'accepted')).toBe('join_other');
    expect(standingVariantOf(auto, 'message', 'submitted')).toBe('join_other');
  });
});

describe('standingCopy', () => {
  const ctx = { summary: SUMMARY, landing: 'accept' as ContactLanding };

  it('words the outsider screen from 5b, with the sender and the address token', () => {
    const copy = standingCopy('outsider', ctx);
    expect(copy.heading).toBe('This proposal is for Harbourline');
    expect(copy.sub).toContain(EMAIL_TOKEN);
    expect(copy.sub).toContain('To accept, sign in with a Harbourline work address.');
    expect(copy.primary).toEqual({ kind: 'switch', label: 'Sign out and switch account' });
    expect(copy.secondary?.kind).toBe('back');
    expect(copy.foot).toContain('Alex Rivera @ Balo');
    expect(copy.tone).toBe('muted');
  });

  it('words the join-and-accept screen from 5c with a terms tick and a summary', () => {
    const copy = standingCopy('join_accept', ctx);
    expect(copy.heading).toBe('Join Harbourline to accept');
    expect(copy.sub).toContain('Alex Rivera @ Balo sent this proposal to Sam.');
    expect(copy.primary.label).toBe('Join and accept');
    expect(copy.secondary?.label).toBe('Join without accepting');
    expect(copy.showTerms).toBe(true);
    expect(copy.showSummary).toBe(true);
    expect(copy.foot).toBe(
      'Sam and Alex will be told you accepted. Sam stays the owner of the Harbourline workspace.'
    );
  });

  it('falls back to the company contact and Balo when the link names nobody', () => {
    const copy = standingCopy('join_accept', {
      ...ctx,
      summary: {
        ...SUMMARY,
        contactFirstName: null,
        baloContactName: null,
        baloContactFirstName: null,
      },
    });
    expect(copy.sub).toContain("Balo sent this proposal to Harbourline's contact.");
    expect(copy.foot).toContain("Harbourline's contact and Balo will be told");
    expect(
      standingCopy('outsider', { ...ctx, summary: { ...SUMMARY, baloContactName: null } }).foot
    ).toContain('Ask Balo if');
  });

  it('names the action on the other-action join and the pending wait', () => {
    const changes = { summary: SUMMARY, landing: 'changes' as ContactLanding };
    expect(standingCopy('join_other', changes).heading).toBe('Join Harbourline to ask for changes');
    expect(standingCopy('join_other', changes).primary.label).toBe('Join Harbourline');
    expect(standingCopy('request_pending', changes).sub).toBe(
      "You can read the proposal meanwhile. Once you're approved, open it again to ask for changes."
    );
  });

  it('does not promise an accept the proposal no longer offers', () => {
    const closed = {
      summary: { ...SUMMARY, status: 'accepted' },
      landing: 'accept' as ContactLanding,
    };
    expect(standingCopy('join_other', closed).heading).toBe('Join Harbourline');
    expect(standingCopy('join_other', ctx).heading).toBe('Join Harbourline to accept');
    expect(standingCopy('request_pending', closed).sub).toBe(
      "You can read the proposal meanwhile, and open it again once you're approved."
    );
    expect(standingCopy('request_pending', closed).sub).not.toMatch(/accept/);
    expect(standingCopy('request_pending', ctx).sub).toContain('open it again to accept');
  });

  it('words the request screens', () => {
    expect(standingCopy('request', ctx).heading).toBe('Ask to join Harbourline');
    expect(standingCopy('request', ctx).primary.kind).toBe('request');
    expect(standingCopy('request', ctx).foot).not.toMatch(/admins/i);
    expect(standingCopy('request_pending', ctx).foot).not.toMatch(/admins|have been asked/i);
    expect(standingCopy('request', ctx).sub).toBe(
      'Harbourline approves new members, so you can act once someone there approves you.'
    );
    expect(standingCopy('request_pending', ctx).heading).toBe(
      'Waiting for Harbourline to approve you'
    );
  });

  it('words the read-only screen', () => {
    const copy = standingCopy('read_only', ctx);
    expect(copy.sub).toBe(
      "Harbourline doesn't let people join from their work address, so you can read this proposal but not act on it."
    );
    expect(copy.primary.kind).toBe('back');
  });

  it('never uses gendered pronouns in any variant', () => {
    const variants: StandingVariant[] = [
      'outsider',
      'read_only',
      'join_accept',
      'join_other',
      'request',
      'request_pending',
    ];
    for (const variant of variants) {
      const copy = standingCopy(variant, ctx);
      expect(`${copy.heading} ${copy.sub} ${copy.foot}`).not.toMatch(/\b(he|she|his|her|him)\b/i);
    }
  });
});

describe('summaryLines', () => {
  it('words the price and who delivers', () => {
    expect(summaryLines(SUMMARY)).toEqual({
      price: '$3,000, fixed price',
      delivery: 'Priya Nair @ CloudPeak',
    });
  });

  it('drops the organisation when there is none', () => {
    expect(summaryLines({ ...SUMMARY, expertOrg: null }).delivery).toBe('Priya Nair');
  });
});
