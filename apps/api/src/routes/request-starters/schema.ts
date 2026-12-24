import { z } from 'zod';

/**
 * The request-starter match enqueue route's body. A schema file stays a SIBLING of its route,
 * never inlined (the `routes/admin/schema.ts` house rule). `.strict()`: the body is the request
 * id alone, so a caller cannot smuggle text into a job.
 */
export const enqueueRequestStarterMatchBodySchema = z
  .object({ projectRequestId: z.uuid() })
  .strict();

export type EnqueueRequestStarterMatchBody = z.infer<typeof enqueueRequestStarterMatchBodySchema>;
