import { z } from 'zod';

/**
 * The `POST /meetings/expert-handover` body. Internal-auth only: the web action posts it after
 * the `@balo/db` handover transaction has committed, naming the audit row it wrote and the
 * meetings it re-pointed. The ids are a work list, not an authority; every job re-reads its
 * meeting and its live consultation, and does nothing unless that consultation still names
 * `toExpertProfileId`, so a wrong or superseded id costs a no-op job. Bounded at 25 meetings to keep a caller
 * holding the internal secret from fanning out unboundedly.
 */
export const expertHandoverBodySchema = z
  .object({
    handoverAuditId: z.uuid(),
    fromExpertProfileId: z.uuid(),
    toExpertProfileId: z.uuid(),
    meetingIds: z.array(z.uuid()).min(1).max(25),
  })
  .strict();

export type ExpertHandoverBody = z.infer<typeof expertHandoverBodySchema>;
