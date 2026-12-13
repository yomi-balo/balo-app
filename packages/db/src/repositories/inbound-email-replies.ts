import { and, asc, desc, eq, inArray, isNull, sql } from 'drizzle-orm';
import { isLookupUuid } from '@balo/shared/lookup';
import { db } from '../client';
import {
  companyMembers,
  inboundEmailAttachments,
  inboundEmailReplies,
  projectRequests,
  users,
} from '../schema';
import type {
  InboundEmailAttachmentStatus,
  InboundEmailReplyStatus,
  InboundEmailSenderClass,
} from '../schema';
import type { DbExecutor } from './_shared/db-executor';

/**
 * One reply to file. Every string arrives already normalised and capped by the ingest caller:
 * `senderAddress` lowercased, `body` / `subject` / `senderName` length-capped. `@balo/db` never
 * normalises input.
 */
export interface NewInboundEmailReplyInput {
  emailReplyRouteId: string;
  /** The route's request, copied onto the reply. */
  projectRequestId: string;
  providerMessageId: string;
  senderAddress: string;
  senderName: string | null;
  senderClass: InboundEmailSenderClass;
  status: InboundEmailReplyStatus;
  subject: string | null;
  body: string;
  spamScore: number | null;
  /** When the sender's mail client sent it; `null` when the payload carried no usable value. */
  sentAt: Date | null;
  /** Defaults to the transaction's `now()`. */
  receivedAt?: Date;
}

/** One attachment of a reply to file, inserted `pending`. `fileName` arrives sanitised. */
export interface NewInboundAttachmentInput {
  fileName: string;
  contentType: string;
  declaredSizeBytes: number;
  /** Brevo's download token; `null` if the payload carried none (the job then fails the row). */
  providerDownloadToken: string | null;
}

/**
 * Outcome of filing one reply. `duplicate` = this (message, route) pair was already filed, so
 * nothing was written; `replyId` is then the existing row's. `pendingAttachmentCount` is the
 * number of the reply's attachments still `pending`, so the caller knows whether to (re-)enqueue
 * the attachment job.
 */
export interface FileInboundReplyResult {
  outcome: 'filed' | 'duplicate';
  replyId: string;
  pendingAttachmentCount: number;
}

/**
 * One attachment as the staff read sees it. ⚠ NO `r2Key` AND NO DOWNLOAD TOKEN: the object key
 * reaches only the presigned-download path (`findStoredAttachmentForRequest`), and the Brevo
 * token only the attachment job (`listPendingAttachments`).
 */
export interface InboundEmailReplyAttachmentSummary {
  id: string;
  fileName: string;
  contentType: string;
  declaredSizeBytes: number;
  /** The stored size; `null` until stored. */
  sizeBytes: number | null;
  status: InboundEmailAttachmentStatus;
}

/** One filed reply with its live attachments, for the staff read. */
export interface InboundEmailReplyWithAttachments {
  id: string;
  senderAddress: string;
  senderName: string | null;
  senderClass: InboundEmailSenderClass;
  status: InboundEmailReplyStatus;
  subject: string | null;
  body: string;
  /** When the sender's mail client sent it; `null` when unknown. Display prefers it over `receivedAt`. */
  sentAt: Date | null;
  receivedAt: Date;
  attachments: InboundEmailReplyAttachmentSummary[];
}

/** One attachment still to be copied into R2, for the attachment job. */
export interface PendingInboundAttachment {
  id: string;
  fileName: string;
  contentType: string;
  declaredSizeBytes: number;
  providerDownloadToken: string | null;
}

/** Ids of a reply's live attachments still `pending`, on `exec`. */
async function selectPendingAttachmentIds(exec: DbExecutor, replyId: string): Promise<string[]> {
  const rows = await exec
    .select({ id: inboundEmailAttachments.id })
    .from(inboundEmailAttachments)
    .where(
      and(
        eq(inboundEmailAttachments.inboundEmailReplyId, replyId),
        eq(inboundEmailAttachments.status, 'pending'),
        isNull(inboundEmailAttachments.deletedAt)
      )
    );
  return rows.map((row) => row.id);
}

/**
 * inbound_email_replies + inbound_email_attachments (BAL-697 / ADR-1064) — client email replies
 * filed on a request. See `schema/inbound-email.ts` for the tables' rules; the ones that bind
 * THIS file:
 *
 * ⚠ STAFF-ONLY. The readers here serve exactly two callers: the staff "Email replies" section and
 * its download action, both behind `view_request_email_replies`. The writers serve the inbound
 * webhook and its attachment job. No client- or expert-facing path imports this repository.
 *
 * ⚠ INSERT AND COMPARE-AND-SET ONLY. Nothing here updates a reply, and nothing touches a
 * proposal, a request or a session. This repository writes no notification, analytics or log
 * line (`invariants/repositories-never-notify.test.ts`); the caller does, post-commit.
 */
export const inboundEmailRepliesRepository = {
  /**
   * File one reply and its attachments in ONE transaction, idempotently.
   *
   * `INSERT … ON CONFLICT (provider_message_id, email_reply_route_id) DO NOTHING`: a replayed
   * delivery conflicts, writes nothing (no second reply, no extra attachment rows) and returns
   * `duplicate` with the existing reply's id. Two simultaneous deliveries serialise on the unique
   * index; the loser waits for the winner's commit and then conflicts.
   */
  fileReply: async (input: {
    reply: NewInboundEmailReplyInput;
    attachments: NewInboundAttachmentInput[];
  }): Promise<FileInboundReplyResult> => {
    const { reply, attachments } = input;
    return db.transaction(async (tx) => {
      const [inserted] = await tx
        .insert(inboundEmailReplies)
        .values({
          emailReplyRouteId: reply.emailReplyRouteId,
          projectRequestId: reply.projectRequestId,
          providerMessageId: reply.providerMessageId,
          senderAddress: reply.senderAddress,
          senderName: reply.senderName,
          senderClass: reply.senderClass,
          status: reply.status,
          subject: reply.subject,
          body: reply.body,
          spamScore: reply.spamScore,
          sentAt: reply.sentAt,
          ...(reply.receivedAt === undefined ? {} : { receivedAt: reply.receivedAt }),
        })
        .onConflictDoNothing({
          target: [inboundEmailReplies.providerMessageId, inboundEmailReplies.emailReplyRouteId],
        })
        .returning({ id: inboundEmailReplies.id });

      if (inserted !== undefined) {
        if (attachments.length > 0) {
          await tx.insert(inboundEmailAttachments).values(
            attachments.map((attachment) => ({
              inboundEmailReplyId: inserted.id,
              fileName: attachment.fileName,
              contentType: attachment.contentType,
              declaredSizeBytes: attachment.declaredSizeBytes,
              providerDownloadToken: attachment.providerDownloadToken,
            }))
          );
        }
        return {
          outcome: 'filed',
          replyId: inserted.id,
          pendingAttachmentCount: attachments.length,
        };
      }

      const [existing] = await tx
        .select({ id: inboundEmailReplies.id })
        .from(inboundEmailReplies)
        .where(
          and(
            eq(inboundEmailReplies.providerMessageId, reply.providerMessageId),
            eq(inboundEmailReplies.emailReplyRouteId, reply.emailReplyRouteId)
          )
        )
        .limit(1);
      if (existing === undefined) {
        throw new Error('inbound_email_replies conflicted but no existing row was found');
      }
      const pendingIds = await selectPendingAttachmentIds(tx, existing.id);
      return {
        outcome: 'duplicate',
        replyId: existing.id,
        pendingAttachmentCount: pendingIds.length,
      };
    });
  },

  /**
   * Whether `email` belongs to a live member of the company: a live `company_members` row whose
   * live user's email matches case-insensitively. Rides the `lower(users.email)` unique index.
   */
  isLiveCompanyMemberEmail: async (companyId: string, email: string): Promise<boolean> => {
    const [row] = await db
      .select({ userId: users.id })
      .from(companyMembers)
      .innerJoin(users, and(eq(users.id, companyMembers.userId), isNull(users.deletedAt)))
      .where(
        and(
          eq(companyMembers.companyId, companyId),
          isNull(companyMembers.deletedAt),
          sql`lower(${users.email}) = lower(${email})`
        )
      )
      .limit(1);
    return row !== undefined;
  },

  /**
   * One live request's live replies, newest first, each with its live attachments. Rides
   * `inbound_email_replies_request_received_idx`. Two queries (replies, then their attachments),
   * never a relational `with:`, so no attachment's `r2_key` or download token is selected.
   *
   * Attachments are ordered by `created_at`, then file name: a reply's attachments are inserted
   * in one statement and share a `created_at`.
   */
  listForRequest: async (projectRequestId: string): Promise<InboundEmailReplyWithAttachments[]> => {
    if (!isLookupUuid(projectRequestId)) return [];

    const replies = await db
      .select({
        id: inboundEmailReplies.id,
        senderAddress: inboundEmailReplies.senderAddress,
        senderName: inboundEmailReplies.senderName,
        senderClass: inboundEmailReplies.senderClass,
        status: inboundEmailReplies.status,
        subject: inboundEmailReplies.subject,
        body: inboundEmailReplies.body,
        sentAt: inboundEmailReplies.sentAt,
        receivedAt: inboundEmailReplies.receivedAt,
      })
      .from(inboundEmailReplies)
      .innerJoin(
        projectRequests,
        and(
          eq(projectRequests.id, inboundEmailReplies.projectRequestId),
          isNull(projectRequests.deletedAt)
        )
      )
      .where(
        and(
          eq(inboundEmailReplies.projectRequestId, projectRequestId),
          isNull(inboundEmailReplies.deletedAt)
        )
      )
      .orderBy(desc(inboundEmailReplies.receivedAt), desc(inboundEmailReplies.id));
    if (replies.length === 0) return [];

    const attachmentRows = await db
      .select({
        id: inboundEmailAttachments.id,
        replyId: inboundEmailAttachments.inboundEmailReplyId,
        fileName: inboundEmailAttachments.fileName,
        contentType: inboundEmailAttachments.contentType,
        declaredSizeBytes: inboundEmailAttachments.declaredSizeBytes,
        sizeBytes: inboundEmailAttachments.sizeBytes,
        status: inboundEmailAttachments.status,
      })
      .from(inboundEmailAttachments)
      .where(
        and(
          inArray(
            inboundEmailAttachments.inboundEmailReplyId,
            replies.map((reply) => reply.id)
          ),
          isNull(inboundEmailAttachments.deletedAt)
        )
      )
      .orderBy(
        asc(inboundEmailAttachments.createdAt),
        asc(inboundEmailAttachments.fileName),
        asc(inboundEmailAttachments.id)
      );

    const byReply = new Map<string, InboundEmailReplyAttachmentSummary[]>();
    for (const { replyId, ...attachment } of attachmentRows) {
      const list = byReply.get(replyId);
      if (list === undefined) {
        byReply.set(replyId, [attachment]);
      } else {
        list.push(attachment);
      }
    }
    return replies.map((reply) => ({ ...reply, attachments: byReply.get(reply.id) ?? [] }));
  },

  /** A reply's live attachments still `pending`, for the attachment job (token included). */
  listPendingAttachments: async (replyId: string): Promise<PendingInboundAttachment[]> => {
    return db
      .select({
        id: inboundEmailAttachments.id,
        fileName: inboundEmailAttachments.fileName,
        contentType: inboundEmailAttachments.contentType,
        declaredSizeBytes: inboundEmailAttachments.declaredSizeBytes,
        providerDownloadToken: inboundEmailAttachments.providerDownloadToken,
      })
      .from(inboundEmailAttachments)
      .where(
        and(
          eq(inboundEmailAttachments.inboundEmailReplyId, replyId),
          eq(inboundEmailAttachments.status, 'pending'),
          isNull(inboundEmailAttachments.deletedAt)
        )
      )
      .orderBy(asc(inboundEmailAttachments.createdAt), asc(inboundEmailAttachments.id));
  },

  /**
   * `pending → stored`: record the R2 key and the real size, clear the download token. A
   * compare-and-set on `status = 'pending'`: `false` when the row is missing, deleted or already
   * settled, so a retried job never overwrites a settled row.
   */
  markAttachmentStored: async (input: {
    id: string;
    r2Key: string;
    sizeBytes: number;
  }): Promise<boolean> => {
    const rows = await db
      .update(inboundEmailAttachments)
      .set({
        status: 'stored',
        r2Key: input.r2Key,
        sizeBytes: input.sizeBytes,
        providerDownloadToken: null,
      })
      .where(
        and(
          eq(inboundEmailAttachments.id, input.id),
          eq(inboundEmailAttachments.status, 'pending'),
          isNull(inboundEmailAttachments.deletedAt)
        )
      )
      .returning({ id: inboundEmailAttachments.id });
    return rows.length > 0;
  },

  /** `pending → failed`, clearing the download token. Same compare-and-set as `markAttachmentStored`. */
  markAttachmentFailed: async (id: string): Promise<boolean> => {
    const rows = await db
      .update(inboundEmailAttachments)
      .set({ status: 'failed', providerDownloadToken: null })
      .where(
        and(
          eq(inboundEmailAttachments.id, id),
          eq(inboundEmailAttachments.status, 'pending'),
          isNull(inboundEmailAttachments.deletedAt)
        )
      )
      .returning({ id: inboundEmailAttachments.id });
    return rows.length > 0;
  },

  /**
   * A stored attachment's R2 key and file name, only if it belongs to a live reply on
   * the live request `projectRequestId`. `undefined` for a missing, deleted, unsettled or failed attachment, or one
   * filed on another request: the caller answers all of them as not found.
   */
  findStoredAttachmentForRequest: async (
    attachmentId: string,
    projectRequestId: string
  ): Promise<{ r2Key: string; fileName: string } | undefined> => {
    if (!isLookupUuid(attachmentId) || !isLookupUuid(projectRequestId)) return undefined;

    const [row] = await db
      .select({ r2Key: inboundEmailAttachments.r2Key, fileName: inboundEmailAttachments.fileName })
      .from(inboundEmailAttachments)
      .innerJoin(
        inboundEmailReplies,
        and(
          eq(inboundEmailReplies.id, inboundEmailAttachments.inboundEmailReplyId),
          isNull(inboundEmailReplies.deletedAt)
        )
      )
      .innerJoin(
        projectRequests,
        and(
          eq(projectRequests.id, inboundEmailReplies.projectRequestId),
          isNull(projectRequests.deletedAt)
        )
      )
      .where(
        and(
          eq(inboundEmailAttachments.id, attachmentId),
          eq(inboundEmailReplies.projectRequestId, projectRequestId),
          eq(inboundEmailAttachments.status, 'stored'),
          isNull(inboundEmailAttachments.deletedAt)
        )
      )
      .limit(1);
    const r2Key = row?.r2Key ?? null;
    if (row === undefined || r2Key === null) return undefined;
    return { r2Key, fileName: row.fileName };
  },
};
