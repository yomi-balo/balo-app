import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { Job } from 'bullmq';

// Mock dependencies before imports
const mockResolveContext = vi.fn();
const mockDispatch = vi.fn();

vi.mock('./resolver.js', () => ({
  resolveContext: (...args: unknown[]) => mockResolveContext(...args),
}));

vi.mock('./dispatcher.js', () => ({
  dispatch: (...args: unknown[]) => mockDispatch(...args),
}));

vi.mock('@balo/shared/logging', () => ({
  createLogger: vi.fn(() => ({
    debug: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
  })),
}));

/**
 * ⚠ THE FOLLOW-UP MODULE MUST BE MOCKED. `scheduleConversationUnreadDigest` reaches
 * `scheduleNotification` → `@balo/db`, and the worker imports it at module scope: leaving it
 * real makes CI hang on a live Redis/Postgres connection.
 */
const mockScheduleDigest = vi.fn();
vi.mock('../scheduling/conversation-unread.js', () => ({
  scheduleConversationUnreadDigest: (...args: unknown[]) => mockScheduleDigest(...args),
}));

/** Same hazard for the missed-call follow-up: it reaches `scheduleNotification` → `@balo/db`. */
const mockScheduleMissedCallEmail = vi.fn();
const mockSendMissedCallEmailWithMessage = vi.fn();
vi.mock('../scheduling/call-missed.js', () => ({
  scheduleMissedCallEmailFromContext: (...args: unknown[]) => mockScheduleMissedCallEmail(...args),
  sendMissedCallEmailWithMessage: (...args: unknown[]) =>
    mockSendMissedCallEmailWithMessage(...args),
}));

const mockRetract = vi.fn();
vi.mock('../channels/call-ringing-row.js', () => ({
  retractCallRingingRow: (...args: unknown[]) => mockRetract(...args),
}));

import { processNotificationEvent } from './worker.js';

function makeJob(data: Record<string, unknown>): Job {
  return { data } as unknown as Job;
}

describe('processNotificationEvent', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockResolveContext.mockResolvedValue({
      event: 'user.welcome',
      payload: { correlationId: 'c-1', userId: 'u-1' },
      data: { user: { id: 'u-1', email: 'a@b.com', firstName: 'Alice' } },
    });
  });

  it('resolves context and dispatches each rule for a known event', async () => {
    await processNotificationEvent(
      makeJob({
        event: 'user.welcome',
        payload: { correlationId: 'c-1', userId: 'u-1' },
        publishedAt: '2026-01-01T00:00:00Z',
      })
    );

    expect(mockResolveContext).toHaveBeenCalledWith('user.welcome', {
      correlationId: 'c-1',
      userId: 'u-1',
    });
    expect(mockDispatch).toHaveBeenCalledOnce();
  });

  it('skips dispatch when event has no rules', async () => {
    await processNotificationEvent(
      makeJob({
        event: 'unknown.event',
        payload: { correlationId: 'c-2' },
        publishedAt: '2026-01-01T00:00:00Z',
      })
    );

    expect(mockResolveContext).not.toHaveBeenCalled();
    expect(mockDispatch).not.toHaveBeenCalled();
  });

  it('continues dispatching remaining rules when one throws', async () => {
    // Add a temporary second rule to test iteration continues
    const { notificationRules } = await import('./rules.js');
    const originalRules = notificationRules['user.welcome'];
    notificationRules['user.welcome'] = [
      ...originalRules!,
      {
        channel: 'email' as const,
        recipient: 'self' as const,
        template: 'welcome-2',
        timing: 'immediate' as const,
      },
    ];

    mockDispatch
      .mockRejectedValueOnce(new Error('dispatch failed'))
      .mockResolvedValueOnce(undefined);

    await processNotificationEvent(
      makeJob({
        event: 'user.welcome',
        payload: { correlationId: 'c-3', userId: 'u-1' },
        publishedAt: '2026-01-01T00:00:00Z',
      })
    );

    // Both rules should have been attempted
    expect(mockDispatch).toHaveBeenCalledTimes(2);

    // Restore
    notificationRules['user.welcome'] = originalRules!;
  });

  // ── BAL-424: the deferred follow-up hook ────────────────────────────
  describe('conversation unread digest follow-up', () => {
    function conversationJob(event: string, payload: Record<string, unknown>): Job {
      return makeJob({ event, payload, publishedAt: '2026-08-11T00:00:00Z' });
    }

    const clientPayload = {
      correlationId: 'm-1',
      conversationId: 'conv-1',
      contextType: 'relationship',
      contextId: 'rel-1',
      title: 'CPQ implementation',
      senderName: 'Priya',
      recipientRole: 'client',
      recipientId: 'user-client',
      projectRequestId: 'req-1',
      preview: 'hello',
      sentDuringMeeting: false,
    };

    beforeEach(() => {
      mockScheduleDigest.mockResolvedValue(undefined);
    });

    it('schedules the digest after dispatch, resolving the CLIENT recipient from the payload', async () => {
      mockResolveContext.mockResolvedValue({
        event: 'conversation.message_posted',
        payload: clientPayload,
        data: {},
      });
      await processNotificationEvent(conversationJob('conversation.message_posted', clientPayload));

      expect(mockDispatch).toHaveBeenCalled();
      expect(mockScheduleDigest).toHaveBeenCalledWith(
        expect.objectContaining({
          conversationId: 'conv-1',
          contextType: 'relationship',
          contextId: 'rel-1',
          recipientUserId: 'user-client',
          recipientRole: 'client',
          projectRequestId: 'req-1',
        })
      );
      expect(mockScheduleDigest.mock.calls[0]?.[0]).not.toHaveProperty('senderName');
      expect(mockScheduleDigest.mock.calls[0]?.[0]).not.toHaveProperty('preview');
    });

    /**
     * ⚠ THIS IS WHY THE HOOK RUNS AFTER `resolveContext`. The expert arm carries an
     * `expertProfileId` on the wire; the recheck reads `conversation_read_states` by
     * (conversation, USER) and cannot hydrate a profile inside the guard.
     */
    it('resolves the EXPERT recipient from the hydrated data.expert.user.id', async () => {
      const expertPayload = {
        ...clientPayload,
        recipientRole: 'expert',
        recipientId: undefined,
        expertProfileId: 'exp-1',
      };
      mockResolveContext.mockResolvedValue({
        event: 'conversation.message_posted',
        payload: expertPayload,
        data: { expert: { user: { id: 'user-expert' } } },
      });
      await processNotificationEvent(conversationJob('conversation.message_posted', expertPayload));

      expect(mockScheduleDigest).toHaveBeenCalledWith(
        expect.objectContaining({ recipientUserId: 'user-expert', recipientRole: 'expert' })
      );
    });

    describe('a message left from an unanswered Call now ring (BAL-707)', () => {
      const RING_ID = '5b0d4f64-3f0e-4d8e-9a53-0b6a4a3f7c11';
      const flagged = {
        ...clientPayload,
        contextType: 'engagement',
        recipientRole: 'expert',
        recipientId: undefined,
        expertProfileId: 'exp-1',
        engagementId: 'eng-1',
        missedCallRingId: RING_ID,
      };

      function run(payload: Record<string, unknown>): Promise<void> {
        mockResolveContext.mockResolvedValue({
          event: 'conversation.message_posted',
          payload,
          data: { expert: { user: { id: 'user-expert' } } },
        });
        return processNotificationEvent(conversationJob('conversation.message_posted', payload));
      }

      it('sends the quoted missed-call email and still schedules the digest', async () => {
        mockSendMissedCallEmailWithMessage.mockResolvedValue('sent');
        await run(flagged);

        expect(mockSendMissedCallEmailWithMessage).toHaveBeenCalledWith({
          ringId: RING_ID,
          messageId: 'm-1',
        });
        expect(mockDispatch).toHaveBeenCalled();
        expect(mockScheduleDigest).toHaveBeenCalledOnce();
      });

      it('schedules the digest when the missed-call email falls back', async () => {
        mockSendMissedCallEmailWithMessage.mockResolvedValue('fallback');
        await run(flagged);

        expect(mockScheduleDigest).toHaveBeenCalledOnce();
      });

      it.each([
        ['an unflagged message', { missedCallRingId: undefined }],
        ['a client recipient', { recipientRole: 'client', recipientId: 'user-client' }],
        ['a relationship thread', { contextType: 'relationship' }],
      ])('does not try the missed-call email for %s', async (_label, override) => {
        await run({ ...flagged, ...override });

        expect(mockSendMissedCallEmailWithMessage).not.toHaveBeenCalled();
        expect(mockScheduleDigest).toHaveBeenCalledOnce();
      });
    });

    describe('a delivering expert who has left the pinned agency (BAL-687)', () => {
      const departedPayload = {
        ...clientPayload,
        contextType: 'engagement',
        recipientRole: 'expert',
        recipientId: undefined,
        expertProfileId: 'exp-1',
        engagementId: 'eng-1',
      };

      it.each(['conversation.message_posted', 'conversation.file_shared'])(
        'does not schedule the unread digest for %s, and still dispatches',
        async (event) => {
          mockResolveContext.mockResolvedValue({
            event,
            payload: departedPayload,
            data: { expert: { user: { id: 'user-expert' } }, deliveringExpertDeparted: true },
          });

          await processNotificationEvent(conversationJob(event, departedPayload));

          expect(mockDispatch).toHaveBeenCalled();
          expect(mockScheduleDigest).not.toHaveBeenCalled();
        }
      );

      it('does not schedule the digest on a kicked-off relationship thread (engagementId present)', async () => {
        const relationshipPayload = { ...departedPayload, contextType: 'relationship' };
        mockResolveContext.mockResolvedValue({
          event: 'conversation.message_posted',
          payload: relationshipPayload,
          data: { expert: { user: { id: 'user-expert' } }, deliveringExpertDeparted: true },
        });

        await processNotificationEvent(
          conversationJob('conversation.message_posted', relationshipPayload)
        );

        expect(mockScheduleDigest).not.toHaveBeenCalled();
      });

      it('still schedules the digest on a relationship thread before kickoff (no engagementId)', async () => {
        const { engagementId: _omit, ...preKickoff } = {
          ...departedPayload,
          contextType: 'relationship',
        };
        mockResolveContext.mockResolvedValue({
          event: 'conversation.message_posted',
          payload: preKickoff,
          data: { expert: { user: { id: 'user-expert' } } },
        });

        await processNotificationEvent(conversationJob('conversation.message_posted', preKickoff));

        expect(mockScheduleDigest).toHaveBeenCalledWith(
          expect.objectContaining({ recipientUserId: 'user-expert', contextType: 'relationship' })
        );
      });

      it('still schedules the digest for a still-member expert', async () => {
        mockResolveContext.mockResolvedValue({
          event: 'conversation.message_posted',
          payload: departedPayload,
          data: { expert: { user: { id: 'user-expert' } } },
        });

        await processNotificationEvent(
          conversationJob('conversation.message_posted', departedPayload)
        );

        expect(mockScheduleDigest).toHaveBeenCalledWith(
          expect.objectContaining({ recipientUserId: 'user-expert', recipientRole: 'expert' })
        );
      });

      it('leaves a client recipient unaffected by the departed flag', async () => {
        mockResolveContext.mockResolvedValue({
          event: 'conversation.message_posted',
          payload: clientPayload,
          data: { deliveringExpertDeparted: true },
        });

        await processNotificationEvent(
          conversationJob('conversation.message_posted', clientPayload)
        );

        expect(mockScheduleDigest).toHaveBeenCalledWith(
          expect.objectContaining({ recipientUserId: 'user-client', recipientRole: 'client' })
        );
      });
    });

    /**
     * ⚠⚠ BOTH EVENTS DISPATCH TO THE SAME HELPER — which uses the same dedupe key. That is
     * what makes a message plus a file inside one 10-minute window ONE email.
     */
    it('routes conversation.file_shared to the SAME helper, passing no file name or preview', async () => {
      const filePayload = {
        ...clientPayload,
        correlationId: 'f-1',
        preview: undefined,
        fileName: 'price-book.xlsx',
      };
      mockResolveContext.mockResolvedValue({
        event: 'conversation.file_shared',
        payload: filePayload,
        data: {},
      });
      await processNotificationEvent(conversationJob('conversation.file_shared', filePayload));

      expect(mockScheduleDigest).toHaveBeenCalledTimes(1);
      const [input] = mockScheduleDigest.mock.calls[0] ?? [];
      expect(input).toMatchObject({ conversationId: 'conv-1' });
      expect(input).not.toHaveProperty('fileName');
      expect(input).not.toHaveProperty('preview');
    });

    it('does not schedule when the recipient cannot be resolved', async () => {
      const orphan = { ...clientPayload, recipientId: undefined };
      mockResolveContext.mockResolvedValue({
        event: 'conversation.message_posted',
        payload: orphan,
        data: {},
      });
      await processNotificationEvent(conversationJob('conversation.message_posted', orphan));
      expect(mockScheduleDigest).not.toHaveBeenCalled();
    });

    /** A scheduling hiccup must never fail the immediate in-app notification. */
    it('swallows a throwing follow-up', async () => {
      mockScheduleDigest.mockRejectedValue(new Error('redis down'));
      mockResolveContext.mockResolvedValue({
        event: 'conversation.message_posted',
        payload: clientPayload,
        data: {},
      });
      await expect(
        processNotificationEvent(conversationJob('conversation.message_posted', clientPayload))
      ).resolves.toBeUndefined();
      expect(mockDispatch).toHaveBeenCalled();
    });

    it('never fires a follow-up for an unrelated event', async () => {
      await processNotificationEvent(
        makeJob({
          event: 'user.welcome',
          payload: { correlationId: 'c-1', userId: 'u-1' },
          publishedAt: '2026-01-01T00:00:00Z',
        })
      );
      expect(mockScheduleDigest).not.toHaveBeenCalled();
    });
  });
  // ── BAL-652: the missed-call email follow-up ────────────────────────
  describe('missed-call email follow-up', () => {
    const ringPayload = { correlationId: 'ring-1', callerUserId: 'caller', calleeUserId: 'callee' };

    it('runs the follow-up with the hydrated context after dispatching call.no_answer', async () => {
      const context = { event: 'call.no_answer', payload: ringPayload, data: {} };
      mockResolveContext.mockResolvedValue(context);
      mockScheduleMissedCallEmail.mockResolvedValue(undefined);

      await processNotificationEvent(
        makeJob({
          event: 'call.no_answer',
          payload: ringPayload,
          publishedAt: '2026-11-17T00:00:00Z',
        })
      );

      expect(mockDispatch).toHaveBeenCalled();
      expect(mockScheduleMissedCallEmail).toHaveBeenCalledWith(context);
    });

    it('does not run it for call.declined, which has no rule', async () => {
      await processNotificationEvent(
        makeJob({
          event: 'call.declined',
          payload: ringPayload,
          publishedAt: '2026-11-17T00:00:00Z',
        })
      );

      expect(mockScheduleMissedCallEmail).not.toHaveBeenCalled();
    });

    it('swallows a throwing follow-up', async () => {
      mockResolveContext.mockResolvedValue({
        event: 'call.no_answer',
        payload: ringPayload,
        data: {},
      });
      mockScheduleMissedCallEmail.mockRejectedValue(new Error('redis down'));

      await expect(
        processNotificationEvent(
          makeJob({
            event: 'call.no_answer',
            payload: ringPayload,
            publishedAt: '2026-11-17T00:00:00Z',
          })
        )
      ).resolves.toBeUndefined();
    });
  });

  describe('ringing row retraction (BAL-653)', () => {
    const ringPayload = {
      correlationId: 'ring-1',
      ringId: 'ring-1',
      callerUserId: 'caller',
      calleeUserId: 'callee',
      callerSide: 'client',
    };
    const job = (event: string): Job =>
      makeJob({ event, payload: ringPayload, publishedAt: '2026-11-17T00:00:00Z' });

    it.each(['call.connected', 'call.declined', 'call.stopped', 'call.no_answer'])(
      '%s retracts the ringing row, even where the event has no rules',
      async (event) => {
        mockResolveContext.mockResolvedValue({ event, payload: ringPayload, data: {} });

        await processNotificationEvent(job(event));

        expect(mockRetract).toHaveBeenCalledWith(ringPayload);
      }
    );

    it('retracts before the rules are looked up', async () => {
      await processNotificationEvent(job('call.declined'));

      expect(mockRetract).toHaveBeenCalledTimes(1);
      expect(mockResolveContext).not.toHaveBeenCalled();
    });

    it('does not retract for call.ringing or an unrelated event', async () => {
      await processNotificationEvent(job('call.ringing'));
      await processNotificationEvent(job('user.welcome'));

      expect(mockRetract).not.toHaveBeenCalled();
    });

    it('still dispatches call.no_answer when the retraction throws', async () => {
      mockRetract.mockRejectedValueOnce(new Error('db down'));
      mockResolveContext.mockResolvedValue({
        event: 'call.no_answer',
        payload: ringPayload,
        data: {},
      });

      await expect(processNotificationEvent(job('call.no_answer'))).resolves.toBeUndefined();

      expect(mockDispatch).toHaveBeenCalled();
    });
  });
});
