import { describe, it, expect } from 'vitest';
import { threadNudgeFor } from './thread-nudge-content';
import { thread as baseThread } from '@/test/fixtures/conversation';
import type { ConversationThreadView } from './conversation-view-types';

/** This suite's default thread carries fresh inbound activity — the expert's message. */
const CHANGE_REQUEST = {
  requestedBy: 'Dana @ Northwind',
  notePreview: 'Add more deliverables',
  nextVersion: 2,
};

function thread(overrides: Partial<ConversationThreadView> = {}): ConversationThreadView {
  return baseThread({
    latestMessagePreview: 'Quick question about CPQ scope',
    latestMessageAtIso: '2026-06-09T00:00:00.000Z',
    latestInboundActivityAtIso: '2026-06-09T00:00:00.000Z',
    latestMessageFromExpert: true,
    ...overrides,
  });
}

describe('threadNudgeFor — client lens', () => {
  it('eoi_submitted + unread → reply nudge with the latest message and a composer placeholder', () => {
    const nudge = threadNudgeFor('client', 'eoi_submitted', thread({ unread: true }));
    expect(nudge?.variant).toBe('action');
    expect(nudge?.headline).toBe('Priya sent a message — reply to keep momentum');
    expect(nudge?.sub).toBe('Quick question about CPQ scope');
    expect(nudge?.composerPlaceholder).toBe('Reply to Priya…');
    expect(nudge?.primary).toBeUndefined();
  });

  it('keeps the reply nudge after the dot clears while the latest message is inbound', () => {
    const nudge = threadNudgeFor(
      'client',
      'eoi_submitted',
      thread({ unread: false, latestMessageFromViewer: false })
    );
    expect(nudge?.headline).toBe('Priya sent a message — reply to keep momentum');
  });

  it('eoi_submitted + replied → meet nudge with call primary and reply secondary', () => {
    const nudge = threadNudgeFor(
      'client',
      'eoi_submitted',
      thread({ latestMessageFromViewer: true, latestMessageFromExpert: false })
    );
    expect(nudge?.headline).toBe("Meet Priya — they're keen to help");
    expect(nudge?.primary).toMatchObject({ label: 'Book a call with Priya', action: 'call' });
    expect(nudge?.secondary).toMatchObject({ label: 'Reply by message', action: 'reply' });
  });

  it('eoi_submitted with no messages yet → meet nudge', () => {
    const nudge = threadNudgeFor(
      'client',
      'eoi_submitted',
      thread({
        latestMessagePreview: null,
        latestMessageAtIso: null,
        latestMessageFromExpert: false,
      })
    );
    expect(nudge?.headline).toBe("Meet Priya — they're keen to help");
  });

  it('relationship proposal_requested → waiting with reply secondary', () => {
    const nudge = threadNudgeFor(
      'client',
      'proposal_requested',
      thread({ relationshipStatus: 'proposal_requested' })
    );
    expect(nudge?.variant).toBe('waiting');
    expect(nudge?.headline).toBe('Priya is preparing the proposal');
    expect(nudge?.secondary?.action).toBe('reply');
  });

  it('relationship proposal_submitted → commit with live accept/view CTAs', () => {
    const nudge = threadNudgeFor(
      'client',
      'proposal_submitted',
      thread({ relationshipStatus: 'proposal_submitted' })
    );
    expect(nudge?.variant).toBe('commit');
    expect(nudge?.headline).toBe("Priya's proposal is ready");
    expect(nudge?.primary).toMatchObject({ label: "Accept Priya's proposal", action: 'accept' });
    expect(nudge?.secondary).toMatchObject({ label: 'View full proposal', action: 'view' });
  });

  it('proposal ready → the sub is about the proposal, never the latest message', () => {
    const nudge = threadNudgeFor(
      'client',
      'proposal_submitted',
      thread({ relationshipStatus: 'proposal_submitted', latestMessageFromViewer: false })
    );
    expect(nudge?.sub).toBe('Read it in full, then accept it or ask for changes.');
  });

  it("status cells never quote the viewer's own last message back to them", () => {
    const ownLast = {
      latestMessagePreview: 'hello priya',
      latestMessageFromViewer: true,
      latestMessageFromExpert: false,
    };
    const preparing = threadNudgeFor(
      'client',
      'proposal_requested',
      thread({ relationshipStatus: 'proposal_requested', ...ownLast })
    );
    const won = threadNudgeFor('client', 'kickoff_approved', thread({ stage: 'won', ...ownLast }));
    expect(preparing?.sub).toBeUndefined();
    expect(won?.sub).toBe('Milestones, files and updates from Priya live in the workspace.');
  });

  it("a client teammate's latest message is never framed as the expert's", () => {
    const teammateLast = {
      latestMessagePreview: 'I looped in finance',
      latestMessageFromViewer: false,
      latestMessageFromExpert: false,
    };
    const eoi = threadNudgeFor(
      'client',
      'eoi_submitted',
      thread({ unread: true, ...teammateLast })
    );
    expect(eoi?.headline).toBe("Meet Priya — they're keen to help");
    expect(eoi?.composerPlaceholder).toBeUndefined();
    const preparing = threadNudgeFor(
      'client',
      'proposal_requested',
      thread({ relationshipStatus: 'proposal_requested', ...teammateLast })
    );
    expect(preparing?.sub).toBeUndefined();
  });

  it("status cells quote the expert's latest message", () => {
    const preparing = threadNudgeFor(
      'client',
      'proposal_requested',
      thread({ relationshipStatus: 'proposal_requested', latestMessageFromViewer: false })
    );
    expect(preparing?.sub).toBe('Quick question about CPQ scope');
  });

  it('open change request → waiting on the revision, never "proposal is ready"', () => {
    const nudge = threadNudgeFor(
      'client',
      'proposal_submitted',
      thread({ relationshipStatus: 'proposal_submitted', changeRequest: CHANGE_REQUEST })
    );
    expect(nudge?.variant).toBe('waiting');
    expect(nudge?.headline).toBe('Priya is revising the proposal');
    expect(nudge?.sub).toBe("Changes requested — version 2 will appear here once it's in.");
    expect(nudge?.primary).toBeUndefined();
    expect(nudge?.secondary?.action).toBe('reply');
  });

  it('a Balo-raised change request reads neutrally to the client, with no note text', () => {
    const nudge = threadNudgeFor(
      'client',
      'proposal_submitted',
      thread({
        relationshipStatus: 'proposal_submitted',
        changeRequest: { requestedBy: 'Balo', notePreview: '', nextVersion: 2, raisedByBalo: true },
      })
    );
    expect(nudge?.variant).toBe('waiting');
    expect(nudge?.headline).toBe('Balo asked Priya for a revision');
    expect(nudge?.sub).toBe("Version 2 will appear here once it's in.");
  });

  it('BAL-272 divergence: thread B stays on the meet/reply cell while thread A is requested', () => {
    // The REQUEST advanced to proposal_requested via expert A; expert B's thread
    // is still eoi_submitted — B must NOT read "B is preparing the proposal".
    const nudge = threadNudgeFor(
      'client',
      'proposal_requested',
      thread({
        relationshipStatus: 'eoi_submitted',
        latestMessageFromViewer: true,
        latestMessageFromExpert: false,
      })
    );
    expect(nudge?.headline).toBe("Meet Priya — they're keen to help");
  });

  it('accepted + not_selected → gracious records copy, no CTAs', () => {
    const nudge = threadNudgeFor('client', 'accepted', thread({ stage: 'not_selected' }));
    expect(nudge?.variant).toBe('done');
    expect(nudge?.headline).toBe("You didn't select Priya");
    expect(nudge?.primary).toBeUndefined();
    expect(nudge?.secondary).toBeUndefined();
  });

  it('accepted + won → a quiet event marker with no sub or buttons', () => {
    const nudge = threadNudgeFor('client', 'accepted', thread({ stage: 'won' }));
    expect(nudge?.variant).toBe('event');
    expect(nudge?.headline).toBe('You chose Priya for this project');
    expect(nudge?.sub).toBeUndefined();
    expect(nudge?.primary).toBeUndefined();
    expect(nudge?.secondary).toBeUndefined();
  });

  it('kickoff_approved + won → underway cell linking to the workspace', () => {
    const nudge = threadNudgeFor(
      'client',
      'kickoff_approved',
      thread({ stage: 'won' }),
      null,
      'eng-1'
    );
    expect(nudge?.variant).toBe('done');
    expect(nudge?.headline).toBe('Your project is underway');
    expect(nudge?.primary).toMatchObject({
      label: 'Open project workspace',
      action: 'link',
      href: '/engagements/eng-1?from=request_detail',
    });
  });

  it('kickoff_approved + won without a delivery engagement → no button', () => {
    const nudge = threadNudgeFor('client', 'kickoff_approved', thread({ stage: 'won' }));
    expect(nudge?.headline).toBe('Your project is underway');
    expect(nudge?.primary).toBeUndefined();
  });

  it('closed → records copy, NEVER "is your expert" even on a thread that was won (BAL-540)', () => {
    const nudge = threadNudgeFor(
      'client',
      'closed',
      thread({ stage: 'request_closed', relationshipStatus: 'accepted' })
    );
    expect(nudge?.variant).toBe('done');
    expect(nudge?.headline).toBe('This request was closed.');
    expect(nudge?.primary).toBeUndefined();
  });

  it('handed over → a records cell naming the former expert, never a live proposal prompt (BAL-702)', () => {
    for (const status of ['proposal_submitted', 'eoi_submitted'] as const) {
      const nudge = threadNudgeFor(
        'client',
        'proposal_submitted',
        thread({ stage: 'handed_over', relationshipStatus: status, expertFirstName: 'Sam' })
      );
      expect(nudge).toMatchObject({
        variant: 'done',
        headline: 'Sam is no longer on this request',
      });
      expect(nudge?.sub).toContain('This earlier conversation stays here for your records.');
      expect(nudge?.primary).toBeUndefined();
    }
  });

  // ── BAL-283 — availability-shared and booked cells ──────────────────────────────────────

  it('eoi_submitted + availability shared → sharper "pick a time" cell, SAME call handler', () => {
    const nudge = threadNudgeFor(
      'client',
      'eoi_submitted',
      thread({
        latestMessageFromViewer: true,
        latestMessageFromExpert: false,
        availabilitySharedAtIso: '2026-08-20T00:00:00.000Z',
      })
    );
    expect(nudge?.headline).toBe('Priya is free — pick a time');
    expect(nudge?.primary).toMatchObject({ label: 'Book a call', action: 'call' });
    expect(nudge?.secondary).toMatchObject({ action: 'reply' });
  });

  it('a booked call is a done cell — beats the availability-shared cell too', () => {
    const upcomingCalls = [
      {
        meetingId: 'meeting-1',
        scheduledStartIso: '2026-09-01T04:00:00.000Z',
        contextType: 'request_interaction' as const,
      },
    ];
    const nudge = threadNudgeFor(
      'client',
      'eoi_submitted',
      thread({ availabilitySharedAtIso: '2026-08-20T00:00:00.000Z', upcomingCalls })
    );
    expect(nudge?.variant).toBe('done');
    expect(nudge?.headline).toBe('Call booked with Priya');
    expect(nudge?.primary).toBeUndefined();
    expect(nudge?.secondary).toMatchObject({ action: 'reply' });
  });

  /**
   * ⚠ round-1 W4 — THE INSTANT IS HANDED OUT RAW, NEVER PRE-FORMATTED. This deriver runs during
   * the SSR pass of a `'use client'` island, so an `Intl.DateTimeFormat` here (which the
   * original had, with NO `timeZone` and the wrong `en-US` locale) produced server/client HTML
   * that differed for every viewer outside UTC — a hydration mismatch on every page load, and
   * one `TZ=UTC` CI could never catch. `<LocalDateTime>` owns the formatting.
   */
  it('the booked-call sub is a RAW ISO instant + suffix, never a formatted string', () => {
    const upcomingCalls = [
      {
        meetingId: 'meeting-1',
        scheduledStartIso: '2026-09-01T04:00:00.000Z',
        contextType: 'request_interaction' as const,
      },
    ];
    const nudge = threadNudgeFor('client', 'eoi_submitted', thread({ upcomingCalls }));

    expect(nudge?.sub).toBeUndefined();
    expect(nudge?.subInstant).toEqual({
      iso: '2026-09-01T04:00:00.000Z',
      suffix: " — you'll get a join link by email.",
    });
  });
});

describe('threadNudgeFor — expert lens', () => {
  it('eoi_submitted → propose times (call) + send message (reply)', () => {
    const nudge = threadNudgeFor('expert', 'eoi_submitted', thread());
    expect(nudge?.headline).toBe('Offer the client a time to talk');
    expect(nudge?.primary).toMatchObject({ label: 'Propose meeting times', action: 'call' });
    expect(nudge?.secondary).toMatchObject({ label: 'Send a message', action: 'reply' });
  });

  it('relationship proposal_requested → live build proposal CTA (A6.2)', () => {
    const nudge = threadNudgeFor(
      'expert',
      'proposal_requested',
      thread({ relationshipStatus: 'proposal_requested' })
    );
    expect(nudge?.headline).toBe('The client requested your proposal — build it');
    expect(nudge?.primary).toMatchObject({ label: 'Build proposal', action: 'build' });
    expect(nudge?.sub).toBe(
      'Lay out scope, milestones and pricing. You can save a draft and submit when ready.'
    );
  });

  it('relationship proposal_submitted → waiting with reply secondary', () => {
    const nudge = threadNudgeFor(
      'expert',
      'proposal_submitted',
      thread({ relationshipStatus: 'proposal_submitted' })
    );
    expect(nudge?.variant).toBe('waiting');
    expect(nudge?.secondary?.action).toBe('reply');
  });

  it('open change request → revise action naming the requester and quoting the note', () => {
    const nudge = threadNudgeFor(
      'expert',
      'proposal_submitted',
      thread({ relationshipStatus: 'proposal_submitted', changeRequest: CHANGE_REQUEST }),
      'Northwind'
    );
    expect(nudge?.variant).toBe('action');
    expect(nudge?.headline).toBe('Dana @ Northwind requested changes to your proposal');
    expect(nudge?.sub).toBe('“Add more deliverables” — revise and resubmit as version 2.');
    expect(nudge?.primary).toMatchObject({ label: 'Revise proposal', action: 'build' });
    expect(nudge?.secondary?.action).toBe('reply');
  });

  it('a Balo-raised change request keeps the full note and "{first} @ Balo" for the expert', () => {
    const nudge = threadNudgeFor(
      'expert',
      'proposal_submitted',
      thread({
        relationshipStatus: 'proposal_submitted',
        changeRequest: {
          requestedBy: 'Luke @ Balo',
          notePreview: 'Lift the price',
          nextVersion: 2,
          raisedByBalo: true,
        },
      }),
      'Northwind'
    );
    expect(nudge?.headline).toBe('Luke @ Balo requested changes to your proposal');
    expect(nudge?.sub).toBe('“Lift the price” — revise and resubmit as version 2.');
  });

  it('BAL-272 divergence: a non-requested expert NEVER sees the build prompt', () => {
    // Request status advanced via another expert's thread; this expert's own
    // relationship is still eoi_submitted → keep the propose-times cell.
    const nudge = threadNudgeFor(
      'expert',
      'proposal_requested',
      thread({ relationshipStatus: 'eoi_submitted' })
    );
    expect(nudge?.headline).toBe('Offer the client a time to talk');
  });

  it('accepted (won) → waiting on kickoff, nothing for the expert to do', () => {
    const nudge = threadNudgeFor('expert', 'accepted', thread({ stage: 'won' }));
    expect(nudge?.variant).toBe('waiting');
    expect(nudge?.headline).toBe('Proposal accepted — kickoff is on its way 🎉');
    expect(nudge?.primary).toBeUndefined();
  });

  it('kickoff_approved (won) → done cell linking to the workspace', () => {
    const nudge = threadNudgeFor(
      'expert',
      'kickoff_approved',
      thread({ stage: 'won' }),
      null,
      'eng-1'
    );
    expect(nudge?.variant).toBe('done');
    expect(nudge?.headline).toBe('Kicked off — time to deliver');
    expect(nudge?.primary).toMatchObject({
      label: 'Open workspace',
      action: 'link',
      href: '/engagements/eng-1?from=request_detail',
    });
  });

  it('kickoff_approved (won) without a delivery engagement → no button', () => {
    const nudge = threadNudgeFor('expert', 'kickoff_approved', thread({ stage: 'won' }));
    expect(nudge?.primary).toBeUndefined();
  });

  it('not_selected wins over any status → records copy, no CTAs', () => {
    const nudge = threadNudgeFor('expert', 'accepted', thread({ stage: 'not_selected' }));
    expect(nudge?.variant).toBe('done');
    expect(nudge?.headline).toBe('The client went with another expert');
    expect(nudge?.primary).toBeUndefined();
  });

  it('closed → records copy naming the client party, no pre-decision CTA (BAL-540)', () => {
    const nudge = threadNudgeFor(
      'expert',
      'closed',
      thread({ stage: 'request_closed', relationshipStatus: 'invited' }),
      'Northwind Industrial'
    );
    expect(nudge?.variant).toBe('done');
    expect(nudge?.headline).toBe('Northwind Industrial closed this request.');
    expect(nudge?.primary).toBeUndefined();
  });

  // ── BAL-283 — availability-shared waiting cell + booked cell ────────────────────────────

  it('eoi_submitted + availability shared → waiting cell, framed as COMPLETE (Ruling 3)', () => {
    const nudge = threadNudgeFor(
      'expert',
      'eoi_submitted',
      thread({ availabilitySharedAtIso: '2026-08-20T00:00:00.000Z' })
    );
    expect(nudge?.variant).toBe('waiting');
    // Without a company name the copy degrades to the generic party noun.
    expect(nudge?.headline).toBe('Availability shared — waiting on the client');
    expect(nudge?.primary).toBeUndefined();
    expect(nudge?.secondary).toMatchObject({ label: 'Send a message', action: 'reply' });
    // The "Share again" secondary — de-emphasised, never a primary, never a repeatable
    // primary CTA that trains spam-clicking.
    expect(nudge?.tertiary).toMatchObject({ label: 'Share again', action: 'call' });
  });

  it('a booked call is a done cell — beats the availability-shared cell too', () => {
    const upcomingCalls = [
      {
        meetingId: 'meeting-1',
        scheduledStartIso: '2026-09-01T04:00:00.000Z',
        contextType: 'request_interaction' as const,
      },
    ];
    const nudge = threadNudgeFor(
      'expert',
      'eoi_submitted',
      thread({ availabilitySharedAtIso: '2026-08-20T00:00:00.000Z', upcomingCalls })
    );
    expect(nudge?.variant).toBe('done');
    expect(nudge?.headline).toBe('Call booked');
    expect(nudge?.primary).toBeUndefined();
    expect(nudge?.tertiary).toBeUndefined();
  });

  /**
   * ⚠⚠ round-1 MUST-FIX — PROSPECTIVE COPY NAMES THE **PARTY**, NOT "the client" (CLAUDE.md).
   * "Waiting on the client" is identical across every thread in an expert's inbox and tells
   * them nothing; "Waiting on Northwind Industrial" does. The approved design's cell reads
   * `Availability shared — waiting on {ClientParty}`, and no ruling authorised the generic
   * substitution.
   */
  describe('the client PARTY is named, not "the client"', () => {
    it('waiting cell names the client company', () => {
      const nudge = threadNudgeFor(
        'expert',
        'eoi_submitted',
        thread({ availabilitySharedAtIso: '2026-08-20T00:00:00.000Z' }),
        'Northwind Industrial'
      );
      expect(nudge?.headline).toBe('Availability shared — waiting on Northwind Industrial');
    });

    it('the pre-share action cell names the client company too', () => {
      const nudge = threadNudgeFor('expert', 'eoi_submitted', thread(), 'Northwind Industrial');
      expect(nudge?.headline).toBe('Offer Northwind Industrial a time to talk');
    });

    it('the booked cell names the client company in its instant suffix', () => {
      const upcomingCalls = [
        {
          meetingId: 'meeting-1',
          scheduledStartIso: '2026-09-01T04:00:00.000Z',
          contextType: 'request_interaction' as const,
        },
      ];
      const nudge = threadNudgeFor(
        'expert',
        'eoi_submitted',
        thread({ upcomingCalls }),
        'Northwind Industrial'
      );
      expect(nudge?.subInstant).toEqual({
        iso: '2026-09-01T04:00:00.000Z',
        suffix: ' with Northwind Industrial.',
      });
    });

    it.each([null, '', '   '])('degrades to "the client" for %p', (companyName) => {
      const nudge = threadNudgeFor(
        'expert',
        'eoi_submitted',
        thread({ availabilitySharedAtIso: '2026-08-20T00:00:00.000Z' }),
        companyName
      );
      expect(nudge?.headline).toBe('Availability shared — waiting on the client');
    });

    it('the CLIENT lens never sees the company name — it already knows who it is', () => {
      const nudge = threadNudgeFor('client', 'eoi_submitted', thread(), 'Northwind Industrial');
      expect(nudge?.headline).not.toContain('Northwind');
    });
  });
});
