import { z } from 'zod';

/** BAL-693 — what staff enter on the setup screen, and what the raised submit re-validates. */
export const clientSetupSchema = z.object({
  companyName: z.string().trim().min(1).max(120),
  contactFirstName: z.string().trim().min(1).max(80),
  contactLastName: z.string().trim().min(1).max(80),
  contactJobTitle: z
    .string()
    .trim()
    .max(120)
    .transform((value) => (value === '' ? null : value))
    .nullable()
    .default(null),
  contactEmail: z.string().trim().toLowerCase().pipe(z.email().max(254)),
  baloOwnerUserId: z.uuid().nullable().default(null),
});

/** Raw (pre-validation) shape: what the browser sends. */
export type ClientSetupInput = z.input<typeof clientSetupSchema>;
export type ParsedClientSetup = z.output<typeof clientSetupSchema>;
